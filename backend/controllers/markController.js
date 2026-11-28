const mongoose = require("mongoose");
const JudgeMark = require("../models/JudgeMark");
const JudgeGroup = require("../models/JudgeGroup");
const MarkAuditLog = require("../models/MarkAuditLog");
const Participant = require("../models/Participant");
const Team = require("../models/Team");
const Group = require("../models/Group");
const Program = require("../models/Program");
const Setting = require("../models/Setting");
const ProgramResult = require("../models/ProgramResult");
const ConversationPair = require("../models/ConversationPair");
const Institution = require("../models/Institution");
const { updateGoogleSheet } = require("../utils/googleSheets");
const sendError = require("../utils/errorResponse");
const sseManager = require("../utils/sseManager");
const Judge = require("../models/Judge");

// Utility: Custom bounded transaction retry for transient WriteConflicts
const MAX_TRANSACTION_RETRIES = 3;

const withRetryTransaction = async (operationName, callback) => {
  let attempt = 1;
  while (attempt <= MAX_TRANSACTION_RETRIES) {
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      
      const result = await callback(session);
      
      await session.commitTransaction();
      return result;
    } catch (error) {
      await session.abortTransaction();
      
      // Retry on MongoDB TransientTransactionError or explicitly WriteConflict (code 112)
      const isTransient = error.hasErrorLabel && error.hasErrorLabel('TransientTransactionError');
      const isWriteConflict = error.code === 112;

      if ((isTransient || isWriteConflict) && attempt < MAX_TRANSACTION_RETRIES) {
        console.warn(`[${operationName}] WriteConflict detected. Retrying transaction (attempt ${attempt + 1}/${MAX_TRANSACTION_RETRIES})`);
        attempt++;
        continue;
      }
      
      throw error;
    } finally {
      await session.endSession();
    }
  }
};


// @desc    Submit or Updates marks (Judge)
// @route   POST /api/marks
// @access  Judge
const submitMark = async (req, res) => {
  try {
    const { programId, participantId, marksGiven } = req.body;

    // Security: Forced to use the authenticated judge's ID from req.user.
    // This prevents one judge from submitting marks as another.
    const judgeId = req.user.id;

    if (!programId || !participantId) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    const program = await Program.findById(programId).select("name language maxMarks criteria criteriaEnabled");
    if (!program) {
      return res.status(404).json({ message: "Program not found" });
    }

    let marks = 0;
    let formattedCriteriaMarks = [];

    const hasCriteria = Boolean(program.criteriaEnabled && program.criteria && program.criteria.length > 0);

    if (hasCriteria) {
      const { criteriaMarks } = req.body;
      if (!criteriaMarks || !Array.isArray(criteriaMarks)) {
        return res.status(400).json({ message: "Detailed criteria marks are required for this program." });
      }

      let calculatedTotal = 0;
      for (const progCrit of program.criteria) {
        const userCritMark = criteriaMarks.find(
          cm => cm.criterionId && cm.criterionId.toString() === progCrit._id.toString()
        );
        if (!userCritMark || userCritMark.marksGiven === undefined || userCritMark.marksGiven === null) {
          return res.status(400).json({ message: `Criteria mark for '${progCrit.title}' is required.` });
        }
        const cmVal = Number(userCritMark.marksGiven);
        if (isNaN(cmVal) || cmVal < 0 || cmVal > progCrit.maxMarks) {
          return res.status(400).json({ message: `Criteria mark for '${progCrit.title}' must be between 0 and ${progCrit.maxMarks}` });
        }
        formattedCriteriaMarks.push({
          criterionId: progCrit._id,
          title: progCrit.title,
          marksGiven: cmVal,
        });
        calculatedTotal += cmVal;
      }
      marks = calculatedTotal;
    } else {
      if (marksGiven === undefined || marksGiven === null) {
        return res.status(400).json({ message: "Marks must be provided." });
      }
      
      if (typeof marksGiven !== "number" && typeof marksGiven !== "string") {
        return res.status(400).json({ message: "Invalid marks format. Must be a number." });
      }
      
      if (typeof marksGiven === "string" && marksGiven.trim() === "") {
        return res.status(400).json({ message: "Marks cannot be empty." });
      }

      marks = Number(marksGiven);
      if (isNaN(marks) || marks < 0 || marks > program.maxMarks) {
        return res.status(400).json({ 
          message: `Marks must be between 0 and ${program.maxMarks}` 
        });
      }
    }

    const participant = await Participant.findById(participantId);
    if (!participant) {
      return res.status(404).json({ message: "Participant not found" });
    }
    if (
      participant.registrationStatus === "pending" ||
      participant.registrationStatus === "rejected"
    ) {
      return res.status(400).json({
        message: "Cannot submit marks for a participant that is not approved.",
      });
    }
    if (participant.institutionId) {
      const inst = await Institution.findById(participant.institutionId)
        .select("_id isActive deletionStatus")
        .lean();
      if (!inst || !inst.isActive || (inst.deletionStatus && inst.deletionStatus !== "none")) {
        return res.status(409).json({
          message: "Cannot submit marks: participant's institution is inactive or undergoing deletion.",
        });
      }
    }
    if (!participant.programs.some(p => p.toString() === programId.toString())) {
      return res.status(400).json({ 
        message: "This participant is not registered for this program." 
      });
    }

    // ── SECURITY PATCH: IDOR / Broken Access Control Fix ─────────────────────────
    // Verify the requesting judge is actually assigned to this specific program
    // via a JudgeGroup. Without this check, any authenticated judge could submit
    // marks for programs they have no business scoring (IDOR vulnerability).
    const assignedGroup = await JudgeGroup.findOne({
      judges: judgeId,
      assignedPrograms: programId,
    });

    if (!assignedGroup) {
      return res.status(403).json({
        message: "Unauthorized: You are not assigned to judge this program.",
      });
    }
    // ─────────────────────────────────────────────────────────────────────────────

    // ── SECURITY PATCH: Strictly One Submission Per Judge Per Participant ──────
    // Use JudgeMark.create() which relies on the MongoDB unique compound index 
    // to atomically guarantee that no duplicate records can be created, even 
    // during concurrent race conditions. Second submissions are rejected entirely.
    let markEntry;
    try {
      const createData = {
        judgeId,
        programId,
        participantId,
        marksGiven: marks,
      };
      if (formattedCriteriaMarks.length > 0) {
        createData.criteriaMarks = formattedCriteriaMarks;
      }
      markEntry = await JudgeMark.create(createData);
    } catch (dbError) {
      if (dbError.code === 11000) {
        return res.status(409).json({
          message: "Conflict: You have already submitted marks for this participant.",
        });
      }
      throw dbError; // Re-throw other errors to the main catch block
    }
    // ─────────────────────────────────────────────────────────────────────────────

    // Populate for the SSE broadcast so the admin table can immediately render
    // judge name and participant details without a separate fetch.
    const populated = await JudgeMark.findById(markEntry._id)
      .populate({ path: "participantId", select: "name chestNumber teamId", populate: { path: "teamId", select: "name" } })
      .populate("judgeId", "name");

    // Program metadata for the admin toast notification was already fetched above.

    // Build the broadcast payload: the mark data + a _notification block for the toast.
    // The underscore prefix signals to the frontend that this field is UI-only metadata.
    const broadcastPayload = {
      ...populated.toObject(),
      _notification: {
        judgeName: populated.judgeId?.name || "A Judge",
        programName: program?.name || "a program",
        language: program?.language || "",
      },
    };

    // Broadcast to all admin SSE clients watching this program.
    sseManager.broadcast(programId, broadcastPayload);

    // ── Conversation group: auto-mirror mark to ALL group members ──────────────
    // If this participant is the primary of a conversation group, upsert the
    // exact same mark for ALL other members so everyone's score stays in sync.
    const group = await ConversationPair.findOne({
      programId,
      participants: participantId,
    });
    
    if (group && group.participants && group.participants.length > 1) {
      const otherMemberIds = group.participants.filter(
        id => id.toString() !== participantId.toString()
      );
      
      const mirrorUpdate = { marksGiven: marks, status: "pending" };
      if (formattedCriteriaMarks.length > 0) {
        mirrorUpdate.criteriaMarks = formattedCriteriaMarks;
      }

      const mirroringPromises = otherMemberIds.map(async (memberId) => {
        // Safely update partner mark only if it is not already 'approved'
        const updated = await JudgeMark.findOneAndUpdate(
          { judgeId, programId, participantId: memberId, status: { $ne: "approved" } },
          mirrorUpdate,
          { new: true }
        );
        
        // If no document was updated, it either doesn't exist, or it is protected (approved).
        if (!updated) {
          const existing = await JudgeMark.findOne({ judgeId, programId, participantId: memberId });
          if (!existing) {
            // It really doesn't exist, safely create it.
            try {
              await JudgeMark.create({ judgeId, programId, participantId: memberId, ...mirrorUpdate });
            } catch (err) {
              if (err.code !== 11000) throw err; // Ignore if created by a concurrent request
            }
          }
        }
      });
      
      await Promise.all(mirroringPromises);
    }

    res.json(markEntry);
  } catch (error) {
    sendError(res, 400, "Error submitting mark", error);
  }
};

