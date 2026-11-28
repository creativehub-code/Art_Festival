const mongoose = require("mongoose");
const Participant = require("../models/Participant");
const Institution = require("../models/Institution");
const Team = require("../models/Team");
const Group = require("../models/Group");
const Program = require("../models/Program");
const ConversationPair = require("../models/ConversationPair");
const ChestNumberConfig = require("../models/ChestNumberConfig");
const BulkImportBatch = require("../models/BulkImportBatch");
const {
  normalizeChestNumber,
  findNextAvailableChestNumber,
} = require("../utils/chestNumberUtils");
const {
  withDistributedLock,
  CHEST_RANGE_MUTEX,
  LockAcquisitionTimeoutError,
  LockOwnershipLostError,
} = require("../utils/distributedLock");

/**
 * Validates participant input parameters, category group, team, and program topics.
 * Throws an error with status 400 on failure.
 */
async function validateParticipantInput({
  name,
  teamId,
  groupId,
  programs,
  programTopics,
  institutionId,
  isInstitution = false,
}) {
  if (!name || typeof name !== "string" || !name.trim()) {
    const err = new Error("Participant name is required");
    err.status = 400;
    throw err;
  }

  if (groupId && !mongoose.Types.ObjectId.isValid(groupId)) {
    const err = new Error("Invalid category group ID");
    err.status = 400;
    throw err;
  }

  if (teamId && !mongoose.Types.ObjectId.isValid(teamId)) {
    const err = new Error("Invalid team ID");
    err.status = 400;
    throw err;
  }

  if (institutionId && !mongoose.Types.ObjectId.isValid(institutionId)) {
    const err = new Error("Invalid institution ID");
    err.status = 400;
    throw err;
  }

  if (isInstitution && !teamId) {
    const err = new Error(
      "Institution does not have a default team configured. Please contact the administrator."
    );
    err.status = 400;
    throw err;
  }

  // Validate Program Topics
  let validProgramTopics = [];
  if (programTopics && Array.isArray(programTopics) && programTopics.length > 0) {
    const programIds = programTopics.map((pt) => pt.programId);
    const programsData = await Program.find({ _id: { $in: programIds } });
    const programsMap = Object.fromEntries(
      programsData.map((p) => [p._id.toString(), p])
    );

    const uniquePrograms = new Set();
    for (const pt of programTopics) {
      if (!pt.programId || !pt.topicId) continue;
      const pidStr = pt.programId.toString();
      const tidStr = pt.topicId.toString();

      if (uniquePrograms.has(pidStr)) {
        const err = new Error("A participant can only have one topic per program");
        err.status = 400;
        throw err;
      }
      uniquePrograms.add(pidStr);

      const program = programsMap[pidStr];
      if (!program) {
        const err = new Error(`Program ${pidStr} not found`);
        err.status = 400;
        throw err;
      }

      const topicExists = program.topics?.some(
        (t) => t._id.toString() === tidStr
      );
      if (!topicExists) {
        const err = new Error("Topic does not belong to the selected program");
        err.status = 400;
        throw err;
      }

      const pArray = programs || [];
      if (!pArray.some((p) => p.toString() === pidStr)) {
        const err = new Error(
          "Cannot assign topic for a program the participant is not registered for"
        );
        err.status = 400;
        throw err;
      }

      validProgramTopics.push({
        programId: pt.programId,
        topicId: pt.topicId,
      });
    }
  }

  return { validProgramTopics };
}

/**
 * Builds a standardized Map for conversation partners from either an array or object.
 */
