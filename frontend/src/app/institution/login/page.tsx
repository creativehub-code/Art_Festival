'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Mail,
  Calendar,
  ShieldCheck,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  Clock,
  ArrowLeft,
  ExternalLink,
  Lock,
} from 'lucide-react';
import axiosInstance from '@/lib/axiosInstance';
import { useInstitutionSession } from '@/lib/institutionContext';
import { useToast } from '@/lib/useToast';

interface LinkInfo {
  institutionId: string;
  name: string;
  code: string;
  maskedEmail: string;
  tokenExpiresAt: string;
}

interface OtpChallengeInfo {
  challengeId: string;
  maskedEmail: string;
  retryAfterSeconds: number;
}

function InstitutionLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshSession, institution } = useInstitutionSession();
  const { addToast } = useToast();

  const [step, setStep] = useState<'token' | 'otp'>('token');
  // In-memory only: never rendered in UI, never stored in localStorage/sessionStorage
  const [tokenInput, setTokenInput] = useState('');
  const [isVerifyingLink, setIsVerifyingLink] = useState(false);
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null);

  // OTP State
  const [isRequestingOtp, setIsRequestingOtp] = useState(false);
  const [otpInfo, setOtpInfo] = useState<OtpChallengeInfo | null>(null);
  const [otp, setOtp] = useState('');
  const [isSubmittingOtp, setIsSubmittingOtp] = useState(false);

  // Countdown & lockout state
  const [resendCooldown, setResendCooldown] = useState(0);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Live public festival stats + count-up animation
  const [targetStats, setTargetStats] = useState<{ participants: number; teams: number } | null>(null);
  const [displayStats, setDisplayStats] = useState<{ participants: number; teams: number }>({
    participants: 0,
    teams: 0,
  });

  // Fetch original participant and team counts from backend
  useEffect(() => {
    let active = true;
    axiosInstance
      .get('/public/stats')
      .then((res) => {
        if (!active) return;
        const participants = Number(res.data?.participantsCount);
        const teams = Number(res.data?.teamsCount);
        if (Number.isFinite(participants) && Number.isFinite(teams)) {
          setTargetStats({
            participants: Math.max(0, participants),
            teams: Math.max(0, teams),
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Smooth ease-out count-up animation for stats
  useEffect(() => {
    if (!targetStats) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setDisplayStats(targetStats);
      return;
    }

    let rafId = 0;
    const durationMs = 1100;
    const startTime = performance.now();

    const stepFrame = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayStats({
        participants: Math.round(targetStats.participants * eased),
        teams: Math.round(targetStats.teams * eased),
      });
      if (progress < 1) {
        rafId = requestAnimationFrame(stepFrame);
      }
    };

    rafId = requestAnimationFrame(stepFrame);
    return () => cancelAnimationFrame(rafId);
  }, [targetStats]);

  // If already logged in, redirect to dashboard
  useEffect(() => {
    if (institution) {
      router.replace('/institution/dashboard');
    }
  }, [institution, router]);

  // Read token strictly from URL fragment (#token=...), clean browser URL immediately, and verify.
  // Query-parameter tokens (?token=...) are strictly rejected and never extracted.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const processFragmentToken = () => {
      let extractedFragmentToken = '';
      const hasDisallowedQueryToken = Boolean(
        (searchParams && searchParams.has('token')) ||
        (window.location.search && window.location.search.toLowerCase().includes('token='))
      );

      // 1. Primary & Exclusive: Extract token strictly from URL hash fragment (#token=...)
      // This ensures token is never transmitted in HTTP request lines, server logs, or Referer headers.
      if (window.location.hash) {
        const hash = window.location.hash;
        const match = hash.match(/token=([a-f0-9]{64})/i) || hash.match(/token=([^\s&]+)/i);
        if (match) {
          extractedFragmentToken = match[1];
        }
      }

      // 2. Immediately clean browser address bar and history to prevent token or query parameter leakage
      if (window.history && window.history.replaceState) {
        if (window.location.hash || window.location.search) {
          window.history.replaceState(null, '', window.location.pathname);
        }
      }

      // 3. Process extracted fragment token or reject disallowed query token
      if (extractedFragmentToken) {
        setTokenInput(extractedFragmentToken);
        handleVerifyLink(extractedFragmentToken);
      } else if (hasDisallowedQueryToken) {
        // Query token is rejected: never extracted, never sent to backend
        setErrorMessage(
          'Registration link rejected: Passing registration tokens via URL query parameters (?token=...) is strictly prohibited for security. Please use the secure fragment link (#token=...) from your invitation email or contact the festival administrator to request a newly issued link.'
        );
      }
    };

    processFragmentToken();
    window.addEventListener('hashchange', processFragmentToken);
    return () => {
      window.removeEventListener('hashchange', processFragmentToken);
    };
  }, [searchParams]);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  const handleVerifyLink = async (tokenToVerify?: string) => {
    const rawToken = (tokenToVerify || tokenInput).trim();
    if (!rawToken) {
      setErrorMessage('A valid registration link is required to access the institution portal.');
      return;
    }

    try {
      setIsVerifyingLink(true);
      setErrorMessage(null);
      const res = await axiosInstance.post('/institutions/portal/verify-link', {
        token: rawToken,
      });

      if (res.data?.success && res.data?.data) {
        setLinkInfo(res.data.data);
      } else {
        setErrorMessage('Failed to verify registration link.');
      }
    } catch (err: any) {
      setLinkInfo(null);
      setErrorMessage(
        err.response?.data?.message || 'Invalid, revoked, or expired registration link.'
      );
    } finally {
      setIsVerifyingLink(false);
    }
  };

  const handleRequestOtp = async () => {
    const rawToken = tokenInput.trim();
    if (!rawToken) return;

    try {
      setIsRequestingOtp(true);
      setErrorMessage(null);
      const res = await axiosInstance.post('/institutions/portal/request-otp', {
        token: rawToken,
      });

      if (res.data?.success) {
        const payload = res.data.data || res.data;

        if (!payload?.challengeId) {
          throw new Error('Invalid OTP challenge response received from server.');
        }

        const retry =
          typeof payload.retryAfterSeconds === 'number'
            ? payload.retryAfterSeconds
            : typeof res.data.retryAfterSeconds === 'number'
            ? res.data.retryAfterSeconds
            : 60;

        const masked = payload.maskedEmail || linkInfo?.maskedEmail || 'registered email';

        setOtpInfo({
          challengeId: String(payload.challengeId),
          maskedEmail: masked,
          retryAfterSeconds: retry,
        });
        setResendCooldown(retry);
        setStep('otp');
        setRemainingAttempts(null);
        setIsLocked(false);
        addToast({
          title: 'OTP Sent',
          message: `Verification code sent to ${masked}`,
          type: 'info',
        });
      }
    } catch (err: any) {
      if (err.response?.status === 429) {
        const retry = err.response?.data?.retryAfterSeconds || 60;
        setResendCooldown(retry);
        setErrorMessage(`Please wait ${retry} seconds before requesting a new code.`);
      } else {
        setErrorMessage(
          err.response?.data?.message || err.message || 'Failed to request login code. Please try again.'
        );
      }
    } finally {
      setIsRequestingOtp(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpInfo || !otp.trim()) return;

    try {
      setIsSubmittingOtp(true);
      setErrorMessage(null);
      const res = await axiosInstance.post('/institutions/portal/verify-otp', {
        token: tokenInput.trim(),
        challengeId: otpInfo.challengeId,
        otp: otp.trim(),
      });

      if (res.data?.success) {
        addToast({
          title: 'Authentication Successful',
          message: `Welcome, ${res.data.institution?.name || 'Institution'}`,
          type: 'success',
        });
        await refreshSession();
        router.replace('/institution/dashboard');
      }
    } catch (err: any) {
      const status = err.response?.status;
      const data = err.response?.data;

      if (status === 423) {
        setIsLocked(true);
        setErrorMessage('This verification challenge is locked due to 5 consecutive failed attempts.');
      } else if (status === 401) {
        if (typeof data?.remainingAttempts === 'number') {
          setRemainingAttempts(data.remainingAttempts);
          setErrorMessage(`Invalid OTP. ${data.remainingAttempts} attempts remaining.`);
        } else {
          setErrorMessage(data?.message || 'Invalid or expired OTP code.');
        }
      } else if (status === 409) {
        setErrorMessage('This OTP code has already been consumed. Please request a new code.');
      } else {
        setErrorMessage(data?.message || 'OTP verification failed. Please try again.');
      }
    } finally {
      setIsSubmittingOtp(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0418] text-white relative overflow-hidden flex items-center">
      {/* Refined, studio-grade ambient lighting animations */}
      <style>{`
        @keyframes auroraDriftPrimary {
          0%, 100% {
            transform: translate3d(0, 0, 0) scale(1);
            opacity: 0.72;
          }
          50% {
            transform: translate3d(-18px, 14px, 0) scale(1.06);
            opacity: 1;
          }
        }
        @keyframes auroraDriftSecondary {
          0%, 100% {
            transform: translate3d(0, 0, 0) scale(1);
            opacity: 0.5;
          }
          50% {
            transform: translate3d(20px, -16px, 0) scale(1.08);
            opacity: 0.85;
          }
        }
        @keyframes ribbonFloatUpper {
          0%, 100% {
            transform: translate3d(0, 0, 0);
            opacity: 0.85;
          }
          50% {
            transform: translate3d(-8px, -10px, 0);
            opacity: 1;
          }
        }
        @keyframes ribbonFloatLower {
          0%, 100% {
            transform: translate3d(0, 0, 0);
            opacity: 0.8;
          }
          50% {
            transform: translate3d(10px, 8px, 0);
            opacity: 1;
          }
        }
        @keyframes softFlare {
          0%, 100% {
            opacity: 0.45;
            transform: scale(0.95);
          }
          50% {
            opacity: 0.85;
            transform: scale(1.12);
          }
        }
        .animate-aurora-primary {
          animation: auroraDriftPrimary 12s ease-in-out infinite;
          will-change: transform, opacity;
        }
        .animate-aurora-secondary {
          animation: auroraDriftSecondary 16s ease-in-out infinite;
          will-change: transform, opacity;
        }
        .animate-ribbon-upper {
          animation: ribbonFloatUpper 11s ease-in-out infinite;
          will-change: transform, opacity;
        }
        .animate-ribbon-lower {
          animation: ribbonFloatLower 14s ease-in-out infinite;
          will-change: transform, opacity;
        }
        .animate-soft-flare {
          transform-origin: 1152px 656px;
          animation: softFlare 8s ease-in-out infinite;
          will-change: transform, opacity;
        }
        @media (prefers-reduced-motion: reduce) {
          .animate-aurora-primary,
          .animate-aurora-secondary,
          .animate-ribbon-upper,
          .animate-ribbon-lower,
          .animate-soft-flare {
            animation: none;
          }
        }
      `}</style>

      {/* Deep Purple Radial & Flowing Light Background matching reference */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 80% 70% at 15% 15%, rgba(76, 29, 149, 0.34) 0%, rgba(19, 7, 42, 0.94) 48%, #090314 100%)',
          }}
        />
        <div className="absolute -top-28 left-[12%] w-[480px] h-[320px] bg-purple-700/20 blur-[130px] rounded-full" />
        <div className="animate-aurora-primary absolute bottom-[-80px] right-[8%] w-[580px] h-[420px] bg-fuchsia-600/20 blur-[140px] rounded-full" />
        <div className="animate-aurora-secondary absolute top-[18%] right-[-4%] w-[420px] h-[360px] bg-violet-500/15 blur-[130px] rounded-full" />

        {/* Flowing luminous purple curves (right side) */}
        <svg
          className="absolute inset-0 w-full h-full"
          viewBox="0 0 1440 800"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <linearGradient id="glowCurveUpper" x1="880" y1="780" x2="1440" y2="140" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#6D28D9" stopOpacity="0" />
              <stop offset="35%" stopColor="#9333EA" stopOpacity="0.65" />
              <stop offset="65%" stopColor="#D946EF" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#7E22CE" stopOpacity="0.15" />
            </linearGradient>
            <linearGradient id="glowCurveLower" x1="680" y1="790" x2="1440" y2="490" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#5B21B6" stopOpacity="0" />
              <stop offset="45%" stopColor="#A855F7" stopOpacity="0.7" />
              <stop offset="72%" stopColor="#F5D0FE" stopOpacity="1" />
              <stop offset="100%" stopColor="#9333EA" stopOpacity="0.2" />
            </linearGradient>
            <filter id="neonGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="8" result="blur1" />
              <feGaussianBlur stdDeviation="2" result="blur2" />
              <feMerge>
                <feMergeNode in="blur1" />
                <feMergeNode in="blur2" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <radialGradient id="flareGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#F5D0FE" stopOpacity="0.95" />
              <stop offset="35%" stopColor="#C084FC" stopOpacity="0.5" />
              <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Upper sweeping silk ribbon */}
          <path
            className="animate-ribbon-upper"
            d="M 880 790 C 990 520, 1110 270, 1460 155"
            stroke="url(#glowCurveUpper)"
            strokeWidth="2.5"
            filter="url(#neonGlow)"
          />

          {/* Lower sweeping silk ribbon */}
          <path
            className="animate-ribbon-lower"
            d="M 730 790 C 970 725, 1190 620, 1460 475"
            stroke="url(#glowCurveLower)"
            strokeWidth="2.5"
            filter="url(#neonGlow)"
          />

          {/* Soft secondary ribbon */}
          <path
            className="animate-ribbon-upper"
            d="M 920 800 C 1100 715, 1270 670, 1460 650"
            stroke="url(#glowCurveUpper)"
            strokeWidth="1.5"
            opacity="0.45"
          />
          {/* Gentle breathing highlight flare at curve intersection */}
          <circle className="animate-soft-flare" cx="1152" cy="656" r="32" fill="url(#flareGlow)" />
        </svg>
      </div>

      {/* Main Content Container */}
      <div className="relative z-10 w-full max-w-[1160px] mx-auto px-6 sm:px-10 lg:px-14 py-12 sm:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
          {/* LEFT COLUMN: Authentication & Institution Info */}
          <div className="lg:col-span-6 space-y-6 max-w-[490px]">
            {/* Header */}
            <div className="space-y-3">
              <h1 className="text-3xl sm:text-5xl font-black tracking-tight uppercase leading-none">
                <span className="text-white">AL MAVAHIB </span>
                <span className="bg-gradient-to-r from-purple-400 to-fuchsia-400 bg-clip-text text-transparent">
                  2K26
                </span>
              </h1>
              <h2 className="text-2xl sm:text-3xl font-bold text-white/95 tracking-tight leading-tight">
                Welcome Back
              </h2>
              <p className="text-sm sm:text-[15px] text-[#D2CAE6]/85 font-normal">
                Access your institution dashboard and manage stage entries.
              </p>
            </div>

            {/* Sleek Horizontal Gradient Divider */}
            <div
              className="h-[2px] w-full max-w-[430px] rounded-full"
              style={{
                background:
                  'linear-gradient(90deg, #C084FC 0%, #9333EA 22%, rgba(147, 51, 234, 0.25) 55%, rgba(147, 51, 234, 0) 100%)',
              }}
            />

            {/* Error Alert */}
            {errorMessage && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3">
                <AlertCircle size={17} className="text-rose-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-rose-200/95 leading-relaxed font-medium">
                  {errorMessage}
                </p>
              </div>
            )}

            {step === 'token' ? (
              <div className="space-y-7 pt-1">
                {isVerifyingLink ? (
                  <div className="relative pl-5 py-4 flex items-center gap-3">
                    <div
                      className="absolute left-0 top-0 bottom-0 w-[1.5px]"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(255,255,255,0.85) 0%, rgba(168,85,247,0.6) 65%, rgba(168,85,247,0) 100%)',
                      }}
                    />
                    <div className="w-5 h-5 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
                    <span className="text-sm text-purple-100/80 font-medium">
                      Verifying institution access link...
                    </span>
                  </div>
                ) : linkInfo ? (
                  <>
                    {/* Verified Institution Block with Gradient Vertical Line */}
                    <div className="relative pl-5 py-1 space-y-4">
                      <div
                        className="absolute left-0 top-0 bottom-0 w-[1.5px]"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(255,255,255,0.9) 0%, rgba(168,85,247,0.65) 60%, rgba(168,85,247,0) 100%)',
                        }}
                      />

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
                          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/90">
                            Verified Institution
                          </span>
                        </div>
                        <div className="text-3xl sm:text-[38px] font-extrabold text-white tracking-tight leading-tight">
                          {linkInfo.code}
                        </div>
                        <div className="text-sm sm:text-[15px] font-medium text-white/90">
                          {linkInfo.name}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#D2CAE6]/85 pt-1">
                        <div className="flex items-center gap-2">
                          <Mail size={14} className="text-purple-300" />
                          <span>{linkInfo.maskedEmail}</span>
                        </div>
                        <span className="hidden sm:inline text-white/25">|</span>
                        <div className="flex items-center gap-2">
                          <Calendar size={14} className="text-purple-300" />
                          <span>
                            Valid until{' '}
                            {new Date(linkInfo.tokenExpiresAt).toLocaleDateString('en-GB')}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Dominant Primary Action */}
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={handleRequestOtp}
                        disabled={isRequestingOtp}
                        className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-xl bg-gradient-to-r from-[#4F46E5] via-[#7C3AED] to-[#B05BF5] hover:brightness-110 text-white text-sm font-semibold shadow-[0_10px_32px_rgba(139,92,246,0.45)] transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {isRequestingOtp ? (
                          <>
                            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>Sending Login Code...</span>
                          </>
                        ) : (
                          <>
                            <span>Send Login Code (OTP)</span>
                            <ArrowRight size={16} />
                          </>
                        )}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="relative pl-5 py-1 space-y-2">
                    <div
                      className="absolute left-0 top-0 bottom-0 w-[1.5px]"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(255,255,255,0.7) 0%, rgba(168,85,247,0.4) 70%, rgba(168,85,247,0) 100%)',
                      }}
                    />
                    <p className="text-base font-semibold text-white">
                      Invitation Link Required
                    </p>
                    <p className="text-xs sm:text-sm text-[#D2CAE6]/70 leading-relaxed">
                      Please open the secure registration link issued to your institution by the festival administration to sign in.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-5 max-w-md pt-1">
                {linkInfo && (
                  <div className="relative pl-4 py-1">
                    <div
                      className="absolute left-0 top-0 bottom-0 w-[1.5px]"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(255,255,255,0.85) 0%, rgba(168,85,247,0.5) 75%, rgba(168,85,247,0) 100%)',
                      }}
                    />
                    <div className="text-lg font-bold text-white">{linkInfo.code}</div>
                    <div className="text-xs text-[#D2CAE6]/80">{linkInfo.name}</div>
                  </div>
                )}

                <div className="space-y-1">
                  <p className="text-xs text-[#D2CAE6]/80">
                    Enter the 6-digit verification code sent to
                  </p>
                  <p className="text-xs font-mono font-semibold text-purple-300">
                    {otpInfo?.maskedEmail}
                  </p>
                </div>

                <div>
                  <label className="sr-only" htmlFor="institution-otp-input">
                    Six-Digit Security Code
                  </label>
                  <input
                    id="institution-otp-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                    disabled={isLocked || isSubmittingOtp}
                    autoFocus
                    placeholder="000000"
                    className="w-full text-center text-2xl tracking-[0.45em] font-mono py-3.5 rounded-xl bg-[#150B29]/90 border border-purple-300/25 text-white placeholder:text-purple-200/20 focus:outline-none focus:border-purple-400 focus:ring-1 focus:ring-purple-400 font-bold transition-colors"
                  />

                  {remainingAttempts !== null && remainingAttempts > 0 && (
                    <p className="text-xs text-amber-400 text-center mt-2.5 font-medium">
                      {remainingAttempts} attempt{remainingAttempts === 1 ? '' : 's'} remaining before lockout
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingOtp || otp.length !== 6 || isLocked}
                  className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#4F46E5] via-[#7C3AED] to-[#B05BF5] hover:brightness-110 text-white text-sm font-semibold shadow-[0_10px_32px_rgba(139,92,246,0.45)] transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSubmittingOtp ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Verifying Code...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck size={17} />
                      <span>Verify & Sign In</span>
                    </>
                  )}
                </button>

                <div className="pt-1 flex items-center justify-between text-xs text-[#D2CAE6]/70">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('token');
                      setOtp('');
                      setErrorMessage(null);
                    }}
                    className="hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <ArrowLeft size={13} />
                    <span>Back</span>
                  </button>

                  {resendCooldown > 0 ? (
                    <span className="text-purple-200/45 flex items-center gap-1.5 font-mono text-[11px]">
                      <Clock size={12} />
                      Resend in {resendCooldown}s
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={handleRequestOtp}
                      disabled={isRequestingOtp || isLocked}
                      className="text-purple-300 hover:text-purple-200 font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw size={12} className={isRequestingOtp ? 'animate-spin' : ''} />
                      <span>Resend Code</span>
                    </button>
                  )}
                </div>
              </form>
            )}

            {/* Footer Application Link & Security Indicator */}
            <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#D2CAE6]/80">
              <Link
                href="/institution/apply"
                className="inline-flex items-center gap-1.5 hover:text-white transition-colors"
              >
                <span>New institution? Apply now</span>
                <ExternalLink size={13} className="text-purple-300" />
              </Link>
              <span className="text-white/25">|</span>
              <div className="inline-flex items-center gap-1.5 text-[#D2CAE6]/80">
                <Lock size={13} className="text-purple-300" />
                <span>TLS 1.3 Secured</span>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Festival Highlights */}
          <div className="lg:col-span-6 flex items-center justify-start lg:justify-center lg:pt-20">
            <div className="flex items-center gap-8 sm:gap-12">
              <div className="text-center">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/85 mb-1">
                  Total Participants
                </p>
                <div className="text-4xl sm:text-[46px] font-extrabold text-white tracking-tight leading-none tabular-nums">
                  {targetStats ? displayStats.participants.toLocaleString() : '—'}
                </div>
                <svg className="mx-auto mt-2 w-28 h-3 overflow-visible" viewBox="0 0 112 12" fill="none">
                  <defs>
                    <linearGradient id="statArc1" x1="0" y1="6" x2="112" y2="6" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#9333EA" stopOpacity="0" />
                      <stop offset="50%" stopColor="#E9D5FF" stopOpacity="0.95" />
                      <stop offset="100%" stopColor="#9333EA" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M 4 9 Q 56 -1 108 9"
                    stroke="url(#statArc1)"
                    strokeWidth="2"
                    filter="url(#neonGlow)"
                  />
                </svg>
              </div>

              <div className="w-px h-20 bg-white/15" />

              <div className="text-center">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/85 mb-1">
                  Teams
                </p>
                <div className="text-4xl sm:text-[46px] font-extrabold text-white tracking-tight leading-none tabular-nums">
                  {targetStats ? String(displayStats.teams).padStart(2, '0') : '—'}
                </div>
                <svg className="mx-auto mt-2 w-24 h-3 overflow-visible" viewBox="0 0 96 12" fill="none">
                  <defs>
                    <linearGradient id="statArc2" x1="0" y1="6" x2="96" y2="6" gradientUnits="userSpaceOnUse">
                      <stop offset="0%" stopColor="#9333EA" stopOpacity="0" />
                      <stop offset="50%" stopColor="#E9D5FF" stopOpacity="0.95" />
                      <stop offset="100%" stopColor="#9333EA" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M 4 9 Q 48 -1 92 9"
                    stroke="url(#statArc2)"
                    strokeWidth="2"
                    filter="url(#neonGlow)"
                  />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function InstitutionLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0D071B] text-white flex items-center justify-center">
          <div className="flex items-center gap-3 text-sm text-purple-200/70">
            <div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
            <span>Loading Institution Portal...</span>
          </div>
        </div>
      }
    >
      <InstitutionLoginContent />
    </Suspense>
  );
}