// @desc    Submit batch marks for multiple participants in a program (Judge)
// @route   POST /api/marks/batch
// @access  Judge / Admin
const submitBatchMarks = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { programId, marks } = req.body;

    // Security: Forced to use authenticated user ID
    const judgeId = req.user.id;

    if (!programId) {
      return res.status(400).json({ message: "programId is required." });
    }

    if (!mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ message: "Invalid programId format." });
    }

    if (!marks || !Array.isArray(marks) || marks.length === 0) {
      return res.status(400).json({ message: "marks array must be provided and cannot be empty." });
    }

    const program = await Program.findById(programId).select("name language maxMarks isConversation criteria criteriaEnabled");
    if (!program) {
      return res.status(404).json({ message: "Program not found." });
    }

    // Authorization check: Verify judge is assigned to program (unless admin)
    if (req.user.role === "judge") {
      const assignedGroup = await JudgeGroup.findOne({
        judges: judgeId,
        assignedPrograms: programId,
      });

      if (!assignedGroup) {
        return res.status(403).json({
          message: "Unauthorized: You are not assigned to judge this program.",
        });
      }
    }

    // ── BACKEND GUARD: Prevent duplicate program-level submission ─────────────
    // A judge submits marks for ALL participants in one batch. Once any mark
    // exists for this judge + program, the entire evaluation is considered
    // complete and no further submission is allowed — even via API bypass.
    if (req.user.role === "judge") {
      const existingSubmission = await JudgeMark.exists({ judgeId, programId });
      if (existingSubmission) {
        return res.status(409).json({
          message: "You have already submitted marks for this program. Duplicate submission is not allowed.",
        });
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    const hasCriteria = Boolean(program.criteriaEnabled && program.criteria && program.criteria.length > 0);

    // Deduplicate candidate marks in payload (keep latest if duplicate in array)
    const marksByParticipant = new Map();
    for (const item of marks) {
      if (!item.participantId || !mongoose.Types.ObjectId.isValid(item.participantId)) {
        return res.status(400).json({ message: "Invalid participantId format in batch payload." });
      }

      let numMark = 0;
      let formattedCriteriaMarks = [];

      if (hasCriteria) {
        if (!item.criteriaMarks || !Array.isArray(item.criteriaMarks)) {
          return res.status(400).json({ message: `Criteria marks missing for participant ${item.participantId}` });
        }
        let calculatedTotal = 0;
        for (const progCrit of program.criteria) {
          const userCritMark = item.criteriaMarks.find(
            cm => cm.criterionId && cm.criterionId.toString() === progCrit._id.toString()
          );
          if (!userCritMark || userCritMark.marksGiven === undefined || userCritMark.marksGiven === null) {
            return res.status(400).json({ message: `Criteria mark for '${progCrit.title}' missing for participant ${item.participantId}` });
          }
          const cmVal = Number(userCritMark.marksGiven);
          if (isNaN(cmVal) || cmVal < 0 || cmVal > progCrit.maxMarks) {
            return res.status(400).json({ message: `Criteria mark for '${progCrit.title}' must be between 0 and ${progCrit.maxMarks}` });
          }
          formattedCriteriaMarks.push({
            criterionId: progCrit._id,
            title: progCrit.title,
            marksGiven: cmVal,
          });
          calculatedTotal += cmVal;
        }
        numMark = calculatedTotal;
      } else {
        if (item.marksGiven === undefined || item.marksGiven === null) {
          return res.status(400).json({ message: `Marks missing for participant ${item.participantId}` });
        }

        numMark = Number(item.marksGiven);
        if (isNaN(numMark) || numMark < 0 || numMark > program.maxMarks) {
          return res.status(400).json({
            message: `Marks must be a number between 0 and ${program.maxMarks}`,
          });
        }
      }

      marksByParticipant.set(item.participantId.toString(), {
        marksGiven: numMark,
        criteriaMarks: formattedCriteriaMarks,
      });
    }

    const participantIds = Array.from(marksByParticipant.keys());

    // Verify all participants exist, are official (approved), and belong to this program
    const participants = await Participant.find({
      ...Participant.OFFICIAL_FILTER,
      _id: { $in: participantIds },
      programs: programId,
    }).select("_id name chestNumber teamId institutionId");

    if (participants.length !== participantIds.length) {
      return res.status(400).json({
        message: "One or more participants are invalid or not registered for this program.",
      });
    }

    const instIds = Array.from(
      new Set(participants.map((p) => p.institutionId?.toString()).filter(Boolean))
    );
    if (instIds.length > 0) {
      const instDocs = await Institution.find({ _id: { $in: instIds } })
        .select("_id isActive deletionStatus")
        .lean();
      if (
        instDocs.length !== instIds.length ||
        instDocs.some((i) => !i.isActive || (i.deletionStatus && i.deletionStatus !== "none"))
      ) {
        return res.status(409).json({
          message: "Cannot submit batch marks: one or more participants belong to an inactive or deleting institution.",
        });
      }
    }

    let savedCount = 0;
    let skippedCount = 0;

    await session.withTransaction(async () => {
      // 1. Fetch existing marks to safely identify approved ones
      const existingMarks = await JudgeMark.find({
        judgeId,
        programId
      }).session(session);

      const approvedParticipantIds = new Set(
        existingMarks
          .filter(m => m.status === "approved")
          .map(m => m.participantId.toString())
      );

      const bulkOps = [];
      
      for (const [pId, markData] of marksByParticipant.entries()) {
        // Protect approved marks from being overwritten
        if (approvedParticipantIds.has(pId)) {
          skippedCount++;
          continue;
        }

        const setObj = {
          marksGiven: markData.marksGiven,
          submitted: true,
          status: "pending",
        };
        if (markData.criteriaMarks && markData.criteriaMarks.length > 0) {
          setObj.criteriaMarks = markData.criteriaMarks;
        }
        bulkOps.push({
          updateOne: {
            filter: { judgeId, programId, participantId: pId },
            update: { $set: setObj },
            upsert: true,
          },
        });
      }

      if (bulkOps.length > 0) {
        const bulkRes = await JudgeMark.bulkWrite(bulkOps, { session });
        savedCount = (bulkRes.upsertedCount || 0) + (bulkRes.modifiedCount || 0) + (bulkRes.matchedCount || 0);
      }

      // Handle Group Program auto-mirroring if isConversation === true
      if (program.isConversation) {
        for (const pId of participantIds) {
          const markData = marksByParticipant.get(pId);
          const group = await ConversationPair.findOne({
            programId,
            participants: pId,
          }).session(session);

          if (group && group.participants && group.participants.length > 1) {
            const otherMemberIds = group.participants.filter(
              id => id.toString() !== pId
            );

            const mirrorSet = { marksGiven: markData.marksGiven, submitted: true, status: "pending" };
            if (markData.criteriaMarks && markData.criteriaMarks.length > 0) {
              mirrorSet.criteriaMarks = markData.criteriaMarks;
            }

            const mirrorOps = [];
            for (const memberId of otherMemberIds) {
              // Protect mirrored marks if they are already approved
              if (approvedParticipantIds.has(memberId.toString())) {
                continue;
              }

              mirrorOps.push({
                updateOne: {
                  filter: { judgeId, programId, participantId: memberId },
                  update: { $set: mirrorSet },
                  upsert: true,
                },
              });
            }

            if (mirrorOps.length > 0) {
              await JudgeMark.bulkWrite(mirrorOps, { session });
            }
          }
        }
      }
    });

    const judge = await Judge.findById(judgeId).select("name");
    const broadcastPayload = {
      programId,
      judgeId,
      judgeName: judge?.name || "A Judge",
      programName: program.name,
      savedCount,
      _notification: {
        judgeName: judge?.name || "A Judge",
        programName: program.name,
        language: program.language || "",
      },
    };

    // Broadcast SSE update
    sseManager.broadcast(programId, broadcastPayload);

    res.json({
      success: true,
      savedCount,
      skippedCount,
      message: `Successfully submitted marks for ${savedCount} participant(s).` + (skippedCount > 0 ? ` Skipped ${skippedCount} already approved mark(s).` : ''),
    });
  } catch (error) {
    sendError(res, 400, "Error submitting batch marks", error);
  } finally {
    await session.endSession();
  }
};


