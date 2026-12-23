import { describeError } from './describe-error';

describe('describeError', () => {
  it('drops a message line that looks like a stack frame', () => {
    const text = describeError(new Error('Duplicate entry\n    at secret'));

    expect(text).not.toContain('secret');
    expect(text).toContain('describe-error.spec.ts');
  });

  it('keeps the frames of an error without a message', () => {
    expect(describeError(new Error())).toContain('describe-error.spec.ts');
  });

  it.each(['', 'replaced'])(
    'keeps no frames when the message was changed to "%s"',
    (message) => {
      const error = new Error('Duplicate entry\n    at secret');
      // The stack text can be built on first use, so build it before the change
      expect(error.stack).toContain('secret');
      error.message = message;

      expect(describeError(error)).toBe('Error: {}');
    },
  );

  const circular: Record<string, unknown> = {};
  circular.self = circular;
  it.each([
    ['a stack that is not text', { stack: { value: 5 } }],
    ['a BigInt code', { code: { value: 1n } }],
    ['a circular code', { code: { value: circular } }],
    [
      'a throwing getter',
      {
        message: {
          get: (): string => {
            throw new Error('secret');
          },
        },
      },
    ],
  ])('does not throw on %s', (_name, properties: PropertyDescriptorMap) => {
    const error = Object.defineProperties(new Error('secret'), properties);

    expect(describeError(error)).toBe('Error that could not be described');
  });

  it('describes a thrown value that is not an error by its type', () => {
    expect(describeError('secret')).toBe('Thrown value of type string');
  });
});
