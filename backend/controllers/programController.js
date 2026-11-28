const mongoose = require("mongoose");
const Program = require("../models/Program");
const JudgeMark = require("../models/JudgeMark");
const JudgeGroup = require("../models/JudgeGroup");
const Participant = require("../models/Participant");
const Language = require("../models/Language");
const Stage = require("../models/Stage");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Validate and parse a position value.
 * Returns a positive integer, or null if the value is absent/null/empty-string.
 * Throws an Error if the value is invalid (negative, zero, decimal, NaN, etc).
 */
function parsePosition(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
    throw new Error(
      `Position must be a positive integer (received: ${JSON.stringify(value)})`
    );
  }
  return n;
}

/**
 * Make room for a new program at `targetPos` in the global ordering.
 * Increments globalPosition for all programs with globalPosition >= targetPos.
 * Optionally exclude one program id from the shift (the program being moved).
 */
async function shiftGlobalUp(targetPos, excludeId = null, session) {
  const filter = { globalPosition: { $gte: targetPos } };
  if (excludeId) filter._id = { $ne: excludeId };
  await Program.updateMany(filter, { $inc: { globalPosition: 1 } }, { session });
}

/**
 * Close the gap left by a program that moved away from `vacatedPos`.
 * Decrements globalPosition for all programs with globalPosition > vacatedPos.
 * Optionally exclude one id.
 */
async function shiftGlobalDown(vacatedPos, excludeId = null, session) {
  const filter = { globalPosition: { $gt: vacatedPos } };
  if (excludeId) filter._id = { $ne: excludeId };
  await Program.updateMany(filter, { $inc: { globalPosition: -1 } }, { session });
}

/**
 * Make room for a new program at `targetPos` within the given language.
 */
async function shiftLanguageUp(language, targetPos, excludeId = null, session) {
  const filter = { language, languagePosition: { $gte: targetPos } };
  if (excludeId) filter._id = { $ne: excludeId };
  await Program.updateMany(filter, { $inc: { languagePosition: 1 } }, { session });
}

/**
 * Close the gap after a program vacates `vacatedPos` within a language.
 */
async function shiftLanguageDown(language, vacatedPos, excludeId = null, session) {
  const filter = { language, languagePosition: { $gt: vacatedPos } };
  if (excludeId) filter._id = { $ne: excludeId };
  await Program.updateMany(filter, { $inc: { languagePosition: -1 } }, { session });
}



/**
 * Validate program criteria configuration.
 * Enforces non-empty titles, unique title names, and positive maxMarks > 0.
 * Automatically calculates the sum of criteria maxMarks.
 */
function validateCriteria(criteria, criteriaEnabled) {
  if (!criteriaEnabled) return { validCriteria: criteria || [], totalMaxMarks: null };
  if (!criteria || !Array.isArray(criteria) || criteria.length === 0) {
    throw new Error("At least one criterion is required when Detailed Criteria Marking is enabled.");
  }
  const titlesSet = new Set();
  let total = 0;
  const validCriteria = criteria.map((c, idx) => {
    const title = c.title ? String(c.title).trim() : (c.name ? String(c.name).trim() : "");
    if (!title) {
      throw new Error(`Criterion ${idx + 1} name cannot be empty.`);
    }
    const titleLower = title.toLowerCase();
    if (titlesSet.has(titleLower)) {
      throw new Error(`Duplicate criterion name "${title}". Each criterion name must be unique.`);
    }
    titlesSet.add(titleLower);
    const maxMarks = Number(c.maxMarks);
    if (isNaN(maxMarks) || maxMarks <= 0) {
      throw new Error(`Criterion "${title}" max marks must be a positive number greater than 0.`);
    }
    total += maxMarks;
    return {
      _id: c._id || new mongoose.Types.ObjectId(),
      title,
      maxMarks,
      position: c.position !== undefined ? c.position : idx,
    };
  });
  return { validCriteria, totalMaxMarks: total };
}

/**
 * Validate and parse grade rules configuration.
 * Returns cleaned gradeRules array, or throws on invalid data.
 */