// @desc    Get marks for a program (Admin/Judge)
// @route   GET /api/marks/:programId
const getMarksByProgram = async (req, res) => {
  try {
    const { programId } = req.params;

    // ── SECURITY PATCH: IDOR / Broken Access Control Fix ─────────────────────────
    if (req.user && req.user.role === "judge") {
      const assignedGroup = await JudgeGroup.findOne({
        judges: req.user.id,
        assignedPrograms: programId,
      });

      if (!assignedGroup) {
        return res.status(403).json({
          message: "Unauthorized: You are not assigned to view marks for this program.",
        });
      }
    }
    // ─────────────────────────────────────────────────────────────────────────────

    // 1. Get all submitted marks for this program
    const marks = await JudgeMark.find({ programId })
      .populate({
        path: "participantId",
        select: "name chestNumber teamId",
        populate: {
          path: "teamId",
          select: "name",
        },
      })
      .populate("judgeId", "name");

    // 2. Identify all assigned judges for this program (via JudgeGroups)
    const judgeGroups = await JudgeGroup.find({ assignedPrograms: programId }).populate("judges", "name");
    
    // Create a unique set of assigned judges
    const assignedJudgesMap = {}; // { id: name }
    judgeGroups.forEach(group => {
      if (group.judges && group.judges.length > 0) {
        group.judges.forEach(j => {
          assignedJudgesMap[j._id.toString()] = { 
            _id: j._id, 
            name: j.name || "Unknown Judge" 
          };
        });
      }
    });

    const assignedJudges = Object.values(assignedJudgesMap);

    res.json({
      marks,
      assignedJudges
    });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve marks", error);
  }
};

// Helper function to calculate grade, percentage, and gradePoints for a score
const calculateGradeForScore = (program, currentScore, judgeCount) => {
  let percentage = null;
  let grade = null;
  let gradePoints = 0;

  if (program.gradeSystemEnabled && program.gradeRules && program.gradeRules.length > 0) {
    const maxMarksPerJudge = program.maxMarks || 100;
    const totalMaxPossible = judgeCount * maxMarksPerJudge;

    if (totalMaxPossible > 0) {
      percentage = parseFloat(((currentScore / totalMaxPossible) * 100).toFixed(4));
      const rule = program.gradeRules.find(
        (r) => percentage >= r.minPercentage && (r.maxPercentage == null || percentage <= r.maxPercentage)
      );
      if (rule) {
        grade = rule.gradeName || rule.grade || null;
        gradePoints = rule.gradePoints !== undefined ? rule.gradePoints : (rule.points || 0);
      }
    }
  }

  return { percentage, grade, gradePoints };
};

