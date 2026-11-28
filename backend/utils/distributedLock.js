const crypto = require("crypto");
const { performance } = require("perf_hooks");
const SystemLock = require("../models/SystemLock");
const { withTransactionRetry } = require("./transactionRetry");
const {
  LockOwnershipLostError,
  LockAcquisitionTimeoutError,
} = require("./lockErrors");

const CHEST_RANGE_MUTEX = "CHEST_RANGE_MUTEX";

/**
 * Execute `fn(lockHandle)` while holding a distributed SystemLock with:
 * - Majority+journaled lock acquisition & monotonic fencingToken
 * - Single-flight monotonic-clock heartbeat during non-tx work & retry backoff
 * - Pause/drain before every transaction attempt + synchronous server-time lease refresh
 * - Automatic `verifyAndTouchLockInTx(session)` before transaction commit
 * - Fencing-token-guarded `releaseLock` in `finally`
 *
 * @param {string} lockId
 * @param {Function} fn - async (lockHandle) => result
 * @param {object} [options]
 * @param {number} [options.leaseDurationMs=30000]
 * @param {number} [options.heartbeatIntervalMs=10000]
 * @param {number} [options.maxLifetimeMs=120000]
 * @param {number} [options.maxAcquireAttempts=5]
 * @param {number} [options.acquireBackoffMs=100]
 * @param {number} [options.txExtendMs=15000]
 * @param {number} [options.txTimeoutMs=20000]
 * @param {string|object|null} [options.activeGroupId=null]
 * @param {string} [options.busyMessage]
 * @param {Function} [options.onRenewSecondaryLease] - Optional async (workerToken, fencingToken) => boolean
 * @param {Function} [options.onHeartbeatTick] - Optional test/instrumentation hook
 * @returns {Promise<any>}
 */
