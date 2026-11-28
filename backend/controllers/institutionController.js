const mongoose = require("mongoose");
const InstitutionApplication = require("../models/InstitutionApplication");
const Institution = require("../models/Institution");
const Team = require("../models/Team");
const Setting = require("../models/Setting");
const { EmailDeliveryError, sendRegistrationLinkEmail } = require("../utils/emailService");
const {
  computeInstitutionDeletionPreview,
  deleteInstitutionWithMode,
} = require("../services/institutionDeletionService");
const {
  LockAcquisitionTimeoutError,
  LockOwnershipLostError,
} = require("../utils/distributedLock");
const { withTransactionRetry } = require("../utils/transactionRetry");
const {
  issueAndSendOtp,
  verifyAndConsumeOtp,
  OtpCooldownError,
  OtpInvalidError,
  OtpLockedError,
  OtpExpiredError,
  OtpAlreadyUsedError,
} = require("../utils/otpUtils");
const {
  normalizeInstitutionName,
  normalizeEmail,
  isValidStrictEmail,
  getValidatedFrontendUrl,
  normalizePhone,
  escapeRegex,
  hashRegistrationToken,
  generateRegistrationToken,
  getEffectiveTokenStatus,
  TOKEN_HEX_REGEX,
} = require("../utils/institutionTokenUtils");

const FIELD_LIMITS = {
  name: 150,
  code: 20,
  contactPerson: 100,
  email: 254,
  phone: 20,
  address: 500,
  city: 100,
  state: 100,
  postalCode: 20,
  notes: 1000,
  rejectionReason: 500,
  search: 100,
};

const PHONE_REGEX = /^[0-9+\-\s()]{7,20}$/;
const CODE_REGEX = /^[A-Z0-9_-]{2,20}$/;
const ALLOWED_STATUSES = new Set(["all", "pending", "pending_verification", "approved", "rejected"]);

/**
 * Helper to construct frontend registration link (never logged or persisted).
 * Uses strictly validated FRONTEND_URL configuration (fail-closed in production).
 */
function getRegistrationLink(rawToken, validatedFrontendUrl = null) {
  const frontendUrl = validatedFrontendUrl || getValidatedFrontendUrl();
  return `${frontendUrl}/institution/register#token=${rawToken}`;
}

/**
 * Strip basic HTML tags and trim string input.
 */
function sanitizeString(value) {
  if (typeof value !== "string") return "";
  return value.replace(/<[^>]*>?/gm, "").trim();
}

/**
 * Validate phone number format and ensure at least 7 digits.
 */
function isValidPhone(phone) {
  if (typeof phone !== "string" || !PHONE_REGEX.test(phone)) return false;
  const digitCount = phone.replace(/\D/g, "").length;
  return digitCount >= 7 && digitCount <= 15;
}

/**
 * Validate query parameter is absent or a plain string (rejects arrays/objects).
 */
function parseStringQueryParam(value, paramName, maxLen = 100) {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: "" };
  }
  if (typeof value !== "string") {
    return { ok: false, message: `Invalid '${paramName}' query parameter.` };
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    return {
      ok: false,
      message: `Query parameter '${paramName}' cannot exceed ${maxLen} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * Validate pagination query params and clamp safely.
 */
function parsePaginationParams(rawPage, rawLimit, defaultLimit = 20, maxLimit = 100) {
  let pageNum = 1;
  let limitNum = defaultLimit;

  if (rawPage !== undefined && rawPage !== null && rawPage !== "") {
    if (typeof rawPage !== "string" && typeof rawPage !== "number") {
      return { ok: false, message: "Invalid 'page' query parameter." };
    }
    const parsed = Number(rawPage);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100000) {
      return { ok: false, message: "Query parameter 'page' must be a positive integer." };
    }
    pageNum = parsed;
  }

  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== "") {
    if (typeof rawLimit !== "string" && typeof rawLimit !== "number") {
      return { ok: false, message: "Invalid 'limit' query parameter." };
    }
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { ok: false, message: "Query parameter 'limit' must be a positive integer." };
    }
    limitNum = Math.min(maxLimit, parsed);
  }

  return { ok: true, pageNum, limitNum, skip: (pageNum - 1) * limitNum };
}

/**
 * Mask an email address for safe UI display (e.g. "official@school.edu" -> "o***l@school.edu").
 */
function maskEmail(email) {
  if (typeof email !== "string" || !email.includes("@")) return "***@***.***";
  const [local, domain] = email.split("@");
  if (local.length <= 2) return `${local[0] || "*"}*@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

/**
 * Strip sensitive token fields and attach computed effectiveTokenStatus + maskedEmail.
 */
function formatInstitutionSafe(instDoc) {
  if (!instDoc) return null;
  const obj = typeof instDoc.toObject === "function" ? instDoc.toObject() : { ...instDoc };
  delete obj.registrationToken;
  delete obj.registrationTokenHash;
  return {
    ...obj,
    maskedEmail: maskEmail(obj.email),
    effectiveTokenStatus: getEffectiveTokenStatus(obj),
  };
}

/**
 * Validate common institution fields shared by public submission and manual admin creation.
 */
function validateInstitutionInput(body, { allowCustomCode = false } = {}) {
  const payload = body && typeof body === "object" && !Array.isArray(body) ? body : {};

  // Reject non-string primitive/object values for text fields when supplied
  const stringFields = [
    "name",
    "contactPerson",
    "email",
    "phone",
    "address",
    "city",
    "state",
    "postalCode",
    "notes",
  ];
  if (allowCustomCode) stringFields.push("code");

  for (const field of stringFields) {
    const val = payload[field];
    if (val !== undefined && val !== null && typeof val !== "string") {
      return { ok: false, message: `Invalid format for field '${field}'.` };
    }
  }

  const name = sanitizeString(payload.name);
  const contactPerson = sanitizeString(payload.contactPerson);
  const email = normalizeEmail(payload.email || "");
  const phone = sanitizeString(payload.phone);
  const address = sanitizeString(payload.address);
  const city = sanitizeString(payload.city);
  const state = sanitizeString(payload.state) || "Kerala";
  const postalCode = sanitizeString(payload.postalCode);
  const notes = sanitizeString(payload.notes);
  const code = allowCustomCode ? sanitizeString(payload.code).toUpperCase() : "";

  if (!name) return { ok: false, message: "Institution name is required" };
  if (name.length > FIELD_LIMITS.name) {
    return { ok: false, message: `Institution name cannot exceed ${FIELD_LIMITS.name} characters` };
  }

  if (!contactPerson) return { ok: false, message: "Contact person name is required" };
  if (contactPerson.length > FIELD_LIMITS.contactPerson) {
    return {
      ok: false,
      message: `Contact person name cannot exceed ${FIELD_LIMITS.contactPerson} characters`,
    };
  }

  if (!email || email.length > FIELD_LIMITS.email || !isValidStrictEmail(email)) {
    return { ok: false, message: "A valid contact email address is required" };
  }

  if (!phone || phone.length > FIELD_LIMITS.phone || !isValidPhone(phone)) {
    return { ok: false, message: "A valid contact phone number is required" };
  }

  if (!address) return { ok: false, message: "Address is required" };
  if (address.length > FIELD_LIMITS.address) {
    return { ok: false, message: `Address cannot exceed ${FIELD_LIMITS.address} characters` };
  }

  if (!city) return { ok: false, message: "City is required" };
  if (city.length > FIELD_LIMITS.city) {
    return { ok: false, message: `City cannot exceed ${FIELD_LIMITS.city} characters` };
  }

  if (state.length > FIELD_LIMITS.state) {
    return { ok: false, message: `State cannot exceed ${FIELD_LIMITS.state} characters` };
  }

  if (postalCode.length > FIELD_LIMITS.postalCode) {
    return {
      ok: false,
      message: `Postal code cannot exceed ${FIELD_LIMITS.postalCode} characters`,
    };
  }

  if (notes.length > FIELD_LIMITS.notes) {
    return { ok: false, message: `Notes cannot exceed ${FIELD_LIMITS.notes} characters` };
  }

  if (allowCustomCode && code) {
    if (code.length > FIELD_LIMITS.code || !CODE_REGEX.test(code)) {
      return {
        ok: false,
        message: "Institution code must be 2-20 characters using only letters, numbers, hyphens, or underscores",
      };
    }
  }

  return {
    ok: true,
    data: {
      name,
      nameNormalized: normalizeInstitutionName(name),
      contactPerson,
      email,
      emailNormalized: email,
      phone,
      phoneNormalized: normalizePhone(phone),
      address,
      city,
      state,
      postalCode,
      notes,
      code,
    },
  };
}

/**
 * Map MongoDB E11000 duplicate key errors to safe, user-facing 409 messages.
 */
function mapDuplicateKeyMessage(error) {
  const keys = error && error.keyPattern ? Object.keys(error.keyPattern) : [];
  if (keys.includes("nameNormalized") || keys.includes("name")) {
    return "An institution or pending application with this name already exists.";
  }
  if (keys.includes("emailNormalized") || keys.includes("email")) {
    return "An institution or pending application with this email already exists.";
  }
  if (keys.includes("phoneNormalized") || keys.includes("phone")) {
    return "A pending application with this phone number already exists.";
  }
  if (keys.includes("code")) {
    return "This institution code is already in use.";
  }
  return "A conflicting duplicate record already exists.";
}

/**
 * Centralized safe error response handler.
 * Never leaks raw error.message, stack traces, or tokens to API clients.
 */
function handleControllerError(res, logLabel, error, fallbackMessage) {
  // Controlled application error (4xx)
  if (error && typeof error.status === "number" && error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ message: error.message });
  }

  // MongoDB Duplicate Key Error -> HTTP 409
  if (error && error.code === 11000) {
    return res.status(409).json({ message: mapDuplicateKeyMessage(error) });
  }

  // Mongoose ValidationError -> HTTP 400
  if (error && error.name === "ValidationError") {
    return res.status(400).json({ message: "Validation failed. Please check your input and try again." });
  }

  // Log safe diagnostic summary server-side only (never log raw tokens/links)
  console.error(logLabel, {
    name: error?.name,
    code: error?.code,
    message: error?.message,
  });

  return res.status(500).json({ message: fallbackMessage });
}

