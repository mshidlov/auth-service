import { pbkdf2 as pbkdf2Callback, randomBytes, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import { compare, genSalt, getRounds, hash as bcryptHash } from 'bcrypt';
import {
  hash as argon2Hash,
  needsRehash as argon2NeedsRehash,
  verify,
  argon2id,
} from 'argon2';
import { Injectable, Logger } from '@nestjs/common';
import { AuthOptions } from './entities/auth-options.dto';
import type { password } from '../generated/prisma/client';

const pbkdf2 = promisify(pbkdf2Callback);

// Values of password.pepperVersion. Rows written before the pepper was
// configurable carry '1', so that version always means "no pepper".
const NO_PEPPER = '1';
const CONFIGURED_PEPPER = '2';

export interface PasswordHash {
  salt: string;
  hash: string;
  iterations: number;
  pepperVersion: string;
}

export type SavedPassword = Pick<
  password,
  'password' | 'salt' | 'iterations' | 'pepperVersion'
>;

@Injectable()
export class AuthUtils {
  private readonly logger: Logger = new Logger(AuthUtils.name);

  constructor(private readonly options: AuthOptions) {}

  async hashPassword(password: string): Promise<PasswordHash> {
    this.logger.debug('Hashing password');
    const pepperVersion = this.currentPepperVersion();
    const peppered = this.applyPepper(password, pepperVersion);
    switch (this.options.algorithm) {
      case 'pbkdf2':
        return this.pbkdf2Hash(peppered, pepperVersion);
      case 'bcrypt':
        return this.bcryptHash(peppered, pepperVersion);
      case 'argon2':
        return this.argon2Hash(peppered, pepperVersion);
      default:
        throw new Error(`Unsupported algorithm: ${this.options.algorithm}`);
    }
  }

  async isPasswordCorrect(
    saved: SavedPassword,
    passwordAttempt: string,
  ): Promise<boolean> {
    this.logger.debug('Checking password');
    if (!this.isPepperAvailable(saved.pepperVersion)) {
      this.logger.error(
        `Cannot check a password hashed with pepper version ${saved.pepperVersion}: that pepper is not configured`,
      );
      return false;
    }
    const peppered = this.applyPepper(passwordAttempt, saved.pepperVersion);
    switch (this.options.algorithm) {
      case 'pbkdf2':
        return this.isPbkdf2PasswordCorrect(saved, peppered);
      case 'bcrypt':
        return compare(peppered, saved.password);
      case 'argon2':
        return verify(saved.password, peppered);
      default:
        throw new Error(`Unsupported algorithm: ${this.options.algorithm}`);
    }
  }

  /** Whether the hash differs in cost or pepper from what hashPassword() produces now. */
  needsRehash(saved: SavedPassword): boolean {
    return (
      saved.pepperVersion !== this.currentPepperVersion() ||
      this.hasLowerCost(saved)
    );
  }

  /** Whether isPasswordCorrect() answers faster for this row than for a current one. */
  isCheapToCheck(saved: SavedPassword): boolean {
    return (
      !this.isPepperAvailable(saved.pepperVersion) || this.hasLowerCost(saved)
    );
  }

  private hasLowerCost(saved: SavedPassword): boolean {
    switch (this.options.algorithm) {
      case 'pbkdf2':
        return saved.iterations < this.options.iterations;
      case 'bcrypt':
        return getRounds(saved.password) < this.options.bcryptCost;
      case 'argon2':
        return argon2NeedsRehash(saved.password);
      default:
        throw new Error(`Unsupported algorithm: ${this.options.algorithm}`);
    }
  }

  private currentPepperVersion(): string {
    return this.options.pepper ? CONFIGURED_PEPPER : NO_PEPPER;
  }

  private isPepperAvailable(pepperVersion: string): boolean {
    return (
      pepperVersion === NO_PEPPER ||
      (pepperVersion === CONFIGURED_PEPPER && !!this.options.pepper)
    );
  }

  // bcrypt only reads the first 72 bytes, so with that algorithm the pepper has
  // no effect on longer passwords.
  private applyPepper(password: string, pepperVersion: string): string {
    return pepperVersion === NO_PEPPER
      ? password
      : password + this.options.pepper;
  }

  private async pbkdf2Hash(
    password: string,
    pepperVersion: string,
  ): Promise<PasswordHash> {
    const { saltLength, iterations, hashLength, digest } = this.options;
    const salt = randomBytes(saltLength).toString('base64');
    const derivedKey = await pbkdf2(
      password,
      salt,
      iterations,
      hashLength,
      digest,
    );
    return {
      salt,
      hash: derivedKey.toString('hex'),
      iterations,
      pepperVersion,
    };
  }

  private async bcryptHash(
    password: string,
    pepperVersion: string,
  ): Promise<PasswordHash> {
    const salt = await genSalt(this.options.bcryptCost);
    const hash = await bcryptHash(password, salt);
    return {
      salt: hash,
      hash,
      iterations: this.options.iterations,
      pepperVersion,
    };
  }

  private async argon2Hash(
    password: string,
    pepperVersion: string,
  ): Promise<PasswordHash> {
    const hash = await argon2Hash(password, { type: argon2id });
    return {
      salt: '',
      hash,
      iterations: this.options.iterations,
      pepperVersion,
    };
  }

  private async isPbkdf2PasswordCorrect(
    saved: SavedPassword,
    passwordAttempt: string,
  ): Promise<boolean> {
    const derivedKey = await pbkdf2(
      passwordAttempt,
      saved.salt,
      saved.iterations,
      this.options.hashLength,
      this.options.digest,
    );
    const savedKey = Buffer.from(saved.password, 'hex');
    return (
      savedKey.length === derivedKey.length &&
      timingSafeEqual(savedKey, derivedKey)
    );
  }
}
