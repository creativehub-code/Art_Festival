const ExcelJS = require("exceljs");
const mongoose = require("mongoose");
const crypto = require("crypto");
const Group = require("../models/Group");
const Program = require("../models/Program");
const Participant = require("../models/Participant");
const BulkImportBatch = require("../models/BulkImportBatch");

/**
 * Validates whether the buffer begins with ZIP/XLSX magic bytes (0x50, 0x4B, 0x03, 0x04).
 */
function isValidXlsxMagicBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  return (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  );
}

/**
 * Checks if the buffer contains macro-enabled signatures (vbaProject.bin).
 */
function containsMacroSignatures(buffer) {
  if (!Buffer.isBuffer(buffer)) return false;
  return buffer.includes(Buffer.from("vbaProject.bin")) || buffer.includes(Buffer.from("vbaData.xml"));
}

/**
 * Safely extracts cell text while strictly rejecting formulas and formula injection attempts.
 *
 * Enforces defense against CSV/Excel Formula Injection (CWE-1236):
 * - Rejects cell formulas (cell.type === Formula, cell.formula, cell.value.formula)
 * - Rejects strings beginning with dangerous formula triggers (=, +, -, @)
 * - Rejects strings with leading tab (\t) or carriage-return (\r) characters
 * - Preserves legitimate numeric values (both positive and negative finite numbers)
 * - Preserves valid ordinary participant names, groups, topics, and partner data
 */
function getCellValue(cell, rowNumber, colHeader) {
  if (!cell) return "";

  // 1. Check cell formula property (before checking cell.value to catch unevaluated formula cells)
  if (cell.type === ExcelJS.ValueType.Formula || cell.formula) {
    const err = new Error(
      `Formula cells are not allowed for security reasons (Row ${rowNumber}, Column '${colHeader}').`
    );
    err.status = 400;
    err.isFormula = true;
    throw err;
  }

  if (cell.value === null || cell.value === undefined) return "";

  // 2. Preserve legitimate numeric values (both positive and negative numbers)
  if (cell.type === ExcelJS.ValueType.Number || typeof cell.value === "number") {
    if (typeof cell.value === "number" && Number.isFinite(cell.value)) {
      return String(cell.value);
    }
  }

  // 3. Check object cell values
  if (typeof cell.value === "object" && cell.value !== null) {
    if (cell.value.formula) {
      const err = new Error(
        `Formula cells are not allowed for security reasons (Row ${rowNumber}, Column '${colHeader}').`
      );
      err.status = 400;
      err.isFormula = true;
      throw err;
    }
    if (Array.isArray(cell.value.richText)) {
      const richStr = cell.value.richText.map((r) => r.text || "").join("");
      return sanitizeCellString(richStr, rowNumber, colHeader);
    }
    if (cell.value.text !== undefined) {
      return sanitizeCellString(String(cell.value.text), rowNumber, colHeader);
    }
    if (cell.value.result !== undefined) {
      return sanitizeCellString(String(cell.value.result), rowNumber, colHeader);
    }
    return sanitizeCellString(String(cell.value), rowNumber, colHeader);
  }

  // 4. String or other primitive values
  return sanitizeCellString(String(cell.value), rowNumber, colHeader);
}

/**
 * Validates string content against formula injection patterns.
 */
function sanitizeCellString(rawStr, rowNumber, colHeader) {
  if (typeof rawStr !== "string") return "";

  // Reject leading tab (\t) or carriage return (\r) characters (with or without preceding whitespace)
  if (/^[\s]*[\t\r]/.test(rawStr)) {
    const err = new Error(
      `Formula cells are not allowed for security reasons (Row ${rowNumber}, Column '${colHeader}').`
    );
    err.status = 400;
    err.isFormula = true;
    throw err;
  }

  const trimmed = rawStr.trim();
  if (!trimmed) return "";

  // Reject leading formula symbols (=, +, @, -)
  if (/^[=+@]/.test(trimmed) || trimmed.startsWith("-")) {
    const err = new Error(
      `Formula cells are not allowed for security reasons (Row ${rowNumber}, Column '${colHeader}').`
    );
    err.status = 400;
    err.isFormula = true;
    throw err;
  }

  return trimmed;
}

/**
 * Generates an official Excel participant registration template.
 */