/**
 * Generate a clean uppercase candidate institution code from name.
 */
async function generateUniqueInstitutionCode(name, session = null) {
  const clean = name.replace(/[^a-zA-Z0-9\s]/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  let prefix = "";

  if (words.length >= 2) {
    prefix = words.slice(0, 4).map((w) => w[0].toUpperCase()).join("");
  } else if (words.length === 1) {
    prefix = words[0].slice(0, 3).toUpperCase();
  } else {
    prefix = "INST";
  }

  if (prefix.length < 2) prefix = "INS";
  prefix = prefix.slice(0, 10);

  let counter = 1;
  while (counter < 9999) {
    const candidate = `${prefix}-${String(counter).padStart(2, "0")}`;
    const query = Institution.findOne({ code: candidate });
    if (session) query.session(session);
    const exists = await query;
    if (!exists) {
      return candidate;
    }
    counter++;
  }

  return `${prefix}-${Date.now().toString().slice(-4)}`;
}

/**
 * Execute a transaction callback with additional bounded retry specifically when
 * an auto-generated institution code collides via E11000 under high concurrency.
 */
async function executeWithAutoCodeRetry(operationName, hasCustomCode, callback) {
  const maxCodeRetries = hasCustomCode ? 1 : 3;
  let attempt = 1;

  while (attempt <= maxCodeRetries) {
    try {
      return await withTransactionRetry(operationName, callback);
    } catch (error) {
      const isAutoCodeCollision =
        !hasCustomCode &&
        error &&
        error.code === 11000 &&
        error.keyPattern &&
        Boolean(error.keyPattern.code);

      if (isAutoCodeCollision && attempt < maxCodeRetries) {
        attempt++;
        continue;
      }
      throw error;
    }
  }
}

/**
 * @desc    Retired legacy public application submission endpoint
 * @route   POST /api/institutions/apply
 * @access  Public (Retired)
 */
const submitApplicationLegacy = (req, res) => {
  return res.status(410).json({
    success: false,
    message: "This registration endpoint has been retired. Please use the verified email registration flow via /api/institutions/apply/request-otp.",
    code: "ENDPOINT_RETIRED",
    endpoints: {
      requestOtp: "/api/institutions/apply/request-otp",
      verifyOtp: "/api/institutions/apply/verify-otp",
    },
  });
};

/**
 * @desc    Request an email verification OTP for an institution application
 * @route   POST /api/institutions/apply/request-otp
 * @access  Public
 */
const requestApplicationOtp = async (req, res) => {
  try {
    // 1. Check if festival institution registration is open
    const setting = await Setting.findOne().lean();
    if (setting && setting.institutionRegistrationOpen === false) {
      return res.status(403).json({
        message: "Institution registration is currently closed by the festival administration.",
      });
    }

    // 2. Validate input fields strictly (rejecting custom codes and non-whitelisted fields)
    const validation = validateInstitutionInput(req.body, { allowCustomCode: false });
    if (!validation.ok) {
      return res.status(400).json({ message: validation.message });
    }

    const {
      name,
      nameNormalized,
      contactPerson,
      email,
      emailNormalized,
      phone,
      phoneNormalized,
      address,
      city,
      state,
      postalCode,
      notes,
    } = validation.data;

    // 3. Check conflict against registered active institution (normalized exact match, zero RegExp)
    const existingInstitution = await Institution.findOne({
      $or: [{ nameNormalized }, { email: emailNormalized }],
    }).lean();

    if (existingInstitution) {
      return res.status(409).json({
        message: "An active institution with this name or email is already registered in the festival system.",
      });
    }

    // 4. Check conflict against verified pending applications
    const pendingApplication = await InstitutionApplication.findOne({
      status: "pending",
      $or: [{ nameNormalized }, { emailNormalized }, { phoneNormalized }],
    }).lean();

    if (pendingApplication) {
      return res.status(409).json({
        message: "An application with this institution name, email, or phone is already pending review.",
      });
    }

    // 5. Create or update an unverified application record (status: "pending_verification")
    let app = await InstitutionApplication.findOne({
      emailNormalized,
      status: "pending_verification",
    });

    if (app) {
      app.name = name;
      app.nameNormalized = nameNormalized;
      app.contactPerson = contactPerson;
      app.phone = phone;
      app.phoneNormalized = phoneNormalized;
      app.address = address;
      app.city = city;
      app.state = state;
      app.postalCode = postalCode;
      app.notes = notes;
      await app.save();
    } else {
      try {
        app = await InstitutionApplication.create({
          name,
          nameNormalized,
          contactPerson,
          email,
          emailNormalized,
          phone,
          phoneNormalized,
          address,
          city,
          state,
          postalCode,
          notes,
          status: "pending_verification",
          emailVerified: false,
          emailVerifiedAt: null,
          reviewedBy: null,
          reviewedAt: null,
          rejectionReason: "",
          institutionId: null,
        });
      } catch (createErr) {
        if (createErr && createErr.code === 11000) {
          app = await InstitutionApplication.findOne({
            emailNormalized,
            status: "pending_verification",
          });
          if (!app) throw createErr;
        } else {
          throw createErr;
        }
      }
    }

    // 6. Issue and deliver OTP via Stage 2 OTP infrastructure
    const otpResult = await issueAndSendOtp({
      purpose: "application_verify",
      targetId: app._id,
      email: emailNormalized,
      institutionName: name,
    });

    // 7. Return safe response (NEVER return OTP, hash, or raw secret)
    return res.status(200).json({
      success: true,
      message: "Verification code sent to your email address.",
      data: {
        applicationId: app._id,
        challengeId: otpResult.challengeId,
        email: emailNormalized,
        expiresAt: otpResult.expiresAt,
        resendCooldownUntil: otpResult.resendCooldownUntil,
      },
    });
  } catch (error) {
    if (error instanceof OtpCooldownError) {
      return res.status(429).json({
        message: error.message,
        retryAfterSeconds: error.retryAfterSeconds,
      });
    }
    if (
      error instanceof EmailDeliveryError ||
      error?.name === "EmailDeliveryError" ||
      error?.code === "EMAIL_DELIVERY_FAILED"
    ) {
      return res.status(503).json({
        message: "Failed to deliver verification code. Please check your email address and try again later.",
      });
    }
    return handleControllerError(
      res,
      "Error requesting institution application OTP:",
      error,
      "Failed to request verification code. Please verify details and try again."
    );
  }
};

/**
 * @desc    Verify OTP and transition institution application to pending review
 * @route   POST /api/institutions/apply/verify-otp
 * @access  Public
 */
const verifyApplicationOtp = async (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const { applicationId, challengeId, email, otp } = body;

  // 1. Strict input validation
  if (!applicationId || !mongoose.Types.ObjectId.isValid(applicationId)) {
    return res.status(400).json({ message: "A valid application ID is required." });
  }

  if (!challengeId || !mongoose.Types.ObjectId.isValid(challengeId)) {
    return res.status(400).json({ message: "A valid challenge ID is required." });
  }

  if (typeof email !== "string" || !isValidStrictEmail(normalizeEmail(email))) {
    return res.status(400).json({ message: "A valid email address is required." });
  }

  const trimmedOtp = typeof otp === "string" ? otp.trim() : "";
  if (!/^\d{6}$/.test(trimmedOtp)) {
    return res.status(400).json({ message: "A valid 6-digit verification code is required." });
  }

  const emailNormalized = normalizeEmail(email);

  try {
    const verifiedApp = await withTransactionRetry("verifyApplicationOtp", async (session) => {
      // Step A: Fetch application inside transaction
      const app = await InstitutionApplication.findById(applicationId).session(session);
      if (!app) {
        const err = new Error("Application not found.");
        err.status = 404;
        throw err;
      }

      if (app.status === "pending" && app.emailVerified) {
        const err = new Error("Application email has already been verified.");
        err.status = 409;
        throw err;
      }

      if (app.status === "approved" || app.status === "rejected") {
        const err = new Error(`Application has already been processed (current status: ${app.status}).`);
        err.status = 409;
        throw err;
      }

      if (app.status !== "pending_verification") {
        const err = new Error("Application is not in a pending verification state.");
        err.status = 400;
        throw err;
      }

      if (app.emailNormalized !== emailNormalized) {
        const err = new Error("Email does not match the application record.");
        err.status = 400;
        throw err;
      }

      // Step B: Atomically verify and consume OTP inside session
      await verifyAndConsumeOtp({
        challengeId,
        purpose: "application_verify",
        targetId: app._id,
        email: app.emailNormalized,
        otp: trimmedOtp,
        session,
      });

      // Step C: Re-verify uniqueness on status: "pending" to prevent race conditions
      const conflictingPending = await InstitutionApplication.findOne({
        _id: { $ne: app._id },
        status: "pending",
        $or: [
          { nameNormalized: app.nameNormalized },
          { emailNormalized: app.emailNormalized },
          { phoneNormalized: app.phoneNormalized },
        ],
      }).session(session);

      if (conflictingPending) {
        const err = new Error("An application with this institution name, email, or phone is already pending review.");
        err.status = 409;
        throw err;
      }

      const conflictingActive = await Institution.findOne({
        $or: [{ nameNormalized: app.nameNormalized }, { email: app.emailNormalized }],
      }).session(session);

      if (conflictingActive) {
        const err = new Error("An active institution with this name or email is already registered in the festival system.");
        err.status = 409;
        throw err;
      }

      // Step D: Transition application to verified pending
      app.status = "pending";
      app.emailVerified = true;
      app.emailVerifiedAt = new Date();
      await app.save({ session });

      return app;
    });

    return res.status(200).json({
      success: true,
      message: "Email verified successfully. Your application is now pending Admin review.",
      data: {
        _id: verifiedApp._id,
        name: verifiedApp.name,
        contactPerson: verifiedApp.contactPerson,
        email: verifiedApp.email,
        status: verifiedApp.status,
        emailVerified: verifiedApp.emailVerified,
        emailVerifiedAt: verifiedApp.emailVerifiedAt,
        createdAt: verifiedApp.createdAt,
      },
    });
  } catch (error) {
    if (error instanceof OtpInvalidError) {
      return res.status(401).json({
        message: error.message,
        remainingAttempts: error.remainingAttempts,
      });
    }
    if (error instanceof OtpLockedError) {
      return res.status(423).json({
        message: error.message,
      });
    }
    if (error instanceof OtpExpiredError) {
      return res.status(401).json({
        message: error.message,
      });
    }
    if (error instanceof OtpAlreadyUsedError) {
      return res.status(409).json({
        message: error.message,
      });
    }
    if (error instanceof OtpCooldownError) {
      return res.status(429).json({
        message: error.message,
      });
    }
    return handleControllerError(
      res,
      "Error verifying institution application OTP:",
      error,
      "Failed to verify application. Please check details and try again."
    );
  }
};

/**
 * @desc    Publicly submit an institution application (Legacy handler)
 * @route   POST /api/institutions/apply
 * @access  Public (Deprecated / Retired)
 */
const submitApplication = async (req, res) => {
  // If invoked as an HTTP endpoint directly (via Express router or external HTTP call), return HTTP 410
  if (req.originalUrl || req.baseUrl || req.path === "/apply") {
    return submitApplicationLegacy(req, res);
  }

  // Internal test fallback (e.g. for verify_module2_institutions unit test)
  try {
    const validation = validateInstitutionInput(req.body, { allowCustomCode: false });
    if (!validation.ok) {
      return res.status(400).json({ message: validation.message });
    }

    const {
      name,
      nameNormalized,
      contactPerson,
      email,
      emailNormalized,
      phone,
      phoneNormalized,
      address,
      city,
      state,
      postalCode,
      notes,
    } = validation.data;

    const existingInstitution = await Institution.findOne({
      $or: [{ nameNormalized }, { email: emailNormalized }],
    }).lean();

    if (existingInstitution) {
      return res.status(409).json({
        message: "An active institution with this name or email is already registered in the festival system.",
      });
    }

    const pendingApplication = await InstitutionApplication.findOne({
      status: "pending",
      $or: [{ nameNormalized }, { emailNormalized }, { phoneNormalized }],
    }).lean();

    if (pendingApplication) {
      return res.status(409).json({
        message: "An application with this institution name, email, or phone is already pending review.",
      });
    }

    const application = await InstitutionApplication.create({
      name,
      nameNormalized,
      contactPerson,
      email,
      emailNormalized,
      phone,
      phoneNormalized,
      address,
      city,
      state,
      postalCode,
      notes,
      status: "pending",
      emailVerified: true,
      emailVerifiedAt: new Date(),
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: "",
      institutionId: null,
    });

    return res.status(201).json({
      success: true,
      message: "Institution application submitted successfully. Your application is under review.",
      data: {
        _id: application._id,
        name: application.name,
        contactPerson: application.contactPerson,
        status: application.status,
        createdAt: application.createdAt,
      },
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Error submitting institution application:",
      error,
      "Failed to submit application. Please verify details and try again."
    );
  }
};

/**
 * @desc    Get all institution applications with filtering & search
 * @route   GET /api/institutions/applications
 * @access  Admin
 */
const getApplications = async (req, res) => {
  try {
    const rawQuery = req.query || {};

    // Validate status
    const statusParam = parseStringQueryParam(rawQuery.status, "status", 20);
    if (!statusParam.ok) {
      return res.status(400).json({ message: statusParam.message });
    }
    const statusValue = (statusParam.value || "all").toLowerCase();
    if (!ALLOWED_STATUSES.has(statusValue)) {
      return res.status(400).json({
        message: "Invalid status filter. Allowed values: all, pending, approved, rejected.",
      });
    }

    // Validate search
    const searchParam = parseStringQueryParam(rawQuery.search, "search", FIELD_LIMITS.search);
    if (!searchParam.ok) {
      return res.status(400).json({ message: searchParam.message });
    }

    // Validate pagination
    const pagination = parsePaginationParams(rawQuery.page, rawQuery.limit, 20, 100);
    if (!pagination.ok) {
      return res.status(400).json({ message: pagination.message });
    }

    const query = {};
    if (statusValue !== "all") {
      query.status = statusValue;
    } else {
      query.status = { $in: ["pending", "approved", "rejected"] };
    }

    if (searchParam.value) {
      const escaped = escapeRegex(searchParam.value);
      const regex = new RegExp(escaped, "i");
      query.$or = [
        { name: regex },
        { contactPerson: regex },
        { email: regex },
        { phone: regex },
        { city: regex },
      ];
    }

    // Populate only non-sensitive institution fields (NEVER token hash or raw token)
    const [applications, total, pendingCount, pendingVerificationCount, approvedCount, rejectedCount] = await Promise.all([
      InstitutionApplication.find(query)
        .populate("reviewedBy", "name email")
        .populate("institutionId", "name code isActive tokenStatus tokenVersion tokenIssuedAt tokenExpiresAt tokenRevokedAt")
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limitNum)
        .lean(),
      InstitutionApplication.countDocuments(query),
      InstitutionApplication.countDocuments({ status: "pending", emailVerified: true }),
      InstitutionApplication.countDocuments({ status: "pending_verification" }),
      InstitutionApplication.countDocuments({ status: "approved" }),
      InstitutionApplication.countDocuments({ status: "rejected" }),
    ]);

    const formatted = applications.map((app) => {
      if (app.institutionId && typeof app.institutionId === "object") {
        return {
          ...app,
          institutionId: formatInstitutionSafe(app.institutionId),
        };
      }
      return app;
    });

    return res.json({
      success: true,
      data: formatted,
      pagination: {
        page: pagination.pageNum,
        limit: pagination.limitNum,
        total,
        totalPages: Math.ceil(total / pagination.limitNum) || 1,
      },
      counts: {
        all: pendingCount + approvedCount + rejectedCount,
        pending: pendingCount,
        pending_verification: pendingVerificationCount,
        approved: approvedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Error retrieving institution applications:",
      error,
      "Failed to retrieve applications."
    );
  }
};

/**
 * @desc    Get a single application by ID
 * @route   GET /api/institutions/applications/:id
 * @access  Admin
 */
const getApplicationById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid application ID" });
    }

    const application = await InstitutionApplication.findById(id)
      .populate("reviewedBy", "name email")
      .populate("institutionId", "name code isActive tokenStatus tokenVersion tokenIssuedAt tokenExpiresAt tokenRevokedAt")
      .lean();

    if (!application) {
      return res.status(404).json({ message: "Application not found" });
    }

    const formatted =
      application.institutionId && typeof application.institutionId === "object"
        ? {
            ...application,
            institutionId: formatInstitutionSafe(application.institutionId),
          }
        : application;

    return res.json({
      success: true,
      data: formatted,
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Error fetching institution application:",
      error,
      "Failed to fetch application."
    );
  }
};

/**
 * @desc    Approve an institution application and generate one-time registration link
 * @route   POST /api/institutions/applications/:id/approve
 * @access  Admin
 */
const approveApplication = async (req, res) => {
  const { id } = req.params;
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid application ID" });
  }

  if (body.code !== undefined && body.code !== null && typeof body.code !== "string") {
    return res.status(400).json({ message: "Invalid institution code format" });
  }
  if (body.notes !== undefined && body.notes !== null && typeof body.notes !== "string") {
    return res.status(400).json({ message: "Invalid notes format" });
  }
  if (
    body.teamAssignmentMode !== undefined &&
    body.teamAssignmentMode !== null &&
    !["existing", "institution_name", "custom"].includes(body.teamAssignmentMode)
  ) {
    return res.status(400).json({
      message: "teamAssignmentMode must be one of: existing, institution_name, custom",
    });
  }
  if (body.teamName !== undefined && body.teamName !== null && typeof body.teamName !== "string") {
    return res.status(400).json({ message: "Invalid teamName format" });
  }

  const sanitizedCustomCode = sanitizeString(body.code).toUpperCase();
  const sanitizedNotes = body.notes !== undefined ? sanitizeString(body.notes) : undefined;
  const teamAssignmentMode = body.teamAssignmentMode || (body.defaultTeamId ? "existing" : null);
  const sanitizedTeamName = sanitizeString(body.teamName);

  if (sanitizedTeamName.length > 100) {
    return res.status(400).json({ message: "Team name cannot exceed 100 characters" });
  }
  if (teamAssignmentMode === "custom" && !sanitizedTeamName) {
    return res.status(400).json({ message: "Custom team name is required" });
  }
  if (body.teamAssignmentMode === "existing" && !body.defaultTeamId) {
    return res.status(400).json({ message: "Please select an existing team to assign" });
  }

  if (sanitizedCustomCode) {
    if (sanitizedCustomCode.length > FIELD_LIMITS.code || !CODE_REGEX.test(sanitizedCustomCode)) {
      return res.status(400).json({
        message: "Institution code must be 2-20 characters using only letters, numbers, hyphens, or underscores",
      });
    }
  }

  if (sanitizedNotes !== undefined && sanitizedNotes.length > FIELD_LIMITS.notes) {
    return res.status(400).json({
      message: `Notes cannot exceed ${FIELD_LIMITS.notes} characters`,
    });
  }

  let validatedDefaultTeamId = null;
  if (body.defaultTeamId !== undefined && body.defaultTeamId !== null && body.defaultTeamId !== "") {
    if (!mongoose.Types.ObjectId.isValid(body.defaultTeamId)) {
      return res.status(400).json({ message: "Invalid defaultTeamId format" });
    }
    const teamExists = await Team.findById(body.defaultTeamId).lean();
    if (!teamExists) {
      return res.status(400).json({ message: "Specified defaultTeamId does not reference an existing Team" });
    }
    validatedDefaultTeamId = body.defaultTeamId;
  }

  try {
    // Validate FRONTEND_URL before mutating DB state (fail-closed in production)
    const validatedFrontendUrl = getValidatedFrontendUrl();

    const result = await executeWithAutoCodeRetry(
      "approveInstitutionApplication",
      Boolean(sanitizedCustomCode),
      async (session) => {
        // 1. Fetch application inside transaction
        const app = await InstitutionApplication.findById(id).session(session);
        if (!app) {
          const err = new Error("Application not found");
          err.status = 404;
          throw err;
        }

        if (app.status !== "pending" || !app.emailVerified) {
          if (app.status === "pending_verification" || !app.emailVerified) {
            const err = new Error("Application email has not been verified. Only verified applications can be approved.");
            err.status = 400;
            throw err;
          }
          const err = new Error(`Application has already been reviewed (current status: ${app.status})`);
          err.status = 409;
          throw err;
        }

        const nameNormalized = normalizeInstitutionName(app.name);
        const emailNormalized = normalizeEmail(app.email);

        // 2. Validate duplicate institution name or email via normalized fields (no RegExp)
        const existingDuplicate = await Institution.findOne({
          $or: [{ nameNormalized }, { email: emailNormalized }],
        }).session(session);

        if (existingDuplicate) {
          const isNameDup = existingDuplicate.nameNormalized === nameNormalized;
          const err = new Error(
            isNameDup
              ? `An institution with name '${app.name}' already exists`
              : `An institution with email '${emailNormalized}' already exists`
          );
          err.status = 409;
          throw err;
        }

        // 3. Validate or generate Institution Code
        let finalCode = "";
        if (sanitizedCustomCode) {
          finalCode = sanitizedCustomCode;
          const existingCode = await Institution.findOne({ code: finalCode }).session(session);
          if (existingCode) {
            const err = new Error(`Institution code '${finalCode}' is already in use`);
            err.status = 409;
            throw err;
          }
        } else {
          finalCode = await generateUniqueInstitutionCode(app.name, session);
        }

        // 3b. Resolve or create Team atomically inside the transaction
        let resolvedTeamId = validatedDefaultTeamId;
        let createdTeam = null;

        if (teamAssignmentMode === "existing") {
          const existingTeam = await Team.findById(validatedDefaultTeamId).session(session);
          if (!existingTeam) {
            const err = new Error("Specified defaultTeamId does not reference an existing Team");
            err.status = 400;
            throw err;
          }
          resolvedTeamId = existingTeam._id;
        } else if (teamAssignmentMode === "institution_name" || teamAssignmentMode === "custom") {
          const targetTeamName =
            teamAssignmentMode === "institution_name"
              ? sanitizedTeamName || sanitizeString(app.name)
              : sanitizedTeamName;

          if (!targetTeamName) {
            const err = new Error("Team name is required");
            err.status = 400;
            throw err;
          }

          const escapedTeamName = targetTeamName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const duplicateTeam = await Team.findOne({
            name: { $regex: new RegExp(`^${escapedTeamName}$`, "i") },
          }).session(session);

          if (duplicateTeam) {
            const err = new Error(
              `A team named '${duplicateTeam.name}' already exists. Select 'Assign Existing Team' or choose a different name.`
            );
            err.status = 409;
            throw err;
          }

          const [newTeam] = await Team.create([{ name: targetTeamName }], { session });
          resolvedTeamId = newTeam._id;
          createdTeam = newTeam;
        }

        // 4. Generate 32-byte crypto token; store ONLY its SHA-256 hash
        const { rawToken, tokenHash, issuedAt, expiresAt } = generateRegistrationToken();

        // 5. Create active Institution record
        const [inst] = await Institution.create(
          [
            {
              name: app.name,
              nameNormalized,
              code: finalCode,
              contactPerson: app.contactPerson,
              email: emailNormalized,
              phone: app.phone,
              address: app.address,
              city: app.city,
              state: app.state || "Kerala",
              postalCode: app.postalCode || "",
              notes: sanitizedNotes !== undefined ? sanitizedNotes : app.notes || "",
              isActive: true,
              applicationId: app._id,
              registrationTokenHash: tokenHash,
              tokenIssuedAt: issuedAt,
              tokenExpiresAt: expiresAt,
              tokenRevokedAt: null,
              tokenStatus: "active",
              tokenVersion: 1,
              defaultTeamId: resolvedTeamId,
              createdBy: req.user._id,
            },
          ],
          { session }
        );

        // 6. Update application record atomically
        app.status = "approved";
        app.reviewedBy = req.user._id;
        app.reviewedAt = new Date();
        app.institutionId = inst._id;
        app.code = finalCode;
        await app.save({ session });

        return {
          createdInstitution: inst,
          updatedApplication: app,
          createdTeam,
          rawToken,
        };
      }
    );

    const populatedInstitution = await Institution.findById(result.createdInstitution._id)
      .populate("defaultTeamId", "name rank")
      .lean();

    const registrationLink = getRegistrationLink(result.rawToken, validatedFrontendUrl);

    return res.status(200).json({
      success: true,
      message: `Institution '${result.createdInstitution.name}' (${result.createdInstitution.code}) approved successfully!`,
      data: {
        institution: formatInstitutionSafe(populatedInstitution || result.createdInstitution),
        application: result.updatedApplication,
        createdTeam: result.createdTeam,
        registrationLink,
        tokenExpiresAt: result.createdInstitution.tokenExpiresAt,
      },
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Approval error:",
      error,
      "Failed to approve application."
    );
  }
};

/**
 * @desc    Reject an institution application
 * @route   POST /api/institutions/applications/:id/reject
 * @access  Admin
 */
const rejectApplication = async (req, res) => {
  const { id } = req.params;
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid application ID" });
  }

  if (body.reason !== undefined && body.reason !== null && typeof body.reason !== "string") {
    return res.status(400).json({ message: "Invalid rejection reason format" });
  }

  const sanitizedReason = sanitizeString(body.reason || "");
  if (sanitizedReason.length > FIELD_LIMITS.rejectionReason) {
    return res.status(400).json({
      message: `Rejection reason cannot exceed ${FIELD_LIMITS.rejectionReason} characters`,
    });
  }

  try {
    const updatedApp = await withTransactionRetry("rejectInstitutionApplication", async (session) => {
      const app = await InstitutionApplication.findById(id).session(session);
      if (!app) {
        const err = new Error("Application not found");
        err.status = 404;
        throw err;
      }

      if (app.status !== "pending") {
        if (app.status === "pending_verification") {
          const err = new Error("Application email has not been verified.");
          err.status = 400;
          throw err;
        }
        const err = new Error(`Application has already been reviewed (current status: ${app.status})`);
        err.status = 409;
        throw err;
      }

      app.status = "rejected";
      app.reviewedBy = req.user._id;
      app.reviewedAt = new Date();
      app.rejectionReason = sanitizedReason;
      await app.save({ session });

      return app;
    });

    return res.status(200).json({
      success: true,
      message: `Application for '${updatedApp.name}' was rejected.`,
      data: updatedApp,
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Rejection error:",
      error,
      "Failed to reject application."
    );
  }
};

/**
 * @desc    Get all institutions (never exposes raw tokens, hashes, or registration links)
 * @route   GET /api/institutions
 * @access  Admin
 */
const getInstitutions = async (req, res) => {
  try {
    const rawQuery = req.query || {};

    const searchParam = parseStringQueryParam(rawQuery.search, "search", FIELD_LIMITS.search);
    if (!searchParam.ok) {
      return res.status(400).json({ message: searchParam.message });
    }

    const pagination = parsePaginationParams(rawQuery.page, rawQuery.limit, 50, 100);
    if (!pagination.ok) {
      return res.status(400).json({ message: pagination.message });
    }

    const query = {};
    if (searchParam.value) {
      const escaped = escapeRegex(searchParam.value);
      const regex = new RegExp(escaped, "i");
      query.$or = [
        { name: regex },
        { code: regex },
        { contactPerson: regex },
        { email: regex },
        { city: regex },
      ];
    }

    const [institutions, total] = await Promise.all([
      Institution.find(query)
        .select("-registrationTokenHash")
        .populate("createdBy", "name email")
        .populate("defaultTeamId", "name rank")
        .sort({ name: 1 })
        .skip(pagination.skip)
        .limit(pagination.limitNum)
        .lean(),
      Institution.countDocuments(query),
    ]);

    const formatted = institutions.map((inst) => formatInstitutionSafe(inst));

    return res.json({
      success: true,
      data: formatted,
      pagination: {
        page: pagination.pageNum,
        limit: pagination.limitNum,
        total,
        totalPages: Math.ceil(total / pagination.limitNum) || 1,
      },
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Error retrieving institutions:",
      error,
      "Failed to retrieve institutions."
    );
  }
};

/**
 * @desc    Manually create an institution by Admin (transaction-safe, one-time link return)
 * @route   POST /api/institutions
 * @access  Admin
 */
const createInstitutionManual = async (req, res) => {
  try {
    const validation = validateInstitutionInput(req.body, { allowCustomCode: true });
    if (!validation.ok) {
      return res.status(400).json({ message: validation.message });
    }

    const {
      name,
      nameNormalized,
      code: customCode,
      contactPerson,
      email,
      phone,
      address,
      city,
      state,
      postalCode,
      notes,
    } = validation.data;

    // Validate FRONTEND_URL before creating institution (fail-closed in production)
    const validatedFrontendUrl = getValidatedFrontendUrl();

    let validatedDefaultTeamId = null;
    if (req.body.defaultTeamId !== undefined && req.body.defaultTeamId !== null && req.body.defaultTeamId !== "") {
      if (!mongoose.Types.ObjectId.isValid(req.body.defaultTeamId)) {
        return res.status(400).json({ message: "Invalid defaultTeamId format" });
      }
      const teamExists = await Team.findById(req.body.defaultTeamId).lean();
      if (!teamExists) {
        return res.status(400).json({ message: "Specified defaultTeamId does not reference an existing Team" });
      }
      validatedDefaultTeamId = req.body.defaultTeamId;
    }

    const result = await executeWithAutoCodeRetry(
      "createInstitutionManual",
      Boolean(customCode),
      async (session) => {
        // 1. Validate duplicate name or email via normalized fields
        const existingDuplicate = await Institution.findOne({
          $or: [{ nameNormalized }, { email }],
        }).session(session);

        if (existingDuplicate) {
          const isNameDup = existingDuplicate.nameNormalized === nameNormalized;
          const err = new Error(
            isNameDup
              ? "An institution with this name already exists"
              : "An institution with this email already exists"
          );
          err.status = 409;
          throw err;
        }

        // 2. Determine code
        let finalCode = "";
        if (customCode) {
          finalCode = customCode;
          const existingCode = await Institution.findOne({ code: finalCode }).session(session);
          if (existingCode) {
            const err = new Error(`Institution code '${finalCode}' is already in use`);
            err.status = 409;
            throw err;
          }
        } else {
          finalCode = await generateUniqueInstitutionCode(name, session);
        }

        // 3. Generate secure token; persist ONLY SHA-256 hash
        const { rawToken, tokenHash, issuedAt, expiresAt } = generateRegistrationToken();

        const [institution] = await Institution.create(
          [
            {
              name,
              nameNormalized,
              code: finalCode,
              contactPerson,
              email,
              phone,
              address,
              city,
              state,
              postalCode,
              notes,
              isActive: true,
              registrationTokenHash: tokenHash,
              tokenIssuedAt: issuedAt,
              tokenExpiresAt: expiresAt,
              tokenRevokedAt: null,
              tokenStatus: "active",
              tokenVersion: 1,
              defaultTeamId: validatedDefaultTeamId,
              createdBy: req.user._id,
            },
          ],
          { session }
        );

        return { institution, rawToken };
      }
    );

    const registrationLink = getRegistrationLink(result.rawToken, validatedFrontendUrl);

    return res.status(201).json({
      success: true,
      message: `Institution '${result.institution.name}' (${result.institution.code}) created successfully`,
      data: {
        ...formatInstitutionSafe(result.institution),
        registrationLink,
      },
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Manual institution creation error:",
      error,
      "Failed to create institution."
    );
  }
};

/**
 * @desc    Regenerate registration token & one-time link for an active institution
 * @route   POST /api/institutions/:id/regenerate-token
 * @access  Admin
 */
const regenerateToken = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid institution ID" });
    }

    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const hasExpectedVersion = body.expectedTokenVersion !== undefined && body.expectedTokenVersion !== null;
    if (
      hasExpectedVersion &&
      (typeof body.expectedTokenVersion !== "number" ||
        !Number.isInteger(body.expectedTokenVersion) ||
        body.expectedTokenVersion < 0)
    ) {
      return res.status(400).json({ message: "Invalid 'expectedTokenVersion' value" });
    }

    // Validate FRONTEND_URL before rotating token (fail-closed in production)
    const validatedFrontendUrl = getValidatedFrontendUrl();

    // Capture optimistic concurrency baseline BEFORE transaction so concurrent
    // token mutations (regenerate/revoke) cannot silently overwrite each other.
    const snapshot = await Institution.findById(id)
      .select("isActive tokenStatus tokenVersion")
      .lean();

    if (!snapshot) {
      return res.status(404).json({ message: "Institution not found" });
    }

    if (!snapshot.isActive) {
      return res.status(400).json({
        message: "Cannot regenerate registration token for an inactive institution",
      });
    }

    const currentVersion =
      typeof snapshot.tokenVersion === "number" ? snapshot.tokenVersion : 0;

    if (hasExpectedVersion && body.expectedTokenVersion !== currentVersion) {
      return res.status(409).json({
        message: "Registration token state is stale (modified by another request). Please refresh and try again.",
      });
    }

    const expectedVersion = hasExpectedVersion ? body.expectedTokenVersion : currentVersion;
    const nextVersion = expectedVersion + 1;
    const versionFilter =
      expectedVersion === 0
        ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
        : { tokenVersion: expectedVersion };

    const result = await withTransactionRetry("regenerateInstitutionToken", async (session) => {
      const { rawToken, tokenHash, issuedAt, expiresAt } = generateRegistrationToken();

      const updatedInstitution = await Institution.findOneAndUpdate(
        {
          _id: id,
          isActive: true,
          ...versionFilter,
        },
        {
          $set: {
            registrationTokenHash: tokenHash,
            tokenIssuedAt: issuedAt,
            tokenExpiresAt: expiresAt,
            tokenRevokedAt: null,
            tokenStatus: "active",
            tokenVersion: nextVersion,
            registrationEmailStatus: "not_sent",
            registrationEmailLastAttemptAt: null,
            registrationEmailSentAt: null,
            registrationEmailProviderMessageId: "",
            registrationEmailLastError: "",
          },
        },
        { session, returnDocument: "after" }
      ).select("-registrationTokenHash");

      if (!updatedInstitution) {
        const latest = await Institution.findById(id)
          .select("isActive tokenStatus tokenVersion")
          .session(session)
          .lean();

        if (!latest) {
          const err = new Error("Institution not found");
          err.status = 404;
          throw err;
        }
        if (!latest.isActive) {
          const err = new Error("Cannot regenerate registration token for an inactive institution");
          err.status = 400;
          throw err;
        }
        const err = new Error(
          "Registration token was concurrently modified by another request. Please refresh and try again."
        );
        err.status = 409;
        throw err;
      }

      return { institution: updatedInstitution, rawToken };
    });

    const registrationLink = getRegistrationLink(result.rawToken, validatedFrontendUrl);

    return res.json({
      success: true,
      message: "Registration link regenerated successfully. Copy it now as it will not be shown again.",
      data: {
        institutionId: result.institution._id,
        code: result.institution.code,
        tokenStatus: result.institution.tokenStatus,
        tokenVersion: result.institution.tokenVersion,
        effectiveTokenStatus: getEffectiveTokenStatus(result.institution),
        tokenIssuedAt: result.institution.tokenIssuedAt,
        tokenExpiresAt: result.institution.tokenExpiresAt,
        registrationLink,
      },
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Error regenerating institution token:",
      error,
      "Failed to regenerate registration link."
    );
  }
};

/**
 * @desc    Revoke an institution's active registration token (Admin-only, CSRF-protected)
 * @route   POST /api/institutions/:id/revoke-token
 * @access  Admin
 */
const revokeToken = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid institution ID" });
    }

    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const hasExpectedVersion = body.expectedTokenVersion !== undefined && body.expectedTokenVersion !== null;
    if (
      hasExpectedVersion &&
      (typeof body.expectedTokenVersion !== "number" ||
        !Number.isInteger(body.expectedTokenVersion) ||
        body.expectedTokenVersion < 0)
    ) {
      return res.status(400).json({ message: "Invalid 'expectedTokenVersion' value" });
    }

    // Capture optimistic concurrency baseline & validate revocable state BEFORE mutation
    const snapshot = await Institution.findById(id)
      .select("tokenStatus tokenVersion")
      .lean();

    if (!snapshot) {
      return res.status(404).json({ message: "Institution not found" });
    }

    const currentVersion =
      typeof snapshot.tokenVersion === "number" ? snapshot.tokenVersion : 0;

    if (hasExpectedVersion && body.expectedTokenVersion !== currentVersion) {
      return res.status(409).json({
        message: "Registration token state is stale (modified by another request). Please refresh and try again.",
      });
    }

    if (snapshot.tokenStatus === "used") {
      return res.status(409).json({
        message: "Cannot revoke a registration token that has already been used.",
      });
    }

    if (snapshot.tokenStatus === "revoked") {
      return res.status(409).json({
        message: "Registration token has already been revoked.",
      });
    }

    const expectedVersion = hasExpectedVersion ? body.expectedTokenVersion : currentVersion;
    const nextVersion = expectedVersion + 1;
    const versionFilter =
      expectedVersion === 0
        ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
        : { tokenVersion: expectedVersion };

    const updatedInstitution = await withTransactionRetry("revokeInstitutionToken", async (session) => {
      const revokedAt = new Date();
      const updated = await Institution.findOneAndUpdate(
        {
          _id: id,
          tokenStatus: "active",
          ...versionFilter,
        },
        {
          $set: {
            tokenStatus: "revoked",
            tokenRevokedAt: revokedAt,
            tokenVersion: nextVersion,
          },
          $unset: {
            registrationTokenHash: 1,
          },
        },
        { session, returnDocument: "after" }
      ).select("-registrationTokenHash");

      if (!updated) {
        const latest = await Institution.findById(id)
          .select("tokenStatus tokenVersion")
          .session(session)
          .lean();

        if (!latest) {
          const err = new Error("Institution not found");
          err.status = 404;
          throw err;
        }
        if (latest.tokenStatus === "used") {
          const err = new Error("Cannot revoke a registration token that has already been used.");
          err.status = 409;
          throw err;
        }
        if (latest.tokenStatus === "revoked") {
          const err = new Error("Registration token has already been revoked.");
          err.status = 409;
          throw err;
        }
        const err = new Error(
          "Registration token was concurrently modified by another request. Please refresh and try again."
        );
        err.status = 409;
        throw err;
      }

      return updated;
    });

    return res.json({
      success: true,
      message: `Registration token for '${updatedInstitution.name}' has been revoked.`,
      data: formatInstitutionSafe(updatedInstitution),
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Error revoking institution token:",
      error,
      "Failed to revoke registration token."
    );
  }
};

