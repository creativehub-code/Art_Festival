const mongoose = require("mongoose");
const Participant = require("../models/Participant");
const Team = require("../models/Team");
const Group = require("../models/Group");
const ConversationPair = require("../models/ConversationPair");
const JudgeMark = require("../models/JudgeMark");
const ProgramResult = require("../models/ProgramResult");
const MarkAuditLog = require("../models/MarkAuditLog");
const ChestNumberConfig = require("../models/ChestNumberConfig");
const Institution = require("../models/Institution");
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
const { registerParticipant } = require("../services/participantRegistrationService");
const sendError = require("../utils/errorResponse");
const { recalculateProgramScoresInternal } = require("./markController");

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// @desc    Search for eligible co-participants for a conversation program
// @route   GET /api/participants/search-eligible?q=<name|chestNo>&primaryId=<id>&teamId=<id>&groupId=<id>&programId=<id>
// @access  Admin
const searchEligible = async (req, res) => {
  try {
    let { q, primaryId, teamId, groupId, excludeId, programId } = req.query;

    let targetTeamId = teamId;
    let targetGroupId = groupId;
    let excludeIds = [];

    if (primaryId) {
      primaryId = String(primaryId);
      excludeIds.push(primaryId);
      const primary = await Participant.findById(primaryId).select("teamId groupId");
      if (!primary) {
        return res.status(404).json({ message: "Primary participant not found" });
      }
      if (!primary.teamId || !primary.groupId) {
        return res.status(400).json({
          message: "Primary participant must have a Team and Group assigned before searching for a partner",
        });
      }
      targetTeamId = primary.teamId.toString();
      targetGroupId = primary.groupId.toString();
    }

    if (excludeId) {
      excludeIds.push(String(excludeId));
    }

    if (!targetTeamId || !targetGroupId) {
      return res.status(400).json({
        message: "teamId and groupId (or primaryId) are required to search for eligible partners",
      });
    }

    q = q ? String(q).trim() : "";
    const safeQuery = escapeRegex(q);
    const searchFilter = q
      ? {
          $or: [
            { name: { $regex: safeQuery, $options: "i" } },
            { chestNumber: { $regex: safeQuery, $options: "i" } },
          ],
        }
      : {};

    // Exclude participants already paired in this program (if programId provided)
    if (programId) {
      const pairs = await ConversationPair.find({ programId }).select("participants");
      for (const pair of pairs) {
        for (const pId of pair.participants) {
          if (!primaryId || pId.toString() !== primaryId) {
            excludeIds.push(pId.toString());
          }
        }
      }
    }

    const eligible = await Participant.find({
      ...Participant.OFFICIAL_FILTER,
      ...searchFilter,
      teamId: targetTeamId,   // MUST be same team
      groupId: targetGroupId, // MUST be same group
      _id: { $nin: excludeIds }, // Exclude self & already paired participants
    })
      .select("-image")
      .populate("teamId", "name")
      .populate("groupId", "name")
      .limit(20);

    res.json(eligible);
  } catch (error) {
    sendError(res, 500, "Failed to search eligible participants", error);
  }
};

