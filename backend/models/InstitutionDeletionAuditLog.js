const mongoose = require("mongoose");

const institutionDeletionAuditLogSchema = new mongoose.Schema(
  {
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      required: true,
      index: true,
    },
    adminEmail: {
      type: String,
      default: "",
      trim: true,
    },
    institutionId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    institutionName: {
      type: String,
      required: true,
      trim: true,
    },
    institutionCode: {
      type: String,
      required: true,
      trim: true,
    },
    mode: {
      type: String,
      enum: ["institution_only", "institution_and_participants"],
      required: true,
    },
    status: {
      type: String,
      enum: ["in_progress", "completed", "failed"],
      default: "in_progress",
      required: true,
      index: true,
    },
    staged: {
      type: Boolean,
      default: false,
    },
    batchNumber: {
      type: Number,
      default: 0,
    },
    lastBatchAt: {
      type: Date,
      default: null,
    },
    affectedProgramIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Program",
      },
    ],
    recalculatedProgramIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Program",
      },
    ],
    counts: {
      participantsDeleted: { type: Number, default: 0 },
      participantsPreserved: { type: Number, default: 0 },
      judgeMarksDeleted: { type: Number, default: 0 },
      programResultsDeleted: { type: Number, default: 0 },
      conversationPairsDeleted: { type: Number, default: 0 },
      markAuditLogsDeleted: { type: Number, default: 0 },
      sessionsDeleted: { type: Number, default: 0 },
      otpChallengesDeleted: { type: Number, default: 0 },
      bulkBatchesDeleted: { type: Number, default: 0 },
      programsRecalculated: { type: Number, default: 0 },
    },
    errorMessage: {
      type: String,
      default: "",
      maxlength: 500,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("InstitutionDeletionAuditLog", institutionDeletionAuditLogSchema);
