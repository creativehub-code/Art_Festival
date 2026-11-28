const mongoose = require("mongoose");
const { applyTxSessionGuard } = require("../utils/txSessionGuard");
const {
  normalizeInstitutionName,
  normalizeEmail,
  isValidStrictEmail,
  normalizePhone,
} = require("../utils/institutionValidationUtils");

const institutionApplicationSchema = new mongoose.Schema(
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
      lowercase: true,
      trim: true,
    },
    code: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
      maxlength: [20, "Institution code cannot exceed 20 characters"],
    },
    contactPerson: {
      type: String,
      required: [true, "Contact person name is required"],
      trim: true,
      maxlength: [100, "Contact person name cannot exceed 100 characters"],
    },
    email: {
      type: String,
      required: [true, "Contact email is required"],
      lowercase: true,
      trim: true,
      maxlength: [254, "Email address cannot exceed 254 characters"],
      validate: {
        validator: isValidStrictEmail,
        message: "Please provide a valid email address",
      },
    },
    emailNormalized: {
      type: String,
      required: [true, "Normalized contact email is required"],
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      required: [true, "Contact phone number is required"],
      trim: true,
      maxlength: [20, "Phone number cannot exceed 20 characters"],
    },
    phoneNormalized: {
      type: String,
      required: [true, "Normalized contact phone number is required"],
      trim: true,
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
    status: {
      type: String,
      enum: ["pending_verification", "pending", "approved", "rejected"],
      default: "pending_verification",
      index: true,
    },
    emailVerified: {
      type: Boolean,
      default: false,
      index: true,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: "",
      maxlength: [500, "Rejection reason cannot exceed 500 characters"],
    },
    institutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Institution",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Auto-populate normalized fields before validation
institutionApplicationSchema.pre("validate", async function () {
  if (typeof this.name === "string" && this.name.trim()) {
    this.nameNormalized = normalizeInstitutionName(this.name);
  }
  if (typeof this.email === "string" && this.email.trim()) {
    const normalized = normalizeEmail(this.email);
    this.email = normalized;
    this.emailNormalized = normalized;
  }
  if (typeof this.phone === "string" && this.phone.trim()) {
    this.phoneNormalized = normalizePhone(this.phone);
  }
});

// Partial unique indexes preventing concurrent duplicate pending applications
institutionApplicationSchema.index(
  { nameNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "unique_pending_name_normalized",
  }
);
institutionApplicationSchema.index(
  { emailNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "unique_pending_email_normalized",
  }
);
institutionApplicationSchema.index(
  { phoneNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending" },
    name: "unique_pending_phone_normalized",
  }
);

// Partial unique index preventing concurrent duplicate unverified applications for the same email
institutionApplicationSchema.index(
  { emailNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending_verification" },
    name: "unique_pending_verification_email_normalized",
  }
);

// Performance & Query Indexes
institutionApplicationSchema.index({ status: 1, createdAt: -1 });
institutionApplicationSchema.index({ email: 1 });
institutionApplicationSchema.index({ phone: 1 });
institutionApplicationSchema.index({ name: "text", contactPerson: "text", city: "text" });

applyTxSessionGuard(institutionApplicationSchema);

module.exports = mongoose.model("InstitutionApplication", institutionApplicationSchema);
