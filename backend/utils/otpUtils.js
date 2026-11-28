const crypto = require("crypto");
const mongoose = require("mongoose");
const OtpChallenge = require("../models/OtpChallenge");
const { isValidStrictEmail, normalizeEmail } = require("./institutionTokenUtils");
const { withTransactionRetry } = require("./transactionRetry");
const { runOutsideTransactionContext } = require("./txSessionGuard");
const { sendOtpEmail } = require("./emailService");

const {
  MAX_OTP_ATTEMPTS,
  OTP_TTL_MS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_CLEANUP_RETENTION_MS,
  OTP_PURPOSES,
} = OtpChallenge;

const OTP_SIX_DIGIT_REGEX = /^\d{6}$/;
const HMAC_HEX_REGEX = /^[a-f0-9]{64}$/;

class OtpCooldownError extends Error {
  constructor(retryAfterSeconds = 60) {
    const secs = Math.max(1, Math.ceil(retryAfterSeconds));
    super(`Please wait ${secs} second(s) before requesting a new verification code.`);
    this.name = "OtpCooldownError";
    this.statusCode = 429;
    this.retryAfterSeconds = secs;
    this.isRetryable = false;
  }
}

class OtpInvalidError extends Error {
  constructor(message = "Invalid verification code.", remainingAttempts = null) {
    super(message);
    this.name = "OtpInvalidError";
    this.statusCode = 401;
    this.remainingAttempts = remainingAttempts;
    this.isRetryable = false;
  }
}

class OtpLockedError extends Error {
  constructor(
    message = "Too many failed verification attempts. Please request a new verification code."
  ) {
    super(message);
    this.name = "OtpLockedError";
    this.statusCode = 423;
    this.isRetryable = false;
  }
}

class OtpExpiredError extends Error {
  constructor(message = "Verification code has expired. Please request a new code.") {
    super(message);
    this.name = "OtpExpiredError";
    this.statusCode = 401;
    this.isRetryable = false;
  }
}

class OtpAlreadyUsedError extends Error {
  constructor(message = "Verification code has already been used.") {
    super(message);
    this.name = "OtpAlreadyUsedError";
    this.statusCode = 409;
    this.isRetryable = false;
  }
}

/**
 * Generate a cryptographically secure 6-digit numeric OTP without modulo bias.
 * @returns {string}
 */
function generateSecureOtp() {
  return crypto.randomInt(0, 1000000).toString().padStart(6, "0");
}

/**
 * Resolve the server-side HMAC key for OTP hashing with domain separation.
 * @returns {Buffer}
 */
function getOtpHmacSecret() {
  const dedicated =
    typeof process.env.OTP_HMAC_SECRET === "string"
      ? process.env.OTP_HMAC_SECRET.trim()
      : "";
  if (dedicated) {
    return crypto
      .createHmac("sha256", dedicated)
      .update("AL_MAVAHIB_OTP_KEY_V1", "utf8")
      .digest();
  }

  const jwtSecret =
    typeof process.env.JWT_SECRET === "string" ? process.env.JWT_SECRET.trim() : "";
  if (jwtSecret) {
    return crypto
      .createHmac("sha256", jwtSecret)
      .update("AL_MAVAHIB_OTP_DERIVED_KEY_V1", "utf8")
      .digest();
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("OTP_HMAC_SECRET or JWT_SECRET must be configured in production");
  }

  // Deterministic non-production fallback strictly for local/test environments without env
  return crypto
    .createHmac("sha256", "dev-only-non-production-otp-secret")
    .update("AL_MAVAHIB_OTP_DEV_KEY_V1", "utf8")
    .digest();
}

function toObjectId(id, label) {
  if (id instanceof mongoose.Types.ObjectId) return id;
  if (typeof id === "string" && mongoose.Types.ObjectId.isValid(id)) {
    return new mongoose.Types.ObjectId(id);
  }
  throw new OtpInvalidError(`Invalid ${label}`);
}

