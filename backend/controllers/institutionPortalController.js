const mongoose = require("mongoose");
const Institution = require("../models/Institution");
const Setting = require("../models/Setting");
const OtpChallenge = require("../models/OtpChallenge");
const {
  verifyRegistrationToken,
  hashRegistrationToken,
} = require("../utils/institutionTokenUtils");
const {
  issueAndSendOtp,
  verifyAndConsumeOtp,
  OtpCooldownError,
  OtpInvalidError,
  OtpLockedError,
  OtpExpiredError,
  OtpAlreadyUsedError,
} = require("../utils/otpUtils");
const { EmailDeliveryError } = require("../utils/emailService");
const {
  createInstitutionSession,
  revokeInstitutionSession,
  setInstitutionSessionCookie,
  clearInstitutionSessionCookie,
} = require("../utils/institutionSessionUtils");
const Participant = require("../models/Participant");
const Team = require("../models/Team");
const Group = require("../models/Group");
const Program = require("../models/Program");
const ConversationPair = require("../models/ConversationPair");
const JudgeMark = require("../models/JudgeMark");
const ProgramResult = require("../models/ProgramResult");
const {
  registerParticipant,
  registerParticipantsBatch,
  validateParticipantInput,
} = require("../services/participantRegistrationService");
const {
  LockAcquisitionTimeoutError,
  LockOwnershipLostError,
} = require("../utils/distributedLock");
const sendError = require("../utils/errorResponse");
const multer = require("multer");
const crypto = require("crypto");
const BulkImportBatch = require("../models/BulkImportBatch");
const {
  generateParticipantTemplate,
  parseAndValidateWorkbook,
  savePreviewBatch,
  getPreviewBatch,
  claimBatchForCommit,
  markBatchCommitted,
} = require("../utils/excelImportUtils");

// Configure Multer for in-memory Excel uploads (2MB limit, .xlsx only)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024, // 2MB limit
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const ext = (file.originalname || "").split(".").pop().toLowerCase();
    if (ext !== "xlsx") {
      const err = new Error(
        "Only .xlsx Excel workbooks are supported. Macro-enabled (.xlsm) and other formats are strictly rejected."
      );
      err.status = 400;
      return cb(err, false);
    }
    if (file.mimetype && file.mimetype.includes("macroEnabled")) {
      const err = new Error("Macro-enabled workbooks (.xlsm) are strictly rejected.");
      err.status = 400;
      return cb(err, false);
    }
    cb(null, true);
  },
});

const handleExcelUpload = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ message: "File size exceeds the 2MB limit." });
      }
      return res.status(err.status || 400).json({ message: err.message || "File upload failed." });
    }
    next();
  });
};

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Mask an email address for privacy in public API responses.
 * E.g. "official@darulhuda.com" -> "o***l@darulhuda.com"
 */
function maskEmail(email) {
  if (typeof email !== "string" || !email.includes("@")) return "***@***.***";
  const [local, domain] = email.split("@");
  if (local.length <= 2) {
    return `${local[0]}*@${domain}`;
  }
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

/**
 * Map verifyRegistrationToken failure reason to HTTP status and user-facing message.
 */
function mapTokenVerifyFailure(reason) {
  switch (reason) {
    case "INSTITUTION_INACTIVE":
      return {
        status: 403,
        message: "Institution is deactivated. Please contact the festival administration.",
      };
    case "TOKEN_REVOKED":
      return {
        status: 401,
        message: "This registration link has been revoked. Please request a new link from the administrator.",
      };
    case "TOKEN_EXPIRED":
      return {
        status: 401,
        message: "This registration link has expired. Please contact the festival administrator.",
      };
    case "TOKEN_USED":
      return {
        status: 401,
        message: "This registration link has already been used.",
      };
    case "MISSING_OR_MALFORMED_TOKEN":
    case "INVALID_TOKEN_FORMAT":
    case "TOKEN_NOT_FOUND":
    default:
      return {
        status: 404,
        message: "Invalid or unrecognized registration link.",
      };
  }
}

/**
 * Centralized safe error response handler.
 * Never leaks raw secrets, tokens, or internal error stack traces.
 */
function handlePortalError(res, logLabel, error, fallbackMessage) {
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

  if (error && typeof error.status === "number" && error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error(logLabel, {
    name: error?.name,
    code: error?.code,
    message: error?.message,
  });

  return res.status(500).json({ message: fallbackMessage });
}

/**
 * @desc    Verify that an institution registration link (token from fragment) is valid
 * @route   POST /api/institutions/portal/verify-link
 * @access  Public
 */
const verifyPortalLink = async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token || typeof token !== "string" || !token.trim()) {
      return res.status(400).json({ message: "Registration token is required." });
    }

    const result = await verifyRegistrationToken(token.trim());
    if (!result.valid) {
      const err = mapTokenVerifyFailure(result.reason);
      return res.status(err.status).json({ message: err.message });
    }

    // Check if festival registration is currently open
    const setting = await Setting.findOne().lean();
    if (setting && setting.institutionRegistrationOpen === false) {
      return res.status(403).json({
        message: "Institution registration is currently closed by the festival administration.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Registration link is valid.",
      data: {
        institutionId: result.institution._id,
        name: result.institution.name,
        code: result.institution.code,
        maskedEmail: maskEmail(result.institution.email),
        tokenExpiresAt: result.institution.tokenExpiresAt,
      },
    });
  } catch (error) {
    return handlePortalError(
      res,
      "Verify portal link error:",
      error,
      "Failed to verify registration link."
    );
  }
};

