'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Users,
  FileSpreadsheet,
  ArrowRight,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Plus,
  ShieldCheck,
  Layers,
  Music,
  PenTool,
  Mic,
  Award,
} from 'lucide-react';
import axiosInstance from '@/lib/axiosInstance';
import { useInstitutionSession } from '@/lib/institutionContext';

interface PortalStats {
  total: number;
  byGroup: {
    groupId: string;
    groupName: string;
    count: number;
  }[];
  recent: {
    _id: string;
    name: string;
    chestNumber: string;
    groupId?: { _id: string; name: string };
    programs?: { _id: string; name: string }[];
    createdAt: string;
  }[];
  registrationOpen?: boolean | null;
}

const ROSTER_ICONS = [Music, PenTool, Mic, Clock];
const ROSTER_ICON_STYLES = [
  'bg-purple-500/15 text-purple-300 border-purple-400/20',
  'bg-blue-500/15 text-blue-300 border-blue-400/20',
  'bg-indigo-500/15 text-indigo-300 border-indigo-400/20',
  'bg-emerald-500/15 text-emerald-300 border-emerald-400/20',
];

export default function InstitutionDashboardPage() {
  const { institution } = useInstitutionSession();
  const [stats, setStats] = useState<PortalStats | null>(null);
  const [isOpen, setIsOpen] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');

  const fetchDashboardData = async () => {
    try {
      setLoading(true);
      setError(null);
      // Retrieve institution portal metrics and festival registration status
      const statsRes = await axiosInstance.get('/institutions/portal/stats').catch(() => null);

      if (statsRes?.data?.success && statsRes.data.data) {
        setStats(statsRes.data.data);
        const regOpen = statsRes.data.data.registrationOpen;
        if (typeof regOpen === 'boolean') {
          setIsOpen(regOpen);
        } else {
          setIsOpen(null);
        }
        setLastSyncedAt(
          new Date().toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      } else {
        setIsOpen(null);
      }
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to load dashboard metrics.');
      setIsOpen(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const defaultTeamName =
    typeof institution?.defaultTeamId === 'object'
      ? institution.defaultTeamId?.name
      : 'Assigned Team';

  const totalRegistered = stats?.total ?? 0;
  const groups = stats?.byGroup ?? [];
  const maxGroupCount = Math.max(1, ...groups.map((g) => g.count));

  return (
    <div className="space-y-6">
      {/* Borderless Top Institution Header matching reference */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
        <div>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-2xl sm:text-[26px] font-extrabold text-white tracking-tight leading-none">
              {institution?.name || 'Institution Dashboard'}
            </h1>
            <span className="text-xs font-semibold text-blue-400">
              {defaultTeamName}
            </span>
          </div>
          <p className="text-xs text-gray-400 mt-1.5">
            AL MAVAHIB 2K26 Art Festival • Command Center &amp; Student Registration
          </p>
        </div>

        <div className="flex items-center gap-2.5 text-xs font-mono flex-shrink-0">
          <span
            className={
              isOpen === true
                ? 'text-emerald-400 font-semibold'
                : isOpen === false
                ? 'text-amber-400 font-semibold'
                : 'text-gray-400 font-semibold'
            }
          >
            {isOpen === true
              ? 'Registration Open'
              : isOpen === false
              ? 'Registration Closed'
              : 'Status Unavailable'}
          </span>
          <span className="text-gray-600">•</span>
          <button
            type="button"
            onClick={fetchDashboardData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-gray-400 hover:text-white transition-colors cursor-pointer disabled:opacity-60"
            title="Refresh dashboard status"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin text-purple-400' : ''} />
            <span>Sync {lastSyncedAt || '--:--:--'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 font-medium">
          {error}
        </div>
      )}

      {/* Main Two-Column Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT COLUMN (7/12) */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          {/* Card 1: Statistics + Capsule Bar Chart + Category Breakdown */}
          <div className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6">
              {/* Left KPIs */}
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-bold text-white tracking-tight">Statistics</h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Category submissions &amp; group distribution
                  </p>
                </div>

                <div className="flex items-center gap-7">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-1">
                      <span className="w-2 h-2 rounded-full bg-purple-400" />
                      <span>Registered</span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-2xl sm:text-3xl font-extrabold text-white font-mono">
                        {loading ? '—' : totalRegistered}
                      </span>
                      <span className="text-xs text-gray-400">students</span>
                    </div>
                  </div>

                  <div className="w-px h-10 bg-white/10" />

                  <div>
                    <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-400" />
                      <span>Categories</span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-2xl sm:text-3xl font-extrabold text-white font-mono">
                        {loading ? '—' : groups.length}
                      </span>
                      <span className="text-xs text-gray-400">groups</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Two-Tone Capsule Bar Chart */}
              <div className="bg-[#0B0A14]/80 border border-white/[0.06] rounded-2xl px-4 py-3.5 flex items-end gap-3.5 self-start sm:self-auto">
                {(groups.length > 0 ? groups.slice(0, 5) : [
                  { groupId: 'e1', groupName: 'SJ', count: 0 },
                  { groupId: 'e2', groupName: 'JR', count: 0 },
                  { groupId: 'e3', groupName: 'SR', count: 0 },
                  { groupId: 'e4', groupName: 'GN', count: 0 },
                ]).map((g) => {
                  const totalH = groups.length > 0 ? Math.max(28, Math.round((g.count / maxGroupCount) * 76)) : 28;
                  const topH = Math.max(10, Math.round(totalH * 0.42));
                  const botH = Math.max(12, totalH - topH - 3);
                  const shortCode = g.groupName
                    .split(/\s+/)
                    .map((w) => w[0])
                    .join('')
                    .slice(0, 3)
                    .toUpperCase();
                  return (
                    <div key={g.groupId} className="flex flex-col items-center gap-2" title={`${g.groupName}: ${g.count}`}>
                      <div className="h-[78px] flex flex-col justify-end items-center gap-[3px]">
                        <div
                          className="w-2.5 rounded-full bg-emerald-400 transition-all duration-500"
                          style={{ height: `${topH}px` }}
                        />
                        <div
                          className="w-2.5 rounded-full bg-purple-500 transition-all duration-500"
                          style={{ height: `${botH}px` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-gray-400">{shortCode}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Category Mini Cards Row */}
            {loading ? (
              <div className="py-4 text-center text-xs text-gray-500">Loading breakdown...</div>
            ) : groups.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#0B0A14]/70 border border-white/[0.05] text-center text-xs text-gray-500">
                No students registered in any category group yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {groups.slice(0, 4).map((bg) => (
                  <div
                    key={bg.groupId}
                    className="rounded-xl bg-[#0B0A14]/80 border border-white/[0.06] px-3.5 py-3 hover:border-purple-400/25 transition-colors"
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 truncate" title={bg.groupName}>
                      {bg.groupName}
                    </p>
                    <p className="text-lg font-extrabold text-white font-mono mt-1">
                      {bg.count}{' '}
                      <span className="text-[11px] font-normal text-gray-500">
                        {bg.count === 1 ? 'entry' : 'entries'}
                      </span>
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Card Row 2: Institution Identity Card + Registration Status Card */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {/* Institution Identity Card */}
            <div className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] p-5 flex flex-col justify-between gap-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center -space-x-2">
                  <span className="w-6 h-6 rounded-full bg-purple-500/25 border border-purple-400/30" />
                  <span className="w-6 h-6 rounded-full bg-indigo-500/25 border border-indigo-400/30" />
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-400/25 text-[10px] font-bold uppercase tracking-wider text-indigo-200">
                  {defaultTeamName}
                </span>
              </div>

              <div>
                <p className="text-base font-bold text-white truncate">
                  {institution?.code || 'INST'} • {defaultTeamName}
                </p>
                <p className="text-xs text-gray-400 mt-1 truncate">
                  {institution?.email || 'Registered Institution'}
                </p>
              </div>

              <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-xs">
                <span className="text-gray-400">Location</span>
                <span className="font-semibold text-purple-300 truncate max-w-[160px]">
                  {institution?.city || 'Festival Portal'}
                </span>
              </div>
            </div>

            {/* Festival Registration Status Card */}
            <div className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-extrabold text-white font-mono">
                    {loading ? '—' : totalRegistered}
                  </span>
                  <span className="text-[11px] font-mono text-gray-400">
                    {groups.length} {groups.length === 1 ? 'Group' : 'Groups'}
                  </span>
                </div>
                <p className="text-xs text-gray-400 mt-1">Festival Registration Window</p>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-gray-300 flex items-center gap-1.5">
                    {isOpen === true ? (
                      <>
                        <CheckCircle2 size={14} className="text-emerald-400" />
                        <span>Active &amp; Open</span>
                      </>
                    ) : isOpen === false ? (
                      <>
                        <AlertTriangle size={14} className="text-amber-400" />
                        <span>Closed by Admin</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={14} className="text-gray-400" />
                        <span>Status Unavailable</span>
                      </>
                    )}
                  </span>
                  <span className="text-[11px] font-mono text-gray-400">
                    {isOpen === true ? '100% Live' : isOpen === false ? 'Paused' : 'Unknown'}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isOpen === true
                        ? 'w-full bg-gradient-to-r from-purple-500 to-emerald-400'
                        : isOpen === false
                        ? 'w-1/3 bg-amber-400/80'
                        : 'w-1/4 bg-gray-500/60'
                    }`}
                  />
                </div>
                <p className="text-[11px] text-gray-500 leading-snug">
                  {isOpen === true
                    ? 'Festival registration is currently active. You may add and update participants.'
                    : isOpen === false
                    ? 'Festival registration is currently closed by the administration.'
                    : 'Festival registration status is currently unavailable. Click Sync to retry.'}
                </p>
              </div>
            </div>
          </div>

          {/* Card Row 3: Groups Summary + Quick Action Stack */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {/* Groups Covered Card */}
            <div className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-400/20 text-cyan-300 flex items-center justify-center">
                  <Layers size={16} />
                </div>
                <span className="text-[11px] font-mono text-gray-400">
                  {institution?.code || 'INST'}
                </span>
              </div>
              <div>
                <p className="text-xs text-gray-400">Groups Covered</p>
                <p className="text-3xl font-extrabold text-white font-mono mt-1">
                  {loading ? '—' : String(groups.length).padStart(2, '0')}
                </p>
              </div>
            </div>

            {/* Quick Actions Stack */}
            <div className="flex flex-col gap-3">
              <Link
                href="/institution/participants/new"
                className="flex-1 rounded-2xl bg-gradient-to-r from-[#231942] via-[#1C1635] to-[#161329] hover:from-[#2C2054] hover:to-[#201B3B] border border-purple-400/30 px-5 py-4 flex items-center justify-between transition-all group shadow-lg shadow-purple-900/10"
              >
                <span className="text-xs font-mono font-bold tracking-wider text-white uppercase">
                  [ + Register Student ]
                </span>
                <span className="w-8 h-8 rounded-xl bg-purple-500/20 border border-purple-400/30 text-purple-300 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <Plus size={16} />
                </span>
              </Link>

              <Link
                href="/institution/participants/bulk"
                className="flex-1 rounded-2xl bg-[#110F1D]/90 hover:bg-[#171426] border border-white/[0.08] hover:border-emerald-400/30 px-5 py-4 flex items-center justify-between transition-all group"
              >
                <span className="text-xs font-mono font-bold tracking-wider text-gray-200 uppercase">
                  [ Import Excel ]
                </span>
                <span className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <FileSpreadsheet size={16} />
                </span>
              </Link>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (5/12) */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Featured Gradient Card + Recent Live Roster */}
          <div className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] overflow-hidden flex-1 flex flex-col">
            {/* Vibrant Violet-Indigo Header Card */}
            <div className="bg-gradient-to-br from-[#A855F7] via-[#7C3AED] to-[#4F46E5] p-6 relative overflow-hidden">
              <div className="absolute -right-8 -top-8 w-36 h-36 rounded-full bg-white/10 blur-2xl pointer-events-none" />
              <div className="relative z-10 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-purple-100/85">
                    PORTAL • {institution?.code || 'INST'}
                  </span>
                  <span className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
                    <span className="w-2.5 h-2.5 rounded-full bg-white" />
                  </span>
                </div>

                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-purple-100/80">
                    Active Registrations
                  </p>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-4xl font-extrabold text-white font-mono tracking-tight">
                      {loading ? '—' : totalRegistered}
                    </span>
                    <span className="px-3 py-1 rounded-full bg-white/20 backdrop-blur text-[11px] font-semibold text-white">
                      {isOpen === true ? 'Live Portal' : isOpen === false ? 'Paused' : 'Synced'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Recent Live Roster */}
            <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-gray-400">
                  Recent Live Roster
                </h2>
                <Link
                  href="/institution/participants"
                  className="text-xs font-semibold text-purple-400 hover:text-purple-300 flex items-center gap-1 transition-colors"
                >
                  <span>View All ({totalRegistered})</span>
                  <ArrowRight size={12} />
                </Link>
              </div>

              {loading ? (
                <div className="py-10 text-center text-xs text-gray-500">
                  Loading recent students...
                </div>
              ) : !stats?.recent || stats.recent.length === 0 ? (
                <div className="py-10 text-center text-xs text-gray-500 space-y-2">
                  <Users size={26} className="mx-auto opacity-25" />
                  <p>No participants registered yet.</p>
                  <Link
                    href="/institution/participants/new"
                    className="inline-block text-xs text-purple-400 hover:text-purple-300 font-semibold"
                  >
                    Register your first student
                  </Link>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {stats.recent.slice(0, 4).map((p, idx) => {
                    const Icon = ROSTER_ICONS[idx % ROSTER_ICONS.length];
                    const iconStyle = ROSTER_ICON_STYLES[idx % ROSTER_ICON_STYLES.length];
                    const programSummary = p.programs?.map((pr) => pr.name).join(', ') || 'No programs';
                    return (
                      <div
                        key={p._id}
                        className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-xl border flex items-center justify-center flex-shrink-0 ${iconStyle}`}
                          >
                            <Icon size={15} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{p.name}</p>
                            <p className="text-[11px] text-gray-400 truncate">
                              {p.groupId?.name || 'General'} • {programSummary}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-mono font-bold text-gray-200 flex-shrink-0">
                          #{p.chestNumber}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Bottom-Right 2-Card Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {/* Coordinator / Contact Card */}
            <div className="rounded-2xl bg-[#110F1D]/90 border border-white/[0.08] p-5 flex flex-col justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium text-gray-400">Coordinator</p>
                <p className="text-lg font-extrabold text-white mt-1 truncate" title={institution?.contactPerson}>
                  {institution?.contactPerson || 'Institution Lead'}
                </p>
              </div>
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-purple-300 truncate">
                  {institution?.phone || institution?.email || 'Verified Contact'}
                </p>
                <p className="text-[11px] text-gray-500">
                  Authorized portal representative
                </p>
              </div>
            </div>

            {/* Verified Emerald Card */}
            <div className="rounded-2xl bg-gradient-to-br from-[#0B2220] to-[#0D1622] border border-emerald-500/25 p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono text-emerald-200/70">
                  {institution?.code || 'INST'}
                </span>
                <span className="w-7 h-7 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center">
                  <ShieldCheck size={14} />
                </span>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-300/80">
                  Institution {institution?.code || 'Portal'}
                </p>
                <p className="text-2xl font-extrabold text-emerald-400 mt-0.5 flex items-center gap-2">
                  <span>Verified</span>
                  <Award size={18} className="text-emerald-400/80" />
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