// Helper function to recalculate ProgramResult, Participant.totalScore, and Team.totalScore
const recalculateProgramScoresInternal = async (programId, session = null, options = {}) => {
  const { force = false } = options;

  // Fallback wrapper: if caller did not provide a session, wrap in a transaction session
  if (!session) {
    return await withRetryTransaction("recalculateProgramScoresInternal", async (createdSession) => {
      return await recalculateProgramScoresInternal(programId, createdSession, options);
    });
  }

  const programQuery = Program.findById(programId);
  if (session) programQuery.session(session);
  const program = await programQuery;
  if (!program) throw new Error("PROGRAM_NOT_FOUND");

  const resultsExistQuery = ProgramResult.exists({ programId });
  if (session) resultsExistQuery.session(session);
  const resultsExist = await resultsExistQuery;

  const isFinalCalculation = Boolean(force || program.status === "completed");

  // If not a final calculation, grade system is not enabled, and no results exist,
  // there are no positions to finalize and no grade bonus to calculate.
  if (!isFinalCalculation && !program.gradeSystemEnabled && !resultsExist) {
    return { participantsUpdated: 0, teamsUpdated: 0, resultsAwarded: 0 };
  }

  // 1. Get all APPROVED marks for this program
  const marksQuery = JudgeMark.find({ programId, status: "approved" });
  if (session) marksQuery.session(session);
  const marks = await marksQuery;

  // If no approved marks exist, clean up any previous results and recalculate affected totals
  if (marks.length === 0) {
    if (resultsExist) {
      await ProgramResult.deleteMany({ programId }, session ? { session } : {});

      const allProgramParticipantsQuery = Participant.find({ programs: programId }).select("_id teamId");
      if (session) allProgramParticipantsQuery.session(session);
      const allProgramParticipants = await allProgramParticipantsQuery;

      const affectedParticipantIds = new Set(allProgramParticipants.map(p => p._id.toString()));
      if (program.isConversation) {
        const pairsForAffectedQuery = ConversationPair.find({ programId });
        if (session) pairsForAffectedQuery.session(session);
        const pairsForAffected = await pairsForAffectedQuery;
        pairsForAffected.forEach(pair => pair.participants.forEach(p => affectedParticipantIds.add(p.toString())));
      }

      const affectedTeamIds = new Set();
      for (const partId of affectedParticipantIds) {
        const resQuery = ProgramResult.find({
          $or: [{ participantId: partId }, { participantIds: partId }]
        });
        if (session) resQuery.session(session);
        const allResults = await resQuery;

        const totalCombinedScore = allResults.reduce(
          (sum, r) => sum + (r.positionPoints || 0) + (r.gradePoints || 0),
          0,
        );

        const updatePartQuery = Participant.findByIdAndUpdate(
          partId,
          { totalScore: totalCombinedScore },
          { new: true, ...(session ? { session } : {}) }
        );
        const updatedParticipant = await updatePartQuery;
        if (updatedParticipant && updatedParticipant.teamId) {
          affectedTeamIds.add(updatedParticipant.teamId.toString());
        }
      }

      for (const teamId of affectedTeamIds) {
        if (!teamId) continue;
        const teamResQuery = ProgramResult.find({ teamId });
        if (session) teamResQuery.session(session);
        const teamResults = await teamResQuery;

        const teamTotalScore = teamResults.reduce(
          (sum, r) => sum + (r.positionPoints || 0) + (r.gradePoints || 0),
          0,
        );
        await Team.findByIdAndUpdate(teamId, { totalScore: teamTotalScore }, session ? { session } : {});
      }

      return {
        participantsUpdated: affectedParticipantIds.size,
        teamsUpdated: affectedTeamIds.size,
        resultsAwarded: 0,
      };
    }

    return { participantsUpdated: 0, teamsUpdated: 0, resultsAwarded: 0 };
  }

  // 2. Fetch ConversationPairs if isConversation === true
  let pairs = [];
  if (program.isConversation) {
    const pairsQuery = ConversationPair.find({ programId });
    if (session) pairsQuery.session(session);
    pairs = await pairsQuery;
  }

  // 3. Aggregate marks for each participant or conversation pair unit in THIS program.
  //    Also track per-participant judge count so we can compute max possible marks
  //    for the percentage calculation (totalMarks / (judgeCount * maxMarksPerJudge) * 100).
  const programScores = {};       // { participantId: totalMarksObtained }
  const programJudgeCounts = {};  // { participantId: Set<judgeId> }

  if (program.isConversation && pairs.length > 0) {
    const pIdToPrimary = {};
    pairs.forEach(pair => {
      const primStr = pair.primaryParticipantId.toString();
      pair.participants.forEach(p => {
        pIdToPrimary[p.toString()] = primStr;
      });
    });

    const judgePairScores = {};
    marks.forEach((mark) => {
      const jId = mark.judgeId.toString();
      const rawPId = mark.participantId.toString();
      const primId = pIdToPrimary[rawPId] || rawPId;
      const key = `${jId}_${primId}`;
      judgePairScores[key] = mark.marksGiven || 0;
      if (!programJudgeCounts[primId]) programJudgeCounts[primId] = new Set();
      programJudgeCounts[primId].add(jId);
    });

    Object.entries(judgePairScores).forEach(([key, score]) => {
      const [, primId] = key.split('_');
      programScores[primId] = (programScores[primId] || 0) + score;
    });
  } else {
    marks.forEach((mark) => {
      const pId = mark.participantId.toString();
      const jId = mark.judgeId.toString();
      if (!programScores[pId]) programScores[pId] = 0;
      programScores[pId] += mark.marksGiven || 0;
      if (!programJudgeCounts[pId]) programJudgeCounts[pId] = new Set();
      programJudgeCounts[pId].add(jId);
    });
  }

  // 4. Sort participants by total marks in descending order (numeric sort)
  const sortedParticipants = Object.keys(programScores).sort(
    (a, b) => programScores[b] - programScores[a],
  );

  // 5. Fetch Points Settings
  const settingsQuery = Setting.findOne();
  if (session) settingsQuery.session(session);
  let settings = await settingsQuery;
  if (!settings) {
    settings = {
      firstPlacePoints: 5,
      secondPlacePoints: 3,
      thirdPlacePoints: 1,
    };
  }

  // 6. Assign Positions, Points, and Grade Data (Handling exact ties with Dense Ranking)
  const awards = [];
  let currentPosition = 1;
  let rankPoints = settings.firstPlacePoints;

  for (let i = 0; i < sortedParticipants.length; i++) {
    const pId = sortedParticipants[i];
    const currentScore = programScores[pId];

    if (i > 0) {
      const prevPId = sortedParticipants[i - 1];
      if (currentScore < programScores[prevPId]) {
        currentPosition++; // Dense rank (e.g., 1, 1, 2, 3)
      }
    }

    // Position points are awarded ONLY during final calculation (Verify & Calculate or completed program)
    if (isFinalCalculation) {
      const positionCount = program.positionCount || 3;
      if (currentPosition === 1 && positionCount >= 1) rankPoints = settings.firstPlacePoints;
      else if (currentPosition === 2 && positionCount >= 2) rankPoints = settings.secondPlacePoints;
      else if (currentPosition === 3 && positionCount >= 3) rankPoints = settings.thirdPlacePoints;
      else rankPoints = 0;
    } else {
      rankPoints = 0;
    }

    // Grade calculation (only when gradeSystemEnabled)
    const judgeCount = programJudgeCounts[pId] ? programJudgeCounts[pId].size : 0;
    const { percentage, grade, gradePoints } = calculateGradeForScore(program, currentScore, judgeCount);

    // Award if participant earned position points OR (if grade system enabled) earned grade points or a grade
    const shouldAward = isFinalCalculation
      ? (program.gradeSystemEnabled ? (rankPoints > 0 || gradePoints > 0 || grade !== null) : (rankPoints > 0))
      : (program.gradeSystemEnabled && (gradePoints > 0 || grade !== null));

    if (shouldAward) {
      awards.push({
        programId,
        participantId: pId,
        position: isFinalCalculation ? currentPosition : null,
        positionPoints: rankPoints,
        percentage,
        grade,
        gradePoints,
      });
    }
  }

  const partsQuery = Participant.find({ _id: { $in: sortedParticipants } });
  if (session) partsQuery.session(session);
  const participantDocs = await partsQuery;

  const enrichedAwards = awards.map(award => {
    let participantIds = [award.participantId];
    let teamId = null;

    if (program.isConversation) {
      const pair = pairs.find(p => p.primaryParticipantId.toString() === award.participantId.toString());
      if (pair) {
        participantIds = pair.participants.map(p => p.toString());
        teamId = pair.teamId;
      }
    } else {
      const part = participantDocs.find(p => p._id.toString() === award.participantId.toString());
      if (part) {
        teamId = part.teamId;
      }
    }

    return {
      ...award,
      participantIds,
      teamId,
      isConversation: program.isConversation,
    };
  });

  // Calculate & enrich awards in memory BEFORE clearing old records and inserting new ones
  await ProgramResult.deleteMany({ programId }, session ? { session } : {});

  if (enrichedAwards.length > 0) {
    if (session) {
      await ProgramResult.insertMany(enrichedAwards, { session });
    } else {
      await ProgramResult.insertMany(enrichedAwards);
    }
  }

  // 7. Global Recalculation: Update totalScore for all participants in this program & affected IDs
  const allProgramParticipantsQuery = Participant.find({ programs: programId }).select("_id teamId");
  if (session) allProgramParticipantsQuery.session(session);
  const allProgramParticipants = await allProgramParticipantsQuery;

  const affectedParticipantIds = new Set(allProgramParticipants.map(p => p._id.toString()));
  marks.forEach((mark) => affectedParticipantIds.add(mark.participantId.toString()));

  if (program.isConversation) {
    const pairsForAffectedQuery = ConversationPair.find({ programId });
    if (session) pairsForAffectedQuery.session(session);
    const pairsForAffected = await pairsForAffectedQuery;
    pairsForAffected.forEach(pair => pair.participants.forEach(p => affectedParticipantIds.add(p.toString())));
  }

  const affectedTeamIds = new Set();

  for (const partId of affectedParticipantIds) {
    const resQuery = ProgramResult.find({
      $or: [{ participantId: partId }, { participantIds: partId }]
    });
    if (session) resQuery.session(session);
    const allResults = await resQuery;

    // Total score = sum of (positionPoints + gradePoints) across all program results
    const totalCombinedScore = allResults.reduce(
      (sum, r) => sum + (r.positionPoints || 0) + (r.gradePoints || 0),
      0,
    );

    const updatePartQuery = Participant.findByIdAndUpdate(
      partId,
      { totalScore: totalCombinedScore },
      { new: true, ...(session ? { session } : {}) }
    );
    const updatedParticipant = await updatePartQuery;

    if (updatedParticipant && updatedParticipant.teamId) {
      affectedTeamIds.add(updatedParticipant.teamId.toString());
    }
  }

  // 8. Global Recalculation: Update totalScore for each affected team
  for (const teamId of affectedTeamIds) {
    if (!teamId) continue;
    const teamResQuery = ProgramResult.find({ teamId });
    if (session) teamResQuery.session(session);
    const teamResults = await teamResQuery;

    // Team score = sum of (positionPoints + gradePoints) across all results for this team
    const teamTotalScore = teamResults.reduce(
      (sum, r) => sum + (r.positionPoints || 0) + (r.gradePoints || 0),
      0,
    );

    const updateTeamQuery = Team.findByIdAndUpdate(teamId, { totalScore: teamTotalScore }, session ? { session } : {});
    await updateTeamQuery;
  }

  return {
    participantsUpdated: affectedParticipantIds.size,
    teamsUpdated: affectedTeamIds.size,
    resultsAwarded: enrichedAwards.length,
  };
};

// @desc    Calculate Scores and Update Totals (Admin Trigger)
// @route   POST /api/marks/calculate/:programId
const calculateScores = async (req, res) => {
  const { programId } = req.params;

  try {
    let responseData = null;

    await withRetryTransaction("calculateScores", async (session) => {
      const calcRes = await recalculateProgramScoresInternal(programId, session, { force: true });

      // Update program status to completed
      await Program.findByIdAndUpdate(programId, { status: "completed" }, { session });

      // Populate position awards for frontend
      const populatedResults = await ProgramResult.find({ programId })
        .populate({ path: "participantIds", select: "name chestNumber teamId", populate: { path: "teamId", select: "name" } })
        .populate({ path: "participantId", select: "name chestNumber teamId", populate: { path: "teamId", select: "name" } })
        .sort({ position: 1 })
        .session(session);

      responseData = {
        message: "Scores & rankings recalculated successfully",
        participantsUpdated: calcRes.participantsUpdated,
        teamsUpdated: calcRes.teamsUpdated,
        resultsAwarded: calcRes.resultsAwarded,
        positionResults: populatedResults,
      };
    });

    return res.json(responseData);

  } catch (error) {
    if (error.message === "NO_MARKS_FOUND") {
      return res.status(400).json({ message: "No marks found for this program to verify." });
    }
    sendError(res, 500, "Failed to calculate scores", error);
  }
};

// @desc    Recalculate Grade Bonuses for Completed Programs (Admin Trigger)
//          Preserves finalized positions and positionPoints while calculating/updating grades.
// @route   POST /api/marks/recalculate-grades/:programId
// @access  Admin

// Sentinel error types used to communicate validation failures out of withRetryTransaction
// without accidentally committing the transaction or sending multiple responses.
class ValidationError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = statusCode;
  }
}