async function generateParticipantTemplate() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "AL MAVAHIB 2K26 Art Festival Management Platform";
  workbook.created = new Date();

  // 1. Participants Sheet
  const sheet = workbook.addWorksheet("Participants", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = [
    { header: "Participant Name *", key: "name", width: 28 },
    { header: "Category Group *", key: "group", width: 22 },
    { header: "Program Name", key: "program", width: 32 },
    { header: "Topic Name", key: "topic", width: 32 },
    { header: "Conversation Partner", key: "partner", width: 28 },
  ];

  // Header style: dark indigo background, bold white text
  const headerRow = sheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF312E81" },
    };
    cell.font = {
      bold: true,
      color: { argb: "FFFFFFFF" },
      size: 11,
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });

  // Sample data rows for guidance
  sheet.addRow({
    name: "Ahmad Rayan",
    group: "Sub-Junior",
    program: "Elocution English",
    topic: "Topic A - Unity in Diversity",
    partner: "",
  });

  sheet.addRow({
    name: "Bilal Omar",
    group: "Sub-Junior",
    program: "English Debate",
    topic: "Debate Topic 1",
    partner: "100",
  });

  // 2. Reference Guide Sheet
  const guideSheet = workbook.addWorksheet("Reference Guide", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  guideSheet.columns = [
    { header: "Category Group", key: "group", width: 22 },
    { header: "Program Name", key: "program", width: 32 },
    { header: "Program Type", key: "type", width: 18 },
    { header: "Available Topics", key: "topics", width: 40 },
  ];

  const guideHeaderRow = guideSheet.getRow(1);
  guideHeaderRow.height = 28;
  guideHeaderRow.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E1B4B" },
    };
    cell.font = {
      bold: true,
      color: { argb: "FFFFFFFF" },
      size: 11,
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });

  const [groups, programs] = await Promise.all([
    Group.find({}).sort({ name: 1 }),
    Program.find({}).populate("groupId", "name").sort({ name: 1 }),
  ]);

  const groupMap = new Map(groups.map((g) => [g._id.toString(), g.name]));

  programs.forEach((prog) => {
    const groupName = prog.groupId?.name || groupMap.get(prog.groupId?.toString()) || "General";
    const topicTitles = prog.topics?.length > 0 ? prog.topics.map((t) => t.title).join(", ") : "None";
    guideSheet.addRow({
      group: groupName,
      program: prog.name,
      type: prog.isConversation ? "Conversation (Pair)" : "Individual",
      topics: topicTitles,
    });
  });

  return await workbook.xlsx.writeBuffer();
}

/**
 * Parses and validates an uploaded Excel workbook buffer without writing to the database.
 * Returns row-specific errors and parsed participant objects.
 */