function validateGradeRules(gradeRules, gradeSystemEnabled) {
  if (!gradeSystemEnabled) return [];
  if (!gradeRules || !Array.isArray(gradeRules) || gradeRules.length === 0) {
    return [];
  }
  const validated = gradeRules.map((rule, idx) => {
    const gradeName = rule.gradeName ? String(rule.gradeName).trim() : '';
    if (!gradeName) {
      throw new Error(`Grade rule ${idx + 1}: grade name cannot be empty.`);
    }
    const minPct = Number(rule.minPercentage);
    const maxPct = Number(rule.maxPercentage);
    const gradePoints = Number(rule.gradePoints);
    if (isNaN(minPct) || minPct < 0 || minPct > 100) {
      throw new Error(`Grade rule "${gradeName}": minimum percentage must be between 0 and 100.`);
    }
    if (isNaN(maxPct) || maxPct < 0 || maxPct > 100) {
      throw new Error(`Grade rule "${gradeName}": maximum percentage must be between 0 and 100.`);
    }
    if (minPct > maxPct) {
      throw new Error(`Grade rule "${gradeName}": minimum percentage cannot be greater than maximum percentage.`);
    }
    if (isNaN(gradePoints) || gradePoints < 0) {
      throw new Error(`Grade rule "${gradeName}": grade points must be a non-negative number.`);
    }
    return { gradeName, minPercentage: minPct, maxPercentage: maxPct, gradePoints };
  });

  // Check for overlapping ranges
  for (let i = 0; i < validated.length; i++) {
    for (let j = i + 1; j < validated.length; j++) {
      const a = validated[i];
      const b = validated[j];
      if (a.minPercentage <= b.maxPercentage && b.minPercentage <= a.maxPercentage) {
        throw new Error(`Grade rules "${a.gradeName}" and "${b.gradeName}" have overlapping percentage ranges.`);
      }
    }
  }

  return validated;
}

// ---------------------------------------------------------------------------
// Controllers
// ---------------------------------------------------------------------------

