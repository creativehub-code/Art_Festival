const mongoose = require("mongoose");
const { applyTxSessionGuard } = require("../utils/txSessionGuard");

const institutionSessionSchema = new mongoose.Schema(
  {
    institutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Institution",
      required: [true, "Institution ID is required for a session"],
      index: true,
    },
    sessionTokenHash: {
      type: String,
      required: [true, "Session token hash is required"],
      unique: true,
      select: false,
    },
    tokenVersionAtLogin: {
      type: Number,
      required: [true, "Token version at login is required"],
      min: 0,
    },
    expiresAt: {
      type: Date,
      required: [true, "Session expiration time is required"],
    },
    revokedAt: {
      type: Date,
      default: null,
      index: true,
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
    },
    ipAddress: {
      type: String,
      default: "",
      maxlength: [100, "IP address cannot exceed 100 characters"],
    },
    userAgent: {
      type: String,
      default: "",
      maxlength: [500, "User agent cannot exceed 500 characters"],
    },
  },
  {
    timestamps: true,
  }
);

// TTL index to automatically remove old session records after 7 days
institutionSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });

// Compound index for active session lookups
institutionSessionSchema.index({ institutionId: 1, revokedAt: 1, expiresAt: 1 });

applyTxSessionGuard(institutionSessionSchema);

module.exports = mongoose.model("InstitutionSession", institutionSessionSchema);