/**
 * @desc    Request an OTP to log into the institution portal
 * @route   POST /api/institutions/portal/request-otp
 * @access  Public (Validated by registration link token)
 */
const requestPortalOtp = async (req, res) => {
  try {
    const { token } = req.body || {};
    if (!token || typeof token !== "string" || !token.trim()) {
      return res.status(400).json({ message: "Registration token is required." });
    }

    // 1. Verify link token validity
    const result = await verifyRegistrationToken(token.trim());
    if (!result.valid) {
      const err = mapTokenVerifyFailure(result.reason);
      return res.status(err.status).json({ message: err.message });
    }

    // 2. Check if festival registration is currently open
    const setting = await Setting.findOne().lean();
    if (setting && setting.institutionRegistrationOpen === false) {
      return res.status(403).json({
        message: "Institution registration is currently closed by the festival administration.",
      });
    }

    // 3. Fetch institution document from DB to derive registered email (NEVER trust client email)
    const institution = await Institution.findById(result.institution._id);
    if (!institution || !institution.isActive) {
      return res.status(403).json({
        message: "Institution is inactive. Please contact the administrator.",
      });
    }

    // 4. Issue and deliver OTP via Stage 2 OTP infrastructure
    const otpResult = await issueAndSendOtp({
      purpose: "portal_login",
      targetId: institution._id,
      email: institution.email,
      institutionName: institution.name,
      tokenVersionAtIssue: institution.tokenVersion,
    });

    return res.status(200).json({
      success: true,
      message: "Verification code sent to registered institution email.",
      data: {
        challengeId: otpResult.challengeId,
        maskedEmail: maskEmail(institution.email),
        expiresAt: otpResult.expiresAt,
        resendCooldownUntil: otpResult.resendCooldownUntil,
      },
    });
  } catch (error) {
    return handlePortalError(
      res,
      "Request portal OTP error:",
      error,
      "Failed to send verification code. Please try again."
    );
  }
};

/**
 * @desc    Verify portal OTP and establish authenticated session via HttpOnly cookie
 * @route   POST /api/institutions/portal/verify-otp
 * @access  Public (Validated by registration link token and OTP)
 */
const verifyPortalOtp = async (req, res) => {
  try {
    const { token, challengeId, otp } = req.body || {};

    if (!token || typeof token !== "string" || !token.trim()) {
      return res.status(400).json({ message: "Registration token is required." });
    }

    if (!challengeId || !mongoose.Types.ObjectId.isValid(challengeId)) {
      return res.status(400).json({ message: "A valid challenge ID is required." });
    }

    const trimmedOtp = typeof otp === "string" ? otp.trim() : "";
    if (!/^\d{6}$/.test(trimmedOtp)) {
      return res.status(400).json({ message: "A valid 6-digit verification code is required." });
    }

    // 1. Verify link token validity
    const tokenResult = await verifyRegistrationToken(token.trim());
    if (!tokenResult.valid) {
      const err = mapTokenVerifyFailure(tokenResult.reason);
      return res.status(err.status).json({ message: err.message });
    }

    // 2. Fetch live institution document
    const institution = await Institution.findById(tokenResult.institution._id).populate(
      "defaultTeamId",
      "name rank"
    );
    if (!institution || !institution.isActive) {
      return res.status(403).json({
        message: "Institution is inactive. Please contact the administrator.",
      });
    }

    // 3. Atomically verify and consume OTP challenge using Stage 2 infrastructure
    const consumedChallenge = await verifyAndConsumeOtp({
      challengeId,
      purpose: "portal_login",
      targetId: institution._id,
      email: institution.email,
      otp: trimmedOtp,
    });

    // 4. Verify tokenVersion consistency: reject if tokenVersion was bumped after issue
    if (
      typeof consumedChallenge.tokenVersionAtIssue === "number" &&
      consumedChallenge.tokenVersionAtIssue !== institution.tokenVersion
    ) {
      return res.status(401).json({
        message: "Registration credentials have changed. Please request a new verification code.",
      });
    }

    // 5. Create secure server-side session
    const { rawToken, session, expiresAt } = await createInstitutionSession(institution, req);

    // 6. Set HttpOnly cookie
    setInstitutionSessionCookie(res, rawToken);

    return res.status(200).json({
      success: true,
      message: "Authenticated successfully. Session established.",
      data: {
        institution: {
          _id: institution._id,
          name: institution.name,
          code: institution.code,
          email: institution.email,
          contactPerson: institution.contactPerson,
          phone: institution.phone,
          address: institution.address,
          city: institution.city,
          state: institution.state,
          postalCode: institution.postalCode,
          defaultTeamId: institution.defaultTeamId,
        },
        sessionExpiresAt: expiresAt,
      },
    });
  } catch (error) {
    return handlePortalError(
      res,
      "Verify portal OTP error:",
      error,
      "Failed to verify verification code."
    );
  }
};