const recalculateCompletedProgramGrades = async (req, res) => {
  const { programId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(programId)) {
    return res.status(400).json({ message: "Invalid programId format." });
  }

  try {
    // --- FIX C-01: withRetryTransaction callback MUST throw to signal failures.
    // Never call res.json() inside the callback — it returns from the callback
    // without throwing, so withRetryTransaction commits the transaction silently
    // and the outer handler receives null while the response is already sent.
    // All validation failures now throw a ValidationError which is caught below.
    const responseData = await withRetryTransaction("recalculateCompletedProgramGrades", async (session) => {
      const program = await Program.findById(programId).session(session);
      if (!program) {
        throw new Error("PROGRAM_NOT_FOUND");
      }

      if (!program.gradeSystemEnabled || !program.gradeRules || program.gradeRules.length === 0) {
        // FIX C-01: throw instead of return res.json()
        throw new ValidationError(400, "Grade system is not enabled or has no grade rules configured for this program.");
      }

      // 1. Get all APPROVED marks for this program
      const marks = await JudgeMark.find({ programId, status: "approved" }).session(session);
      if (marks.length === 0) {
        throw new Error("NO_APPROVED_MARKS");
      }

      // 2. Fetch ConversationPairs if isConversation === true
      let pairs = [];
      if (program.isConversation) {
        pairs = await ConversationPair.find({ programId }).session(session);
      }

      // 3. Aggregate marks and judge counts for each participant or pair primary
      const programScores = {};       // { participantId: totalMarksObtained }
      const programJudgeCounts = {};  // { participantId: Set<judgeId> }

      if (program.isConversation && pairs.length > 0) {
        const pIdToPrimary = {};
        pairs.forEach((pair) => {
          const primStr = pair.primaryParticipantId.toString();
          pair.participants.forEach((p) => {
            pIdToPrimary[p.toString()] = primStr;
          });
        });

        const judgePairScores = {};
        marks.forEach((mark) => {
          const jId = mark.judgeId.toString();
          const rawPId = mark.participantId.toString();
          const primId = pIdToPrimary[rawPId] || rawPId;
          const key = `${jId}_${primId}`;
          judgePairScores[key] = mark.marksGiven || 0;
          if (!programJudgeCounts[primId]) programJudgeCounts[primId] = new Set();
          programJudgeCounts[primId].add(jId);
        });

        Object.entries(judgePairScores).forEach(([key, score]) => {
          const [, primId] = key.split("_");
          programScores[primId] = (programScores[primId] || 0) + score;
        });
      } else {
        marks.forEach((mark) => {
          const pId = mark.participantId.toString();
          const jId = mark.judgeId.toString();
          if (!programScores[pId]) programScores[pId] = 0;
          programScores[pId] += mark.marksGiven || 0;
          if (!programJudgeCounts[pId]) programJudgeCounts[pId] = new Set();
          programJudgeCounts[pId].add(jId);
        });
      }

      // 4. Calculate grade for each participant/unit using the existing formula
      const gradesByUnitId = {};
      Object.entries(programScores).forEach(([unitId, currentScore]) => {
        const judgeCount = programJudgeCounts[unitId] ? programJudgeCounts[unitId].size : 0;
        gradesByUnitId[unitId] = calculateGradeForScore(program, currentScore, judgeCount);
      });

      // 5. Fetch existing ProgramResults for this program and update grade fields
      //    using bulkWrite (FIX P-03: replace sequential .save() calls with one batch write).
      const existingResults = await ProgramResult.find({ programId }).lean().session(session);

      const handledUnitIds = new Set();
      let updatedCount = 0;
      let insertedCount = 0;

      // Build bulkWrite ops for grade updates — PRESERVE position, positionPoints, all other fields
      const gradeUpdateOps = [];

      for (const resDoc of existingResults) {
        const primaryIdStr = (resDoc.participantId || (resDoc.participantIds && resDoc.participantIds[0]))?.toString();
        if (primaryIdStr) {
          handledUnitIds.add(primaryIdStr);
        }
        if (resDoc.participantIds && resDoc.participantIds.length > 0) {
          resDoc.participantIds.forEach((id) => handledUnitIds.add(id.toString()));
        }

        let gradeData = null;
        if (primaryIdStr && gradesByUnitId[primaryIdStr]) {
          gradeData = gradesByUnitId[primaryIdStr];
        } else if (resDoc.participantIds && resDoc.participantIds.length > 0) {
          for (const pid of resDoc.participantIds) {
            const pStr = pid.toString();
            if (gradesByUnitId[pStr]) {
              gradeData = gradesByUnitId[pStr];
              break;
            }
          }
        }
        if (!gradeData) {
          gradeData = { percentage: null, grade: null, gradePoints: 0 };
        }

        // $set only grade-related fields; position/positionPoints/participantIds/teamId untouched
        gradeUpdateOps.push({
          updateOne: {
            filter: { _id: resDoc._id },
            update: { $set: { percentage: gradeData.percentage, grade: gradeData.grade, gradePoints: gradeData.gradePoints } },
          },
        });
        updatedCount++;
      }

      if (gradeUpdateOps.length > 0) {
        await ProgramResult.bulkWrite(gradeUpdateOps, { session });
      }

      // 6. Handle participants/pairs who earned gradePoints > 0 or a grade, but had no existing ProgramResult
      // (e.g. 4th place finish not previously awarded position points)
      const allScoredUnitIds = Object.keys(gradesByUnitId);
      const missingUnitIds = allScoredUnitIds.filter((id) => !handledUnitIds.has(id));

      if (missingUnitIds.length > 0) {
        const missingPartDocs = await Participant.find({ _id: { $in: missingUnitIds } })
          .select("_id teamId")
          .lean()
          .session(session);

        const newResultDocs = [];
        for (const unitId of missingUnitIds) {
          const gradeData = gradesByUnitId[unitId];
          if (!gradeData || (gradeData.gradePoints === 0 && gradeData.grade === null)) {
            continue;
          }

          let participantIds = [unitId];
          let teamId = null;

          if (program.isConversation) {
            const pair = pairs.find((p) => p.primaryParticipantId.toString() === unitId);
            if (pair) {
              participantIds = pair.participants.map((p) => p.toString());
              teamId = pair.teamId;
            }
          } else {
            const part = missingPartDocs.find((p) => p._id.toString() === unitId);
            if (part) {
              teamId = part.teamId;
            }
          }

          newResultDocs.push({
            programId,
            participantId: unitId,
            participantIds,
            teamId,
            isConversation: program.isConversation,
            position: null,
            positionPoints: 0,
            percentage: gradeData.percentage,
            grade: gradeData.grade,
            gradePoints: gradeData.gradePoints,
          });
        }

        if (newResultDocs.length > 0) {
          await ProgramResult.create(newResultDocs, { session, ordered: true });
          insertedCount = newResultDocs.length;
        }
      }

      // 7. Global Recalculation: collect all affected participant IDs
      const allProgramParticipants = await Participant.find({ programs: programId })
        .select("_id teamId")
        .lean()
        .session(session);
      const affectedParticipantIds = new Set(allProgramParticipants.map((p) => p._id.toString()));
      marks.forEach((m) => affectedParticipantIds.add(m.participantId.toString()));

      if (program.isConversation) {
        pairs.forEach((pair) => pair.participants.forEach((p) => affectedParticipantIds.add(p.toString())));
      }

      const affectedParticipantArr = [...affectedParticipantIds];

      // FIX P-01: Replace N+1 per-participant queries with a single $in fetch + in-memory aggregation + bulkWrite.
      // Pre-fetch ALL ProgramResult records for all affected participants in ONE query.
      const allParticipantResults = await ProgramResult.find({
        $or: [
          { participantId: { $in: affectedParticipantArr } },
          { participantIds: { $in: affectedParticipantArr } },
        ],
      })
        .select("participantId participantIds positionPoints gradePoints")
        .lean()
        .session(session);

      // Build per-participant totals in memory — O(R) where R = total result rows
      const participantTotalsMap = new Map();
      for (const id of affectedParticipantArr) participantTotalsMap.set(id, 0);

      for (const result of allParticipantResults) {
        const pts = (result.positionPoints || 0) + (result.gradePoints || 0);
        // FIX 1: Deduplicate participant IDs within each result document using a Set.
        // This ensures a participant appearing in both participantId and participantIds
        // receives points for this result exactly once (preventing double counting).
        const docParticipantIds = new Set();
        if (result.participantId) {
          docParticipantIds.add(result.participantId.toString());
        }
        if (result.participantIds && Array.isArray(result.participantIds)) {
          for (const pid of result.participantIds) {
            if (pid) docParticipantIds.add(pid.toString());
          }
        }

        for (const pidStr of docParticipantIds) {
          if (participantTotalsMap.has(pidStr)) {
            participantTotalsMap.set(pidStr, participantTotalsMap.get(pidStr) + pts);
          }
        }
      }

      // Single bulkWrite for all participant totalScore updates
      const participantBulkOps = affectedParticipantArr.map((id) => ({
        updateOne: {
          filter: { _id: id },
          update: { $set: { totalScore: participantTotalsMap.get(id) || 0 } },
        },
      }));
      if (participantBulkOps.length > 0) {
        await Participant.bulkWrite(participantBulkOps, { session });
      }

      // Collect affected team IDs from the participant docs fetched above
      const affectedTeamIds = new Set();
      for (const p of allProgramParticipants) {
        if (p.teamId) affectedTeamIds.add(p.teamId.toString());
      }
      // Also capture teamIds from marks (participants found via mark records may not be in programs array)
      const extraPartIds = [...affectedParticipantIds].filter(
        (id) => !allProgramParticipants.find((p) => p._id.toString() === id)
      );
      if (extraPartIds.length > 0) {
        const extraParts = await Participant.find({ _id: { $in: extraPartIds } })
          .select("_id teamId")
          .lean()
          .session(session);
        extraParts.forEach((p) => { if (p.teamId) affectedTeamIds.add(p.teamId.toString()); });
      }

      // FIX P-02: Replace N+1 per-team queries with a single $in fetch + in-memory aggregation + bulkWrite.
      // Pre-fetch ALL ProgramResult records for all affected teams in ONE query.
      const affectedTeamArr = [...affectedTeamIds];
      const teamTotalsMap = new Map();
      for (const tid of affectedTeamArr) teamTotalsMap.set(tid, 0);

      if (affectedTeamArr.length > 0) {
        // Fetch all team results; for conversation programs each result has one teamId — award counted once per result row.
        const allTeamResults = await ProgramResult.find({ teamId: { $in: affectedTeamArr } })
          .select("teamId positionPoints gradePoints")
          .lean()
          .session(session);

        for (const result of allTeamResults) {
          const tid = result.teamId ? result.teamId.toString() : null;
          if (tid && teamTotalsMap.has(tid)) {
            teamTotalsMap.set(tid, teamTotalsMap.get(tid) + (result.positionPoints || 0) + (result.gradePoints || 0));
          }
        }

        const teamBulkOps = affectedTeamArr.map((tid) => ({
          updateOne: {
            filter: { _id: tid },
            update: { $set: { totalScore: teamTotalsMap.get(tid) || 0 } },
          },
        }));
        await Team.bulkWrite(teamBulkOps, { session });
      }

      // 8. Return minimal response data — FIX S-01: do NOT populate full participant documents.
      //    Return only counts and identifiers; frontend uses invalidation hooks to refresh data.
      return {
        success: true,
        message: "Grade bonuses recalculated successfully while preserving finalized positions.",
        updatedResults: updatedCount,
        newGradeResults: insertedCount,
        participantsUpdated: affectedParticipantIds.size,
        teamsUpdated: affectedTeamIds.size,
        programId,
      };
    });

    // withRetryTransaction now returns the callback's return value directly
    return res.json(responseData);

  } catch (error) {
    // FIX C-01: ValidationError thrown inside the callback propagates cleanly here
    if (error instanceof ValidationError) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (error.message === "PROGRAM_NOT_FOUND") {
      return res.status(404).json({ message: "Program not found." });
    }
    if (error.message === "NO_APPROVED_MARKS") {
      return res.status(400).json({ message: "No approved marks found for this program." });
    }
    sendError(res, 500, "Failed to recalculate program grades", error);
  }
};

