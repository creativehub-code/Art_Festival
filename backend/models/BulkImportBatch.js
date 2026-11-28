const mongoose = require("mongoose");

const bulkImportBatchSchema = new mongoose.Schema(
  {
    importBatchId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    institutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Institution",
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["previewed", "committing", "committed", "failed"],
      default: "previewed",
      index: true,
    },
    fileName: {
      type: String,
      default: "",
    },
    fileHash: {
      type: String,
      default: null,
      index: true,
    },
    totalRows: {
      type: Number,
      required: true,
      default: 0,
    },
    validRows: {
      type: Number,
      required: true,
      default: 0,
    },
    errorCount: {
      type: Number,
      default: 0,
    },
    errors: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    participants: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    commitOwnerToken: {
      type: String,
      default: null,
    },
    committingAt: {
      type: Date,
      default: null,
    },
    commitLeaseExpiresAt: {
      type: Date,
      default: null,
    },
    committedAt: {
      type: Date,
      default: null,
    },
    result: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 15 * 60 * 1000), // Default 15 minutes TTL
    },
  },
  {
    timestamps: true,
    suppressReservedKeysWarning: true,
  }
);

// Compound index for tenant-scoped batch lookups
bulkImportBatchSchema.index({ institutionId: 1, createdAt: -1 });
bulkImportBatchSchema.index({ institutionId: 1, importBatchId: 1 });
bulkImportBatchSchema.index({ institutionId: 1, fileHash: 1, status: 1 });

// MongoDB TTL index: removes documents once expiresAt timestamp is reached
bulkImportBatchSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("BulkImportBatch", bulkImportBatchSchema);