function buildPartnerMap(groupPartners) {
  const partnerMap = new Map();
  if (Array.isArray(groupPartners)) {
    groupPartners.forEach((gp) => {
      if (gp && gp.programId) {
        let pIds = [];
        if (Array.isArray(gp.partnerIds)) {
          pIds = gp.partnerIds.map((id) => (typeof id === "object" ? id : id.toString()));
        } else if (Array.isArray(gp.partnerId)) {
          pIds = gp.partnerId.map((id) => (typeof id === "object" ? id : id.toString()));
        } else if (gp.partnerId) {
          pIds = [typeof gp.partnerId === "object" ? gp.partnerId : gp.partnerId.toString()];
        }
        partnerMap.set(gp.programId.toString(), pIds);
      }
    });
  } else if (groupPartners && typeof groupPartners === "object") {
    Object.entries(groupPartners).forEach(([pid, val]) => {
      let pIds = [];
      if (Array.isArray(val)) {
        pIds = val.map((id) => (typeof id === "object" ? id : id.toString()));
      } else if (val && typeof val === "object" && Array.isArray(val.partnerIds)) {
        pIds = val.partnerIds.map((id) => (typeof id === "object" ? id : id.toString()));
      } else if (val) {
        pIds = [typeof val === "object" ? val : val.toString()];
      }
      partnerMap.set(pid.toString(), pIds);
    });
  }
  return partnerMap;
}

/**
 * Internal transaction-level registration worker for single participant registration.
 * Executes within an active MongoDB ClientSession and held distributed lock.
 */
