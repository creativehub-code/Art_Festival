'use client';

import React, { useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  FileSpreadsheet,
  Upload,
  Download,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  RefreshCw,
  FileCheck,
  Users,
  ChevronRight,
  ShieldCheck,
  Check,
  ExternalLink,
} from 'lucide-react';
import axiosInstance from '@/lib/axiosInstance';
import { useInstitutionSession } from '@/lib/institutionContext';
import ToastContainer from '@/components/ToastContainer';
import ConfirmModal from '@/components/ConfirmModal';
import { useToast } from '@/lib/useToast';

interface ValidationError {
  row: number;
  field: string;
  message: string;
}

interface ParsedParticipant {
  rowNumber: number;
  name: string;
  groupId: string;
  groupName: string;
  programs: string[];
  programName?: string | null;
  programTopics?: { programId: string; topicId: string }[];
  topicName?: string | null;
  groupPartners?: { inBatchName?: string; participantId?: string }[];
}

interface RegisteredParticipant {
  _id: string;
  name: string;
  chestNumber: string;
  groupId?: { _id: string; name: string } | string;
  teamId?: { _id: string; name: string } | string;
  programs?: any[];
}

export default function BulkParticipantRegistrationPage() {
  const router = useRouter();
  const { institution, isLoading: isSessionLoading } = useInstitutionSession();
  const { toasts, addToast, dismissToast } = useToast();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);

  // Preview state
  const [importBatchId, setImportBatchId] = useState<string | null>(null);
  const [totalRows, setTotalRows] = useState(0);
  const [validRows, setValidRows] = useState(0);
  const [errorCount, setErrorCount] = useState(0);
  const [validationErrors, setValidationErrors] = useState<ValidationError[]>([]);
  const [previewList, setPreviewList] = useState<ParsedParticipant[]>([]);
  const [reusedPreview, setReusedPreview] = useState(false);
  const [hasPreviewed, setHasPreviewed] = useState(false);

  // Commit / Results state
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [registeredParticipants, setRegisteredParticipants] = useState<RegisteredParticipant[]>([]);
  const [isCommitted, setIsCommitted] = useState(false);
  const [isRecovered, setIsRecovered] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  // 1. Download official template
  const handleDownloadTemplate = async () => {
    try {
      setIsDownloadingTemplate(true);
      const res = await axiosInstance.get('/institutions/portal/participants/template', {
        responseType: 'blob',
      });

      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'AL_MAVAHIB_Participant_Registration_Template.xlsx');
      document.body.appendChild(link);
      link.click();
      link.parentNode?.removeChild(link);
      window.URL.revokeObjectURL(url);

      addToast({
        title: 'Template Downloaded',
        message: 'The official registration template has been downloaded.',
        type: 'success',
      });
    } catch (err: any) {
      addToast({
        title: 'Download Failed',
        message: err.message || 'Could not download registration template. Please try again.',
        type: 'error',
      });
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  // 2. File Selection & Drag-and-drop
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const processFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      addToast({
        title: 'Invalid File Type',
        message: 'Only .xlsx Excel workbooks are supported. Macro-enabled (.xlsm) files are rejected.',
        type: 'error',
      });
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      addToast({
        title: 'File Too Large',
        message: 'Maximum allowed file size is 2MB.',
        type: 'error',
      });
      return;
    }

    setSelectedFile(file);
    // Reset preview states on new file selection
    setHasPreviewed(false);
    setImportBatchId(null);
    setValidationErrors([]);
    setPreviewList([]);
    setIsCommitted(false);
    setIsRecovered(false);
    setRegisteredParticipants([]);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  // 3. Upload & Preview
  const handlePreview = async () => {
    if (!selectedFile) return;

    try {
      setIsValidating(true);
      const formData = new FormData();
      formData.append('file', selectedFile);

      const res = await axiosInstance.post('/institutions/portal/participants/bulk/preview', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      const data = res.data;
      setHasPreviewed(true);
      setImportBatchId(data.importBatchId || null);
      setTotalRows(data.totalRows || 0);
      setValidRows(data.validRows || 0);
      setErrorCount(data.errorCount || 0);
      setValidationErrors(data.errors || []);
      setPreviewList(data.preview || []);
      setReusedPreview(Boolean(data.reusedPreview));

      if (data.valid) {
        addToast({
          title: 'Workbook Validated',
          message: `All ${data.validRows} participant rows validated successfully.`,
          type: 'success',
        });
      } else {
        addToast({
          title: 'Validation Errors Found',
          message: `Found ${data.errorCount} error(s) in the uploaded workbook. Please fix and re-upload.`,
          type: 'warning',
        });
      }
    } catch (err: any) {
      // Check if duplicate workbook was already committed recently (409 Conflict with recovered=true)
      if (err.response?.status === 409 && err.response?.data?.recovered) {
        const recoveredData = err.response.data;
        setIsRecovered(true);
        setIsCommitted(true);
        setHasPreviewed(true);
        setRegisteredParticipants(recoveredData.participants || []);
        addToast({
          title: 'Workbook Already Registered',
          message: 'An identical workbook was already registered recently. Recovered participant records.',
          type: 'info',
        });
        return;
      }

      const message =
        err.response?.data?.message || err.message || 'Failed to validate uploaded workbook.';
      addToast({
        title: 'Validation Failed',
        message,
        type: 'error',
      });

      if (err.response?.data?.errors) {
        setHasPreviewed(true);
        setValidationErrors(err.response.data.errors);
        setErrorCount(err.response.data.errorCount || err.response.data.errors.length);
        setTotalRows(err.response.data.totalRows || 0);
        setValidRows(err.response.data.validRows || 0);
        setPreviewList([]);
      }
    } finally {
      setIsValidating(false);
    }
  };

  // 4. Commit validated batch
  const handleCommit = async () => {
    if (!importBatchId) {
      addToast({
        title: 'Missing Preview Batch',
        message: 'Please preview the workbook before committing.',
        type: 'error',
      });
      return;
    }

    try {
      setIsCommitting(true);
      const res = await axiosInstance.post('/institutions/portal/participants/bulk/commit', {
        importBatchId,
      });

      const data = res.data;
      setIsCommitted(true);
      setIsRecovered(Boolean(data.recovered));
      setRegisteredParticipants(data.participants || []);

      addToast({
        title: 'Registration Successful',
        message: `Successfully registered ${data.registeredCount || data.participants?.length || 0} participants!`,
        type: 'success',
      });
    } catch (err: any) {
      // Check if 409 returned recovered batch
      if (err.response?.status === 409 && err.response?.data?.recovered) {
        const recoveredData = err.response.data;
        setIsCommitted(true);
        setIsRecovered(true);
        setRegisteredParticipants(recoveredData.participants || []);
        addToast({
          title: 'Batch Already Committed',
          message: 'This batch was already committed. Successfully loaded participant records.',
          type: 'info',
        });
        return;
      }

      const message =
        err.response?.data?.message || err.message || 'Failed to commit participant batch.';
      addToast({
        title: 'Commit Failed',
        message,
        type: 'error',
      });
    } finally {
      setIsCommitting(false);
      setIsConfirmModalOpen(false);
    }
  };

  const handleReset = () => {
    setSelectedFile(null);
    setHasPreviewed(false);
    setImportBatchId(null);
    setTotalRows(0);
    setValidRows(0);
    setErrorCount(0);
    setValidationErrors([]);
    setPreviewList([]);
    setIsCommitted(false);
    setIsRecovered(false);
    setRegisteredParticipants([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-8 max-w-6xl mx-auto pb-16">
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <Link
            href="/institution/participants"
            className="inline-flex items-center gap-1.5 text-xs text-purple-400 hover:text-purple-300 font-medium mb-2 transition-colors"
          >
            <ArrowLeft size={14} />
            <span>Back to Participants</span>
          </Link>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-purple-400 via-indigo-300 to-indigo-400">
              Excel Bulk Registration
            </h1>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-300 border border-purple-500/30">
              Bulk Import
            </span>
          </div>
          <p className="text-gray-400 text-sm mt-1">
            Register multiple students simultaneously using our official standardized Excel template.
          </p>
        </div>

        {/* Template Download Button */}
        <div>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            disabled={isDownloadingTemplate}
            className="w-full md:w-auto px-4 py-2.5 rounded-xl bg-[#16192E] hover:bg-[#1C203B] border border-purple-500/30 text-purple-300 font-medium text-xs flex items-center justify-center gap-2 transition-all shadow-lg shadow-purple-900/10 disabled:opacity-50"
          >
            {isDownloadingTemplate ? (
              <RefreshCw size={15} className="animate-spin text-purple-400" />
            ) : (
              <Download size={15} className="text-purple-400" />
            )}
            <span>Download Official Template (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Default Team Notice Card */}
      <div className="p-4 rounded-2xl bg-[#0D0F1E] border border-white/[0.08] flex items-center justify-between flex-wrap gap-4 text-xs">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
            <ShieldCheck size={18} />
          </div>
          <div>
            <span className="text-gray-400 block text-[11px]">Assigned Default Team</span>
            <span className="text-white font-semibold text-sm">
              {(typeof institution?.defaultTeamId === 'object' && institution.defaultTeamId?.name) || 'Assigned Institution Team'}
            </span>
          </div>
        </div>
        <div className="text-right text-[11px] text-gray-400">
          <span className="block">Chest numbers will be automatically allocated</span>
          <span className="text-purple-300 font-mono">Maximum 100 rows per workbook</span>
        </div>
      </div>

      {/* View 1: Upload and Preview Step (shown when not committed) */}
      {!isCommitted && (
        <div className="space-y-6">
          {/* Dropzone Card */}
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`p-8 sm:p-12 rounded-3xl border-2 border-dashed transition-all cursor-pointer flex flex-col items-center justify-center text-center relative ${
              isDragging
                ? 'border-purple-400 bg-purple-500/10'
                : selectedFile
                ? 'border-purple-500/50 bg-[#0D0F1E]'
                : 'border-white/[0.12] hover:border-purple-500/40 bg-[#0D0F1E]/60 hover:bg-[#0D0F1E]'
            }`}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept=".xlsx"
              className="hidden"
            />

            <div className="w-16 h-16 rounded-2xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400 mb-4">
              {selectedFile ? <FileSpreadsheet size={32} /> : <Upload size={32} />}
            </div>

            {selectedFile ? (
              <div className="space-y-1">
                <span className="text-white font-semibold text-base block">{selectedFile.name}</span>
                <span className="text-gray-400 text-xs font-mono block">
                  {(selectedFile.size / 1024).toFixed(1)} KB • Click or drop another file to replace
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                <span className="text-white font-semibold text-base block">
                  Drag and drop your filled Excel workbook here
                </span>
                <span className="text-gray-400 text-xs block">
                  Supports standard Microsoft Excel <strong className="text-gray-200">.xlsx</strong> files up to 2MB
                </span>
                <span className="inline-block text-[11px] text-purple-400 font-medium underline mt-2">
                  Browse files from your computer
                </span>
              </div>
            )}
          </div>

          {/* Action Row */}
          {selectedFile && !hasPreviewed && (
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={handleReset}
                className="px-4 py-2.5 rounded-xl border border-white/[0.08] text-gray-300 hover:text-white text-xs font-medium transition-colors"
              >
                Clear File
              </button>
              <button
                type="button"
                onClick={handlePreview}
                disabled={isValidating}
                className="px-6 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold text-xs transition-all shadow-lg shadow-purple-900/30 flex items-center gap-2 disabled:opacity-50"
              >
                {isValidating ? (
                  <>
                    <RefreshCw size={14} className="animate-spin" />
                    <span>Validating Workbook...</span>
                  </>
                ) : (
                  <>
                    <FileCheck size={14} />
                    <span>Validate & Preview Records</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Preview & Validation Results Section */}
          {hasPreviewed && (
            <div className="space-y-6 pt-4">
              {/* Summary Metrics Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-4 rounded-2xl bg-[#0D0F1E] border border-white/[0.08]">
                  <span className="text-[11px] text-gray-400 block font-medium">Total Rows</span>
                  <span className="text-xl font-bold text-white font-mono mt-1 block">{totalRows}</span>
                </div>
                <div className="p-4 rounded-2xl bg-[#0D0F1E] border border-white/[0.08]">
                  <span className="text-[11px] text-emerald-400 block font-medium">Valid Records</span>
                  <span className="text-xl font-bold text-emerald-300 font-mono mt-1 block">{validRows}</span>
                </div>
                <div className="p-4 rounded-2xl bg-[#0D0F1E] border border-white/[0.08]">
                  <span className="text-[11px] text-rose-400 block font-medium">Errors</span>
                  <span className="text-xl font-bold text-rose-300 font-mono mt-1 block">{errorCount}</span>
                </div>
                <div className="p-4 rounded-2xl bg-[#0D0F1E] border border-white/[0.08]">
                  <span className="text-[11px] text-purple-400 block font-medium">Status</span>
                  <span className="text-xs font-semibold mt-2 inline-flex items-center gap-1.5">
                    {errorCount === 0 ? (
                      <span className="text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 size={14} /> Ready to Register
                      </span>
                    ) : (
                      <span className="text-rose-400 flex items-center gap-1">
                        <AlertCircle size={14} /> Fix Required
                      </span>
                    )}
                  </span>
                </div>
              </div>

              {reusedPreview && (
                <div className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/20 text-xs text-purple-300 flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-purple-400 shrink-0" />
                  <span>Restored active preview session for this workbook.</span>
                </div>
              )}

              {/* Error Table if validation failed */}
              {validationErrors.length > 0 && (
                <div className="p-6 rounded-3xl bg-[#0D0F1E] border border-rose-500/30 space-y-4">
                  <div className="flex items-center gap-2 text-rose-400 font-semibold text-sm">
                    <AlertTriangle size={18} />
                    <span>Validation Failed ({validationErrors.length} Issue{validationErrors.length > 1 ? 's' : ''})</span>
                  </div>
                  <p className="text-xs text-gray-400">
                    The registration cannot proceed until all issues are resolved in the workbook.
                  </p>

                  <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#16192E] text-gray-400 border-b border-white/[0.06] font-mono uppercase text-[11px]">
                        <tr>
                          <th className="py-3 px-4">Row</th>
                          <th className="py-3 px-4">Field</th>
                          <th className="py-3 px-4">Error Description</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04]">
                        {validationErrors.map((err, idx) => (
                          <tr key={idx} className="hover:bg-rose-500/5">
                            <td className="py-3 px-4 font-mono text-purple-300 font-semibold">
                              Row {err.row}
                            </td>
                            <td className="py-3 px-4 text-gray-300 capitalize font-mono text-[11px]">
                              {err.field}
                            </td>
                            <td className="py-3 px-4 text-rose-300">
                              {err.message}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      onClick={handleReset}
                      className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-medium text-xs transition-colors"
                    >
                      Upload Corrected Workbook
                    </button>
                  </div>
                </div>
              )}

              {/* Valid Records Preview Table */}
              {errorCount === 0 && previewList.length > 0 && (
                <div className="p-6 rounded-3xl bg-[#0D0F1E] border border-white/[0.08] space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        Validated Participants Preview ({previewList.length})
                      </h3>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Verify the parsed records before confirming registration.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsConfirmModalOpen(true)}
                      disabled={isCommitting}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition-all shadow-lg shadow-emerald-900/30 flex items-center gap-2"
                    >
                      <Check size={14} />
                      <span>Confirm & Register All ({previewList.length})</span>
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#16192E] text-gray-400 border-b border-white/[0.06] font-mono uppercase text-[11px]">
                        <tr>
                          <th className="py-3 px-4">Row</th>
                          <th className="py-3 px-4">Participant Name</th>
                          <th className="py-3 px-4">Category Group</th>
                          <th className="py-3 px-4">Program</th>
                          <th className="py-3 px-4">Topic</th>
                          <th className="py-3 px-4">Conversation Partner</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04]">
                        {previewList.map((p, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02]">
                            <td className="py-3 px-4 font-mono text-gray-500">
                              #{p.rowNumber}
                            </td>
                            <td className="py-3 px-4 font-semibold text-white">
                              {p.name}
                            </td>
                            <td className="py-3 px-4">
                              <span className="px-2 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20 text-[11px]">
                                {p.groupName}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-gray-300">
                              {p.programName || <span className="text-gray-600 italic">None</span>}
                            </td>
                            <td className="py-3 px-4 text-gray-400">
                              {p.topicName || <span className="text-gray-600 italic">—</span>}
                            </td>
                            <td className="py-3 px-4 text-gray-400">
                              {p.groupPartners && p.groupPartners.length > 0 ? (
                                <span className="text-indigo-300 font-medium">
                                  {p.groupPartners.map((pt) => pt.inBatchName || pt.participantId).join(', ')}
                                </span>
                              ) : (
                                <span className="text-gray-600 italic">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* View 2: Committed / Results View */}
      {isCommitted && (
        <div className="space-y-6">
          <div className="p-8 rounded-3xl bg-[#0D0F1E] border border-emerald-500/30 text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mx-auto">
              <CheckCircle2 size={36} />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-white">
                {isRecovered ? 'Workbook Records Recovered' : 'Submitted for Admin Approval!'}
              </h2>
              <p className="text-gray-400 text-xs sm:text-sm mt-1 max-w-lg mx-auto">
                {isRecovered
                  ? 'An identical batch was already committed previously. Displaying all submitted participant records.'
                  : `Successfully submitted ${registeredParticipants.length} students. Chest numbers will be allocated after Admin approval.`}
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleReset}
                className="px-4 py-2.5 rounded-xl border border-white/[0.08] text-gray-300 hover:text-white text-xs font-medium transition-colors"
              >
                Upload Another Workbook
              </button>
              <Link
                href="/institution/participants"
                className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold text-xs transition-all shadow-lg shadow-purple-900/30 flex items-center gap-2"
              >
                <span>View All Participants</span>
                <ChevronRight size={14} />
              </Link>
            </div>
          </div>

          {/* Results Table */}
          {registeredParticipants.length > 0 && (
            <div className="p-6 rounded-3xl bg-[#0D0F1E] border border-white/[0.08] space-y-4">
              <h3 className="text-sm font-semibold text-white">
                Allocated Participant Credentials ({registeredParticipants.length})
              </h3>

              <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#16192E] text-gray-400 border-b border-white/[0.06] font-mono uppercase text-[11px]">
                    <tr>
                      <th className="py-3 px-4">Chest Number</th>
                      <th className="py-3 px-4">Participant Name</th>
                      <th className="py-3 px-4">Category Group</th>
                      <th className="py-3 px-4">Assigned Team</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {registeredParticipants.map((p, idx) => (
                      <tr key={p._id || idx} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4">
                          {p.chestNumber ? (
                            <span className="font-mono text-purple-300 font-bold px-2 py-0.5 rounded bg-purple-500/10 border border-purple-500/30">
                              #{p.chestNumber}
                            </span>
                          ) : (
                            <span className="text-amber-300 font-semibold px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30">
                              Pending Approval
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-semibold text-white">
                          {p.name}
                        </td>
                        <td className="py-3 px-4 text-gray-400">
                          {typeof p.groupId === 'object' && p.groupId !== null
                            ? (p.groupId as any).name
                            : 'Group'}
                        </td>
                        <td className="py-3 px-4 text-gray-400">
                          {typeof p.teamId === 'object' && p.teamId !== null
                            ? (p.teamId as any).name
                            : (typeof institution?.defaultTeamId === 'object' && institution.defaultTeamId?.name) || 'Assigned Team'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Commit Confirmation Modal */}
      <ConfirmModal
        isOpen={isConfirmModalOpen}
        title="Confirm Bulk Participant Registration"
        message={`You are about to register ${validRows} participant(s) under your institution's assigned team (${
          (typeof institution?.defaultTeamId === 'object' && institution.defaultTeamId?.name) || 'Default Team'
        }). Unique chest numbers will be automatically allocated from the festival ranges. This action cannot be undone. Proceed?`}
        confirmText="Register Participants"
        cancelText="Cancel"
        onConfirm={handleCommit}
        onCancel={() => setIsConfirmModalOpen(false)}
        isLoading={isCommitting}
      />
    </div>
  );
}