async function withDistributedLock(lockId, fn, options = {}) {
  const leaseDurationMs = options.leaseDurationMs ?? 30000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 10000;
  const maxLifetimeMs = options.maxLifetimeMs ?? 120000;
  const maxAcquireAttempts = options.maxAcquireAttempts ?? 5;
  const acquireBackoffMs = options.acquireBackoffMs ?? 100;
  const txExtendMs = options.txExtendMs ?? Math.min(15000, Math.floor(leaseDurationMs / 2) || 1000);
  const defaultTxTimeoutMs =
    options.txTimeoutMs !== undefined
      ? options.txTimeoutMs
      : Math.max(500, Math.min(20000, Math.floor(leaseDurationMs * 0.67)));
  const activeGroupId = options.activeGroupId ?? null;
  const busyMessage =
    options.busyMessage ||
    "Another operation is currently in progress. Please retry in a few seconds.";

  const workerToken = crypto.randomUUID();
  let acquired = false;
  let fencingToken = 0;

  for (let attempt = 0; attempt < maxAcquireAttempts; attempt++) {
    const lockResult = await SystemLock.acquireLock(
      lockId,
      workerToken,
      leaseDurationMs,
      activeGroupId
    );
    if (lockResult.acquired) {
      acquired = true;
      fencingToken = lockResult.fencingToken;
      break;
    }
    if (attempt < maxAcquireAttempts - 1) {
      const delay = acquireBackoffMs * (attempt + 1) + Math.floor(Math.random() * 40);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  if (!acquired) {
    throw new LockAcquisitionTimeoutError(busyMessage);
  }

  const acquiredAtMono = performance.now();
  let lastConfirmedAtMono = acquiredAtMono;
  let heartbeatTimer = null;
  let heartbeatPaused = false;
  let released = false;
  let inFlightRenewal = null;
  let lockLost = false;
  let lockLossError = null;
  let secondaryLeaseRenewer =
    typeof options.onRenewSecondaryLease === "function"
      ? options.onRenewSecondaryLease
      : null;

  let resolveLossSignal;
  const lossSignalPromise = new Promise((resolve) => {
    resolveLossSignal = resolve;
  });

  function markLockLost(reason) {
    if (!lockLost) {
      lockLost = true;
      lockLossError =
        reason instanceof LockOwnershipLostError
          ? reason
          : new LockOwnershipLostError(
              typeof reason === "string"
                ? reason
                : `Lock '${lockId}' ownership lost (fencingToken=${fencingToken})`
            );
      clearHeartbeatTimer();
      resolveLossSignal(lockLossError);
    }
    return lockLossError;
  }

  function clearHeartbeatTimer() {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  async function executeRenewalOnce(source) {
    if (lockLost || released) return false;

    const elapsedLifetime = performance.now() - acquiredAtMono;
    if (elapsedLifetime >= maxLifetimeMs) {
      markLockLost(`Lock '${lockId}' exceeded max lifetime (${maxLifetimeMs}ms)`);
      return false;
    }

    if (typeof options.onHeartbeatTick === "function") {
      options.onHeartbeatTick({ source, lockId, workerToken, fencingToken });
    }

    try {
      const { renewed } = await SystemLock.renewLock(
        lockId,
        workerToken,
        fencingToken,
        leaseDurationMs
      );
      if (!renewed) {
        markLockLost(
          `Lock '${lockId}' renewal rejected during ${source} (fencingToken=${fencingToken})`
        );
        return false;
      }

      if (secondaryLeaseRenewer) {
        const secondaryOk = await secondaryLeaseRenewer(workerToken, fencingToken);
        if (secondaryOk === false) {
          markLockLost(
            `Secondary lease renewal rejected during ${source} (fencingToken=${fencingToken})`
          );
          return false;
        }
      }

      lastConfirmedAtMono = performance.now();
      return true;
    } catch (err) {
      // Transient renewal error: never assume ownership beyond last confirmed lease window
      if (performance.now() - lastConfirmedAtMono >= leaseDurationMs) {
        markLockLost(
          `Lock '${lockId}' lease expired after renewal failure: ${err.message}`
        );
      }
      return false;
    }
  }

  function startHeartbeatTimer() {
    if (heartbeatTimer !== null || heartbeatPaused || lockLost || released) return;
    if (heartbeatIntervalMs <= 0) return;

    heartbeatTimer = setInterval(() => {
      if (heartbeatPaused || lockLost || released || inFlightRenewal) return;
      inFlightRenewal = executeRenewalOnce("heartbeat").finally(() => {
        inFlightRenewal = null;
      });
    }, heartbeatIntervalMs);

    if (typeof heartbeatTimer.unref === "function") {
      heartbeatTimer.unref();
    }
  }

  async function pauseHeartbeat() {
    heartbeatPaused = true;
    clearHeartbeatTimer();
    if (inFlightRenewal) {
      await inFlightRenewal;
    }
  }

  function resumeHeartbeat() {
    if (lockLost || released) return;
    heartbeatPaused = false;
    startHeartbeatTimer();
  }

  async function refreshLeaseNow() {
    if (lockLost) {
      throw lockLossError;
    }
    const ok = await executeRenewalOnce("pre-attempt");
    if (!ok) {
      throw (
        lockLossError ||
        markLockLost(
          `Lock '${lockId}' failed pre-attempt ownership verification (fencingToken=${fencingToken})`
        )
      );
    }
    return true;
  }

  function setSecondaryLeaseRenewer(renewerFn) {
    secondaryLeaseRenewer = typeof renewerFn === "function" ? renewerFn : null;
  }

  async function verifyAndTouchInTx(session, customExtendMs) {
    if (lockLost) {
      throw lockLossError;
    }
    try {
      return await SystemLock.verifyAndTouchLockInTx(
        lockId,
        workerToken,
        fencingToken,
        session,
        customExtendMs ?? txExtendMs
      );
    } catch (err) {
      if (err instanceof LockOwnershipLostError || err?.name === "LockOwnershipLostError") {
        markLockLost(err);
      }
      throw err;
    }
  }

  async function runTransaction(operationName, txCallback, txOptions = {}) {
    const skipPreAttemptRefresh = Boolean(txOptions.skipPreAttemptRefresh);
    const effectiveTxTimeoutMs =
      txOptions.txTimeoutMs !== undefined
        ? txOptions.txTimeoutMs
        : defaultTxTimeoutMs;

    return withTransactionRetry(
      operationName,
      async (session) => {
        if (lockLost) {
          throw lockLossError;
        }
        const res = await txCallback(session);
        if (lockLost) {
          throw lockLossError;
        }
        await verifyAndTouchInTx(session, txOptions.extendMs ?? txExtendMs);
        return res;
      },
      {
        ...txOptions,
        txTimeoutMs: effectiveTxTimeoutMs,
        beforeAttempt: async (attempt) => {
          await pauseHeartbeat();
          if (lockLost) {
            throw lockLossError;
          }
          if (!skipPreAttemptRefresh || attempt > 1) {
            await refreshLeaseNow();
          }
          if (typeof txOptions.beforeAttempt === "function") {
            await txOptions.beforeAttempt(attempt);
          }
        },
        afterAttemptAbort: async (err, attempt, willRetry) => {
          if (typeof txOptions.afterAttemptAbort === "function") {
            await txOptions.afterAttemptAbort(err, attempt, willRetry);
          }
          if (willRetry && !lockLost && !released) {
            resumeHeartbeat();
          }
        },
        waitForBackoff: async (backoffMs) => {
          let timerId;
          const sleepPromise = new Promise((resolve) => {
            timerId = setTimeout(resolve, backoffMs);
          });
          try {
            await Promise.race([sleepPromise, lossSignalPromise]);
          } finally {
            clearTimeout(timerId);
          }
        },
        shouldAbortRetry: () => (lockLost ? lockLossError : null),
      }
    );
  }

  // Start heartbeat for pre-transaction work
  startHeartbeatTimer();

  const lockHandle = {
    lockId,
    workerToken,
    fencingToken,
    isOwnershipLost: () => lockLost,
    getLossError: () => lockLossError,
    pauseHeartbeat,
    resumeHeartbeat,
    refreshLeaseNow,
    setSecondaryLeaseRenewer,
    verifyAndTouchInTx,
    runTransaction,
  };

  try {
    return await fn(lockHandle);
  } finally {
    released = true;
    await pauseHeartbeat();
    try {
      await SystemLock.releaseLock(lockId, workerToken, fencingToken);
    } catch (releaseErr) {
      // Non-fatal: lease expires automatically; do not mask committed results
      console.error(`[DistributedLock] Failed to release lock '${lockId}': ${releaseErr.message}`);
    }
  }
}

module.exports = {
  CHEST_RANGE_MUTEX,
  withDistributedLock,
  LockOwnershipLostError,
  LockAcquisitionTimeoutError,
};
