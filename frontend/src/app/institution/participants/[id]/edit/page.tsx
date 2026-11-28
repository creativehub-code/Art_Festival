'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import {
  Edit2,
  Lock,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Shield,
  Layers,
  Save,
  HelpCircle,
} from 'lucide-react';
import axiosInstance from '@/lib/axiosInstance';
import { useToast } from '@/lib/useToast';

export default function EditParticipantPage() {
  const router = useRouter();
  const params = useParams();
  const participantId = params?.id as string;
  const { addToast } = useToast();

  const [participant, setParticipant] = useState<any | null>(null);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    async function loadParticipant() {
      if (!participantId) return;
      try {
        setLoading(true);
        const res = await axiosInstance.get(`/institutions/portal/participants/${participantId}`);
        if (res.data) {
          setParticipant(res.data);
          setName(res.data.name || '');
        }
      } catch (err: any) {
        setErrorMessage(err.response?.data?.message || 'Failed to load participant.');
      } finally {
        setLoading(false);
      }
    }
    loadParticipant();
  }, [participantId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMessage('Student name is required.');
      return;
    }

    try {
      setIsSaving(true);
      setErrorMessage(null);

      const res = await axiosInstance.put(`/institutions/portal/participants/${participantId}`, {
        name: name.trim(),
      });

      if (res.data?.success) {
        addToast({
          title: 'Profile Updated',
          message: 'Student name updated successfully.',
          type: 'success',
        });
        router.push('/institution/participants');
      }
    } catch (err: any) {
      setErrorMessage(
        err.response?.data?.message || 'Failed to update participant. Editing scored participants is prohibited.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 text-center text-xs text-gray-500">
        <div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
        <span>Loading participant profile...</span>
      </div>
    );
  }

  if (!participant && !loading) {
    return (
      <div className="max-w-md mx-auto py-16 text-center space-y-4">
        <AlertCircle size={32} className="mx-auto text-rose-400" />
        <h2 className="text-base font-bold text-white">Participant Not Found</h2>
        <p className="text-xs text-gray-400">
          The requested student does not exist or does not belong to your institution.
        </p>
        <Link
          href="/institution/participants"
          className="inline-flex items-center gap-1.5 text-xs text-purple-400 font-semibold"
        >
          <ArrowLeft size={14} />
          <span>Return to Participant List</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <Link
          href="/institution/participants"
          className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to Participants</span>
        </Link>
        <span className="text-xs font-mono font-bold text-purple-300">
          Chest #{participant?.chestNumber}
        </span>
      </div>

      <div className="bg-[#0D0F1E] border border-white/10 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <Edit2 size={20} className="text-purple-400" />
            <span>Edit Participant Profile</span>
          </h1>
          <p className="text-xs text-gray-400 mt-1">
            Update student name. Chest numbers, category groups, and team allocations are protected festival invariants.
          </p>
        </div>

        {errorMessage && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3">
            <AlertCircle size={18} className="text-rose-400 flex-shrink-0 mt-0.5" />
            <div className="text-xs text-rose-300 font-medium leading-relaxed">
              {errorMessage}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Editable Student Name */}
          <div>
            <label className="block text-xs font-semibold text-gray-300 uppercase tracking-wider mb-2">
              Student Full Name <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full px-4 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-xs focus:outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500"
            />
          </div>

          {/* Protected Fields Display */}
          <div className="space-y-4 pt-2 border-t border-white/5">
            <div className="flex items-center gap-2 text-xs font-semibold text-gray-400 uppercase tracking-wider">
              <Lock size={13} className="text-gray-500" />
              <span>Protected Festival Properties (Read-Only)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-black/20 border border-white/5">
                <span className="text-[11px] text-gray-500 block">Chest Number</span>
                <span className="text-sm font-mono font-bold text-purple-300">
                  #{participant?.chestNumber}
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-black/20 border border-white/5">
                <span className="text-[11px] text-gray-500 block">Category Group</span>
                <span className="text-sm font-semibold text-gray-200">
                  {participant?.groupId?.name || 'General'}
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-black/20 border border-white/5 sm:col-span-2">
                <span className="text-[11px] text-gray-500 block">Festival Team</span>
                <span className="text-sm font-semibold text-indigo-300">
                  {participant?.teamId?.name || 'Assigned Default Team'}
                </span>
              </div>
            </div>

            {/* Enrolled Programs */}
            <div className="p-3.5 rounded-xl bg-black/20 border border-white/5 space-y-2">
              <span className="text-[11px] text-gray-500 block">Assigned Programs</span>
              <div className="flex flex-wrap gap-1.5">
                {participant?.programs && participant.programs.length > 0 ? (
                  participant.programs.map((prog: any) => (
                    <span
                      key={prog._id}
                      className="px-2.5 py-1 rounded-md bg-white/5 text-xs text-gray-300 border border-white/5"
                    >
                      {prog.name}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-gray-600 italic">No programs enrolled</span>
                )}
              </div>
            </div>
          </div>

          {/* Security Notice */}
          <div className="p-4 rounded-xl bg-black/30 border border-white/5 flex items-start gap-2.5 text-xs text-gray-400">
            <HelpCircle size={15} className="text-purple-400 flex-shrink-0 mt-0.5" />
            <span>
              If this participant has already been evaluated by judges and received marks, editing is permanently disabled to maintain scoring integrity. To modify programs or chest numbers, please contact festival administration.
            </span>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-2">
            <Link
              href="/institution/participants"
              className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-gray-300 hover:text-white transition-colors"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-purple-500/20 transition-all disabled:opacity-50 flex items-center gap-2"
            >
              {isSaving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save size={14} />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