// @desc    Get all participants (Lightweight - No Image)
// @route   GET /api/participants
// @access  Public (Read-only), Admin/Judge (Read-only)
const getParticipants = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const skip = (page - 1) * limit;

    const { groupId, teamId, institutionId, search } = req.query;

    let query = { ...Participant.OFFICIAL_FILTER };
    if (groupId) query.groupId = groupId;
    if (teamId) query.teamId = teamId;
    if (institutionId) query.institutionId = institutionId;
    if (search) {
      const safeSearch = escapeRegex(search.trim());
      query.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { chestNumber: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const [participants, total] = await Promise.all([
      Participant.find(query)
        .select("-image")
        .populate("teamId", "name")
        .populate("groupId", "name")
        .populate("institutionId", "name code")
        .populate("programs", "name language")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Participant.countDocuments(query)
    ]);
    res.json({ data: participants, total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve participants", error);
  }
};

// @desc    Get participants filtered by their program language (for judges)
// @route   GET /api/participants/by-language?language=Malayalam
// @access  Judge / Admin
const getParticipantsByLanguage = async (req, res) => {
  try {
    let { language } = req.query;
    if (!language) {
      return res.status(400).json({ message: "language query param required" });
    }
    
    // Security: Forced to be a string to prevent NoSQL injection (e.g., passing $ne: null)
    language = String(language);

    // Find all programs with that language first
    const Program = require("../models/Program");
    const programs = await Program.find({ language }).select("_id");
    const programIds = programs.map((p) => p._id);

    const participants = await Participant.find({
      ...Participant.OFFICIAL_FILTER,
      programs: { $in: programIds },
    })
      .select("-image")
      .populate("teamId", "name")
      .populate("groupId", "name")
      .populate("programs", "name language topics")
      .sort({ createdAt: 1 });

    res.json(participants);
  } catch (error) {
    sendError(res, 500, "Failed to retrieve participants by language", error);
  }
};

// @desc    Get single participant (No Image)
// @route   GET /api/participants/:id
// @access  Public/Admin
const getParticipantById = async (req, res) => {
  try {
    const participant = await Participant.findById(req.params.id)
      .select("-image") // Exclude image, use /photo endpoint
      .populate("teamId", "name")
      .populate("groupId", "name")
      .populate("programs", "name language isConversation");

    if (!participant) {
      return res.status(404).json({ message: "Participant not found" });
    }

    const conversationPairs = await ConversationPair.find({ participants: participant._id })
      .populate("participants", "name chestNumber teamId groupId")
      .populate("programId", "name language isConversation");

    res.json({
      ...participant.toObject(),
      conversationPairs,
    });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve participant", error);
  }
};

// @desc    Get participant photo
// @route   GET /api/participants/:id/photo
// @access  Public
const getParticipantPhoto = async (req, res) => {
  try {
    const participant = await Participant.findById(req.params.id).select(
      "image",
    );

    if (!participant || !participant.image) {
      return res.status(404).send("Photo not found");
    }

    const matches = participant.image.match(
      /^data:([A-Za-z-+\/]+);base64,(.+)$/,
    );
    if (!matches || matches.length !== 3) {
      return res.status(400).send("Invalid image data");
    }

    const type = matches[1];
    const buffer = Buffer.from(matches[2], "base64");

    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": buffer.length,
    });
    res.end(buffer);
  } catch (error) {
    sendError(res, 500, "Failed to retrieve participant photo", error);
  }
};

// @desc    Create a participant
// @route   POST /api/participants
// @access  Admin
const createParticipant = async (req, res) => {
  try {
    const participant = await registerParticipant({
      name: req.body.name,
      chestNumber: req.body.chestNumber,
      teamId: req.body.teamId || undefined,
      groupId: req.body.groupId || undefined,
      programs: req.body.programs,
      programTopics: req.body.programTopics,
      image: req.body.image,
      groupPartners: req.body.groupPartners,
      institutionId: req.body.institutionId || undefined,
      autoAllocateChestNumber:
        !req.body.chestNumber || String(req.body.chestNumber).trim() === "",
      isInstitution: false,
    });

    res.status(201).json(participant);
  } catch (error) {
    if (error && typeof error.status === "number") {
      return res.status(error.status).json({ message: error.message });
    }
    if (
      error instanceof LockAcquisitionTimeoutError ||
      error.name === "LockAcquisitionTimeoutError" ||
      error instanceof LockOwnershipLostError ||
      error.name === "LockOwnershipLostError"
    ) {
      return res.status(409).json({ message: error.message });
    }
    sendError(res, 400, "Failed to create participant", error);
  }
};

