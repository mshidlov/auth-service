import { createHash } from 'node:crypto';
import { LOGIN_USERNAME } from '../auth/entities';
import { EQUAL_CHARACTERS, IGNORED_CHARACTERS } from './mysql-collation';

// The collation cannot tell characters outside the basic plane apart, and half
// of a surrogate pair reaches the database as the replacement character
const INDISTINCT_CHARACTER = /[\u{10000}-\u{10ffff}\p{Cs}]/u;
const REPLACEMENT_CHARACTER = '\ufffd';

function parseRange(range: string): [number, number] {
  const [first, last = first] = range.split('-');
  return [parseInt(first, 16), parseInt(last, 16)];
}

function buildReplacements(): Map<string, string> {
  const replacements = new Map<string, string>();
  for (const range of IGNORED_CHARACTERS.trim().split(/\s+/)) {
    const [first, last] = parseRange(range);
    for (let code = first; code <= last; code++) {
      replacements.set(String.fromCodePoint(code), '');
    }
  }
  for (const entry of EQUAL_CHARACTERS.trim().split(/\s+/)) {
    const [, range, sign, text] = /^([^=+]+)([=+])(.+)$/.exec(entry);
    const [first, last] = parseRange(range);
    const codes = text.split('.').map((code) => parseInt(code, 16));
    for (let code = first; code <= last; code++) {
      const offset = sign === '+' ? code - first : 0;
      replacements.set(
        String.fromCodePoint(code),
        String.fromCodePoint(...codes.map((it) => it + offset)),
      );
    }
  }
  return replacements;
}

const REPLACEMENTS = buildReplacements();

function normalizeCharacter(character: string): string {
  if (INDISTINCT_CHARACTER.test(character)) {
    return REPLACEMENT_CHARACTER;
  }
  return (
    REPLACEMENTS.get(character) ??
    [...character.normalize('NFKD').toLowerCase()]
      .filter((it) => REPLACEMENTS.get(it) !== '')
      .join('')
  );
}

/**
 * Gives all spellings that MySQL treats as the same username one form, so that
 * nobody gets a new counter by respelling a name. Two names that MySQL tells
 * apart may in rare cases get the same form too.
 */
export function normalizeUsername(username: string): string {
  return [...username].map(normalizeCharacter).join('').replace(/ +$/, '');
}

/** The counter key of a username, or undefined for a value that LoginRequest rejects. */
export function usernameKey(username: unknown): string | undefined {
  // Checked first: normalizing a name as large as a request body is expensive
  if (typeof username !== 'string' || !LOGIN_USERNAME.test(username)) {
    return undefined;
  }
  return createHash('sha256')
    .update(normalizeUsername(username))
    .digest('base64');
}
