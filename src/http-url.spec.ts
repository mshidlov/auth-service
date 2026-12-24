import { parseHttpUrl } from './http-url';

describe('parseHttpUrl', () => {
  it.each([undefined, ''])('treats %p as not set', (value) => {
    expect(parseHttpUrl('NAME', value)).toBeUndefined();
  });

  it('accepts an https URL', () => {
    expect(parseHttpUrl('NAME', 'https://app.test/a').href).toBe(
      'https://app.test/a',
    );
  });

  it.each(['app.test', 'javascript:alert(1)', 'localhost:3000'])(
    'rejects %s',
    (value) => {
      expect(() => parseHttpUrl('NAME', value)).toThrow(
        'NAME must be an http(s) URL',
      );
    },
  );
});
