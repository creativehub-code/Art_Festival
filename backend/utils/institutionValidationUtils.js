/**
 * Pure validation, normalization, and escaping utilities for institutions and applications.
 *
 * This module has ZERO dependencies on Mongoose models or token utilities,
 * completely preventing circular dependency cycles.
 */
"use strict";

const CONTROL_OR_FORBIDDEN_EMAIL_CHARS = /[\x00-\x1F\x7F\s<>'"\\;,()[\]:]/;
const EMAIL_LOCAL_PART_REGEX = /^[a-zA-Z0-9._%+-]+$/;
const EMAIL_DOMAIN_LABEL_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const EMAIL_TLD_REGEX = /^[a-zA-Z]{2,63}$/;

/**
 * Normalize an institution name for reliable case-insensitive and whitespace-insensitive matching.
 * @param {string} name
 * @returns {string}
 */
function normalizeInstitutionName(name) {
  if (typeof name !== "string") return "";
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Normalize an email address.
 * @param {string} email
 * @returns {string}
 */
function normalizeEmail(email) {
  if (typeof email !== "string") return "";
  return email.trim().toLowerCase();
}

/**
 * Strictly validate an email address, rejecting HTML/script tags, quotes,
 * control characters, consecutive dots, invalid domain labels, and invalid TLDs.
 * Linear-time and ReDoS-safe.
 * @param {string} email
 * @returns {boolean}
 */
function isValidStrictEmail(email) {
  if (typeof email !== "string") return false;
  const normalized = email.trim();
  if (!normalized || normalized.length > 254) return false;
  if (CONTROL_OR_FORBIDDEN_EMAIL_CHARS.test(normalized)) return false;

  const parts = normalized.split("@");
  if (parts.length !== 2) return false;

  const [local, domain] = parts;
  if (!local || local.length > 64) return false;
  if (!domain || domain.length < 3 || domain.length > 253) return false;

  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (!EMAIL_LOCAL_PART_REGEX.test(local)) return false;

  if (domain.startsWith(".") || domain.endsWith(".") || domain.includes("..")) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;

  for (const label of labels) {
    if (!EMAIL_DOMAIN_LABEL_REGEX.test(label)) return false;
  }

  const tld = labels[labels.length - 1];
  if (!EMAIL_TLD_REGEX.test(tld)) return false;

  return true;
}

/**
 * Normalize a phone number to digits only for reliable duplicate comparison.
 * @param {string} phone
 * @returns {string}
 */
function normalizePhone(phone) {
  if (typeof phone !== "string") return "";
  return phone.replace(/\D/g, "");
}

/**
 * Escape special regular expression characters in user-controlled strings.
 * @param {string} str
 * @returns {string}
 */
function escapeRegex(str) {
  if (typeof str !== "string") return "";
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  normalizeInstitutionName,
  normalizeEmail,
  isValidStrictEmail,
  normalizePhone,
  escapeRegex,
};
