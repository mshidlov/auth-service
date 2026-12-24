import { BadRequestException } from '@nestjs/common';
import { VARCHAR_MAX_LENGTH } from '../../decorators';
import { createValidationPipe } from '../../validation-pipe';
import { UpdateUserDto } from './update-user.dto';

describe('UpdateUserDto', () => {
  const names = { firstName: 'Jane', lastName: 'Doe' };
  const validate = (body: object): Promise<unknown> =>
    createValidationPipe().transform(body, {
      type: 'body',
      metatype: UpdateUserDto,
    });
  const messages = async (body: object): Promise<string[]> => {
    const error: unknown = await validate(body).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    return (
      (error as BadRequestException).getResponse() as { message: string[] }
    ).message;
  };

  it('accepts names as long as their columns', async () => {
    const body = {
      firstName: 'a'.repeat(VARCHAR_MAX_LENGTH),
      lastName: '😀'.repeat(VARCHAR_MAX_LENGTH),
    };

    await expect(validate(body)).resolves.toEqual(body);
  });

  it.each(['firstName', 'lastName'])(
    'rejects a %s that is longer than its column',
    async (property) => {
      const tooLong = 'a'.repeat(VARCHAR_MAX_LENGTH + 1);

      expect(await messages({ ...names, [property]: tooLong })).toEqual([
        `${property} must be shorter than or equal to 191 characters`,
      ]);
    },
  );

  // MaxLength counts each pair as one character, the column counts two
  it('rejects a name whose variation selectors take it over the limit', async () => {
    const tooLong = 'a\uFE0F'.repeat(VARCHAR_MAX_LENGTH / 2 + 1);

    expect(await messages({ ...names, firstName: tooLong })).toEqual([
      'firstName must be shorter than or equal to 191 characters',
    ]);
  });

  it.each([
    'id',
    'username',
    'accountId',
    'isVerified',
    'isBlocked',
    'isDeleted',
    'tokenVersion',
  ])('rejects %s, which a client may not set', async (property) => {
    expect(await messages({ ...names, [property]: 1 })).toEqual([
      `property ${property} should not exist`,
    ]);
  });
});
