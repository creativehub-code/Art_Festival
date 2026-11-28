const { isValidStrictEmail, normalizeEmail } = require("./institutionTokenUtils");

const RESEND_API_ENDPOINT = "https://api.resend.com/emails";
const DEFAULT_EMAIL_TIMEOUT_MS = 10000;
const SAFE_ERROR_CODE_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const HEADER_INJECTION_REGEX = /[\r\n\x00-\x1F\x7F]/;

const DISALLOWED_PRODUCTION_FROM_DOMAINS = new Set([
  "resend.dev",
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "protonmail.com",
  "proton.me",
]);

const SAFE_CLIENT_EMAIL_ERROR_MESSAGE =
  "Verification email could not be sent right now. Please try again shortly or contact the festival administrator.";

class EmailDeliveryError extends Error {
  constructor(
    message = SAFE_CLIENT_EMAIL_ERROR_MESSAGE,
    { statusCode = 503, code = "EMAIL_DELIVERY_FAILED", httpStatus = null } = {}
  ) {
    super(message);
    this.name = "EmailDeliveryError";
    this.statusCode = statusCode;
    this.code = code;
    this.httpStatus = httpStatus;
    this.isRetryable = false;
  }
}

// In-memory mock transport state (strictly forbidden in production)
let customMockHandler = null;
const mockOutbox = [];

function enableMockTransport(handler = null) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Mock email transport cannot be enabled in production");
  }
  customMockHandler = typeof handler === "function" ? handler : null;
  process.env.EMAIL_TRANSPORT = "mock";
}

function setMockEmailHandler(handler) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Mock email transport cannot be configured in production");
  }
  customMockHandler = typeof handler === "function" ? handler : null;
}

function getMockOutbox() {
  return [...mockOutbox];
}

function clearMockOutbox() {
  mockOutbox.length = 0;
}

function resetEmailTransport() {
  customMockHandler = null;
  mockOutbox.length = 0;
}

/**
 * Parse and validate an EMAIL_FROM header value.
 * Supports either bare "noreply@domain.com" or "Display Name <noreply@domain.com>".
 * @param {string} rawFrom
 * @returns {{ raw: string, address: string, domain: string }}
 */
function parseAndValidateFromAddress(rawFrom) {
  if (typeof rawFrom !== "string" || !rawFrom.trim()) {
    throw new Error("EMAIL_FROM is required");
  }
  const trimmed = rawFrom.trim();
  if (HEADER_INJECTION_REGEX.test(trimmed) || trimmed.length > 320) {
    throw new Error("EMAIL_FROM contains invalid characters or exceeds maximum length");
  }

  let address = trimmed;
  const angleMatch = /^([^<>]{1,120})<([^<>]+)>$/.exec(trimmed);
  if (angleMatch) {
    address = angleMatch[2].trim();
  } else if (trimmed.includes("<") || trimmed.includes(">")) {
    throw new Error("EMAIL_FROM has malformed display-name format");
  }

  const normalizedAddress = normalizeEmail(address);
  if (!isValidStrictEmail(normalizedAddress)) {
    throw new Error("EMAIL_FROM must contain a valid email address");
  }

  const domain = normalizedAddress.split("@")[1];
  return {
    raw: trimmed,
    address: normalizedAddress,
    domain,
  };
}

function isDisallowedProductionDomain(domain) {
  if (!domain) return true;
  const lower = domain.toLowerCase();
  if (DISALLOWED_PRODUCTION_FROM_DOMAINS.has(lower)) return true;
  if (lower.endsWith(".resend.dev")) return true;
  return false;
}

/**
 * Validate email provider environment configuration.
 *
 * NOTE: Validating EMAIL_FROM syntax and blocking sandbox/webmail domains is a
 * startup/send configuration guardrail only. Actual domain authorization requires
 * completing DKIM, SPF, and DMARC DNS verification in the Resend Dashboard.
 *
 * @param {{ isProduction?: boolean }} [options]
 * @returns {{ transport: "resend"|"mock", from: string, fromAddress: string, fromDomain: string, apiKey: string|null }}
 */
