import { ValidationPipe } from '@nestjs/common';

/**
 * The pipe for every request body. A property that the DTO does not declare
 * gets 400, so no handler receives a field that nothing has validated, and a
 * client notices a misspelled one.
 *
 * `transform` stays off. With it the pipe converts route parameters with
 * Number() before ParseIntPipe sees them, which then accepts `0x10` and `1e3`.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
}
