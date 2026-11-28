'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  UserPlus,
  Users,
  Shield,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Search,
  X,
} from 'lucide-react';
import axiosInstance from '@/lib/axiosInstance';
import { useInstitutionSession } from '@/lib/institutionContext';
import { useGroups, usePrograms } from '@/lib/queries';
import { useToast } from '@/lib/useToast';

interface PortalParticipantsResponse {
  data: any[];
  total: number;
  page: number;
  pages: number;
}

export default function NewParticipantPage() {
  const { institution } = useInstitutionSession();
  const { data: allGroups = [] } = useGroups();
  const { data: allPrograms = [] } = usePrograms();
  const { addToast } = useToast();
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState('');
  const [selectedPrograms, setSelectedPrograms] = useState<string[]>([]);
  const [programTopics, setProgramTopics] = useState<Record<string, string>>({});
  const [partnerName, setPartnerName] = useState('');

  // Left-panel search state
  const [searchQuery, setSearchQuery] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<any | null>(null);

  const defaultTeamName =
    typeof institution?.defaultTeamId === 'object'
      ? institution.defaultTeamId?.name
      : 'Assigned Team';

  // Fetch authenticated institution's participants (already sorted createdAt: -1 by backend)
  const {
    data: portalParticipantsData,
    isLoading: isLoadingParticipants,
  } = useQuery<PortalParticipantsResponse>({
    queryKey: ['institutionPortalParticipants', institution?._id],
    queryFn: async () => {
      const res = await axiosInstance.get('/institutions/portal/participants?limit=200');
      return {
        data: res.data?.data || [],
        total: res.data?.total ?? (res.data?.data?.length || 0),
        page: res.data?.page || 1,
        pages: res.data?.pages || 1,
      };
    },
    enabled: Boolean(institution?._id),
  });

  // Sort strictly by createdAt descending so newest registered student always appears at the top
  const registeredParticipants = useMemo(() => {
    const list = portalParticipantsData?.data || [];
    return [...list].sort((a, b) => {
      const timeA = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    });
  }, [portalParticipantsData]);

  const totalRegistered = portalParticipantsData?.total ?? registeredParticipants.length;

  // Client-side search by student full name or allocated chest number
  const filteredParticipants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return registeredParticipants;
    return registeredParticipants.filter((p) => {
      const studentName = String(p?.name || '').toLowerCase();
      const chest = String(p?.chestNumber || '').toLowerCase();
      return studentName.includes(q) || chest.includes(q);
    });
  }, [registeredParticipants, searchQuery]);

  // Filter programs by selected group
  const availablePrograms = useMemo(() => {
    if (!groupId) return [];
    return allPrograms.filter((p: any) => {
      const pGroupId = typeof p.groupId === 'object' ? p.groupId?._id : p.groupId;
      return String(pGroupId) === String(groupId);
    });
  }, [allPrograms, groupId]);

  // Check if any selected program is a conversation/group program
  const hasConversationProgram = useMemo(() => {
    return selectedPrograms.some((pId) => {
      const prog = allPrograms.find((p: any) => String(p._id) === String(pId));
      return prog?.isConversation === true;
    });
  }, [selectedPrograms, allPrograms]);

  const handleProgramToggle = (pId: string) => {
    if (selectedPrograms.includes(pId)) {
      setSelectedPrograms(selectedPrograms.filter((id) => id !== pId));
      const newTopics = { ...programTopics };
      delete newTopics[pId];
      setProgramTopics(newTopics);
    } else {
      setSelectedPrograms([...selectedPrograms, pId]);
    }
  };

  const handleTopicChange = (programId: string, topicId: string) => {
    setProgramTopics((prev) => ({
      ...prev,
      [programId]: topicId,
    }));
  };

  const resolveGroupName = (participant: any) => {
    if (typeof participant?.groupId === 'object' && participant.groupId?.name) {
      return participant.groupId.name;
    }
    const matched = allGroups.find((g: any) => String(g._id) === String(participant?.groupId));
    return matched?.name || 'General';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!name.trim()) {
      setErrorMessage('Student name is required.');
      return;
    }
    if (!groupId) {
      setErrorMessage('Please select a category group.');
      return;
    }
    if (hasConversationProgram && !partnerName.trim()) {
      setErrorMessage(
        'A conversation/group program requires a conversation partner name or chest number.'
      );
      return;
    }

    const formattedTopics = Object.entries(programTopics)
      .filter(([, tId]) => Boolean(tId))
      .map(([pId, tId]) => ({
        programId: pId,
        topicId: tId,
      }));

    try {
      setIsSubmitting(true);
      setErrorMessage(null);

      const payload: any = {
        name: name.trim(),
        groupId,
        programs: selectedPrograms,
        programTopics: formattedTopics,
      };

      if (hasConversationProgram && partnerName.trim()) {
        payload.partnerName = partnerName.trim();
      }

      const res = await axiosInstance.post('/institutions/portal/participants', payload);
      const createdParticipant = res.data?.participant || res.data;

      if (createdParticipant && (createdParticipant._id || createdParticipant.chestNumber)) {
        // Enrich groupId object for immediate display if backend returned raw ID
        const enrichedParticipant = {
          ...createdParticipant,
          createdAt: createdParticipant.createdAt || new Date().toISOString(),
          groupId:
            typeof createdParticipant.groupId === 'object' && createdParticipant.groupId?.name
              ? createdParticipant.groupId
              : { _id: groupId, name: resolveGroupName({ groupId }) },
        };

        // 1. Immediately prepend newly registered student into React Query cache
        queryClient.setQueryData<PortalParticipantsResponse>(
          ['institutionPortalParticipants', institution?._id],
          (old) => {
            const existing = old?.data || [];
            const deduped = existing.filter(
              (item) => String(item._id) !== String(enrichedParticipant._id)
            );
            return {
              data: [enrichedParticipant, ...deduped],
              total: (old?.total ?? existing.length) + 1,
              page: old?.page ?? 1,
              pages: old?.pages ?? 1,
            };
          }
        );

        // 2. Background invalidate to stay synchronized with server
        queryClient.invalidateQueries({
          queryKey: ['institutionPortalParticipants', institution?._id],
        });

        // 3. Display pending approval confirmation banner + toast
        setCreatedResult(enrichedParticipant);
        const isPending = enrichedParticipant.registrationStatus === 'pending' || !enrichedParticipant.chestNumber;
        addToast({
          title: isPending ? 'Submitted for Approval' : 'Student Registered',
          message: isPending
            ? `${enrichedParticipant.name} submitted — awaiting Admin approval`
            : `${enrichedParticipant.name} allocated Chest #${enrichedParticipant.chestNumber}`,
          type: 'success',
        });

        // 4. Reset form fields immediately for next entry
        setName('');
        setSelectedPrograms([]);
        setProgramTopics({});
        setPartnerName('');
      } else {
        setErrorMessage('Unexpected response from server while registering participant.');
      }
    } catch (err: any) {
      // Preserve form data and do NOT insert into list on failure
      setErrorMessage(
        err.response?.data?.message || 'Failed to register participant. Please verify input.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/institution/participants"
          className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to Participants</span>
        </Link>
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-purple-300 bg-purple-500/10 border border-purple-400/20 px-2.5 py-1 rounded-full">
            {institution?.code || 'INST'}
          </span>
          <span className="text-xs font-medium text-indigo-300 bg-indigo-500/10 border border-indigo-400/20 px-2.5 py-1 rounded-full flex items-center gap-1.5">
            <Shield size={12} />
            <span>{defaultTeamName}</span>
          </span>
        </div>
      </div>

      {/* Responsive Two-Column Layout (35% Left Registered Students, 65% Right Registration Form) */}
      <div className="grid grid-cols-1 lg:grid-cols-[35fr_65fr] gap-6 items-start">
        {/* LEFT PANEL (35%): Registered Students */}
        <section className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] flex flex-col lg:max-h-[calc(100vh-175px)] shadow-2xl overflow-hidden">
          <div className="p-5 border-b border-white/[0.07] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users size={17} className="text-purple-400" />
                <h2 className="text-sm font-bold text-white tracking-tight">
                  Registered Students
                </h2>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-purple-500/15 border border-purple-400/30 text-[11px] font-mono font-bold text-purple-200">
                {isLoadingParticipants ? '—' : totalRegistered}
              </span>
            </div>

            {/* Search by Name or Chest Number */}
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or chest #..."
                className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#0B0A14] border border-white/[0.08] text-xs text-white placeholder:text-gray-500 focus:outline-none focus:border-purple-400/50 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Independently Scrollable Roster */}
          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05] max-h-[340px] lg:max-h-none">
            {isLoadingParticipants ? (
              <div className="p-8 text-center text-xs text-gray-500">
                Loading registered students...
              </div>
            ) : filteredParticipants.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Users size={24} className="mx-auto text-gray-600" />
                <p className="text-xs font-medium text-gray-400">
                  {searchQuery.trim()
                    ? 'No students match your search.'
                    : 'No participants registered yet.'}
                </p>
                <p className="text-[11px] text-gray-500">
                  {searchQuery.trim()
                    ? 'Try a different name or chest number.'
                    : 'Registered students will appear here immediately.'}
                </p>
              </div>
            ) : (
              filteredParticipants.map((p) => {
                const isLatest = createdResult && String(p._id) === String(createdResult._id);
                const groupLabel = resolveGroupName(p);
                return (
                  <div
                    key={p._id}
                    className={`px-5 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                      isLatest
                        ? 'bg-emerald-500/[0.07] hover:bg-emerald-500/[0.1]'
                        : 'hover:bg-white/[0.02]'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-semibold text-white truncate">
                          {p.name}
                        </p>
                        {isLatest && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/30 text-[9px] font-bold uppercase tracking-wider text-emerald-300 flex-shrink-0">
                            New
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-gray-400">
                        <span className="truncate">{groupLabel}</span>
                        {p.registrationStatus === 'pending' ? (
                          <>
                            <span className="text-gray-600">•</span>
                            <span className="text-amber-300 font-medium">Awaiting Admin Approval</span>
                          </>
                        ) : p.registrationStatus === 'rejected' ? (
                          <>
                            <span className="text-gray-600">•</span>
                            <span className="text-rose-300 font-medium">Rejected</span>
                          </>
                        ) : (
                          <>
                            <span className="text-gray-600">•</span>
                            <span className="text-emerald-300 font-medium">Approved</span>
                          </>
                        )}
                      </div>
                    </div>

                    {p.chestNumber ? (
                      <span className="px-2.5 py-1 rounded-lg bg-purple-500/10 border border-purple-400/20 text-xs font-mono font-bold text-purple-200 flex-shrink-0">
                        #{p.chestNumber}
                      </span>
                    ) : p.registrationStatus === 'rejected' ? (
                      <span className="px-2 py-1 rounded-lg bg-rose-500/10 border border-rose-400/25 text-[10px] font-bold text-rose-300 flex-shrink-0">
                        Rejected
                      </span>
                    ) : (
                      <span className="px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-400/25 text-[10px] font-bold text-amber-300 flex-shrink-0">
                        Pending
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* RIGHT PANEL (65%): New Registration Form */}
        <section className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] p-6 sm:p-8 shadow-2xl">
          <div className="mb-6 pb-5 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-white flex items-center gap-2">
                <UserPlus size={20} className="text-purple-400" />
                <span>Register Individual Student</span>
              </h1>
              <p className="text-xs text-gray-400 mt-1">
                Enter student details. Team assignment and chest number allocation are handled automatically.
              </p>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center gap-1.5 text-xs font-semibold text-indigo-300 self-start">
              <Shield size={13} />
              <span>{defaultTeamName}</span>
            </div>
          </div>

          {/* Newly Registered Confirmation Banner (keeps form ready for next entry) */}
          {createdResult && (
            <div className="mb-6 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <CheckCircle2 size={20} className="text-emerald-400 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-emerald-200 truncate">
                    {createdResult.registrationStatus === 'pending' || !createdResult.chestNumber
                      ? `Submitted ${createdResult.name} for Approval`
                      : `Registered ${createdResult.name}`}
                  </p>
                  <p className="text-[11px] text-emerald-300/80">
                    {createdResult.registrationStatus === 'pending' || !createdResult.chestNumber
                      ? `Awaiting Admin Approval • Chest # assigned after approval • ${defaultTeamName}`
                      : (
                        <>
                          Allocated Chest <span className="font-mono font-bold">#{createdResult.chestNumber}</span> • {defaultTeamName}
                        </>
                      )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreatedResult(null)}
                className="text-emerald-300/70 hover:text-emerald-200 p-1 cursor-pointer"
                aria-label="Dismiss confirmation"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {errorMessage && (
            <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3">
              <AlertCircle size={18} className="text-rose-400 flex-shrink-0 mt-0.5" />
              <div className="text-xs text-rose-300 font-medium leading-relaxed">
                {errorMessage}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Student Name */}
            <div>
              <label className="block text-xs font-semibold text-gray-300 uppercase tracking-wider mb-2">
                Student Full Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="e.g. Ahmad Rayan"
                className="w-full px-4 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-xs placeholder:text-gray-600 focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500"
              />
            </div>

            {/* Category Group */}
            <div>
              <label className="block text-xs font-semibold text-gray-300 uppercase tracking-wider mb-2">
                Category Group <span className="text-rose-400">*</span>
              </label>
              <select
                value={groupId}
                onChange={(e) => {
                  setGroupId(e.target.value);
                  setSelectedPrograms([]);
                  setProgramTopics({});
                }}
                required
                className="w-full px-4 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-xs focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500"
              >
                <option value="" className="bg-[#0D0F1E] text-gray-500">
                  Select a category group...
                </option>
                {allGroups.map((g: any) => (
                  <option key={g._id} value={g._id} className="bg-[#0D0F1E] text-white">
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Program Selection */}
            {groupId && (
              <div className="space-y-3 pt-2">
                <label className="block text-xs font-semibold text-gray-300 uppercase tracking-wider">
                  Select Programs
                </label>

                {availablePrograms.length === 0 ? (
                  <p className="text-xs text-gray-500 italic p-4 rounded-xl bg-black/20 border border-white/5">
                    No programs configured for this category group.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {availablePrograms.map((prog: any) => {
                      const isSelected = selectedPrograms.includes(prog._id);
                      const hasTopics = Array.isArray(prog.topics) && prog.topics.length > 0;

                      return (
                        <div
                          key={prog._id}
                          className={`p-3.5 rounded-xl border transition-all ${
                            isSelected
                              ? 'bg-purple-600/10 border-purple-500/40'
                              : 'bg-black/20 border-white/5 hover:border-white/10'
                          }`}
                        >
                          <label className="flex items-start gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleProgramToggle(prog._id)}
                              className="mt-0.5 rounded border-gray-700 text-purple-600 focus:ring-purple-500"
                            />
                            <div className="flex-1">
                              <span className="text-xs font-semibold text-white block">
                                {prog.name}
                              </span>
                              {prog.isConversation && (
                                <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[10px] bg-indigo-500/20 text-indigo-300 font-mono">
                                  Group / Pair Program
                                </span>
                              )}
                            </div>
                          </label>

                          {/* Topic Dropdown if selected and program has topics */}
                          {isSelected && hasTopics && (
                            <div className="mt-3 pt-2.5 border-t border-white/10">
                              <label className="block text-[10px] font-semibold text-gray-400 mb-1">
                                Choose Program Topic:
                              </label>
                              <select
                                value={programTopics[prog._id] || ''}
                                onChange={(e) => handleTopicChange(prog._id, e.target.value)}
                                className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-xs text-purple-200 focus:outline-none focus:border-purple-400"
                              >
                                <option value="" className="bg-[#0D0F1E] text-gray-500">
                                  -- Select Topic --
                                </option>
                                {prog.topics.map((t: any) => (
                                  <option key={t._id} value={t._id} className="bg-[#0D0F1E] text-white">
                                    {t.title}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Conversation Partner Field (shown if conversation program is selected) */}
            {hasConversationProgram && (
              <div className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/20 space-y-2">
                <label className="block text-xs font-semibold text-indigo-300 uppercase tracking-wider">
                  Conversation Partner <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  value={partnerName}
                  onChange={(e) => setPartnerName(e.target.value)}
                  placeholder="Enter partner student name or chest number..."
                  className="w-full px-4 py-2.5 rounded-xl bg-black/40 border border-indigo-500/30 text-white text-xs placeholder:text-gray-500 focus:outline-none focus:border-indigo-400"
                />
                <p className="text-[11px] text-gray-400">
                  Partner must belong to your institution and be in the same category group and team.
                </p>

                {/* Suggestions from existing students in same group */}
                {groupId && (
                  <div className="pt-2">
                    <span className="text-[10px] text-gray-500 block mb-1">
                      Registered students in this group:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {registeredParticipants
                        .filter((p) => {
                          const pGid = typeof p.groupId === 'object' ? p.groupId?._id : p.groupId;
                          return String(pGid) === String(groupId);
                        })
                        .slice(0, 8)
                        .map((p) => (
                          <button
                            key={p._id}
                            type="button"
                            onClick={() => setPartnerName(p.chestNumber || p.name)}
                            className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-[10px] font-mono text-gray-300 border border-white/5 transition-colors cursor-pointer"
                          >
                            #{p.chestNumber} {p.name}
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Invariant Note */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/5 flex items-start gap-2.5 text-xs text-gray-400">
              <HelpCircle size={15} className="text-purple-400 flex-shrink-0 mt-0.5" />
              <span>
                All registered students are automatically allocated consecutive chest numbers and assigned to your institution&apos;s default team (<strong className="text-gray-300">{defaultTeamName}</strong>).
              </span>
            </div>

            {/* Submit Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-purple-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Registering Student...</span>
                  </>
                ) : (
                  <>
                    <UserPlus size={15} />
                    <span>Confirm &amp; Register Participant</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