/**
 * @desc    Get currently authenticated institution profile
 * @route   GET /api/institutions/portal/me
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const getPortalMe = async (req, res) => {
  try {
    const institution = req.institution;
    const session = req.institutionSession;

    return res.status(200).json({
      success: true,
      data: {
        institution: {
          _id: institution._id,
          name: institution.name,
          code: institution.code,
          email: institution.email,
          contactPerson: institution.contactPerson,
          phone: institution.phone,
          address: institution.address,
          city: institution.city,
          state: institution.state,
          postalCode: institution.postalCode,
          defaultTeamId: institution.defaultTeamId,
        },
        session: {
          id: session._id,
          expiresAt: session.expiresAt,
          lastActivityAt: session.lastActivityAt,
        },
      },
    });
  } catch (error) {
    return handlePortalError(
      res,
      "Get portal me error:",
      error,
      "Failed to fetch institution profile."
    );
  }
};

/**
 * @desc    Get dashboard summary statistics for authenticated institution
 * @route   GET /api/institutions/portal/stats
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const getPortalStats = async (req, res) => {
  try {
    const institutionId = req.institution._id;
    const [total, pendingCount, approvedCount, rejectedCount, byGroup, recent, setting] = await Promise.all([
      Participant.countDocuments({ institutionId }),
      Participant.countDocuments({ institutionId, registrationStatus: "pending" }),
      Participant.countDocuments({ institutionId, registrationStatus: { $nin: ["pending", "rejected"] } }),
      Participant.countDocuments({ institutionId, registrationStatus: "rejected" }),
      Participant.aggregate([
        { $match: { institutionId } },
        { $group: { _id: "$groupId", count: { $sum: 1 } } },
        { $lookup: { from: "groups", localField: "_id", foreignField: "_id", as: "group" } },
        { $unwind: { path: "$group", preserveNullAndEmptyArrays: true } },
        { $project: { groupId: "$_id", groupName: "$group.name", count: 1 } },
        { $sort: { groupName: 1 } },
      ]),
      Participant.find({ institutionId })
        .select("-image")
        .populate("groupId", "name")
        .populate("programs", "name")
        .sort({ createdAt: -1 })
        .limit(5),
      Setting.findOne()
        .select("institutionRegistrationOpen")
        .lean()
        .catch(() => null),
    ]);

    const registrationOpen =
      setting && typeof setting.institutionRegistrationOpen === "boolean"
        ? setting.institutionRegistrationOpen
        : null;

    return res.status(200).json({
      success: true,
      data: {
        total,
        pendingCount,
        approvedCount,
        rejectedCount,
        byGroup: byGroup.map((g) => ({
          groupId: g.groupId,
          groupName: g.groupName || "Unassigned",
          count: g.count,
        })),
        recent,
        registrationOpen,
      },
    });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve institution stats", error);
  }
};

/**
 * @desc    Log out from institution portal by revoking server session and clearing cookie
 * @route   POST /api/institutions/portal/logout
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const portalLogout = async (req, res) => {
  try {
    if (req.institutionSession && req.institutionSession._id) {
      await revokeInstitutionSession(req.institutionSession._id).catch(() => {});
    }

    clearInstitutionSessionCookie(res);

    return res.status(200).json({
      success: true,
      message: "Logged out successfully.",
    });
  } catch (error) {
    clearInstitutionSessionCookie(res);
    return handlePortalError(
      res,
      "Portal logout error:",
      error,
      "Failed to complete logout."
    );
  }
};

/**
 * @desc    Create participant for authenticated institution
 * @route   POST /api/institutions/portal/participants
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const createInstitutionParticipant = async (req, res) => {
  try {
    // 1. Check registration open
    const setting = await Setting.findOne();
    if (setting && setting.institutionRegistrationOpen === false) {
      return res.status(403).json({
        message: "Institution registration is currently closed",
      });
    }

    // 2. Check active institution
    if (!req.institution || !req.institution.isActive) {
      return res.status(403).json({
        message: "Institution is inactive. Please contact the administrator.",
      });
    }

    // 3. Security: Check for forbidden body injections
    if (req.body.institutionId && req.body.institutionId.toString() !== req.institution._id.toString()) {
      return res.status(400).json({
        message: "Specifying or overriding institutionId is not permitted. Institution is derived strictly from your authenticated session.",
      });
    }

    if (
      req.body.totalScore !== undefined ||
      req.body.marks !== undefined ||
      req.body.scores !== undefined ||
      req.body.rank !== undefined
    ) {
      return res.status(400).json({
        message: "Participants cannot be registered with predefined scores, marks, or ranks.",
      });
    }

    // 4. Default team enforcement
    const defaultTeamId = req.institution.defaultTeamId?._id || req.institution.defaultTeamId;

    if (!defaultTeamId) {
      return res.status(400).json({
        message: "Institution does not have a default team configured. Please contact the administrator.",
      });
    }

    if (req.body.teamId && req.body.teamId.toString() !== defaultTeamId.toString()) {
      return res.status(400).json({
        message: "Institutions are assigned to a specific team and cannot select an arbitrary team.",
      });
    }

    const teamExists = await Team.findById(defaultTeamId);
    if (!teamExists) {
      return res.status(400).json({
        message: "Institution's configured default team does not exist. Please contact the administrator.",
      });
    }

    // 5. Register participant via shared service (auto-allocate chest number strictly)
    const participant = await registerParticipant({
      name: req.body.name,
      teamId: defaultTeamId,
      groupId: req.body.groupId,
      programs: req.body.programs,
      programTopics: req.body.programTopics,
      image: req.body.image,
      groupPartners: req.body.groupPartners,
      institutionId: req.institution._id,
      autoAllocateChestNumber: true, // Institution chest numbers are ALWAYS automatically allocated
      isInstitution: true,
    });

    res.status(201).json(participant);
  } catch (error) {
    if (error && typeof error.status === "number") {
      return res.status(error.status).json({ message: error.message });
    }
    if (
      error instanceof LockAcquisitionTimeoutError ||
      error.name === "LockAcquisitionTimeoutError" ||
      error instanceof LockOwnershipLostError ||
      error.name === "LockOwnershipLostError"
    ) {
      return res.status(409).json({ message: error.message });
    }
    sendError(res, 400, "Failed to register participant", error);
  }
};

/**
 * @desc    Get participants for authenticated institution
 * @route   GET /api/institutions/portal/participants
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const getInstitutionParticipants = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 50), 200);
    const skip = (page - 1) * limit;

    const filter = { institutionId: req.institution._id };

    if (req.query.groupId) {
      filter.groupId = req.query.groupId;
    }

    if (req.query.status && ["pending", "approved", "rejected"].includes(req.query.status)) {
      if (req.query.status === "approved") {
        filter.registrationStatus = { $nin: ["pending", "rejected"] };
      } else {
        filter.registrationStatus = req.query.status;
      }
    }

    if (req.query.search) {
      const safeSearch = escapeRegex(String(req.query.search).trim());
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { chestNumber: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const [participants, total] = await Promise.all([
      Participant.find(filter)
        .select("-image")
        .populate("teamId", "name")
        .populate("groupId", "name")
        .populate("programs", "name language isConversation")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Participant.countDocuments(filter),
    ]);

    res.json({
      data: participants,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve institution participants", error);
  }
};

/**
 * @desc    Get single participant for authenticated institution
 * @route   GET /api/institutions/portal/participants/:id
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const getInstitutionParticipantById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: "Participant not found" });
    }

    const participant = await Participant.findOne({
      _id: req.params.id,
      institutionId: req.institution._id,
    })
      .select("-image")
      .populate("teamId", "name")
      .populate("groupId", "name")
      .populate("programs", "name language isConversation");

    if (!participant) {
      return res.status(404).json({ message: "Participant not found" });
    }

    // 3b. Lock approved participants from Institution Portal edits
    const isPendingOrRejected =
      participant.registrationStatus === "pending" ||
      participant.registrationStatus === "rejected";

    if (!isPendingOrRejected) {
      return res.status(403).json({
        message: "Approved participants cannot be edited through the Institution Portal.",
      });
    }

    const conversationPairs = await ConversationPair.find({
      participants: participant._id,
    })
      .populate("participants", "name chestNumber teamId groupId")
      .populate("programId", "name language isConversation");

    res.json({
      ...participant.toObject(),
      conversationPairs,
    });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve participant", error);
  }
};

/**
 * @desc    Update safe participant fields for authenticated institution
 * @route   PUT /api/institutions/portal/participants/:id
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const updateInstitutionParticipant = async (req, res) => {
  try {
    // 1. Check registration open
    const setting = await Setting.findOne();
    if (setting && setting.institutionRegistrationOpen === false) {
      return res.status(403).json({
        message: "Institution registration is currently closed",
      });
    }

    // 2. Check active institution
    if (!req.institution || !req.institution.isActive) {
      return res.status(403).json({
        message: "Institution is inactive. Please contact the administrator.",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: "Participant not found" });
    }

    // 3. Find participant strictly scoped to authenticated institution
    const participant = await Participant.findOne({
      _id: req.params.id,
      institutionId: req.institution._id,
    });

    if (!participant) {
      return res.status(404).json({ message: "Participant not found" });
    }

    // 3b. Lock approved participants from Institution Portal edits
    const isPendingOrRejected =
      participant.registrationStatus === "pending" ||
      participant.registrationStatus === "rejected";

    if (!isPendingOrRejected) {
      return res.status(403).json({
        message: "Approved participants cannot be edited through the Institution Portal.",
      });
    }

    // 4. Verify participant does NOT already have marks, scores, or results recorded
    const [hasJudgeMarks, hasProgramResults] = await Promise.all([
      JudgeMark.exists({ participantId: participant._id }),
      ProgramResult.exists({ participantId: participant._id }),
    ]);

    if (hasJudgeMarks || hasProgramResults || (participant.totalScore && participant.totalScore > 0)) {
      return res.status(400).json({
        message: "Cannot modify participant details after marks or scores have been recorded.",
      });
    }

    // 5. Check for forbidden modification attempts
    if (req.body.chestNumber !== undefined && String(req.body.chestNumber).trim() !== participant.chestNumber) {
      return res.status(400).json({
        message: "Institutions are not permitted to modify assigned chest numbers.",
      });
    }

    if (req.body.institutionId && req.body.institutionId.toString() !== req.institution._id.toString()) {
      return res.status(400).json({
        message: "Cannot reassign participant to another institution.",
      });
    }

    if (req.body.teamId && req.body.teamId.toString() !== participant.teamId?.toString()) {
      return res.status(400).json({
        message: "Cannot change participant's assigned team.",
      });
    }

    if (
      req.body.totalScore !== undefined ||
      req.body.marks !== undefined ||
      req.body.scores !== undefined ||
      req.body.rank !== undefined
    ) {
      return res.status(400).json({
        message: "Cannot modify scoring or ranking fields.",
      });
    }

    // 6. Validate and update pending/rejected submission fields
    const nextName =
      req.body.name !== undefined
        ? typeof req.body.name === "string"
          ? req.body.name.trim()
          : ""
        : participant.name;

    if (!nextName) {
      return res.status(400).json({ message: "Participant name cannot be empty" });
    }

    const nextGroupId = req.body.groupId !== undefined ? req.body.groupId : participant.groupId;
    const nextPrograms = Array.isArray(req.body.programs) ? req.body.programs : participant.programs;
    const nextProgramTopics = Array.isArray(req.body.programTopics)
      ? req.body.programTopics
      : participant.programTopics;

    if (!nextGroupId || !mongoose.Types.ObjectId.isValid(nextGroupId)) {
      return res.status(400).json({ message: "Invalid category group ID" });
    }

    const groupDoc = await Group.findById(nextGroupId).select("_id").lean();
    if (!groupDoc) {
      return res.status(400).json({ message: "Category group not found" });
    }

    // Validate programs belong to the target group (if any programs are selected)
    if (Array.isArray(nextPrograms) && nextPrograms.length > 0) {
      const invalidId = nextPrograms.find((pid) => !mongoose.Types.ObjectId.isValid(pid));
      if (invalidId) {
        return res.status(400).json({ message: "Invalid program ID" });
      }
      const progDocs = await Program.find({ _id: { $in: nextPrograms } }).select("_id groupId").lean();
      if (progDocs.length !== new Set(nextPrograms.map((p) => p.toString())).size) {
        return res.status(400).json({ message: "One or more selected programs were not found" });
      }
      const mismatchedProg = progDocs.find(
        (p) => p.groupId && p.groupId.toString() !== nextGroupId.toString()
      );
      if (mismatchedProg) {
        return res.status(400).json({
          message: "One or more selected programs do not belong to the selected category group",
        });
      }
    }

    const { validProgramTopics } = await validateParticipantInput({
      name: nextName,
      teamId: participant.teamId,
      groupId: nextGroupId,
      programs: nextPrograms,
      programTopics: nextProgramTopics,
      institutionId: req.institution._id,
      isInstitution: true,
    });

    participant.name = nextName;
    participant.groupId = nextGroupId;
    participant.programs = nextPrograms;
    participant.programTopics = validProgramTopics;

    if (req.body.image !== undefined) {
      participant.image = req.body.image || "";
    }

    // If rejected and edited/resubmitted, return to pending approval queue
    if (participant.registrationStatus === "rejected") {
      participant.registrationStatus = "pending";
      participant.rejectedBy = null;
      participant.rejectedAt = null;
      participant.rejectionReason = "";
    }

    await participant.save();

    res.json(participant);
  } catch (error) {
    if (error && typeof error.status === "number") {
      return res.status(error.status).json({ message: error.message });
    }
    sendError(res, 400, "Failed to update participant", error);
  }
};

/**
 * @desc    Download official Excel participant registration template
 * @route   GET /api/institutions/portal/participants/template
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const downloadParticipantTemplate = async (req, res) => {
  try {
    const buffer = await generateParticipantTemplate();
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="AL_MAVAHIB_Participant_Registration_Template.xlsx"'
    );
    return res.status(200).send(buffer);
  } catch (error) {
    sendError(res, 500, "Failed to generate Excel registration template", error);
  }
};

/**
 * @desc    Preview and validate uploaded Excel participant registration workbook
 * @route   POST /api/institutions/portal/participants/bulk/preview
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const previewBulkParticipants = async (req, res) => {
  try {
    // 1. Check registration open
    const setting = await Setting.findOne();
    if (setting && setting.institutionRegistrationOpen === false) {
      return res.status(403).json({
        message: "Institution registration is currently closed",
      });
    }

    // 2. Check active institution
    if (!req.institution || !req.institution.isActive) {
      return res.status(403).json({
        message: "Institution is inactive. Please contact the administrator.",
      });
    }

    // 3. Default team enforcement
    const defaultTeamId = req.institution.defaultTeamId?._id || req.institution.defaultTeamId;
    if (!defaultTeamId) {
      return res.status(400).json({
        message: "Institution does not have a default team configured. Please contact the administrator.",
      });
    }

    // 4. File existence check
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        message: "No file uploaded. Please upload a valid .xlsx file.",
      });
    }

    // 5. Parse and validate workbook
    const validationResult = await parseAndValidateWorkbook(req.file.buffer, {
      institutionId: req.institution._id,
      defaultTeamId,
    });

    if (!validationResult.valid) {
      return res.status(400).json({
        valid: false,
        totalRows: validationResult.totalRows,
        validRows: validationResult.validRows,
        errorCount: validationResult.errorCount,
        errors: validationResult.errors,
        preview: [],
      });
    }

    // 6. Cache preview batch for commit in MongoDB
    const fileHash = req.file?.buffer
      ? crypto.createHash("sha256").update(req.file.buffer).digest("hex")
      : null;

    if (fileHash) {
      // 6a. Check if this exact workbook was already committed recently (10-minute duplicate protection window)
      const recentCommitted = await BulkImportBatch.findOne({
        institutionId: req.institution._id,
        fileHash,
        status: "committed",
        committedAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) },
      });
      if (recentCommitted) {
        return res.status(409).json({
          success: false,
          message: "An identical workbook was already committed recently for your institution.",
          importBatchId: recentCommitted.importBatchId,
          recovered: true,
          registeredCount: recentCommitted.result?.registeredCount || recentCommitted.validRows,
          participants: recentCommitted.result?.participants || [],
          data: recentCommitted.result,
        });
      }

      // 6b. Check if an active unexpired preview batch already exists for this institution and file
      const existingActivePreview = await BulkImportBatch.findOne({
        institutionId: req.institution._id,
        fileHash,
        status: "previewed",
        expiresAt: { $gt: new Date() },
      });
      if (existingActivePreview) {
        // Refresh expiration window to 15 minutes from now
        existingActivePreview.expiresAt = new Date(Date.now() + 15 * 60 * 1000);
        await existingActivePreview.save();

        return res.status(200).json({
          valid: true,
          importBatchId: existingActivePreview.importBatchId,
          totalRows: existingActivePreview.totalRows,
          validRows: existingActivePreview.validRows,
          errorCount: existingActivePreview.errorCount,
          errors: existingActivePreview.errors,
          preview: existingActivePreview.participants,
          reusedPreview: true,
        });
      }
    }

    const importBatchId = await savePreviewBatch({
      institutionId: req.institution._id,
      participants: validationResult.parsedParticipants,
      totalRows: validationResult.totalRows,
      validRows: validationResult.validRows,
      errorCount: 0,
      errors: [],
      fileName: req.file?.originalname || "participants.xlsx",
      fileHash,
    });

    return res.status(200).json({
      valid: true,
      importBatchId,
      totalRows: validationResult.totalRows,
      validRows: validationResult.validRows,
      errorCount: 0,
      errors: [],
      preview: validationResult.parsedParticipants,
    });
  } catch (error) {
    if (error && typeof error.status === "number") {
      return res.status(error.status).json({ message: error.message });
    }
    sendError(res, 400, "Failed to preview Excel workbook", error);
  }
};

/**
 * @desc    Commit previously previewed (or uploaded) bulk participant registration
 * @route   POST /api/institutions/portal/participants/bulk/commit
 * @access  Institution Protected (Cookie: instSessionToken)
 */
