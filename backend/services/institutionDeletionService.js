const mongoose = require("mongoose");
const Institution = require("../models/Institution");
const InstitutionApplication = require("../models/InstitutionApplication");
const InstitutionSession = require("../models/InstitutionSession");
const OtpChallenge = require("../models/OtpChallenge");
const BulkImportBatch = require("../models/BulkImportBatch");
const Participant = require("../models/Participant");
const JudgeMark = require("../models/JudgeMark");
const ProgramResult = require("../models/ProgramResult");
const ConversationPair = require("../models/ConversationPair");
const MarkAuditLog = require("../models/MarkAuditLog");
const Program = require("../models/Program");
const InstitutionDeletionAuditLog = require("../models/InstitutionDeletionAuditLog");
const { recalculateProgramScoresInternal } = require("../controllers/markController");
const { withDistributedLock, CHEST_RANGE_MUTEX } = require("../utils/distributedLock");

const SINGLE_TX_PARTICIPANT_THRESHOLD = 200;
const STAGED_BATCH_SIZE = 100;

/**
 * Compute authoritative backend dependency counts for an Institution before deletion.
 */
async function computeInstitutionDeletionPreview(institutionId) {
  if (!mongoose.Types.ObjectId.isValid(institutionId)) {
    const err = new Error("Invalid institution ID");
    err.status = 400;
    throw err;
  }

  const institution = await Institution.findById(institutionId)
    .populate("defaultTeamId", "name")
    .select("-registrationTokenHash")
    .lean();

  if (!institution) {
    const err = new Error("Institution not found");
    err.status = 404;
    throw err;
  }

  const participants = await Participant.find({ institutionId: institution._id })
    .select("_id")
    .lean();
  const participantIds = participants.map((p) => p._id);

  let judgeMarksCount = 0;
  let programResultsCount = 0;
  let conversationPairsCount = 0;
  let markAuditLogsCount = 0;

  if (participantIds.length > 0) {
    const markIds = await JudgeMark.find({ participantId: { $in: participantIds } }).distinct("_id");
    [judgeMarksCount, programResultsCount, conversationPairsCount, markAuditLogsCount] =
      await Promise.all([
        Promise.resolve(markIds.length),
        ProgramResult.countDocuments({
          $or: [
            { participantId: { $in: participantIds } },
            { participantIds: { $in: participantIds } },
          ],
        }),
        ConversationPair.countDocuments({ participants: { $in: participantIds } }),
        MarkAuditLog.countDocuments({
          $or: [{ participantId: { $in: participantIds } }, { markId: { $in: markIds } }],
        }),
      ]);
  }

  const [sessionsCount, otpChallengesCount, bulkBatchesCount] = await Promise.all([
    InstitutionSession.countDocuments({ institutionId: institution._id }),
    OtpChallenge.countDocuments({ purpose: "portal_login", targetId: institution._id }),
    BulkImportBatch.countDocuments({ institutionId: institution._id }),
  ]);

  let teamInfo = null;
  if (institution.defaultTeamId) {
    const teamId = institution.defaultTeamId._id || institution.defaultTeamId;
    const [otherInstitutionsUsingTeam, otherParticipantsUsingTeam] = await Promise.all([
      Institution.countDocuments({ _id: { $ne: institution._id }, defaultTeamId: teamId }),
      Participant.countDocuments({ teamId, institutionId: { $ne: institution._id } }),
    ]);
    teamInfo = {
      teamId,
      teamName: institution.defaultTeamId.name || "Assigned Team",
      isShared: otherInstitutionsUsingTeam > 0 || otherParticipantsUsingTeam > 0,
    };
  }

  return {
    institution: {
      _id: institution._id,
      name: institution.name,
      code: institution.code,
      deletionStatus: institution.deletionStatus || "none",
    },
    counts: {
      participants: participantIds.length,
      judgeMarks: judgeMarksCount,
      programResults: programResultsCount,
      conversationPairs: conversationPairsCount,
      markAuditLogs: markAuditLogsCount,
      sessions: sessionsCount,
      otpChallenges: otpChallengesCount,
      bulkBatches: bulkBatchesCount,
    },
    teamInfo,
  };
}

/**
 * Delete a batch of participants and all exclusively owned dependent records inside an active session.
 */
