const mongoose = require("mongoose");
const { applyTxSessionGuard } = require("../utils/txSessionGuard");
const {
  normalizeInstitutionName,
  normalizeEmail,
  isValidStrictEmail,
} = require("../utils/institutionValidationUtils");

const institutionSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Institution name is required"],
      trim: true,
      maxlength: [150, "Institution name cannot exceed 150 characters"],
    },
    nameNormalized: {
      type: String,
      required: [true, "Normalized institution name is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },
    code: {
      type: String,
      required: [true, "Institution code is required"],
      unique: true,
      uppercase: true,
      trim: true,
      maxlength: [20, "Institution code cannot exceed 20 characters"],
      match: [/^[A-Z0-9_-]{2,20}$/, "Institution code must be 2-20 characters (A-Z, 0-9, _, -)"],
    },
    contactPerson: {
      type: String,
      required: [true, "Contact person is required"],
      trim: true,
      maxlength: [100, "Contact person name cannot exceed 100 characters"],
    },
    email: {
      type: String,
      required: [true, "Contact email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: [254, "Email address cannot exceed 254 characters"],
      validate: {
        validator: isValidStrictEmail,
        message: "Please provide a valid email address",
      },
    },
    phone: {
      type: String,
      required: [true, "Contact phone is required"],
      trim: true,
      maxlength: [20, "Phone number cannot exceed 20 characters"],
    },
    address: {
      type: String,
      required: [true, "Address is required"],
      trim: true,
      maxlength: [500, "Address cannot exceed 500 characters"],
    },
    city: {
      type: String,
      required: [true, "City is required"],
      trim: true,
      maxlength: [100, "City cannot exceed 100 characters"],
    },
    state: {
      type: String,
      trim: true,
      default: "Kerala",
      maxlength: [100, "State cannot exceed 100 characters"],
    },
    postalCode: {
      type: String,
      trim: true,
      default: "",
      maxlength: [20, "Postal code cannot exceed 20 characters"],
    },
    notes: {
      type: String,
      trim: true,
      default: "",
      maxlength: [1000, "Notes cannot exceed 1000 characters"],
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    deletionStatus: {
      type: String,
      enum: ["none", "deleting", "failed"],
      default: "none",
    },
    applicationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "InstitutionApplication",
      default: null,
    },
    registrationTokenHash: {
      type: String,
      unique: true,
      sparse: true,
      select: false,
    },
    tokenIssuedAt: {
      type: Date,
      default: null,
    },
    tokenExpiresAt: {
      type: Date,
      default: null,
    },
    tokenRevokedAt: {
      type: Date,
      default: null,
    },
    tokenStatus: {
      type: String,
      enum: ["active", "used", "revoked"],
      default: "active",
    },
    tokenVersion: {
      type: Number,
      default: 1,
      min: 0,
    },
    registrationEmailStatus: {
      type: String,
      enum: ["not_sent", "sending", "sent", "failed"],
      default: "not_sent",
    },
    registrationEmailLastAttemptAt: {
      type: Date,
      default: null,
    },
    registrationEmailSentAt: {
      type: Date,
      default: null,
    },
    registrationEmailRecipient: {
      type: String,
      trim: true,
      default: "",
    },
    registrationEmailProviderMessageId: {
      type: String,
      trim: true,
      default: "",
    },
    registrationEmailLastError: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },
    defaultTeamId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Team",
      default: null,
      validate: {
        validator: async function (v) {
          if (v === null || v === undefined) return true;
          if (!mongoose.Types.ObjectId.isValid(v)) return false;
          const session = typeof this?.$session === "function" ? this.$session() : null;
          const query = mongoose.model("Team").findById(v);
          if (session) query.session(session);
          const team = await query.lean();
          return Boolean(team);
        },
        message: "defaultTeamId must reference an existing Team",
      },
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.registrationTokenHash;
        delete ret.registrationToken;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.registrationTokenHash;
        delete ret.registrationToken;
        return ret;
      },
    },
  }
);

// Auto-populate normalized fields before validation
institutionSchema.pre("validate", async function () {
  if (typeof this.name === "string" && this.name.trim()) {
    this.nameNormalized = normalizeInstitutionName(this.name);
  }
  if (typeof this.email === "string" && this.email.trim()) {
    this.email = normalizeEmail(this.email);
  }
});

// Search & lookup indexes
institutionSchema.index({ name: "text", code: "text", contactPerson: "text", city: "text" });
institutionSchema.index({ defaultTeamId: 1 });

applyTxSessionGuard(institutionSchema);

module.exports = mongoose.model("Institution", institutionSchema);
