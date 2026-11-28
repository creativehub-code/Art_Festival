const express = require("express");
const router = express.Router();
const {
  submitApplicationLegacy,
  requestApplicationOtp,
  verifyApplicationOtp,
  getApplications,
  getApplicationById,
  approveApplication,
  rejectApplication,
  getInstitutions,
  createInstitutionManual,
  updateInstitution,
  regenerateToken,
  revokeToken,
  sendRegistrationLink,
  getInstitutionDeletePreview,
  deleteInstitution,
} = require("../controllers/institutionController");
const {
  verifyPortalLink,
  requestPortalOtp,
  verifyPortalOtp,
  getPortalMe,
  getPortalStats,
  portalLogout,
  createInstitutionParticipant,
  getInstitutionParticipants,
  getInstitutionParticipantById,
  updateInstitutionParticipant,
  downloadParticipantTemplate,
  previewBulkParticipants,
  commitBulkParticipants,
  handleExcelUpload,
} = require("../controllers/institutionPortalController");
const { protect, restrictTo } = require("../middleware/authMiddleware");
const { protectInstitution } = require("../middleware/institutionAuthMiddleware");

// -------------------------------------------------------------
// PUBLIC ROUTES
// -------------------------------------------------------------
router.post("/apply/request-otp", requestApplicationOtp);
router.post("/apply/verify-otp", verifyApplicationOtp);
router.post("/apply", submitApplicationLegacy);

// -------------------------------------------------------------
// INSTITUTION PORTAL AUTHENTICATION & SESSION ROUTES
// -------------------------------------------------------------
router.post("/portal/verify-link", verifyPortalLink);
router.post("/portal/request-otp", requestPortalOtp);
router.post("/portal/verify-otp", verifyPortalOtp);

router.get("/portal/me", protectInstitution, getPortalMe);
router.get("/portal/stats", protectInstitution, getPortalStats);
router.post("/portal/logout", protectInstitution, portalLogout);

// Portal Participant Management
router.post("/portal/participants", protectInstitution, createInstitutionParticipant);
router.get("/portal/participants", protectInstitution, getInstitutionParticipants);

// Bulk Excel Participant Registration
router.get("/portal/participants/template", protectInstitution, downloadParticipantTemplate);
router.post(
  "/portal/participants/bulk/preview",
  protectInstitution,
  handleExcelUpload,
  previewBulkParticipants
);
router.post(
  "/portal/participants/bulk/commit",
  protectInstitution,
  handleExcelUpload,
  commitBulkParticipants
);

router.get("/portal/participants/:id", protectInstitution, getInstitutionParticipantById);
router.put("/portal/participants/:id", protectInstitution, updateInstitutionParticipant);

// -------------------------------------------------------------
// ADMIN PROTECTED ROUTES
// -------------------------------------------------------------
router.use(protect);
router.use(restrictTo("admin"));

// Applications Management
router.get("/applications", getApplications);
router.get("/applications/:id", getApplicationById);
router.post("/applications/:id/approve", approveApplication);
router.post("/applications/:id/reject", rejectApplication);

// Active Institutions Management
router.route("/")
  .get(getInstitutions)
  .post(createInstitutionManual);

router.patch("/:id", updateInstitution);
router.get("/:id/delete-preview", getInstitutionDeletePreview);
router.delete("/:id", deleteInstitution);

router.post("/:id/regenerate-token", regenerateToken);
router.post("/:id/revoke-token", revokeToken);
router.post("/:id/send-registration-link", sendRegistrationLink);

module.exports = router;
