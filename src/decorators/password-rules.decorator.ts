import {
  buildMessage,
  ValidateBy,
  type ValidationArguments,
} from 'class-validator';
import { isCommonPassword } from './common-passwords';
import { PASSWORD_MAX_LENGTH } from './password-max-length';

// Shorter values occur in too many unrelated passwords
const MIN_COMPARED_LENGTH = 4;

/** Rejects well-known passwords; see `isCommonPassword`. */
export function IsNotCommonPassword(): PropertyDecorator {
  return ValidateBy({
    name: 'isNotCommonPassword',
    validator: {
      // Other types are left to the type validators
      validate: (value: unknown) =>
        typeof value !== 'string' || !isCommonPassword(value),
      defaultMessage: buildMessage(
        (prefix) =>
          `${prefix}$property is too common, choose one that is harder to guess`,
      ),
    },
  });
}

/** The rule of `DoesNotContainProperty`, for a value that is not in the same DTO. */
export function containsIgnoringCase(value: string, other: string): boolean {
  return (
    other.length >= MIN_COMPARED_LENGTH &&
    // The search is slow for some long inputs
    value.length <= PASSWORD_MAX_LENGTH &&
    other.length <= PASSWORD_MAX_LENGTH &&
    value.toLowerCase().includes(other.toLowerCase())
  );
}

/**
 * Rejects a value that contains the value of another property, ignoring case.
 * Values under 4 characters in that property are not compared, and neither is
 * anything over the maximum password length: that is left to MaxLength.
 */
export function DoesNotContainProperty(property: string): PropertyDecorator {
  return ValidateBy({
    name: 'doesNotContainProperty',
    constraints: [property],
    validator: {
      validate: (value: unknown, args: ValidationArguments) => {
        const other = (args.object as Record<string, unknown>)[property];
        return (
          typeof value !== 'string' ||
          typeof other !== 'string' ||
          !containsIgnoringCase(value, other)
        );
      },
      defaultMessage: buildMessage(
        (prefix) => `${prefix}$property must not contain the $constraint1`,
      ),
    },
  });
}