// @desc    Export Marks & Ranks to Google Sheets
// @route   POST /api/marks/export-sheets/:programId
const exportToGoogleSheets = async (req, res) => {
  try {
    const { programId } = req.params;

    // 1. Get Program Details
    const program = await Program.findById(programId).populate('groupId', 'name');
    if (!program) return res.status(404).json({ message: "Program not found" });

    // 2. Get all marks for this program
    const marks = await JudgeMark.find({ programId })
      .populate({
        path: "participantId",
        select: "name chestNumber teamId",
        populate: { path: "teamId", select: "name" },
      })
      .populate("judgeId", "name");

    if (marks.length === 0) {
      return res.status(400).json({ message: "No marks found to export." });
    }

    // 3. Identify all assigned judges for this program (via JudgeGroups)
    const judgeGroups = await JudgeGroup.find({ assignedPrograms: programId }).populate("judges", "name");
    
    // Create a unique set of assigned judges
    const assignedJudgesMap = {}; // { id: name }
    judgeGroups.forEach(group => {
      if (group.judges && group.judges.length > 0) {
        group.judges.forEach(j => {
          assignedJudgesMap[j._id.toString()] = j.name || "Unknown Judge";
        });
      }
    });

    const judgesList = Object.values(assignedJudgesMap); // All judge names for headers
    const judgeIdsList = Object.keys(assignedJudgesMap); // All judge IDs to map marks

    // 4. Aggregate marks for each participant
    const participantMap = {};
    
    marks.forEach((m) => {
      const pId = m.participantId?._id?.toString();
      const jId = m.judgeId?._id?.toString();

      if (!pId) return;

      if (!participantMap[pId]) {
        participantMap[pId] = {
          participant: m.participantId,
          totalScore: 0,
          judgeMarks: {}, // { "judgeId": mark }
        };
      }
      
      if (jId) {
        // Store mark by ID for precise matching
        participantMap[pId].judgeMarks[jId] = m.marksGiven || 0;
        participantMap[pId].totalScore += m.marksGiven || 0;
      }
    });

    // 5. Sort and Rank (Dense Ranking)
    const sortedParticipants = Object.values(participantMap).sort(
      (a, b) => b.totalScore - a.totalScore
    );

    let currentRank = 1;
    for (let i = 0; i < sortedParticipants.length; i++) {
        if (i > 0 && sortedParticipants[i].totalScore < sortedParticipants[i-1].totalScore) {
            currentRank++;
        }
        sortedParticipants[i].rank = currentRank;
    }

    // 6. Format Data for Google Sheets
    // Headers: [SI No, Name, Chest, Team, Judge1, Judge2..., Total, Rank]
    const headers = [
        "SI No", 
        "Participant Name", 
        "Chest No", 
        "Team", 
        ...judgesList, 
        "Total Marks", 
        "Rank"
    ];
    const sheetData = [headers];

    // Helper to prevent formula injection in Google Sheets
    const sanitizeForSheets = (val) => {
        if (typeof val === 'string' && /^[=+\-@]/.test(val)) {
            return "'" + val;
        }
        return val;
    };

    // Rows
    sortedParticipants.forEach((item, index) => {
        const row = [
            index + 1,
            sanitizeForSheets(item.participant?.name || "N/A"),
            sanitizeForSheets(item.participant?.chestNumber || "N/A"),
            sanitizeForSheets(item.participant?.teamId?.name || "N/A"),
        ];

        // Add each assigned judge's mark
        judgeIdsList.forEach(jId => {
            row.push(item.judgeMarks[jId] || 0);
        });

        row.push(item.totalScore);
        row.push(item.rank);
        
        sheetData.push(row);
    });

    // 7. Update Google Sheets
    const sheetId = process.env.GOOGLE_SHEET_ID;
    if (!sheetId) throw new Error("GOOGLE_SHEET_ID not configured in .env");

    const groupName = program.groupId ? program.groupId.name : 'General';
    const tabName = `${program.name} - ${groupName}`;
    await updateGoogleSheet(sheetId, tabName, sheetData);

    res.json({ message: `Successfully exported to Google Sheet tab: ${tabName}` });
  } catch (error) {
    sendError(res, 500, "Failed to export to Google Sheets", error);
  }
};

// @desc    Get public results for a completed program
// @route   GET /api/public/results/:programId
const getPublicResults = async (req, res) => {
  try {
    const { programId } = req.params;
    const program = await Program.findById(programId);

    if (!program || program.status !== "completed") {
      return res.status(403).json({ message: "Results for this program are not published yet." });
    }

    const results = await ProgramResult.find({ programId })
      .populate({
        path: "participantIds",
        select: "name chestNumber teamId",
        populate: {
          path: "teamId",
          select: "name",
        },
      })
      .populate({
        path: "participantId",
        select: "name chestNumber teamId",
        populate: {
          path: "teamId",
          select: "name",
        },
      })
      .select("position positionPoints percentage grade gradePoints participantId participantIds isConversation")
      .sort({ position: 1 });

    res.json(results);
  } catch (error) {
    sendError(res, 500, "Failed to retrieve public results", error);
  }
};