// @desc    Update participant
// @route   PUT /api/participants/:id
// @access  Admin
const updateParticipant = async (req, res) => {
  try {
    const updatedParticipant = await withDistributedLock(
      CHEST_RANGE_MUTEX,
      async (lockHandle) => {
        return lockHandle.runTransaction("updateParticipant", async (session) => {
          const participant = await Participant.findById(req.params.id).session(session);

          if (!participant) {
            const err = new Error("Participant not found");
            err.status = 404;
            throw err;
          }

          // Security: Whitelist fields to prevent mass assignment
          const { name, chestNumber, programs, programTopics, image, groupPartners } = req.body;
          const teamId = req.body.teamId || undefined;
          const groupId = req.body.groupId || undefined;
          const updateData = {};
          if (name !== undefined) updateData.name = name;

          if (chestNumber !== undefined) {
            let normalizedChestNumber = normalizeChestNumber(chestNumber);

            const existingDup = await Participant.findOne({
              chestNumber: normalizedChestNumber,
              _id: { $ne: req.params.id },
            }).session(session);

            if (existingDup) {
              const err = new Error("Participant with this chest number already exists");
              err.status = 400;
              throw err;
            }

            const targetGroupId = groupId !== undefined ? groupId : participant.groupId;
            if (targetGroupId) {
              const groupRange = await ChestNumberConfig.findOne({
                groupId: targetGroupId,
                isActive: true,
              }).session(session);

              if (groupRange) {
                const numVal = parseInt(normalizedChestNumber, 10);
                if (numVal < groupRange.startNumber || numVal > groupRange.endNumber) {
                  const err = new Error(
                    `Chest number '${normalizedChestNumber}' is outside the valid range [${groupRange.startNumber}, ${groupRange.endNumber}] configured for this group`
                  );
                  err.status = 400;
                  throw err;
                }
              }
            }

            updateData.chestNumber = normalizedChestNumber;
          } else if (groupId !== undefined && groupId?.toString() !== participant.groupId?.toString()) {
            const groupRange = await ChestNumberConfig.findOne({
              groupId,
              isActive: true,
            }).session(session);

            if (groupRange) {
              let numVal = null;
              try {
                numVal = parseInt(normalizeChestNumber(participant.chestNumber), 10);
              } catch (e) {
                // ignore non-integer legacy chest numbers
              }

              if (numVal !== null && (numVal < groupRange.startNumber || numVal > groupRange.endNumber)) {
                const err = new Error(
                  `Cannot move participant to this group: their current chest number '${participant.chestNumber}' is outside the group's range [${groupRange.startNumber}, ${groupRange.endNumber}]`
                );
                err.status = 400;
                throw err;
              }
            }
          }

          if (teamId !== undefined) updateData.teamId = teamId;
          if (groupId !== undefined) updateData.groupId = groupId;
          if (programs !== undefined) updateData.programs = programs;
          if (image !== undefined) updateData.image = image;

          // Handle programTopics logic
          let finalPrograms = programs !== undefined ? programs : participant.programs.map(p => p.toString());
          let incomingProgramTopics = programTopics !== undefined ? programTopics : participant.programTopics || [];

          let validProgramTopics = [];
          if (incomingProgramTopics && Array.isArray(incomingProgramTopics) && incomingProgramTopics.length > 0) {
            const Program = require("../models/Program");
            const programIds = incomingProgramTopics.map(pt => pt.programId);
            const programsData = await Program.find({ _id: { $in: programIds } }).session(session);
            const programsMap = Object.fromEntries(programsData.map(p => [p._id.toString(), p]));

            const uniquePrograms = new Set();
            for (const pt of incomingProgramTopics) {
              if (!pt.programId || !pt.topicId) continue;
              const pidStr = pt.programId.toString();
              const tidStr = pt.topicId.toString();

              if (uniquePrograms.has(pidStr)) {
                const err = new Error("A participant can only have one topic per program");
                err.status = 400;
                throw err;
              }

              if (!finalPrograms.some(p => p.toString() === pidStr)) {
                continue;
              }

              uniquePrograms.add(pidStr);

              const program = programsMap[pidStr];
              if (!program) {
                const err = new Error(`Program ${pidStr} not found`);
                err.status = 400;
                throw err;
              }

              const topicExists = program.topics.some(t => t._id.toString() === tidStr);
              if (!topicExists) {
                const err = new Error("Topic does not belong to the selected program");
                err.status = 400;
                throw err;
              }

              validProgramTopics.push({ programId: pt.programId, topicId: pt.topicId });
            }
          }
          updateData.programTopics = validProgramTopics;

          const finalTeamId = updateData.teamId !== undefined ? updateData.teamId : participant.teamId?.toString();
          const finalGroupId = updateData.groupId !== undefined ? updateData.groupId : participant.groupId?.toString();

          // Group Program & Partner Requirement Handling
          const Program = require("../models/Program");
          const programDocs = await Program.find({ _id: { $in: finalPrograms } }).session(session);
          const groupPrograms = programDocs.filter(p => p.isConversation === true);

          const partnerMap = new Map();
          if (Array.isArray(groupPartners)) {
            groupPartners.forEach(gp => {
              if (gp.programId) {
                let pIds = [];
                if (Array.isArray(gp.partnerIds)) pIds = gp.partnerIds.map(id => id.toString());
                else if (Array.isArray(gp.partnerId)) pIds = gp.partnerId.map(id => id.toString());
                else if (gp.partnerId) pIds = [gp.partnerId.toString()];
                partnerMap.set(gp.programId.toString(), pIds);
              }
            });
          } else if (groupPartners && typeof groupPartners === 'object') {
            Object.entries(groupPartners).forEach(([pid, val]) => {
              let pIds = [];
              if (Array.isArray(val)) pIds = val.map(id => id.toString());
              else if (val && typeof val === 'object' && Array.isArray(val.partnerIds)) pIds = val.partnerIds.map(id => id.toString());
              else if (val) pIds = [val.toString()];
              partnerMap.set(pid.toString(), pIds);
            });
          }

          const existingPairs = await ConversationPair.find({ participants: participant._id }).session(session);
          const existingPairByProg = new Map(existingPairs.map(cp => [cp.programId.toString(), cp]));

          const validatedPairsToProcess = [];
          for (const gp of groupPrograms) {
            const gpIdStr = gp._id.toString();
            const existingPair = existingPairByProg.get(gpIdStr);
            let incomingPartnerIds = partnerMap.get(gpIdStr);

            if (existingPair) {
              if (!incomingPartnerIds) {
                incomingPartnerIds = existingPair.participants
                  .filter(p => p.toString() !== participant._id.toString())
                  .map(p => p.toString());
              }

              if (incomingPartnerIds.length === 0) {
                const err = new Error(`Group program '${gp.name}' requires at least 1 partner participant (minimum 2 total).`);
                err.status = 400;
                throw err;
              }

              if (new Set(incomingPartnerIds).size !== incomingPartnerIds.length) {
                const err = new Error(`Duplicate partner selected for group program '${gp.name}'.`);
                err.status = 400;
                throw err;
              }

              if (incomingPartnerIds.includes(participant._id.toString())) {
                const err = new Error(`Cannot select participant as their own partner.`);
                err.status = 400;
                throw err;
              }

              for (const partnerId of incomingPartnerIds) {
                const partner = await Participant.findById(partnerId).session(session);
                if (!partner) {
                  const err = new Error(`Partner for group program '${gp.name}' not found.`);
                  err.status = 400;
                  throw err;
                }
                if (partner.teamId?.toString() !== finalTeamId?.toString()) {
                  const err = new Error(`Partner for '${gp.name}' must belong to the same Team.`);
                  err.status = 400;
                  throw err;
                }
                if (partner.groupId?.toString() !== finalGroupId?.toString()) {
                  const err = new Error(`Partner for '${gp.name}' must belong to the same Group.`);
                  err.status = 400;
                  throw err;
                }
                const otherPair = await ConversationPair.findOne({
                  programId: gp._id,
                  participants: partner._id,
                  _id: { $ne: existingPair._id }
                }).session(session);
                if (otherPair) {
                  const err = new Error(`Partner ${partner.name} is already paired in another group for program '${gp.name}'.`);
                  err.status = 400;
                  throw err;
                }
              }

              const oldPartnerIds = existingPair.participants
                .filter(p => p.toString() !== participant._id.toString())
                .map(p => p.toString());

              const addedPartnerIds = incomingPartnerIds.filter(id => !oldPartnerIds.includes(id));
              const removedPartnerIds = oldPartnerIds.filter(id => !incomingPartnerIds.includes(id));

              validatedPairsToProcess.push({
                gp,
                partnerIds: incomingPartnerIds,
                existingPair,
                isNew: false,
                addedPartnerIds,
                removedPartnerIds,
              });
            } else {
              // Newly added Group Program
              if (!incomingPartnerIds || incomingPartnerIds.length === 0) {
                const err = new Error(`Group program '${gp.name}' requires at least 1 partner participant (minimum 2 total).`);
                err.status = 400;
                throw err;
              }

              if (new Set(incomingPartnerIds).size !== incomingPartnerIds.length) {
                const err = new Error(`Duplicate partner selected for group program '${gp.name}'.`);
                err.status = 400;
                throw err;
              }

              if (incomingPartnerIds.includes(participant._id.toString())) {
                const err = new Error(`Cannot select participant as their own partner.`);
                err.status = 400;
                throw err;
              }

              for (const partnerId of incomingPartnerIds) {
                const partner = await Participant.findById(partnerId).session(session);
                if (!partner) {
                  const err = new Error(`Partner for group program '${gp.name}' not found.`);
                  err.status = 400;
                  throw err;
                }
                if (partner.teamId?.toString() !== finalTeamId?.toString()) {
                  const err = new Error(`Partner for '${gp.name}' must belong to the same Team.`);
                  err.status = 400;
                  throw err;
                }
                if (partner.groupId?.toString() !== finalGroupId?.toString()) {
                  const err = new Error(`Partner for '${gp.name}' must belong to the same Group.`);
                  err.status = 400;
                  throw err;
                }
                const otherPair = await ConversationPair.findOne({
                  programId: gp._id,
                  participants: partner._id
                }).session(session);
                if (otherPair) {
                  const err = new Error(`Partner ${partner.name} is already paired in another group for program '${gp.name}'.`);
                  err.status = 400;
                  throw err;
                }
              }

              validatedPairsToProcess.push({
                gp,
                partnerIds: incomingPartnerIds,
                isNew: true,
                addedPartnerIds: incomingPartnerIds,
                removedPartnerIds: [],
              });
            }
          }

          const finalProgramSet = new Set(finalPrograms.map(p => p.toString()));
          const removedPairs = existingPairs.filter(cp => !finalProgramSet.has(cp.programId.toString()));

          // Process Group Program Pairs
          for (const item of validatedPairsToProcess) {
            const { gp, partnerIds, existingPair, isNew, addedPartnerIds, removedPartnerIds } = item;
            const gpIdStr = gp._id.toString();
            const topicObj = validProgramTopics.find(pt => pt.programId.toString() === gpIdStr);
            const topicId = topicObj ? topicObj.topicId : null;

            if (isNew) {
              await ConversationPair.create([{
                programId: gp._id,
                participants: [participant._id, ...partnerIds],
                primaryParticipantId: participant._id,
                teamId: finalTeamId,
                groupId: finalGroupId,
                topicId,
              }], { session });

              await Participant.updateMany(
                { _id: { $in: partnerIds } },
                { $addToSet: { programs: gp._id } },
                { session }
              );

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
            } else {
              // Update existing pair
              existingPair.participants = [participant._id, ...partnerIds];
              if (!existingPair.primaryParticipantId || !existingPair.participants.some(p => p.toString() === existingPair.primaryParticipantId.toString())) {
                existingPair.primaryParticipantId = participant._id;
              }
              if (topicId !== undefined) existingPair.topicId = topicId;
              await existingPair.save({ session });

              if (addedPartnerIds.length > 0) {
                await Participant.updateMany(
                  { _id: { $in: addedPartnerIds } },
                  { $addToSet: { programs: gp._id } },
                  { session }
                );
                if (topicId) {
                  await Participant.updateMany(
                    { _id: { $in: addedPartnerIds } },
                    { $pull: { programTopics: { programId: gp._id } } },
                    { session }
                  );
                  await Participant.updateMany(
                    { _id: { $in: addedPartnerIds } },
                    { $push: { programTopics: { programId: gp._id, topicId } } },
                    { session }
                  );
                }
              }

              if (removedPartnerIds.length > 0) {
                for (const rId of removedPartnerIds) {
                  const otherPairCount = await ConversationPair.countDocuments({
                    programId: gp._id,
                    participants: rId,
                    _id: { $ne: existingPair._id }
                  }).session(session);

                  if (otherPairCount === 0) {
                    await Participant.findByIdAndUpdate(
                      rId,
                      {
                        $pull: {
                          programs: gp._id,
                          programTopics: { programId: gp._id }
                        }
                      },
                      { session }
                    );
                  }
                }
              }
            }
          }

          // Process removed Group Programs
          for (const cp of removedPairs) {
            if (cp.participants.length > 2) {
              cp.participants = cp.participants.filter(p => p.toString() !== participant._id.toString());
              if (cp.primaryParticipantId?.toString() === participant._id.toString()) {
                cp.primaryParticipantId = cp.participants[0];
              }
              await cp.save({ session });
            } else {
              await ConversationPair.findByIdAndDelete(cp._id).session(session);
            }
          }

          // Group Program Topic Synchronization for any remaining topic changes
          if (validProgramTopics.length > 0) {
            for (const pt of validProgramTopics) {
              const programIdStr = pt.programId.toString();
              const newTopicIdStr = pt.topicId.toString();

              const conversationPair = await ConversationPair.findOne({
                programId: pt.programId,
                participants: participant._id
              }).session(session);

              if (conversationPair) {
                const currentPairTopicIdStr = conversationPair.topicId ? conversationPair.topicId.toString() : null;
                if (currentPairTopicIdStr !== newTopicIdStr) {
                  conversationPair.topicId = pt.topicId;
                  await conversationPair.save({ session });

                  const otherMembers = conversationPair.participants.filter(
                    id => id.toString() !== participant._id.toString()
                  );

                  if (otherMembers.length > 0) {
                    const otherParticipants = await Participant.find({ _id: { $in: otherMembers } }).session(session);

                    for (const otherP of otherParticipants) {
                      let pTopics = [...(otherP.programTopics || [])];
                      const existingIdx = pTopics.findIndex(t => t.programId && t.programId.toString() === programIdStr);
                      if (existingIdx !== -1) {
                        pTopics.splice(existingIdx, 1);
                      }
                      pTopics.push({ programId: pt.programId, topicId: pt.topicId });
                      otherP.programTopics = pTopics;
                      await otherP.save({ session });
                    }
                  }
                }
              }
            }
          }

          // Finally update the current participant
          const finalUpdated = await Participant.findByIdAndUpdate(
            req.params.id,
            updateData,
            { new: true, runValidators: true, session },
          );

          if (!finalUpdated) {
            const err = new Error("Participant not found");
            err.status = 404;
            throw err;
          }

          return finalUpdated;
        });
      },
      {
        maxAcquireAttempts: 15,
        acquireBackoffMs: 80,
        busyMessage: "Another participant registration or range modification is currently in progress. Please retry in a few seconds.",
      }
    );

    res.json(updatedParticipant);
  } catch (error) {
    if (error && typeof error.status === "number") {
      return res.status(error.status).json({ message: error.message });
    }
    if (error.message === "PARTICIPANT_NOT_FOUND" || error.message === "Participant not found") {
      return res.status(404).json({ message: "Participant not found" });
    }
    if (
      error instanceof LockAcquisitionTimeoutError ||
      error.name === "LockAcquisitionTimeoutError" ||
      error instanceof LockOwnershipLostError ||
      error.name === "LockOwnershipLostError"
    ) {
      return res.status(409).json({ message: error.message });
    }
    sendError(res, 400, "Failed to update participant", error);
  }
};

