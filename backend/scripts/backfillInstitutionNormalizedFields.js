/**
 * Non-destructive preflight inspection and safe backfill utility for
 * Institution and InstitutionApplication normalized fields before unique index creation.
 *
 * Guarantees:
 * - Dry-run is the default (performs zero writes unless --apply is explicitly passed).
 * - Completes ALL duplicate and plaintext-token inspections before ANY write occurs.
 * - Refuses --apply and performs ZERO writes if any duplicate conflict exists (exits code 2).
 * - Handles missing, null, and empty-string normalized fields accurately.
 * - Increments backfilled counters strictly using MongoDB's actual `modifiedCount`.
 * - Explicitly reports and warns on legacy plaintext `registrationToken` fields (exits code 3).
 * - Never deletes, merges, or overwrites conflicting records.
 *
 * Usage (CLI):
 *   node backend/scripts/backfillInstitutionNormalizedFields.js           # Dry-run inspection only
 *   node backend/scripts/backfillInstitutionNormalizedFields.js --apply   # Safe backfill (refused if conflicts exist)
 */

const mongoose = require("mongoose");
const {
  normalizeInstitutionName,
  normalizeEmail,
  normalizePhone,
} = require("../utils/institutionTokenUtils");

function isMissingOrEmpty(value) {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

function buildMissingFieldFilter(fieldName) {
  return {
    $or: [
      { [fieldName]: { $exists: false } },
      { [fieldName]: null },
      { [fieldName]: "" },
      { [fieldName]: /^\s*$/ },
    ],
  };
}

/**
 * Inspect existing records in `institutions` and `institutionapplications`,
 * detect all duplicate conflicts and legacy plaintext tokens FIRST,
 * and only backfill missing/null/empty normalized fields when `apply === true`
 * and zero duplicate conflicts exist.
 *
 * @param {import("mongoose").Connection} dbConnection
 * @param {object} [options]
 * @param {boolean} [options.apply=false]
 * @returns {Promise<object>}
 */
async function inspectAndBackfillNormalizedFields(dbConnection, { apply = false } = {}) {
  const db = dbConnection.db;
  const instCollection = db.collection("institutions");
  const appCollection = db.collection("institutionapplications");

  const report = {
    mode: apply ? "apply" : "dry-run",
    aborted: false,
    abortReason: null,
    warnings: [],
    institutions: {
      total: 0,
      missingNameNormalized: 0,
      backfilled: 0,
      plaintextTokensDetected: 0,
      plaintextTokenRecords: [],
      duplicateNameConflicts: [],
      duplicateEmailConflicts: [],
    },
    applications: {
      total: 0,
      missingNormalizedFields: 0,
      backfilled: 0,
      pendingDuplicateNameConflicts: [],
      pendingDuplicateEmailConflicts: [],
      pendingDuplicatePhoneConflicts: [],
    },
    hasConflicts: false,
    hasPlaintextTokens: false,
  };

  // =========================================================================
  // PHASE 1: READ-ONLY INSPECTION & CONFLICT DETECTION (ZERO WRITES)
  // =========================================================================

  // 1A. Inspect Institutions
  const instDocs = await instCollection.find({}).toArray();
  report.institutions.total = instDocs.length;

  const instNameMap = new Map();
  const instEmailMap = new Map();
  const instBackfillPlan = [];

  for (const doc of instDocs) {
    const computedNameNorm = normalizeInstitutionName(doc.name || "");
    const computedEmail = normalizeEmail(doc.email || "");

    // Detect legacy plaintext registrationToken (never log or expose token value)
    if (!isMissingOrEmpty(doc.registrationToken)) {
      report.institutions.plaintextTokensDetected++;
      report.institutions.plaintextTokenRecords.push({
        _id: doc._id,
        name: doc.name,
        code: doc.code,
      });
    }

    if (isMissingOrEmpty(doc.nameNormalized) && computedNameNorm) {
      report.institutions.missingNameNormalized++;
      instBackfillPlan.push({
        _id: doc._id,
        nameNormalized: computedNameNorm,
      });
    }

    const effectiveNameNorm = isMissingOrEmpty(doc.nameNormalized)
      ? computedNameNorm
      : normalizeInstitutionName(doc.nameNormalized);

    if (effectiveNameNorm) {
      if (!instNameMap.has(effectiveNameNorm)) instNameMap.set(effectiveNameNorm, []);
      instNameMap.get(effectiveNameNorm).push({ _id: doc._id, name: doc.name, code: doc.code });
    }

    if (computedEmail) {
      if (!instEmailMap.has(computedEmail)) instEmailMap.set(computedEmail, []);
      instEmailMap.get(computedEmail).push({ _id: doc._id, name: doc.name, email: doc.email });
    }
  }

  for (const [key, docs] of instNameMap.entries()) {
    if (docs.length > 1) {
      report.institutions.duplicateNameConflicts.push({ nameNormalized: key, records: docs });
    }
  }

  for (const [key, docs] of instEmailMap.entries()) {
    if (docs.length > 1) {
      report.institutions.duplicateEmailConflicts.push({ email: key, records: docs });
    }
  }

  // 1B. Inspect InstitutionApplications
  const appDocs = await appCollection.find({}).toArray();
  report.applications.total = appDocs.length;

  const pendingNameMap = new Map();
  const pendingEmailMap = new Map();
  const pendingPhoneMap = new Map();
  const appBackfillPlan = [];

  for (const doc of appDocs) {
    const computedNameNorm = normalizeInstitutionName(doc.name || "");
    const computedEmailNorm = normalizeEmail(doc.email || "");
    const computedPhoneNorm = normalizePhone(doc.phone || "");

    const needsName = isMissingOrEmpty(doc.nameNormalized) && Boolean(computedNameNorm);
    const needsEmail = isMissingOrEmpty(doc.emailNormalized) && Boolean(computedEmailNorm);
    const needsPhone = isMissingOrEmpty(doc.phoneNormalized) && Boolean(computedPhoneNorm);

    if (needsName || needsEmail || needsPhone) {
      report.applications.missingNormalizedFields++;
      const updateSet = {};
      const missingFields = [];
      if (needsName) {
        updateSet.nameNormalized = computedNameNorm;
        missingFields.push("nameNormalized");
      }
      if (needsEmail) {
        updateSet.emailNormalized = computedEmailNorm;
        missingFields.push("emailNormalized");
      }
      if (needsPhone) {
        updateSet.phoneNormalized = computedPhoneNorm;
        missingFields.push("phoneNormalized");
      }
      appBackfillPlan.push({
        _id: doc._id,
        updateSet,
        missingFields,
      });
    }

    if (doc.status === "pending") {
      const effectiveName = isMissingOrEmpty(doc.nameNormalized)
        ? computedNameNorm
        : normalizeInstitutionName(doc.nameNormalized);
      const effectiveEmail = isMissingOrEmpty(doc.emailNormalized)
        ? computedEmailNorm
        : normalizeEmail(doc.emailNormalized);
      const effectivePhone = isMissingOrEmpty(doc.phoneNormalized)
        ? computedPhoneNorm
        : normalizePhone(doc.phoneNormalized);

      if (effectiveName) {
        if (!pendingNameMap.has(effectiveName)) pendingNameMap.set(effectiveName, []);
        pendingNameMap.get(effectiveName).push({ _id: doc._id, name: doc.name, email: doc.email });
      }
      if (effectiveEmail) {
        if (!pendingEmailMap.has(effectiveEmail)) pendingEmailMap.set(effectiveEmail, []);
        pendingEmailMap.get(effectiveEmail).push({ _id: doc._id, name: doc.name, email: doc.email });
      }
      if (effectivePhone) {
        if (!pendingPhoneMap.has(effectivePhone)) pendingPhoneMap.set(effectivePhone, []);
        pendingPhoneMap.get(effectivePhone).push({ _id: doc._id, name: doc.name, phone: doc.phone });
      }
    }
  }

  for (const [key, docs] of pendingNameMap.entries()) {
    if (docs.length > 1) {
      report.applications.pendingDuplicateNameConflicts.push({ nameNormalized: key, records: docs });
    }
  }

  for (const [key, docs] of pendingEmailMap.entries()) {
    if (docs.length > 1) {
      report.applications.pendingDuplicateEmailConflicts.push({ emailNormalized: key, records: docs });
    }
  }

  for (const [key, docs] of pendingPhoneMap.entries()) {
    if (docs.length > 1) {
      report.applications.pendingDuplicatePhoneConflicts.push({ phoneNormalized: key, records: docs });
    }
  }

  report.hasConflicts =
    report.institutions.duplicateNameConflicts.length > 0 ||
    report.institutions.duplicateEmailConflicts.length > 0 ||
    report.applications.pendingDuplicateNameConflicts.length > 0 ||
    report.applications.pendingDuplicateEmailConflicts.length > 0 ||
    report.applications.pendingDuplicatePhoneConflicts.length > 0;

  report.hasPlaintextTokens = report.institutions.plaintextTokensDetected > 0;

  if (report.hasPlaintextTokens) {
    report.warnings.push(
      `SECURITY WARNING: Detected ${report.institutions.plaintextTokensDetected} institution record(s) with legacy plaintext 'registrationToken' fields. Rotate/revoke these tokens and unset legacy 'registrationToken' before production rollout.`
    );
  }

  // =========================================================================
  // PHASE 2: SAFE BACKFILL (ONLY IF --apply AND ZERO DUPLICATE CONFLICTS)
  // =========================================================================

  if (!apply) {
    return report;
  }

  if (report.hasConflicts) {
    report.aborted = true;
    report.abortReason =
      "Duplicate conflicts detected during preflight inspection. Refused --apply and performed zero writes. Resolve duplicates manually before retrying.";
    return report;
  }

  // Apply safe backfill to Institutions (only missing, null, or empty string)
  for (const item of instBackfillPlan) {
    const updateRes = await instCollection.updateOne(
      {
        _id: item._id,
        ...buildMissingFieldFilter("nameNormalized"),
      },
      { $set: { nameNormalized: item.nameNormalized } }
    );
    report.institutions.backfilled += updateRes.modifiedCount || 0;
  }

  // Apply safe backfill to InstitutionApplications (only missing, null, or empty string)
  for (const item of appBackfillPlan) {
    const fieldConditions = item.missingFields.map((field) => buildMissingFieldFilter(field));
    const updateRes = await appCollection.updateOne(
      {
        _id: item._id,
        $or: fieldConditions,
      },
      { $set: item.updateSet }
    );
    report.applications.backfilled += updateRes.modifiedCount || 0;
  }

  return report;
}

// CLI entry point
if (require.main === module) {
  const dotenv = require("dotenv");
  const path = require("path");
  dotenv.config({ path: path.resolve(__dirname, "../.env") });

  const apply = process.argv.includes("--apply");
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;

  if (!mongoUri) {
    console.error("MONGO_URI is not set in environment.");
    process.exit(1);
  }

  mongoose
    .connect(mongoUri)
    .then(async () => {
      const report = await inspectAndBackfillNormalizedFields(mongoose.connection, { apply });
      console.log(JSON.stringify(report, null, 2));
      await mongoose.disconnect();

      if (report.hasConflicts) {
        console.error(
          "CONFLICTS DETECTED: Zero writes performed. Resolve duplicate records manually before creating unique indexes."
        );
        process.exit(2);
      }

      if (report.hasPlaintextTokens) {
        console.error(
          `SECURITY WARNING: ${report.institutions.plaintextTokensDetected} legacy plaintext registrationToken record(s) found. Manual token rotation/cleanup is required.`
        );
        process.exit(3);
      }

      process.exit(0);
    })
    .catch((err) => {
      console.error("Preflight check failed:", err.message);
      process.exit(1);
    });
}

module.exports = { inspectAndBackfillNormalizedFields };
