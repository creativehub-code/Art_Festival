const crypto = require("crypto");
const mongoose = require("mongoose");
const InstitutionSession = require("../models/InstitutionSession");
const Institution = require("../models/Institution");

const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const COOKIE_NAME = "instSessionToken";

/**
 * Deterministically compute the SHA-256 digest of a raw session token.
 */
function hashSessionToken(rawToken) {
  if (typeof rawToken !== "string") {
    throw new TypeError("Raw session token must be a string");
  }
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Generate a cryptographically secure 256-bit random session token (64 hex characters).
 */
function generateSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Create a new InstitutionSession document for an institution.
 * Returns the raw unhashed token (to be sent once via httpOnly cookie) and the persisted session doc.
 */
async function createInstitutionSession(institution, req = null, options = {}) {
  if (!institution || !institution._id) {
    throw new Error("A valid Institution object is required to create a session");
  }

  const rawToken = generateSessionToken();
  const sessionTokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  let ipAddress = "";
  let userAgent = "";

  if (req) {
    ipAddress =
      req.ip ||
      (req.headers && req.headers["x-forwarded-for"]
        ? String(req.headers["x-forwarded-for"]).split(",")[0].trim()
        : "") ||
      "";
    if (ipAddress.length > 100) ipAddress = ipAddress.slice(0, 100);

    userAgent = (req.get && req.get("user-agent")) || "";
    if (userAgent.length > 500) userAgent = userAgent.slice(0, 500);
  }

  const tokenVersionAtLogin =
    typeof institution.tokenVersion === "number" ? institution.tokenVersion : 1;

  const sessionData = {
    institutionId: institution._id,
    sessionTokenHash,
    tokenVersionAtLogin,
    expiresAt,
    revokedAt: null,
    lastActivityAt: now,
    ipAddress,
    userAgent,
  };

  const createOptions = options.session ? { session: options.session } : {};
  const [createdSession] = await InstitutionSession.create([sessionData], createOptions);

  return {
    rawToken,
    session: createdSession,
    expiresAt,
  };
}

/**
 * Verify a raw session token against the database and evaluate all invalidation invariants.
 * Invariants checked:
 *  1. Token hash exists in InstitutionSession
 *  2. session.revokedAt is null
 *  3. session.expiresAt > Date.now()
 *  4. Associated Institution exists and isActive === true
 *  5. institution.tokenVersion === session.tokenVersionAtLogin
 */
async function verifyInstitutionSession(rawToken, options = {}) {
  if (!rawToken || typeof rawToken !== "string" || !rawToken.trim()) {
    return { ok: false, reason: "MISSING_TOKEN" };
  }

  let sessionTokenHash;
  try {
    sessionTokenHash = hashSessionToken(rawToken.trim());
  } catch (err) {
    return { ok: false, reason: "INVALID_TOKEN_FORMAT" };
  }

  const pipeline = [
    {
      $match: { sessionTokenHash },
    },
    {
      $project: {
        institutionId: 1,
        sessionTokenHash: 1,
        tokenVersionAtLogin: 1,
        expiresAt: 1,
        revokedAt: 1,
        lastActivityAt: 1,
        ipAddress: 1,
        userAgent: 1,
        createdAt: 1,
        updatedAt: 1,
        isExpired: { $lte: ["$expiresAt", "$$NOW"] },
      },
    },
  ];

  const aggregateQuery = InstitutionSession.aggregate(pipeline);
  if (options.session) aggregateQuery.session(options.session);

  const [sessionRecord] = await aggregateQuery;
  if (!sessionRecord) {
    return { ok: false, reason: "INVALID_SESSION" };
  }

  const sessionDoc = InstitutionSession.hydrate(sessionRecord);

  if (sessionRecord.revokedAt) {
    return { ok: false, reason: "SESSION_REVOKED", session: sessionDoc };
  }

  if (sessionRecord.isExpired) {
    return { ok: false, reason: "SESSION_EXPIRED", session: sessionDoc };
  }

  const institutionQuery = Institution.findById(sessionDoc.institutionId).populate("defaultTeamId", "name rank");
  if (options.session) institutionQuery.session(options.session);

  const institution = await institutionQuery;
  if (!institution) {
    return { ok: false, reason: "INSTITUTION_NOT_FOUND", session: sessionDoc };
  }

  if (!institution.isActive) {
    return { ok: false, reason: "INSTITUTION_INACTIVE", session: sessionDoc, institution };
  }

  const currentVersion =
    typeof institution.tokenVersion === "number" ? institution.tokenVersion : 1;

  if (currentVersion !== sessionDoc.tokenVersionAtLogin) {
    return {
      ok: false,
      reason: "TOKEN_VERSION_MISMATCH",
      session: sessionDoc,
      institution,
    };
  }

  return {
    ok: true,
    session: sessionDoc,
    institution,
  };
}

/**
 * Explicitly revoke a single session by ID.
 */
async function revokeInstitutionSession(sessionId, options = {}) {
  if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
    throw new Error("Invalid session ID");
  }

  const updateQuery = InstitutionSession.findByIdAndUpdate(
    sessionId,
    { $set: { revokedAt: new Date() } },
    { new: true, ...(options.session ? { session: options.session } : {}) }
  );

  return await updateQuery;
}

/**
 * Revoke all active sessions for a given institution (e.g. on manual security reset).
 */
async function revokeAllInstitutionSessions(institutionId, options = {}) {
  if (!institutionId || !mongoose.Types.ObjectId.isValid(institutionId)) {
    throw new Error("Invalid institution ID");
  }

  const updateQuery = InstitutionSession.updateMany(
    { institutionId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    options.session ? { session: options.session } : {}
  );

  return await updateQuery;
}

/**
 * Set the secure, HttpOnly instSessionToken cookie.
 */
function setInstitutionSessionCookie(res, rawToken) {
  const isProduction = process.env.NODE_ENV === "production";
  res.cookie(COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isProduction || process.env.COOKIE_SECURE === "true",
    sameSite: isProduction ? "none" : "lax",
    maxAge: SESSION_TTL_MS,
    path: "/",
  });
}

/**
 * Clear the instSessionToken cookie upon logout.
 */
function clearInstitutionSessionCookie(res) {
  const isProduction = process.env.NODE_ENV === "production";
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: isProduction || process.env.COOKIE_SECURE === "true",
    sameSite: isProduction ? "none" : "lax",
    path: "/",
  });
}

module.exports = {
  SESSION_TTL_MS,
  COOKIE_NAME,
  hashSessionToken,
  generateSessionToken,
  createInstitutionSession,
  verifyInstitutionSession,
  revokeInstitutionSession,
  revokeAllInstitutionSessions,
  setInstitutionSessionCookie,
  clearInstitutionSessionCookie,
};