async function registerParticipantInternal({
  name,
  chestNumber,
  teamId,
  groupId,
  programs,
  validProgramTopics = [],
  image = "",
  partnerMap = new Map(),
  institutionId,
  autoAllocateChestNumber = false,
  isInstitution = false,
  session,
}) {
  // A. Determine chest number (Admin only) or defer allocation (Institution pending approval)
  let finalChestNumber;
  if (isInstitution) {
    if (!groupId) {
      const err = new Error("Category group is required for institution participant registration");
      err.status = 400;
      throw err;
    }

    // Re-verify institution is active and not being deleted inside the lock/transaction
    const instDoc = await Institution.findById(institutionId)
      .select("_id isActive deletionStatus")
      .session(session);
    if (!instDoc || !instDoc.isActive || (instDoc.deletionStatus && instDoc.deletionStatus !== "none")) {
      const err = new Error("Institution is inactive or undergoing deletion.");
      err.status = 403;
      throw err;
    }

    // Prevent duplicate non-rejected participant submissions for same institution + group + name
    const trimmedName = name.trim();
    const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dupQuery = {
      institutionId,
      groupId,
      name: { $regex: new RegExp(`^${escapedName}$`, "i") },
      registrationStatus: { $ne: "rejected" },
    };
    const duplicate = await Participant.findOne(dupQuery).session(session);
    if (duplicate) {
      const err = new Error(
        `Participant '${trimmedName}' is already ${
          duplicate.registrationStatus === "pending" ? "pending approval" : "registered"
        } in this category group.`
      );
      err.status = 409;
      throw err;
    }
  } else {
    const hasManualChest =
      !autoAllocateChestNumber &&
      chestNumber !== undefined &&
      chestNumber !== null &&
      String(chestNumber).trim() !== "";

    if (hasManualChest) {
      finalChestNumber = normalizeChestNumber(chestNumber);
      if (groupId) {
        const groupRange = await ChestNumberConfig.findOne({
          groupId,
          isActive: true,
        }).session(session);

        if (groupRange) {
          const numVal = parseInt(finalChestNumber, 10);
          if (numVal < groupRange.startNumber || numVal > groupRange.endNumber) {
            const err = new Error(
              `Chest number '${finalChestNumber}' is outside the valid range [${groupRange.startNumber}, ${groupRange.endNumber}] configured for this group`
            );
            err.status = 400;
            throw err;
          }
        }
      }

      const existingParticipant = await Participant.findOne({
        chestNumber: finalChestNumber,
      }).session(session);

      if (existingParticipant) {
        const err = new Error("Participant with this chest number already exists");
        err.status = 400;
        throw err;
      }
    } else {
      // Auto-allocation (Admin auto-allocate)
      if (!groupId) {
        const err = new Error(
          "Category group is required to automatically allocate a chest number"
        );
        err.status = 400;
        throw err;
      }

      const nextAlloc = await findNextAvailableChestNumber(groupId, session);
      finalChestNumber = nextAlloc.nextChestNumber;
    }
  }

  // B. Validate Group Programs and Partner Requirements
  const pArray = programs || [];
  const programDocs = await Program.find({ _id: { $in: pArray } }).session(session);
  const groupPrograms = programDocs.filter((p) => p.isConversation === true);

  const validatedGroupPairs = [];
  for (const gp of groupPrograms) {
    const gpIdStr = gp._id.toString();
    const partnerIds = partnerMap.get(gpIdStr) || [];

    if (partnerIds.length === 0) {
      const err = new Error(
        `Group program '${gp.name}' requires at least 1 partner participant (minimum 2 total).`
      );
      err.status = 400;
      throw err;
    }

    if (new Set(partnerIds).size !== partnerIds.length) {
      const err = new Error(
        `Duplicate partner selected for group program '${gp.name}'.`
      );
      err.status = 400;
      throw err;
    }

    for (const partnerId of partnerIds) {
      const partner = await Participant.findById(partnerId).session(session);
      if (!partner) {
        const err = new Error(
          `Partner for group program '${gp.name}' not found.`
        );
        err.status = 400;
        throw err;
      }

      if (partner.teamId?.toString() !== teamId?.toString()) {
        const err = new Error(
          `Partner for '${gp.name}' must belong to the same Team.`
        );
        err.status = 400;
        throw err;
      }

      if (partner.groupId?.toString() !== groupId?.toString()) {
        const err = new Error(
          `Partner for '${gp.name}' must belong to the same Group.`
        );
        err.status = 400;
        throw err;
      }

      // Invariant: For institution registration, partner must belong to same institution
      if (isInstitution && institutionId) {
        if (
          !partner.institutionId ||
          partner.institutionId.toString() !== institutionId.toString()
        ) {
          const err = new Error(
            `Partner for '${gp.name}' must belong to your institution.`
          );
          err.status = 400;
          throw err;
        }
      }

      const existingPair = await ConversationPair.findOne({
        programId: gp._id,
        participants: partner._id,
      }).session(session);

      if (existingPair) {
        const err = new Error(
          `Partner ${partner.name} is already paired in another group for program '${gp.name}'.`
        );
        err.status = 400;
        throw err;
      }
    }

    validatedGroupPairs.push({ gp, partnerIds });
  }

  // C. Create Participant inside transaction
  const participantData = {
    name: name.trim(),
    teamId: teamId || undefined,
    groupId: groupId || undefined,
    institutionId: institutionId || undefined,
    image: image || "",
    programs: programs || [],
    programTopics: validProgramTopics,
    totalScore: 0,
    registrationStatus: isInstitution ? "pending" : "approved",
    submittedByInstitution: Boolean(isInstitution),
  };

  if (finalChestNumber !== undefined) {
    participantData.chestNumber = finalChestNumber;
  }

  const newParticipant = new Participant(participantData);

  const createdParticipant = await newParticipant.save({ session });

  // D. Handle ConversationPair creation for Group Programs
  for (const item of validatedGroupPairs) {
    const { gp, partnerIds } = item;
    const gpIdStr = gp._id.toString();

    const topicObj = validProgramTopics.find(
      (pt) => pt.programId.toString() === gpIdStr
    );
    const topicId = topicObj ? topicObj.topicId : null;

    await ConversationPair.create(
      [
        {
          programId: gp._id,
          participants: [createdParticipant._id, ...partnerIds],
          primaryParticipantId: createdParticipant._id,
          teamId,
          groupId,
          topicId,
        },
      ],
      { session }
    );

    // Synchronize partner's programs array
    await Participant.updateMany(
      { _id: { $in: partnerIds } },
      { $addToSet: { programs: gp._id } },
      { session }
    );

    // Synchronize partner's topic if topic is chosen
    if (topicId) {
      await Participant.updateMany(
        { _id: { $in: partnerIds } },
        { $pull: { programTopics: { programId: gp._id } } },
        { session }
      );
      await Participant.updateMany(
        { _id: { $in: partnerIds } },
        { $push: { programTopics: { programId: gp._id, topicId } } },
        { session }
      );
    }
  }

  return createdParticipant;
}