// @desc    Open an SSE stream for live mark updates on a program (Admin)
// @route   GET /api/marks/stream/:programId
// @access  Admin
const streamMarks = (req, res) => {
  const { programId } = req.params;

  // --- SSE Headers ---
  // Content-Type must be text/event-stream.
  // Cache-Control: no-cache prevents proxies from buffering the stream.
  // X-Accel-Buffering: no disables Nginx proxy buffering (important for production).
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  // Send an initial comment to confirm the stream is open.
  // This also prevents some proxies from closing the connection immediately.
  res.write(": connected\n\n");

  // Register the client in the SSE manager.
  sseManager.addClient(programId, res);

  // --- Memory Leak Prevention (CRITICAL) ---
  // When the client disconnects (navigates away, closes tab, component unmounts),
  // Express fires the 'close' event on req. We must clean up immediately.
  req.on("close", () => {
    sseManager.removeClient(programId, res);
  });
};

// @desc    Get all marks and results for admin export
// @route   GET /api/marks/export-data
// @access  Admin
const getAllExportData = async (req, res) => {
  try {
    // 1. Get all submitted marks across all programs
    const allMarks = await JudgeMark.find()
      .populate({
        path: "participantId",
        select: "name chestNumber teamId",
        populate: {
          path: "teamId",
          select: "name",
        },
      })
      .populate("judgeId", "name")
      .lean(); // Use lean() for performance since we don't need Mongoose documents

    // 2. Get all public results across all completed programs
    const allResults = await ProgramResult.find({ position: { $ne: null } })
      .populate({
        path: "participantId",
        select: "name chestNumber teamId",
        populate: {
          path: "teamId",
          select: "name",
        },
      })
      .populate({
        path: "programId",
        select: "name isConversation"
      })
      .select("position positionPoints participantId programId isConversation")
      .sort({ position: 1 })
      .lean();

    const enrichedResults = allResults.map(r => {
      const pId = r.programId?._id || r.programId;
      const pName = r.programId?.name || "Unknown Program";
      const isGroup = r.isConversation || r.programId?.isConversation || false;
      return {
        ...r,
        programId: pId,
        programName: pName,
        isGroupProgram: isGroup
      };
    });

    res.json({
      allMarks,
      allResults: enrichedResults
    });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve export data", error);
  }
};

// @desc    Approve All Pending Marks for a Program (Admin bulk action)
// @route   POST /api/marks/approve-all/:programId
// @access  Admin
const approveAllProgramMarks = async (req, res) => {
  const { programId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(programId)) {
    return res.status(400).json({ message: "Invalid programId." });
  }

  try {
    let approvedCount = 0;

    await withRetryTransaction("approveAllProgramMarks", async (session) => {
      // 1. Validate the program exists and belongs to this system
      const program = await Program.findById(programId).select("_id name isConversation").session(session);
      if (!program) {
        throw new Error("PROGRAM_NOT_FOUND");
      }

      // 2. Find all currently pending marks for this program
      const pendingMarks = await JudgeMark.find({
        programId,
        status: "pending",
      }).session(session);

      if (pendingMarks.length === 0) {
        // Nothing to do — return cleanly
        return;
      }

      // 3. Approve each pending mark and handle ConversationPair mirroring
      //    (same logic as individual updateMarkStatus, batched for efficiency)
      const pendingMarkIds = pendingMarks.map((m) => m._id);

      // Bulk-approve all pending marks for this program in one updateMany call
      await JudgeMark.updateMany(
        { _id: { $in: pendingMarkIds } },
        { $set: { status: "approved", submitted: true } },
        { session }
      );

      approvedCount = pendingMarks.length;

      // 4. ConversationPair mirroring: for each approved mark,
      //    mirror the approval to all other conversation pair members.
      //    This replicates the per-mark logic in updateMarkStatus.
      if (program.isConversation) {
        // Collect unique (judgeId, participantId) combos from approved marks
        for (const mark of pendingMarks) {
          const group = await ConversationPair.findOne({
            programId,
            participants: mark.participantId,
          }).session(session);

          if (group && group.participants && group.participants.length > 1) {
            const otherMemberIds = group.participants.filter(
              (pId) => pId.toString() !== mark.participantId.toString()
            );

            if (otherMemberIds.length > 0) {
              await JudgeMark.updateMany(
                {
                  judgeId: mark.judgeId,
                  programId,
                  participantId: { $in: otherMemberIds },
                },
                { $set: { status: "approved", submitted: true } },
                { session }
              );
            }
          }
        }
      }

      // 5. Recalculate program scores once after all approvals — same as individual approve.
      //    recalculateProgramScoresInternal is idempotent: safe to call once for the batch.
      await recalculateProgramScoresInternal(programId, session);
    });

    res.json({
      success: true,
      approvedCount,
      message:
        approvedCount > 0
          ? `Successfully approved ${approvedCount} pending mark(s).`
          : "No pending marks found to approve.",
    });
  } catch (error) {
    if (error.message === "PROGRAM_NOT_FOUND") {
      return res.status(404).json({ message: "Program not found." });
    }
    sendError(res, 500, "Error approving all marks", error);
  }
};

// @desc    Update Mark Status (Approve/Reject)
// @route   PATCH /api/marks/:id/status
// @access  Admin
const updateMarkStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!["approved", "rejected", "pending"].includes(status)) {
      return res.status(400).json({ message: "Invalid status." });
    }

    let updatedMark = null;

    await withRetryTransaction("updateMarkStatus", async (session) => {
      const mark = await JudgeMark.findById(id).session(session);
      if (!mark) {
        throw new Error("MARK_NOT_FOUND");
      }

      const updateFields = { status };
      if (status === "approved") {
        updateFields.submitted = true;
      }

      mark.status = status;
      if (status === "approved") {
        mark.submitted = true;
      }
      await mark.save({ session });
      updatedMark = mark;

      // Group program auto-mirroring: if participant belongs to a ConversationPair group, update status for all members
      const group = await ConversationPair.findOne({
        programId: mark.programId,
        participants: mark.participantId,
      }).session(session);

      if (group && group.participants && group.participants.length > 1) {
        const otherMemberIds = group.participants.filter(
          (pId) => pId.toString() !== mark.participantId.toString()
        );

        await JudgeMark.updateMany(
          {
            judgeId: mark.judgeId,
            programId: mark.programId,
            participantId: { $in: otherMemberIds },
          },
          { $set: updateFields },
          { session }
        );
      }

      // Recalculate program scores and rankings if results exist or program is completed
      await recalculateProgramScoresInternal(mark.programId, session);
    });

    res.json({ message: `Mark ${status} successfully.`, mark: updatedMark });
  } catch (error) {
    if (error.message === "MARK_NOT_FOUND") {
      return res.status(404).json({ message: "Mark not found." });
    }
    sendError(res, 500, "Error updating mark status", error);
  }
};