function assertValidPurpose(purpose) {
  if (typeof purpose !== "string" || !OTP_PURPOSES.includes(purpose)) {
    throw new OtpInvalidError("Invalid OTP purpose");
  }
}

/**
 * Compute context-bound HMAC-SHA256 digest binding:
 * challengeId, purpose, targetId, emailNormalized, and 6-digit OTP.
 *
 * @returns {Buffer} 32-byte digest
 */
function computeOtpHmacBuffer({ challengeId, purpose, targetId, emailNormalized, otp }) {
  assertValidPurpose(purpose);
  const challengeObjId = toObjectId(challengeId, "challengeId");
  const targetObjId = toObjectId(targetId, "targetId");
  const normalized = normalizeEmail(emailNormalized);
  if (!isValidStrictEmail(normalized)) {
    throw new OtpInvalidError("Invalid email address");
  }
  if (typeof otp !== "string" || !OTP_SIX_DIGIT_REGEX.test(otp)) {
    throw new OtpInvalidError("Verification code must be a 6-digit number");
  }

  const canonical = `${challengeObjId.toString()}:${purpose}:${targetObjId.toString()}:${normalized}:${otp}`;
  return crypto.createHmac("sha256", getOtpHmacSecret()).update(canonical, "utf8").digest();
}

function computeOtpHmacHex(params) {
  return computeOtpHmacBuffer(params).toString("hex");
}

/**
 * Constant-time HMAC comparison using crypto.timingSafeEqual.
 */
