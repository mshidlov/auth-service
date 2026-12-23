import { HttpException } from '@nestjs/common';

/** The parts of a Prisma or driver error that never contain a submitted value. */
interface DatabaseErrorDetails {
  code?: string;
  meta?: {
    driverAdapterError?: {
      cause?: { originalCode?: string; constraint?: { index?: string } };
    };
  };
}

function databaseDetails(error: DatabaseErrorDetails): string {
  const cause = error.meta?.driverAdapterError?.cause;
  // JSON.stringify leaves out what is undefined
  return JSON.stringify({
    code: error.code,
    databaseCode: cause?.originalCode,
    index: cause?.constraint?.index,
  });
}

/**
 * The stack starts with the message, whose lines can look like frames, so only
 * what follows the message counts. Without a message the first line is just the
 * error name; anything else means the message was changed after the fact.
 */
function stackFrames({ stack = '', message }: Error): string[] {
  const start = message
    ? stack.indexOf(message)
    : stack.search(/^[^:\n]*(: )?\n/);
  return start < 0
    ? []
    : (stack.slice(start + message.length).match(/^ {4}at .*$/gm) ?? []);
}

/**
 * The stack of an error without the values it may quote, to pass to
 * `Logger.error`. A database error repeats submitted values in its message and
 * metadata ("Duplicate entry 'user@example.com' for key ..."), so only our own
 * HTTP exceptions keep their message. Other errors are described by type,
 * codes and violated index. Never throws, so it is safe in a catch block.
 */
export function describeError(error: unknown): string {
  try {
    if (!(error instanceof Error)) {
      return `Thrown value of type ${typeof error}`;
    }
    const details =
      error instanceof HttpException
        ? error.message
        : databaseDetails(error as DatabaseErrorDetails);
    return [`${error.name}: ${details}`, ...stackFrames(error)].join('\n');
  } catch {
    return 'Error that could not be described';
  }
}
