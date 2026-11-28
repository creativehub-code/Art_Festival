'use client';

import React, { useState, useMemo } from 'react';
import { apiRequest } from '@/lib/api';
import axiosInstance from '@/lib/axiosInstance';
import {
  Building2,
  Search,
  Filter,
  CheckCircle2,
  XCircle,
  Clock,
  ExternalLink,
  Copy,
  Check,
  Plus,
  RefreshCw,
  Mail,
  Phone,
  MapPin,
  Calendar,
  X,
  AlertCircle,
  FileText,
  User,
  Shield,
  ShieldAlert,
  Ban,
  Send,
  Layers,
  Lock,
  Unlock,
  Edit2,
  Users,
  Trash2,
  MoreVertical,
} from 'lucide-react';
import {
  useInstitutionApplications,
  useInstitutions,
  useTeams,
  useSettings,
  useInvalidate,
} from '@/lib/queries';
import ToastContainer from '@/components/ToastContainer';
import ConfirmModal from '@/components/ConfirmModal';
import { useToast } from '@/lib/useToast';

export default function AdminInstitutionsPage() {
  const { toasts, addToast, dismissToast } = useToast();
  const { invalidateInstitutionApplications, invalidateInstitutions, invalidateSettings, invalidateTeams, invalidateParticipants } = useInvalidate();

  // Active view tab: 'applications' | 'institutions'
  const [activeTab, setActiveTab] = useState<'applications' | 'institutions'>('applications');

  // Application Filters & Search
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [appSearch, setAppSearch] = useState('');
  const [appPage, setAppPage] = useState(1);

  // Active Institutions Search
  const [instSearch, setInstSearch] = useState('');
  const [instPage, setInstPage] = useState(1);

  // Queries
  const { data: appResponse, isLoading: isAppsLoading } = useInstitutionApplications(
    statusFilter,
    appSearch,
    appPage,
    20
  );
  const { data: instResponse, isLoading: isInstLoading } = useInstitutions(instSearch, instPage, 50);
  const { data: settings } = useSettings();
  const { data: teams = [] } = useTeams();

  const isRegOpen = settings?.institutionRegistrationOpen ?? true;
  const [isRegToggleModalOpen, setIsRegToggleModalOpen] = useState(false);
  const [isTogglingReg, setIsTogglingReg] = useState(false);

  // Default Team Assignment Modal
  const [editingTeamInst, setEditingTeamInst] = useState<any | null>(null);
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [isSavingTeam, setIsSavingTeam] = useState(false);

  // Permanent Institution Deletion Modal
  const [deleteModalInst, setDeleteModalInst] = useState<any | null>(null);
  const [deletePreview, setDeletePreview] = useState<any | null>(null);
  const [loadingDeletePreview, setLoadingDeletePreview] = useState(false);
  const [deleteMode, setDeleteMode] = useState<'institution_only' | 'institution_and_participants'>('institution_only');
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [isDeletingInst, setIsDeletingInst] = useState(false);

  const handleOpenDeleteModal = async (inst: any) => {
    setDeleteModalInst(inst);
    setDeletePreview(null);
    setDeleteMode('institution_only');
    setDeleteConfirmInput('');
    setLoadingDeletePreview(true);
    try {
      const res = await apiRequest(`/institutions/${inst._id}/delete-preview`);
      if (res?.data) {
        setDeletePreview(res.data);
      }
    } catch (err: any) {
      addToast({
        title: 'Preview Failed',
        message: err.message || 'Could not load institution dependency counts.',
        type: 'error',
      });
    } finally {
      setLoadingDeletePreview(false);
    }
  };

  const handleConfirmDeleteInstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteModalInst || isDeletingInst) return;

    if (deleteConfirmInput.trim() !== deleteModalInst.name.trim()) {
      addToast({
        title: 'Confirmation Mismatch',
        message: `Please type "${deleteModalInst.name}" exactly to confirm permanent deletion.`,
        type: 'warning',
      });
      return;
    }

    setIsDeletingInst(true);
    try {
      const res = await axiosInstance.delete(`/institutions/${deleteModalInst._id}`, {
        data: {
          mode: deleteMode,
          confirmName: deleteConfirmInput.trim(),
        },
      });
      addToast({
        title: 'Institution Deleted',
        message: res.data?.message || `Institution '${deleteModalInst.name}' permanently deleted.`,
        type: 'info',
      });
      setDeleteModalInst(null);
      setDeletePreview(null);
      setDeleteConfirmInput('');
      invalidateInstitutions();
      invalidateInstitutionApplications();
      invalidateParticipants();
      invalidateTeams();
    } catch (err: any) {
      addToast({
        title: 'Deletion Failed',
        message: err.response?.data?.message || err.message || 'Failed to delete institution.',
        type: 'error',
      });
    } finally {
      setIsDeletingInst(false);
    }
  };

  const applications = appResponse?.data || [];
  const appCounts = appResponse?.counts || { all: 0, pending: 0, approved: 0, rejected: 0 };
  const appTotal = appResponse?.pagination?.total ?? applications.length;
  const appTotalPages = appResponse?.pagination?.totalPages ?? 1;

  const institutions = instResponse?.data || [];
  const totalInstitutions = instResponse?.pagination?.total ?? institutions.length;
  const instTotalPages = instResponse?.pagination?.totalPages ?? 1;

  // Modals & Action State
  const [selectedApp, setSelectedApp] = useState<any | null>(null);
  const [isApproveModalOpen, setIsApproveModalOpen] = useState(false);
  const [approveCode, setApproveCode] = useState('');
  const [approveNotes, setApproveNotes] = useState('');
  const [teamAssignmentMode, setTeamAssignmentMode] = useState<'existing' | 'institution_name' | 'custom'>('existing');
  const [approveTeamId, setApproveTeamId] = useState('');
  const [approveTeamName, setApproveTeamName] = useState('');
  const [isApproving, setIsApproving] = useState(false);
  const [copiedApproveCode, setCopiedApproveCode] = useState(false);
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);

  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);

  // Newly generated one-time link modal (shown after approval, creation, or regeneration)
  const [generatedLinkData, setGeneratedLinkData] = useState<{
    id?: string;
    name: string;
    code: string;
    maskedEmail?: string;
    link: string;
    expiresAt?: string | null;
    emailSent?: boolean;
    emailError?: string | null;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // In-memory session fallback links (never persisted to localStorage/sessionStorage/DB)
  const [sessionFallbackLinks, setSessionFallbackLinks] = useState<Record<string, string>>({});
  const [sendingEmailInstId, setSendingEmailInstId] = useState<string | null>(null);
  const [copiedRowInstId, setCopiedRowInstId] = useState<string | null>(null);

  // Confirmation modal state for Regenerate / Revoke token actions
  const [tokenConfirmAction, setTokenConfirmAction] = useState<{
    type: 'regenerate' | 'revoke';
    instId: string;
    instName: string;
    expectedTokenVersion?: number;
  } | null>(null);
  const [isTokenActionLoading, setIsTokenActionLoading] = useState(false);

  // Manual Institution Create Modal
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    name: '',
    code: '',
    contactPerson: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: 'Kerala',
    postalCode: '',
    notes: '',
  });
  const [isSavingManual, setIsSavingManual] = useState(false);

  // Async copy helper with graceful fallback & honest error reporting
  const handleCopy = async (text: string) => {
    if (!text) return;

    let copied = false;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    // Fallback for non-HTTPS or restricted clipboard environments
    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedLink(true);
      addToast({
        title: 'Link Copied',
        message: 'Registration link copied to clipboard.',
        type: 'success',
      });
      setTimeout(() => setCopiedLink(false), 2500);
    } else {
      setCopiedLink(false);
      addToast({
        title: 'Copy Failed',
        message: 'Automatic clipboard copy failed. Please select the link manually and press Ctrl+C / Cmd+C.',
        type: 'error',
      });
    }
  };

  // Open Approve Flow
  const handleOpenApprove = (app: any) => {
    setSelectedApp(app);
    // Suggest code from name initials
    const words = app.name.replace(/[^a-zA-Z0-9\s]/g, '').trim().split(/\s+/).filter(Boolean);
    let codeSug = 'INST-01';
    if (words.length >= 2) {
      codeSug = `${words.slice(0, 3).map((w: string) => w[0].toUpperCase()).join('')}-01`;
    } else if (words.length === 1) {
      codeSug = `${words[0].slice(0, 3).toUpperCase()}-01`;
    }
    setApproveCode(codeSug);
    setApproveNotes(app.notes || '');
    if (teams.length > 0) {
      setTeamAssignmentMode('existing');
      setApproveTeamId(teams[0]?._id || '');
    } else {
      setTeamAssignmentMode('institution_name');
      setApproveTeamId('');
    }
    setApproveTeamName(app.name || '');
    setIsApproveModalOpen(true);
  };

  // Confirm Approval
  const handleConfirmApprove = async () => {
    if (!selectedApp) return;

    if (teamAssignmentMode === 'existing' && !approveTeamId) {
      addToast({
        title: 'Team Required',
        message: 'Please select an existing team to assign.',
        type: 'warning',
      });
      return;
    }

    if (
      (teamAssignmentMode === 'institution_name' || teamAssignmentMode === 'custom') &&
      !approveTeamName.trim()
    ) {
      addToast({
        title: 'Team Name Required',
        message: 'Please enter a valid team name.',
        type: 'warning',
      });
      return;
    }

    setIsApproving(true);
    try {
      const res = await apiRequest(`/institutions/applications/${selectedApp._id}/approve`, 'POST', {
        code: approveCode.trim() || undefined,
        notes: approveNotes.trim() || undefined,
        teamAssignmentMode,
        defaultTeamId: teamAssignmentMode === 'existing' ? approveTeamId : undefined,
        teamName: teamAssignmentMode !== 'existing' ? approveTeamName.trim() : undefined,
      });

      invalidateInstitutionApplications();
      invalidateInstitutions();
      invalidateTeams();
      setIsApproveModalOpen(false);
      setSelectedApp(null);

      // Show generated one-time registration link card
      if (res?.data?.registrationLink) {
        const instId = res.data.institution?._id;
        if (instId) {
          setSessionFallbackLinks((prev) => ({ ...prev, [instId]: res.data.registrationLink }));
        }
        setGeneratedLinkData({
          id: instId,
          name: res.data.institution?.name || selectedApp.name,
          code: res.data.institution?.code || approveCode,
          maskedEmail: res.data.institution?.maskedEmail,
          link: res.data.registrationLink,
          expiresAt: res.data.tokenExpiresAt || res.data.institution?.tokenExpiresAt || null,
        });
      }

      addToast({
        title: 'Application Approved',
        message: `Institution '${selectedApp.name}' has been activated.`,
        type: 'success',
      });
    } catch (err: any) {
      addToast({
        title: 'Approval Failed',
        message: err.message || 'Could not approve application.',
        type: 'error',
      });
    } finally {
      setIsApproving(false);
    }
  };

  // Open Reject Flow
  const handleOpenReject = (app: any) => {
    setSelectedApp(app);
    setRejectReason('');
    setIsRejectModalOpen(true);
  };

  // Confirm Rejection
  const handleConfirmReject = async () => {
    if (!selectedApp) return;
    setIsRejecting(true);
    try {
      await apiRequest(`/institutions/applications/${selectedApp._id}/reject`, 'POST', {
        reason: rejectReason.trim(),
      });

      invalidateInstitutionApplications();
      setIsRejectModalOpen(false);
      setSelectedApp(null);

      addToast({
        title: 'Application Rejected',
        message: `Application for '${selectedApp.name}' was marked as rejected.`,
        type: 'info',
      });
    } catch (err: any) {
      addToast({
        title: 'Rejection Failed',
        message: err.message || 'Could not reject application.',
        type: 'error',
      });
    } finally {
      setIsRejecting(false);
    }
  };

  // Handle Manual Institution Creation
  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingManual(true);
    try {
      const res = await apiRequest('/institutions', 'POST', manualForm);
      invalidateInstitutions();
      invalidateInstitutionApplications();
      setIsManualModalOpen(false);
      setManualForm({
        name: '',
        code: '',
        contactPerson: '',
        email: '',
        phone: '',
        address: '',
        city: '',
        state: 'Kerala',
        postalCode: '',
        notes: '',
      });

      if (res?.data?.registrationLink) {
        const instId = res.data._id;
        if (instId) {
          setSessionFallbackLinks((prev) => ({ ...prev, [instId]: res.data.registrationLink }));
        }
        setGeneratedLinkData({
          id: instId,
          name: res.data.name,
          code: res.data.code,
          maskedEmail: res.data.maskedEmail,
          link: res.data.registrationLink,
          expiresAt: res.data.tokenExpiresAt || null,
        });
      }

      addToast({
        title: 'Institution Created',
        message: `Institution '${res.data?.name}' was added successfully.`,
        type: 'success',
      });
    } catch (err: any) {
      addToast({
        title: 'Creation Failed',
        message: err.message || 'Could not create institution.',
        type: 'error',
      });
    } finally {
      setIsSavingManual(false);
    }
  };

  // Execute confirmed token Regenerate or Revoke action
  const handleConfirmTokenAction = async () => {
    if (!tokenConfirmAction) return;
    const { type, instId, instName, expectedTokenVersion } = tokenConfirmAction;
    setIsTokenActionLoading(true);

    const payload =
      typeof expectedTokenVersion === 'number' ? { expectedTokenVersion } : {};

    try {
      if (type === 'regenerate') {
        const res = await apiRequest(`/institutions/${instId}/regenerate-token`, 'POST', payload);
        invalidateInstitutions();
        invalidateInstitutionApplications();
        setTokenConfirmAction(null);

        if (res?.data?.registrationLink) {
          setSessionFallbackLinks((prev) => ({ ...prev, [instId]: res.data.registrationLink }));
          setGeneratedLinkData({
            id: instId,
            name: instName,
            code: res.data.code,
            link: res.data.registrationLink,
            expiresAt: res.data.tokenExpiresAt || null,
          });
        }
        addToast({
          title: 'Token Regenerated',
          message: `A new one-time 30-day registration link was generated for '${instName}'. Copy it immediately.`,
          type: 'success',
        });
      } else {
        await apiRequest(`/institutions/${instId}/revoke-token`, 'POST', payload);
        invalidateInstitutions();
        invalidateInstitutionApplications();
        setTokenConfirmAction(null);

        addToast({
          title: 'Token Revoked',
          message: `The registration link for '${instName}' has been permanently revoked.`,
          type: 'info',
        });
      }
    } catch (err: any) {
      // Refresh cached state on conflict or failure so UI reflects latest tokenVersion
      invalidateInstitutions();
      invalidateInstitutionApplications();
      addToast({
        title: type === 'regenerate' ? 'Regeneration Failed' : 'Revocation Failed',
        message: err.message || `Failed to ${type} registration token.`,
        type: 'error',
      });
    } finally {
      setIsTokenActionLoading(false);
    }
  };

  // Toggle institution participant registration (Admin only)
  const handleToggleRegistration = async () => {
    try {
      setIsTogglingReg(true);
      const newStatus = !isRegOpen;
      await apiRequest('/settings', 'PUT', {
        institutionRegistrationOpen: newStatus,
      });
      invalidateSettings();
      addToast({
        title: newStatus ? 'Registration Opened' : 'Registration Closed',
        message: newStatus
          ? 'Institution registration is now open. Institutions can access the portal and register students.'
          : 'Institution registration is now closed. Access to portal registration is blocked.',
        type: newStatus ? 'success' : 'warning',
      });
    } catch (err: any) {
      addToast({
        title: 'Status Update Failed',
        message: err.message || 'Could not update registration status.',
        type: 'error',
      });
    } finally {
      setIsTogglingReg(false);
      setIsRegToggleModalOpen(false);
    }
  };

  const handleOpenTeamModal = (inst: any) => {
    setEditingTeamInst(inst);
    setSelectedTeamId(inst.defaultTeamId?._id || inst.defaultTeamId || '');
  };

  const handleSaveTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTeamInst) return;

    try {
      setIsSavingTeam(true);
      await apiRequest(`/institutions/${editingTeamInst._id}`, 'PATCH', {
        defaultTeamId: selectedTeamId || null,
      });
      invalidateInstitutions();
      addToast({
        title: 'Default Team Updated',
        message: `Assigned team updated for '${editingTeamInst.name}'.`,
        type: 'success',
      });
      setEditingTeamInst(null);
    } catch (err: any) {
      addToast({
        title: 'Update Failed',
        message: err.message || 'Could not update default team.',
        type: 'error',
      });
    } finally {
      setIsSavingTeam(false);
    }
  };

  // Render accurate color-coded token status badge
  const renderTokenStatusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 capitalize">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Active
          </span>
        );
      case 'expired':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 capitalize">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            Expired
          </span>
        );
      case 'revoked':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400 capitalize">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
            Revoked
          </span>
        );
      case 'used':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300 capitalize">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
            Used
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-400 capitalize">
            <span className="w-1.5 h-1.5 rounded-full bg-gray-500" />
            {status || 'unknown'}
          </span>
        );
    }
  };

  const formatExpiryDate = (dateStr?: string | null) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const formatAttemptTime = (dateStr?: string | null) => {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const renderEmailStatusBadge = (status?: string) => {
    switch (status) {
      case 'sent':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Sent
          </span>
        );
      case 'sending':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-300">
            <span className="w-2.5 h-2.5 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
            Sending
          </span>
        );
      case 'failed':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
            Failed
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
            Not Sent
          </span>
        );
    }
  };

  const handleSendRegistrationEmail = async (
    instId: string,
    instName: string,
    explicitLink?: string
  ) => {
    if (!instId || sendingEmailInstId) return;
    setSendingEmailInstId(instId);

    const linkToReuse = explicitLink || sessionFallbackLinks[instId] || undefined;

    try {
      const res = await axiosInstance.post(
        `/institutions/${instId}/send-registration-link`,
        linkToReuse ? { registrationLink: linkToReuse } : {}
      );

      invalidateInstitutions();

      if (generatedLinkData?.id === instId) {
        setGeneratedLinkData((prev) =>
          prev ? { ...prev, emailSent: true, emailError: null } : prev
        );
      }

      addToast({
        title: 'Registration Link Sent',
        message: res.data?.message || `Email sent to ${instName}.`,
        type: 'success',
      });
    } catch (err: any) {
      invalidateInstitutions();
      const errData = err.response?.data;
      const errMsg =
        errData?.message || err.message || 'Failed to send registration link email.';
      const fallbackLink = errData?.data?.registrationLink;

      if (fallbackLink) {
        setSessionFallbackLinks((prev) => ({ ...prev, [instId]: fallbackLink }));
        if (generatedLinkData?.id === instId) {
          setGeneratedLinkData((prev) =>
            prev
              ? {
                ...prev,
                link: fallbackLink,
                emailSent: false,
                emailError: errMsg,
              }
              : prev
          );
        }
      } else if (generatedLinkData?.id === instId) {
        setGeneratedLinkData((prev) =>
          prev ? { ...prev, emailSent: false, emailError: errMsg } : prev
        );
      }

      addToast({
        title: 'Email Delivery Failed',
        message: errMsg,
        type: 'error',
      });
    } finally {
      setSendingEmailInstId(null);
    }
  };

  const handleCopyFallbackLink = (instId: string) => {
    const link = sessionFallbackLinks[instId];
    if (!link) return;
    navigator.clipboard.writeText(link);
    setCopiedRowInstId(instId);
    setTimeout(() => setCopiedRowInstId(null), 2500);
    addToast({
      title: 'Link Copied',
      message: 'Registration link copied to clipboard.',
      type: 'success',
    });
  };

  return (
    <div className="space-y-6 pb-20">
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {/* Page Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-purple-400 to-indigo-400">
            Institution Management
          </h2>
          <p className="text-gray-400 text-sm mt-1">
            Review incoming public applications, approve enrollment, and generate unique portal access links.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsManualModalOpen(true)}
            className="bg-purple-600 hover:bg-purple-500 text-white px-5 py-2.5 rounded-xl font-semibold flex items-center gap-2 shadow-lg shadow-purple-900/30 transition-all text-sm cursor-pointer"
          >
            <Plus size={16} />
            <span>Add Institution</span>
          </button>
        </div>
      </div>

      {/* Registration Status Banner */}
      <div className="px-5 py-4 rounded-2xl bg-[#100E1B]/90 border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="text-white font-semibold text-base">
              Institution Participant Registration
            </span>
            <span
              className={`w-2 h-2 rounded-full ${isRegOpen ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]' : 'bg-amber-400'
                }`}
            />
          </div>
          <p className="text-gray-400 text-xs mt-1">
            {isRegOpen
              ? 'Approved institutions can currently access the portal to register participants.'
              : 'Registration is currently disabled. Institutions cannot log in or submit participants.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsRegToggleModalOpen(true)}
          className={`text-sm font-medium transition-colors shrink-0 cursor-pointer ${isRegOpen
              ? 'text-amber-400 hover:text-amber-300'
              : 'text-emerald-400 hover:text-emerald-300'
            }`}
        >
          {isRegOpen ? 'Close Registration' : 'Open Registration'}
        </button>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-6 border-b border-white/[0.08]">
        <button
          onClick={() => setActiveTab('applications')}
          className={`flex items-center gap-2 pb-3 -mb-px text-sm font-semibold transition-all border-b-2 cursor-pointer ${activeTab === 'applications'
              ? 'border-purple-500 text-purple-300'
              : 'border-transparent text-gray-400 hover:text-white'
            }`}
        >
          <FileText size={16} className={activeTab === 'applications' ? 'text-purple-400' : ''} />
          <span>Applications</span>
          {appCounts.pending > 0 && (
            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
              {appCounts.pending}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('institutions')}
          className={`flex items-center gap-2 pb-3 -mb-px text-sm font-semibold transition-all border-b-2 cursor-pointer ${activeTab === 'institutions'
              ? 'border-purple-500 text-purple-300'
              : 'border-transparent text-gray-400 hover:text-white'
            }`}
        >
          <Building2 size={16} className={activeTab === 'institutions' ? 'text-purple-400' : ''} />
          <span>Active Institutions</span>
          <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-white/[0.07] text-gray-300">
            {totalInstitutions}
          </span>
        </button>
      </div>

      {/* ═══════════════════════════════════════════════════════════
          TAB 1: INSTITUTION APPLICATIONS
      ═════════════════════════════════════════════════════════════ */}
      {activeTab === 'applications' && (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Controls Bar */}
          <div className="flex flex-col sm:flex-row gap-4 items-stretch sm:items-center justify-between">
            {/* Status Filter Badges */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#13111C] rounded-2xl border border-white/[0.06]">
              {(['all', 'pending', 'approved', 'rejected'] as const).map((s) => {
                const count = appCounts[s];
                const isActive = statusFilter === s;
                return (
                  <button
                    key={s}
                    onClick={() => {
                      setStatusFilter(s);
                      setAppPage(1);
                    }}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold capitalize transition-all flex items-center gap-2 ${isActive
                        ? 'bg-purple-600 text-white shadow-md shadow-purple-900/30'
                        : 'text-gray-400 hover:text-white'
                      }`}
                  >
                    <span>{s}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${isActive ? 'bg-white/20 text-white' : 'bg-white/[0.06] text-gray-400'
                        }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
              <input
                type="text"
                placeholder="Search applications..."
                value={appSearch}
                onChange={(e) => {
                  setAppSearch(e.target.value);
                  setAppPage(1);
                }}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#13111C] border border-gray-700/60 text-white placeholder-gray-500 text-sm focus:outline-none focus:border-purple-500 transition-all font-medium"
              />
            </div>
          </div>

          {/* Applications Table Card */}
          <div className="bg-[#13111C] rounded-2xl border border-white/[0.06] overflow-hidden shadow-xl">
            {isAppsLoading ? (
              <div className="p-12 text-center text-gray-400 flex flex-col items-center gap-3">
                <div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
                <span className="text-sm">Loading applications...</span>
              </div>
            ) : applications.length === 0 ? (
              <div className="p-16 text-center text-gray-500 flex flex-col items-center gap-3">
                <FileText size={36} className="opacity-20" />
                <p className="font-semibold text-gray-400">No applications found</p>
                <p className="text-xs text-gray-600 max-w-sm">
                  {appSearch
                    ? 'Try adjusting your search criteria.'
                    : 'When institutions submit applications through the public enrollment form, they will appear here.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] bg-white/[0.02] text-[11px] font-bold text-gray-400 uppercase tracking-wider">
                      <th className="py-4 px-6">Institution</th>
                      <th className="py-4 px-6">Representative</th>
                      <th className="py-4 px-6">Location</th>
                      <th className="py-4 px-6">Submitted</th>
                      <th className="py-4 px-6">Status</th>
                      <th className="py-4 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04] text-sm">
                    {applications.map((app: any) => {
                      const isPending = app.status === 'pending';
                      const isApproved = app.status === 'approved';
                      const isRejected = app.status === 'rejected';

                      return (
                        <tr key={app._id} className="hover:bg-white/[0.02] transition-colors group">
                          {/* Institution */}
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-300 font-bold text-xs shrink-0">
                                {app.name.charAt(0)}
                              </div>
                              <div className="min-w-0">
                                <span className="font-semibold text-white block truncate max-w-[200px]" title={app.name}>
                                  {app.name}
                                </span>
                                {app.code && (
                                  <span className="text-[11px] font-mono text-purple-400 font-semibold">
                                    {app.code}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Representative */}
                          <td className="py-4 px-6">
                            <div className="space-y-0.5">
                              <span className="text-gray-200 font-medium block">{app.contactPerson}</span>
                              <div className="flex items-center gap-2 text-xs text-gray-400">
                                <span className="flex items-center gap-1 font-mono text-[11px]">
                                  <Phone size={10} className="text-gray-500" /> {app.phone}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* Location */}
                          <td className="py-4 px-6 text-gray-300 text-xs">
                            <span className="block font-medium">{app.city}</span>
                            <span className="text-gray-500 text-[11px]">{app.state}</span>
                          </td>

                          {/* Submitted */}
                          <td className="py-4 px-6 text-xs text-gray-400 font-mono">
                            {new Date(app.createdAt).toLocaleDateString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </td>

                          {/* Status */}
                          <td className="py-4 px-6">
                            {isPending && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                <Clock size={12} className="animate-pulse" /> Pending
                              </span>
                            )}
                            {isApproved && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                <CheckCircle2 size={12} /> Approved
                              </span>
                            )}
                            {isRejected && (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                <XCircle size={12} /> Rejected
                              </span>
                            )}
                          </td>

                          {/* Actions */}
                          <td className="py-4 px-6 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {/* View Details */}
                              <button
                                onClick={() => setSelectedApp(app)}
                                className="px-3 py-1.5 rounded-lg border border-gray-700 hover:border-gray-500 text-gray-300 hover:text-white text-xs font-medium transition-colors"
                              >
                                Details
                              </button>

                              {/* Pending Quick Actions */}
                              {isPending && (
                                <>
                                  <button
                                    onClick={() => handleOpenApprove(app)}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold transition-all flex items-center gap-1"
                                  >
                                    <Check size={13} /> Approve
                                  </button>
                                  <button
                                    onClick={() => handleOpenReject(app)}
                                    className="px-3 py-1.5 rounded-lg bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-rose-300 text-xs font-semibold transition-all flex items-center gap-1"
                                  >
                                    <X size={13} /> Reject
                                  </button>
                                </>
                              )}

                              {/* Approved Link Status (Links are never persistently stored/retrievable) */}
                              {isApproved && app.institutionId && (
                                <button
                                  onClick={() => setActiveTab('institutions')}
                                  className="px-3 py-1.5 rounded-lg bg-purple-600/15 hover:bg-purple-600/25 border border-purple-500/30 text-purple-300 text-xs font-medium transition-all flex items-center gap-1.5"
                                  title="Manage token in Active Institutions"
                                >
                                  <Shield size={13} /> Manage Token
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Applications Pagination */}
            {appTotalPages > 1 && (
              <div className="flex items-center justify-between px-6 py-3.5 border-t border-white/[0.06] bg-white/[0.01] text-xs text-gray-400">
                <span>
                  Page <strong className="text-white font-mono">{appPage}</strong> of{' '}
                  <strong className="text-white font-mono">{appTotalPages}</strong> ({appTotal} total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={appPage <= 1}
                    onClick={() => setAppPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-gray-700 hover:border-gray-500 text-gray-300 hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={appPage >= appTotalPages}
                    onClick={() => setAppPage((p) => Math.min(appTotalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-gray-700 hover:border-gray-500 text-gray-300 hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          TAB 2: ACTIVE INSTITUTIONS
      ═════════════════════════════════════════════════════════════ */}
      {activeTab === 'institutions' && (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Controls Bar */}
          <div className="flex flex-col sm:flex-row gap-4 items-stretch sm:items-center justify-between">
            <div className="inline-flex items-center gap-3 px-3.5 py-2 rounded-xl bg-[#100E1B]/90 border border-white/[0.07] text-xs text-gray-400 self-start">
              <span>Total registered institutions</span>
              <span className="px-2 py-0.5 rounded-full bg-purple-600/25 border border-purple-500/30 text-purple-200 font-mono font-semibold">
                {totalInstitutions}
              </span>
            </div>

            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
              <input
                type="text"
                placeholder="Search active institutions..."
                value={instSearch}
                onChange={(e) => {
                  setInstSearch(e.target.value);
                  setInstPage(1);
                }}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#100E1B]/90 border border-white/[0.08] text-white placeholder-gray-500 text-sm focus:outline-none focus:border-purple-500 transition-all font-medium"
              />
            </div>
          </div>

          {openActionMenuId && (
            <div
              className="fixed inset-0 z-20"
              onClick={() => setOpenActionMenuId(null)}
            />
          )}

          {/* Active Institutions Table */}
          <div className="bg-[#100E1B]/95 rounded-2xl border border-white/[0.07] overflow-hidden shadow-xl">
            {isInstLoading ? (
              <div className="p-12 text-center text-gray-400 flex flex-col items-center gap-3">
                <div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
                <span className="text-sm">Loading institutions...</span>
              </div>
            ) : institutions.length === 0 ? (
              <div className="p-16 text-center text-gray-500 flex flex-col items-center gap-3">
                <Building2 size={36} className="opacity-20" />
                <p className="font-semibold text-gray-400">No active institutions</p>
                <p className="text-xs text-gray-600 max-w-sm">
                  Approve incoming applications or click &quot;Add Institution&quot; to manually register one.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] bg-white/[0.015] text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      <th className="py-4 px-6">Code &amp; Name</th>
                      <th className="py-4 px-6">Representative &amp; Email</th>
                      <th className="py-4 px-6">Assigned Team</th>
                      <th className="py-4 px-6">Token Status</th>
                      <th className="py-4 px-6">Email Delivery</th>
                      <th className="py-4 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-sm">
                    {institutions.map((inst: any, idx: number) => {
                      const effectiveStatus = inst.effectiveTokenStatus || inst.tokenStatus || 'revoked';
                      const canRevoke = effectiveStatus === 'active';
                      const isSendingThis = sendingEmailInstId === inst._id;
                      const emailStatus = isSendingThis
                        ? 'sending'
                        : inst.registrationEmailStatus || 'not_sent';
                      const maskedDisplay =
                        inst.registrationEmailRecipient || inst.maskedEmail || inst.email;
                      const attemptTimestamp = formatAttemptTime(
                        inst.registrationEmailSentAt || inst.registrationEmailLastAttemptAt
                      );
                      const hasFallbackCopy = Boolean(sessionFallbackLinks[inst._id]);
                      const isMenuOpen = openActionMenuId === inst._id;
                      const openUpward = institutions.length > 2 && idx >= institutions.length - 2;

                      return (
                        <tr key={inst._id} className="group hover:bg-white/[0.02] transition-colors">
                          {/* Name & Code */}
                          <td className="py-5 px-6">
                            <div className="flex items-center gap-4">
                              <span className="text-purple-400 font-mono text-xs font-semibold shrink-0 min-w-[3.5rem]">
                                {inst.code}
                              </span>
                              <div>
                                <span className="font-semibold text-white block leading-snug">{inst.name}</span>
                                <span className="text-xs text-gray-500 block mt-0.5">
                                  {inst.city}{!inst.isActive ? ' • Inactive' : ''}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* Contact & Masked Email */}
                          <td className="py-5 px-6 text-xs text-gray-300">
                            <div className="font-medium text-white">{inst.contactPerson}</div>
                            <div className="text-purple-300/80 font-mono text-[11px] flex items-center gap-1.5 mt-0.5">
                              <Mail size={11} className="text-gray-500 shrink-0" />
                              <span>{maskedDisplay}</span>
                            </div>
                          </td>

                          {/* Assigned Default Team */}
                          <td className="py-5 px-6 text-xs">
                            <div className="flex items-center gap-2">
                              {inst.defaultTeamId?.name ? (
                                <span className="text-gray-200 font-medium">
                                  {inst.defaultTeamId.name}
                                </span>
                              ) : (
                                <span className="text-gray-500 italic text-xs">No team assigned</span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenTeamModal(inst)}
                                className="text-gray-500 hover:text-purple-300 p-1 rounded hover:bg-purple-500/10 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                                title="Assign or change default team"
                              >
                                <Edit2 size={12} />
                              </button>
                            </div>
                          </td>

                          {/* Token Status & Expiry */}
                          <td className="py-5 px-6">
                            <div className="space-y-1">
                              {renderTokenStatusBadge(effectiveStatus)}
                              <div className="text-[11px] text-gray-500 flex items-center gap-1.5">
                                <Calendar size={11} className="shrink-0" />
                                <span>
                                  {effectiveStatus === 'revoked' && inst.tokenRevokedAt
                                    ? `Revoked ${formatExpiryDate(inst.tokenRevokedAt)}`
                                    : `Expires ${formatExpiryDate(inst.tokenExpiresAt)}`}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* Email Delivery Status */}
                          <td className="py-5 px-6">
                            <div className="space-y-1 max-w-[230px]">
                              {renderEmailStatusBadge(emailStatus)}
                              {attemptTimestamp && (
                                <div className="text-[11px] text-gray-500">
                                  {emailStatus === 'sent' ? 'Sent' : 'Last try'}: {attemptTimestamp}
                                </div>
                              )}
                              {emailStatus === 'failed' && inst.registrationEmailLastError && (
                                <p
                                  className="text-[10px] text-rose-300/90 leading-snug line-clamp-2"
                                  title={inst.registrationEmailLastError}
                                >
                                  {inst.registrationEmailLastError}
                                </p>
                              )}
                            </div>
                          </td>

                          {/* Registration Link & Email Actions */}
                          <td className="py-5 px-6 text-right">
                            <div className="inline-flex items-center justify-end gap-3 relative">
                              <button
                                type="button"
                                disabled={!inst.isActive || isSendingThis}
                                onClick={() => handleSendRegistrationEmail(inst._id, inst.name)}
                                className={`text-xs font-medium transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${emailStatus === 'failed'
                                    ? 'text-amber-400 hover:text-amber-300'
                                    : 'text-purple-400 hover:text-purple-300'
                                  }`}
                                title={
                                  emailStatus === 'sent'
                                    ? 'Resend registration link email to institution'
                                    : emailStatus === 'failed'
                                      ? 'Retry sending registration link email'
                                      : 'Send registration link email to institution'
                                }
                              >
                                <Send size={13} />
                                <span>
                                  {isSendingThis
                                    ? 'Sending...'
                                    : emailStatus === 'sent'
                                      ? 'Resend Link'
                                      : emailStatus === 'failed'
                                        ? 'Retry Send'
                                        : 'Send Link'}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  setOpenActionMenuId(isMenuOpen ? null : inst._id)
                                }
                                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                                title="More actions"
                                aria-label="More actions"
                              >
                                <MoreVertical size={15} />
                              </button>

                              {isMenuOpen && (
                                <div
                                  className={`absolute right-0 ${openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                                    } w-48 rounded-xl bg-[#161326] border border-white/10 shadow-2xl py-1.5 z-30 text-left`}
                                >
                                  {hasFallbackCopy && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleCopyFallbackLink(inst._id);
                                        setOpenActionMenuId(null);
                                      }}
                                      className="w-full px-3.5 py-2 text-xs text-emerald-300 hover:bg-white/[0.05] flex items-center gap-2.5 transition-colors cursor-pointer"
                                    >
                                      {copiedRowInstId === inst._id ? <Check size={13} /> : <Copy size={13} />}
                                      <span>{copiedRowInstId === inst._id ? 'Copied' : 'Copy Link'}</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenActionMenuId(null);
                                      handleOpenTeamModal(inst);
                                    }}
                                    className="w-full px-3.5 py-2 text-xs text-gray-200 hover:bg-white/[0.05] flex items-center gap-2.5 transition-colors cursor-pointer"
                                  >
                                    <Edit2 size={13} className="text-gray-400" />
                                    <span>Edit Team</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={!inst.isActive}
                                    onClick={() => {
                                      setOpenActionMenuId(null);
                                      setTokenConfirmAction({
                                        type: 'regenerate',
                                        instId: inst._id,
                                        instName: inst.name,
                                        expectedTokenVersion: inst.tokenVersion,
                                      });
                                    }}
                                    className="w-full px-3.5 py-2 text-xs text-gray-200 hover:bg-white/[0.05] flex items-center gap-2.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                  >
                                    <RefreshCw size={13} className="text-purple-400" />
                                    <span>
                                      {effectiveStatus === 'revoked' || effectiveStatus === 'expired'
                                        ? 'Issue New Link'
                                        : 'Regenerate Link'}
                                    </span>
                                  </button>

                                  {canRevoke && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenActionMenuId(null);
                                        setTokenConfirmAction({
                                          type: 'revoke',
                                          instId: inst._id,
                                          instName: inst.name,
                                          expectedTokenVersion: inst.tokenVersion,
                                        });
                                      }}
                                      className="w-full px-3.5 py-2 text-xs text-rose-300 hover:bg-rose-500/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                                    >
                                      <Ban size={13} />
                                      <span>Revoke Token</span>
                                    </button>
                                  )}

                                  <div className="my-1 border-t border-white/[0.06]" />

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenActionMenuId(null);
                                      handleOpenDeleteModal(inst);
                                    }}
                                    className="w-full px-3.5 py-2 text-xs text-red-400 hover:bg-red-500/10 flex items-center gap-2.5 transition-colors cursor-pointer"
                                  >
                                    <Trash2 size={13} />
                                    <span>Delete Institution</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Active Institutions Pagination */}
            {instTotalPages > 1 && (
              <div className="flex items-center justify-between px-6 py-3.5 border-t border-white/[0.06] bg-white/[0.01] text-xs text-gray-400">
                <span>
                  Page <strong className="text-white font-mono">{instPage}</strong> of{' '}
                  <strong className="text-white font-mono">{instTotalPages}</strong> ({totalInstitutions} total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={instPage <= 1}
                    onClick={() => setInstPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-gray-700 hover:border-gray-500 text-gray-300 hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={instPage >= instTotalPages}
                    onClick={() => setInstPage((p) => Math.min(instTotalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-gray-700 hover:border-gray-500 text-gray-300 hover:text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          MODAL: APPLICATION DETAILS & REVIEW
      ═════════════════════════════════════════════════════════════ */}
      {selectedApp && !isApproveModalOpen && !isRejectModalOpen && (
        <div
          className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 backdrop-blur-md"
          onClick={() => setSelectedApp(null)}
        >
          <div
            className="bg-[#1E1B2E] border border-white/[0.08] w-full max-w-2xl rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative max-h-[90vh] overflow-y-auto custom-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-mono uppercase tracking-wider text-purple-400 font-semibold">
                  Application Review
                </span>
                <h3 className="text-2xl font-bold text-white mt-1">{selectedApp.name}</h3>
              </div>
              <button
                onClick={() => setSelectedApp(null)}
                className="text-gray-500 hover:text-white transition-colors p-1"
              >
                <X size={20} />
              </button>
            </div>

            {/* Details Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-[#13111C] border border-white/[0.04] space-y-1">
                <span className="text-gray-500 block">Contact Person</span>
                <span className="text-gray-200 font-semibold text-sm">{selectedApp.contactPerson}</span>
              </div>

              <div className="p-4 rounded-xl bg-[#13111C] border border-white/[0.04] space-y-1">
                <span className="text-gray-500 block">Contact Phone</span>
                <span className="text-gray-200 font-mono text-sm">{selectedApp.phone}</span>
              </div>

              <div className="p-4 rounded-xl bg-[#13111C] border border-white/[0.04] space-y-1">
                <span className="text-gray-500 block">Contact Email</span>
                <span className="text-gray-200 font-medium text-sm">{selectedApp.email}</span>
              </div>

              <div className="p-4 rounded-xl bg-[#13111C] border border-white/[0.04] space-y-1">
                <span className="text-gray-500 block">Location</span>
                <span className="text-gray-200 font-medium text-sm">
                  {selectedApp.city}, {selectedApp.state} {selectedApp.postalCode}
                </span>
              </div>

              <div className="sm:col-span-2 p-4 rounded-xl bg-[#13111C] border border-white/[0.04] space-y-1">
                <span className="text-gray-500 block">Campus Address</span>
                <span className="text-gray-200 leading-relaxed">{selectedApp.address}</span>
              </div>

              {selectedApp.notes && (
                <div className="sm:col-span-2 p-4 rounded-xl bg-[#13111C] border border-white/[0.04] space-y-1">
                  <span className="text-gray-500 block">Notes / Remarks</span>
                  <span className="text-gray-300 italic">{selectedApp.notes}</span>
                </div>
              )}

              {selectedApp.rejectionReason && (
                <div className="sm:col-span-2 p-4 rounded-xl bg-red-950/30 border border-red-500/30 space-y-1 text-red-300">
                  <span className="text-red-400 font-semibold block">Rejection Reason</span>
                  <span>{selectedApp.rejectionReason}</span>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="pt-2 flex items-center justify-between border-t border-white/[0.06]">
              <span className="text-xs text-gray-500 font-mono">
                Submitted on {new Date(selectedApp.createdAt).toLocaleDateString()}
              </span>

              <div className="flex items-center gap-3">
                {selectedApp.status === 'pending' ? (
                  <>
                    <button
                      onClick={() => handleOpenReject(selectedApp)}
                      className="px-4 py-2 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-rose-300 text-xs font-semibold transition-all"
                    >
                      Reject
                    </button>
                    <button
                      onClick={() => handleOpenApprove(selectedApp)}
                      className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow-lg shadow-emerald-900/30 flex items-center gap-1.5"
                    >
                      <Check size={14} /> Approve & Generate Link
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setSelectedApp(null)}
                    className="px-5 py-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-white text-xs font-semibold transition-colors"
                  >
                    Close
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          MODAL: APPROVE APPLICATION
      ═════════════════════════════════════════════════════════════ */}
      {isApproveModalOpen && selectedApp && (
        <div
          className="fixed inset-0 bg-black/85 flex items-center justify-center z-50 p-4 backdrop-blur-md overflow-y-auto animate-in fade-in duration-200"
          onClick={() => !isApproving && setIsApproveModalOpen(false)}
        >
          <style jsx>{`
            @keyframes approveOrbFloatA {
              0%, 100% { transform: translate3d(0, 0, 0) scale(1); opacity: 0.7; }
              50% { transform: translate3d(8px, -10px, 0) scale(1.12); opacity: 1; }
            }
            @keyframes approveOrbFloatB {
              0%, 100% { transform: translate3d(0, 0, 0) scale(1); opacity: 0.6; }
              50% { transform: translate3d(-10px, 8px, 0) scale(1.08); opacity: 0.95; }
            }
            @keyframes approveBadgeBob {
              0%, 100% { transform: translateY(0); }
              50% { transform: translateY(-4px); }
            }
            @keyframes approveRingPulse {
              0%, 100% { box-shadow: 0 0 22px rgba(34, 211, 238, 0.22); }
              50% { box-shadow: 0 0 34px rgba(34, 211, 238, 0.42); }
            }
            .approve-orb-a { animation: approveOrbFloatA 5.5s ease-in-out infinite; }
            .approve-orb-b { animation: approveOrbFloatB 7s ease-in-out infinite; }
            .approve-badge-bob { animation: approveBadgeBob 3.6s ease-in-out infinite; }
            .approve-badge-bob-delay { animation: approveBadgeBob 3.6s ease-in-out 1.8s infinite; }
            .approve-ring-pulse { animation: approveRingPulse 4s ease-in-out infinite; }
            @media (prefers-reduced-motion: reduce) {
              .approve-orb-a, .approve-orb-b, .approve-badge-bob, .approve-badge-bob-delay, .approve-ring-pulse {
                animation: none !important;
              }
            }
          `}</style>
          <div
            className="bg-[#100E1B] border border-white/[0.1] w-full max-w-4xl rounded-3xl shadow-2xl relative overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Gradient Banner Header */}
            <div className="relative overflow-hidden bg-gradient-to-br from-[#2B145F] via-[#211047] to-[#130C29] px-6 sm:px-8 pt-6 pb-9">
              {/* Decorative Floating Orbs */}
              <div className="approve-orb-a pointer-events-none absolute top-4 left-[36%] w-7 h-7 rounded-full bg-cyan-400/25 blur-[1px]" />
              <div className="approve-orb-b pointer-events-none absolute top-7 right-16 w-2.5 h-2.5 rounded-full bg-cyan-300/35" />
              <div className="approve-orb-b pointer-events-none absolute bottom-10 right-8 w-10 h-10 rounded-full bg-purple-400/20" />

              <div className="relative z-10 flex flex-col sm:flex-row items-center gap-6 sm:gap-8">
                {/* Circular Emblem */}
                <div className="relative shrink-0 p-1.5">
                  <div className="pointer-events-none absolute inset-0 rounded-full border border-dashed border-purple-300/40 animate-[spin_26s_linear_infinite]" />
                  <div className="approve-ring-pulse w-28 h-28 sm:w-32 sm:h-32 rounded-full border-2 border-cyan-400/80 bg-[#0C1024]/95 flex flex-col items-center justify-center text-center px-3 relative z-10">
                    <span className="text-xs font-bold text-white leading-tight line-clamp-2">
                      {selectedApp.name}
                    </span>
                    <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-400 mt-1">
                      {approveCode || 'NEW INST'}
                    </span>
                  </div>
                  <div className="approve-badge-bob absolute -top-1 -left-1 z-20 w-7 h-7 rounded-lg bg-[#1A1535] border border-white/15 flex items-center justify-center text-purple-200 shadow-lg">
                    <Building2 size={13} />
                  </div>
                  <div className="approve-badge-bob-delay absolute bottom-1 -right-1 z-20 w-7 h-7 rounded-lg bg-[#12192E] border border-cyan-400/30 flex items-center justify-center text-cyan-300 shadow-lg">
                    <Shield size={13} />
                  </div>
                </div>

                {/* Title & Description */}
                <div className="text-center sm:text-left space-y-2">
                  <span className="inline-block text-[11px] font-bold uppercase tracking-[0.18em] text-purple-300/90">
                    Institution Lifecycle &bull;
                  </span>
                  <h3 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                    Approve {selectedApp.name}
                  </h3>
                  <p className="text-xs sm:text-sm text-purple-100/75 leading-relaxed max-w-xl">
                    Authorize institutional participation for {selectedApp.name}
                    {selectedApp.city ? ` (${selectedApp.city})` : ''}. Grants credentialed portal access and links event competition team rosters.
                  </p>
                </div>
              </div>

              {/* Subtle Bottom Wave Divider */}
              <svg
                viewBox="0 0 1200 44"
                preserveAspectRatio="none"
                className="pointer-events-none absolute bottom-0 left-0 w-full h-6 text-[#100E1B]"
                fill="currentColor"
              >
                <path d="M0,24 C320,48 860,0 1200,26 L1200,44 L0,44 Z" />
              </svg>
            </div>

            {/* 2-Column Body */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 px-6 sm:px-8 py-6 bg-[#100E1B]">
              {/* Left Column: Team Assignment Architecture */}
              <div className="lg:col-span-7 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-[2px] bg-purple-500" />
                    <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-gray-300">
                      Team Assignment Architecture
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-purple-400">
                    Required Step
                  </span>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  {/* Option 1: Assign Existing Team */}
                  <div className="py-3.5 first:pt-1">
                    <button
                      type="button"
                      onClick={() => setTeamAssignmentMode('existing')}
                      className="w-full text-left flex items-start gap-3 group cursor-pointer"
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-all ${teamAssignmentMode === 'existing'
                            ? 'border-purple-400 bg-purple-500/20 shadow-[0_0_10px_rgba(168,85,247,0.5)]'
                            : 'border-gray-600 group-hover:border-gray-400'
                          }`}
                      >
                        {teamAssignmentMode === 'existing' && (
                          <span className="w-2 h-2 rounded-full bg-purple-400" />
                        )}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-sm font-semibold ${teamAssignmentMode === 'existing' ? 'text-white' : 'text-gray-300'}`}>
                            1. Assign Existing Team
                          </span>
                          <span className="px-2 py-0.5 rounded bg-purple-500/20 border border-purple-400/30 text-[10px] font-bold uppercase tracking-wider text-purple-300">
                            Recommended
                          </span>
                        </div>
                        <p className="text-xs text-gray-400 mt-1">
                          Route into established festival competition team roster and merge accounts.
                        </p>
                      </div>
                    </button>

                    {teamAssignmentMode === 'existing' && (
                      <div className="mt-3 pl-7 flex flex-wrap items-center gap-3">
                        <label className="text-xs text-gray-400 font-medium">
                          Select Existing Team:
                        </label>
                        <select
                          value={approveTeamId}
                          onChange={(e) => setApproveTeamId(e.target.value)}
                          className="px-4 py-1.5 rounded-full bg-[#0B161B] border border-emerald-500/40 text-emerald-300 text-xs font-medium focus:outline-none focus:border-emerald-400 min-w-[200px]"
                        >
                          <option value="">-- Choose a Team --</option>
                          {teams.map((t: any) => (
                            <option key={t._id} value={t._id} className="bg-[#13111C] text-white">
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Option 2: Create New Team Using Institution Name */}
                  <div className="py-3.5">
                    <button
                      type="button"
                      onClick={() => {
                        setTeamAssignmentMode('institution_name');
                        setApproveTeamName(selectedApp.name || '');
                      }}
                      className="w-full text-left flex items-start gap-3 group cursor-pointer"
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-all ${teamAssignmentMode === 'institution_name'
                            ? 'border-purple-400 bg-purple-500/20 shadow-[0_0_10px_rgba(168,85,247,0.5)]'
                            : 'border-gray-600 group-hover:border-gray-400'
                          }`}
                      >
                        {teamAssignmentMode === 'institution_name' && (
                          <span className="w-2 h-2 rounded-full bg-purple-400" />
                        )}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className={`text-sm font-semibold ${teamAssignmentMode === 'institution_name' ? 'text-white' : 'text-gray-300'}`}>
                          2. Create New Team Using Institution Name
                        </div>
                        <p className="text-xs text-gray-400 mt-1">
                          Automatically creates a new isolated roster entity named &ldquo;<span className="font-mono text-gray-300">{selectedApp.name}</span>&rdquo;.
                        </p>
                      </div>
                    </button>

                    {teamAssignmentMode === 'institution_name' && (
                      <div className="mt-3 pl-7 space-y-1.5">
                        <label className="text-[11px] font-medium text-gray-400">
                          Team Name (Institution Name)
                        </label>
                        <input
                          type="text"
                          maxLength={100}
                          value={approveTeamName}
                          onChange={(e) => setApproveTeamName(e.target.value)}
                          placeholder="Institution Team Name"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-[#161326] border border-white/[0.08] text-white text-xs focus:outline-none focus:border-purple-500"
                        />
                      </div>
                    )}
                  </div>

                  {/* Option 3: Create New Team With Custom Name */}
                  <div className="py-3.5">
                    <button
                      type="button"
                      onClick={() => {
                        setTeamAssignmentMode('custom');
                        if (approveTeamName === selectedApp.name) {
                          setApproveTeamName('');
                        }
                      }}
                      className="w-full text-left flex items-start gap-3 group cursor-pointer"
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-all ${teamAssignmentMode === 'custom'
                            ? 'border-purple-400 bg-purple-500/20 shadow-[0_0_10px_rgba(168,85,247,0.5)]'
                            : 'border-gray-600 group-hover:border-gray-400'
                          }`}
                      >
                        {teamAssignmentMode === 'custom' && (
                          <span className="w-2 h-2 rounded-full bg-purple-400" />
                        )}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className={`text-sm font-semibold ${teamAssignmentMode === 'custom' ? 'text-white' : 'text-gray-300'}`}>
                          3. Create New Team With Custom Name
                        </div>
                        <p className="text-xs text-gray-400 mt-1">
                          Specify a custom squad code or inter-collegiate banner handle manually.
                        </p>
                      </div>
                    </button>

                    {teamAssignmentMode === 'custom' && (
                      <div className="mt-3 pl-7 space-y-1.5">
                        <label className="text-[11px] font-medium text-gray-400">
                          Custom Team Name
                        </label>
                        <input
                          type="text"
                          maxLength={100}
                          value={approveTeamName}
                          onChange={(e) => setApproveTeamName(e.target.value)}
                          placeholder="Enter custom team name..."
                          className="w-full px-3.5 py-2.5 rounded-xl bg-[#161326] border border-white/[0.08] text-white text-xs focus:outline-none focus:border-purple-500"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Selected Team Preview */}
                <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-between text-xs">
                  <span className="text-purple-300 font-medium">Selected Team Preview:</span>
                  <span className="font-bold text-white truncate max-w-[220px]">
                    {teamAssignmentMode === 'existing'
                      ? teams.find((t: any) => t._id === approveTeamId)?.name || 'No team selected'
                      : approveTeamName.trim()
                        ? `${approveTeamName.trim()} (New Team)`
                        : 'Enter team name'}
                  </span>
                </div>
              </div>

              {/* Right Column: Registry Credentials & Notes */}
              <div className="lg:col-span-5 space-y-5">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-[2px] bg-cyan-400" />
                  <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-gray-300">
                    Registry Credentials &amp; Notes
                  </span>
                </div>

                <div className="space-y-2">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 block">
                    Institution Code <span className="text-red-400">*</span>
                  </label>
                  <div className="flex items-center justify-between gap-2 p-2 pl-3.5 rounded-xl bg-[#161326] border border-white/[0.08] focus-within:border-purple-500 transition-colors">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-[11px] font-mono text-gray-500 uppercase shrink-0">
                        Prefix:
                      </span>
                      <input
                        type="text"
                        maxLength={20}
                        value={approveCode}
                        onChange={(e) => setApproveCode(e.target.value.toUpperCase())}
                        placeholder="E.g. MC-01"
                        className="w-full bg-transparent text-white font-mono font-bold uppercase text-sm focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!approveCode) return;
                        try {
                          await navigator.clipboard.writeText(approveCode);
                          setCopiedApproveCode(true);
                          setTimeout(() => setCopiedApproveCode(false), 1800);
                        } catch {
                          // ignore clipboard errors
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[11px] text-gray-200 font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                    >
                      {copiedApproveCode ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      <span>{copiedApproveCode ? 'Copied' : 'Copy Code'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-gray-500">
                    Unique identifier used during festival reporting.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-medium text-gray-300 block">
                    Approval Notes / Verification Remarks
                  </label>
                  <textarea
                    maxLength={1000}
                    value={approveNotes}
                    onChange={(e) => setApproveNotes(e.target.value)}
                    placeholder="Optional internal remarks for collegiate festival comms..."
                    rows={4}
                    className="w-full p-3.5 rounded-xl bg-[#161326] border border-white/[0.08] text-white placeholder-gray-500 text-xs focus:outline-none focus:border-purple-500 resize-none leading-relaxed"
                  />
                </div>
              </div>
            </div>

            {/* Bottom Footer */}
            <div className="px-6 sm:px-8 py-4 border-t border-white/[0.07] bg-[#0C0A16] flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-gray-400">
                <Shield size={14} className="text-emerald-400 shrink-0" />
                <span>Generates a secure 30-day tokenized activation link upon approval dispatch.</span>
              </div>

              <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  disabled={isApproving}
                  onClick={() => setIsApproveModalOpen(false)}
                  className="px-5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-gray-300 font-semibold text-xs transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isApproving}
                  onClick={handleConfirmApprove}
                  className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-500 hover:brightness-110 text-white font-bold text-xs shadow-[0_0_20px_rgba(139,92,246,0.45)] transition-all inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Check size={14} />
                  <span>{isApproving ? 'Approving...' : 'Confirm & Approve'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          MODAL: REJECT APPLICATION
      ═════════════════════════════════════════════════════════════ */}
      {isRejectModalOpen && selectedApp && (
        <div
          className="fixed inset-0 bg-black/85 flex items-center justify-center z-50 p-4 backdrop-blur-md"
          onClick={() => !isRejecting && setIsRejectModalOpen(false)}
        >
          <div
            className="bg-[#1E1B2E] border border-white/[0.08] w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <span className="text-xs font-mono uppercase tracking-wider text-rose-400 font-semibold">
                Reject Application
              </span>
              <h3 className="text-2xl font-bold text-white">Reject {selectedApp.name}?</h3>
              <p className="text-gray-400 text-xs">
                The application record will be preserved with a Rejected status. No institution will be activated.
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-gray-300 ml-1">Reason for Rejection</label>
              <textarea
                maxLength={500}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="E.g. Ineligible category, duplicate submission, incomplete campus verification..."
                rows={3}
                className="w-full p-3.5 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-rose-500 resize-none"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                disabled={isRejecting}
                onClick={() => setIsRejectModalOpen(false)}
                className="flex-1 py-3 rounded-xl border border-gray-700 hover:border-gray-500 text-gray-300 font-semibold text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isRejecting}
                onClick={handleConfirmReject}
                className="flex-1 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs shadow-lg shadow-rose-900/30 transition-all"
              >
                {isRejecting ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          MODAL: GENERATED REGISTRATION LINK CARD (Backdrop click disabled to prevent accidental loss)
      ═════════════════════════════════════════════════════════════ */}
      {generatedLinkData && (
        <div
          className="fixed inset-0 bg-black/90 flex items-center justify-center z-[60] p-4 backdrop-blur-md"
        >
          <div
            className="bg-[#1A162B] border border-purple-500/30 w-full max-w-xl rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative text-center animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-16 h-16 rounded-2xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center mx-auto text-purple-400">
              <ExternalLink size={28} />
            </div>

            <div className="space-y-1">
              <span className="text-xs font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                Registration Link Ready
              </span>
              <h3 className="text-2xl font-bold text-white">{generatedLinkData.name}</h3>
              <p className="text-gray-400 text-xs">
                Institution Code: <strong className="text-purple-300 font-mono">{generatedLinkData.code}</strong>
              </p>
            </div>

            {/* One-Time Security Disclosure Warning */}
            <div className="p-3.5 rounded-2xl bg-amber-950/35 border border-amber-500/30 text-amber-200 text-xs text-left flex items-start gap-3">
              <ShieldAlert size={18} className="shrink-0 text-amber-400 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-amber-300">One-Time Link — Copy Immediately</p>
                <p className="text-amber-200/80 leading-relaxed">
                  For security, only a cryptographic hash of this token is stored in the database. This link will{' '}
                  <strong>not be shown again</strong> after you close this dialog. If lost, use{' '}
                  <strong>Regenerate</strong> to issue a fresh link and invalidate this one.
                </p>
              </div>
            </div>

            {/* Link Container with Copy Button */}
            <div className="p-3.5 rounded-2xl bg-[#0F0D15] border border-purple-500/20 text-left space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block ml-1">
                  Unique Access Link (Valid 30 Days)
                </span>
                {generatedLinkData.expiresAt && (
                  <span className="text-[11px] font-mono text-gray-500">
                    Expires {formatExpiryDate(generatedLinkData.expiresAt)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={generatedLinkData.link}
                  className="flex-1 bg-transparent border-0 text-purple-300 font-mono text-xs select-all focus:outline-none truncate"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(generatedLinkData.link)}
                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold text-xs flex items-center gap-1.5 transition-all shadow-md shadow-purple-900/30"
                >
                  {copiedLink ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedLink ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {generatedLinkData.emailSent && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center justify-center gap-2">
                <CheckCircle2 size={15} />
                <span>
                  Registration link email sent{generatedLinkData.maskedEmail ? ` to ${generatedLinkData.maskedEmail}` : ''}.
                </span>
              </div>
            )}

            {generatedLinkData.emailError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs text-left leading-relaxed">
                {generatedLinkData.emailError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              {generatedLinkData.id && (
                <button
                  type="button"
                  disabled={sendingEmailInstId === generatedLinkData.id}
                  onClick={() =>
                    handleSendRegistrationEmail(
                      generatedLinkData.id!,
                      generatedLinkData.name,
                      generatedLinkData.link
                    )
                  }
                  className="flex-1 py-3.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-purple-900/30 transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <Send size={14} />
                  <span>
                    {sendingEmailInstId === generatedLinkData.id
                      ? 'Sending Email...'
                      : generatedLinkData.emailSent
                        ? 'Resend Registration Link'
                        : 'Send Registration Link'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setGeneratedLinkData(null)}
                className="flex-1 py-3.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                I Have Copied the Link — Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          MODAL: MANUAL INSTITUTION CREATION
      ═════════════════════════════════════════════════════════════ */}
      {isManualModalOpen && (
        <div
          className="fixed inset-0 bg-black/85 flex items-center justify-center z-50 p-4 backdrop-blur-md"
          onClick={() => !isSavingManual && setIsManualModalOpen(false)}
        >
          <div
            className="bg-[#1E1B2E] border border-white/[0.08] w-full max-w-xl rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative max-h-[90vh] overflow-y-auto custom-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-mono uppercase tracking-wider text-purple-400 font-semibold">
                  Manual Registration
                </span>
                <h3 className="text-2xl font-bold text-white mt-0.5">Add Institution Directly</h3>
              </div>
              <button
                onClick={() => !isSavingManual && setIsManualModalOpen(false)}
                className="text-gray-500 hover:text-white transition-colors p-1"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleCreateManual} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-xs font-medium text-gray-300 ml-1">
                    Institution Name <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={150}
                    value={manualForm.name}
                    onChange={(e) => setManualForm({ ...manualForm, name: e.target.value })}
                    placeholder="E.g. Al Huda Islamic Academy"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-gray-300 ml-1">Code (Optional)</label>
                  <input
                    type="text"
                    maxLength={20}
                    value={manualForm.code}
                    onChange={(e) => setManualForm({ ...manualForm, code: e.target.value.toUpperCase() })}
                    placeholder="Auto-generated if empty"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs font-mono uppercase focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-gray-300 ml-1">
                    Contact Person <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={manualForm.contactPerson}
                    onChange={(e) => setManualForm({ ...manualForm, contactPerson: e.target.value })}
                    placeholder="Coordinator Name"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-gray-300 ml-1">
                    Email <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={254}
                    value={manualForm.email}
                    onChange={(e) => setManualForm({ ...manualForm, email: e.target.value })}
                    placeholder="contact@institution.edu"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-gray-300 ml-1">
                    Phone <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={20}
                    value={manualForm.phone}
                    onChange={(e) => setManualForm({ ...manualForm, phone: e.target.value })}
                    placeholder="+91 9876543210"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="text-xs font-medium text-gray-300 ml-1">
                    Campus Address <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={500}
                    value={manualForm.address}
                    onChange={(e) => setManualForm({ ...manualForm, address: e.target.value })}
                    placeholder="Street / Campus Location"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-gray-300 ml-1">
                    City <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={manualForm.city}
                    onChange={(e) => setManualForm({ ...manualForm, city: e.target.value })}
                    placeholder="City"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-gray-300 ml-1">PIN / Postal Code</label>
                  <input
                    type="text"
                    maxLength={20}
                    value={manualForm.postalCode}
                    onChange={(e) => setManualForm({ ...manualForm, postalCode: e.target.value })}
                    placeholder="Postal Code"
                    className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-4 border-t border-white/[0.06]">
                <button
                  type="button"
                  disabled={isSavingManual}
                  onClick={() => setIsManualModalOpen(false)}
                  className="flex-1 py-3 rounded-xl border border-gray-700 hover:border-gray-500 text-gray-300 font-semibold text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingManual}
                  className="flex-1 py-3 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/30 transition-all flex items-center justify-center gap-2"
                >
                  {isSavingManual ? 'Saving...' : 'Create & Generate Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Regenerate / Revoke Registration Token */}
      <ConfirmModal
        isOpen={Boolean(tokenConfirmAction)}
        title={
          tokenConfirmAction?.type === 'revoke'
            ? 'Revoke Registration Link?'
            : 'Regenerate Registration Link?'
        }
        message={
          tokenConfirmAction?.type === 'revoke'
            ? `Are you sure you want to permanently revoke the active registration link for "${tokenConfirmAction.instName}"? The current link will immediately stop working until a new link is generated.`
            : `Regenerating the registration link for "${tokenConfirmAction?.instName}" will immediately invalidate any previously issued link and generate a new one-time 30-day link. You must copy the new link immediately.`
        }
        confirmText={
          tokenConfirmAction?.type === 'revoke' ? 'Revoke Link' : 'Regenerate Link'
        }
        cancelText="Cancel"
        variant={tokenConfirmAction?.type === 'revoke' ? 'danger' : 'warning'}
        isLoading={isTokenActionLoading}
        onConfirm={handleConfirmTokenAction}
        onCancel={() => !isTokenActionLoading && setTokenConfirmAction(null)}
      />

      {/* Confirmation Modal for Registration Open / Close Setting */}
      <ConfirmModal
        isOpen={isRegToggleModalOpen}
        title={isRegOpen ? 'Close Institution Registration?' : 'Open Institution Registration?'}
        message={
          isRegOpen
            ? 'Are you sure you want to CLOSE participant registration for all institutions? Institutions will be blocked from logging into the portal and submitting new registrations.'
            : 'Are you sure you want to OPEN participant registration for institutions? All active institutions will be able to log in and submit student registrations.'
        }
        confirmText={isRegOpen ? 'Close Registration' : 'Open Registration'}
        cancelText="Cancel"
        variant={isRegOpen ? 'danger' : 'warning'}
        isLoading={isTogglingReg}
        onConfirm={handleToggleRegistration}
        onCancel={() => setIsRegToggleModalOpen(false)}
      />

      {/* Assign / Change Default Team Modal */}
      {editingTeamInst && (
        <div
          className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 backdrop-blur-md"
          onClick={() => setEditingTeamInst(null)}
        >
          <div
            className="bg-[#1E1B2E] border border-white/[0.08] w-full max-w-md rounded-3xl p-6 shadow-2xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-wider text-purple-400 font-semibold">
                  Team Assignment
                </span>
                <h3 className="text-lg font-bold text-white mt-0.5">{editingTeamInst.name}</h3>
              </div>
              <button
                onClick={() => setEditingTeamInst(null)}
                className="text-gray-500 hover:text-white transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveTeam} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-gray-300">
                  Select Default Team
                </label>
                <select
                  value={selectedTeamId}
                  onChange={(e) => setSelectedTeamId(e.target.value)}
                  className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-purple-500"
                >
                  <option value="">— No Team Assigned —</option>
                  {teams.map((t: any) => (
                    <option key={t._id} value={t._id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-400">
                  All participants registered by this institution will automatically be assigned to this team.
                </p>
              </div>

              <div className="flex gap-3 pt-3 border-t border-white/[0.06]">
                <button
                  type="button"
                  disabled={isSavingTeam}
                  onClick={() => setEditingTeamInst(null)}
                  className="flex-1 py-2.5 rounded-xl border border-gray-700 hover:border-gray-500 text-gray-300 font-semibold text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingTeam}
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-lg shadow-purple-900/30 transition-all flex items-center justify-center gap-2"
                >
                  {isSavingTeam ? 'Saving...' : 'Save Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          MODAL: PERMANENT INSTITUTION DELETION
      ═════════════════════════════════════════════════════════════ */}
      {deleteModalInst && (
        <div
          className="fixed inset-0 bg-black/85 flex items-center justify-center z-50 p-4 backdrop-blur-md"
          onClick={() => !isDeletingInst && setDeleteModalInst(null)}
        >
          <form
            onSubmit={handleConfirmDeleteInstitution}
            className="bg-[#1E1B2E] border border-red-500/30 w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-wider text-rose-400 font-bold">
                  Permanent Action • Cannot Be Undone
                </span>
                <h3 className="text-xl font-bold text-white mt-0.5">
                  Delete {deleteModalInst.name} ({deleteModalInst.code})
                </h3>
              </div>
              <button
                type="button"
                disabled={isDeletingInst}
                onClick={() => setDeleteModalInst(null)}
                className="text-gray-400 hover:text-white transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-500/35 text-rose-200 text-xs flex items-start gap-2.5">
              <AlertCircle size={16} className="shrink-0 text-rose-400 mt-0.5" />
              <span>
                This will permanently remove the institution and revoke all portal access immediately. Choose carefully how its registered participants should be handled.
              </span>
            </div>

            {/* Two Deletion Modes */}
            <div className="space-y-2.5">
              <label className="text-xs font-semibold text-gray-300 uppercase tracking-wider block">
                Select Deletion Mode
              </label>

              <button
                type="button"
                disabled={isDeletingInst}
                onClick={() => setDeleteMode('institution_only')}
                className={`w-full p-3.5 rounded-xl border text-left transition-all cursor-pointer ${deleteMode === 'institution_only'
                    ? 'bg-purple-600/20 border-purple-500/60 text-white'
                    : 'bg-[#13111C] border-gray-700/70 text-gray-300 hover:border-gray-600'
                  }`}
              >
                <div className="text-xs font-bold">1. Delete Institution Only</div>
                <p className="text-[11px] text-gray-400 mt-1">
                  Deletes the institution and portal sessions/tokens. Preserves all{' '}
                  <strong className="text-white">{deletePreview?.counts?.participants ?? '...'}</strong>{' '}
                  participant(s), Chest Numbers, marks, scores, results, and Teams.
                </p>
              </button>

              <button
                type="button"
                disabled={isDeletingInst}
                onClick={() => setDeleteMode('institution_and_participants')}
                className={`w-full p-3.5 rounded-xl border text-left transition-all cursor-pointer ${deleteMode === 'institution_and_participants'
                    ? 'bg-rose-600/20 border-rose-500/70 text-white'
                    : 'bg-[#13111C] border-gray-700/70 text-gray-300 hover:border-gray-600'
                  }`}
              >
                <div className="text-xs font-bold text-rose-300">
                  2. Delete Institution + All Its Participants
                </div>
                <p className="text-[11px] text-gray-400 mt-1">
                  Permanently deletes the institution AND all participants registered through it along with their exclusive marks, results, and conversation pairs. Shared Teams are preserved.
                </p>
              </button>
            </div>

            {/* Backend Dependency Impact Preview */}
            {loadingDeletePreview ? (
              <div className="p-3 rounded-xl bg-black/30 border border-white/[0.06] text-xs text-gray-400">
                Calculating affected records...
              </div>
            ) : (
              deletePreview &&
              deleteMode === 'institution_and_participants' && (
                <div className="p-4 rounded-xl bg-rose-950/25 border border-rose-500/25 space-y-2 text-xs">
                  <div className="font-bold text-rose-300 uppercase text-[11px] tracking-wider">
                    Records That Will Be Permanently Deleted
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-gray-300">
                    <div>Participants: <strong className="text-white font-mono">{deletePreview.counts.participants}</strong></div>
                    <div>Judge Marks: <strong className="text-white font-mono">{deletePreview.counts.judgeMarks}</strong></div>
                    <div>Program Results: <strong className="text-white font-mono">{deletePreview.counts.programResults}</strong></div>
                    <div>Conversation Pairs: <strong className="text-white font-mono">{deletePreview.counts.conversationPairs}</strong></div>
                    <div>Mark Audit Logs: <strong className="text-white font-mono">{deletePreview.counts.markAuditLogs}</strong></div>
                    <div>Portal Sessions/Batches: <strong className="text-white font-mono">{deletePreview.counts.sessions + deletePreview.counts.bulkBatches}</strong></div>
                  </div>
                  {deletePreview.teamInfo && (
                    <div className="text-[11px] text-indigo-300 pt-1 border-t border-white/[0.06]">
                      Assigned Team: <strong>{deletePreview.teamInfo.teamName}</strong> (Preserved{deletePreview.teamInfo.isShared ? ' — shared with other institutions' : ''})
                    </div>
                  )}
                </div>
              )
            )}

            {/* Type Institution Name to Confirm */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-gray-300 block">
                Type <strong className="text-white font-mono">{deleteModalInst.name}</strong> to confirm permanent deletion:
              </label>
              <input
                type="text"
                required
                disabled={isDeletingInst}
                value={deleteConfirmInput}
                onChange={(e) => setDeleteConfirmInput(e.target.value)}
                placeholder={deleteModalInst.name}
                className="w-full p-3 rounded-xl bg-[#13111C] border border-gray-700 text-white text-xs focus:outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex gap-3 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                disabled={isDeletingInst}
                onClick={() => setDeleteModalInst(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-700 hover:border-gray-500 text-gray-300 font-semibold text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  isDeletingInst ||
                  loadingDeletePreview ||
                  deleteConfirmInput.trim() !== deleteModalInst.name.trim()
                }
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs shadow-lg shadow-rose-900/30 transition-all cursor-pointer"
              >
                {isDeletingInst ? 'Deleting Permanently...' : 'Confirm Permanent Delete'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