function validateEmailConfig(options = {}) {
  const isProduction =
    typeof options.isProduction === "boolean"
      ? options.isProduction
      : process.env.NODE_ENV === "production";

  const transportEnv = (process.env.EMAIL_TRANSPORT || "").trim().toLowerCase();
  const isMock = transportEnv === "mock";

  if (isProduction && isMock) {
    throw new Error("EMAIL_TRANSPORT=mock is forbidden in production");
  }

  if (isMock) {
    const rawFrom =
      (process.env.EMAIL_FROM || "").trim() || "AL MAVAHIB 2K26 <noreply@festival.test>";
    const parsedFrom = parseAndValidateFromAddress(rawFrom);
    return {
      transport: "mock",
      from: parsedFrom.raw,
      fromAddress: parsedFrom.address,
      fromDomain: parsedFrom.domain,
      apiKey: null,
    };
  }

  const apiKey = typeof process.env.RESEND_API_KEY === "string" ? process.env.RESEND_API_KEY.trim() : "";
  const rawFrom = typeof process.env.EMAIL_FROM === "string" ? process.env.EMAIL_FROM.trim() : "";

  if (!apiKey) {
    throw new Error("RESEND_API_KEY is required when using Resend email transport");
  }
  if (HEADER_INJECTION_REGEX.test(apiKey) || /\s/.test(apiKey)) {
    throw new Error("RESEND_API_KEY contains invalid whitespace or control characters");
  }

  const parsedFrom = parseAndValidateFromAddress(rawFrom);

  if (isProduction && isDisallowedProductionDomain(parsedFrom.domain)) {
    throw new Error(
      "EMAIL_FROM must use a custom sending domain verified in Resend (resend.dev and consumer webmail domains are disallowed in production)"
    );
  }

  return {
    transport: "resend",
    from: parsedFrom.raw,
    fromAddress: parsedFrom.address,
    fromDomain: parsedFrom.domain,
    apiKey,
  };
}

function extractRecipientDomain(email) {
  if (typeof email !== "string") return "unknown";
  const parts = email.split("@");
  return parts.length === 2 && parts[1] ? parts[1].toLowerCase() : "unknown";
}

function sanitizeErrorCode(rawName) {
  if (typeof rawName !== "string") return "unknown";
  const trimmed = rawName.trim();
  return SAFE_ERROR_CODE_REGEX.test(trimmed) ? trimmed : "unknown";
}

function sanitizePurpose(purpose) {
  if (typeof purpose !== "string") return "unknown";
  return SAFE_ERROR_CODE_REGEX.test(purpose) ? purpose : "unknown";
}

function logRedactedDeliveryFailure({ purpose, httpStatus, errorCode, recipientDomain }) {
  // STRICT REDACTION POLICY:
  // Never log raw provider response bodies, parsed error messages, OTP codes,
  // API keys, Authorization headers, HTML bodies, or full recipient emails.
  console.error("[EmailService] Provider delivery failed", {
    provider: "resend",
    purpose: sanitizePurpose(purpose),
    httpStatus,
    errorCode: sanitizeErrorCode(errorCode),
    recipientDomain,
  });
}

function createTimeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return { signal: AbortSignal.timeout(timeoutMs), cleanup: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const timeoutErr = new Error("Email request timed out");
    timeoutErr.name = "TimeoutError";
    controller.abort(timeoutErr);
  }, timeoutMs);
  if (typeof timer.unref === "function") timer.unref();
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Send a transactional email via Resend (native Node fetch + AbortSignal timeout)
 * or via the in-memory mock transport during automated tests.
 *
 * @param {object} params
 * @param {string} params.to - Recipient email address
 * @param {string} params.subject - Email subject
 * @param {string} params.html - HTML email content
 * @param {string} params.text - Plain-text fallback
 * @param {string} [params.purpose="transactional"] - Non-sensitive label for redacted logs
 * @param {number} [params.timeoutMs=10000]
 * @param {Function} [params.fetchImpl] - Optional fetch override for tests
 * @returns {Promise<{ delivered: true, provider: "resend"|"mock", messageId: string|null }>}
 */