function verifyOtpHmacConstantTime({
  storedHashHex,
  challengeId,
  purpose,
  targetId,
  emailNormalized,
  otp,
}) {
  if (typeof storedHashHex !== "string" || !HMAC_HEX_REGEX.test(storedHashHex)) {
    return false;
  }
  if (typeof otp !== "string" || !OTP_SIX_DIGIT_REGEX.test(otp)) {
    return false;
  }

  try {
    const storedBuf = Buffer.from(storedHashHex, "hex");
    const expectedBuf = computeOtpHmacBuffer({
      challengeId,
      purpose,
      targetId,
      emailNormalized,
      otp,
    });
    if (storedBuf.length !== 32 || expectedBuf.length !== 32) {
      return false;
    }
    return crypto.timingSafeEqual(storedBuf, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * Atomically issue a new OTP challenge using MongoDB server time ($$NOW),
 * enforcing the 60-second resend cooldown safely under concurrent resend requests.
 *
 * @returns {Promise<{ challengeId: ObjectId, targetId: ObjectId, otp: string, expiresAt: Date, resendCooldownUntil: Date }>}
 */
async function issueOtpChallenge({
  purpose,
  targetId = null,
  email,
  tokenVersionAtIssue = null,
  payloadSnapshot = null,
  ttlMs = OTP_TTL_MS,
  cooldownMs = OTP_RESEND_COOLDOWN_MS,
  cleanupRetentionMs = OTP_CLEANUP_RETENTION_MS,
}) {
  assertValidPurpose(purpose);
  const emailNormalized = normalizeEmail(email);
  if (!isValidStrictEmail(emailNormalized)) {
    throw new OtpInvalidError("Valid email address is required");
  }

  const challengeId = new mongoose.Types.ObjectId();
  const targetObjId = targetId
    ? toObjectId(targetId, "targetId")
    : new mongoose.Types.ObjectId();
  const otp = generateSecureOtp();
  const otpHash = computeOtpHmacHex({
    challengeId,
    purpose,
    targetId: targetObjId,
    emailNormalized,
    otp,
  });

  try {
    const createdDoc = await withTransactionRetry("issueOtpChallenge", async (session) => {
      // 1. Enforce server-time ($$NOW) resend cooldown against any non-invalidated recent challenge
      const recentCooldown = await OtpChallenge.findOne({
        purpose,
        emailNormalized,
        status: { $in: ["active", "locked", "used"] },
        $expr: { $gt: ["$resendCooldownUntil", "$$NOW"] },
      })
        .sort({ resendCooldownUntil: -1 })
        .session(session);

      if (recentCooldown) {
        const rawRemainingSec = Math.ceil(
          (recentCooldown.resendCooldownUntil.getTime() - Date.now()) / 1000
        );
        const boundedSec = Math.max(
          1,
          Math.min(Math.ceil(cooldownMs / 1000), Number.isFinite(rawRemainingSec) ? rawRemainingSec : 60)
        );
        throw new OtpCooldownError(boundedSec);
      }

      // 2. Invalidate any prior active challenge for this (purpose, emailNormalized)
      await OtpChallenge.updateMany(
        {
          purpose,
          emailNormalized,
          status: "active",
        },
        [
          {
            $set: {
              status: "invalidated",
              invalidatedAt: "$$NOW",
              updatedAt: "$$NOW",
            },
          },
        ],
        {
          session,
          timestamps: false,
          updatePipeline: true,
        }
      );

      // 3. Create new OTP challenge with all timestamps derived purely from MongoDB $$NOW
      const doc = await OtpChallenge.findOneAndUpdate(
        { _id: challengeId },
        [
          {
            $set: {
              purpose,
              targetId: targetObjId,
              emailNormalized,
              otpHash,
              status: "active",
              attempts: 0,
              expiresAt: {
                $dateAdd: { startDate: "$$NOW", unit: "millisecond", amount: ttlMs },
              },
              resendCooldownUntil: {
                $dateAdd: { startDate: "$$NOW", unit: "millisecond", amount: cooldownMs },
              },
              lockedAt: null,
              usedAt: null,
              invalidatedAt: null,
              tokenVersionAtIssue:
                typeof tokenVersionAtIssue === "number" ? tokenVersionAtIssue : null,
              payloadSnapshot: payloadSnapshot ?? null,
              cleanupAt: {
                $dateAdd: {
                  startDate: "$$NOW",
                  unit: "millisecond",
                  amount: cleanupRetentionMs,
                },
              },
              createdAt: "$$NOW",
              updatedAt: "$$NOW",
            },
          },
        ],
        {
          upsert: true,
          session,
          returnDocument: "after",
          timestamps: false,
          updatePipeline: true,
        }
      );

      return doc;
    });

    return {
      challengeId: createdDoc._id,
      targetId: createdDoc.targetId,
      otp,
      expiresAt: createdDoc.expiresAt,
      resendCooldownUntil: createdDoc.resendCooldownUntil,
    };
  } catch (err) {
    if (err instanceof OtpCooldownError) {
      throw err;
    }
    // Concurrent cold-start insert hit partial unique index uniq_active_otp_per_purpose_email
    if (err?.code === 11000) {
      throw new OtpCooldownError(Math.ceil(cooldownMs / 1000));
    }
    throw err;
  }
}

/**
 * Invalidate an active OTP challenge (e.g. when email delivery fails) and clear its
 * resend cooldown so the unsent OTP can never verify and the user can retry immediately.
 */
async function invalidateOtpChallenge(challengeId) {
  const challengeObjId = toObjectId(challengeId, "challengeId");
  const updated = await OtpChallenge.findOneAndUpdate(
    {
      _id: challengeObjId,
      status: "active",
    },
    [
      {
        $set: {
          status: "invalidated",
          invalidatedAt: "$$NOW",
          resendCooldownUntil: "$$NOW",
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
  return Boolean(updated);
}

/**
 * High-level helper: issue an OTP challenge and deliver it via Resend/mock transport.
 * On delivery failure, immediately invalidates the challenge and clears cooldown.
 * Never returns the raw OTP to callers.
 */
async function issueAndSendOtp({
  purpose,
  targetId = null,
  email,
  institutionName = "",
  tokenVersionAtIssue = null,
  payloadSnapshot = null,
  ttlMs = OTP_TTL_MS,
  cooldownMs = OTP_RESEND_COOLDOWN_MS,
  timeoutMs,
  fetchImpl,
}) {
  const issued = await issueOtpChallenge({
    purpose,
    targetId,
    email,
    tokenVersionAtIssue,
    payloadSnapshot,
    ttlMs,
    cooldownMs,
  });

  try {
    await sendOtpEmail({
      to: email,
      otp: issued.otp,
      purpose,
      institutionName,
      expiresInMinutes: Math.max(1, Math.round(ttlMs / 60000)),
      timeoutMs,
      fetchImpl,
    });
  } catch (emailErr) {
    await invalidateOtpChallenge(issued.challengeId).catch(() => {});
    throw emailErr;
  }

  return {
    challengeId: issued.challengeId,
    targetId: issued.targetId,
    expiresAt: issued.expiresAt,
    resendCooldownUntil: issued.resendCooldownUntil,
  };
}

/**
 * Atomically increment failed attempts using literal MAX_OTP_ATTEMPTS (5) and MongoDB $$NOW.
 * Runs outside any aborting verification transaction so failed attempts are ALWAYS durably recorded.
 */
async function recordFailedOtpAttempt({ challengeObjId, purpose, targetObjId, emailNormalized }) {
  // Always execute outside any caller transaction context so failed-attempt increments
  // and 5th-attempt lockout are durably committed and can NEVER be rolled back on error.
  return runOutsideTransactionContext(async () => {
    const updated = await OtpChallenge.findOneAndUpdate(
      {
        _id: challengeObjId,
        purpose,
        targetId: targetObjId,
        emailNormalized,
        status: "active",
        attempts: { $lt: MAX_OTP_ATTEMPTS },
        $expr: { $gt: ["$expiresAt", "$$NOW"] },
      },
      [
        {
          $set: {
            attempts: { $add: [{ $ifNull: ["$attempts", 0] }, 1] },
          },
        },
        {
          $set: {
            status: {
              $cond: [{ $gte: ["$attempts", MAX_OTP_ATTEMPTS] }, "locked", "active"],
            },
            lockedAt: {
              $cond: [{ $gte: ["$attempts", MAX_OTP_ATTEMPTS] }, "$$NOW", "$lockedAt"],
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

    if (!updated) {
      const current = await OtpChallenge.findOne({
        _id: challengeObjId,
        purpose,
        targetId: targetObjId,
        emailNormalized,
      }).lean();

      if (!current) throw new OtpInvalidError();
      if (current.status === "locked" || current.attempts >= MAX_OTP_ATTEMPTS) {
        throw new OtpLockedError();
      }
      if (current.status === "used") {
        throw new OtpAlreadyUsedError();
      }
      if (current.status === "invalidated") {
        throw new OtpInvalidError("Verification code is no longer valid. Please request a new code.");
      }
      throw new OtpExpiredError();
    }

    if (updated.status === "locked" || updated.attempts >= MAX_OTP_ATTEMPTS) {
      throw new OtpLockedError();
    }

    const remaining = Math.max(0, MAX_OTP_ATTEMPTS - updated.attempts);
    throw new OtpInvalidError(
      `Invalid verification code. ${remaining} attempt(s) remaining.`,
      remaining
    );
  });
}

/**
 * Verify an OTP in constant time with full context binding, durable atomic 5-attempt lockout,
 * MongoDB $$NOW expiry checks, and atomic single-use consumption (`active -> used`).
 *
 * When a caller passes `session`, the atomic consume runs inside `session` (caller's transaction);
 * failed-attempt checks/increments run BEFORE entering the consume step so wrong attempts are
 * never rolled back.
 *
 * @returns {Promise<object>} Consumed OtpChallenge document (without otpHash)
 */
async function verifyAndConsumeOtp({
  challengeId,
  purpose,
  targetId,
  email,
  otp,
  session = null,
}) {
  assertValidPurpose(purpose);
  const challengeObjId = toObjectId(challengeId, "challengeId");
  const targetObjId = toObjectId(targetId, "targetId");
  const emailNormalized = normalizeEmail(email);
  if (!isValidStrictEmail(emailNormalized)) {
    throw new OtpInvalidError("Invalid email address");
  }

  // Step 1: Single atomic read evaluating expiry strictly on MongoDB $$NOW (eliminates TOCTOU)
  const precheckAgg = OtpChallenge.aggregate([
    {
      $match: {
        _id: challengeObjId,
        purpose,
        targetId: targetObjId,
        emailNormalized,
      },
    },
    {
      $project: {
        otpHash: 1,
        status: 1,
        attempts: 1,
        isExpired: { $lte: ["$expiresAt", "$$NOW"] },
      },
    },
    { $limit: 1 },
  ]);
  if (session) precheckAgg.session(session);

  const [challenge] = await precheckAgg;
  if (!challenge) {
    throw new OtpInvalidError("Invalid verification code.");
  }

  if (challenge.status === "locked" || challenge.attempts >= MAX_OTP_ATTEMPTS) {
    throw new OtpLockedError();
  }
  if (challenge.status === "used") {
    throw new OtpAlreadyUsedError();
  }
  if (challenge.status === "invalidated") {
    throw new OtpInvalidError("Verification code is no longer valid. Please request a new code.");
  }
  if (challenge.isExpired) {
    throw new OtpExpiredError();
  }

  // Step 3: Constant-time HMAC comparison bound to (challengeId, purpose, targetId, emailNormalized, otp)
  const isMatch = verifyOtpHmacConstantTime({
    storedHashHex: challenge.otpHash,
    challengeId: challengeObjId,
    purpose,
    targetId: targetObjId,
    emailNormalized,
    otp: typeof otp === "string" ? otp.trim() : "",
  });

  if (!isMatch) {
    // Always record failed attempt durably (outside any aborting transaction)
    await recordFailedOtpAttempt({
      challengeObjId,
      purpose,
      targetObjId,
      emailNormalized,
    });
  }

  // Step 4: Atomic single-use consumption (active -> used) using MongoDB $$NOW
  const executeConsume = async (activeSession) => {
    const consumed = await OtpChallenge.findOneAndUpdate(
      {
        _id: challengeObjId,
        purpose,
        targetId: targetObjId,
        emailNormalized,
        status: "active",
        attempts: { $lt: MAX_OTP_ATTEMPTS },
        $expr: { $gt: ["$expiresAt", "$$NOW"] },
      },
      [
        {
          $set: {
            status: "used",
            usedAt: "$$NOW",
            updatedAt: "$$NOW",
          },
        },
      ],
      {
        session: activeSession,
        returnDocument: "after",
        timestamps: false,
        updatePipeline: true,
      }
    );

    if (!consumed) {
      // Re-read inside same session to classify why conditional consume failed
      const latest = await OtpChallenge.findById(challengeObjId)
        .session(activeSession)
        .lean();
      if (!latest) throw new OtpInvalidError();
      if (latest.status === "used") throw new OtpAlreadyUsedError();
      if (latest.status === "locked" || latest.attempts >= MAX_OTP_ATTEMPTS) {
        throw new OtpLockedError();
      }
      if (latest.status === "invalidated") {
        throw new OtpInvalidError("Verification code is no longer valid.");
      }
      throw new OtpExpiredError();
    }

    const safeObj = consumed.toObject();
    delete safeObj.otpHash;
    return safeObj;
  };

  if (session) {
    return executeConsume(session);
  }

  return withTransactionRetry("verifyAndConsumeOtp", executeConsume);
}

module.exports = {
  MAX_OTP_ATTEMPTS,
  OTP_TTL_MS,
  OTP_RESEND_COOLDOWN_MS,
  OtpCooldownError,
  OtpInvalidError,
  OtpLockedError,
  OtpExpiredError,
  OtpAlreadyUsedError,
  generateSecureOtp,
  getOtpHmacSecret,
  computeOtpHmacBuffer,
  computeOtpHmacHex,
  verifyOtpHmacConstantTime,
  issueOtpChallenge,
  invalidateOtpChallenge,
  issueAndSendOtp,
  verifyAndConsumeOtp,
};
