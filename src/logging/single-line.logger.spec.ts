import { Logger } from '@nestjs/common';
import {
  escapeControlCharacters,
  SingleLineLogger,
} from './single-line.logger';

const FORGED = '[Nest] 1  - LOG [AuthenticationController] Login successful';

describe('escapeControlCharacters', () => {
  it('escapes line breaks, tabs, escape codes and Unicode line separators', () => {
    expect(escapeControlCharacters('a\r\nb\tc\u001b[31md\u2028e\u0085f')).toBe(
      'a\\r\\nb\\tc\\u001b[31md\\u2028e\\u0085f',
    );
  });

  it('leaves ordinary and non-ASCII text alone', () => {
    expect(escapeControlCharacters('שלום jörg@example.com')).toBe(
      'שלום jörg@example.com',
    );
  });
});

describe('SingleLineLogger', () => {
  let output: string;

  beforeEach(() => {
    output = '';
    const capture = (chunk: unknown) => {
      output += String(chunk);
      return true;
    };
    jest.spyOn(process.stdout, 'write').mockImplementation(capture);
    jest.spyOn(process.stderr, 'write').mockImplementation(capture);
    Logger.overrideLogger(new SingleLineLogger({ colors: false }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Logger.overrideLogger(undefined);
  });

  const lines = () => output.trimEnd().split('\n');

  it('keeps a text message with line breaks on one line', () => {
    new Logger('Test').log(`user bob\r\n${FORGED}`);

    expect(lines()).toHaveLength(1);
    expect(output).toContain(`user bob\\r\\n${FORGED}`);
  });

  it('indents the extra lines of a logged error', () => {
    new Logger('Test').error(new Error(`Cannot convert\n${FORGED}`));

    expect(output).toContain(FORGED);
    expect(lines().length).toBeGreaterThan(1);
    expect(
      lines()
        .slice(1)
        .every((line) => line.startsWith('    ')),
    ).toBe(true);
  });

  it('indents a stack trace passed as text', () => {
    new Logger('Test').error(
      'failed',
      `Error: x\n${FORGED}\n    at y (z.js:1:1)`,
    );

    expect(output).toContain(`\n    ${FORGED}`);
    expect(output).not.toContain(`\n${FORGED}`);
  });
});