async function sendEmail({
  to,
  subject,
  html,
  text,
  purpose = "transactional",
  timeoutMs = DEFAULT_EMAIL_TIMEOUT_MS,
  fetchImpl = global.fetch,
}) {
  const normalizedTo = normalizeEmail(to);
  if (!isValidStrictEmail(normalizedTo)) {
    throw new EmailDeliveryError("Invalid recipient email address", {
      statusCode: 400,
      code: "INVALID_RECIPIENT",
    });
  }
  if (typeof subject !== "string" || !subject.trim() || HEADER_INJECTION_REGEX.test(subject)) {
    throw new EmailDeliveryError("Invalid email subject", {
      statusCode: 400,
      code: "INVALID_SUBJECT",
    });
  }

  let config;
  try {
    config = validateEmailConfig();
  } catch (cfgErr) {
    logRedactedDeliveryFailure({
      purpose,
      httpStatus: "config_error",
      errorCode: "invalid_config",
      recipientDomain: extractRecipientDomain(normalizedTo),
    });
    throw new EmailDeliveryError(SAFE_CLIENT_EMAIL_ERROR_MESSAGE, {
      statusCode: 503,
      code: "EMAIL_CONFIG_ERROR",
    });
  }

  if (config.transport === "mock") {
    const messageRecord = {
      from: config.from,
      to: normalizedTo,
      subject: subject.trim(),
      html,
      text,
      purpose,
      sentAt: new Date(),
    };
    if (customMockHandler) {
      await customMockHandler(messageRecord);
    }
    mockOutbox.push(messageRecord);
    return {
      delivered: true,
      provider: "mock",
      messageId: `mock-${mockOutbox.length}`,
    };
  }

  if (typeof fetchImpl !== "function") {
    logRedactedDeliveryFailure({
      purpose,
      httpStatus: "runtime_error",
      errorCode: "fetch_unavailable",
      recipientDomain: extractRecipientDomain(normalizedTo),
    });
    throw new EmailDeliveryError(SAFE_CLIENT_EMAIL_ERROR_MESSAGE, {
      statusCode: 503,
      code: "EMAIL_RUNTIME_ERROR",
    });
  }

  const recipientDomain = extractRecipientDomain(normalizedTo);
  const { signal, cleanup } = createTimeoutSignal(timeoutMs);

  try {
    const response = await fetchImpl(RESEND_API_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: [normalizedTo],
        subject: subject.trim(),
        html,
        text,
      }),
      signal,
    });

    if (!response.ok) {
      let errorCode = "unknown";
      try {
        const rawText = await response.text();
        if (rawText) {
          const parsed = JSON.parse(rawText);
          errorCode = sanitizeErrorCode(parsed?.name);
        }
      } catch {
        errorCode = "unknown";
      }

      logRedactedDeliveryFailure({
        purpose,
        httpStatus: response.status,
        errorCode,
        recipientDomain,
      });

      throw new EmailDeliveryError(SAFE_CLIENT_EMAIL_ERROR_MESSAGE, {
        statusCode: 503,
        code: "EMAIL_PROVIDER_REJECTED",
        httpStatus: response.status,
      });
    }

    let messageId = null;
    try {
      const data = await response.json();
      if (typeof data?.id === "string") {
        messageId = data.id;
      }
    } catch {
      messageId = null;
    }

    return {
      delivered: true,
      provider: "resend",
      messageId,
    };
  } catch (err) {
    if (err instanceof EmailDeliveryError) {
      throw err;
    }

    const isTimeout =
      err?.name === "TimeoutError" ||
      err?.name === "AbortError" ||
      err?.cause?.name === "TimeoutError";

    logRedactedDeliveryFailure({
      purpose,
      httpStatus: isTimeout ? "timeout" : "network_error",
      errorCode: isTimeout ? "request_timeout" : "network_failure",
      recipientDomain,
    });

    throw new EmailDeliveryError(SAFE_CLIENT_EMAIL_ERROR_MESSAGE, {
      statusCode: 503,
      code: isTimeout ? "EMAIL_TIMEOUT" : "EMAIL_NETWORK_ERROR",
    });
  } finally {
    cleanup();
  }
}