async function parseAndValidateWorkbook(buffer, { institutionId }) {
  if (!isValidXlsxMagicBytes(buffer)) {
    const err = new Error("Malformed file. Not a valid .xlsx archive.");
    err.status = 400;
    throw err;
  }

  if (containsMacroSignatures(buffer)) {
    const err = new Error("Macro-enabled workbooks (.xlsm) are strictly rejected.");
    err.status = 400;
    throw err;
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch (parseError) {
    const err = new Error("Invalid or unreadable Excel workbook format.");
    err.status = 400;
    throw err;
  }

  const worksheet =
    workbook.getWorksheet("Participants") ||
    workbook.worksheets[0];

  if (!worksheet) {
    const err = new Error("The uploaded workbook contains no worksheets.");
    err.status = 400;
    throw err;
  }

  // 1. Identify header row and map columns
  let headerRowNumber = 1;
  let headerRow = worksheet.getRow(headerRowNumber);
  let colIndex = {};

  const colPatterns = {
    name: /participant\s*name|student\s*name|^name$/i,
    group: /category\s*group|category|^group$|^group\s*name$/i,
    program: /program\s*name|^program$|^programs$/i,
    topic: /topic\s*name|^topic$|^program\s*topic$/i,
    partner: /conversation\s*partner|partner\s*chest|partner|^group\s*partner$/i,
  };

  headerRow.eachCell((cell, colNumber) => {
    const text = String(cell.value || "").trim();
    for (const [key, regex] of Object.entries(colPatterns)) {
      if (regex.test(text) && !colIndex[key]) {
        colIndex[key] = { colNumber, headerName: text };
      }
    }
  });

  if (!colIndex.name || !colIndex.group) {
    const err = new Error(
      "Missing required columns in worksheet. Required columns: 'Participant Name' and 'Category Group'."
    );
    err.status = 400;
    throw err;
  }

  // 2. Load reference entities from database
  const [groups, programs, existingParticipants] = await Promise.all([
    Group.find({}).lean(),
    Program.find({}).lean(),
    Participant.find({
      institutionId,
      registrationStatus: { $ne: "rejected" },
    })
      .select("name chestNumber groupId teamId registrationStatus")
      .lean(),
  ]);

  const groupLookup = new Map();
  groups.forEach((g) => {
    groupLookup.set(g._id.toString(), g);
    groupLookup.set(g.name.toLowerCase().trim(), g);
  });

  const programLookup = new Map();
  programs.forEach((p) => {
    programLookup.set(p._id.toString(), p);
    programLookup.set(p.name.toLowerCase().trim(), p);
  });

  const existingParticipantByChest = new Map(
    existingParticipants
      .filter((p) => p.chestNumber)
      .map((p) => [String(p.chestNumber).trim(), p])
  );
  const existingParticipantByName = new Map(
    existingParticipants.map((p) => [p.name.toLowerCase().trim(), p])
  );

  const errors = [];
  const parsedParticipants = [];
  const seenNamesInGroup = new Set();
  let rowCount = 0;

  // 3. Validate each data row
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRowNumber) return; // Skip header

    // Check if row has any non-empty cell
    let hasData = false;
    row.eachCell(() => {
      hasData = true;
    });
    if (!hasData) return;

    rowCount++;
    if (rowCount > 100) {
      return; // Handled after loop
    }

    let rawName = "";
    let rawGroup = "";
    let rawProgram = "";
    let rawTopic = "";
    let rawPartner = "";

    try {
      rawName = getCellValue(row.getCell(colIndex.name.colNumber), rowNumber, colIndex.name.headerName);
      rawGroup = getCellValue(row.getCell(colIndex.group.colNumber), rowNumber, colIndex.group.headerName);
      if (colIndex.program) {
        rawProgram = getCellValue(row.getCell(colIndex.program.colNumber), rowNumber, colIndex.program.headerName);
      }
      if (colIndex.topic) {
        rawTopic = getCellValue(row.getCell(colIndex.topic.colNumber), rowNumber, colIndex.topic.headerName);
      }
      if (colIndex.partner) {
        rawPartner = getCellValue(row.getCell(colIndex.partner.colNumber), rowNumber, colIndex.partner.headerName);
      }
    } catch (cellError) {
      errors.push({
        row: rowNumber,
        field: "cell",
        message: cellError.message,
      });
      return;
    }

    if (!rawName) {
      errors.push({
        row: rowNumber,
        field: "name",
        message: "Participant name cannot be blank.",
      });
      return;
    }

    if (!rawGroup) {
      errors.push({
        row: rowNumber,
        field: "group",
        message: "Category group cannot be blank.",
      });
      return;
    }

    // Resolve Category Group
    const resolvedGroup = groupLookup.get(rawGroup) || groupLookup.get(rawGroup.toLowerCase());
    if (!resolvedGroup) {
      errors.push({
        row: rowNumber,
        field: "group",
        message: `Category group '${rawGroup}' not found.`,
      });
      return;
    }

    // In-workbook duplicate detection
    const groupKey = `${rawName.toLowerCase()}_${resolvedGroup._id.toString()}`;
    if (seenNamesInGroup.has(groupKey)) {
      errors.push({
        row: rowNumber,
        field: "name",
        message: `Duplicate participant '${rawName}' in category group '${resolvedGroup.name}' within this workbook.`,
      });
      return;
    }
    seenNamesInGroup.add(groupKey);

    // Resolve Program
    let resolvedProgram = null;
    if (rawProgram) {
      resolvedProgram = programLookup.get(rawProgram) || programLookup.get(rawProgram.toLowerCase());
      if (!resolvedProgram) {
        errors.push({
          row: rowNumber,
          field: "program",
          message: `Program '${rawProgram}' not found.`,
        });
        return;
      }

      if (resolvedProgram.groupId && resolvedProgram.groupId.toString() !== resolvedGroup._id.toString()) {
        errors.push({
          row: rowNumber,
          field: "program",
          message: `Program '${resolvedProgram.name}' does not belong to category group '${resolvedGroup.name}'.`,
        });
        return;
      }
    }

    // Resolve Topic
    let resolvedTopic = null;
    if (rawTopic) {
      if (!resolvedProgram) {
        errors.push({
          row: rowNumber,
          field: "topic",
          message: `Cannot assign topic '${rawTopic}' without specifying a program.`,
        });
        return;
      }

      const foundTopic = resolvedProgram.topics?.find(
        (t) =>
          t._id.toString() === rawTopic ||
          t.title.toLowerCase().trim() === rawTopic.toLowerCase()
      );

      if (!foundTopic) {
        errors.push({
          row: rowNumber,
          field: "topic",
          message: `Topic '${rawTopic}' does not belong to program '${resolvedProgram.name}'.`,
        });
        return;
      }
      resolvedTopic = foundTopic;
    }

    // Resolve Conversation Partner
    let partnerIds = [];
    if (resolvedProgram && resolvedProgram.isConversation) {
      if (!rawPartner) {
        errors.push({
          row: rowNumber,
          field: "partner",
          message: `Group program '${resolvedProgram.name}' requires a conversation partner.`,
        });
        return;
      }

      // Check existing participants by chest number or name
      const matchedPartner =
        existingParticipantByChest.get(rawPartner) ||
        existingParticipantByName.get(rawPartner.toLowerCase());

      if (matchedPartner) {
        partnerIds.push(matchedPartner._id.toString());
      } else {
        // Check if partner is a preceding row in this workbook
        const matchedInBatch = parsedParticipants.find(
          (p) => p.name.toLowerCase() === rawPartner.toLowerCase()
        );
        if (matchedInBatch) {
          partnerIds.push({ inBatchName: matchedInBatch.name });
        } else {
          errors.push({
            row: rowNumber,
            field: "partner",
            message: `Conversation partner '${rawPartner}' not found in your institution or preceding rows.`,
          });
          return;
        }
      }
    }

    parsedParticipants.push({
      rowNumber,
      name: rawName,
      groupId: resolvedGroup._id.toString(),
      groupName: resolvedGroup.name,
      programs: resolvedProgram ? [resolvedProgram._id.toString()] : [],
      programName: resolvedProgram ? resolvedProgram.name : null,
      programTopics:
        resolvedProgram && resolvedTopic
          ? [{ programId: resolvedProgram._id.toString(), topicId: resolvedTopic._id.toString() }]
          : [],
      topicName: resolvedTopic ? resolvedTopic.title : null,
      groupPartners: partnerIds.length > 0 ? partnerIds : [],
    });
  });

  if (rowCount === 0) {
    const err = new Error("The uploaded workbook contains no participant records.");
    err.status = 400;
    throw err;
  }

  if (rowCount > 100) {
    const err = new Error(
      `Workbook contains ${rowCount} rows, which exceeds the maximum limit of 100 participant rows.`
    );
    err.status = 400;
    throw err;
  }

  const valid = errors.length === 0;
  return {
    valid,
    totalRows: rowCount,
    validRows: parsedParticipants.length,
    errorCount: errors.length,
    errors,
    parsedParticipants: valid ? parsedParticipants : [],
  };
}