/**
 * Shared individual participant registration service.
 * Supports both Admin registration and Institution individual registration.
 */
async function registerParticipant({
  name,
  chestNumber,
  teamId,
  groupId,
  programs,
  programTopics,
  image,
  groupPartners,
  institutionId,
  autoAllocateChestNumber = false,
  isInstitution = false,
}) {
  // Pre-validate input parameters outside the lock
  const { validProgramTopics } = await validateParticipantInput({
    name,
    teamId,
    groupId,
    programs,
    programTopics,
    institutionId,
    isInstitution,
  });

  const partnerMap = buildPartnerMap(groupPartners);

  // Execute atomic chest allocation & creation under distributed lock
  return await withDistributedLock(
    CHEST_RANGE_MUTEX,
    async (lockHandle) => {
      return lockHandle.runTransaction("registerParticipant", async (session) => {
        return await registerParticipantInternal({
          name,
          chestNumber,
          teamId,
          groupId,
          programs,
          validProgramTopics,
          image,
          partnerMap,
          institutionId,
          autoAllocateChestNumber,
          isInstitution,
          session,
        });
      });
    },
    {
      activeGroupId: groupId,
      maxAcquireAttempts: 15,
      acquireBackoffMs: 80,
      busyMessage:
        "Another participant registration or range modification is currently in progress. Please retry in a few seconds.",
    }
  );
}

/**
 * High-performance, fully ACID batch participant registration service for Excel bulk import.
 *
 * Executes all participant creations inside a SINGLE distributed lock acquisition
 * and a SINGLE MongoDB snapshot transaction.
 *
 * Performance optimization:
 * - Pre-validates all records outside the lock.
 * - Inside the transaction, pre-fetches group range configs and allocated numbers in bulk.
 * - Computes consecutive available chest numbers in memory.
 * - Performs bulk inserts and updates, reducing database round trips from ~400 down to ~5-8.
 * - Atomically commits participant records and BulkImportBatch status within the same transaction.
 *
 * @param {Object} options
 * @param {Array<Object>} options.participants - Array of parsed participant objects
 * @param {string|mongoose.Types.ObjectId} options.institutionId - Institution ObjectId
 * @param {string|mongoose.Types.ObjectId} options.teamId - Team ObjectId
 * @param {boolean} [options.isInstitution=true] - Enforces institution constraints
 * @param {string} [options.importBatchId] - If provided, atomically commits BulkImportBatch
 * @param {string} [options.commitOwnerToken] - Ownership token for BulkImportBatch state transition
 * @returns {Promise<Array<mongoose.Document>>} Array of created Participant documents
 */