// @desc    Delete participant
// @route   DELETE /api/participants/:id
// @access  Admin
const deleteParticipant = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const { id } = req.params;

    await session.withTransaction(async () => {
      const participant = await Participant.findById(id).session(session);

      if (!participant) {
        throw new Error("PARTICIPANT_NOT_FOUND");
      }

      // Collect all affected program IDs before deletion
      const affectedProgramIds = new Set();
      if (participant.programs && Array.isArray(participant.programs)) {
        participant.programs.forEach((pId) => affectedProgramIds.add(pId.toString()));
      }
      if (participant.programTopics && Array.isArray(participant.programTopics)) {
        participant.programTopics.forEach((pt) => {
          if (pt.programId) affectedProgramIds.add(pt.programId.toString());
        });
      }

      const judgeMarks = await JudgeMark.find({ participantId: id }).session(session);
      const markIds = judgeMarks.map((m) => m._id);
      judgeMarks.forEach((m) => affectedProgramIds.add(m.programId.toString()));

      const conversationPairs = await ConversationPair.find({ participants: id }).session(session);
      conversationPairs.forEach((cp) => affectedProgramIds.add(cp.programId.toString()));

      const progResults = await ProgramResult.find({
        $or: [{ participantId: id }, { participantIds: id }],
      }).session(session);
      progResults.forEach((pr) => affectedProgramIds.add(pr.programId.toString()));

      // Delete MarkAuditLogs (referencing either participantId or the deleted JudgeMark IDs)
      await MarkAuditLog.deleteMany(
        { $or: [{ participantId: id }, { markId: { $in: markIds } }] },
        { session }
      );

      // Delete JudgeMarks for this participant
      await JudgeMark.deleteMany({ participantId: id }, { session });

      // Handle ConversationPairs and their associated ProgramResults
      for (const pair of conversationPairs) {
        const remainingParticipants = pair.participants.filter(
          (pId) => pId.toString() !== id.toString()
        );

        if (remainingParticipants.length < 2) {
          // Member count < 2: Delete pair and delete associated ProgramResult
          await ConversationPair.findByIdAndDelete(pair._id, { session });
          await ProgramResult.deleteMany(
            {
              programId: pair.programId,
              $or: [{ participantId: id }, { participantIds: id }],
            },
            { session }
          );
        } else {
          // Member count >= 2: Keep pair, update members and primary participant
          let newPrimaryId = pair.primaryParticipantId;
          if (
            pair.primaryParticipantId &&
            pair.primaryParticipantId.toString() === id.toString()
          ) {
            newPrimaryId = remainingParticipants[0];
          }

          pair.participants = remainingParticipants;
          pair.primaryParticipantId = newPrimaryId;
          await pair.save({ session });

          // Update corresponding ProgramResult (keep result for surviving group)
          const pairResults = await ProgramResult.find({
            programId: pair.programId,
            $or: [{ participantId: id }, { participantIds: id }],
          }).session(session);

          for (const resDoc of pairResults) {
            resDoc.participantIds = resDoc.participantIds.filter(
              (pId) => pId.toString() !== id.toString()
            );
            if (
              resDoc.participantId &&
              resDoc.participantId.toString() === id.toString()
            ) {
              resDoc.participantId = newPrimaryId;
            }
            await resDoc.save({ session });
          }
        }
      }

      // Delete individual (non-conversation) ProgramResults for this participant
      await ProgramResult.deleteMany(
        { participantId: id, isConversation: { $ne: true } },
        { session }
      );

      // Delete the participant document
      await Participant.findByIdAndDelete(id, { session });

      // Recalculate scores for all affected programs within the transaction
      for (const programIdStr of affectedProgramIds) {
        await recalculateProgramScoresInternal(programIdStr, session, { force: true });
      }
    });

    res.json({ message: "Participant removed" });
  } catch (error) {
    if (error.message === "PARTICIPANT_NOT_FOUND") {
      return res.status(404).json({ message: "Participant not found" });
    }
    sendError(res, 500, "Failed to delete participant", error);
  } finally {
    await session.endSession();
  }
};