const getPrograms = async (req, res) => {
  try {
    const filter = {};
    if (req.query.stageId) {
      if (!mongoose.Types.ObjectId.isValid(req.query.stageId)) {
        return res.status(400).json({ message: "Invalid stage ID format." });
      }
      filter.stageId = req.query.stageId;
    }

    const programs = await Program.find(filter).populate("groupId").populate("stageId", "name position status");

    // 1. Get unique judge counts for ALL programs in ONE query
    const markStats = await JudgeMark.aggregate([
      { $group: { _id: "$programId", judges: { $addToSet: "$judgeId" } } },
      { $project: { _id: 1, submittedCount: { $size: "$judges" } } }
    ]);
    const markStatsMap = Object.fromEntries(markStats.map(s => [s._id.toString(), s.submittedCount]));

    // 2. Identify programs with ANY marks
    const programsWithMarks = await JudgeMark.distinct("programId");
    const hasMarksSet = new Set(programsWithMarks.map(id => id.toString()));

    // 3. Get all judge group assignments in ONE query
    const allJudgeGroups = await JudgeGroup.find();
    const programAssignmentMap = {}; // { programId: Set(judgeIds) }
    
    allJudgeGroups.forEach(group => {
      if (group.assignedPrograms && group.judges) {
        group.assignedPrograms.forEach(pId => {
          const pidStr = pId.toString();
          if (!programAssignmentMap[pidStr]) programAssignmentMap[pidStr] = new Set();
          group.judges.forEach(jId => programAssignmentMap[pidStr].add(jId.toString()));
        });
      }
    });

    // 4. Participant counts per program — single aggregation, no N+1
    const participantCounts = await Participant.aggregate([
      { $match: Participant.OFFICIAL_FILTER },
      { $unwind: '$programs' },
      { $group: { _id: '$programs', participantCount: { $sum: 1 } } },
    ]);
    const participantCountMap = Object.fromEntries(
      participantCounts.map(p => [p._id.toString(), p.participantCount])
    );

    // 5. Combine data
    const programsWithMarkStatus = programs.map(program => {
      const pidStr = program._id.toString();
      return {
        ...program.toObject(),
        hasMarks: hasMarksSet.has(pidStr),
        submittedCount: markStatsMap[pidStr] || 0,
        totalAssigned: programAssignmentMap[pidStr] ? programAssignmentMap[pidStr].size : 0,
        participantCount: participantCountMap[pidStr] || 0,
      };
    });

    // 6. Sort: programs with stagePosition if filtered by stage, otherwise globalPosition first (asc), then nulls by name
    programsWithMarkStatus.sort((a, b) => {
      if (req.query.stageId) {
        const aSP = a.stagePosition;
        const bSP = b.stagePosition;
        if (aSP !== null && aSP !== undefined && bSP !== null && bSP !== undefined) return aSP - bSP;
        if (aSP !== null && aSP !== undefined) return -1;
        if (bSP !== null && bSP !== undefined) return 1;
      }
      const aPos = a.globalPosition;
      const bPos = b.globalPosition;
      if (aPos !== null && bPos !== null) return aPos - bPos;
      if (aPos !== null) return -1; // a has position, b doesn't → a first
      if (bPos !== null) return 1;  // b has position, a doesn't → b first
      // Both null: fall back to group name then program name
      const catA = a.groupId?.name || "";
      const catB = b.groupId?.name || "";
      if (catA !== catB) return catA.localeCompare(catB);
      return a.name.localeCompare(b.name);
    });

    res.json(programsWithMarkStatus);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const createProgram = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { name, maxMarks, groupId, status, language, isConversation, topics, criteria, criteriaEnabled, globalPosition: gpRaw, languagePosition: lpRaw, stageId: stageIdRaw, stagePosition: spRaw, positionCount, gradeSystemEnabled, gradeRules } = req.body;

    // Validate positions
    let globalPosition, languagePosition, stagePosition;
    try {
      globalPosition = parsePosition(gpRaw);
      languagePosition = parsePosition(lpRaw);
      stagePosition = parsePosition(spRaw);
    } catch (e) {
      return res.status(400).json({ message: e.message });
    }

    // Validate stageId if provided
    const stageId = stageIdRaw && stageIdRaw !== '' ? stageIdRaw : null;
    if (stageId) {
      if (!mongoose.Types.ObjectId.isValid(stageId)) {
        return res.status(400).json({ message: "Invalid stage ID format." });
      }
      const stageDoc = await Stage.findById(stageId);
      if (!stageDoc) {
        return res.status(400).json({ message: "Selected stage does not exist." });
      }
    }

    // Validate language existence
    if (language) {
      const langDoc = await Language.findOne({
        name: { $regex: new RegExp(`^${language.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
      });
      if (!langDoc) {
        return res.status(400).json({ message: "Selected language does not exist." });
      }
    }

    // Validate criteria configuration
    const isCriteriaEnabled = Boolean(criteriaEnabled);
    const { validCriteria, totalMaxMarks } = validateCriteria(criteria, isCriteriaEnabled);

    // Validate grade system configuration
    const isGradeSystemEnabled = Boolean(gradeSystemEnabled);
    let validGradeRules = [];
    try {
      validGradeRules = validateGradeRules(gradeRules, isGradeSystemEnabled);
    } catch (e) {
      return res.status(400).json({ message: e.message });
    }

    const payload = {};
    if (name !== undefined)           payload.name = name;
    if (groupId !== undefined)        payload.groupId = groupId;
    if (status !== undefined)         payload.status = status;
    if (language !== undefined)       payload.language = language;
    if (isConversation !== undefined) payload.isConversation = isConversation;
    if (topics !== undefined)         payload.topics = topics;
    
    if (positionCount !== undefined) {
      if (![1, 2, 3].includes(positionCount)) {
        return res.status(400).json({ message: "positionCount must be 1, 2, or 3" });
      }
      payload.positionCount = positionCount;
    }

    payload.criteriaEnabled = isCriteriaEnabled;
    payload.criteria = validCriteria;
    payload.gradeSystemEnabled = isGradeSystemEnabled;
    payload.gradeRules = validGradeRules;

    if (isCriteriaEnabled && totalMaxMarks !== null) {
      payload.maxMarks = totalMaxMarks;
    } else if (maxMarks !== undefined) {
      payload.maxMarks = maxMarks;
    }

    payload.globalPosition = globalPosition;
    payload.languagePosition = languagePosition;
    payload.stageId = stageId;
    payload.stagePosition = stageId ? stagePosition : null;

    let program;
    await session.withTransaction(async () => {
      // Validate duplicate stagePosition within the same stage
      if (payload.stagePosition !== null && payload.stageId) {
        const duplicate = await Program.findOne({
          stageId: payload.stageId,
          stagePosition: payload.stagePosition,
        }).session(session);

        if (duplicate) {
          const err = new Error("This order number is already used by another program in this stage. Please choose a different order number.");
          err.status = 409;
          throw err;
        }
      }

      // Shift global positions to make room
      if (globalPosition !== null) {
        await shiftGlobalUp(globalPosition, null, session);
      }
      // Shift language positions to make room
      if (languagePosition !== null && payload.language) {
        await shiftLanguageUp(payload.language, languagePosition, null, session);
      }

      const [created] = await Program.create([payload], { session });
      program = created;
    });

    res.status(201).json(program);
  } catch (error) {
    if (error.status === 409) {
      return res.status(409).json({ message: error.message });
    }
    res.status(400).json({ message: error.message });
  } finally {
    await session.endSession();
  }
};

const updateProgram = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { id } = req.params;

    const { name, maxMarks, groupId, status, language, isConversation, topics, criteria, criteriaEnabled, globalPosition: gpRaw, languagePosition: lpRaw, stageId: stageIdRaw, stagePosition: spRaw, positionCount, gradeSystemEnabled, gradeRules } = req.body;

    // Validate positions
    let newGlobalPosition, newLanguagePosition, newStagePosition;
    try {
      newGlobalPosition = gpRaw !== undefined ? parsePosition(gpRaw) : undefined;
      newLanguagePosition = lpRaw !== undefined ? parsePosition(lpRaw) : undefined;
      newStagePosition = spRaw !== undefined ? parsePosition(spRaw) : undefined;
    } catch (e) {
      return res.status(400).json({ message: e.message });
    }

    // Validate stageId if provided
    let newStageId;
    if (stageIdRaw !== undefined) {
      newStageId = stageIdRaw && stageIdRaw !== '' ? stageIdRaw : null;
      if (newStageId) {
        if (!mongoose.Types.ObjectId.isValid(newStageId)) {
          return res.status(400).json({ message: "Invalid stage ID format." });
        }
        const stageDoc = await Stage.findById(newStageId);
        if (!stageDoc) {
          return res.status(400).json({ message: "Selected stage does not exist." });
        }
      }
    }

    // Validate language existence
    if (language !== undefined && language !== null && language !== "") {
      const langDoc = await Language.findOne({
        name: { $regex: new RegExp(`^${language.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
      });
      if (!langDoc) {
        return res.status(400).json({ message: "Selected language does not exist." });
      }
    }

    const updateData = {};
    if (name !== undefined)           updateData.name = name;
    if (groupId !== undefined)        updateData.groupId = groupId;
    if (status !== undefined)         updateData.status = status;
    if (language !== undefined)       updateData.language = language;
    if (isConversation !== undefined) updateData.isConversation = isConversation;
    if (topics !== undefined)         updateData.topics = topics;

    if (positionCount !== undefined) {
      if (![1, 2, 3].includes(positionCount)) {
        return res.status(400).json({ message: "positionCount must be 1, 2, or 3" });
      }
      updateData.positionCount = positionCount;
    }

    if (newGlobalPosition !== undefined) updateData.globalPosition = newGlobalPosition;
    if (newLanguagePosition !== undefined) updateData.languagePosition = newLanguagePosition;

    let program;
    await session.withTransaction(async () => {
      // Fetch the current state of the program before updating
      const existing = await Program.findById(id).session(session);
      if (!existing) throw new Error("PROGRAM_NOT_FOUND");

      if (criteriaEnabled !== undefined || criteria !== undefined) {
        const isCriteriaEnabled = criteriaEnabled !== undefined ? Boolean(criteriaEnabled) : existing.criteriaEnabled;
        const effectiveCriteria = criteria !== undefined ? criteria : (existing.criteria || []);
        
        const { validCriteria, totalMaxMarks } = validateCriteria(effectiveCriteria, isCriteriaEnabled);
        
        updateData.criteriaEnabled = isCriteriaEnabled;
        if (criteria !== undefined) {
          updateData.criteria = validCriteria;
        }
        
        if (isCriteriaEnabled && totalMaxMarks !== null) {
          updateData.maxMarks = totalMaxMarks;
        } else if (maxMarks !== undefined) {
          updateData.maxMarks = maxMarks;
        }
      } else if (maxMarks !== undefined) {
        updateData.maxMarks = maxMarks;
      }

      // Validate and apply grade system configuration
      if (gradeSystemEnabled !== undefined || gradeRules !== undefined) {
        const isGradeSystemEnabled = gradeSystemEnabled !== undefined ? Boolean(gradeSystemEnabled) : existing.gradeSystemEnabled;
        const effectiveRules = gradeRules !== undefined ? gradeRules : (existing.gradeRules || []);
        let validGradeRules;
        try {
          validGradeRules = validateGradeRules(effectiveRules, isGradeSystemEnabled);
        } catch (e) {
          throw new Error(e.message);
        }
        updateData.gradeSystemEnabled = isGradeSystemEnabled;
        if (gradeRules !== undefined) {
          updateData.gradeRules = validGradeRules;
        }
      }

      const oldGlobalPos = existing.globalPosition;
      const oldLangPos = existing.languagePosition;
      const oldLanguage = existing.language;
      const newLanguage = language !== undefined ? language : oldLanguage;

      // ---------------------------------------------------------------
      // 1. Handle globalPosition shift
      // ---------------------------------------------------------------
      if (newGlobalPosition !== undefined) {
        const gp = newGlobalPosition; // may be null or a number

        if (gp === null && oldGlobalPos !== null) {
          // Program is being un-positioned: close the gap
          await shiftGlobalDown(oldGlobalPos, id, session);
        } else if (gp !== null && oldGlobalPos === null) {
          // Program is being positioned for the first time
          await shiftGlobalUp(gp, id, session);
        } else if (gp !== null && oldGlobalPos !== null && gp !== oldGlobalPos) {
          // Program is moving positions
          if (gp < oldGlobalPos) {
            // Moving up: shift others down to make room
            await shiftGlobalUp(gp, id, session);
            // Close the gap at old position (which is now +1 due to the shift above)
            await shiftGlobalDown(oldGlobalPos + 1, id, session);
          } else {
            // Moving down: close old gap first
            await shiftGlobalDown(oldGlobalPos, id, session);
            // Make room at new position (which is now -1 due to the close above)
            await shiftGlobalUp(gp, id, session);
          }
        }
      }

      // ---------------------------------------------------------------
      // 2. Handle languagePosition shift — also handles language change
      // ---------------------------------------------------------------
      if (newLanguagePosition !== undefined || (language !== undefined && language !== oldLanguage)) {
        const lp = newLanguagePosition !== undefined ? newLanguagePosition : oldLangPos;
        const languageChanged = language !== undefined && language !== oldLanguage;

        if (languageChanged) {
          // Remove from old language ordering
          if (oldLangPos !== null) {
            await shiftLanguageDown(oldLanguage, oldLangPos, id, session);
          }
          // Insert into new language ordering
          if (lp !== null) {
            await shiftLanguageUp(newLanguage, lp, id, session);
          }
          // Ensure updateData reflects new languagePosition
          updateData.languagePosition = lp;
        } else {
          // Same language, just changing position
          const lp_new = newLanguagePosition; // may be null or a number
          if (lp_new === null && oldLangPos !== null) {
            await shiftLanguageDown(oldLanguage, oldLangPos, id, session);
          } else if (lp_new !== null && oldLangPos === null) {
            await shiftLanguageUp(oldLanguage, lp_new, id, session);
          } else if (lp_new !== null && oldLangPos !== null && lp_new !== oldLangPos) {
            if (lp_new < oldLangPos) {
              await shiftLanguageUp(oldLanguage, lp_new, id, session);
              await shiftLanguageDown(oldLanguage, oldLangPos + 1, id, session);
            } else {
              await shiftLanguageDown(oldLanguage, oldLangPos, id, session);
              await shiftLanguageUp(oldLanguage, lp_new, id, session);
            }
          }
        }
      }

      // ---------------------------------------------------------------
      // 3. Handle stageId and stagePosition without automatic shifting
      // ---------------------------------------------------------------
      const oldStageId = existing.stageId ? existing.stageId.toString() : null;
      const effectiveStageId = newStageId !== undefined ? (newStageId ? newStageId.toString() : null) : oldStageId;

      if (newStagePosition !== undefined || newStageId !== undefined) {
        if (!effectiveStageId) {
          // If program is moved to or has no stage, clear both stageId and stagePosition
          updateData.stageId = null;
          updateData.stagePosition = null;
        } else {
          if (newStageId !== undefined) {
            updateData.stageId = effectiveStageId;
          }
          if (newStagePosition !== undefined) {
            updateData.stagePosition = newStagePosition;
          }

          const finalStagePosition = updateData.stagePosition !== undefined ? updateData.stagePosition : existing.stagePosition;

          // Validate duplicate stagePosition within the same stage
          if (finalStagePosition !== null && finalStagePosition !== undefined) {
            const duplicate = await Program.findOne({
              stageId: effectiveStageId,
              stagePosition: finalStagePosition,
              _id: { $ne: id },
            }).session(session);

            if (duplicate) {
              const err = new Error("This order number is already used by another program in this stage. Please choose a different order number.");
              err.status = 409;
              throw err;
            }
          }
        }
      }

      program = await Program.findByIdAndUpdate(id, updateData, {
        new: true,
        runValidators: true,
        session,
      });
    });

    res.json(program);
  } catch (error) {
    if (error.message === "PROGRAM_NOT_FOUND") {
      return res.status(404).json({ message: "Program not found" });
    }
    if (error.status === 409) {
      return res.status(409).json({ message: error.message });
    }
    res.status(400).json({ message: error.message });
  } finally {
    await session.endSession();
  }
};

const deleteProgram = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { id } = req.params;

    await session.withTransaction(async () => {
      const program = await Program.findByIdAndDelete(id, { session });
      if (!program) {
        throw new Error("PROGRAM_NOT_FOUND");
      }

      // Close ordering gaps left by deletion
      if (program.globalPosition !== null) {
        await shiftGlobalDown(program.globalPosition, null, session);
      }
      if (program.languagePosition !== null && program.language) {
        await shiftLanguageDown(program.language, program.languagePosition, null, session);
      }


      const ProgramResult = require("../models/ProgramResult");
      const ConversationPair = require("../models/ConversationPair");
      const MarkAuditLog = require("../models/MarkAuditLog");

      // 1. Remove the programId from Participant.programs and Participant.programTopics using $pull
      await Participant.updateMany(
        { programs: id },
        { $pull: { programs: id } },
        { session }
      );
      await Participant.updateMany(
        { "programTopics.programId": id },
        { $pull: { programTopics: { programId: id } } },
        { session }
      );

      // 2. Remove the programId from JudgeGroup.assignedPrograms using $pull
      await JudgeGroup.updateMany(
        { assignedPrograms: id },
        { $pull: { assignedPrograms: id } },
        { session }
      );

      // 3. Delete all JudgeMark records belonging to the program
      await JudgeMark.deleteMany({ programId: id }, { session });

      // 4. Delete all ProgramResult records belonging to the program
      await ProgramResult.deleteMany({ programId: id }, { session });

      // 5. Delete all ConversationPair records belonging to the program
      await ConversationPair.deleteMany({ programId: id }, { session });
      
      // 6. Delete all MarkAuditLog records belonging to the program
      await MarkAuditLog.deleteMany({ programId: id }, { session });
    });

    res.json({ message: "Program deleted successfully" });
  } catch (error) {
    if (error.message === "PROGRAM_NOT_FOUND") {
      return res.status(404).json({ message: "Program not found" });
    }
    res.status(500).json({ message: error.message });
  } finally {
    await session.endSession();
  }
};

const getPublicPrograms = async (req, res) => {
  try {
    const programs = await Program.find({ status: "completed" })
      .select("name language updatedAt globalPosition stageId stagePosition")
      .populate("stageId", "name position")
      .sort({ globalPosition: 1, updatedAt: -1 });
    res.json(programs);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Get participants registered for a specific program (Lightweight - No Image)
// @route   GET /api/programs/:programId/participants
// @access  Protected (Judge / Admin)
const getProgramParticipants = async (req, res) => {
  try {
    const { programId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ message: "Invalid program ID format" });
    }

    const program = await Program.findById(programId);
    if (!program) {
      return res.status(404).json({ message: "Program not found" });
    }

    const query = { ...Participant.OFFICIAL_FILTER, programs: programId };
    if (program.groupId) {
      query.groupId = program.groupId;
    }

    const mode = program.judgeDisplayOrderMode || 'default';

    // For 'default' and 'custom' we fetch unsorted first, then apply order in JS.
    // For 'asc'/'desc' we let MongoDB do the sort.
    let mongoSort;
    if (mode === 'asc') {
      mongoSort = { chestNumber: 1, name: 1 };
    } else if (mode === 'desc') {
      mongoSort = { chestNumber: -1, name: -1 };
    } else {
      // 'default' and 'custom' — use the existing default (chestNumber ASC) as base fetch order
      mongoSort = { chestNumber: 1, name: 1 };
    }

    const participants = await Participant.find(query)
      .select("-image")
      .populate("teamId", "name")
      .populate("groupId", "name")
      .populate("programs", "name language")
      .sort(mongoSort);

    if (mode === 'custom' && program.customJudgeDisplayOrder && program.customJudgeDisplayOrder.length > 0) {
      const orderMap = new Map();
      program.customJudgeDisplayOrder.forEach((id, idx) => {
        orderMap.set(id.toString(), idx);
      });

      participants.sort((a, b) => {
        const ai = orderMap.has(a._id.toString()) ? orderMap.get(a._id.toString()) : Infinity;
        const bi = orderMap.has(b._id.toString()) ? orderMap.get(b._id.toString()) : Infinity;
        if (ai !== bi) return ai - bi;
        // Deterministic fallback for newly added participants not yet in custom order
        const ca = parseInt(String(a.chestNumber || ''), 10);
        const cb = parseInt(String(b.chestNumber || ''), 10);
        if (!isNaN(ca) && !isNaN(cb)) return ca - cb;
        return String(a.chestNumber || '').localeCompare(String(b.chestNumber || ''));
      });
    }

    res.json(participants);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update the Judge Display Order for a program
// @route   PATCH /api/programs/:id/display-order
// @access  Admin only
const updateDisplayOrder = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid program ID format" });
    }

    const program = await Program.findById(id);
    if (!program) {
      return res.status(404).json({ message: "Program not found" });
    }

    const { judgeDisplayOrderMode, customJudgeDisplayOrder } = req.body;

    const allowedModes = ['default', 'asc', 'desc', 'custom'];
    if (!allowedModes.includes(judgeDisplayOrderMode)) {
      return res.status(400).json({ message: `judgeDisplayOrderMode must be one of: ${allowedModes.join(', ')}` });
    }

    let validatedOrder = [];

    if (judgeDisplayOrderMode === 'custom') {
      if (!Array.isArray(customJudgeDisplayOrder)) {
        return res.status(400).json({ message: 'customJudgeDisplayOrder must be an array' });
      }

      // Validate each ID is a valid ObjectId
      for (const rawId of customJudgeDisplayOrder) {
        if (!mongoose.Types.ObjectId.isValid(rawId)) {
          return res.status(400).json({ message: `Invalid ObjectId in customJudgeDisplayOrder: ${rawId}` });
        }
      }

      // Reject duplicate IDs
      const idStrings = customJudgeDisplayOrder.map(id => id.toString());
      if (new Set(idStrings).size !== idStrings.length) {
        return res.status(400).json({ message: 'customJudgeDisplayOrder must not contain duplicate IDs' });
      }

      if (program.isConversation) {
        // For conversation programs, validate that IDs belong to ConversationPairs of this program
        const ConversationPair = require('../models/ConversationPair');
        const pairs = await ConversationPair.find({ programId: id }).select('_id');
        const pairIdSet = new Set(pairs.map(p => p._id.toString()));
        for (const rawId of customJudgeDisplayOrder) {
          if (!pairIdSet.has(rawId.toString())) {
            return res.status(400).json({ message: `ID ${rawId} is not a valid ConversationPair for this program` });
          }
        }
      } else {
        // For individual programs, validate that IDs belong to participants of this program
        const participantIds = customJudgeDisplayOrder.map(id => new mongoose.Types.ObjectId(id));
        const query = { ...Participant.OFFICIAL_FILTER, _id: { $in: participantIds }, programs: id };
        if (program.groupId) query.groupId = program.groupId;
        const foundParticipants = await Participant.find(query).select('_id');
        if (foundParticipants.length !== participantIds.length) {
          return res.status(400).json({ message: 'One or more IDs in customJudgeDisplayOrder do not belong to this program' });
        }
      }

      validatedOrder = customJudgeDisplayOrder;
    }

    program.judgeDisplayOrderMode = judgeDisplayOrderMode;
    program.customJudgeDisplayOrder = validatedOrder;
    await program.save();

    res.json({
      message: 'Display order updated successfully',
      judgeDisplayOrderMode: program.judgeDisplayOrderMode,
      customJudgeDisplayOrder: program.customJudgeDisplayOrder,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const addTopic = async (req, res) => {
  try {
    const { id } = req.params;
    let { title } = req.body;
    
    if (!title || !title.trim()) {
      return res.status(400).json({ message: "Topic title is required" });
    }
    title = title.trim();

    const program = await Program.findById(id);
    if (!program) return res.status(404).json({ message: "Program not found" });

    // Check duplicate
    const isDuplicate = program.topics.some(
      (t) => t.title.toLowerCase() === title.toLowerCase()
    );
    if (isDuplicate) {
      return res.status(400).json({ message: "Topic already exists" });
    }

    program.topics.push({ title });
    await program.save();
    res.status(201).json(program);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

const updateTopic = async (req, res) => {
  try {
    const { id, topicId } = req.params;
    let { title } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ message: "Topic title is required" });
    }
    title = title.trim();

    const program = await Program.findById(id);
    if (!program) return res.status(404).json({ message: "Program not found" });

    const topic = program.topics.id(topicId);
    if (!topic) return res.status(404).json({ message: "Topic not found" });

    // Check duplicate (excluding current topic)
    const isDuplicate = program.topics.some(
      (t) => t.title.toLowerCase() === title.toLowerCase() && t._id.toString() !== topicId
    );
    if (isDuplicate) {
      return res.status(400).json({ message: "Topic already exists" });
    }

    topic.title = title;
    await program.save();
    res.json(program);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

const deleteTopic = async (req, res) => {
  try {
    const { id, topicId } = req.params;

    const program = await Program.findById(id);
    if (!program) return res.status(404).json({ message: "Program not found" });

    const topicIndex = program.topics.findIndex(t => t._id.toString() === topicId);
    if (topicIndex === -1) {
      return res.status(404).json({ message: "Topic not found" });
    }

    // Check if topic is in use by any Participant
    const inUseByParticipant = await Participant.exists({ "programTopics.topicId": topicId });
    if (inUseByParticipant) {
      return res.status(400).json({ message: "Cannot delete topic because it is currently assigned to one or more participants." });
    }

    // Check if topic is in use by any ConversationPair
    const ConversationPair = require("../models/ConversationPair");
    const inUseByPair = await ConversationPair.exists({ topicId });
    if (inUseByPair) {
      return res.status(400).json({ message: "Cannot delete topic because it is currently assigned to a group/pair." });
    }

    program.topics.splice(topicIndex, 1);
    await program.save();
    res.json(program);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

const addCriterion = async (req, res) => {
  try {
    const { id } = req.params;
    let { title, maxMarks } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ message: "Criterion title is required" });
    }
    title = title.trim();

    const marksNum = Number(maxMarks);
    if (isNaN(marksNum) || marksNum <= 0) {
      return res.status(400).json({ message: "Criterion max marks must be greater than 0" });
    }

    const program = await Program.findById(id);
    if (!program) return res.status(404).json({ message: "Program not found" });

    // Check duplicate criterion title
    const isDuplicate = (program.criteria || []).some(
      (c) => c.title.toLowerCase() === title.toLowerCase()
    );
    if (isDuplicate) {
      return res.status(400).json({ message: "Criterion with this title already exists" });
    }

    const nextPosition = (program.criteria || []).length;
    if (!program.criteria) program.criteria = [];
    program.criteria.push({ title, maxMarks: marksNum, position: nextPosition });

    // Sum criteria max marks to update program.maxMarks
    program.maxMarks = program.criteria.reduce((sum, c) => sum + Number(c.maxMarks), 0);

    await program.save();
    res.status(201).json(program);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

const updateCriterion = async (req, res) => {
  try {
    const { id, criterionId } = req.params;
    let { title, maxMarks } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ message: "Criterion title is required" });
    }
    title = title.trim();

    const marksNum = Number(maxMarks);
    if (isNaN(marksNum) || marksNum <= 0) {
      return res.status(400).json({ message: "Criterion max marks must be greater than 0" });
    }

    const program = await Program.findById(id);
    if (!program) return res.status(404).json({ message: "Program not found" });

    const criterion = program.criteria ? program.criteria.id(criterionId) : null;
    if (!criterion) return res.status(404).json({ message: "Criterion not found" });

    // Check duplicate (excluding self)
    const isDuplicate = program.criteria.some(
      (c) => c.title.toLowerCase() === title.toLowerCase() && c._id.toString() !== criterionId
    );
    if (isDuplicate) {
      return res.status(400).json({ message: "Criterion with this title already exists" });
    }

    criterion.title = title;
    criterion.maxMarks = marksNum;

    // Recalculate total maxMarks
    program.maxMarks = program.criteria.reduce((sum, c) => sum + Number(c.maxMarks), 0);

    await program.save();
    res.json(program);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

const deleteCriterion = async (req, res) => {
  try {
    const { id, criterionId } = req.params;

    const program = await Program.findById(id);
    if (!program) return res.status(404).json({ message: "Program not found" });

    const criterionIndex = (program.criteria || []).findIndex(c => c._id.toString() === criterionId);
    if (criterionIndex === -1) {
      return res.status(404).json({ message: "Criterion not found" });
    }

    // Check if criterion is in use in any JudgeMark
    const inUseByMark = await JudgeMark.exists({ programId: id, "criteriaMarks.criterionId": criterionId });
    if (inUseByMark) {
      return res.status(400).json({ message: "Cannot delete criterion because marks have already been submitted using it." });
    }

    program.criteria.splice(criterionIndex, 1);
    if (program.criteria.length > 0) {
      program.maxMarks = program.criteria.reduce((sum, c) => sum + Number(c.maxMarks), 0);
    }

    await program.save();
    res.json(program);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

const reorderCriteria = async (req, res) => {
  try {
    const { id } = req.params;
    const { criteriaOrder } = req.body;

    if (!Array.isArray(criteriaOrder)) {
      return res.status(400).json({ message: "criteriaOrder must be an array of criterion IDs" });
    }

    const program = await Program.findById(id);
    if (!program) return res.status(404).json({ message: "Program not found" });

    const criteriaMap = new Map((program.criteria || []).map(c => [c._id.toString(), c]));
    const reordered = [];

    criteriaOrder.forEach((critId, index) => {
      if (criteriaMap.has(critId)) {
        const crit = criteriaMap.get(critId);
        crit.position = index;
        reordered.push(crit);
        criteriaMap.delete(critId);
      }
    });

    criteriaMap.forEach((crit) => {
      crit.position = reordered.length;
      reordered.push(crit);
    });

    program.criteria = reordered;
    await program.save();
    res.json(program);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

module.exports = {
  getPrograms,
  createProgram,
  updateProgram,
  deleteProgram,
  getPublicPrograms,
  getProgramParticipants,
  updateDisplayOrder,
  addTopic,
  updateTopic,
  deleteTopic,
  addCriterion,
  updateCriterion,
  deleteCriterion,
  reorderCriteria,
};
