const mongoose = require("mongoose");
const { isValidStrictEmail, normalizeEmail } = require("../utils/institutionValidationUtils");
const { applyTxSessionGuard } = require("../utils/txSessionGuard");

const MAX_OTP_ATTEMPTS = 5;
const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_CLEANUP_RETENTION_MS = 24 * 60 * 60 * 1000; // 24 hours TTL cleanup

const OTP_PURPOSES = ["application_verify", "portal_login"];
const OTP_STATUSES = ["active", "used", "locked", "invalidated"];

const otpChallengeSchema = new mongoose.Schema(
  {
    purpose: {
      type: String,
      enum: OTP_PURPOSES,
      required: true,
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    emailNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      validate: {
        validator: isValidStrictEmail,
        message: "Valid email address is required for OTP challenge",
      },
    },
    otpHash: {
      type: String,
      required: true,
      select: false,
    },
    status: {
      type: String,
      enum: OTP_STATUSES,
      default: "active",
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
      max: MAX_OTP_ATTEMPTS,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    resendCooldownUntil: {
      type: Date,
      required: true,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    usedAt: {
      type: Date,
      default: null,
    },
    invalidatedAt: {
      type: Date,
      default: null,
    },
    tokenVersionAtIssue: {
      type: Number,
      default: null,
    },
    payloadSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    cleanupAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.otpHash;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.otpHash;
        return ret;
      },
    },
  }
);

otpChallengeSchema.pre("validate", async function () {
  if (typeof this.emailNormalized === "string" && this.emailNormalized.trim()) {
    this.emailNormalized = normalizeEmail(this.emailNormalized);
  }
});

// Enforce at most ONE active OTP challenge per (purpose, emailNormalized) atomically.
// Prevents concurrent resend races from creating multiple active challenges simultaneously.
otpChallengeSchema.index(
  { purpose: 1, emailNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "active" },
    name: "uniq_active_otp_per_purpose_email",
  }
);

// Fast lookup for cooldown enforcement and context verification
otpChallengeSchema.index({ purpose: 1, emailNormalized: 1, status: 1, resendCooldownUntil: -1 });
otpChallengeSchema.index({ purpose: 1, targetId: 1, emailNormalized: 1 });

// Background TTL cleanup (never relied upon for security; expiry always checked via $$NOW)
otpChallengeSchema.index({ cleanupAt: 1 }, { expireAfterSeconds: 0 });

applyTxSessionGuard(otpChallengeSchema);

const OtpChallenge = mongoose.model("OtpChallenge", otpChallengeSchema);

OtpChallenge.MAX_OTP_ATTEMPTS = MAX_OTP_ATTEMPTS;
OtpChallenge.OTP_TTL_MS = OTP_TTL_MS;
OtpChallenge.OTP_RESEND_COOLDOWN_MS = OTP_RESEND_COOLDOWN_MS;
OtpChallenge.OTP_CLEANUP_RETENTION_MS = OTP_CLEANUP_RETENTION_MS;
OtpChallenge.OTP_PURPOSES = OTP_PURPOSES;
OtpChallenge.OTP_STATUSES = OTP_STATUSES;

module.exports = OtpChallenge;