async function deleteParticipantBatchInSession(participantIds, session, counts) {
  if (!participantIds || participantIds.length === 0) return new Set();

  const pIdSet = new Set(participantIds.map((id) => id.toString()));
  const affectedProgramIds = new Set();

  const partDocs = await Participant.find({ _id: { $in: participantIds } })
    .select("_id programs programTopics")
    .session(session);

  for (const p of partDocs) {
    (p.programs || []).forEach((pid) => affectedProgramIds.add(pid.toString()));
    (p.programTopics || []).forEach((pt) => {
      if (pt.programId) affectedProgramIds.add(pt.programId.toString());
    });
  }

  const judgeMarks = await JudgeMark.find({ participantId: { $in: participantIds } })
    .select("_id programId")
    .session(session);
  const markIds = judgeMarks.map((m) => m._id);
  judgeMarks.forEach((m) => affectedProgramIds.add(m.programId.toString()));

  const conversationPairs = await ConversationPair.find({
    participants: { $in: participantIds },
  }).session(session);
  conversationPairs.forEach((cp) => affectedProgramIds.add(cp.programId.toString()));

  const progResults = await ProgramResult.find({
    $or: [
      { participantId: { $in: participantIds } },
      { participantIds: { $in: participantIds } },
    ],
  })
    .select("_id programId")
    .session(session);
  progResults.forEach((pr) => affectedProgramIds.add(pr.programId.toString()));

  // 1. Delete MarkAuditLogs
  const auditDel = await MarkAuditLog.deleteMany(
    { $or: [{ participantId: { $in: participantIds } }, { markId: { $in: markIds } }] },
    { session }
  );
  counts.markAuditLogsDeleted += auditDel.deletedCount || 0;

  // 2. Delete JudgeMarks
  const markDel = await JudgeMark.deleteMany(
    { participantId: { $in: participantIds } },
    { session }
  );
  counts.judgeMarksDeleted += markDel.deletedCount || 0;

  // 3. Handle ConversationPairs & pair ProgramResults
  const deletedPairIds = [];
  for (const pair of conversationPairs) {
    const remaining = pair.participants.filter((pid) => !pIdSet.has(pid.toString()));
    if (remaining.length < 2) {
      await ConversationPair.findByIdAndDelete(pair._id, { session });
      deletedPairIds.push(pair._id);
      counts.conversationPairsDeleted += 1;
      const pairResDel = await ProgramResult.deleteMany(
        {
          programId: pair.programId,
          $or: [
            { participantId: { $in: participantIds } },
            { participantIds: { $in: participantIds } },
          ],
        },
        { session }
      );
      counts.programResultsDeleted += pairResDel.deletedCount || 0;
    } else {
      let newPrimaryId = pair.primaryParticipantId;
      if (newPrimaryId && pIdSet.has(newPrimaryId.toString())) {
        newPrimaryId = remaining[0];
      }
      pair.participants = remaining;
      pair.primaryParticipantId = newPrimaryId;
      await pair.save({ session });

      const pairResults = await ProgramResult.find({
        programId: pair.programId,
        $or: [
          { participantId: { $in: participantIds } },
          { participantIds: { $in: participantIds } },
        ],
      }).session(session);

      for (const resDoc of pairResults) {
        resDoc.participantIds = (resDoc.participantIds || []).filter(
          (pid) => !pIdSet.has(pid.toString())
        );
        if (resDoc.participantId && pIdSet.has(resDoc.participantId.toString())) {
          resDoc.participantId = newPrimaryId;
        }
        await resDoc.save({ session });
      }
    }
  }

  // 4. Delete individual ProgramResults
  const indivResDel = await ProgramResult.deleteMany(
    { participantId: { $in: participantIds }, isConversation: { $ne: true } },
    { session }
  );
  counts.programResultsDeleted += indivResDel.deletedCount || 0;

  // 5. Clean Program.customJudgeDisplayOrder references
  const orderIdsToPull = [...participantIds, ...deletedPairIds];
  if (orderIdsToPull.length > 0) {
    await Program.updateMany(
      { customJudgeDisplayOrder: { $in: orderIdsToPull } },
      { $pull: { customJudgeDisplayOrder: { $in: orderIdsToPull } } },
      { session }
    );
  }

  // 6. Delete Participants
  const partDel = await Participant.deleteMany({ _id: { $in: participantIds } }, { session });
  counts.participantsDeleted += partDel.deletedCount || 0;

  return affectedProgramIds;
}

/**
 * Delete institution authentication & portal access records inside an active session.
 */
