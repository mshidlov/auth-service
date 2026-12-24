import { BadRequestException } from '@nestjs/common';
import { createValidationPipe } from '../../validation-pipe';
import { CreateEmailAddressDto } from './create-email-address.dto';

describe('CreateEmailAddressDto', () => {
  const validate = (email: string): Promise<unknown> =>
    createValidationPipe().transform(
      { email },
      { type: 'body', metatype: CreateEmailAddressDto },
    );
  // 170 characters, the longest labels a domain name may have
  const domain = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(38)}.com`;

  it('accepts an address as long as its column', async () => {
    const email = `${'u'.repeat(20)}@${domain}`;

    expect(email).toHaveLength(191);
    await expect(validate(email)).resolves.toEqual({ email });
  });

  // MaxLength counts this local part as 16 characters, the column counts 32
  it('rejects an address whose variation selectors take it over the limit', async () => {
    const email = `${'a\uFE0F'.repeat(16)}@${domain}`;

    const error: unknown = await validate(email).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      message: ['email must be shorter than or equal to 191 characters'],
    });
  });
});