/**
 * Caches a validated preview batch in MongoDB with 15-minute TTL.
 */
async function savePreviewBatch({
  importBatchId,
  institutionId,
  participants,
  totalRows,
  validRows,
  errorCount = 0,
  errors = [],
  fileName = "",
  fileHash = null,
}) {
  const id = importBatchId || crypto.randomUUID();
  const batch = await BulkImportBatch.create({
    importBatchId: id,
    institutionId,
    status: "previewed",
    fileName,
    fileHash,
    totalRows,
    validRows,
    errorCount,
    errors,
    participants,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000), // 15-minute TTL
  });
  return batch.importBatchId;
}

/**
 * Retrieves a preview batch and verifies ownership.
 * Checks inline expiration to reject expired batches immediately.
 */
async function getPreviewBatch(importBatchId, institutionId) {
  if (!importBatchId || !institutionId) {
    return null;
  }
  const batch = await BulkImportBatch.findOne({
    importBatchId,
    institutionId,
  });
  if (!batch) {
    return null;
  }

  // Check inline expiration for previewed batches
  if (batch.status === "previewed" && batch.expiresAt && batch.expiresAt < new Date()) {
    return null;
  }

  return batch;
}

/**
 * Atomically claims a preview batch for committing using an ownership lease.
 * Protects against TOCTOU race conditions and supports recovery of abandoned leases.
 */
async function claimBatchForCommit(importBatchId, institutionId, ownerToken, leaseDurationMs = 60000) {
  const now = new Date();
  const leaseExpires = new Date(now.getTime() + leaseDurationMs);

  const claimed = await BulkImportBatch.findOneAndUpdate(
    {
      importBatchId,
      institutionId,
      $or: [
        { status: "previewed" },
        // Recover abandoned lease if previous worker crashed and lease expired
        { status: "committing", commitLeaseExpiresAt: { $lt: now } },
      ],
    },
    {
      $set: {
        status: "committing",
        commitOwnerToken: ownerToken,
        committingAt: now,
        commitLeaseExpiresAt: leaseExpires,
        // Extend TTL so background TTL index never deletes an active committing batch
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      },
    },
    { returnDocument: "after" }
  );

  return claimed;
}

/**
 * Marks a batch as committed and stores recoverable result.
 */
async function markBatchCommitted(importBatchId, institutionId, result, session = null) {
  const options = { returnDocument: "after" };
  if (session) options.session = session;

  return await BulkImportBatch.findOneAndUpdate(
    {
      importBatchId,
      institutionId,
    },
    {
      $set: {
        status: "committed",
        committedAt: new Date(),
        commitOwnerToken: null,
        commitLeaseExpiresAt: null,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // Retain 7 days for idempotency
        result,
      },
    },
    options
  );
}

module.exports = {
  isValidXlsxMagicBytes,
  containsMacroSignatures,
  getCellValue,
  generateParticipantTemplate,
  parseAndValidateWorkbook,
  savePreviewBatch,
  getPreviewBatch,
  claimBatchForCommit,
  markBatchCommitted,
};
