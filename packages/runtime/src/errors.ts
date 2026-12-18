// Typed markers on the runtime's throws, so a caller can tell a limit of this runtime from data the
// specification refuses without reading messages. The messages themselves are unchanged.

/**
 * - `not-implemented`: the data uses something this runtime does not implement (an `Executions`
 *   field, a `CurveInput` other than `Level`, an extension task type, ...).
 * - `data-refused`: valid for the schema, refused by a rule of the specification (a non-Instant
 *   cost, a circular attribute dependency, ...).
 * - `invalid-timeout`: an asynchronous activation request (§8.8.1) whose `TimeoutMs` is not finite and above zero.
 * - `request-identity-reused`: an attempt ID repeated with a different payload (§8.8.1: IDs are never reused).
 * - `request-budget-exhausted`: a new attempt ID beyond the controller's bound on the IDs it knows.
 * - `time-backwards`: the monotonic clock asked to move backwards (or by a non-finite amount).
 * - `checkpoint-unresolved`: a controller checkpoint (§13.8.3) that cannot be captured or restored
 *   as it is: a reference to a controller outside the group, or a name or attribute the controller lacks.
 * - The `PredictionErrorCode`s: a request or an authoritative update the prediction client
 *   (§13.4, §13.5) refuses; see `src/gc/prediction.ts`.
 */
export type RuntimeErrorCode = DataErrorCode | 'invalid-timeout' | 'request-identity-reused' | 'request-budget-exhausted' | 'time-backwards' | 'checkpoint-unresolved' | PredictionErrorCode;
/**
 * The prediction client's refusals: a Base out of sequence (`invalid-base`), a Sub or parent out of
 * order (`invalid-sub`, `invalid-parent`), an update whose watermark goes back or past what was
 * allocated, an outcome group unknown, repeated, partial, accepting a child of a rejected parent or
 * changing a terminal outcome, a watermark crossing a pending request, a receipt for an unknown
 * request, and a reconnect to the same or a retired epoch.
 */
export type PredictionErrorCode =
  | 'invalid-base' | 'invalid-sub' | 'invalid-parent' | 'watermark-decreasing' | 'watermark-beyond-allocation'
  | 'outcome-group-unknown-or-duplicate' | 'outcome-partial' | 'outcome-dependency' | 'outcome-changed'
  | 'watermark-crossed-pending' | 'unknown-request' | 'epoch-unchanged' | 'epoch-retired';
/** The codes that say data cannot be used: a limit of this runtime, or a rule of the specification. */
export type DataErrorCode = 'not-implemented' | 'data-refused';
export const isDataErrorCode = (c: RuntimeErrorCode | undefined): c is DataErrorCode => c === 'not-implemented' || c === 'data-refused';

/** An Error with a machine-readable `code`. */
export class UgasError extends Error {
  readonly code: RuntimeErrorCode;
  constructor(code: RuntimeErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/**
 * A scene the runtime refuses to load (§18.2): an authoring error, such as an override on an
 * attribute the controller does not register. A scene with one is not loaded at all (§18.2 rule
 * 11): no placement and no region of it exists. Code `data-refused`.
 */
export class SceneRefusedError extends UgasError {
  readonly scene: string;
  constructor(scene: string, message: string, options?: { cause?: unknown }) {
    super('data-refused', message, options);
    this.scene = scene;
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
