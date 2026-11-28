const mongoose = require("mongoose");
const { applyTxSessionGuard } = require("../utils/txSessionGuard");

const settingSchema = new mongoose.Schema(
  {
    firstPlacePoints: {
      type: Number,
      default: 5,
    },
    secondPlacePoints: {
      type: Number,
      default: 3,
    },
    thirdPlacePoints: {
      type: Number,
      default: 1,
    },
    institutionRegistrationOpen: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  },
);

applyTxSessionGuard(settingSchema);

module.exports = mongoose.model("Setting", settingSchema);

