const mongoose = require("mongoose");
const {
  LockOwnershipLostError,
  TransactionDeadlineExceededError,
  MissingTransactionSessionError,
} = require("./lockErrors");
const { runWithTransactionContext } = require("./txSessionGuard");

class CommitAmbiguityError extends Error {
  constructor(message, originalError) {
    super(message);
    this.name = "CommitAmbiguityError";
    this.originalError = originalError;
    this.statusCode = 503;
    this.isRetryable = false;
  }
}

/**
 * Internal non-MongoError sentinel so ClientSession.withTransaction aborts once
 * cleanly and returns control to our outer heartbeat-aware retry loop.
 */
class RetryableAttemptError extends Error {
  constructor(cause) {
    super(cause?.message || "Retryable transaction conflict");
    this.name = "RetryableAttemptError";
    this.cause = cause;
  }
}

function isNonRetryableError(error) {
  if (!error) return false;
  if (error.isRetryable === false) return true;
  if (
    error instanceof LockOwnershipLostError ||
    error instanceof TransactionDeadlineExceededError ||
    error instanceof MissingTransactionSessionError ||
    error instanceof CommitAmbiguityError
  ) {
    return true;
  }
  const nonRetryableNames = new Set([
    "LockOwnershipLostError",
    "TransactionDeadlineExceededError",
    "MissingTransactionSessionError",
    "CommitAmbiguityError",
    "MongoOperationTimeoutError",
  ]);
  return nonRetryableNames.has(error.name);
}

function isRetryableMongoConflict(error) {
  if (!error || isNonRetryableError(error)) return false;
  const isTransient = Boolean(
    typeof error.hasErrorLabel === "function" &&
      error.hasErrorLabel("TransientTransactionError")
  );
  const isWriteConflict = error.code === 112;
  return isTransient || isWriteConflict;
}

/**
 * Execute an operation within a multi-document MongoDB transaction with bounded retries,
 * native MongoDB Driver 7.1 CSOT (Client-Side Operations Timeout), snapshot readConcern,
 * majority writeConcern, AsyncLocalStorage session enforcement, and optional outer
 * lock-heartbeat lifecycle hooks.
 *
 * @param {string} operationName - Label for logging and tracing
 * @param {Function} callback - Async function receiving (session)
 * @param {object} [options]
 * @param {number} [options.maxRetries=5] - Maximum outer retry attempts
 * @param {number|null} [options.txTimeoutMs=20000] - Per-attempt CSOT timeoutMS (< 30s lock lease)
 * @param {object} [options.readConcern={ level: "snapshot" }]
 * @param {object} [options.writeConcern={ w: "majority" }]
 * @param {Function} [options.beforeAttempt] - async (attempt) => void
 * @param {Function} [options.afterAttemptAbort] - async (error, attempt, willRetry) => void
 * @param {Function} [options.waitForBackoff] - async (backoffMs) => void
 * @param {Function} [options.shouldAbortRetry] - () => Error | null
 * @param {number} [options.baseBackoffMs=50] - Base exponential backoff in ms
 * @returns {Promise<any>}
 */
const withTransactionRetry = async (
  operationName,
  callback,
  options = {}
) => {
  const maxRetries = options.maxRetries || 5;
  const txTimeoutMs =
    options.txTimeoutMs === undefined ? 20000 : options.txTimeoutMs;
  const readConcern = options.readConcern || { level: "snapshot" };
  const writeConcern = options.writeConcern || { w: "majority" };
  const baseBackoffMs =
    typeof options.baseBackoffMs === "number" ? options.baseBackoffMs : 50;

  let attempt = 1;

  while (attempt <= maxRetries) {
    if (typeof options.beforeAttempt === "function") {
      await options.beforeAttempt(attempt);
    }

    const session = await mongoose.startSession();
    let sessionEnded = false;

    const txOptions = {
      readConcern,
      writeConcern,
    };
    if (typeof txTimeoutMs === "number" && txTimeoutMs > 0) {
      txOptions.timeoutMS = txTimeoutMs;
    }

    try {
      let callbackResult;

      await session.withTransaction(async (activeSession) => {
        try {
          callbackResult = await runWithTransactionContext(
            { session: activeSession, operationName },
            () => callback(activeSession)
          );
        } catch (innerErr) {
          if (isNonRetryableError(innerErr)) {
            throw innerErr;
          }
          if (isRetryableMongoConflict(innerErr)) {
            // Wrap in non-MongoError so driver's withTransaction aborts once and exits
            // cleanly to our outer heartbeat-aware retry loop.
            throw new RetryableAttemptError(innerErr);
          }
          throw innerErr;
        }
      }, txOptions);

      return callbackResult;
    } catch (rawError) {
      await session.endSession();
      sessionEnded = true;

      const error =
        rawError instanceof RetryableAttemptError ? rawError.cause : rawError;

      // Preserve CommitAmbiguityError contract if commit result remained unknown
      if (
        typeof error?.hasErrorLabel === "function" &&
        error.hasErrorLabel("UnknownTransactionCommitResult")
      ) {
        if (typeof options.afterAttemptAbort === "function") {
          await options.afterAttemptAbort(error, attempt, false);
        }
        throw new CommitAmbiguityError(
          `[${operationName}] Transaction commit status ambiguous`,
          error
        );
      }

      if (isNonRetryableError(error)) {
        if (typeof options.afterAttemptAbort === "function") {
          await options.afterAttemptAbort(error, attempt, false);
        }
        throw error;
      }

      const retryable = isRetryableMongoConflict(error);
      const willRetry = Boolean(retryable && attempt < maxRetries);

      if (typeof options.afterAttemptAbort === "function") {
        await options.afterAttemptAbort(error, attempt, willRetry);
      }

      if (!willRetry) {
        throw error;
      }

      const backoffMs = Math.min(
        baseBackoffMs * Math.pow(2, attempt - 1) + Math.random() * 50,
        1000
      );
      console.warn(
        `[${operationName}] Concurrency conflict (${error.code === 112 ? "WriteConflict 112" : "TransientTransactionError"}). Retrying in ${Math.round(backoffMs)}ms (attempt ${attempt + 1}/${maxRetries})`
      );
      attempt++;

      if (typeof options.waitForBackoff === "function") {
        await options.waitForBackoff(backoffMs);
      } else {
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }

      if (typeof options.shouldAbortRetry === "function") {
        const abortErr = options.shouldAbortRetry();
        if (abortErr) {
          throw abortErr;
        }
      }
    } finally {
      if (!sessionEnded) {
        await session.endSession();
      }
    }
  }
};

module.exports = {
  withTransactionRetry,
  CommitAmbiguityError,
  TransactionDeadlineExceededError,
};