const commitBulkParticipants = async (req, res) => {
  try {
    // 1. Check registration open
    const setting = await Setting.findOne();
    if (setting && setting.institutionRegistrationOpen === false) {
      return res.status(403).json({
        message: "Institution registration is currently closed",
      });
    }

    // 2. Check active institution
    if (!req.institution || !req.institution.isActive) {
      return res.status(403).json({
        message: "Institution is inactive. Please contact the administrator.",
      });
    }

    // 3. Default team enforcement
    const defaultTeamId = req.institution.defaultTeamId?._id || req.institution.defaultTeamId;
    if (!defaultTeamId) {
      return res.status(400).json({
        message: "Institution does not have a default team configured. Please contact the administrator.",
      });
    }

    const teamExists = await Team.findById(defaultTeamId);
    if (!teamExists) {
      return res.status(400).json({
        message: "Institution's configured default team does not exist. Please contact the administrator.",
      });
    }

    // 4. Resolve participants to register
    let participantsToRegister = [];
    let importBatchId = req.body?.importBatchId;
    let commitOwnerToken = null;

    if (importBatchId) {
      const existingBatch = await BulkImportBatch.findOne({
        importBatchId,
        institutionId: req.institution._id,
      });

      if (!existingBatch) {
        return res.status(404).json({
          message: "Preview batch expired or not found. Please re-upload the workbook to preview.",
        });
      }

      // Idempotent recovery for already-committed batch
      if (existingBatch.status === "committed") {
        return res.status(409).json({
          success: false,
          message: "This import batch has already been committed.",
          importBatchId,
          recovered: true,
          registeredCount: existingBatch.result?.registeredCount || existingBatch.validRows,
          participants: existingBatch.result?.participants || [],
          data: existingBatch.result,
        });
      }

      // Expiry check
      if (existingBatch.status === "previewed" && existingBatch.expiresAt && existingBatch.expiresAt < new Date()) {
        return res.status(404).json({
          message: "Preview batch expired or not found. Please re-upload the workbook to preview.",
        });
      }

      // Atomic claim to transition status from "previewed" (or expired lease) to "committing"
      commitOwnerToken = crypto.randomUUID();
      const claimedBatch = await claimBatchForCommit(
        importBatchId,
        req.institution._id,
        commitOwnerToken
      );

      if (!claimedBatch) {
        // Check if another request finished committing it in the meantime
        const currentBatch = await BulkImportBatch.findOne({
          importBatchId,
          institutionId: req.institution._id,
        });
        if (currentBatch && currentBatch.status === "committed") {
          return res.status(409).json({
            success: false,
            message: "This import batch has already been committed.",
            importBatchId,
            registeredCount: currentBatch.result?.registeredCount || currentBatch.validRows,
            participants: currentBatch.result?.participants || [],
            recovered: true,
            data: currentBatch.result,
          });
        }
        return res.status(409).json({
          message: "This import batch is currently being committed or has already been committed.",
        });
      }

      participantsToRegister = claimedBatch.participants;

      // Defensive check: reject commit if an identical workbook was already committed recently for this institution
      if (claimedBatch.fileHash) {
        const alreadyCommittedSameFile = await BulkImportBatch.findOne({
          institutionId: req.institution._id,
          fileHash: claimedBatch.fileHash,
          status: "committed",
          _id: { $ne: claimedBatch._id },
          committedAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) },
        });
        if (alreadyCommittedSameFile) {
          claimedBatch.status = "failed";
          claimedBatch.commitOwnerToken = null;
          claimedBatch.commitLeaseExpiresAt = null;
          await claimedBatch.save();

          return res.status(409).json({
            success: false,
            message: "An identical workbook was already committed recently for your institution.",
            importBatchId: alreadyCommittedSameFile.importBatchId,
            recovered: true,
            registeredCount: alreadyCommittedSameFile.result?.registeredCount || alreadyCommittedSameFile.validRows,
            participants: alreadyCommittedSameFile.result?.participants || [],
            data: alreadyCommittedSameFile.result,
          });
        }
      }
    } else if (req.file && req.file.buffer) {
      // Direct commit via file upload
      const fileHash = crypto.createHash("sha256").update(req.file.buffer).digest("hex");

      // Idempotency check: see if identical file was committed within the last 10 minutes
      const existingCommitted = await BulkImportBatch.findOne({
        institutionId: req.institution._id,
        fileHash,
        status: "committed",
        committedAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) },
      });

      if (existingCommitted) {
        return res.status(200).json({
          success: true,
          importBatchId: existingCommitted.importBatchId,
          registeredCount: existingCommitted.result?.registeredCount || existingCommitted.validRows,
          participants: existingCommitted.result?.participants || [],
          recovered: true,
        });
      }

      const validationResult = await parseAndValidateWorkbook(req.file.buffer, {
        institutionId: req.institution._id,
        defaultTeamId,
      });

      if (!validationResult.valid) {
        return res.status(400).json({
          valid: false,
          errors: validationResult.errors,
          message: "Validation failed for one or more participant rows.",
        });
      }

      importBatchId = crypto.randomUUID();
      commitOwnerToken = crypto.randomUUID();
      participantsToRegister = validationResult.parsedParticipants;

      await BulkImportBatch.create({
        importBatchId,
        institutionId: req.institution._id,
        status: "committing",
        fileName: req.file.originalname,
        fileHash,
        totalRows: validationResult.totalRows,
        validRows: validationResult.validRows,
        errorCount: 0,
        errors: [],
        participants: validationResult.parsedParticipants,
        commitOwnerToken,
        committingAt: new Date(),
        commitLeaseExpiresAt: new Date(Date.now() + 60000),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
    } else if (Array.isArray(req.body?.participants) && req.body.participants.length > 0) {
      participantsToRegister = req.body.participants;
      importBatchId = crypto.randomUUID();
      commitOwnerToken = crypto.randomUUID();

      await BulkImportBatch.create({
        importBatchId,
        institutionId: req.institution._id,
        status: "committing",
        totalRows: participantsToRegister.length,
        validRows: participantsToRegister.length,
        participants: participantsToRegister,
        commitOwnerToken,
        committingAt: new Date(),
        commitLeaseExpiresAt: new Date(Date.now() + 60000),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });
    } else {
      return res.status(400).json({
        message: "Missing importBatchId or workbook file for bulk commit.",
      });
    }

    // 5. Execute atomic bulk registration via shared service
    const createdParticipants = await registerParticipantsBatch({
      participants: participantsToRegister,
      institutionId: req.institution._id,
      teamId: defaultTeamId,
      isInstitution: true,
      importBatchId,
      commitOwnerToken,
    });

    return res.status(201).json({
      success: true,
      importBatchId,
      registeredCount: createdParticipants.length,
      participants: createdParticipants,
    });
  } catch (error) {
    if (error && typeof error.status === "number") {
      return res.status(error.status).json({ message: error.message });
    }
    if (
      error instanceof LockAcquisitionTimeoutError ||
      error.name === "LockAcquisitionTimeoutError" ||
      error instanceof LockOwnershipLostError ||
      error.name === "LockOwnershipLostError"
    ) {
      return res.status(409).json({ message: error.message });
    }
    sendError(res, 400, "Failed to commit bulk participant registration", error);
  }
};

module.exports = {
  maskEmail,
  verifyPortalLink,
  requestPortalOtp,
  verifyPortalOtp,
  getPortalMe,
  getPortalStats,
  portalLogout,
  createInstitutionParticipant,
  getInstitutionParticipants,
  getInstitutionParticipantById,
  updateInstitutionParticipant,
  downloadParticipantTemplate,
  previewBulkParticipants,
  commitBulkParticipants,
  handleExcelUpload,
};
