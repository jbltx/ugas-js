// Typed markers on the runtime's throws, so a caller can tell a limit of this runtime from data the
// specification refuses without reading messages. The messages themselves are unchanged.

/**
 * - `not-implemented`: the data uses something this runtime does not implement (an `Executions`
 *   field, a curve, an extension task type, ...).
 * - `data-refused`: valid for the schema, refused by a rule of the specification (a non-Instant
 *   cost, a circular attribute dependency, ...).
 */
export type RuntimeErrorCode = 'not-implemented' | 'data-refused';

/** An Error with a machine-readable `code`. */
export class UgasError extends Error {
  readonly code: RuntimeErrorCode;
  constructor(code: RuntimeErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/** The code of an error or of the first coded error in its `cause` chain. */
export function errorCode(e: unknown): RuntimeErrorCode | undefined {
  for (let x = e, depth = 0; x instanceof Error && depth < 32; x = x.cause, depth++)
    if (x instanceof UgasError) return x.code;
  return undefined;
}

/** A new Error with `message` that keeps the code of `cause` (a wrapping rethrow). */
export function rethrown(message: string, cause: unknown): Error {
  const code = errorCode(cause);
  return code ? new UgasError(code, message, { cause }) : new Error(message, { cause });
}
