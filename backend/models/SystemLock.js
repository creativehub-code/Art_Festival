const mongoose = require("mongoose");
const { LockOwnershipLostError } = require("../utils/lockErrors");
const { applyTxSessionGuard } = require("../utils/txSessionGuard");

const systemLockSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
      trim: true,
    },
    lockedBy: {
      type: String,
      default: null,
    },
    isLocked: {
      type: Boolean,
      default: false,
    },
    leaseExpiresAt: {
      type: Date,
      default: null,
    },
    fencingToken: {
      type: Number,
      default: 0,
    },
    activeGroupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

applyTxSessionGuard(systemLockSchema);

function toObjectIdOrNull(value) {
  if (!value) return null;
  if (value instanceof mongoose.Types.ObjectId) return value;
  return new mongoose.Types.ObjectId(String(value));
}

/**
 * Acquire distributed lock atomically using MongoDB server time ($$NOW),
 * monotonic fencing token, E11000-safe initialization, and majority+journaled durability.
 *
 * @param {string} lockId - Unique lock identifier (e.g. 'CHEST_RANGE_MUTEX')
 * @param {string} workerToken - UUID identifying the requester
 * @param {number} [leaseDurationMs=30000] - Lease duration in ms
 * @param {mongoose.Types.ObjectId|string|null} [activeGroupId=null] - Optional group being locked
 * @returns {Promise<{ acquired: boolean, lock?: object, fencingToken?: number }>}
 */
systemLockSchema.statics.acquireLock = async function (
  lockId,
  workerToken,
  leaseDurationMs = 30000,
  activeGroupId = null
) {
  const groupObjId = toObjectIdOrNull(activeGroupId);

  // 1. Ensure lock document exists; safely absorb concurrent cold-start E11000 upsert race
  try {
    await this.updateOne(
      { _id: lockId },
      {
        $setOnInsert: {
          isLocked: false,
          fencingToken: 0,
          lockedBy: null,
          leaseExpiresAt: null,
          activeGroupId: null,
        },
      },
      {
        upsert: true,
        writeConcern: { w: "majority", j: true },
      }
    );
  } catch (err) {
    if (err?.code !== 11000) {
      throw err;
    }
  }

  // 2. Conditionally acquire (or steal expired) lock using MongoDB $$NOW & w:majority+j:true
  const lock = await this.findOneAndUpdate(
    {
      _id: lockId,
      $expr: {
        $or: [
          { $eq: ["$isLocked", false] },
          { $eq: ["$leaseExpiresAt", null] },
          { $lte: ["$leaseExpiresAt", "$$NOW"] },
        ],
      },
    },
    [
      {
        $set: {
          isLocked: true,
          lockedBy: workerToken,
          activeGroupId: groupObjId,
          fencingToken: { $add: [{ $ifNull: ["$fencingToken", 0] }, 1] },
          leaseExpiresAt: {
            $dateAdd: {
              startDate: "$$NOW",
              unit: "millisecond",
              amount: leaseDurationMs,
            },
          },
          updatedAt: "$$NOW",
        },
      },
    ],
    {
      returnDocument: "after",
      timestamps: false,
      updatePipeline: true,
      writeConcern: { w: "majority", j: true },
    }
  );

  if (lock && lock.lockedBy === workerToken) {
    return { acquired: true, lock, fencingToken: lock.fencingToken };
  }

  return { acquired: false };
};

/**
 * Renew an existing unexpired lock owned by (workerToken, fencingToken) using MongoDB $$NOW.
 *
 * @param {string} lockId
 * @param {string} workerToken
 * @param {number} fencingToken
 * @param {number} [leaseDurationMs=30000]
 * @returns {Promise<{ renewed: boolean, lock: object|null }>}
 */
systemLockSchema.statics.renewLock = async function (
  lockId,
  workerToken,
  fencingToken,
  leaseDurationMs = 30000
) {
  const lock = await this.findOneAndUpdate(
    {
      _id: lockId,
      isLocked: true,
      lockedBy: workerToken,
      fencingToken,
      $expr: { $gt: ["$leaseExpiresAt", "$$NOW"] },
    },
    [
      {
        $set: {
          leaseExpiresAt: {
            $dateAdd: {
              startDate: "$$NOW",
              unit: "millisecond",
              amount: leaseDurationMs,
            },
          },
          updatedAt: "$$NOW",
        },
      },
    ],
    {
      returnDocument: "after",
      timestamps: false,
      updatePipeline: true,
      writeConcern: { w: "majority" },
    }
  );

  return { renewed: Boolean(lock), lock };
};

/**
 * Verify lock ownership and unexpired server-time lease INSIDE an active MongoDB transaction
 * immediately prior to commit. Mutates the lock document to participate in WiredTiger
 * write-conflict detection against competing acquisitions.
 *
 * @param {string} lockId
 * @param {string} workerToken
 * @param {number} fencingToken
 * @param {mongoose.ClientSession} session
 * @param {number} [extendMs=15000]
 * @returns {Promise<object>}
 */
systemLockSchema.statics.verifyAndTouchLockInTx = async function (
  lockId,
  workerToken,
  fencingToken,
  session,
  extendMs = 15000
) {
  if (!session) {
    throw new Error("verifyAndTouchLockInTx requires an active MongoDB session");
  }

  const lock = await this.findOneAndUpdate(
    {
      _id: lockId,
      isLocked: true,
      lockedBy: workerToken,
      fencingToken,
      $expr: { $gt: ["$leaseExpiresAt", "$$NOW"] },
    },
    [
      {
        $set: {
          leaseExpiresAt: {
            $dateAdd: {
              startDate: "$$NOW",
              unit: "millisecond",
              amount: extendMs,
            },
          },
          updatedAt: "$$NOW",
        },
      },
    ],
    {
      session,
      returnDocument: "after",
      timestamps: false,
      updatePipeline: true,
    }
  );

  if (!lock) {
    throw new LockOwnershipLostError(
      `Lock '${lockId}' ownership lost or lease expired (fencingToken=${fencingToken})`
    );
  }

  return lock;
};

/**
 * Release distributed lock only if still owned by (workerToken, fencingToken).
 *
 * @param {string} lockId
 * @param {string} workerToken
 * @param {number} [fencingToken]
 * @returns {Promise<boolean>}
 */
systemLockSchema.statics.releaseLock = async function (
  lockId,
  workerToken,
  fencingToken
) {
  const filter = {
    _id: lockId,
    lockedBy: workerToken,
  };
  if (typeof fencingToken === "number") {
    filter.fencingToken = fencingToken;
  }

  const result = await this.findOneAndUpdate(
    filter,
    [
      {
        $set: {
          isLocked: false,
          lockedBy: null,
          leaseExpiresAt: null,
          activeGroupId: null,
          updatedAt: "$$NOW",
        },
      },
    ],
    {
      returnDocument: "after",
      timestamps: false,
      updatePipeline: true,
      writeConcern: { w: "majority" },
    }
  );

  return Boolean(result && !result.isLocked);
};

const SystemLock = mongoose.model("SystemLock", systemLockSchema);
SystemLock.LockOwnershipLostError = LockOwnershipLostError;

module.exports = SystemLock;
