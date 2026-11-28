'use client';

import React, { useEffect, useState, useMemo } from 'react';
import { apiRequest, API_BASE_URL } from '@/lib/api';
import { Trash2, Plus, X, User, Users, Flag, Save, Layers, Grid, FileText, Globe, Image, Upload, Search, ChevronDown, List, MoreVertical, Calendar, AlertTriangle, Edit, Building2, CheckCircle2, Clock } from 'lucide-react';
import { useGroups, useTeams, usePrograms, useParticipants, usePaginatedParticipants, useInstitutions, useInvalidate } from '@/lib/queries';
import ToastContainer from '@/components/ToastContainer';
import ConfirmModal from '@/components/ConfirmModal';
import { useToast } from '@/lib/useToast';

// Memoized Row Component to prevent full table re-renders on hover
const ParticipantRow = React.memo(({ p, index, displayIndex, hoveredParticipant, setHoveredParticipant, setViewParticipant, setSelectedParticipantForProgram, setShowAddProgramModal, handleDelete }: any) => {
    return (
        <tr 
            className="hover:bg-[#252236] transition-colors group cursor-pointer"
            onMouseEnter={() => setHoveredParticipant(p._id)}
            onMouseLeave={() => setHoveredParticipant(null)}
            onClick={() => setViewParticipant(p)}
        >
            <td className="p-4 text-gray-600">{displayIndex}</td>
            <td className="p-4 font-mono text-purple-300 font-bold">{p.chestNumber}</td>
            <td className="p-4">
            <div className="flex items-center gap-3">
                <div className="relative w-10 h-10 flex-shrink-0">
                    <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-purple-500 to-indigo-500 flex items-center justify-center text-xs font-bold text-white border-2 border-white/10">
                        {p.name.charAt(0)}
                    </div>
                    <img 
                        src={`${API_BASE_URL}/participants/${p._id}/photo`} 
                        alt={p.name} 
                        loading="lazy"
                        className="absolute inset-0 w-full h-full rounded-full object-cover border-2 border-purple-500/30"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                </div>
                <div className="flex flex-col min-w-0">
                    <span className="font-semibold text-gray-200">{p.name}</span>
                    {p.institutionId && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-purple-300 font-mono mt-0.5">
                            <Building2 size={10} className="text-purple-400" />
                            {typeof p.institutionId === 'object'
                                ? p.institutionId.code || p.institutionId.name
                                : 'Institution'}
                        </span>
                    )}
                </div>

            </div>
            </td>
            <td className="p-4">
            <div className="flex flex-col text-sm">
                <span className="text-gray-300 font-medium">{p.teamId?.name || 'No Team'}</span>
                <span className="text-gray-500 text-xs">{p.groupId?.name || 'No Group'}</span>
            </div>
            </td>
            <td className="p-4">
            <div className="flex flex-wrap gap-1">
                {p.programs?.length > 0 ? (
                    p.programs.slice(0, 2).map((prog: any) => (
                        <span key={prog._id || prog} className="text-xs bg-gray-800 text-gray-400 px-2 py-1 rounded border border-gray-700">
                            {prog.name || 'Program'}
                        </span>
                    ))
                ) : (
                    <span className="text-xs text-gray-600 italic">None</span>
                )}
                {p.programs?.length > 2 && (
                        <span className="text-xs bg-gray-800 text-gray-500 px-2 py-1 rounded border border-gray-700">+{p.programs.length - 2}</span>
                )}
            </div>
            </td>
            <td className="p-4 relative">
            <button 
                onClick={(e) => {
                e.stopPropagation();
                handleDelete(p._id);
                }}
                className="text-gray-600 hover:text-red-400 p-2 rounded-lg hover:bg-red-500/10 transition-colors"
                title="Delete"
            >
                <Trash2 size={18} />
            </button>
            </td>
        </tr>
    );
});
ParticipantRow.displayName = 'ParticipantRow';