async function registerParticipantsBatch({
  participants,
  institutionId,
  teamId,
  isInstitution = true,
  importBatchId = null,
  commitOwnerToken = null,
}) {
  if (!Array.isArray(participants) || participants.length === 0) {
    const err = new Error("No participant records provided for bulk registration.");
    err.status = 400;
    throw err;
  }

  if (participants.length > 100) {
    const err = new Error(
      `Batch contains ${participants.length} records, which exceeds the maximum limit of 100 participants.`
    );
    err.status = 400;
    throw err;
  }

  // 1. Pre-validate all rows before acquiring the distributed lock
  const preparedItems = [];
  const distinctGroupIdsSet = new Set();
  const seenNamesInGroup = new Set();

  for (let i = 0; i < participants.length; i++) {
    const item = participants[i];
    const rowNum = item.rowNumber || i + 2;

    if (!item.name || typeof item.name !== "string" || !item.name.trim()) {
      const err = new Error(`Row ${rowNum}: Participant name cannot be blank.`);
      err.status = 400;
      throw err;
    }

    if (!item.groupId) {
      const err = new Error(`Row ${rowNum}: Category group is required.`);
      err.status = 400;
      throw err;
    }

    // In-batch duplicate name check per category group
    const groupKey = `${item.name.toLowerCase().trim()}_${item.groupId.toString()}`;
    if (seenNamesInGroup.has(groupKey)) {
      const err = new Error(
        `Row ${rowNum}: Duplicate participant '${item.name}' in category group within this workbook.`
      );
      err.status = 400;
      throw err;
    }
    seenNamesInGroup.add(groupKey);

    const { validProgramTopics } = await validateParticipantInput({
      name: item.name,
      teamId,
      groupId: item.groupId,
      programs: item.programs,
      programTopics: item.programTopics,
      institutionId,
      isInstitution,
    }).catch((valErr) => {
      const err = new Error(`Row ${rowNum}: ${valErr.message}`);
      err.status = 400;
      throw err;
    });

    distinctGroupIdsSet.add(item.groupId.toString());

    preparedItems.push({
      rowNumber: rowNum,
      name: item.name.trim(),
      groupId: item.groupId.toString(),
      programs: (item.programs || []).map((p) => (typeof p === "object" ? p._id.toString() : p.toString())),
      validProgramTopics,
      image: item.image || "",
      groupPartners: item.groupPartners || [],
    });
  }

  const distinctGroupIds = Array.from(distinctGroupIdsSet);

  // 2. Execute entire batch inside a single distributed lock and single ACID transaction
  return await withDistributedLock(
    CHEST_RANGE_MUTEX,
    async (lockHandle) => {
      return lockHandle.runTransaction("registerParticipantsBatch", async (session) => {
        if (!isInstitution) {
          // A. Pre-fetch group range configurations in bulk inside the transaction (Admin batch only)
          const rangeConfigs = await ChestNumberConfig.find({
            groupId: { $in: distinctGroupIds },
            isActive: true,
          }).session(session);

          const rangeConfigMap = new Map(
            rangeConfigs.map((rc) => [rc.groupId.toString(), rc])
          );

          // B. Pre-allocate chest numbers in memory per group
          const rowsByGroup = new Map();
          distinctGroupIds.forEach((gid) => rowsByGroup.set(gid, []));
          preparedItems.forEach((item) => {
            rowsByGroup.get(item.groupId).push(item);
          });

          for (const [gid, groupRows] of rowsByGroup.entries()) {
            const config = rangeConfigMap.get(gid);
            if (!config) {
              const err = new Error(
                `Chest number range has not been configured for group ID '${gid}'.`
              );
              err.status = 400;
              throw err;
            }

            const existingInGroup = await Participant.find({
              groupId: gid,
              chestNumber: { $regex: /^\d+$/ },
            })
              .session(session)
              .select("chestNumber")
              .lean();

            const usedNumbers = new Set(
              existingInGroup.map((p) => parseInt(p.chestNumber, 10))
            );

            let currentCandidate = config.startNumber;
            for (const item of groupRows) {
              while (usedNumbers.has(currentCandidate)) {
                currentCandidate++;
              }
              if (currentCandidate > config.endNumber) {
                const err = new Error(
                  `Failed to allocate chest number for participant '${item.name}': Range [${config.startNumber}, ${config.endNumber}] is fully exhausted.`
                );
                err.status = 400;
                err.code = "RANGE_EXHAUSTED";
                throw err;
              }
              item.allocatedChestNumber = String(currentCandidate);
              usedNumbers.add(currentCandidate);
              currentCandidate++;
            }
          }
        } else {
          // Institution bulk imports enter Pending Approval without allocating chest numbers
          const existingInstParticipants = await Participant.find({
            institutionId,
            groupId: { $in: distinctGroupIds },
            registrationStatus: { $ne: "rejected" },
          })
            .session(session)
            .select("name groupId")
            .lean();

          const existingKeySet = new Set(
            existingInstParticipants.map(
              (p) => `${p.name.toLowerCase().trim()}_${p.groupId?.toString()}`
            )
          );

          for (const item of preparedItems) {
            const key = `${item.name.toLowerCase().trim()}_${item.groupId.toString()}`;
            if (existingKeySet.has(key)) {
              const err = new Error(
                `Row ${item.rowNumber}: Participant '${item.name}' is already registered or pending approval in this category group.`
              );
              err.status = 409;
              throw err;
            }
          }
        }

        // C. Pre-generate Participant documents with ObjectIds to resolve in-batch partner references
        const createdByName = new Map();
        const inBatchIdsSet = new Set();
        const participantDocs = [];

        for (const item of preparedItems) {
          const participantId = new mongoose.Types.ObjectId();
          item.generatedId = participantId;
          createdByName.set(item.name.toLowerCase().trim(), participantId);
          inBatchIdsSet.add(participantId.toString());

          const doc = {
            _id: participantId,
            name: item.name,
            teamId: teamId || undefined,
            groupId: item.groupId || undefined,
            institutionId: institutionId || undefined,
            image: item.image || "",
            programs: [...item.programs],
            programTopics: [...item.validProgramTopics],
            totalScore: 0,
            registrationStatus: isInstitution ? "pending" : "approved",
            submittedByInstitution: Boolean(isInstitution),
          };
          if (item.allocatedChestNumber !== undefined) {
            doc.chestNumber = item.allocatedChestNumber;
          }
          participantDocs.push(doc);
        }

        const participantDocMap = new Map(
          participantDocs.map((doc) => [doc._id.toString(), doc])
        );

        // D. Resolve conversation partners and validate pairs
        const conversationPairsToCreate = [];
        const externalPartnerUpdates = [];

        // Pre-fetch all programs referenced in the batch
        const allProgramIds = Array.from(
          new Set(preparedItems.flatMap((item) => item.programs))
        );
        const programDocs = await Program.find({ _id: { $in: allProgramIds } }).session(session);
        const programMap = new Map(programDocs.map((p) => [p._id.toString(), p]));

        for (const item of preparedItems) {
          const groupPrograms = item.programs
            .map((pid) => programMap.get(pid))
            .filter((p) => p && p.isConversation === true);

          if (groupPrograms.length === 0) continue;

          for (const gp of groupPrograms) {
            const gpIdStr = gp._id.toString();
            const partnerIds = [];

            if (Array.isArray(item.groupPartners)) {
              for (const partnerRef of item.groupPartners) {
                if (typeof partnerRef === "object" && partnerRef.inBatchName) {
                  const partnerId = createdByName.get(
                    partnerRef.inBatchName.toLowerCase().trim()
                  );
                  if (!partnerId) {
                    const err = new Error(
                      `Row ${item.rowNumber}: In-batch partner '${partnerRef.inBatchName}' not found in workbook.`
                    );
                    err.status = 400;
                    throw err;
                  }
                  partnerIds.push(partnerId);
                } else if (partnerRef) {
                  partnerIds.push(
                    typeof partnerRef === "object" ? partnerRef : partnerRef.toString()
                  );
                }
              }
            }

            if (partnerIds.length === 0) {
              const err = new Error(
                `Row ${item.rowNumber}: Conversation program '${gp.name}' requires a conversation partner.`
              );
              err.status = 400;
              throw err;
            }

            const topicObj = item.validProgramTopics.find(
              (pt) => pt.programId.toString() === gpIdStr
            );
            const topicId = topicObj ? topicObj.topicId : null;

            // Check partners: distinguish between in-batch and external DB partners
            for (const pId of partnerIds) {
              const pIdStr = pId.toString();

              if (inBatchIdsSet.has(pIdStr)) {
                // In-batch partner: synchronize programs and programTopics directly on document
                const inBatchDoc = participantDocMap.get(pIdStr);
                if (inBatchDoc) {
                  if (!inBatchDoc.programs.some((p) => p.toString() === gpIdStr)) {
                    inBatchDoc.programs.push(gp._id);
                  }
                  if (
                    topicId &&
                    !inBatchDoc.programTopics.some((pt) => pt.programId.toString() === gpIdStr)
                  ) {
                    inBatchDoc.programTopics.push({ programId: gp._id, topicId });
                  }
                }
                continue;
              }

              // External partner: validate against database
              const partner = await Participant.findById(pId).session(session);
              if (!partner) {
                const err = new Error(
                  `Row ${item.rowNumber}: Partner '${pId}' not found.`
                );
                err.status = 400;
                throw err;
              }
              if (partner.teamId?.toString() !== teamId?.toString()) {
                const err = new Error(
                  `Row ${item.rowNumber}: Partner '${partner.name}' must belong to the same Team.`
                );
                err.status = 400;
                throw err;
              }
              if (partner.groupId?.toString() !== item.groupId) {
                const err = new Error(
                  `Row ${item.rowNumber}: Partner '${partner.name}' must belong to the same Group.`
                );
                err.status = 400;
                throw err;
              }
              if (isInstitution && institutionId) {
                if (
                  !partner.institutionId ||
                  partner.institutionId.toString() !== institutionId.toString()
                ) {
                  const err = new Error(
                    `Row ${item.rowNumber}: Partner '${partner.name}' must belong to your institution.`
                  );
                  err.status = 400;
                  throw err;
                }
              }

              const existingPair = await ConversationPair.findOne({
                programId: gp._id,
                participants: partner._id,
              }).session(session);

              if (existingPair) {
                const err = new Error(
                  `Row ${item.rowNumber}: Partner '${partner.name}' is already paired in another group for program '${gp.name}'.`
                );
                err.status = 400;
                throw err;
              }

              externalPartnerUpdates.push({ partnerId: partner._id, programId: gp._id, topicId });
            }

            conversationPairsToCreate.push({
              programId: gp._id,
              participants: [item.generatedId, ...partnerIds],
              primaryParticipantId: item.generatedId,
              teamId,
              groupId: item.groupId,
              topicId,
            });
          }
        }

        // E. Bulk Insert Participants (Single database command)
        const insertedParticipants = await Participant.insertMany(participantDocs, {
          session,
          ordered: true,
        });

        // F. Bulk Insert Conversation Pairs (if any)
        if (conversationPairsToCreate.length > 0) {
          await ConversationPair.insertMany(conversationPairsToCreate, {
            session,
            ordered: true,
          });
        }

        // G. Update external partners programs & topic synchronization (if any)
        for (const ext of externalPartnerUpdates) {
          await Participant.updateOne(
            { _id: ext.partnerId },
            { $addToSet: { programs: ext.programId } },
            { session }
          );

          if (ext.topicId) {
            await Participant.updateOne(
              { _id: ext.partnerId },
              { $pull: { programTopics: { programId: ext.programId } } },
              { session }
            );
            await Participant.updateOne(
              { _id: ext.partnerId },
              { $push: { programTopics: { programId: ext.programId, topicId: ext.topicId } } },
              { session }
            );
          }
        }

        // H. Atomic BulkImportBatch status transition within the transaction
        if (importBatchId && commitOwnerToken) {
          const batchUpdate = await BulkImportBatch.findOneAndUpdate(
            {
              importBatchId,
              institutionId,
              commitOwnerToken,
              status: "committing",
            },
            {
              $set: {
                status: "committed",
                committedAt: new Date(),
                commitOwnerToken: null,
                commitLeaseExpiresAt: null,
                // Keep committed batch record for 7 days to support response recovery
                expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                result: {
                  totalRegistered: insertedParticipants.length,
                  registeredCount: insertedParticipants.length,
                  participants: insertedParticipants.map((p) => ({
                    _id: p._id,
                    name: p.name,
                    chestNumber: p.chestNumber || null,
                    registrationStatus: p.registrationStatus,
                    groupId: p.groupId,
                    teamId: p.teamId,
                    programs: p.programs,
                  })),
                },
              },
            },
            { session, returnDocument: "after" }
          );

          if (!batchUpdate) {
            const err = new Error(
              "Commit ownership was lost or batch was concurrently modified. Rolling back registration."
            );
            err.status = 409;
            throw err;
          }
        }

        return insertedParticipants;
      });
    },
    {
      maxAcquireAttempts: 15,
      acquireBackoffMs: 80,
      busyMessage:
        "Another participant registration or range modification is currently in progress. Please retry in a few seconds.",
    }
  );
}

module.exports = {
  validateParticipantInput,
  buildPartnerMap,
  registerParticipantInternal,
  registerParticipant,
  registerParticipantsBatch,
};
