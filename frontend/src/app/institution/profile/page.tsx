'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Building2,
  Mail,
  Phone,
  MapPin,
  ShieldCheck,
  Clock,
  LogOut,
  Calendar,
  Layers,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  User,
  ShieldAlert,
} from 'lucide-react';
import { useInstitutionSession } from '@/lib/institutionContext';
import ToastContainer from '@/components/ToastContainer';
import ConfirmModal from '@/components/ConfirmModal';
import { useToast } from '@/lib/useToast';

export default function InstitutionProfilePage() {
  const { institution, session, logout, isLoading } = useInstitutionSession();
  const { toasts, addToast, dismissToast } = useToast();
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // Time remaining countdown calculation
  const [timeLeft, setTimeLeft] = useState<{
    hours: number;
    minutes: number;
    seconds: number;
    expired: boolean;
  } | null>(null);

  useEffect(() => {
    if (!session?.expiresAt) return;

    const calculateTimeLeft = () => {
      const expiry = new Date(session.expiresAt).getTime();
      const now = Date.now();
      const diff = expiry - now;

      if (diff <= 0) {
        setTimeLeft({ hours: 0, minutes: 0, seconds: 0, expired: true });
        return;
      }

      const hours = Math.floor(diff / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      setTimeLeft({ hours, minutes, seconds, expired: false });
    };

    calculateTimeLeft();
    const interval = setInterval(calculateTimeLeft, 1000);
    return () => clearInterval(interval);
  }, [session?.expiresAt]);

  const handleConfirmLogout = async () => {
    try {
      setIsLoggingOut(true);
      await logout();
    } catch (err: any) {
      addToast({
        title: 'Logout Failed',
        message: err.message || 'Could not log out. Please try again.',
        type: 'error',
      });
      setIsLoggingOut(false);
      setIsLogoutModalOpen(false);
    }
  };

  const formatDate = (dateStr?: string | null) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  };

  return (
    <div className="space-y-8 max-w-5xl mx-auto pb-16">
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-purple-400 via-indigo-300 to-indigo-400">
              Institution Profile
            </h1>
            <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
              Active Session
            </span>
          </div>
          <p className="text-gray-400 text-sm mt-1">
            Registered institution details, assigned team status, and active security session credentials.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsLogoutModalOpen(true)}
          className="px-4 py-2.5 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-rose-300 font-medium text-xs flex items-center justify-center gap-2 transition-all"
        >
          <LogOut size={14} />
          <span>Sign Out of Portal</span>
        </button>
      </div>

      {/* Grid: Details & Team */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Left Column (2 Cols): Institution Details */}
        <div className="md:col-span-2 space-y-6">
          {/* Main Institution Card */}
          <div className="p-6 sm:p-8 rounded-3xl bg-[#0D0F1E] border border-white/[0.08] space-y-6">
            <div className="flex items-start justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center text-white font-bold text-lg shadow-lg shadow-purple-900/40">
                  <Building2 size={24} />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white">{institution?.name || 'Institution'}</h2>
                  <span className="font-mono text-xs text-purple-300">
                    Code: {institution?.code || '—'}
                  </span>
                </div>
              </div>

              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold font-mono bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Verified Institution
              </span>
            </div>

            {/* Field Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-2xl bg-[#16192E]/60 border border-white/[0.04] space-y-1">
                <div className="flex items-center gap-1.5 text-gray-400 text-[11px]">
                  <User size={13} />
                  <span>Contact Person</span>
                </div>
                <div className="text-white font-semibold text-sm">
                  {institution?.contactPerson || '—'}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#16192E]/60 border border-white/[0.04] space-y-1">
                <div className="flex items-center gap-1.5 text-gray-400 text-[11px]">
                  <Mail size={13} />
                  <span>Verified Email</span>
                </div>
                <div className="text-white font-medium text-sm font-mono truncate" title={institution?.email}>
                  {institution?.email || '—'}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#16192E]/60 border border-white/[0.04] space-y-1">
                <div className="flex items-center gap-1.5 text-gray-400 text-[11px]">
                  <Phone size={13} />
                  <span>Contact Phone</span>
                </div>
                <div className="text-white font-medium text-sm font-mono">
                  {institution?.phone || '—'}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#16192E]/60 border border-white/[0.04] space-y-1">
                <div className="flex items-center gap-1.5 text-gray-400 text-[11px]">
                  <MapPin size={13} />
                  <span>City & State</span>
                </div>
                <div className="text-white font-medium text-sm">
                  {institution?.city || '—'}, {institution?.state || 'Kerala'}
                </div>
              </div>
            </div>

            {/* Postal Address */}
            <div className="p-4 rounded-2xl bg-[#16192E]/60 border border-white/[0.04] space-y-1 text-xs">
              <span className="text-gray-400 block text-[11px]">Physical Address & Postal Code</span>
              <p className="text-gray-200">
                {institution?.address || '—'}{' '}
                {institution?.postalCode ? `— PIN: ${institution.postalCode}` : ''}
              </p>
            </div>
          </div>
        </div>

        {/* Right Column (1 Col): Default Team & Security Session */}
        <div className="space-y-6">
          {/* Assigned Default Team Card */}
          <div className="p-6 rounded-3xl bg-[#0D0F1E] border border-white/[0.08] space-y-4">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <ShieldCheck size={18} className="text-purple-400" />
              <span>Assigned Festival Team</span>
            </div>

            <div className="p-4 rounded-2xl bg-purple-500/10 border border-purple-500/20 space-y-2">
              <span className="text-gray-400 text-[11px] block font-medium">Team Name</span>
              <div className="text-lg font-bold text-white">
                {(typeof institution?.defaultTeamId === 'object' && institution.defaultTeamId?.name) || 'Assigned Institution Team'}
              </div>
              <p className="text-[11px] text-purple-300">
                All students registered by your institution are automatically enrolled under this team.
              </p>
            </div>
          </div>

          {/* Active Session Card */}
          <div className="p-6 rounded-3xl bg-[#0D0F1E] border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white font-semibold text-sm">
                <Clock size={18} className="text-purple-400" />
                <span>Session Security</span>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20">
                HttpOnly
              </span>
            </div>

            <div className="space-y-3 text-xs">
              {/* Expiry Countdown */}
              {timeLeft && (
                <div className="p-3.5 rounded-2xl bg-[#16192E] border border-white/[0.04] space-y-1">
                  <span className="text-gray-400 text-[11px] block">Session Expiry Countdown</span>
                  {timeLeft.expired ? (
                    <span className="text-rose-400 font-mono font-bold text-sm">Expired</span>
                  ) : (
                    <div className="text-purple-300 font-mono font-bold text-base flex items-center gap-1.5">
                      <span>{String(timeLeft.hours).padStart(2, '0')}h</span>
                      <span>:</span>
                      <span>{String(timeLeft.minutes).padStart(2, '0')}m</span>
                      <span>:</span>
                      <span>{String(timeLeft.seconds).padStart(2, '0')}s</span>
                    </div>
                  )}
                  <span className="text-[10px] text-gray-500 block">
                    Sessions expire after 2 hours of inactivity.
                  </span>
                </div>
              )}

              <div className="space-y-1.5 pt-1 text-[11px]">
                <div className="flex items-center justify-between text-gray-400">
                  <span>Session Created:</span>
                  <span className="text-gray-200 font-mono">
                    {formatDate(session?.createdAt)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-gray-400">
                  <span>Session Expires:</span>
                  <span className="text-gray-200 font-mono">
                    {formatDate(session?.expiresAt)}
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setIsLogoutModalOpen(true)}
                className="w-full py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 font-medium text-xs transition-colors flex items-center justify-center gap-2"
              >
                <LogOut size={14} />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Logout Confirmation Modal */}
      <ConfirmModal
        isOpen={isLogoutModalOpen}
        title="Sign Out of Institution Portal"
        message="Are you sure you want to end your current session? You will need to use your registration link and email OTP to sign in again."
        confirmText="Sign Out"
        cancelText="Stay Signed In"
        onConfirm={handleConfirmLogout}
        onCancel={() => setIsLogoutModalOpen(false)}
        isLoading={isLoggingOut}
      />
    </div>
  );
}