// Modern Custom Select Component
const CustomSelect = ({ value, onChange, options, placeholder, icon: Icon, disabled = false, className = '' }: any) => {
    const [isOpen, setIsOpen] = useState(false);
    const wrapperRef = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setIsOpen(false);
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const selectedOption = options.find((o: any) => String(o.value) === String(value));

    return (
        <div 
            className={`relative group ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className}`} 
            ref={wrapperRef}
        >
            {Icon && <Icon className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 group-hover:text-purple-400 transition-colors z-10 pointer-events-none" size={18} />}
            <div 
                onClick={() => !disabled && setIsOpen(!isOpen)}
                className={`w-full p-3.5 ${Icon ? 'pl-11' : 'pl-4'} pr-10 rounded-xl bg-[#0F0D15] border border-gray-700/50 hover:border-gray-600 focus:border-purple-500 cursor-pointer transition-all flex items-center min-h-[50px] shadow-inner font-medium`}
            >
                <span title={selectedOption ? selectedOption.label : placeholder} className={`block truncate flex-1 min-w-0 ${selectedOption ? "text-gray-200" : "text-gray-500"}`}>
                    {selectedOption ? selectedOption.label : placeholder}
                </span>
            </div>
            <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none text-gray-500 group-hover:text-purple-400 transition-colors z-10">
                <ChevronDown size={18} className={`transition-transform duration-300 ${isOpen ? 'rotate-180 text-purple-400' : ''}`} />
            </div>

            {isOpen && (
                <div className="absolute z-50 w-full mt-2 bg-[#1A1825] border border-purple-500/30 rounded-xl shadow-2xl shadow-purple-900/30 overflow-hidden animate-in slide-in-from-top-2 fade-in duration-200">
                    <div className="max-h-[160px] overflow-y-auto no-scrollbar flex flex-col py-2">
                        <div
                            onClick={() => { onChange(''); setIsOpen(false); }}
                            className="px-4 py-3 text-gray-500 hover:bg-white/5 cursor-pointer italic text-sm border-b border-white/5 transition-colors shrink-0"
                        >
                            {placeholder}
                        </div>
                        {options.length === 0 ? (
                            <div className="px-4 py-8 text-gray-500 italic text-sm text-center flex flex-col items-center gap-2 shrink-0">
                                <Grid size={24} className="opacity-20" />
                                No options available
                            </div>
                        ) : (
                            options.map((opt: any) => (
                                <div
                                    key={opt.value}
                                    onClick={() => { onChange(opt.value); setIsOpen(false); }}
                                    className={`px-4 py-3 cursor-pointer transition-all text-sm flex items-center gap-2 shrink-0 ${
                                        String(value) === String(opt.value)
                                            ? 'bg-purple-500/10 text-purple-300 font-bold border-l-[3px] border-purple-500'
                                            : 'text-gray-300 border-l-[3px] border-transparent hover:bg-white/5 hover:text-white hover:border-gray-500'
                                    }`}
                                >
                                    <span title={opt.label} className="truncate flex-1 min-w-0">{opt.label}</span>
                                    {String(value) === String(opt.value) && <div className="ml-auto w-1.5 h-1.5 rounded-full bg-purple-400 shrink-0" />}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default function ParticipantsPage() {
  const { data: groups = [] as any[] } = useGroups();
  const { data: teams = [] as any[] } = useTeams();
  const { data: programs = [] as any[] } = usePrograms();
  const { invalidateParticipants, invalidateTeams, invalidateGroups, invalidateTeamParticipants, invalidateGroupParticipants, invalidateProgramParticipants, invalidateChestRanges } = useInvalidate();
  const { toasts, addToast, dismissToast } = useToast();
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;
  
  const [search, setSearch] = useState('');
  const [filterGroupId, setFilterGroupId] = useState('');
  const [filterTeamId, setFilterTeamId] = useState('');
  const [filterInstitutionId, setFilterInstitutionId] = useState('');

  const { data: instResponse } = useInstitutions('', 1, 100);
  const institutions = instResponse?.data || [];

  const { data: paginatedData } = usePaginatedParticipants(currentPage, itemsPerPage, filterGroupId, filterTeamId, search, filterInstitutionId);
  const participants = paginatedData?.data || [];
  const backendTotal = paginatedData?.total || 0;
  const backendTotalPages = paginatedData?.pages || 1;
  const [form, setForm] = useState<{
    name: string;
    chestNumber: string;
    teamId: string;
    groupId: string;
    selectedPrograms: string[];
    selectedTopics: Record<string, string>;
    language: string;
    programId: string;
    topicId: string;
    image: string;
  }>({ name: '', chestNumber: '', teamId: '', groupId: '', selectedPrograms: [], selectedTopics: {}, language: '', programId: '', topicId: '', image: '' });
  
  const [createPartnerSearchQ, setCreatePartnerSearchQ] = useState('');
  const [createPartnerResults, setCreatePartnerResults] = useState<any[]>([]);
  const [isSearchingCreatePartner, setIsSearchingCreatePartner] = useState(false);
  const [createGroupPartners, setCreateGroupPartners] = useState<Record<string, Array<{ _id: string; name: string; chestNumber: string }>>>({});

  // Admin Institution Approval Queue State
  const [activeTab, setActiveTab] = useState<'official' | 'pending'>('official');
  const [pendingParticipants, setPendingParticipants] = useState<any[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [pendingLoading, setPendingLoading] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejectModalParticipant, setRejectModalParticipant] = useState<any | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [rejectingId, setRejectingId] = useState<string | null>(null);

  const fetchPendingParticipants = React.useCallback(async () => {
    try {
      setPendingLoading(true);
      const params = new URLSearchParams({ limit: '100' });
      if (filterGroupId) params.set('groupId', filterGroupId);
      if (filterInstitutionId) params.set('institutionId', filterInstitutionId);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest(`/participants/pending?${params.toString()}`);
      setPendingParticipants(res.data || []);
      setPendingTotal(res.total || 0);
    } catch (e: any) {
      console.error('Failed to fetch pending participants:', e);
    } finally {
      setPendingLoading(false);
    }
  }, [filterGroupId, filterInstitutionId, search]);

  useEffect(() => {
    fetchPendingParticipants();
  }, [fetchPendingParticipants]);

  const handleApprovePending = async (p: any) => {
    try {
      setApprovingId(p._id);
      const res = await apiRequest(`/participants/${p._id}/approve`, 'POST');
      addToast({
        title: 'Participant Approved',
        message: res.message || `${p.name} approved and assigned Chest #${res.participant?.chestNumber}`,
        type: 'success',
      });
      await fetchPendingParticipants();
      invalidateParticipants();
      invalidateChestRanges();
      invalidateTeams();
      invalidateGroups();
      (p.programs || []).forEach((prog: any) => invalidateProgramParticipants(prog._id || prog));
    } catch (e: any) {
      addToast({ title: 'Approval Failed', message: e.message || 'Failed to approve participant', type: 'error' });
    } finally {
      setApprovingId(null);
    }
  };

  const handleRejectPending = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalParticipant) return;
    const reason = rejectionReason.trim();
    if (!reason) {
      addToast({ title: 'Reason Required', message: 'Please enter a rejection reason.', type: 'warning' });
      return;
    }
    try {
      setRejectingId(rejectModalParticipant._id);
      await apiRequest(`/participants/${rejectModalParticipant._id}/reject`, 'POST', { reason });
      addToast({
        title: 'Submission Rejected',
        message: `${rejectModalParticipant.name} has been rejected.`,
        type: 'info',
      });
      setRejectModalParticipant(null);
      setRejectionReason('');
      await fetchPendingParticipants();
    } catch (e: any) {
      addToast({ title: 'Rejection Failed', message: e.message || 'Failed to reject participant', type: 'error' });
    } finally {
      setRejectingId(null);
    }
  };

  useEffect(() => {
    const selectedProg = programs.find(p => p._id === form.programId);
    if (!selectedProg?.isConversation || !form.teamId || !form.groupId) {
      setCreatePartnerResults(prev => (prev.length === 0 ? prev : []));
      return;
    }

    const delayDebounceFn = setTimeout(async () => {
      setIsSearchingCreatePartner(true);
      try {
        const safeQuery = encodeURIComponent(createPartnerSearchQ.trim());
        const teamIdStr = typeof form.teamId === 'object' ? (form.teamId as any)._id : form.teamId;
        const groupIdStr = typeof form.groupId === 'object' ? (form.groupId as any)._id : form.groupId;
        const data = await apiRequest(`/participants/search-eligible?q=${safeQuery}&teamId=${teamIdStr}&groupId=${groupIdStr}&programId=${form.programId}`);
        const selectedCoPartners = createGroupPartners[form.programId] || [];
        const filtered = (data || []).filter((p: any) => !selectedCoPartners.some(sp => sp._id === p._id));
        setCreatePartnerResults(filtered);
      } catch (e) {
        console.error(e);
        setCreatePartnerResults(prev => (prev.length === 0 ? prev : []));
      } finally {
        setIsSearchingCreatePartner(false);
      }
    }, 400);

    return () => clearTimeout(delayDebounceFn);
  }, [createPartnerSearchQ, form.programId, form.teamId, form.groupId, programs, createGroupPartners]);


  // Chest Number Range state for participant creation
  const [rangeInfo, setRangeInfo] = useState<{
    nextChestNumber: string;
    startNumber: number;
    endNumber: number;
    totalAssigned: number;
    remainingCapacity: number;
  } | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [isRangeFull, setIsRangeFull] = useState(false);
  const [isManualChest, setIsManualChest] = useState(false);
  const [isLoadingNextChest, setIsLoadingNextChest] = useState(false);

  const fetchNextChestNumber = React.useCallback(async (groupId: string, force = false) => {
    if (!groupId) {
      setRangeInfo(null);
      setRangeError(null);
      setIsRangeFull(false);
      return;
    }
    setIsLoadingNextChest(true);
    setRangeError(null);
    try {
      const res = await apiRequest(`/chest-ranges/group/${groupId}/next`);
      if (res?.data) {
        setRangeInfo(res.data);
        setIsRangeFull(false);
        if (force || !isManualChest) {
          setForm(prev => ({ ...prev, chestNumber: String(res.data.nextChestNumber) }));
        }
      }
    } catch (err: any) {
      setRangeInfo(null);
      const errMsg = err.message || '';
      if (errMsg.toLowerCase().includes('exhausted')) {
        setIsRangeFull(true);
        setRangeError(errMsg);
      } else if (errMsg.toLowerCase().includes('not configured')) {
        // No range configured for this group: preserve manual registration
        setRangeInfo(null);
        setRangeError(null);
        setIsRangeFull(false);
      } else {
        setRangeError(errMsg);
      }
    } finally {
      setIsLoadingNextChest(false);
    }
  }, [isManualChest]);

  const [hoveredParticipant, setHoveredParticipant] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // When create form opens, if group is selected but chest number is empty, fetch next
  useEffect(() => {
    if (showCreateForm && form.groupId && !isManualChest && !form.chestNumber) {
      fetchNextChestNumber(form.groupId, false);
    }
  }, [showCreateForm, form.groupId, isManualChest, form.chestNumber, fetchNextChestNumber]);
  const [viewParticipant, setViewParticipant] = useState<any>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', chestNumber: '', teamId: '', groupId: '', image: '' });
  const [programToRemove, setProgramToRemove] = useState<string | null>(null);
  const [isRemovingProgram, setIsRemovingProgram] = useState(false);
  const [expandedProgramId, setExpandedProgramId] = useState<string | null>(null);
  const [showAddProgramModal, setShowAddProgramModal] = useState(false);
  const [selectedParticipantForProgram, setSelectedParticipantForProgram] = useState<any>(null);
  const [programForm, setProgramForm] = useState<{
    language: string; 
    programId: string;
    topicId: string;
    selectedPrograms: string[];
    selectedTopics: Record<string, string>;
  }>({ language: '', programId: '', topicId: '', selectedPrograms: [], selectedTopics: {} });

  // Derive unique languages from programs
  const languages = useMemo(() => Array.from(new Set(programs.map(p => p.language))), [programs]);
  
  // Filter programs based on selected language & chosen group in main form
  const filteredProgramsMain = useMemo(() => {
    console.log('--- FILTERING PROGRAMS ---');
    console.log('Participant form state:');
    console.log('- form.language:', form.language);
    console.log('- form.groupId:', form.groupId);
    console.log('- form.groupId type:', typeof form.groupId);
    console.log('- programs.length:', programs.length);
    
    programs.forEach(p => {
        if(p.name === 'DEBUG_PROGRAM_002') {
            console.log('--- DEBUG_PROGRAM_002 RUNTIME VALUES ---');
            console.log('Program state:');
            console.log('- name:', p.name);
            console.log('- language:', p.language);
            console.log('- groupId:', p.groupId);
            console.log('- groupId type:', typeof p.groupId);
            console.log('- populated groupId._id if present:', p.groupId?._id);
            console.log('--- EXACT FILTER LOGIC TRACE ---');
            console.log('- p.language:', p.language);
            console.log('- form.language:', form.language);
            console.log('- p.groupId:', p.groupId);
            console.log('- p.groupId._id:', p.groupId?._id);
            console.log('- form.groupId:', form.groupId);
            console.log('- String(p.groupId?._id):', String(p.groupId?._id));
            console.log('- String(form.groupId):', String(form.groupId));
            console.log('Condition 1 (p.language === form.language):', p.language === form.language);
            console.log('Condition 2 (p.groupId?._id === form.groupId):', p.groupId?._id === form.groupId);
            console.log('Condition 3 (p.groupId === form.groupId):', p.groupId === form.groupId);
            console.log('Overall Match:', p.language === form.language && (p.groupId?._id === form.groupId || p.groupId === form.groupId));
        }
    });

    if (!form.language || !form.groupId) return [];
    
    const afterLanguage = programs.filter(p => p.language === form.language);
    console.log('-> after language filter:', afterLanguage.length);
    const afterGroup = afterLanguage.filter(p => (p.groupId?._id === form.groupId || p.groupId === form.groupId));
    console.log('-> after group filter:', afterGroup.length);
    return afterGroup;
  }, [programs, form.language, form.groupId]);

  // Filter programs based on selected language & participant's group in modal
  const filteredProgramsModal = useMemo(() => {
    const targetParticipant = viewParticipant || selectedParticipantForProgram;
    if (!programForm.language || !targetParticipant) return [];
    const pGroupId = targetParticipant.groupId?._id || targetParticipant.groupId;
    return programs.filter(p => 
      p.language === programForm.language && 
      (p.groupId?._id === pGroupId || p.groupId === pGroupId)
    );
  }, [programs, programForm.language, viewParticipant, selectedParticipantForProgram]);

  const [partnerSearchQ, setPartnerSearchQ] = useState('');
  const [partnerResults, setPartnerResults] = useState<any[]>([]);
  const [selectedPartners, setSelectedPartners] = useState<any[]>([]);
  const [officialChestId, setOfficialChestId] = useState<string>('');
  const [isSearchingPartner, setIsSearchingPartner] = useState(false);

  // Determine if the selected program in the modal is a conversation program
  const selectedModalProgramOb = useMemo(() => {
    return programs.find(p => p._id === programForm.programId);
  }, [programForm.programId, programs]);

  const [partnerSearchError, setPartnerSearchError] = useState<string>('');

  useEffect(() => {
    if (!selectedModalProgramOb?.isConversation || !viewParticipant?._id) {
        setPartnerResults(prev => (prev.length === 0 ? prev : []));
        setPartnerSearchError(prev => (prev === '' ? prev : ''));
        return;
    }
    
    // Clear error on new search attempt
    setPartnerSearchError(prev => (prev === '' ? prev : ''));

    const delayDebounceFn = setTimeout(async () => {
      setIsSearchingPartner(true);
      try {
        const safeQuery = encodeURIComponent(partnerSearchQ.trim());
        const data = await apiRequest(`/participants/search-eligible?q=${safeQuery}&primaryId=${viewParticipant._id}`);
        // Filter out already selected partners
        const filtered = data.filter((p: any) => !selectedPartners.some(sp => sp._id === p._id));
        setPartnerResults(filtered);
      } catch (e: any) {
        console.error(e);
        setPartnerResults(prev => (prev.length === 0 ? prev : []));
        
        // Map backend 400 message to existing UI error message
        if (e.message && e.message.includes("Primary participant must have a Team and Group assigned")) {
            setPartnerSearchError("Please save the participant's Team and Group changes before assigning a Pair/Group program.");
        } else {
            setPartnerSearchError(e.message || "Unable to load eligible participants. Please try again.");
        }
      } finally {
        setIsSearchingPartner(false);
      }
    }, 400);
    return () => clearTimeout(delayDebounceFn);
  }, [partnerSearchQ, selectedModalProgramOb?.isConversation, selectedModalProgramOb?._id, viewParticipant?._id, selectedPartners]);

  // Load existing ConversationPair when selecting a conversation program in view modal
  useEffect(() => {
    if (!selectedModalProgramOb?.isConversation || !viewParticipant?._id) return;

    let isMounted = true;
    (async () => {
      try {
        const pairs = await apiRequest(`/conversation-pairs/by-program/${selectedModalProgramOb._id}`);
        if (!isMounted) return;
        const myPair = pairs.find((cp: any) => 
          cp.participants.some((p: any) => (p._id || p) === viewParticipant._id)
        );
        if (myPair) {
          const otherMembers = myPair.participants.filter(
            (p: any) => (p._id || p) !== viewParticipant._id
          );
          setSelectedPartners(otherMembers);
          const primId = myPair.primaryParticipantId?._id || myPair.primaryParticipantId;
          setOfficialChestId(primId || viewParticipant._id);
        } else {
          setOfficialChestId(viewParticipant._id);
        }
      } catch (err) {
        console.error("Failed to load conversation pair details:", err);
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [selectedModalProgramOb?._id, selectedModalProgramOb?.isConversation, viewParticipant?._id]);

  const [isAddingProgramMode, setIsAddingProgramMode] = useState(false);

  // Reset add mode when opening new participant
  useEffect(() => {
    if (viewParticipant?._id) {
       setIsAddingProgramMode(false);
    }
  }, [viewParticipant?._id]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 500 * 1024) { // 500KB limit
        addToast({ title: 'Validation Error', message: "Image size must be less than 500KB", type: 'warning' });
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setForm(prev => ({ ...prev, image: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const finalPrograms = [...form.selectedPrograms];
      if (form.programId && !finalPrograms.includes(form.programId)) {
          finalPrograms.push(form.programId);
      }

      // Validate Group Program Partner requirement
      for (const progId of finalPrograms) {
        const prog = programs.find(p => p._id === progId);
        if (prog?.isConversation) {
          const partners = createGroupPartners[progId];
          if (!partners || partners.length === 0) {
            addToast({ title: 'Partner Required', message: `Please select at least 1 partner for ${prog.name} (minimum 2 participants total).`, type: 'warning' });
            return;
          }
        }
      }

      const finalSelectedTopics = { ...form.selectedTopics };
      if (form.programId && form.topicId && !finalSelectedTopics[form.programId]) {
          finalSelectedTopics[form.programId] = form.topicId;
      }

      const programTopics = finalPrograms
        .filter(pid => finalSelectedTopics[pid])
        .map(pid => ({ programId: pid, topicId: finalSelectedTopics[pid] }));

      const groupPartnersPayload = Object.entries(createGroupPartners)
        .filter(([pid, partners]) => finalPrograms.includes(pid) && Array.isArray(partners) && partners.length > 0)
        .map(([pid, partners]) => ({ programId: pid, partnerIds: partners.map(p => p._id) }));

      await apiRequest('/participants', 'POST', {
        name: form.name,
        chestNumber: form.chestNumber,
        teamId: form.teamId || undefined,
        groupId: form.groupId || undefined,
        programs: finalPrograms,
        programTopics,
        groupPartners: groupPartnersPayload,
        image: form.image
      });
      invalidateParticipants();
      invalidateChestRanges();
      finalPrograms.forEach((pid: string) => invalidateProgramParticipants(pid));
      if (form.teamId) {
        invalidateTeams();
        invalidateTeamParticipants(form.teamId);
      }
      if (form.groupId) {
        invalidateGroups();
        invalidateGroupParticipants(form.groupId);
      }
      const keptGroupId = form.groupId;
      // Keep teamId and groupId for faster entry, reset others
      setForm(prev => ({ ...prev, name: '', chestNumber: '', selectedPrograms: [], selectedTopics: {}, programId: '', topicId: '', language: '', image: '' }));
      setIsManualChest(false);
      if (keptGroupId) {
        fetchNextChestNumber(keptGroupId, true);
      }
      setCreateGroupPartners({});
      setCreatePartnerSearchQ('');
      setCreatePartnerResults([]);
      addToast({ title: 'Success', message: 'Participant added!', type: 'success' });
    } catch (e: any) {
      addToast({ title: 'Error', message: e.message || 'Failed to add participant', type: 'error' });
    }
  };

  const handleDelete = React.useCallback((id: string) => {
    setDeleteConfirmId(id);
  }, []);

  const confirmDeleteParticipant = async () => {
    if (!deleteConfirmId) return;
    try {
      const target = participants.find((p: any) => p._id === deleteConfirmId);
      const programsToInvalidate = target?.programs?.map((p: any) => p._id || p) || [];
      await apiRequest(`/participants/${deleteConfirmId}`, 'DELETE');
      invalidateParticipants();
      invalidateChestRanges();
      invalidateTeams();
      invalidateGroups();
      programsToInvalidate.forEach((pid: string) => invalidateProgramParticipants(pid));
      addToast({ title: 'Participant Deleted', message: 'Participant deleted successfully.', type: 'info' });
    } catch (e: any) { 
      addToast({ title: 'Delete Failed', message: e.message || 'Failed to delete participant', type: 'error' }); 
    } finally {
      setDeleteConfirmId(null);
    }
  };

  // Reset to page 1 when search or filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [search, filterGroupId, filterTeamId, filterInstitutionId]);

  const paginatedParticipants = participants;


  return (
    <div className="space-y-6 pb-20">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
           <h2 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-purple-400 to-pink-500">Participants</h2>
           <p className="text-gray-500 text-sm mt-0.5">Register new artists, manage teams, and assign programs.</p>
        </div>
        <button 
          onClick={() => setShowCreateForm(!showCreateForm)}
          className="bg-purple-600 hover:bg-purple-500 text-white px-6 py-3 rounded-xl font-semibold flex items-center gap-2 shadow-lg shadow-purple-900/20 transition-all text-sm"
        >
          {showCreateForm ? <X size={18} /> : <Plus size={18} />}
          {showCreateForm ? 'Close Form' : 'Add Participant'}
        </button>
      </div>

      {/* View Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('official')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
            activeTab === 'official'
              ? 'bg-purple-600/25 border border-purple-500/40 text-purple-200'
              : 'bg-white/[0.03] border border-white/[0.06] text-gray-400 hover:text-white'
          }`}
        >
          <Users size={14} />
          <span>Official Participants</span>
          <span className="px-2 py-0.5 rounded-full bg-black/30 text-[11px] font-mono">{backendTotal}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('pending')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
            activeTab === 'pending'
              ? 'bg-amber-500/20 border border-amber-500/40 text-amber-200'
              : 'bg-white/[0.03] border border-white/[0.06] text-gray-400 hover:text-white'
          }`}
        >
          <Clock size={14} />
          <span>Pending Institution Approvals</span>
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono ${pendingTotal > 0 ? 'bg-amber-500/30 text-amber-200' : 'bg-black/30 text-gray-400'}`}>
            {pendingTotal}
          </span>
        </button>
      </div>

      {/* Main Form Card */}
      {showCreateForm && (
      <div className="bg-[#1E1B2E] rounded-3xl border border-[#2D283E] p-8 shadow-2xl relative overflow-hidden">
        {/* Decorative background glow */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-purple-900/10 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 pointer-events-none"></div>

        <form onSubmit={handleSubmit} className="space-y-10 relative z-10">
          
          {/* Identity Section */}
          <div className="space-y-6">
            <h3 className="text-xl font-bold flex items-center gap-2 text-purple-300">
               <User className="text-purple-500" size={24} /> Identity
            </h3>
            <div className="flex flex-col md:flex-row gap-6">
                {/* Image Upload */}
                <div className="flex flex-col items-center gap-2">
                    <div className="w-32 h-32 rounded-full border-2 border-dashed border-gray-600 flex items-center justify-center overflow-hidden bg-[#0F0D15] relative group">
                        {form.image ? (
                            <img src={form.image} alt="Profile" className="w-full h-full object-cover" />
                        ) : (
                            <User className="text-gray-600" size={40} />
                        )}
                        <label className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
                            <Upload className="text-white" size={24} />
                            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                        </label>
                    </div>
                    <p className="text-xs text-gray-500">Max 500KB</p>
                </div>

                <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 content-center">
                    <div className="space-y-2">
                        <label className="text-sm font-medium text-gray-300 ml-1">Artist/Participant Name</label>
                        <input 
                            placeholder="Enter full name" 
                            value={form.name} 
                            onChange={e => setForm({...form, name: e.target.value})}
                            className="w-full p-4 rounded-xl bg-[#13111C] border border-gray-700/50 text-white focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all placeholder:text-gray-600"
                            required
                        />
                    </div>
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="text-sm font-medium text-gray-300 ml-1">Chest Number</label>
                            {rangeInfo && (
                                <span className="text-[11px] font-mono text-purple-400 bg-purple-950/40 border border-purple-500/30 px-2 py-0.5 rounded-md">
                                    Range: {rangeInfo.startNumber} - {rangeInfo.endNumber}
                                </span>
                            )}
                        </div>
                        <input 
                            placeholder={isLoadingNextChest ? "Fetching next available..." : "E.g. 101"} 
                            value={form.chestNumber} 
                            onChange={e => {
                                setIsManualChest(true);
                                setForm(prev => ({ ...prev, chestNumber: e.target.value }));
                            }}
                            className="w-full p-4 rounded-xl bg-[#13111C] border border-gray-700/50 text-white focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all placeholder:text-gray-600"
                            required
                        />

                        {/* Status & Helper Info */}
                        {isLoadingNextChest && (
                            <p className="text-xs text-purple-400 animate-pulse flex items-center gap-1.5 mt-1 ml-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-purple-400 inline-block animate-ping" />
                                Fetching next available chest number...
                            </p>
                        )}

                        {!isLoadingNextChest && isRangeFull && (
                            <div className="mt-1.5 p-2.5 rounded-xl bg-red-950/40 border border-red-500/40 text-red-300 text-xs flex items-start gap-2">
                                <AlertTriangle size={15} className="shrink-0 text-red-400 mt-0.5" />
                                <span>Range is full. All numbers in this group's configured range are allocated. Expand range in Range Management or enter manually.</span>
                            </div>
                        )}

                        {!isLoadingNextChest && !isRangeFull && rangeInfo && (
                            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs px-1">
                                <span className="text-gray-400 flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                                    <span className="text-emerald-400 font-semibold">{rangeInfo.remainingCapacity} slots remaining</span>
                                    <span className="text-gray-500">({rangeInfo.totalAssigned} assigned)</span>
                                </span>

                                {isManualChest && rangeInfo.nextChestNumber && form.chestNumber !== String(rangeInfo.nextChestNumber) && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setIsManualChest(false);
                                            setForm(prev => ({ ...prev, chestNumber: String(rangeInfo.nextChestNumber) }));
                                        }}
                                        className="text-[11px] text-purple-400 hover:text-purple-300 underline font-medium cursor-pointer"
                                    >
                                        Reset to suggested ({rangeInfo.nextChestNumber})
                                    </button>
                                )}
                            </div>
                        )}

                        {!isLoadingNextChest && !rangeInfo && !rangeError && (
                            <p className="text-xs text-gray-500 mt-1 ml-1">
                                {form.groupId ? 'No range configured for this group. Manual entry allowed.' : 'Select a group to auto-assign next chest number.'}
                            </p>
                        )}
                    </div>
                </div>
            </div>
          </div>

          <div className="h-px bg-gray-800/50 w-full" />

          {/* Affiliation Section (Narrative replacement) */}
          <div className="space-y-6">
            <h3 className="text-xl font-bold flex items-center gap-2 text-purple-300">
               <Users className="text-purple-500" size={24} /> Affiliation & Grouping
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-300 ml-1">Select Team</label>
                  <CustomSelect 
                      value={form.teamId}
                      onChange={(val: string) => setForm({...form, teamId: val})}
                      options={teams.map(t => ({ value: t._id, label: t.name }))}
                      placeholder="Select a Team..."
                      icon={Flag}
                  />
               </div>
               <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-300 ml-1">Assign Group</label>
                  <CustomSelect 
                      value={form.groupId}
                      onChange={(val: string) => {
                        setForm(prev => ({ ...prev, groupId: val }));
                        setIsManualChest(false);
                        if (val) {
                          fetchNextChestNumber(val, true);
                        } else {
                          setRangeInfo(null);
                          setRangeError(null);
                          setIsRangeFull(false);
                        }
                      }}
                      options={groups.map(g => ({ value: g._id, label: g.name }))}
                      placeholder="Select a Group..."
                      icon={Layers}
                  />
               </div>
            </div>
          </div>

          <div className="h-px bg-gray-800/50 w-full" />

          {/* Media & Portfolio Section (Programs) */}
          <div className="space-y-6">
            <h3 className="text-xl font-bold flex items-center gap-2 text-purple-300">
               <Image className="text-purple-500" size={24} /> Participation & Programs
            </h3>
            <p className="text-sm text-gray-500 -mt-4 mb-4">Select programs this participant will compete in.</p>
            
            <div className="p-8 border-2 border-dashed border-gray-700/50 rounded-2xl bg-[#13111C]/50 flex flex-col gap-6">
                
                {/* Program Selectors */}
                <div className="flex flex-col md:flex-row gap-4 items-end">
                    <div className="flex-1 w-full space-y-2">
                        <label className="text-xs font-bold text-gray-500 uppercase tracking-widest ml-1">Filter Language</label>
                        <CustomSelect 
                            value={form.language}
                            onChange={(val: string) => setForm({...form, language: val, programId: ''})}
                            options={languages.map(l => ({ value: l, label: l }))}
                            placeholder="All Languages"
                            icon={Globe}
                        />
                    </div>
                    <div className="flex-[2] w-full space-y-2">
                        <label className="text-xs font-bold text-gray-500 uppercase tracking-widest ml-1">Select Program</label>
                        <CustomSelect 
                            value={form.programId}
                            onChange={(val: string) => setForm({...form, programId: val, topicId: ''})}
                            options={filteredProgramsMain.map((p: any) => ({ value: p._id, label: p.name }))}
                            placeholder="Choose a program..."
                            icon={List}
                            disabled={!form.language}
                        />
                    </div>
                    {form.programId && programs.find(p => p._id === form.programId)?.topics?.length > 0 && (
                      <div className="flex-[2] w-full space-y-2">
                          <label className="text-xs font-bold text-gray-500 uppercase tracking-widest ml-1 flex items-center gap-2">
                              Select Topic 
                              {programs.find(p => p._id === form.programId)?.isConversation && (
                                  <span className="bg-purple-900/50 border border-purple-500/30 text-purple-300 px-2 py-0.5 rounded text-[10px] normal-case tracking-normal shadow-sm" title="Updates will automatically sync to all members in the group">
                                      Group Sync
                                  </span>
                              )}
                          </label>
                          <CustomSelect 
                              value={form.topicId}
                              onChange={(val: string) => setForm({...form, topicId: val})}
                              options={programs.find(p => p._id === form.programId)?.topics.map((t: any) => ({ value: t._id, label: t.title })) || []}
                              placeholder="Choose a topic..."
                              icon={FileText}
                          />
                      </div>
                    )}
                    <button 
                         type="button"
                         onClick={(e) => {
                           e.preventDefault();
                           const selectedProg = programs.find(p => p._id === form.programId);
                           if (selectedProg?.topics?.length > 0 && !form.topicId) {
                               addToast({ title: 'Topic Required', message: 'Please select a topic for this program', type: 'warning' });
                               return;
                           }

                            if (selectedProg?.isConversation && (!createGroupPartners[form.programId] || createGroupPartners[form.programId].length === 0)) {
                                addToast({ title: 'Partner Required', message: `Please select at least 1 partner for ${selectedProg.name} (minimum 2 participants total).`, type: 'warning' });
                                return;
                            }
                            
                            if (form.programId && (!form.selectedPrograms.includes(form.programId) || (form.selectedPrograms.includes(form.programId) && form.selectedTopics[form.programId] !== form.topicId))) {
                              setForm(prev => {
                                const newSelectedTopics = { ...prev.selectedTopics };
                                if (prev.topicId) {
                                    newSelectedTopics[prev.programId] = prev.topicId;
                                }
                                const newPrograms = prev.selectedPrograms.includes(prev.programId) 
                                    ? prev.selectedPrograms 
                                    : [...prev.selectedPrograms, prev.programId];
                                    
                                return {
                                  ...prev,
                                  selectedPrograms: newPrograms,
                                  selectedTopics: newSelectedTopics,
                                  programId: '',
                                  topicId: ''
                                }
                              });
                            }
                          }}
                          disabled={!form.programId}
                          className="h-[50px] px-6 bg-purple-600 hover:bg-purple-500 text-white rounded-lg font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                     >
                         <Plus size={18} /> Add
                     </button>
                </div>

                {/* Partner Required Section for Selected Program */}
                {form.programId && programs.find(p => p._id === form.programId)?.isConversation && (
                  <div className="w-full bg-[#1A1825] border border-purple-500/30 p-4 rounded-xl space-y-3 animate-in fade-in duration-200">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-purple-300 uppercase tracking-widest flex items-center gap-1.5">
                        <Users size={14} className="text-purple-400" /> Group Participants <span className="text-red-400">*</span>
                      </span>
                      <span className="text-[11px] text-purple-400/80 italic">Minimum 2 participants total (Must be from same Team & Group)</span>
                    </div>

                    {(!form.teamId || !form.groupId) ? (
                      <div className="text-xs text-amber-400 bg-amber-950/40 p-3 rounded-lg border border-amber-500/30 flex items-center gap-2">
                        <AlertTriangle size={14} className="shrink-0" />
                        <span>Please select Team and Group in the fields above to search for eligible partners.</span>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {/* Currently Selected Co-participants Chips */}
                        {(createGroupPartners[form.programId] || []).length > 0 && (
                          <div className="space-y-1.5">
                            <span className="text-[11px] text-gray-400 font-semibold uppercase tracking-wider">Selected Co-participants ({(createGroupPartners[form.programId] || []).length}):</span>
                            <div className="flex flex-wrap gap-2">
                              {(createGroupPartners[form.programId] || []).map((cp) => (
                                <div key={cp._id} className="flex items-center gap-2 px-3 py-1.5 bg-purple-900/40 border border-purple-500/40 rounded-lg text-sm text-white">
                                  <span className="font-mono text-xs font-bold text-purple-300">#{cp.chestNumber}</span>
                                  <span className="font-bold text-xs">{cp.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCreateGroupPartners(prev => ({
                                        ...prev,
                                        [form.programId]: (prev[form.programId] || []).filter(p => p._id !== cp._id)
                                      }));
                                    }}
                                    className="text-purple-300 hover:text-red-400 transition-colors ml-1"
                                    title="Remove participant"
                                  >
                                    <X size={13} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Search input for adding co-participants */}
                        <div className="space-y-2">
                          <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
                            <input
                              type="text"
                              placeholder="Search participant by name or chest number to add..."
                              value={createPartnerSearchQ}
                              onChange={e => setCreatePartnerSearchQ(e.target.value)}
                              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0F0D15] border border-gray-700/50 text-white focus:border-purple-500 focus:outline-none text-sm placeholder-gray-600"
                            />
                            {isSearchingCreatePartner && (
                              <div className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
                            )}
                          </div>

                          {createPartnerResults.length > 0 && (
                            <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto custom-scrollbar p-1 bg-[#0F0D15] border border-gray-700/50 rounded-xl">
                              {createPartnerResults.map(p => (
                                <div
                                  key={p._id}
                                  onClick={() => {
                                    setCreateGroupPartners(prev => {
                                      const currentList = prev[form.programId] || [];
                                      if (currentList.some(item => item._id === p._id)) return prev;
                                      return {
                                        ...prev,
                                        [form.programId]: [...currentList, { _id: p._id, name: p.name, chestNumber: p.chestNumber }]
                                      };
                                    });
                                    setCreatePartnerSearchQ('');
                                    setCreatePartnerResults([]);
                                  }}
                                  className="p-2.5 hover:bg-purple-500/20 border border-transparent hover:border-purple-500/40 rounded-lg cursor-pointer flex justify-between items-center transition-all text-xs"
                                >
                                  <div className="flex flex-col">
                                    <span className="text-white font-medium">{p.name}</span>
                                    <span className="text-gray-500 text-[10px]">{p.teamId?.name || 'Same Team'} · {p.groupId?.name || 'Same Group'}</span>
                                  </div>
                                  <span className="text-purple-300 font-mono font-bold bg-purple-900/50 px-2 py-0.5 rounded border border-purple-500/30 flex items-center gap-1">
                                    <Plus size={12} /> #{p.chestNumber}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Chips Display */}
                {form.selectedPrograms.length > 0 ? (
                    <div className="flex flex-wrap gap-3 mt-2">
                        {form.selectedPrograms.map(progId => {
                            const prog = programs.find(p => p._id === progId);
                            const partners = createGroupPartners[progId] || [];
                            return (
                                <div key={progId} className="flex flex-col gap-1.5 bg-purple-900/30 text-purple-200 border border-purple-500/30 px-4 py-2.5 rounded-lg text-sm group hover:border-purple-400 transition-colors">
                                    <div className="flex items-center gap-3 justify-between">
                                        <div className="flex items-center gap-2">
                                            <span className="font-medium">{prog?.name || 'Unknown Program'}</span>
                                            {prog?.isConversation && (
                                                <span className="bg-purple-900/60 border border-purple-500/40 text-purple-300 px-1.5 py-0.5 rounded text-[10px] font-bold">
                                                    Group ({partners.length + 1} members)
                                                </span>
                                            )}
                                        </div>
                                        <button 
                                            type="button" 
                                            onClick={() => {
                                                setForm(prev => {
                                                    const newTopics = { ...prev.selectedTopics };
                                                    delete newTopics[progId];
                                                    return {
                                                        ...prev, 
                                                        selectedPrograms: prev.selectedPrograms.filter(id => id !== progId),
                                                        selectedTopics: newTopics
                                                    }
                                                });
                                                setCreateGroupPartners(prev => {
                                                    const copy = { ...prev };
                                                    delete copy[progId];
                                                    return copy;
                                                });
                                            }}
                                            className="text-purple-400 hover:text-white transition-colors"
                                        >
                                            <X size={16} />
                                        </button>
                                    </div>
                                    {prog?.isConversation && (
                                        <div className="text-xs text-purple-200 flex items-center gap-1.5 font-medium bg-purple-950/60 px-2.5 py-1 rounded border border-purple-500/30">
                                            <Users size={12} className="text-purple-400 shrink-0" />
                                            {partners.length > 0 ? (
                                                <span>Co-participants: <strong className="text-white">{partners.map(p => `#${p.chestNumber} ${p.name}`).join(', ')}</strong></span>
                                            ) : (
                                                <span className="text-amber-300 font-bold italic">Co-participants Missing!</span>
                                            )}
                                        </div>
                                    )}
                                    {form.selectedTopics[progId] && (
                                        <span className="text-xs text-purple-400/80 italic flex items-center gap-1">
                                            <FileText size={10} /> 
                                            {prog?.topics?.find((t: any) => t._id === form.selectedTopics[progId])?.title || 'Unknown Topic'}
                                        </span>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="text-center py-8 text-gray-600 flex flex-col items-center gap-2">
                        <Grid size={40} className="opacity-20" />
                        <p>No programs added yet.</p>
                    </div>
                )}

            </div>
          </div>

          {/* Action Footer */}
          <div className="pt-6 border-t border-gray-800 flex justify-end gap-4">
             <button 
                type="button"
                onClick={() => {
                    setForm({ name: '', chestNumber: '', teamId: '', groupId: '', selectedPrograms: [], selectedTopics: {}, language: '', programId: '', topicId: '', image: '' });
                    setShowCreateForm(false);
                }}
                className="px-6 py-3 rounded-xl border border-gray-700 text-gray-300 font-bold hover:bg-gray-800 transition-colors"
             >
                Cancel
             </button>
             <button 
                type="submit" 
                className="px-8 py-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold shadow-lg shadow-purple-900/20 flex items-center gap-2 transition-all transform active:scale-95"
             >
                 <Save size={18} /> Save Participant
             </button>
          </div>

        </form>
      </div>
      )}

      {/* List Section Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-4">
         <h2 className="text-xl font-bold text-white whitespace-nowrap">All Participants <span className="text-gray-600 text-sm font-normal">({backendTotal})</span></h2>
         <div className="flex flex-col md:flex-row gap-4 w-full xl:w-auto">
             <CustomSelect 
                 value={filterGroupId}
                 onChange={(val: string) => setFilterGroupId(val)}
                 options={groups.map(g => ({ value: g._id, label: g.name }))}
                 placeholder="All Groups"
                 className="w-full md:w-44 text-sm"
                 icon={Users}
             />
             <CustomSelect 
                 value={filterTeamId}
                 onChange={(val: string) => setFilterTeamId(val)}
                 options={teams.map(t => ({ value: t._id, label: t.name }))}
                 placeholder="All Teams"
                 className="w-full md:w-44 text-sm"
                 icon={Flag}
             />
             <CustomSelect 
                 value={filterInstitutionId}
                 onChange={(val: string) => setFilterInstitutionId(val)}
                 options={institutions.map((inst: any) => ({ value: inst._id, label: `${inst.name} (${inst.code})` }))}
                 placeholder="All Institutions"
                 className="w-full md:w-52 text-sm"
                 icon={Building2}
             />
             <div className="relative w-full md:w-64">
                 <input 
                    placeholder="Search participants..." 
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="pl-10 pr-4 py-2 h-[50px] rounded-xl bg-[#0F1120] border border-white/[0.07] text-white focus:outline-none focus:border-purple-500 w-full transition-all text-sm shadow-inner"
                 />
                 <div className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-600">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                 </div>
             </div>
         </div>
      </div>

      {/* Pending Institution Approvals Queue */}
      {activeTab === 'pending' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Clock size={18} className="text-amber-400" />
                <span>Pending Institution Registrations</span>
                <span className="text-gray-500 text-sm font-normal">({pendingTotal})</span>
              </h2>
              <p className="text-xs text-gray-400 mt-0.5">
                Review submissions before allocating Chest Numbers and admitting to the official list.
              </p>
            </div>
            <button
              type="button"
              onClick={fetchPendingParticipants}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-gray-200 cursor-pointer"
            >
              Refresh Queue
            </button>
          </div>

          {pendingLoading ? (
            <div className="p-12 text-center bg-[#0F1120]/50 rounded-3xl border border-white/[0.07] text-gray-400 text-sm">
              Loading pending submissions...
            </div>
          ) : pendingParticipants.length === 0 ? (
            <div className="p-14 text-center bg-[#0F1120]/50 rounded-3xl border border-dashed border-white/[0.07]">
              <CheckCircle2 size={36} className="mx-auto text-emerald-400/50 mb-3" />
              <h3 className="text-lg font-bold text-white">No Pending Submissions</h3>
              <p className="text-xs text-gray-400 mt-1">All institution participant submissions have been reviewed.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {pendingParticipants.map((p: any) => (
                <div
                  key={p._id}
                  className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center px-6 py-4 bg-[#131629] border border-white/[0.06] border-l-2 border-l-amber-500 rounded-xl"
                >
                  <div className="md:col-span-3 min-w-0">
                    <p className="font-semibold text-white text-sm truncate">{p.name}</p>
                    <p className="text-[11px] text-amber-300/90 mt-0.5 flex items-center gap-1">
                      <Building2 size={11} />
                      <span className="truncate">
                        {p.institutionId?.name || 'Institution'} ({p.institutionId?.code || 'N/A'})
                      </span>
                    </p>
                  </div>
                  <div className="md:col-span-2 text-xs text-gray-300">
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-300 font-semibold">
                      {p.groupId?.name || 'No Group'}
                    </span>
                  </div>
                  <div className="md:col-span-2 text-xs text-gray-400">
                    {p.teamId?.name || 'No Team'}
                  </div>
                  <div className="md:col-span-3 flex flex-wrap gap-1">
                    {p.programs?.length > 0 ? (
                      p.programs.map((prog: any) => (
                        <span key={prog._id || prog} className="text-[11px] bg-white/5 text-gray-300 px-2 py-0.5 rounded border border-white/10">
                          {prog.name || 'Program'}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-gray-500 italic">No programs</span>
                    )}
                  </div>
                  <div className="md:col-span-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={approvingId === p._id}
                      onClick={() => handleApprovePending(p)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      {approvingId === p._id ? 'Approving...' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectModalParticipant(p);
                        setRejectionReason('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/30 text-rose-300 text-xs font-bold cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
      <>
      {/* Participant List (Table) */}
      {/* Participant List (Table & Mobile Cards) */}
      {paginatedParticipants.length === 0 ? (
            <div className="col-span-full text-center p-16 bg-[#0F1120]/50 rounded-3xl border border-dashed border-white/[0.07] relative overflow-hidden group">
                <div className="absolute inset-0 bg-gradient-to-t from-purple-900/10 to-transparent pointer-events-none" />
                <div className="w-20 h-20 bg-white/[0.03] rounded-full flex items-center justify-center mx-auto mb-6 border border-white/[0.07] group-hover:border-purple-500/50 transition-colors shadow-lg shadow-purple-900/10">
                    <Users size={32} className="text-purple-500" />
                </div>
                <h3 className="text-2xl font-bold text-white mb-2">No participants found</h3>
                <p className="text-gray-500 max-w-sm mx-auto">Try adding a new participant, or check your search term if you're filtering.</p>
            </div>
      ) : (
       <div className="w-full mt-4">
        
        {/* Desktop Table Header */}
        <div className="hidden md:grid grid-cols-12 gap-4 px-6 py-2 mb-2 text-gray-500 text-[11px] font-bold uppercase tracking-wider items-center">
          <div className="col-span-1">#</div>
          <div className="col-span-2">Participant Code</div>
          <div className="col-span-3">Participant Name</div>
          <div className="col-span-2">Group</div>
          <div className="col-span-2">Team</div>
          <div className="col-span-1">Events</div>
          <div className="col-span-1 text-right">Actions</div>
        </div>

        {/* Desktop - Exact card-row style from reference photo */}
        <div className="hidden md:block space-y-2.5">
          {paginatedParticipants.map((p: any, index: number) => {
            const absoluteIndex = (currentPage - 1) * itemsPerPage + index;
            const displayIndex = absoluteIndex + 1;
            const formattedIndex = String(displayIndex).padStart(2, '0');

            // Left border accent colors matching the screenshot
            const borderAccents = [
              'border-l-purple-500',
              'border-l-purple-500',
              'border-l-amber-500',
              'border-l-amber-500',
              'border-l-blue-500',
              'border-l-blue-500',
              'border-l-indigo-500',
              'border-l-indigo-500',
            ];
            const leftBorderClass = borderAccents[index % borderAccents.length];

            return (
              <div
                key={p._id}
                className={`card-animate grid grid-cols-12 gap-4 items-center px-6 py-3.5 bg-[#131629] border-t border-r border-b border-white/[0.06] border-l-2 ${leftBorderClass} rounded-xl cursor-pointer hover:border-purple-500/40 hover:bg-[#161830] transition-all duration-200 group shadow-sm`}
                style={{ animationDelay: `${index * 50}ms` }}
                onMouseEnter={() => setHoveredParticipant(p._id)}
                onMouseLeave={() => setHoveredParticipant(null)}
                onClick={() => setViewParticipant(p)}
              >
                {/* # Index */}
                <div className="col-span-1 flex items-center">
                  <span className="text-gray-400 font-mono text-xs font-bold">{formattedIndex}</span>
                </div>

                {/* Participant Code / Chest Number */}
                <div className="col-span-2 flex items-center">
                  <span className="inline-flex items-center px-3 py-1 rounded-lg bg-purple-900/30 border border-purple-500/30 text-purple-300 font-mono text-xs font-bold tracking-wide">
                    {p.chestNumber}
                  </span>
                </div>

                {/* Avatar + Name */}
                <div className="col-span-3 flex items-center gap-3 min-w-0">
                  <div className="relative w-8 h-8 flex-shrink-0">
                    <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-purple-500 to-indigo-500 flex items-center justify-center text-xs font-bold text-white shadow">
                      {p.name.charAt(0)}
                    </div>
                    <img
                      src={`${API_BASE_URL}/participants/${p._id}/photo`}
                      alt={p.name}
                      loading="lazy"
                      className="absolute inset-0 w-full h-full rounded-full object-cover"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="font-semibold text-gray-200 group-hover:text-white transition-colors text-sm truncate uppercase tracking-tight">
                      {p.name}
                    </span>
                    {p.institutionId && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-purple-300 font-mono">
                        <Building2 size={10} className="text-purple-400" />
                        {typeof p.institutionId === 'object'
                          ? p.institutionId.code || p.institutionId.name
                          : 'Institution'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Group Badge */}
                <div className="col-span-2 flex items-center">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold border bg-amber-500/10 text-amber-400 border-amber-500/30 uppercase tracking-wider">
                    <Users size={13} />
                    <span className="truncate">{p.groupId?.name || 'No Group'}</span>
                  </span>
                </div>

                {/* Team Badge */}
                <div className="col-span-2 flex items-center">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold border bg-purple-500/10 text-purple-400 border-purple-500/30 uppercase tracking-wider">
                    <Flag size={13} />
                    <span className="truncate">{p.teamId?.name || 'No Team'}</span>
                  </span>
                </div>

                {/* Assigned Programs / Events */}
                <div className="col-span-1 flex items-center">
                  <div className="flex items-center gap-1.5 text-gray-400 text-xs">
                    <Calendar size={14} className="text-gray-500 shrink-0" />
                    <div className="flex flex-col text-[10px] leading-tight">
                      <span className="text-gray-300 font-medium whitespace-nowrap">
                        {p.programs?.length > 0 ? `${p.programs.length} Events` : 'No events'}
                      </span>
                      <span className="text-gray-500 text-[9px]">{p.programs?.length || 0} assigned</span>
                    </div>
                  </div>
                </div>

                {/* Actions / 3-dot Menu */}
                <div className="col-span-1 flex items-center justify-end">
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDelete(p._id); }}
                    className="p-1.5 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                    title="Actions / Delete"
                  >
                    <MoreVertical size={16} />
                  </button>
                </div>
              </div>
            );
          })}
          {paginatedParticipants.length === 0 && (
            <div className="py-8 text-center text-gray-600">No participants found.</div>
          )}
        </div>

        {/* Mobile Card Grid View */}
        <div className="md:hidden flex flex-col gap-3 p-1 bg-[#0F0D15]">
            {paginatedParticipants.map((p: any) => (
                <div key={p._id} className="bg-[#1E1B2E] rounded-xl p-3 border border-[#2D283E] flex items-center justify-between shadow-lg relative overflow-hidden">
                    {/* Content */}
                    <div className="flex flex-col gap-1 z-10 relative max-w-[60%]">
                        <span className="text-purple-400 text-xs font-bold tracking-wider uppercase mb-1">
                            {p.teamId?.name || 'No Team'}
                        </span>
                        <h3 className="text-white font-bold text-lg leading-tight truncate">{p.name}</h3>
                        <p className="text-gray-400 text-sm">Chest #{p.chestNumber}</p>
                        {p.institutionId && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-purple-300 font-mono">
                            <Building2 size={10} className="text-purple-400" />
                            {typeof p.institutionId === 'object'
                              ? p.institutionId.code || p.institutionId.name
                              : 'Institution'}
                          </span>
                        )}
                        
                        <button 
                            onClick={() => setViewParticipant(p)}
                            className="mt-3 bg-[#2D283E] hover:bg-purple-600 text-white text-xs font-bold py-2 px-4 rounded-lg transition-colors flex items-center gap-2 w-max"
                        >
                            View Profile <Users size={12} />
                        </button>
                    </div>

                    {/* Image */}
                    <div className="w-24 h-24 rounded-xl overflow-hidden border-2 border-[#2D283E] bg-gray-800 shrink-0 z-10">
                         <img 
                            src={`${API_BASE_URL}/participants/${p._id}/photo`} 
                            alt={p.name} 
                            loading="lazy"
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                        />
                    </div>

                    {/* Background Decorative Gradient */}
                    <div className="absolute right-0 top-0 w-32 h-32 bg-purple-500/10 rounded-full blur-3xl -translate-y-1/2 translate-x-1/4 pointer-events-none"></div>
                </div>
            ))}
             {paginatedParticipants.length === 0 && (
                <div className="text-center py-10 text-gray-500">No participants found.</div>
            )}
        </div>
        
        {/* Pagination Controls */}
        {backendTotalPages > 1 && (
            <div className="px-5 py-4 border-t border-white/[0.04] flex flex-col sm:flex-row justify-between items-center gap-4">
                <span className="text-gray-600 text-sm">
                  Showing <span className="text-gray-400">{backendTotal === 0 ? 0 : (currentPage-1)*itemsPerPage+1}</span> to <span className="text-gray-400">{Math.min(currentPage*itemsPerPage, backendTotal)}</span> of {backendTotal} entries
                </span>
                <div className="flex items-center gap-2">
                  <button 
                      onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                      disabled={currentPage === 1}
                      className="px-4 h-9 flex items-center justify-center rounded-lg bg-white/[0.06] text-gray-400 font-medium disabled:opacity-30 disabled:cursor-not-allowed hover:bg-white/[0.1] transition"
                  >
                      Previous
                  </button>
                  <span className="text-sm text-gray-500 font-medium px-2">
                      Page {currentPage} of {backendTotalPages}
                  </span>
                  <button 
                      onClick={() => setCurrentPage(prev => Math.min(prev + 1, backendTotalPages))}
                      disabled={currentPage === backendTotalPages}
                      className="px-4 h-9 flex items-center justify-center rounded-lg bg-white/[0.06] text-gray-400 font-medium disabled:opacity-30 disabled:cursor-not-allowed hover:bg-white/[0.1] transition"
                  >
                      Next
                  </button>
                </div>
            </div>
        )}
      </div>
      )}

     {/* Add Program Modal (kept mostly functional/same but styled) */}
    {showAddProgramModal && selectedParticipantForProgram && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
            <div className="bg-[#1E1B2E] p-8 rounded-3xl border border-[#2D283E] w-full max-w-3xl relative shadow-2xl">
                <button 
                    onClick={() => { setShowAddProgramModal(false); setProgramForm({ language: '', programId: '', topicId: '', selectedPrograms: [], selectedTopics: {} }); }}
                    className="absolute top-6 right-6 text-gray-500 hover:text-white transition-colors"
                >
                    <X size={24} />
                </button>
                <h3 className="text-2xl font-bold mb-2 text-white">Manage Programs</h3>
                <p className="text-gray-400 mb-8 border-b border-gray-800 pb-4">Adding programs for <span className="text-purple-400 font-bold">{selectedParticipantForProgram.name}</span></p>
                
                <div className="space-y-6">
                    {/* Selectors organized horizontally */}
                    <div className="flex flex-col md:flex-row gap-4 items-end">
                        <div className="flex-1 w-full space-y-2">
                            <label className="text-sm font-bold text-gray-500 uppercase tracking-wider">Filter Language</label>
                            <CustomSelect 
                                value={programForm.language}
                                onChange={(val: string) => setProgramForm(prev => ({ ...prev, language: val, programId: '' }))}
                                options={languages.map(l => ({ value: l, label: l }))}
                                placeholder="Select Language"
                                icon={Globe}
                            />
                        </div>
                        
                        <div className="flex-[2] w-full space-y-2">
                            <label className="text-sm font-bold text-gray-500 uppercase tracking-wider">Select Program</label>
                            <CustomSelect 
                                value={programForm.programId}
                                onChange={(val: string) => setProgramForm(prev => ({ ...prev, programId: val }))}
                                options={filteredProgramsModal.map((p: any) => ({ value: p._id, label: p.name }))}
                                placeholder="Select Program"
                                icon={List}
                                disabled={!programForm.language}
                            />
                        </div>

                        <button
                            onClick={(e) => {
                                e.preventDefault();
                                            const selectedProg = programs.find(p => p._id === programForm.programId);
                                            if (selectedProg?.topics?.length > 0 && !programForm.topicId) {
                                                addToast({ title: 'Topic Required', message: 'Please select a topic for this program', type: 'warning' });
                                                return;
                                            }
                                            
                                            if (programForm.programId && (!programForm.selectedPrograms.includes(programForm.programId) || (programForm.selectedPrograms.includes(programForm.programId) && programForm.selectedTopics[programForm.programId] !== programForm.topicId))) {
                                                setProgramForm(prev => {
                                                    const newSelectedTopics = { ...prev.selectedTopics };
                                                    if (prev.topicId) {
                                                        newSelectedTopics[prev.programId] = prev.topicId;
                                                    }
                                                    const newPrograms = prev.selectedPrograms.includes(prev.programId) 
                                                        ? prev.selectedPrograms 
                                                        : [...prev.selectedPrograms, prev.programId];
                                                        
                                                    return {
                                                        ...prev,
                                                        selectedPrograms: newPrograms,
                                                        selectedTopics: newSelectedTopics,
                                                        programId: '',
                                                        topicId: ''
                                                    }
                                                });
                                            }
                            }}
                            disabled={!programForm.programId}
                            className="bg-purple-600 hover:bg-purple-500 disabled:bg-gray-800 disabled:text-gray-500 disabled:cursor-not-allowed text-white rounded-xl font-bold h-[56px] w-[56px] shrink-0 flex items-center justify-center shadow-lg hover:shadow-purple-900/30 transition-all duration-300"
                        >
                            <Plus size={24} />
                        </button>
                    </div>

                    {/* Selected Programs Chips in Modal */}
                    {programForm.selectedPrograms.length > 0 && (
                        <div className="flex flex-wrap gap-2 p-3 bg-[#13111C] rounded-xl border border-dashed border-gray-700/50 max-h-40 overflow-y-auto">
                        {programForm.selectedPrograms.map(progId => {
                            const prog = programs.find(p => p._id === progId);
                            return (
                            <div key={progId} className="flex flex-col gap-1 bg-purple-500/10 text-purple-200 border border-purple-500/20 px-3 py-1.5 rounded-lg text-sm max-w-full">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold truncate">{prog?.name || 'Unknown Program'}</span>
                                    <button 
                                    type="button" 
                                    onClick={() => setProgramForm(prev => {
                                        const newTopics = { ...prev.selectedTopics };
                                        delete newTopics[progId];
                                        return {
                                            ...prev, 
                                            selectedPrograms: prev.selectedPrograms.filter(id => id !== progId),
                                            selectedTopics: newTopics
                                        }
                                    })}
                                    className="hover:text-white shrink-0"
                                    >
                                    <X size={14} />
                                    </button>
                                </div>
                                {prog?.language && (
                                    <span className="text-xs text-purple-300/90 flex items-center gap-1 truncate">
                                        <Globe size={10} className="shrink-0" /> 
                                        {prog.language}
                                    </span>
                                )}
                                {programForm.selectedTopics[progId] && (
                                    <span className="text-xs text-purple-400/80 italic flex items-center gap-1 truncate">
                                        <FileText size={10} className="shrink-0" /> 
                                        {prog?.topics?.find((t: any) => t._id === programForm.selectedTopics[progId])?.title || 'Unknown Topic'}
                                    </span>
                                )}
                            </div>
                            );
                        })}
                        </div>
                    )}

                    <button 
                        onClick={async () => {
                            if(programForm.selectedPrograms.length === 0 && !programForm.programId) return addToast({ title: 'Selection Required', message: "Select at least one program", type: 'warning' });
                            
                            // Add currently selected program if not in list
                            const finalProgramsToAdd = [...programForm.selectedPrograms];
                            if (programForm.programId && !finalProgramsToAdd.includes(programForm.programId)) {
                                finalProgramsToAdd.push(programForm.programId);
                            }

                            const finalSelectedTopicsToAdd = { ...programForm.selectedTopics };
                            if (programForm.programId && programForm.topicId && !finalSelectedTopicsToAdd[programForm.programId]) {
                                finalSelectedTopicsToAdd[programForm.programId] = programForm.topicId;
                            }

                            try {
                                const newPrograms = selectedParticipantForProgram.programs 
                                    ? [...selectedParticipantForProgram.programs.map((p:any) => p._id || p), ...finalProgramsToAdd] 
                                    : [...finalProgramsToAdd];

                                // Removing duplicates just in case
                                const uniquePrograms = Array.from(new Set(newPrograms));

                                const mergedProgramTopics = [...(selectedParticipantForProgram.programTopics || [])];
                                finalProgramsToAdd.forEach(pid => {
                                    if (finalSelectedTopicsToAdd[pid]) {
                                        const idx = mergedProgramTopics.findIndex(pt => pt.programId === pid || pt.programId?._id === pid);
                                        if (idx !== -1) mergedProgramTopics.splice(idx, 1);
                                        mergedProgramTopics.push({ programId: pid, topicId: finalSelectedTopicsToAdd[pid] });
                                    }
                                });

                                await apiRequest(`/participants/${selectedParticipantForProgram._id}`, 'PUT', {
                                    ...selectedParticipantForProgram,
                                    programs: uniquePrograms,
                                    programTopics: mergedProgramTopics,
                                    teamId: selectedParticipantForProgram.teamId?._id, // Ensure we send IDs not objects
                                    groupId: selectedParticipantForProgram.groupId?._id 
                                });
                                
                                addToast({ title: 'Success', message: "Programs added!", type: 'success' });
                                setShowAddProgramModal(false);
                                setProgramForm({ language: '', programId: '', topicId: '', selectedPrograms: [], selectedTopics: {} });
                                invalidateParticipants();
                                const oldPrograms = selectedParticipantForProgram.programs?.map((p: any) => p._id || p) || [];
                                const allAffected = Array.from(new Set([...oldPrograms, ...uniquePrograms]));
                                allAffected.forEach((pid: string) => invalidateProgramParticipants(pid));
                                if (selectedParticipantForProgram.teamId?._id) invalidateTeamParticipants(selectedParticipantForProgram.teamId._id);
                                if (selectedParticipantForProgram.groupId?._id) invalidateGroupParticipants(selectedParticipantForProgram.groupId._id);
                            } catch(e:any) {
                                addToast({ title: 'Error', message: e.message, type: 'error' });
                            }
                        }}
                        className="w-full bg-green-600 hover:bg-green-500 text-white py-4 rounded-xl font-bold shadow-xl shadow-green-900/20 text-lg mt-4"
                    >
                        Save Changes
                    </button>
                </div>
            </div>
        </div>
    )}
      </>
      )}
      {/* View Participant Modal */}
      {viewParticipant && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 backdrop-blur-sm" onClick={() => setViewParticipant(null)}>
            <div 
                className={`bg-[#1E1B2E] p-0 rounded-[40px] border border-[#2D283E] w-full ${isAddingProgramMode ? 'max-w-3xl' : 'max-w-lg'} max-h-[90vh] flex flex-col relative shadow-2xl overflow-hidden transition-all duration-300 ease-in-out`}
                onClick={e => e.stopPropagation()}
            >
                {/* Modal Header with Gradient */}
                <div className={`bg-gradient-to-r from-purple-900/50 to-indigo-900/50 relative transition-all duration-300 ${isAddingProgramMode ? 'p-4' : 'p-8'}`}>
                   <button 
                        onClick={() => setViewParticipant(null)}
                        className="absolute top-6 right-6 text-white/50 hover:text-white transition-colors"
                    >
                        <X size={24} />
                    </button>
                    {!isAddingProgramMode && (
                        <button
                            onClick={() => {
                                setEditForm({
                                    name: viewParticipant.name || '',
                                    chestNumber: viewParticipant.chestNumber || '',
                                    teamId: viewParticipant.teamId?._id || viewParticipant.teamId || '',
                                    groupId: viewParticipant.groupId?._id || viewParticipant.groupId || '',
                                    image: ''
                                });
                                setIsEditModalOpen(true);
                            }}
                            className="absolute top-6 right-16 text-white/50 hover:text-white transition-colors text-sm"
                        >
                            Edit
                        </button>
                    )}
                    
                    <div className={`flex flex-col md:flex-row gap-6 items-center md:items-start text-center md:text-left transition-all duration-300 ${isAddingProgramMode ? 'gap-4' : 'gap-6'}`}>
                        {/* Avatar */}
                        <div className={`rounded-full border-4 border-[#1E1B2E] shadow-xl overflow-hidden bg-gray-800 flex-shrink-0 relative transition-all duration-300 ${isAddingProgramMode ? 'w-16 h-16 border-2' : 'w-32 h-32 border-4'}`}>
                             {/* We use specific timestamp to bust cache if needed, or just ID */}
                             <img 
                                key={viewParticipant._id}
                                src={`${API_BASE_URL}/participants/${viewParticipant._id}/photo`} 
                                alt={viewParticipant.name} 
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                    e.currentTarget.parentElement?.classList.add('fallback-visible');
                                }}
                                onLoad={(e) => {
                                    e.currentTarget.style.display = 'block';
                                }}
                             />
                             {/* Fallback Initial - hidden by default unless image fails or is hidden */}
                             <div className={`absolute inset-0 bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center font-bold text-white -z-10 ${isAddingProgramMode ? 'text-xl' : 'text-4xl'}`}>
                                {viewParticipant.name.charAt(0)}
                             </div>
                        </div>
                        
                        <div className={`space-y-2 mt-2 transition-all duration-300 ${isAddingProgramMode ? 'mt-0 space-y-1' : 'mt-2 space-y-2'}`}>
                             {!isAddingProgramMode && (
                                <div className="inline-block px-3 py-1 rounded-full bg-black/30 border border-white/10 text-xs font-mono text-purple-300 mb-1">
                                    {viewParticipant.chestNumber}
                                </div>
                             )}
                             <h3 className={`font-extrabold text-white transition-all duration-300 ${isAddingProgramMode ? 'text-xl' : 'text-3xl'}`}>
                                {viewParticipant.name}
                                {isAddingProgramMode && <span className="ml-2 text-sm font-normal text-purple-300 font-mono">({viewParticipant.chestNumber})</span>}
                             </h3>
                             <div className="flex flex-wrap gap-4 justify-center md:justify-start text-sm text-gray-300">
                                <span className="flex items-center gap-1.5"><Flag size={14} className="text-purple-400" /> {viewParticipant.teamId?.name || 'No Team'}</span>
                                <span className="flex items-center gap-1.5"><Layers size={14} className="text-indigo-400" /> {viewParticipant.groupId?.name || 'No Group'}</span>
                                {viewParticipant.institutionId && (
                                  <span className="flex items-center gap-1.5 text-purple-300">
                                    <Building2 size={14} className="text-purple-400" />
                                    {typeof viewParticipant.institutionId === 'object'
                                      ? `${viewParticipant.institutionId.name} (${viewParticipant.institutionId.code})`
                                      : 'Institution Enrolled'}
                                  </span>
                                )}
                             </div>
                        </div>
                    </div>
                </div>

                {/* Modal Body */}
                <div className={`${isAddingProgramMode ? 'p-4' : 'p-8'} space-y-6 overflow-y-auto custom-scrollbar`}>
                    {isAddingProgramMode ? (
                        <div className="animate-in fade-in slide-in-from-bottom-4 duration-300">
                             <h4 className="text-sm font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                                <Plus size={16} className="text-purple-400" /> Add New Programs
                            </h4>
                            
                            <div className="space-y-4 bg-[#13111C] p-4 rounded-2xl border border-[#2D283E]">
                                {/* Selectors organized horizontally */}
                                <div className="flex flex-col md:flex-row gap-4 items-end">
                                    <div className="flex-1 w-full space-y-2">
                                        <label className="text-sm font-bold text-gray-500 uppercase tracking-wider">Filter Language</label>
                                        <CustomSelect 
                                            value={programForm.language}
                                            onChange={(val: string) => setProgramForm(prev => ({ ...prev, language: val, programId: '' }))}
                                            options={languages.map(l => ({ value: l, label: l }))}
                                            placeholder="Select Language"
                                            icon={Globe}
                                        />
                                    </div>
                                    
                                    <div className="flex-[2] w-full space-y-2">
                                        <label className="text-sm font-bold text-gray-500 uppercase tracking-wider">Select Program</label>
                                        <CustomSelect 
                                            value={programForm.programId}
                                            onChange={(val: string) => {
                                                setProgramForm(prev => ({ ...prev, programId: val, topicId: '' }));
                                                setPartnerSearchQ('');
                                                setSelectedPartners([]);
                                                setPartnerResults([]);
                                                setOfficialChestId('');
                                            }}
                                            options={filteredProgramsModal.map((p: any) => ({ value: p._id, label: p.name }))}
                                            placeholder="Select Program"
                                            icon={List}
                                            disabled={!programForm.language}
                                        />
                                    </div>
                                    
                                    {programForm.programId && programs.find(p => p._id === programForm.programId)?.topics?.length > 0 && (
                                      <div className="flex-[2] w-full space-y-2">
                                          <label className="text-sm font-bold text-gray-500 uppercase tracking-wider flex items-center gap-2">
                                              Select Topic
                                              {programs.find(p => p._id === programForm.programId)?.isConversation && (
                                                  <span className="bg-purple-900/50 border border-purple-500/30 text-purple-300 px-2 py-0.5 rounded text-[10px] normal-case tracking-normal shadow-sm" title="Updates will automatically sync to all members in the group">
                                                      Group Sync
                                                  </span>
                                              )}
                                          </label>
                                          <CustomSelect 
                                              value={programForm.topicId}
                                              onChange={(val: string) => setProgramForm(prev => ({ ...prev, topicId: val }))}
                                              options={programs.find(p => p._id === programForm.programId)?.topics.map((t: any) => ({ value: t._id, label: t.title })) || []}
                                              placeholder="Choose a topic..."
                                              icon={FileText}
                                          />
                                      </div>
                                    )}
                                    
                                    <button
                                        onClick={(e) => {
                                            e.preventDefault();
                                            const selectedProg = programs.find(p => p._id === programForm.programId);
                                            if (selectedProg?.topics?.length > 0 && !programForm.topicId) {
                                                addToast({ title: 'Topic Required', message: 'Please select a topic for this program', type: 'warning' });
                                                return;
                                            }
                                            
                                            if (programForm.programId && (!programForm.selectedPrograms.includes(programForm.programId) || (programForm.selectedPrograms.includes(programForm.programId) && programForm.selectedTopics[programForm.programId] !== programForm.topicId))) {
                                                setProgramForm(prev => {
                                                    const newSelectedTopics = { ...prev.selectedTopics };
                                                    if (prev.topicId) {
                                                        newSelectedTopics[prev.programId] = prev.topicId;
                                                    }
                                                    const newPrograms = prev.selectedPrograms.includes(prev.programId) 
                                                        ? prev.selectedPrograms 
                                                        : [...prev.selectedPrograms, prev.programId];
                                                        
                                                    return {
                                                        ...prev,
                                                        selectedPrograms: newPrograms,
                                                        selectedTopics: newSelectedTopics,
                                                        programId: '',
                                                        topicId: ''
                                                    }
                                                });
                                            }
                                        }}
                                        disabled={!programForm.programId}
                                        className="bg-purple-600 hover:bg-purple-500 disabled:bg-gray-800 disabled:text-gray-500 disabled:cursor-not-allowed text-white rounded-xl font-bold h-[56px] w-[56px] flex items-center justify-center shrink-0 shadow-lg hover:shadow-purple-900/30 transition-all duration-300"
                                    >
                                        <Plus size={24} />
                                    </button>
                                </div>

                                {/* Selected Programs Chips */}
                                {programForm.selectedPrograms.length > 0 && (
                                    <div className="flex flex-wrap gap-2 p-3 bg-[#1E1B2E] rounded-xl border border-dashed border-gray-700/50 max-h-40 overflow-y-auto">
                                    {programForm.selectedPrograms.map(progId => {
                                        const prog = programs.find(p => p._id === progId);
                                        return (
                                        <div key={progId} className="flex flex-col gap-1 bg-purple-500/10 text-purple-200 border border-purple-500/20 px-3 py-1.5 rounded-lg text-sm max-w-full">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-semibold truncate">{prog?.name || 'Unknown Program'}</span>
                                                <button 
                                                type="button" 
                                                onClick={() => setProgramForm(prev => {
                                                    const newTopics = { ...prev.selectedTopics };
                                                    delete newTopics[progId];
                                                    return {
                                                        ...prev, 
                                                        selectedPrograms: prev.selectedPrograms.filter(id => id !== progId),
                                                        selectedTopics: newTopics
                                                    }
                                                })}
                                                className="hover:text-white shrink-0"
                                                >
                                                <X size={14} />
                                                </button>
                                            </div>
                                            {prog?.language && (
                                                <span className="text-xs text-purple-300/90 flex items-center gap-1 truncate">
                                                    <Globe size={10} className="shrink-0" /> 
                                                    {prog.language}
                                                </span>
                                            )}
                                            {programForm.selectedTopics[progId] && (
                                                <span className="text-xs text-purple-400/80 italic flex items-center gap-1 truncate">
                                                    <FileText size={10} className="shrink-0" /> 
                                                    {prog?.topics?.find((t: any) => t._id === programForm.selectedTopics[progId])?.title || 'Unknown Topic'}
                                                </span>
                                            )}
                                        </div>
                                        );
                                    })}
                                    </div>
                                )}
                                
                                {selectedModalProgramOb?.isConversation && (
                                    <div className="bg-indigo-900/10 border border-indigo-500/30 p-4 rounded-xl mt-4 animate-in fade-in zoom-in-95 duration-300">
                                        <h5 className="text-sm font-bold text-indigo-400 uppercase tracking-widest flex items-center gap-2 mb-3">
                                            <Users size={16} /> Partner Required
                                        </h5>
                                        <div className="relative mb-4">
                                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" size={16} />
                                            <input 
                                                type="text"
                                                placeholder="Search same-team partner by name or chest no..."
                                                value={partnerSearchQ}
                                                onChange={e => {
                                                    setPartnerSearchQ(e.target.value);
                                                }}
                                                className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#13111C] border border-[#2D283E] text-white focus:border-indigo-500 focus:outline-none placeholder-gray-600"
                                            />
                                            {isSearchingPartner && <div className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />}
                                        </div>

                                        {partnerSearchError && (
                                            <div className="mb-4 p-3 rounded-lg bg-red-900/20 border border-red-500/30 text-red-400 text-sm flex items-start gap-2">
                                                <X size={16} className="mt-0.5 shrink-0" />
                                                <span>{partnerSearchError}</span>
                                            </div>
                                        )}
                                        
                                        {partnerResults.length > 0 && (
                                            <div className="flex flex-col gap-2 max-h-40 overflow-y-auto mb-4 custom-scrollbar">
                                                {partnerResults.map(p => (
                                                    <div 
                                                        key={p._id} 
                                                        onClick={() => { 
                                                            setSelectedPartners(prev => [...prev, p]); 
                                                            setPartnerSearchQ(''); 
                                                            setPartnerResults([]);
                                                            if (!officialChestId) setOfficialChestId(viewParticipant._id); 
                                                        }}
                                                        className="p-3 bg-[#13111C] border border-[#2D283E] hover:border-indigo-500/50 rounded-lg cursor-pointer flex justify-between items-center transition-all group"
                                                    >
                                                        <div className="flex flex-col">
                                                            <span className="text-white font-medium">{p.name}</span>
                                                            <span className="text-gray-500 text-xs">{p.teamId?.name || 'No Team'} · {p.groupId?.name || 'No Group'}</span>
                                                        </div>
                                                        <span className="text-indigo-400 font-mono text-xs font-bold bg-indigo-500/10 px-2 py-1 rounded">#{p.chestNumber}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {selectedPartners.length > 0 && (
                                            <div className="space-y-4">
                                                <div className="flex flex-wrap gap-2">
                                                    {selectedPartners.map(p => (
                                                        <div key={p._id} className="group relative">
                                                            <div className="flex items-center gap-2 bg-indigo-500/20 text-indigo-200 border border-indigo-500/30 px-3 py-1.5 rounded-lg text-xs">
                                                                <span className="font-bold">#{p.chestNumber}</span>
                                                                <span>{p.name}</span>
                                                                <button 
                                                                    onClick={() => {
                                                                        setSelectedPartners(prev => prev.filter(sp => sp._id !== p._id));
                                                                    }}
                                                                    className="text-indigo-400 hover:text-white"
                                                                >
                                                                    <X size={14} />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                                
                                <button 
                                    onClick={async () => {
                                        if(programForm.selectedPrograms.length === 0 && !programForm.programId) return addToast({ title: 'Selection Required', message: "Select at least one program", type: 'warning' });
                                        
                                        if (selectedModalProgramOb?.isConversation) {
                                            if (selectedPartners.length === 0) return addToast({ title: 'Partner Required', message: "Please select at least one partner for this Conversation program.", type: 'warning' });
                                        }

                                        try {
                                            if (selectedModalProgramOb?.isConversation) {
                                                await apiRequest('/conversation-pairs', 'POST', {
                                                    programId: selectedModalProgramOb._id,
                                                    participantIds: [viewParticipant._id, ...selectedPartners.map(p => p._id)],
                                                    primaryParticipantId: viewParticipant._id,
                                                    topicId: programForm.topicId || undefined
                                                });
                                            } else {
                                                const finalProgramsToAdd = [...programForm.selectedPrograms];
                                                if (programForm.programId && !finalProgramsToAdd.includes(programForm.programId)) {
                                                    finalProgramsToAdd.push(programForm.programId);
                                                }
                                                
                                                const finalSelectedTopicsToAdd = { ...programForm.selectedTopics };
                                                if (programForm.programId && programForm.topicId && !finalSelectedTopicsToAdd[programForm.programId]) {
                                                    finalSelectedTopicsToAdd[programForm.programId] = programForm.topicId;
                                                }

                                                const newPrograms = viewParticipant.programs 
                                                    ? [...viewParticipant.programs.map((p:any) => p._id || p), ...finalProgramsToAdd] 
                                                    : [...finalProgramsToAdd];

                                                const uniquePrograms = Array.from(new Set(newPrograms));
                                                
                                                const mergedProgramTopics = [...(viewParticipant.programTopics || [])];
                                                finalProgramsToAdd.forEach(pid => {
                                                    if (finalSelectedTopicsToAdd[pid]) {
                                                        const idx = mergedProgramTopics.findIndex(pt => pt.programId === pid || pt.programId?._id === pid);
                                                        if (idx !== -1) mergedProgramTopics.splice(idx, 1);
                                                        mergedProgramTopics.push({ programId: pid, topicId: finalSelectedTopicsToAdd[pid] });
                                                    }
                                                });

                                                await apiRequest(`/participants/${viewParticipant._id}`, 'PUT', {
                                                    ...viewParticipant,
                                                    programs: uniquePrograms,
                                                    programTopics: mergedProgramTopics,
                                                    teamId: viewParticipant.teamId?._id || viewParticipant.teamId,
                                                    groupId: viewParticipant.groupId?._id || viewParticipant.groupId
                                                });
                                            }
                                            
                                            // Refresh view
                                            const updated = await apiRequest(`/participants/${viewParticipant._id}`);
                                            setViewParticipant((curr: any) => ({ ...updated, image: curr.image })); // Keep image URL
                                            
                                            addToast({ title: 'Success', message: selectedModalProgramOb?.isConversation ? "Group registered and program added!" : "Programs added!", type: 'success' });
                                            setIsAddingProgramMode(false);
                                            setProgramForm({ language: '', programId: '', topicId: '', selectedPrograms: [], selectedTopics: {} });
                                            setSelectedPartners([]);
                                            setPartnerSearchQ('');
                                            setOfficialChestId('');
                                            invalidateParticipants();
                                            const oldPrograms = viewParticipant.programs?.map((p: any) => p._id || p) || [];
                                            const newPrograms = updated.programs?.map((p: any) => p._id || p) || [];
                                            const allAffected = Array.from(new Set([...oldPrograms, ...newPrograms]));
                                            allAffected.forEach((pid: string) => invalidateProgramParticipants(pid));
                                            if (viewParticipant.teamId?._id || viewParticipant.teamId) invalidateTeamParticipants(viewParticipant.teamId?._id || viewParticipant.teamId);
                                            if (viewParticipant.groupId?._id || viewParticipant.groupId) invalidateGroupParticipants(viewParticipant.groupId?._id || viewParticipant.groupId);
                                        } catch(e:any) {
                                            addToast({ title: 'Error', message: e.message, type: 'error' });
                                        }
                                    }}
                                    disabled={selectedModalProgramOb?.isConversation && selectedPartners.length === 0}
                                    className="w-full bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white py-3 rounded-xl font-bold shadow-xl shadow-green-900/20 text-lg flex items-center justify-center gap-2 mt-4"
                                >
                                    <Save size={18} /> {selectedModalProgramOb?.isConversation ? 'Save Conversation Pair' : 'Save & Add Programs'}
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="animate-in fade-in slide-in-from-left-4 duration-300">
                            <h4 className="text-sm font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                                <Grid size={16} /> Registered Programs
                            </h4>
                            
                            {viewParticipant.programs?.length > 0 ? (
                                <div className="grid grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-2 custom-scrollbar items-start">
                                    {viewParticipant.programs.map((prog: any) => {
                                        const fullProgram = programs.find(p => p._id === (prog._id || prog));
                                        const pt = viewParticipant.programTopics?.find((t: any) => t.programId === (prog._id || prog));
                                        const topic = fullProgram?.topics?.find((t: any) => t._id === pt?.topicId);
                                        const isExpanded = expandedProgramId === (prog._id || prog);

                                        return (
                                            <div 
                                                key={prog._id || prog} 
                                                onClick={() => setExpandedProgramId(isExpanded ? null : (prog._id || prog))}
                                                className="bg-[#13111C] p-3 rounded-xl border border-[#2D283E] flex flex-col group hover:border-purple-500/50 transition-colors cursor-pointer"
                                            >
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-8 h-8 rounded-lg bg-gray-800 flex items-center justify-center text-gray-400 text-xs font-bold">
                                                            {prog.language ? prog.language.substring(0,2).toUpperCase() : 'ALL'}
                                                        </div>
                                                        <span className="text-gray-200 text-sm font-medium">{prog.name}</span>
                                                    </div>
                                                    {!isExpanded && <span className="text-[10px] text-gray-500 opacity-0 group-hover:opacity-100 transition-opacity">Tap to view details</span>}
                                                    {isExpanded && (
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setProgramToRemove(prog._id || prog);
                                                            }}
                                                            disabled={isRemovingProgram}
                                                            className="text-xs text-red-500 hover:text-red-400 transition-colors disabled:opacity-50"
                                                        >
                                                            {isRemovingProgram && programToRemove === (prog._id || prog) ? 'Removing...' : 'Remove'}
                                                        </button>
                                                    )}
                                                </div>
                                                
                                                {isExpanded && (
                                                    <div className="mt-3 pt-3 border-t border-[#2D283E] animate-in fade-in slide-in-from-top-1 duration-200 flex flex-col gap-2">
                                                        <div className="flex justify-between items-center">
                                                            <span className="text-xs text-gray-500">Selected Topic</span>
                                                            <span className="text-xs text-gray-300 font-medium text-right max-w-[200px] truncate" title={topic?.title || 'Not available'}>
                                                                {topic?.title || 'Not available'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="text-center py-8 bg-[#13111C] rounded-2xl border border-dashed border-[#2D283E] text-gray-500">
                                    <p>No programs assigned yet.</p>
                                </div>
                            )}
                        </div>
                    )}
                </div>
                
                {/* Footer */}
                <div className="p-6 border-t border-[#2D283E] bg-[#13111C] flex justify-between">
                    {isAddingProgramMode ? (
                        <button 
                            onClick={() => setIsAddingProgramMode(false)}
                            className="px-6 py-2 border border-gray-600 text-gray-300 hover:bg-gray-800 rounded-lg font-bold transition-colors"
                        >
                            Cancel
                        </button>
                    ) : (
                         <button 
                            onClick={() => {
                                setIsAddingProgramMode(true);
                                setProgramForm({ language: '', programId: '', topicId: '', selectedPrograms: [], selectedTopics: {} });
                                setSelectedPartners([]);
                            }}
                            className="px-6 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white rounded-lg font-bold shadow-lg shadow-purple-900/20 flex items-center gap-2 transition-all"
                        >
                            <Plus size={18} /> Add Programs
                        </button>
                    )}
                   
                    <button 
                        onClick={() => {
                            setViewParticipant(null);
                            setExpandedProgramId(null);
                        }}
                        className="px-6 py-2 bg-gray-800 hover:bg-gray-700 text-white rounded-lg font-bold transition-colors"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
      )}
      {isEditModalOpen && viewParticipant && (
        <div className="fixed inset-0 bg-black/90 flex items-center justify-center z-[60] p-4 backdrop-blur-md" onClick={() => !isSavingEdit && setIsEditModalOpen(false)}>
            <div
                className="bg-[#1E1B2E] p-8 rounded-[40px] border border-[#2D283E] w-full max-w-lg shadow-2xl overflow-visible relative"
                onClick={e => e.stopPropagation()}
            >
                <button
                    onClick={() => !isSavingEdit && setIsEditModalOpen(false)}
                    className="absolute top-6 right-6 text-white/50 hover:text-white transition-colors disabled:opacity-50"
                    disabled={isSavingEdit}
                >
                    <X size={24} />
                </button>
                <h3 className="text-2xl font-bold text-white mb-6 flex items-center gap-2">
                    Edit Participant
                </h3>

                <div className="space-y-6">
                    <div className="flex flex-col items-center gap-4">
                        <div className="w-24 h-24 rounded-full border-2 border-dashed border-gray-600 flex items-center justify-center overflow-hidden bg-[#0F0D15] relative group">
                            {editForm.image || viewParticipant.image ? (
                                <img src={editForm.image || `${API_BASE_URL}/participants/${viewParticipant._id}/photo`} alt="Profile" className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                            ) : (
                                <User className="text-gray-600" size={32} />
                            )}
                            <label className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer">
                                <Upload className="text-white" size={20} />
                                <input
                                    type="file"
                                    accept="image/*"
                                    disabled={isSavingEdit}
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        if (file) {
                                            if (file.size > 500 * 1024) {
                                                addToast({ title: 'File too large', message: 'Image must be less than 500KB', type: 'error' });
                                                return;
                                            }
                                            const reader = new FileReader();
                                            reader.onloadend = () => setEditForm(prev => ({ ...prev, image: reader.result as string }));
                                            reader.readAsDataURL(file);
                                        }
                                    }}
                                    className="hidden"
                                />
                            </label>
                        </div>
                    </div>

                    <div className="space-y-4">
                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-300 ml-1">Name</label>
                            <input
                                value={editForm.name}
                                onChange={e => setEditForm({...editForm, name: e.target.value})}
                                disabled={isSavingEdit}
                                className="w-full p-4 rounded-xl bg-[#13111C] border border-gray-700/50 text-white focus:outline-none focus:border-purple-500 transition-all"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium text-gray-300 ml-1">Chest Number</label>
                            <input
                                value={editForm.chestNumber}
                                onChange={e => setEditForm({...editForm, chestNumber: e.target.value})}
                                disabled={isSavingEdit}
                                className="w-full p-4 rounded-xl bg-[#13111C] border border-gray-700/50 text-white focus:outline-none focus:border-purple-500 transition-all"
                            />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-300 ml-1">Team</label>
                                <CustomSelect
                                    value={editForm.teamId}
                                    onChange={(val: string) => setEditForm({...editForm, teamId: val})}
                                    options={teams.map((t: any) => ({ value: t._id, label: t.name }))}
                                    placeholder="Select Team"
                                    icon={Flag}
                                />
                            </div>
                            <div className="space-y-2">
                                <label className="text-sm font-medium text-gray-300 ml-1">Group</label>
                                <CustomSelect
                                    value={editForm.groupId}
                                    onChange={(val: string) => setEditForm({...editForm, groupId: val})}
                                    options={groups.map((g: any) => ({ value: g._id, label: g.name }))}
                                    placeholder="Select Group"
                                    icon={Layers}
                                />
                            </div>
                        </div>
                    </div>
                </div>

                <div className="mt-8 flex gap-4">
                    <button
                        onClick={() => setIsEditModalOpen(false)}
                        disabled={isSavingEdit}
                        className="flex-1 py-4 rounded-xl font-bold text-white bg-[#2D283E] hover:bg-[#3D385E] transition-colors disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={async () => {
                            if (!editForm.name || !editForm.chestNumber) {
                                addToast({ title: 'Validation Error', message: 'Name and Chest Number are required.', type: 'error' });
                                return;
                            }
                            setIsSavingEdit(true);
                            try {
                                const payload: any = {
                                    name: editForm.name,
                                    chestNumber: editForm.chestNumber,
                                    teamId: editForm.teamId || undefined,
                                    groupId: editForm.groupId || undefined,
                                };
                                if (editForm.image) {
                                    payload.image = editForm.image;
                                }
                                await apiRequest(`/participants/${viewParticipant._id}`, 'PUT', payload);

                                const updated = await apiRequest(`/participants/${viewParticipant._id}`);
                                setViewParticipant((curr: any) => ({ ...updated, image: curr.image }));

                                invalidateParticipants();
                                if (updated.teamId?._id || updated.teamId) invalidateTeamParticipants(updated.teamId?._id || updated.teamId);
                                if (updated.groupId?._id || updated.groupId) invalidateGroupParticipants(updated.groupId?._id || updated.groupId);

                                addToast({ title: 'Success', message: 'Participant updated successfully', type: 'success' });
                                setIsEditModalOpen(false);
                            } catch (e: any) {
                                addToast({ title: 'Error', message: e.message || 'Failed to update participant', type: 'error' });
                            } finally {
                                setIsSavingEdit(false);
                            }
                        }}
                        disabled={isSavingEdit}
                        className="flex-1 py-4 rounded-xl font-bold text-white bg-purple-600 hover:bg-purple-500 transition-colors shadow-lg shadow-purple-900/20 disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                        {isSavingEdit ? (
                            <>
                                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Saving...
                            </>
                        ) : (
                            'Save Changes'
                        )}
                    </button>
                </div>
            </div>
        </div>
      )}
      <ConfirmModal
        isOpen={!!programToRemove}
        title="Remove Program"
        message="Remove this participant from this program?"
        confirmText={isRemovingProgram ? "Removing..." : "Remove"}
        onConfirm={async () => {
            if (!programToRemove || !viewParticipant) return;
            setIsRemovingProgram(true);
            try {
                const progId = programToRemove;
                const updatedPrograms = viewParticipant.programs
                    .map((p: any) => p._id || p)
                    .filter((id: string) => id !== progId);
                const updatedTopics = (viewParticipant.programTopics || [])
                    .filter((pt: any) => pt.programId !== progId);

                await apiRequest(`/participants/${viewParticipant._id}`, 'PUT', {
                    programs: updatedPrograms,
                    programTopics: updatedTopics
                });

                const updated = await apiRequest(`/participants/${viewParticipant._id}`);
                setViewParticipant((curr: any) => ({ ...updated, image: curr.image }));

                invalidateParticipants();
                invalidateProgramParticipants(progId);

                addToast({ title: 'Success', message: 'Program removed successfully', type: 'success' });
            } catch (e: any) {
                addToast({ title: 'Error', message: e.message || 'Failed to remove program', type: 'error' });
            } finally {
                setIsRemovingProgram(false);
                setProgramToRemove(null);
            }
        }}
        onCancel={() => !isRemovingProgram && setProgramToRemove(null)}
      />
      <ConfirmModal
        isOpen={!!deleteConfirmId}
        title="Delete Participant"
        message="Are you sure you want to delete this participant? This action cannot be undone."
        confirmText="Delete"
        onConfirm={confirmDeleteParticipant}
        onCancel={() => setDeleteConfirmId(null)}
      />

      {/* Reject Pending Participant Modal */}
      {rejectModalParticipant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <form
            onSubmit={handleRejectPending}
            className="bg-[#131629] border border-white/10 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-bold text-white">Reject Submission</h3>
              <button
                type="button"
                onClick={() => setRejectModalParticipant(null)}
                className="text-gray-400 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-gray-300">
              Rejecting <strong className="text-white">{rejectModalParticipant.name}</strong> from{' '}
              <span className="text-purple-300">{rejectModalParticipant.institutionId?.name || 'Institution'}</span>.
              No chest number will be allocated.
            </p>
            <div>
              <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                Rejection Reason *
              </label>
              <textarea
                rows={3}
                required
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Enter reason visible to the institution..."
                className="w-full p-3 rounded-xl bg-black/40 border border-white/10 text-white text-xs focus:outline-none focus:border-rose-500"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectModalParticipant(null)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-gray-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={rejectingId === rejectModalParticipant._id}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-bold text-white"
              >
                {rejectingId === rejectModalParticipant._id ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );

  
}