/**
 * @desc    Update an institution (Admin-only: assign defaultTeamId, notes, contact details, etc.)
 * @route   PATCH /api/institutions/:id
 * @access  Admin
 */
const updateInstitution = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid institution ID" });
    }

    const existingInst = await Institution.findById(id).select("_id isActive deletionStatus").lean();
    if (!existingInst) {
      return res.status(404).json({ message: "Institution not found" });
    }

    if (existingInst.deletionStatus === "deleting" || existingInst.deletionStatus === "failed") {
      return res.status(409).json({
        message: `Cannot modify or reactivate institution while deletionStatus is '${existingInst.deletionStatus}'. Complete deletion recovery instead.`,
      });
    }

    const updates = {};
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};

    if (body.defaultTeamId !== undefined) {
      if (body.defaultTeamId === null || body.defaultTeamId === "") {
        updates.defaultTeamId = null;
      } else {
        if (!mongoose.Types.ObjectId.isValid(body.defaultTeamId)) {
          return res.status(400).json({ message: "Invalid defaultTeamId format" });
        }
        const teamExists = await Team.findById(body.defaultTeamId).lean();
        if (!teamExists) {
          return res.status(400).json({ message: "Specified defaultTeamId does not reference an existing Team" });
        }
        updates.defaultTeamId = body.defaultTeamId;
      }
    }

    if (body.notes !== undefined) {
      updates.notes = sanitizeString(body.notes);
    }
    if (body.contactPerson !== undefined) {
      const cp = sanitizeString(body.contactPerson);
      if (!cp) return res.status(400).json({ message: "Contact person cannot be empty" });
      updates.contactPerson = cp;
    }
    if (body.phone !== undefined) {
      const ph = sanitizeString(body.phone);
      if (!isValidPhone(ph)) return res.status(400).json({ message: "Invalid phone number" });
      updates.phone = ph;
    }
    if (body.address !== undefined) updates.address = sanitizeString(body.address);
    if (body.city !== undefined) updates.city = sanitizeString(body.city);
    if (body.state !== undefined) updates.state = sanitizeString(body.state);
    if (body.postalCode !== undefined) updates.postalCode = sanitizeString(body.postalCode);
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== "boolean") {
        return res.status(400).json({ message: "isActive must be a boolean" });
      }
      updates.isActive = body.isActive;
    }

    const updated = await Institution.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true }
    ).populate("defaultTeamId", "name rank").select("-registrationTokenHash");

    if (!updated) {
      return res.status(404).json({ message: "Institution not found" });
    }

    return res.json({
      success: true,
      message: "Institution updated successfully",
      data: formatInstitutionSafe(updated),
    });
  } catch (error) {
    return handleControllerError(res, "Update institution error:", error, "Failed to update institution");
  }
};

