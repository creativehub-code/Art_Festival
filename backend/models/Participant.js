const mongoose = require("mongoose");

const participantSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    image: {
      type: String, // Base64 string
      default: "",
    },
    chestNumber: {
      type: String,
    },
    registrationStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "approved",
      index: true,
    },
    submittedByInstitution: {
      type: Boolean,
      default: false,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    rejectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    rejectedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: "",
      trim: true,
    },
    teamId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
    },
    groupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
    },
    institutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Institution",
      default: null,
      index: true,
    },
    totalScore: {
      type: Number,
      default: 0,
    },
    programs: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Program",
      },
    ],
    programTopics: [
      {
        programId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Program",
          required: true,
        },
        topicId: {
          type: mongoose.Schema.Types.ObjectId,
          required: true,
        },
      },
    ],
  },
  {
    timestamps: true,
  },
);

participantSchema.index(
  { chestNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { chestNumber: { $type: "string" } },
  }
);
participantSchema.index({ teamId: 1 });
participantSchema.index({ groupId: 1 });
participantSchema.index({ programs: 1 }); // Used by review marks participant-count aggregation
participantSchema.index({ institutionId: 1, createdAt: -1 });
participantSchema.index({ registrationStatus: 1, institutionId: 1, createdAt: -1 });

// Indexes for Individual Marks ranking
participantSchema.index({ totalScore: -1, _id: 1 });
participantSchema.index({ groupId: 1, totalScore: -1, _id: 1 });

const Participant = mongoose.model("Participant", participantSchema);
Participant.OFFICIAL_FILTER = { registrationStatus: { $nin: ["pending", "rejected"] } };

module.exports = Participant;
