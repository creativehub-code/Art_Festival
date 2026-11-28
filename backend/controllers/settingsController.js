const mongoose = require("mongoose");
const Setting = require("../models/Setting");

const getSettings = async (req, res) => {
  try {
    let settings;
    try {
      settings = await Setting.findOneAndUpdate(
        {},
        {
          $setOnInsert: {
            _id: new mongoose.Types.ObjectId("000000000000000000000000"),
            firstPlacePoints: 5,
            secondPlacePoints: 3,
            thirdPlacePoints: 1,
            institutionRegistrationOpen: true,
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (dbError) {
      if (dbError.code === 11000) {
        settings = await Setting.findOne();
      } else {
        throw dbError;
      }
    }
    res.json(settings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Update the current settings
// @route   PUT /api/settings
// @access  Admin
const updateSettings = async (req, res) => {
  try {
    const { firstPlacePoints, secondPlacePoints, thirdPlacePoints, institutionRegistrationOpen } = req.body;

    if (
      institutionRegistrationOpen !== undefined &&
      typeof institutionRegistrationOpen !== "boolean"
    ) {
      return res.status(400).json({ message: "institutionRegistrationOpen must be a boolean" });
    }

    if (
      firstPlacePoints !== undefined &&
      (typeof firstPlacePoints !== "number" || isNaN(firstPlacePoints) || firstPlacePoints < 0)
    ) {
      return res.status(400).json({ message: "firstPlacePoints must be a non-negative number" });
    }
    if (
      secondPlacePoints !== undefined &&
      (typeof secondPlacePoints !== "number" || isNaN(secondPlacePoints) || secondPlacePoints < 0)
    ) {
      return res.status(400).json({ message: "secondPlacePoints must be a non-negative number" });
    }
    if (
      thirdPlacePoints !== undefined &&
      (typeof thirdPlacePoints !== "number" || isNaN(thirdPlacePoints) || thirdPlacePoints < 0)
    ) {
      return res.status(400).json({ message: "thirdPlacePoints must be a non-negative number" });
    }

    const setFields = {};
    if (firstPlacePoints !== undefined) setFields.firstPlacePoints = firstPlacePoints;
    if (secondPlacePoints !== undefined) setFields.secondPlacePoints = secondPlacePoints;
    if (thirdPlacePoints !== undefined) setFields.thirdPlacePoints = thirdPlacePoints;
    if (institutionRegistrationOpen !== undefined) setFields.institutionRegistrationOpen = institutionRegistrationOpen;

    let settings;
    try {
      settings = await Setting.findOneAndUpdate(
        {},
        {
          $setOnInsert: {
            _id: new mongoose.Types.ObjectId("000000000000000000000000"),
            ...(firstPlacePoints === undefined && { firstPlacePoints: 5 }),
            ...(secondPlacePoints === undefined && { secondPlacePoints: 3 }),
            ...(thirdPlacePoints === undefined && { thirdPlacePoints: 1 }),
            ...(institutionRegistrationOpen === undefined && { institutionRegistrationOpen: true }),
          },
          $set: setFields,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (dbError) {
      if (dbError.code === 11000) {
        // If another concurrent request inserted it first, update it
        settings = await Setting.findOneAndUpdate(
          {},
          {
            $set: setFields,
          },
          { new: true }
        );
      } else {
        throw dbError;
      }
    }

    res.json(settings);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = { getSettings, updateSettings };