// @desc    Edit Approved Mark
// @route   PATCH /api/marks/:id
// @access  Admin
const editApprovedMark = async (req, res) => {
  try {
    let updatedMark;
    await withRetryTransaction("editApprovedMark", async (session) => {
      const { id } = req.params;
      const { newMark, criteriaMarks, reason } = req.body;
      const adminId = req.user.id;

      const mark = await JudgeMark.findById(id).session(session);
      if (!mark) {
        throw new Error("Mark not found.");
      }

      if (mark.status !== "approved") {
        throw new Error("Only approved marks can be edited.");
      }

      const program = await Program.findById(mark.programId).select("criteria maxMarks").session(session);

      let finalMarkValue = 0;
      let formattedCriteriaMarks = [];

      if (criteriaMarks && Array.isArray(criteriaMarks) && criteriaMarks.length > 0 && program && program.criteria && program.criteria.length > 0) {
        let calculatedTotal = 0;
        for (const progCrit of program.criteria) {
          const userCritMark = criteriaMarks.find(
            cm => cm.criterionId && cm.criterionId.toString() === progCrit._id.toString()
          );
          if (!userCritMark || userCritMark.marksGiven === undefined || userCritMark.marksGiven === null) {
            throw new Error(`Criteria mark for '${progCrit.title}' is required.`);
          }
          const cmVal = Number(userCritMark.marksGiven);
          if (isNaN(cmVal) || cmVal < 0 || cmVal > progCrit.maxMarks) {
            throw new Error(`Criteria mark for '${progCrit.title}' must be between 0 and ${progCrit.maxMarks}`);
          }
          formattedCriteriaMarks.push({
            criterionId: progCrit._id,
            title: progCrit.title,
            marksGiven: cmVal,
          });
          calculatedTotal += cmVal;
        }
        finalMarkValue = calculatedTotal;
      } else {
        if (typeof newMark !== "number" || newMark < 0) {
          throw new Error("Invalid mark value.");
        }
        finalMarkValue = newMark;
      }

      const oldMarkValue = mark.marksGiven;

      // 1. Create audit log
      await MarkAuditLog.create(
        [
          {
            markId: mark._id,
            judgeId: mark.judgeId,
            programId: mark.programId,
            participantId: mark.participantId,
            oldMark: oldMarkValue,
            newMark: finalMarkValue,
            changedByAdminId: adminId,
            reason: reason || "No reason provided",
          },
        ],
        { session, ordered: true }
      );

      // 2. Update mark
      mark.marksGiven = finalMarkValue;
      if (formattedCriteriaMarks.length > 0) {
        mark.criteriaMarks = formattedCriteriaMarks;
      }
      updatedMark = await mark.save({ session });

      // 3. Group program auto-mirroring: if participant belongs to a ConversationPair group, update all members
      const group = await ConversationPair.findOne({
        programId: mark.programId,
        participants: mark.participantId,
      }).session(session);

      if (group && group.participants && group.participants.length > 1) {
        const otherMemberIds = group.participants.filter(
          (pId) => pId.toString() !== mark.participantId.toString()
        );

        const mirrorSet = { marksGiven: finalMarkValue };
        if (formattedCriteriaMarks.length > 0) {
          mirrorSet.criteriaMarks = formattedCriteriaMarks;
        }

        const mirrorOps = otherMemberIds.map((memberId) => ({
          updateOne: {
            filter: { judgeId: mark.judgeId, programId: mark.programId, participantId: memberId },
            update: { $set: mirrorSet },
            upsert: true,
          },
        }));

        if (mirrorOps.length > 0) {
          await JudgeMark.bulkWrite(mirrorOps, { session });
        }
      }

      // 4. Recalculate program scores and rankings
      await recalculateProgramScoresInternal(mark.programId, session);
    });
    res.json({ message: "Mark updated successfully", mark: updatedMark });
  } catch (error) {
    if (["Invalid mark value.", "Mark not found.", "Only approved marks can be edited."].includes(error.message) || error.message.startsWith("Criteria mark")) {
       return res.status(400).json({ message: error.message });
    }
    sendError(res, 500, "Error editing mark", error);
  }
};

// @desc    Get lightweight program list with participant/judge counts (Review Marks initial load)
// @route   GET /api/marks/review/programs
// @access  Admin
const getReviewPrograms = async (req, res) => {
  try {
    // 1. All programs with group info
    const programs = await Program.find().populate('groupId', 'name').lean();

    // 2. Participant counts per program — single aggregation, no N+1
    const participantCounts = await Participant.aggregate([
      { $match: Participant.OFFICIAL_FILTER },
      { $unwind: '$programs' },
      { $group: { _id: '$programs', participantCount: { $sum: 1 } } },
    ]);
    const participantCountMap = Object.fromEntries(
      participantCounts.map(p => [p._id.toString(), p.participantCount])
    );

    // 3. Judge submission stats per program — single aggregation, no N+1
    const markStats = await JudgeMark.aggregate([
      { $group: { _id: '$programId', judges: { $addToSet: '$judgeId' } } },
      { $project: { _id: 1, submittedCount: { $size: '$judges' } } },
    ]);
    const markStatsMap = Object.fromEntries(
      markStats.map(s => [s._id.toString(), s.submittedCount])
    );

    // 4. Judge group assignments per program — single query, no N+1
    const allJudgeGroups = await JudgeGroup.find({}, 'assignedPrograms judges').lean();
    const programAssignmentMap = {};
    allJudgeGroups.forEach(group => {
      if (group.assignedPrograms && group.judges) {
        group.assignedPrograms.forEach(pId => {
          const pidStr = pId.toString();
          if (!programAssignmentMap[pidStr]) programAssignmentMap[pidStr] = new Set();
          group.judges.forEach(jId => programAssignmentMap[pidStr].add(jId.toString()));
        });
      }
    });

    // 5. Merge into lightweight program objects — no per-program queries
    const result = programs.map(p => {
      const pidStr = p._id.toString();
      return {
        _id: p._id,
        name: p.name,
        language: p.language,
        status: p.status,
        groupId: p.groupId,
        isConversation: p.isConversation,
        maxMarks: p.maxMarks,
        positionCount: p.positionCount,
        criteria: p.criteria || [],
        criteriaEnabled: p.criteriaEnabled,
        gradeSystemEnabled: p.gradeSystemEnabled || false,
        gradeRules: p.gradeRules || [],
        participantCount: participantCountMap[pidStr] || 0,
        submittedCount: markStatsMap[pidStr] || 0,
        totalAssigned: programAssignmentMap[pidStr] ? programAssignmentMap[pidStr].size : 0,
        hasMarks: !!markStatsMap[pidStr],
      };
    });

    // Sort by group name then program name (consistent with GET /api/programs)
    result.sort((a, b) => {
      const catA = a.groupId?.name || '';
      const catB = b.groupId?.name || '';
      if (catA !== catB) return catA.localeCompare(catB);
      return a.name.localeCompare(b.name);
    });

    res.json(result);
  } catch (error) {
    sendError(res, 500, 'Failed to retrieve review programs', error);
  }
};

// @desc    Get paginated, searchable marks for one program (Review Marks detail view)
// @route   GET /api/marks/review/program/:programId
// @access  Admin
const getReviewProgramDetail = async (req, res) => {
  try {
    const { programId } = req.params;

    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const search = (req.query.search || '').trim();
    const skip = (page - 1) * limit;

    // Build query: official participants registered for this program + optional text search
    const participantQuery = {
      ...Participant.OFFICIAL_FILTER,
      programs: new mongoose.Types.ObjectId(programId),
    };
    if (search) {
      participantQuery.$or = [
        { name:        { $regex: search, $options: 'i' } },
        { chestNumber: { $regex: search, $options: 'i' } },
      ];
    }

    // 1. Total matching participant count (pagination metadata)
    const total = await Participant.countDocuments(participantQuery);
    const totalPages = total > 0 ? Math.ceil(total / limit) : 1;

    // 2. Paginated participant IDs (lightweight fetch for this page only)
    const pageParticipants = await Participant.find(participantQuery)
      .select('_id')
      .skip(skip)
      .limit(limit)
      .lean();

    const participantIds = pageParticipants.map(p => p._id);

    // 3. All JudgeMarks for this page of participants in this program only
    const marks = participantIds.length > 0
      ? await JudgeMark.find({ programId, participantId: { $in: participantIds } })
          .populate({
            path: 'participantId',
            select: 'name chestNumber teamId',
            populate: { path: 'teamId', select: 'name' },
          })
          .populate('judgeId', 'name')
          .lean()
      : [];

    // 4. Assigned judges for this program
    const judgeGroups = await JudgeGroup.find({ assignedPrograms: programId }).populate('judges', 'name');
    const assignedJudgesMap = {};
    judgeGroups.forEach(group => {
      if (group.judges && group.judges.length > 0) {
        group.judges.forEach(j => {
          assignedJudgesMap[j._id.toString()] = { _id: j._id, name: j.name || 'Unknown Judge' };
        });
      }
    });

    const approvedMarksCount = await JudgeMark.countDocuments({ programId, status: 'approved' });
    const resultsCount = await ProgramResult.countDocuments({ programId, position: { $ne: null } });
    const results = await ProgramResult.find({ programId }).lean();

    res.json({
      marks,
      results,
      assignedJudges: Object.values(assignedJudgesMap),
      total,
      page,
      limit,
      totalPages,
      approvedMarksCount,
      resultsCount,
    });
  } catch (error) {
    sendError(res, 500, 'Failed to retrieve review program detail', error);
  }
};

module.exports = {
  submitMark,
  submitBatchMarks,
  getMarksByProgram,
  calculateScores,
  exportToGoogleSheets,
  getPublicResults,
  streamMarks,
  getAllExportData,
  updateMarkStatus,
  approveAllProgramMarks,
  editApprovedMark,
  getReviewPrograms,
  getReviewProgramDetail,
  recalculateProgramScoresInternal,
  recalculateCompletedProgramGrades,
  ...(process.env.NODE_ENV === "test" ? { calculateGradeForScore } : {}),
};


