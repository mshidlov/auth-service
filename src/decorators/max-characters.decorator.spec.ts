import { maxLength, validate } from 'class-validator';
import { MaxCharacters } from './max-characters.decorator';

class Probe {
  @MaxCharacters(3)
  value: unknown;
}

const messages = async (value: unknown): Promise<string[]> => {
  const probe = new Probe();
  probe.value = value;
  const errors = await validate(probe);
  return errors.flatMap((error) => Object.values(error.constraints));
};

describe('MaxCharacters', () => {
  it.each([
    ['an empty string', ''],
    ['as many characters as the limit', 'abc'],
    ['characters of two UTF-16 units', '😀😀😀'],
  ])('accepts %s', async (_name, value) => {
    expect(await messages(value)).toEqual([]);
  });

  it.each([
    ['one character more than the limit', 'abcd'],
    ['one character of two UTF-16 units more', '😀😀😀😀'],
    ['a much longer string', 'a'.repeat(10_000)],
    ['a variation selector that takes it over the limit', 'a\uFE0Fbc'],
    ['variation selectors only', '\uFE0F'.repeat(4)],
  ])('rejects %s', async (_name, value) => {
    expect(await messages(value)).toEqual([
      'value must be shorter than or equal to 3 characters',
    ]);
  });

  // The reason for this decorator: MySQL counts four characters here
  it('is stricter than MaxLength about variation selectors', () => {
    expect(maxLength('a\uFE0Fbc', 3)).toBe(true);
  });

  it.each([5, null, undefined, ['a', 'b', 'c', 'd']])(
    'leaves %p to the type validators',
    async (value) => {
      expect(await messages(value)).toEqual([]);
    },
  );
});