/**
 * Send a 6-digit OTP verification email for Institution Application or Portal Login.
 */
async function sendOtpEmail({
  to,
  otp,
  purpose,
  institutionName = "",
  expiresInMinutes = 5,
  timeoutMs = DEFAULT_EMAIL_TIMEOUT_MS,
  fetchImpl,
}) {
  const safeInstName = escapeHtml(institutionName.trim());
  const isPortal = purpose === "portal_login";
  const subject = isPortal
    ? "AL MAVAHIB 2K26 — Institution Portal Verification Code"
    : "AL MAVAHIB 2K26 — Verify Your Institution Application Email";

  const introText = isPortal
    ? `Use the verification code below to sign in to the AL MAVAHIB 2K26 Institution Registration Portal${institutionName.trim() ? ` for ${institutionName.trim()}` : ""}.`
    : `Use the verification code below to verify your email address and submit your institution application${institutionName.trim() ? ` for ${institutionName.trim()}` : ""}.`;

  const introHtml = isPortal
    ? `Use the verification code below to sign in to the <strong>AL MAVAHIB 2K26 Institution Registration Portal</strong>${safeInstName ? ` for <strong>${safeInstName}</strong>` : ""}.`
    : `Use the verification code below to verify your email address and submit your institution application${safeInstName ? ` for <strong>${safeInstName}</strong>` : ""}.`;

  const text = [
    "AL MAVAHIB 2K26 Art Festival",
    "",
    introText,
    "",
    `Your verification code: ${otp}`,
    `This code expires in ${expiresInMinutes} minutes and can only be used once.`,
    "",
    "If you did not request this code, please ignore this email.",
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="font-family: Arial, sans-serif; color: #111827; line-height: 1.5; padding: 16px;">
  <div style="max-width: 520px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; padding: 24px;">
    <h2 style="margin: 0 0 12px; font-size: 18px; color: #111827;">AL MAVAHIB 2K26 Art Festival</h2>
    <p style="margin: 0 0 16px; font-size: 14px; color: #374151;">${introHtml}</p>
    <div style="background: #f3f4f6; border-radius: 8px; padding: 16px; text-align: center; margin: 16px 0;">
      <span style="font-size: 28px; font-weight: 700; letter-spacing: 6px; font-family: monospace; color: #111827;">${escapeHtml(otp)}</span>
    </div>
    <p style="margin: 0 0 8px; font-size: 13px; color: #4b5563;">This code expires in <strong>${Number(expiresInMinutes)} minutes</strong> and can only be used once.</p>
    <p style="margin: 0; font-size: 12px; color: #6b7280;">If you did not request this code, you may safely ignore this email.</p>
  </div>
</body>
</html>`;

  return sendEmail({
    to,
    subject,
    html,
    text,
    purpose,
    timeoutMs,
    fetchImpl,
  });
}

/**
 * Send an Institution Registration Link email with fragment-based URL (/institution/register#token=...).
 * Never logs the registration URL or raw token.
 */
async function sendRegistrationLinkEmail({
  to,
  institutionName,
  institutionCode,
  registrationLink,
  expiresAt = null,
  timeoutMs = DEFAULT_EMAIL_TIMEOUT_MS,
  fetchImpl,
}) {
  if (typeof registrationLink !== "string" || !registrationLink.includes("/institution/register#token=")) {
    throw new EmailDeliveryError("Invalid registration link format", {
      statusCode: 400,
      code: "INVALID_REGISTRATION_LINK",
    });
  }

  const safeName = escapeHtml(String(institutionName || "").trim());
  const safeCode = escapeHtml(String(institutionCode || "").trim());
  const safeLink = escapeHtml(registrationLink);
  const expiryText = expiresAt
    ? new Date(expiresAt).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "30 days from issuance";

  const subject = "AL MAVAHIB 2K26 – Institution Registration Access";

  const text = [
    "AL MAVAHIB 2K26 Art Festival",
    "",
    `Congratulations! Your institution "${String(institutionName || "").trim()}" (${String(institutionCode || "").trim()}) has been approved for AL MAVAHIB 2K26.`,
    "",
    "Open Registration Portal:",
    registrationLink,
    "",
    "How to sign in:",
    "1. Open the registration portal link above.",
    "2. Verify your institution details and click 'Send Login Code (OTP)'.",
    "3. Enter the 6-digit verification code sent to this email address.",
    "",
    `Link Expiration: Valid until ${expiryText}`,
    "",
    "Security Notice: This link is unique to your institution and must not be shared with unauthorized persons.",
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="font-family: Arial, sans-serif; background-color: #0b0716; color: #f3f4f6; line-height: 1.6; padding: 24px;">
  <div style="max-width: 560px; margin: 0 auto; background-color: #131024; border: 1px solid #2e2454; border-radius: 16px; padding: 28px;">
    <div style="margin-bottom: 18px;">
      <span style="font-size: 12px; font-weight: 700; letter-spacing: 1.5px; color: #c084fc; text-transform: uppercase;">AL MAVAHIB 2K26 · Art Festival</span>
      <h2 style="margin: 6px 0 0; font-size: 20px; color: #ffffff;">Institution Registration Access</h2>
    </div>

    <p style="margin: 0 0 14px; font-size: 14px; color: #d1d5db;">
      Your institution <strong style="color: #ffffff;">${safeName}</strong> (<code style="background: #1f193d; color: #d8b4fe; padding: 2px 6px; border-radius: 4px;">${safeCode}</code>) has been approved for participation in AL MAVAHIB 2K26.
    </p>

    <div style="margin: 22px 0; text-align: center;">
      <a href="${safeLink}" style="display: inline-block; background: linear-gradient(90deg, #6d28d9, #9333ea); color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 24px; border-radius: 10px;">
        Open Registration Portal
      </a>
    </div>

    <div style="background-color: #0d0a1a; border: 1px solid #261e45; border-radius: 10px; padding: 14px; margin-bottom: 16px;">
      <p style="margin: 0 0 6px; font-size: 12px; font-weight: 700; color: #c4b5fd;">How to access your portal:</p>
      <ol style="margin: 0; padding-left: 18px; font-size: 12px; color: #d1d5db;">
        <li>Click <strong>Open Registration Portal</strong> above (or copy the link below into your browser).</li>
        <li>Click <strong>Send Login Code (OTP)</strong> to receive a one-time 6-digit login code at this email.</li>
        <li>Enter the OTP to manage your institution's student registrations.</li>
      </ol>
    </div>

    <p style="margin: 0 0 8px; font-size: 11px; color: #9ca3af; word-break: break-all;">
      Direct Link: <span style="color: #c4b5fd;">${safeLink}</span>
    </p>
    <p style="margin: 0 0 12px; font-size: 12px; color: #9ca3af;">
      <strong>Link Validity:</strong> Valid until ${escapeHtml(expiryText)}
    </p>
    <p style="margin: 0; font-size: 11px; color: #fca5a5; border-top: 1px solid #261e45; padding-top: 12px;">
      <strong>Security Notice:</strong> This registration link is unique to your institution. Do not share it with unauthorized persons.
    </p>
  </div>
</body>
</html>`;

  return sendEmail({
    to,
    subject,
    html,
    text,
    purpose: "institution_registration_link",
    timeoutMs,
    fetchImpl,
  });
}

module.exports = {
  RESEND_API_ENDPOINT,
  DEFAULT_EMAIL_TIMEOUT_MS,
  SAFE_CLIENT_EMAIL_ERROR_MESSAGE,
  EmailDeliveryError,
  parseAndValidateFromAddress,
  validateEmailConfig,
  sendEmail,
  sendOtpEmail,
  sendRegistrationLinkEmail,
  enableMockTransport,
  setMockEmailHandler,
  getMockOutbox,
  clearMockOutbox,
  resetEmailTransport,
};