async function deleteInstitutionAuthAndDetachApp(institutionId, session, counts) {
  const sessDel = await InstitutionSession.deleteMany({ institutionId }, { session });
  const otpDel = await OtpChallenge.deleteMany(
    { purpose: "portal_login", targetId: institutionId },
    { session }
  );
  const batchDel = await BulkImportBatch.deleteMany({ institutionId }, { session });

  counts.sessionsDeleted += sessDel.deletedCount || 0;
  counts.otpChallengesDeleted += otpDel.deletedCount || 0;
  counts.bulkBatchesDeleted += batchDel.deletedCount || 0;

  await InstitutionApplication.updateMany(
    { institutionId },
    { $set: { institutionId: null } },
    { session }
  );
}

/**
 * Permanently delete an Institution under distributed lock and transaction safety.
 * Supports:
 * - "institution_only": detaches & preserves all Participants and competition records.
 * - "institution_and_participants": deletes Participants and all dependent records; uses staged transactions if > 200 participants.
 */
async function deleteInstitutionWithMode({ institutionId, mode, confirmName, adminUser, _testHooks = null }) {
  if (!mongoose.Types.ObjectId.isValid(institutionId)) {
    const err = new Error("Invalid institution ID");
    err.status = 400;
    throw err;
  }

  if (!["institution_only", "institution_and_participants"].includes(mode)) {
    const err = new Error(
      "Deletion mode must be 'institution_only' or 'institution_and_participants'"
    );
    err.status = 400;
    throw err;
  }

  const trimmedConfirm = typeof confirmName === "string" ? confirmName.trim() : "";
  if (!trimmedConfirm) {
    const err = new Error("Please type the exact institution name to confirm permanent deletion");
    err.status = 400;
    throw err;
  }

  return await withDistributedLock(
    CHEST_RANGE_MUTEX,
    async (lockHandle) => {
      const preInst = await Institution.findById(institutionId)
        .select("_id name code isActive tokenVersion deletionStatus")
        .lean();

      if (!preInst) {
        const err = new Error("Institution not found");
        err.status = 404;
        throw err;
      }

      if (trimmedConfirm !== preInst.name.trim()) {
        const err = new Error(
          `Confirmation name '${trimmedConfirm}' does not match institution name '${preInst.name}'`
        );
        err.status = 400;
        throw err;
      }

      // Detect existing in-progress/failed staged audit job for recovery/resume
      const existingJob = await InstitutionDeletionAuditLog.findOne({
        institutionId: preInst._id,
        mode,
        staged: true,
        status: { $in: ["in_progress", "failed"] },
      }).sort({ createdAt: -1 });

      const participantCount = await Participant.countDocuments({ institutionId: preInst._id });
      const useStaged =
        mode === "institution_and_participants" &&
        (participantCount > SINGLE_TX_PARTICIPANT_THRESHOLD || Boolean(existingJob));

      const counts = {
        participantsDeleted: 0,
        participantsPreserved: 0,
        judgeMarksDeleted: 0,
        programResultsDeleted: 0,
        conversationPairsDeleted: 0,
        markAuditLogsDeleted: 0,
        sessionsDeleted: 0,
        otpChallengesDeleted: 0,
        bulkBatchesDeleted: 0,
        programsRecalculated: 0,
      };

      if (!useStaged) {
        // Atomic single-transaction deletion
        const auditResult = await lockHandle.runTransaction("deleteInstitutionAtomic", async (session) => {
          const inst = await Institution.findById(institutionId).session(session);
          if (!inst) {
            const err = new Error("Institution not found");
            err.status = 404;
            throw err;
          }

          // Immediately revoke access inside transaction before cleanup
          inst.isActive = false;
          inst.tokenStatus = "revoked";
          inst.tokenVersion = (inst.tokenVersion || 1) + 1;
          inst.deletionStatus = "deleting";
          await inst.save({ session });

          if (mode === "institution_only") {
            const partUpdate = await Participant.updateMany(
              { institutionId: inst._id },
              { $set: { institutionId: null } },
              { session }
            );
            counts.participantsPreserved = partUpdate.modifiedCount || 0;
          } else {
            const allParts = await Participant.find({ institutionId: inst._id })
              .select("_id")
              .session(session);
            const allPartIds = allParts.map((p) => p._id);
            const affectedPrograms = await deleteParticipantBatchInSession(
              allPartIds,
              session,
              counts
            );
            for (const programIdStr of affectedPrograms) {
              await recalculateProgramScoresInternal(programIdStr, session, { force: true });
              counts.programsRecalculated += 1;
            }
          }

          await deleteInstitutionAuthAndDetachApp(inst._id, session, counts);
          await Institution.findByIdAndDelete(inst._id, { session });

          const [auditLog] = await InstitutionDeletionAuditLog.create(
            [
              {
                adminId: adminUser._id,
                adminEmail: adminUser.email || "",
                institutionId: inst._id,
                institutionName: inst.name,
                institutionCode: inst.code,
                mode,
                status: "completed",
                staged: false,
                counts,
                completedAt: new Date(),
              },
            ],
            { session }
          );

          return { auditLogId: auditLog._id };
        });

        return {
          success: true,
          mode,
          staged: false,
          institutionId: preInst._id,
          institutionName: preInst.name,
          institutionCode: preInst.code,
          counts,
          auditLogId: auditResult.auditLogId,
        };
      }

      // Staged transactional deletion for large participant collections (> 200) or recovery resume
      let auditDoc = existingJob;
      if (auditDoc) {
        auditDoc.status = "in_progress";
        auditDoc.errorMessage = "";
        await auditDoc.save();
      } else {
        const [created] = await InstitutionDeletionAuditLog.create([
          {
            adminId: adminUser._id,
            adminEmail: adminUser.email || "",
            institutionId: preInst._id,
            institutionName: preInst.name,
            institutionCode: preInst.code,
            mode,
            status: "in_progress",
            staged: true,
            batchNumber: 0,
            affectedProgramIds: [],
            recalculatedProgramIds: [],
            counts,
          },
        ]);
        auditDoc = created;
      }

      try {
        // Stage 1: Idempotently lock institution from any logins/submissions/approvals
        await lockHandle.runTransaction("deleteInstitutionStage1Lock", async (session) => {
          const inst = await Institution.findById(institutionId).session(session);
          if (!inst) {
            const err = new Error("Institution not found");
            err.status = 404;
            throw err;
          }
          if (inst.isActive !== false || inst.tokenStatus !== "revoked" || inst.deletionStatus !== "deleting") {
            inst.isActive = false;
            inst.tokenStatus = "revoked";
            inst.tokenVersion = (inst.tokenVersion || 1) + 1;
            inst.deletionStatus = "deleting";
            await inst.save({ session });
          }
          const sessDel = await InstitutionSession.deleteMany({ institutionId: inst._id }, { session });
          if (sessDel.deletedCount) {
            await InstitutionDeletionAuditLog.updateOne(
              { _id: auditDoc._id },
              { $inc: { "counts.sessionsDeleted": sessDel.deletedCount } },
              { session }
            );
          }
        });

        // Stage 2: Delete participants in transactional batches with durable per-batch checkpoints
        let currentBatchNum = auditDoc.batchNumber || 0;
        while (true) {
          // Verify lock ownership before starting every batch
          if (typeof lockHandle.refreshLeaseNow === "function") {
            await lockHandle.refreshLeaseNow();
          }

          if (typeof _testHooks?.beforeBatch === "function") {
            await _testHooks.beforeBatch(currentBatchNum + 1, { lockHandle, auditDoc });
          }

          const batch = await Participant.find({ institutionId })
            .select("_id")
            .limit(STAGED_BATCH_SIZE)
            .lean();
          if (batch.length === 0) break;

          const batchIds = batch.map((p) => p._id);
          await lockHandle.runTransaction("deleteInstitutionStage2Batch", async (session) => {
            const batchCounts = {
              participantsDeleted: 0,
              participantsPreserved: 0,
              judgeMarksDeleted: 0,
              programResultsDeleted: 0,
              conversationPairsDeleted: 0,
              markAuditLogsDeleted: 0,
              sessionsDeleted: 0,
              otpChallengesDeleted: 0,
              bulkBatchesDeleted: 0,
              programsRecalculated: 0,
            };
            const affectedSet = await deleteParticipantBatchInSession(batchIds, session, batchCounts);
            const affectedObjIds = Array.from(affectedSet).map((pid) => new mongoose.Types.ObjectId(pid));

            const incFields = {};
            for (const [k, v] of Object.entries(batchCounts)) {
              if (v > 0) incFields[`counts.${k}`] = v;
            }

            const updateDoc = {
              $inc: { batchNumber: 1, ...incFields },
              $set: { lastBatchAt: new Date() },
            };
            if (affectedObjIds.length > 0) {
              updateDoc.$addToSet = { affectedProgramIds: { $each: affectedObjIds } };
            }

            await InstitutionDeletionAuditLog.updateOne(
              { _id: auditDoc._id },
              updateDoc,
              { session }
            );
          });

          currentBatchNum += 1;

          if (typeof _testHooks?.afterBatch === "function") {
            await _testHooks.afterBatch(currentBatchNum, { lockHandle, auditDoc });
          }
        }

        // Stage 3a: Recalculate each pending affected Program (1 Program per transaction to avoid tx timeouts)
        const refreshedAudit = await InstitutionDeletionAuditLog.findById(auditDoc._id).lean();
        const alreadyRecalcSet = new Set(
          (refreshedAudit?.recalculatedProgramIds || []).map((id) => id.toString())
        );
        const pendingRecalcIds = (refreshedAudit?.affectedProgramIds || [])
          .map((id) => id.toString())
          .filter((id) => !alreadyRecalcSet.has(id));

        for (const programIdStr of pendingRecalcIds) {
          if (typeof lockHandle.refreshLeaseNow === "function") {
            await lockHandle.refreshLeaseNow();
          }
          if (typeof _testHooks?.beforeRecalc === "function") {
            await _testHooks.beforeRecalc(programIdStr);
          }

          await lockHandle.runTransaction("deleteInstitutionStage3RecalcProgram", async (session) => {
            try {
              await recalculateProgramScoresInternal(programIdStr, session, { force: true });
            } catch (recalcErr) {
              if (recalcErr?.message !== "PROGRAM_NOT_FOUND") {
                throw recalcErr;
              }
            }
            await InstitutionDeletionAuditLog.updateOne(
              { _id: auditDoc._id },
              {
                $addToSet: { recalculatedProgramIds: new mongoose.Types.ObjectId(programIdStr) },
                $inc: { "counts.programsRecalculated": 1 },
              },
              { session }
            );
          });
        }

        // Stage 3b: Clean auth/batches, detach application, delete Institution, and mark audit completed
        await lockHandle.runTransaction("deleteInstitutionStage3Finalize", async (session) => {
          const authCounts = {
            sessionsDeleted: 0,
            otpChallengesDeleted: 0,
            bulkBatchesDeleted: 0,
          };
          await deleteInstitutionAuthAndDetachApp(institutionId, session, authCounts);
          await Institution.findByIdAndDelete(institutionId, { session });

          const authInc = {};
          if (authCounts.sessionsDeleted > 0) authInc["counts.sessionsDeleted"] = authCounts.sessionsDeleted;
          if (authCounts.otpChallengesDeleted > 0) authInc["counts.otpChallengesDeleted"] = authCounts.otpChallengesDeleted;
          if (authCounts.bulkBatchesDeleted > 0) authInc["counts.bulkBatchesDeleted"] = authCounts.bulkBatchesDeleted;

          await InstitutionDeletionAuditLog.updateOne(
            { _id: auditDoc._id },
            {
              $set: { status: "completed", completedAt: new Date() },
              ...(Object.keys(authInc).length > 0 ? { $inc: authInc } : {}),
            },
            { session }
          );
        });

        const finalAudit = await InstitutionDeletionAuditLog.findById(auditDoc._id).lean();

        return {
          success: true,
          mode,
          staged: true,
          institutionId: preInst._id,
          institutionName: preInst.name,
          institutionCode: preInst.code,
          counts: finalAudit?.counts || counts,
          auditLogId: auditDoc._id,
        };
      } catch (stagedErr) {
        await Institution.findByIdAndUpdate(institutionId, {
          $set: { deletionStatus: "failed", isActive: false },
        }).catch(() => {});
        await InstitutionDeletionAuditLog.updateOne(
          { _id: auditDoc._id },
          {
            $set: {
              status: "failed",
              errorMessage: String(stagedErr?.message || "Staged deletion failed").slice(0, 500),
            },
          }
        ).catch(() => {});
        throw stagedErr;
      }
    },
    {
      maxAcquireAttempts: 15,
      acquireBackoffMs: 80,
      busyMessage:
        "Another institution or participant operation is currently in progress. Please retry in a few seconds.",
    }
  );
}

module.exports = {
  computeInstitutionDeletionPreview,
  deleteInstitutionWithMode,
};
