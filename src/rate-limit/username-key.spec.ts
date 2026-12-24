import { normalizeUsername, usernameKey } from './username-key';

// Every character of the collation is compared in test/username-key.e2e-spec.ts
describe('usernameKey', () => {
  it.each([
    ['letter case', 'JOHN99'],
    ['accents', 'jöhn99'],
    ['combining accents', 'jo\u0308hn99'],
    ['trailing spaces', 'john99   '],
    ['a trailing no-break space', 'john99\u00a0'],
    ['fullwidth letters', '\uff4aohn99'],
    ['digits of another script', 'john\u0669\u0669'],
    ['an invisible character', 'jo\u200bhn99'],
    ['a control character', 'jo\u0000hn99'],
  ])('is the same for %s', (_name, spelling) => {
    expect(usernameKey(spelling)).toBe(usernameKey('john99'));
  });

  it.each([
    ['stra\u00dfe', 'strasse'],
    ['\u0152uvre', 'oeuvre'],
    ['\u05e9\u05dc\u05d5\u05dd', '\u05e9\u05dc\u05d5\u05de'],
    ['a\u{1f600}', 'a\u{1f680}'],
    ['a\ud800', 'a\ufffd'],
  ])('is the same for %p and %p', (one, other) => {
    expect(usernameKey(one)).toBe(usernameKey(other));
  });

  it.each([
    [' john99', 'john99'],
    ['john-99', 'john99'],
    ['\u05e9\u05dc\u05d5\u05dd', '\u05d3\u05d5\u05d3'],
  ])('differs for %p and %p', (one, other) => {
    expect(usernameKey(one)).not.toBe(usernameKey(other));
  });

  it('does not contain the username', () => {
    expect(normalizeUsername('John99')).toBe('john99');
    expect(usernameKey('John99').toLowerCase()).not.toContain('john99');
  });

  it.each([
    undefined,
    null,
    42,
    ['john99'],
    { name: 'john99' },
    'a'.repeat(1001),
    `john99${'\ufe0f'.repeat(1000)}`,
  ])('is undefined for %p', (value) => {
    expect(usernameKey(value)).toBeUndefined();
  });
});