// @desc    Get pending institution participant submissions (Admin Approval Queue)
// @route   GET /api/participants/pending
// @access  Admin
const getPendingParticipants = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 50), 200);
    const skip = (page - 1) * limit;

    const { groupId, institutionId, search } = req.query;
    const query = { registrationStatus: "pending" };

    if (groupId) query.groupId = groupId;
    if (institutionId) query.institutionId = institutionId;
    if (search && String(search).trim()) {
      const safeSearch = escapeRegex(String(search).trim());
      query.name = { $regex: safeSearch, $options: "i" };
    }

    const [participants, total] = await Promise.all([
      Participant.find(query)
        .select("-image")
        .populate("teamId", "name")
        .populate("groupId", "name")
        .populate("institutionId", "name code")
        .populate("programs", "name language")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Participant.countDocuments(query),
    ]);

    res.json({ data: participants, total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    sendError(res, 500, "Failed to retrieve pending participants", error);
  }
};

// @desc    Approve a pending institution participant and atomically allocate chest number
// @route   POST /api/participants/:id/approve
// @access  Admin
const approvePendingParticipant = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid participant ID" });
    }

    // Pre-fetch groupId so lock options can include activeGroupId if available
    const preCheck = await Participant.findById(id).select("groupId registrationStatus").lean();
    if (!preCheck) {
      return res.status(404).json({ message: "Participant submission not found" });
    }

    const result = await withDistributedLock(
      CHEST_RANGE_MUTEX,
      async (lockHandle) => {
        return lockHandle.runTransaction("approvePendingParticipant", async (session) => {
          const participant = await Participant.findById(id).session(session);
          if (!participant) {
            const err = new Error("Participant submission not found");
            err.status = 404;
            throw err;
          }

          // Idempotent repeat approval check
          if (participant.registrationStatus === "approved" && participant.chestNumber) {
            return { alreadyApproved: true, participantId: participant._id };
          }

          if (participant.registrationStatus === "rejected") {
            const err = new Error("Cannot approve a rejected participant submission.");
            err.status = 409;
            throw err;
          }

          if (participant.registrationStatus !== "pending") {
            const err = new Error("Participant submission is not in pending state.");
            err.status = 409;
            throw err;
          }

          if (!participant.groupId) {
            const err = new Error("Participant must have a valid category group before approval.");
            err.status = 400;
            throw err;
          }

          // Verify owning institution is active and not undergoing/failed deletion
          if (participant.institutionId) {
            const inst = await Institution.findById(participant.institutionId)
              .select("_id isActive deletionStatus")
              .session(session);
            if (!inst || !inst.isActive || (inst.deletionStatus && inst.deletionStatus !== "none")) {
              const err = new Error(
                "Cannot approve participant: owning institution is inactive or undergoing deletion."
              );
              err.status = 409;
              throw err;
            }
          }

          const groupExists = await Group.findById(participant.groupId).session(session);
          if (!groupExists) {
            const err = new Error("Assigned category group does not exist.");
            err.status = 400;
            throw err;
          }

          // Allocate chest number inside transaction using existing range safety logic
          const nextAlloc = await findNextAvailableChestNumber(participant.groupId, session);

          participant.chestNumber = nextAlloc.nextChestNumber;
          participant.registrationStatus = "approved";
          participant.approvedBy = req.user?._id || null;
          participant.approvedAt = new Date();
          participant.rejectedBy = null;
          participant.rejectedAt = null;
          participant.rejectionReason = "";

          await participant.save({ session });

          return { alreadyApproved: false, participantId: participant._id };
        });
      },
      {
        activeGroupId: preCheck.groupId,
        maxAcquireAttempts: 15,
        acquireBackoffMs: 80,
        busyMessage:
          "Another participant approval or chest range operation is in progress. Please retry in a few seconds.",
      }
    );

    const populated = await Participant.findById(result.participantId)
      .select("-image")
      .populate("teamId", "name")
      .populate("groupId", "name")
      .populate("institutionId", "name code")
      .populate("programs", "name language");

    return res.status(200).json({
      success: true,
      alreadyApproved: result.alreadyApproved,
      message: result.alreadyApproved
        ? `Participant is already approved with Chest #${populated.chestNumber}.`
        : `Participant approved and assigned Chest #${populated.chestNumber}.`,
      participant: populated,
    });
  } catch (error) {
    if (error && typeof error.status === "number") {
      return res.status(error.status).json({ message: error.message });
    }
    if (error?.code === "RANGE_NOT_CONFIGURED" || error?.code === "RANGE_EXHAUSTED") {
      return res.status(400).json({ message: error.message, code: error.code });
    }
    if (
      error instanceof LockAcquisitionTimeoutError ||
      error.name === "LockAcquisitionTimeoutError" ||
      error instanceof LockOwnershipLostError ||
      error.name === "LockOwnershipLostError"
    ) {
      return res.status(409).json({ message: error.message });
    }
    sendError(res, 500, "Failed to approve participant", error);
  }
};

