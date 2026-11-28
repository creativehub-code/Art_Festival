'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Users,
  UserPlus,
  FileSpreadsheet,
  Search,
  Filter,
  Eye,
  Edit2,
  ChevronLeft,
  ChevronRight,
  Shield,
  Layers,
  Sparkles,
  X,
  AlertCircle,
  HelpCircle,
} from 'lucide-react';
import axiosInstance from '@/lib/axiosInstance';
import { useGroups } from '@/lib/queries';

export default function InstitutionParticipantsPage() {
  const { data: allGroups = [] } = useGroups();

  const [participants, setParticipants] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [loading, setLoading] = useState(true);

  // Selected participant for Details modal
  const [selectedParticipant, setSelectedParticipant] = useState<any | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  const fetchParticipants = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        page: String(page),
        limit: '20',
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(selectedGroup ? { groupId: selectedGroup } : {}),
        ...(selectedStatus ? { status: selectedStatus } : {}),
      });

      const res = await axiosInstance.get(`/institutions/portal/participants?${params.toString()}`);
      if (res.data) {
        setParticipants(res.data.data || []);
        setTotal(res.data.total || 0);
        setPages(res.data.pages || 1);
      }
    } catch (err) {
      console.error('Failed to fetch participants:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchParticipants();
  }, [page, selectedGroup, selectedStatus]);

  // Handle search with enter or button
  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchParticipants();
  };

  // View details modal handler
  const handleOpenDetails = async (pId: string) => {
    try {
      setDetailsLoading(true);
      const res = await axiosInstance.get(`/institutions/portal/participants/${pId}`);
      if (res.data) {
        setSelectedParticipant(res.data);
      }
    } catch (err) {
      console.error('Failed to load participant details:', err);
    } finally {
      setDetailsLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2.5">
            <Users size={24} className="text-purple-400" />
            <span>Registered Participants</span>
          </h1>
          <p className="text-xs text-gray-400 mt-1">
            Total {total} student{total === 1 ? '' : 's'} registered from your institution.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            href="/institution/participants/new"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-purple-500/20 transition-all hover:scale-[1.02]"
          >
            <UserPlus size={14} />
            <span>Register Student</span>
          </Link>
          <Link
            href="/institution/participants/bulk"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-semibold transition-all hover:scale-[1.02]"
          >
            <FileSpreadsheet size={14} className="text-emerald-400" />
            <span>Bulk Excel</span>
          </Link>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <form onSubmit={handleSearchSubmit} className="flex-1 relative">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student name or chest number..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-xs placeholder:text-gray-500 focus:outline-none focus:border-purple-500"
          />
        </form>

        <div className="w-full sm:w-48">
          <select
            value={selectedStatus}
            onChange={(e) => {
              setSelectedStatus(e.target.value);
              setPage(1);
            }}
            className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-xs focus:outline-none focus:border-purple-500"
          >
            <option value="" className="bg-[#0D0F1E] text-gray-400">
              All Statuses
            </option>
            <option value="pending" className="bg-[#0D0F1E] text-amber-300">
              Pending Approval
            </option>
            <option value="approved" className="bg-[#0D0F1E] text-emerald-300">
              Approved
            </option>
            <option value="rejected" className="bg-[#0D0F1E] text-rose-300">
              Rejected
            </option>
          </select>
        </div>

        <div className="w-full sm:w-56">
          <select
            value={selectedGroup}
            onChange={(e) => {
              setSelectedGroup(e.target.value);
              setPage(1);
            }}
            className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-white text-xs focus:outline-none focus:border-purple-500"
          >
            <option value="" className="bg-[#0D0F1E] text-gray-400">
              All Category Groups
            </option>
            {allGroups.map((g: any) => (
              <option key={g._id} value={g._id} className="bg-[#0D0F1E] text-white">
                {g.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Participants Table */}
      <div className="bg-[#0D0F1E] border border-white/10 rounded-2xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.02] text-gray-400 font-semibold uppercase tracking-wider">
                <th className="py-3 px-4 w-14">#</th>
                <th className="py-3 px-4 w-44">Status / Chest #</th>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4">Category Group</th>
                <th className="py-3 px-4">Programs</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-gray-500 text-xs">
                    <div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                    <span>Loading participants...</span>
                  </td>
                </tr>
              ) : participants.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-gray-500 text-xs space-y-2">
                    <Users size={32} className="mx-auto opacity-20" />
                    <p>No participants match your criteria.</p>
                    <Link
                      href="/institution/participants/new"
                      className="inline-block text-xs text-purple-400 hover:text-purple-300 font-semibold"
                    >
                      Register a student
                    </Link>
                  </td>
                </tr>
              ) : (
                participants.map((p, idx) => (
                  <tr key={p._id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3.5 px-4 text-gray-500 font-mono">
                      {(page - 1) * 20 + idx + 1}
                    </td>
                    <td className="py-3.5 px-4">
                      {p.registrationStatus === 'pending' ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="inline-flex w-fit items-center px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">
                            Pending Approval
                          </span>
                          <span className="text-[10px] text-gray-500">
                            Awaiting Admin Approval
                          </span>
                        </div>
                      ) : p.registrationStatus === 'rejected' ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="inline-flex w-fit items-center px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-semibold">
                            Rejected
                          </span>
                          {p.rejectionReason && (
                            <span
                              className="text-[10px] text-rose-300/80 max-w-[180px] truncate"
                              title={p.rejectionReason}
                            >
                              {p.rejectionReason}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="px-2.5 py-1 rounded-md bg-purple-500/15 border border-purple-500/30 text-purple-300 font-mono font-bold">
                            #{p.chestNumber}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-semibold">
                            Approved
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-gray-200">
                      {p.name}
                    </td>
                    <td className="py-3.5 px-4 text-gray-400">
                      {p.groupId?.name || 'General'}
                    </td>
                    <td className="py-3.5 px-4 text-gray-400">
                      <div className="flex flex-wrap gap-1 max-w-xs">
                        {p.programs && p.programs.length > 0 ? (
                          p.programs.map((prog: any) => (
                            <span
                              key={prog._id || prog}
                              className="px-2 py-0.5 rounded bg-white/5 text-[11px] text-gray-300 border border-white/5"
                            >
                              {prog.name}
                            </span>
                          ))
                        ) : (
                          <span className="text-gray-600 italic">No programs</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenDetails(p._id)}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
                          title="View Details"
                        >
                          <Eye size={15} />
                        </button>
                        <Link
                          href={`/institution/participants/${p._id}/edit`}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-purple-300 hover:bg-purple-500/10 transition-colors"
                          title="Edit Name"
                        >
                          <Edit2 size={15} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {pages > 1 && (
          <div className="p-4 border-t border-white/[0.08] flex items-center justify-between text-xs text-gray-400">
            <span>
              Page {page} of {pages} ({total} total students)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed text-white flex items-center gap-1"
              >
                <ChevronLeft size={14} />
                <span>Previous</span>
              </button>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
                disabled={page >= pages}
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed text-white flex items-center gap-1"
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Participant Details Modal */}
      {selectedParticipant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-[#0D0F1E] border border-white/10 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between pb-3 border-b border-white/10">
              <div>
                {selectedParticipant.registrationStatus === 'pending' ? (
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-xs font-semibold text-amber-300">
                    Pending Approval — Awaiting Admin Approval
                  </span>
                ) : selectedParticipant.registrationStatus === 'rejected' ? (
                  <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-300">
                    Rejected
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-purple-500/15 border border-purple-500/30 text-xs font-mono font-bold text-purple-300">
                    Chest #{selectedParticipant.chestNumber} • Approved
                  </span>
                )}
                <h3 className="text-lg font-bold text-white mt-1.5">
                  {selectedParticipant.name}
                </h3>
              </div>
              <button
                onClick={() => setSelectedParticipant(null)}
                className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {selectedParticipant.registrationStatus === 'rejected' && selectedParticipant.rejectionReason && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-rose-300 block mb-0.5">
                    Rejection Reason
                  </span>
                  <p>{selectedParticipant.rejectionReason}</p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-black/30 border border-white/5">
                <div>
                  <span className="text-gray-500 block">Category Group</span>
                  <span className="font-semibold text-gray-200">{selectedParticipant.groupId?.name || 'General'}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">Festival Team</span>
                  <span className="font-semibold text-indigo-300">{selectedParticipant.teamId?.name || 'Default Team'}</span>
                </div>
              </div>

              {/* Assigned Programs */}
              <div>
                <span className="text-gray-400 font-semibold block mb-1.5 uppercase text-[10px] tracking-wider">
                  Enrolled Programs
                </span>
                {selectedParticipant.programs?.length > 0 ? (
                  <div className="space-y-2">
                    {selectedParticipant.programs.map((prog: any) => {
                      const topicMatch = selectedParticipant.programTopics?.find(
                        (pt: any) => String(pt.programId) === String(prog._id)
                      );
                      return (
                        <div key={prog._id} className="p-2.5 rounded-lg bg-white/[0.02] border border-white/5">
                          <span className="font-semibold text-gray-200 block">{prog.name}</span>
                          {topicMatch && (
                            <span className="text-[11px] text-purple-400 block mt-0.5">
                              Topic: {topicMatch.topicId}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-gray-500 italic">No programs assigned.</p>
                )}
              </div>

              {/* Conversation Pairs (if any) */}
              {selectedParticipant.conversationPairs && selectedParticipant.conversationPairs.length > 0 && (
                <div>
                  <span className="text-gray-400 font-semibold block mb-1.5 uppercase text-[10px] tracking-wider">
                    Conversation Partnerships
                  </span>
                  <div className="space-y-2">
                    {selectedParticipant.conversationPairs.map((pair: any) => (
                      <div key={pair._id} className="p-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20">
                        <span className="text-xs font-semibold text-white block">
                          Program: {pair.programId?.name}
                        </span>
                        <div className="flex flex-wrap gap-1 mt-1 text-[11px] text-gray-300">
                          {pair.participants?.map((part: any) => (
                            <span key={part._id} className="font-mono">
                              #{part.chestNumber} {part.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedParticipant(null)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