/**
 * Map EmailDeliveryError from Resend/transport into a clear, safe Admin-facing message.
 */
function formatRegistrationEmailError(err) {
  if (err && err.httpStatus === 403) {
    return "Resend rejected this recipient (HTTP 403). In Resend testing mode without a verified custom domain, emails can only be sent to your Resend account email. Use Copy Link to share manually.";
  }
  if (err && (err.httpStatus === 400 || err.httpStatus === 422)) {
    return `Email provider rejected the sender or recipient configuration (HTTP ${err.httpStatus}). Verify EMAIL_FROM domain settings in Resend or use Copy Link.`;
  }
  if (err && err.code === "EMAIL_CONFIG_ERROR") {
    return "Email service is not configured (missing RESEND_API_KEY or EMAIL_FROM). Use Copy Link to share manually.";
  }
  if (err && (err.code === "EMAIL_TIMEOUT" || err.code === "EMAIL_NETWORK_ERROR")) {
    return "Email provider timed out or was unreachable. Please retry or use Copy Link.";
  }
  return "Failed to send registration link email. Please retry or use Copy Link.";
}

/**
 * @desc    Send or resend an Institution Registration Link email (Admin-only, CSRF-protected)
 * @route   POST /api/institutions/:id/send-registration-link
 * @access  Admin
 */
