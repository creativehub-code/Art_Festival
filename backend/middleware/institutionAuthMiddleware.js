const { verifyInstitutionSession, COOKIE_NAME } = require("../utils/institutionSessionUtils");
const InstitutionSession = require("../models/InstitutionSession");

/**
 * Middleware to protect institution portal endpoints.
 * Validates the institution session EXCLUSIVELY from the dedicated 'instSessionToken' HttpOnly cookie.
 *
 * Header fallbacks ('Authorization: Bearer' and 'x-institution-session') are strictly removed to:
 *  1. Prevent confusion or crossover with Admin/Judge JWT bearer tokens.
 *  2. Prevent leakage or unauthorized persistence of session tokens in client-side localStorage/headers.
 *  3. Ensure that all state-changing requests originate from cookie-aware browser clients
 *     that are subject to strict anti-CSRF token verification (x-csrf-token matching csrfToken cookie).
 *
 * Attaches:
 *  - req.institution: active Institution mongoose doc
 *  - req.institutionSession: active InstitutionSession mongoose doc
 *
 * SECURITY INVARIANT:
 *  - NEVER sets req.user (which is reserved strictly for Admin/Judge auth).
 *  - An institution session token CANNOT grant Admin or Judge permissions.
 */
const protectInstitution = async (req, res, next) => {
  try {
    let rawToken;

    // Dedicated HttpOnly instSessionToken cookie ONLY
    if (req.cookies && req.cookies[COOKIE_NAME]) {
      rawToken = req.cookies[COOKIE_NAME];
    }

    if (!rawToken || typeof rawToken !== "string" || !rawToken.trim()) {
      return res.status(401).json({
        message: "Institution session missing or not provided. Please authenticate with OTP.",
      });
    }

    // 2. Validate session and all security invariants
    const result = await verifyInstitutionSession(rawToken.trim());
    if (!result.ok) {
      switch (result.reason) {
        case "SESSION_EXPIRED":
          return res.status(401).json({
            message: "Institution session has expired. Please log in again.",
          });
        case "SESSION_REVOKED":
          return res.status(401).json({
            message: "Institution session has been revoked. Please log in again.",
          });
        case "INSTITUTION_INACTIVE":
          return res.status(401).json({
            message: "Institution is inactive. Please contact the administrator.",
          });
        case "TOKEN_VERSION_MISMATCH":
          return res.status(401).json({
            message: "Institution registration credentials have changed. Active sessions have been invalidated. Please log in again.",
          });
        default:
          return res.status(401).json({
            message: "Invalid or expired institution session. Please log in again.",
          });
      }
    }

    // 3. Attach institution & session to req
    req.institution = result.institution;
    req.institutionSession = result.session;

    // 4. Update lastActivityAt throttled to at most once per 60 seconds
    const now = Date.now();
    const lastActivityTime = result.session.lastActivityAt
      ? new Date(result.session.lastActivityAt).getTime()
      : 0;

    if (now - lastActivityTime > 60000) {
      InstitutionSession.updateOne(
        { _id: result.session._id },
        { $set: { lastActivityAt: new Date(now) } }
      ).catch(() => {});
    }

    next();
  } catch (error) {
    console.error("Institution auth middleware error:", error);
    return res.status(401).json({
      message: "Authentication failed. Please log in again.",
    });
  }
};

module.exports = {
  protectInstitution,
};