// @desc    Reject a pending institution participant submission
// @route   POST /api/participants/:id/reject
// @access  Admin
const rejectPendingParticipant = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid participant ID" });
    }

    const rawReason = req.body?.reason ?? req.body?.rejectionReason ?? "";
    const rejectionReason = typeof rawReason === "string" ? rawReason.trim() : "";
    if (!rejectionReason) {
      return res.status(400).json({ message: "Rejection reason is required" });
    }

    const participant = await Participant.findById(id);
    if (!participant) {
      return res.status(404).json({ message: "Participant submission not found" });
    }

    if (participant.registrationStatus === "approved") {
      return res.status(409).json({ message: "Cannot reject an already approved participant." });
    }

    if (participant.registrationStatus === "rejected") {
      return res.status(409).json({ message: "Participant submission is already rejected." });
    }

    participant.registrationStatus = "rejected";
    participant.rejectionReason = rejectionReason;
    participant.rejectedBy = req.user?._id || null;
    participant.rejectedAt = new Date();
    participant.chestNumber = undefined;

    await participant.save();

    const populated = await Participant.findById(participant._id)
      .select("-image")
      .populate("teamId", "name")
      .populate("groupId", "name")
      .populate("institutionId", "name code")
      .populate("programs", "name language");

    return res.status(200).json({
      success: true,
      message: "Participant submission rejected.",
      participant: populated,
    });
  } catch (error) {
    sendError(res, 500, "Failed to reject participant", error);
  }
};

module.exports = {
  getParticipants,
  getPendingParticipants,
  approvePendingParticipant,
  rejectPendingParticipant,
  getParticipantsByLanguage,
  getParticipantById,
  getParticipantPhoto,
  createParticipant,
  updateParticipant,
  deleteParticipant,
  searchEligible,
};