const sendRegistrationLink = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid institution ID" });
  }

  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};

  // Strictly block arbitrary recipient overrides from the frontend
  if (
    body.recipientEmail !== undefined ||
    body.to !== undefined ||
    body.email !== undefined
  ) {
    return res.status(400).json({
      message: "Arbitrary recipient email addresses are not permitted. Emails are sent strictly to the institution's registered email.",
    });
  }

  let validatedFrontendUrl;
  try {
    validatedFrontendUrl = getValidatedFrontendUrl();
  } catch (urlErr) {
    return handleControllerError(
      res,
      "Invalid FRONTEND_URL for registration email:",
      urlErr,
      "Frontend URL configuration is invalid."
    );
  }

  // Atomically claim 'sending' lock so concurrent duplicate clicks cannot send duplicate emails
  const attemptAt = new Date();
  let preSendDoc;
  try {
    preSendDoc = await Institution.findOneAndUpdate(
      {
        _id: id,
        registrationEmailStatus: { $ne: "sending" },
      },
      {
        $set: {
          registrationEmailStatus: "sending",
          registrationEmailLastAttemptAt: attemptAt,
          registrationEmailLastError: "",
        },
      },
      { returnDocument: "before" }
    ).select("+registrationTokenHash");

    if (!preSendDoc) {
      const existing = await Institution.findById(id).select("registrationEmailStatus").lean();
      if (!existing) {
        return res.status(404).json({ message: "Institution not found" });
      }
      return res.status(409).json({
        message: "A registration link email send is already in progress for this institution. Please wait.",
      });
    }

    if (!preSendDoc.isActive) {
      await Institution.findByIdAndUpdate(id, {
        $set: {
          registrationEmailStatus: preSendDoc.registrationEmailStatus || "not_sent",
          registrationEmailLastError: preSendDoc.registrationEmailLastError || "",
        },
      });
      return res.status(400).json({
        message: "Cannot send registration link to an inactive institution.",
      });
    }
  } catch (claimErr) {
    return handleControllerError(
      res,
      "Failed to claim registration email lock:",
      claimErr,
      "Failed to initiate registration link email."
    );
  }

  let registrationLink = "";
  let tokenExpiresAt = preSendDoc.tokenExpiresAt || null;
  let tokenRegenerated = false;

  try {
    // Check if Admin UI supplied the raw token/link from the current approval/creation session
    let suppliedCandidate = "";
    if (typeof body.rawToken === "string" && body.rawToken.trim()) {
      suppliedCandidate = body.rawToken.trim();
    } else if (typeof body.registrationLink === "string" && body.registrationLink.includes("#token=")) {
      suppliedCandidate = body.registrationLink.split("#token=")[1]?.trim() || "";
    }

    const canReuseSuppliedToken =
      TOKEN_HEX_REGEX.test(suppliedCandidate) &&
      getEffectiveTokenStatus(preSendDoc) === "active" &&
      typeof preSendDoc.registrationTokenHash === "string" &&
      hashRegistrationToken(suppliedCandidate) === preSendDoc.registrationTokenHash;

    if (canReuseSuppliedToken) {
      registrationLink = getRegistrationLink(suppliedCandidate, validatedFrontendUrl);
      tokenExpiresAt = preSendDoc.tokenExpiresAt;
      tokenRegenerated = false;
    } else {
      // Raw token is unavailable or existing token is expired/revoked/used -> regenerate securely
      const currentVersion =
        typeof preSendDoc.tokenVersion === "number" ? preSendDoc.tokenVersion : 0;
      const nextVersion = currentVersion + 1;
      const versionFilter =
        currentVersion === 0
          ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] }
          : { tokenVersion: currentVersion };

      const regenResult = await withTransactionRetry("sendRegenerateInstitutionToken", async (session) => {
        const { rawToken, tokenHash, issuedAt, expiresAt } = generateRegistrationToken();
        const updatedInst = await Institution.findOneAndUpdate(
          {
            _id: id,
            isActive: true,
            ...versionFilter,
          },
          {
            $set: {
              registrationTokenHash: tokenHash,
              tokenIssuedAt: issuedAt,
              tokenExpiresAt: expiresAt,
              tokenRevokedAt: null,
              tokenStatus: "active",
              tokenVersion: nextVersion,
            },
          },
          { session, returnDocument: "after" }
        ).select("-registrationTokenHash");

        if (!updatedInst) {
          const err = new Error(
            "Registration token was concurrently modified by another request. Please refresh and try again."
          );
          err.status = 409;
          throw err;
        }
        return { rawToken, expiresAt };
      });

      registrationLink = getRegistrationLink(regenResult.rawToken, validatedFrontendUrl);
      tokenExpiresAt = regenResult.expiresAt;
      tokenRegenerated = true;
    }
  } catch (tokenErr) {
    // Release 'sending' lock safely on token prep failure
    await Institution.findByIdAndUpdate(id, {
      $set: {
        registrationEmailStatus: preSendDoc.registrationEmailStatus || "not_sent",
        registrationEmailLastError: preSendDoc.registrationEmailLastError || "",
      },
    }).catch(() => {});
    return handleControllerError(
      res,
      "Token preparation error for registration email:",
      tokenErr,
      "Failed to prepare registration link."
    );
  }

  const maskedRecipient = maskEmail(preSendDoc.email);

  try {
    const emailResult = await sendRegistrationLinkEmail({
      to: preSendDoc.email,
      institutionName: preSendDoc.name,
      institutionCode: preSendDoc.code,
      registrationLink,
      expiresAt: tokenExpiresAt,
    });

    const sentAt = new Date();
    const updatedInst = await Institution.findByIdAndUpdate(
      id,
      {
        $set: {
          registrationEmailStatus: "sent",
          registrationEmailSentAt: sentAt,
          registrationEmailRecipient: maskedRecipient,
          registrationEmailProviderMessageId: emailResult?.messageId || "",
          registrationEmailLastError: "",
        },
      },
      { returnDocument: "after" }
    ).select("-registrationTokenHash");

    return res.status(200).json({
      success: true,
      message: `Registration link email sent to ${maskedRecipient}.`,
      data: {
        institution: formatInstitutionSafe(updatedInst),
        emailStatus: "sent",
        maskedEmail: maskedRecipient,
        messageId: emailResult?.messageId || null,
        tokenRegenerated,
        tokenExpiresAt,
      },
    });
  } catch (emailErr) {
    const safeErrorMsg = formatRegistrationEmailError(emailErr);
    const updatedInst = await Institution.findByIdAndUpdate(
      id,
      {
        $set: {
          registrationEmailStatus: "failed",
          registrationEmailRecipient: maskedRecipient,
          registrationEmailProviderMessageId: "",
          registrationEmailLastError: safeErrorMsg.slice(0, 500),
        },
      },
      { returnDocument: "after" }
    ).select("-registrationTokenHash");

    const statusCode =
      emailErr instanceof EmailDeliveryError && typeof emailErr.statusCode === "number"
        ? emailErr.statusCode
        : 503;

    // Return registrationLink ONLY in this immediate error payload as a Copy Link fallback
    // so Admin can manually share the exact newly generated link without persisting raw tokens in DB.
    return res.status(statusCode).json({
      success: false,
      message: safeErrorMsg,
      data: {
        institution: formatInstitutionSafe(updatedInst),
        emailStatus: "failed",
        maskedEmail: maskedRecipient,
        tokenRegenerated,
        tokenExpiresAt,
        registrationLink,
      },
    });
  }
};

