import { ConsoleLogger, LogLevel } from '@nestjs/common';
import { requestLogPrefix } from './request-context';

/**
 * Escapes line breaks and other control characters, so that a value taken from
 * a request cannot start a new log line or send escape codes to a terminal.
 */
export function escapeControlCharacters(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029]/gu, (character) => {
    switch (character) {
      case '\n':
        return '\\n';
      case '\r':
        return '\\r';
      case '\t':
        return '\\t';
      default:
        return `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
    }
  });
}

/** Keeps multi-line output readable, but never lets a line start at column 0. */
function indentContinuationLines(value: string): string {
  return value.replace(/\r(?!\n)/g, '\\r').replace(/\r?\n/g, '\n    ');
}

/**
 * Nest's console logger with protection against log injection: a text message
 * always takes one line, and the extra lines of errors, objects and stack
 * traces are indented so they cannot pass for separate log entries. Messages
 * logged during a request start with its id, client address and user id.
 */
export class SingleLineLogger extends ConsoleLogger {
  protected stringifyMessage(message: unknown, logLevel: LogLevel) {
    const resolved = this.resolveMessage(message);
    return typeof resolved === 'string'
      ? super.stringifyMessage(
          requestLogPrefix() + escapeControlCharacters(resolved),
          logLevel,
        )
      : requestLogPrefix() +
          indentContinuationLines(super.stringifyMessage(resolved, logLevel));
  }

  protected printStackTrace(stack: string) {
    super.printStackTrace(stack && indentContinuationLines(stack));
  }
}
