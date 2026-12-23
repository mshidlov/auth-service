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
 * The stack of an error without the values it may quote, to pass to
 * `Logger.error`. A database error repeats submitted values in its message and
 * metadata ("Duplicate entry 'user@example.com' for key ..."), so only our own
 * HTTP exceptions keep their message. Other errors are described by type,
 * codes and violated index.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return `Thrown value of type ${typeof error}`;
  }
  const details =
    error instanceof HttpException
      ? error.message
      : databaseDetails(error as DatabaseErrorDetails);
  const frames = error.stack?.match(/^ {4}at .*$/gm) ?? [];
  return [`${error.name}: ${details}`, ...frames].join('\n');
}
