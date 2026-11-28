const crypto = require("crypto");
const {
  normalizeInstitutionName,
  normalizeEmail,
  isValidStrictEmail,
  normalizePhone,
  escapeRegex,
} = require("./institutionValidationUtils");

const TOKEN_TTL_DAYS = 30;
const TOKEN_TTL_MS = TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
const TOKEN_HEX_REGEX = /^[a-f0-9]{64}$/;

/**
 * Validate and return the normalized FRONTEND_URL origin/base path.
 * - In production (NODE_ENV === "production"): requires an explicit, valid HTTPS non-localhost URL.
 * - In development/test: preserves fallback to http://localhost:3000 when unset.
 * @returns {string}
 */
function getValidatedFrontendUrl() {
  const isProduction = process.env.NODE_ENV === "production";
  const rawUrl = typeof process.env.FRONTEND_URL === "string" ? process.env.FRONTEND_URL.trim() : "";

  if (!rawUrl) {
    if (isProduction) {
      throw new Error("FRONTEND_URL must be configured with a valid HTTPS URL in production");
    }
    return "http://localhost:3000";
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("FRONTEND_URL must be a valid URL");
  }

  if (isProduction) {
    if (parsed.protocol !== "https:") {
      throw new Error("FRONTEND_URL must use HTTPS in production");
    }
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
      throw new Error("FRONTEND_URL cannot use localhost in production");
    }
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("FRONTEND_URL must use HTTP or HTTPS");
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Compute SHA-256 hex digest for a raw registration token.
 * Never logs or persists the raw token.
 * @param {string} rawToken
 * @returns {string}
 */
function hashRegistrationToken(rawToken) {
  if (typeof rawToken !== "string" || !rawToken) {
    throw new Error("Token must be a non-empty string");
  }
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/**
 * Generate a cryptographically secure 32-byte registration token and its SHA-256 hash.
 * @param {number} [ttlMs=TOKEN_TTL_MS]
 * @returns {{ rawToken: string, tokenHash: string, issuedAt: Date, expiresAt: Date }}
 */
function generateRegistrationToken(ttlMs = TOKEN_TTL_MS) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashRegistrationToken(rawToken);
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + ttlMs);
  return { rawToken, tokenHash, issuedAt, expiresAt };
}

/**
 * Compute the effective runtime status of an institution's registration token.
 * Distinguishes expired tokens even when stored tokenStatus is still 'active'.
 * @param {object|null|undefined} institution
 * @param {Date} [now=new Date()]
 * @returns {"active"|"expired"|"revoked"|"used"}
 */
function getEffectiveTokenStatus(institution, now = new Date()) {
  if (!institution) return "revoked";
  if (institution.tokenStatus === "revoked") return "revoked";
  if (institution.tokenStatus === "used") return "used";
  if (institution.tokenStatus === "active") {
    if (!institution.tokenExpiresAt) return "expired";
    const expiresAt = new Date(institution.tokenExpiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) {
      return "expired";
    }
    return "active";
  }
  return "revoked";
}

/**
 * Verify a raw registration token against the hashed token stored in MongoDB.
 * Checks format, SHA-256 hash match, active institution flag, token status, and expiry.
 *
 * @param {string} rawToken
 * @param {object} [options]
 * @param {import("mongoose").Model} [options.InstitutionModel]
 * @param {Date} [options.now]
 * @returns {Promise<{ valid: boolean, reason: string, institution: object|null }>}
 */
async function verifyRegistrationToken(rawToken, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();

  if (typeof rawToken !== "string") {
    return { valid: false, reason: "MISSING_OR_MALFORMED_TOKEN", institution: null };
  }

  const trimmed = rawToken.trim();
  if (!TOKEN_HEX_REGEX.test(trimmed)) {
    return { valid: false, reason: "INVALID_TOKEN_FORMAT", institution: null };
  }

  const InstitutionModel = options.InstitutionModel || require("../models/Institution");
  const expectedHash = hashRegistrationToken(trimmed);

  const institution = await InstitutionModel.findOne({
    registrationTokenHash: expectedHash,
  }).select("+registrationTokenHash");

  if (!institution || typeof institution.registrationTokenHash !== "string") {
    return { valid: false, reason: "TOKEN_NOT_FOUND", institution: null };
  }

  // Constant-time comparison of the 64-char hex hashes as defense in depth
  const storedBuf = Buffer.from(institution.registrationTokenHash, "utf8");
  const expectedBuf = Buffer.from(expectedHash, "utf8");
  if (storedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(storedBuf, expectedBuf)) {
    return { valid: false, reason: "TOKEN_NOT_FOUND", institution: null };
  }

  if (!institution.isActive) {
    return { valid: false, reason: "INSTITUTION_INACTIVE", institution: null };
  }

  if (institution.tokenStatus === "revoked") {
    return { valid: false, reason: "TOKEN_REVOKED", institution: null };
  }

  if (institution.tokenStatus === "used") {
    return { valid: false, reason: "TOKEN_USED", institution: null };
  }

  if (institution.tokenStatus !== "active") {
    return { valid: false, reason: "TOKEN_INVALID_STATUS", institution: null };
  }

  if (!institution.tokenExpiresAt) {
    return { valid: false, reason: "TOKEN_EXPIRED", institution: null };
  }

  const expiresAt = new Date(institution.tokenExpiresAt);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) {
    return { valid: false, reason: "TOKEN_EXPIRED", institution: null };
  }

  const safeInstitution = institution.toObject ? institution.toObject() : { ...institution };
  delete safeInstitution.registrationTokenHash;
  delete safeInstitution.registrationToken;

  return { valid: true, reason: "VALID", institution: safeInstitution };
}

module.exports = {
  TOKEN_TTL_DAYS,
  TOKEN_TTL_MS,
  TOKEN_HEX_REGEX,
  normalizeInstitutionName,
  normalizeEmail,
  isValidStrictEmail,
  getValidatedFrontendUrl,
  normalizePhone,
  escapeRegex,
  hashRegistrationToken,
  generateRegistrationToken,
  getEffectiveTokenStatus,
  verifyRegistrationToken,
};
