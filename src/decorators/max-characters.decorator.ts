import { buildMessage, ValidateBy } from 'class-validator';

/** Prisma's default for a MySQL String column: VARCHAR(191). */
export const VARCHAR_MAX_LENGTH = 191;

/** Counts as MySQL does for a VARCHAR: every code point is one character. */
function hasAtMostCharacters(value: string, max: number): boolean {
  // A code point takes one or two UTF-16 units, so most values need no counting
  if (value.length <= max) {
    return true;
  }
  if (value.length > 2 * max) {
    return false;
  }
  // A string is iterated by code point
  return Array.from(value).length <= max;
}

/**
 * Limits a string to what a VARCHAR column of that length holds, so a longer
 * one gets 400 instead of failing in the database. MaxLength is not enough: it
 * counts a character and the variation selector after it (U+FE0F) as one, and
 * lets through twice what fits.
 */
export function MaxCharacters(max: number): PropertyDecorator {
  return ValidateBy({
    name: 'maxCharacters',
    constraints: [max],
    validator: {
      // Other types are left to the type validators
      validate: (value: unknown) =>
        typeof value !== 'string' || hasAtMostCharacters(value, max),
      defaultMessage: buildMessage(
        (prefix) =>
          `${prefix}$property must be shorter than or equal to $constraint1 characters`,
      ),
    },
  });
}