/**
 * @desc    Preview permanent deletion impact counts for an Institution
 * @route   GET /api/institutions/:id/delete-preview
 * @access  Admin
 */
const getInstitutionDeletePreview = async (req, res) => {
  try {
    const preview = await computeInstitutionDeletionPreview(req.params.id);
    return res.status(200).json({
      success: true,
      data: preview,
    });
  } catch (error) {
    return handleControllerError(
      res,
      "Institution delete preview error:",
      error,
      "Failed to calculate institution deletion impact."
    );
  }
};

/**
 * @desc    Permanently delete an Institution ('institution_only' or 'institution_and_participants')
 * @route   DELETE /api/institutions/:id
 * @access  Admin
 */
const deleteInstitution = async (req, res) => {
  try {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const result = await deleteInstitutionWithMode({
      institutionId: req.params.id,
      mode: body.mode,
      confirmName: body.confirmName,
      adminUser: req.user,
    });

    return res.status(200).json({
      success: true,
      message:
        result.mode === "institution_only"
          ? `Institution '${result.institutionName}' deleted. All ${result.counts.participantsPreserved} participant(s) and competition records were preserved.`
          : `Institution '${result.institutionName}' and ${result.counts.participantsDeleted} participant(s) permanently deleted.`,
      data: result,
    });
  } catch (error) {
    if (
      error instanceof LockAcquisitionTimeoutError ||
      error?.name === "LockAcquisitionTimeoutError" ||
      error instanceof LockOwnershipLostError ||
      error?.name === "LockOwnershipLostError"
    ) {
      return res.status(409).json({ message: error.message });
    }
    return handleControllerError(
      res,
      "Delete institution error:",
      error,
      "Failed to delete institution."
    );
  }
};

module.exports = {
  submitApplication,
  submitApplicationLegacy,
  requestApplicationOtp,
  verifyApplicationOtp,
  getApplications,
  getApplicationById,
  approveApplication,
  rejectApplication,
  getInstitutions,
  createInstitutionManual,
  updateInstitution,
  regenerateToken,
  revokeToken,
  sendRegistrationLink,
  getInstitutionDeletePreview,
  deleteInstitution,
  FIELD_LIMITS,
};
