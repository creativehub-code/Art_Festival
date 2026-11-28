'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  LayoutGrid,
  Users,
  UserPlus,
  FileSpreadsheet,
  LogOut,
  Menu,
  X,
  Sparkles,
  Shield,
  Layers,
} from 'lucide-react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstitutionProvider, useInstitutionSession } from '@/lib/institutionContext';
import ToastContainer from '@/components/ToastContainer';
import { useToast } from '@/lib/useToast';

function PortalNavbar() {
  const pathname = usePathname();
  const { institution, logout } = useInstitutionSession();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = [
    { label: 'Dashboard', href: '/institution/dashboard', icon: LayoutGrid },
    { label: 'Participants', href: '/institution/participants', icon: Users },
    { label: 'Register Student', href: '/institution/participants/new', icon: UserPlus },
    { label: 'Bulk Import', href: '/institution/participants/bulk', icon: FileSpreadsheet },
  ];

  const defaultTeam = typeof institution?.defaultTeamId === 'object'
    ? institution.defaultTeamId?.name
    : 'Assigned Team';

  return (
    <header className="sticky top-0 z-40 bg-[#0A0913]/90 backdrop-blur-xl border-b border-white/[0.06]">
      <div className="w-full px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-[68px] gap-4">
          {/* Brand */}
          <Link href="/institution/dashboard" className="flex flex-col group flex-shrink-0">
            <div className="flex items-center gap-2.5">
              <span className="font-black text-white text-xl sm:text-2xl tracking-tight leading-none group-hover:text-purple-300 transition-colors">
                AL MAVAHIB
              </span>
             
            </div>
            <span className="text-[10px] text-gray-400 font-medium uppercase tracking-[0.18em] mt-1">
              Institution Portal
            </span>
          </Link>

          {/* Desktop Center Pill Navigation (4 items) */}
          <nav className="hidden md:flex items-center gap-1 bg-[#121020] border border-white/[0.08] rounded-full p-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href ||
                (item.href !== '/institution/dashboard' && pathname.startsWith(item.href));
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-medium transition-all ${
                    isActive
                      ? 'bg-[#1F1B38] text-white border border-purple-400/30 shadow-[0_0_16px_rgba(168,85,247,0.18)]'
                      : 'text-gray-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <Icon size={14} className={isActive ? 'text-purple-400' : 'text-gray-500'} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right Controls: Profile Icon + Sign Out */}
          <div className="hidden md:flex items-center gap-3 flex-shrink-0">
            <Link
              href="/institution/profile"
              className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${
                pathname === '/institution/profile'
                  ? 'bg-[#1F1B38] border-purple-400/40 text-purple-300'
                  : 'bg-[#121020] border-white/[0.08] text-gray-400 hover:text-white hover:border-purple-400/30'
              }`}
              title="Institution Profile"
            >
              <Building2 size={15} />
            </Link>
            <div className="h-5 w-px bg-white/10" />
            <button
              onClick={() => logout()}
              className="flex items-center gap-2 px-2 py-1.5 text-xs font-medium text-gray-300 hover:text-rose-300 transition-colors cursor-pointer"
              title="Sign out from institution portal"
            >
              <LogOut size={14} />
              <span>Sign Out</span>
            </button>
          </div>

          {/* Mobile menu button */}
          <div className="flex md:hidden items-center gap-2">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-xl text-gray-300 hover:text-white bg-[#121020] border border-white/10"
            >
              {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-white/10 bg-[#0D0B18] px-4 pt-3 pb-4 space-y-2">
          {institution && (
            <div className="pb-3 mb-2 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-white truncate max-w-[240px]">{institution.name}</p>
                <p className="text-[11px] font-mono text-purple-400">{institution.code} • {defaultTeam}</p>
              </div>
            </div>
          )}
          {[...navItems, { label: 'Profile', href: '/institution/profile', icon: Building2 }].map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href ||
              (item.href !== '/institution/dashboard' && pathname.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-purple-600/20 text-purple-200 border border-purple-500/30'
                    : 'text-gray-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon size={16} />
                <span>{item.label}</span>
              </Link>
            );
          })}
          <button
            onClick={() => {
              setMobileMenuOpen(false);
              logout();
            }}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-rose-400 hover:bg-rose-500/10 transition-colors"
          >
            <LogOut size={16} />
            <span>Sign Out</span>
          </button>
        </div>
      )}
    </header>
  );
}

function PortalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { institution, isLoading } = useInstitutionSession();
  const isPublicRoute =
    pathname === '/institution/login' ||
    pathname === '/institution/apply' ||
    pathname === '/institution/portal' ||
    pathname === '/institution/register';

  const { toasts, dismissToast } = useToast();

  if (isPublicRoute) {
    return (
      <div className="min-h-screen bg-[#080A12] text-white">
        {children}
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Blocking session guard: Prevent protected children from mounting while session check is in-flight
  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#080A12] text-white flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
          <p className="text-xs text-gray-400 font-medium">Verifying institution session...</p>
        </div>
      </div>
    );
  }

  // Unauthenticated guard: Prevent rendering protected views while InstitutionProvider redirects to login
  if (!institution) {
    return (
      <div className="min-h-screen bg-[#080A12] text-white flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
          <p className="text-xs text-gray-400 font-medium">Redirecting to login...</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-[#080710] text-white flex flex-col font-sans"
      style={{
        backgroundImage:
          'linear-gradient(to right, rgba(255,255,255,0.025) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.025) 1px, transparent 1px)',
        backgroundSize: '48px 48px',
      }}
    >
      <PortalNavbar />
      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {children}
      </main>
      <footer className="border-t border-white/[0.06] bg-[#080710]/80 py-3.5 px-4 sm:px-6 lg:px-8">
        <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-gray-500">
          <div className="flex items-center gap-2">
            <span className="font-bold text-gray-300">AL MAVAHIB 2K26</span>
            <span>•</span>
            <span>
              Institution Management System ({institution.name} / {institution.code})
            </span>
          </div>
          <div className="flex items-center gap-5 text-gray-400">
            <Link href="/institution/participants" className="hover:text-white transition-colors">
              Participants
            </Link>
            <Link href="/institution/participants/new" className="hover:text-white transition-colors">
              Register
            </Link>
            <Link href="/institution/participants/bulk" className="hover:text-white transition-colors">
              Bulk Import
            </Link>
            <Link href="/institution/profile" className="hover:text-white transition-colors">
              Profile
            </Link>
          </div>
        </div>
      </footer>
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function InstitutionLayout({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <InstitutionProvider>
        <PortalShell>{children}</PortalShell>
      </InstitutionProvider>
    </QueryClientProvider>
  );
}
