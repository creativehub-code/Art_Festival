'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import axiosInstance from '@/lib/axiosInstance';
import {
  Building2,
  User,
  Mail,
  Phone,
  MapPin,
  FileText,
  Send,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  Sparkles,
  KeyRound,
  RefreshCw,
  Clock,
  ShieldCheck,
} from 'lucide-react';

const FORBIDDEN_EMAIL_CHARS = /[\x00-\x1F\x7F\s<>'"\\;,()[\]:]/;
const EMAIL_LOCAL_REGEX = /^[a-zA-Z0-9._%+-]+$/;
const EMAIL_DOMAIN_LABEL_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const EMAIL_TLD_REGEX = /^[a-zA-Z]{2,63}$/;

function isValidStrictEmail(email: string): boolean {
  const normalized = email.trim();
  if (!normalized || normalized.length > 254) return false;
  if (FORBIDDEN_EMAIL_CHARS.test(normalized)) return false;

  const parts = normalized.split('@');
  if (parts.length !== 2) return false;

  const [local, domain] = parts;
  if (!local || local.length > 64) return false;
  if (!domain || domain.length < 3 || domain.length > 253) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!EMAIL_LOCAL_REGEX.test(local)) return false;

  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;

  for (const label of labels) {
    if (!EMAIL_DOMAIN_LABEL_REGEX.test(label)) return false;
  }

  return EMAIL_TLD_REGEX.test(labels[labels.length - 1]);
}

interface OtpChallengeData {
  applicationId: string;
  challengeId: string;
  email: string;
  expiresAt: string;
  resendCooldownUntil: string;
}

export default function InstitutionApplyPage() {
  const [step, setStep] = useState<'form' | 'otp' | 'success'>('form');

  const [formData, setFormData] = useState({
    name: '',
    contactPerson: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: 'Kerala',
    postalCode: '',
    notes: '',
  });

  const [otpData, setOtpData] = useState<OtpChallengeData | null>(null);
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [isExpired, setIsExpired] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [expirySeconds, setExpirySeconds] = useState(0);
  const [submittedApplication, setSubmittedApplication] = useState<any | null>(null);

  // Interval timer for resend cooldown & expiry countdown
  useEffect(() => {
    if (step !== 'otp' || !otpData) return;

    const updateTimers = () => {
      const now = Date.now();
      const cooldownMs = new Date(otpData.resendCooldownUntil).getTime() - now;
      const expiryMs = new Date(otpData.expiresAt).getTime() - now;

      const remainingCooldown = Math.max(0, Math.ceil(cooldownMs / 1000));
      const remainingExpiry = Math.max(0, Math.ceil(expiryMs / 1000));

      setCooldownSeconds(remainingCooldown);
      setExpirySeconds(remainingExpiry);

      if (remainingExpiry === 0) {
        setIsExpired(true);
      }
    };

    updateTimers();
    const interval = setInterval(updateTimers, 1000);
    return () => clearInterval(interval);
  }, [step, otpData]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (errorMessage) setErrorMessage(null);
  };

  // Step 1: Submit application details and request OTP
  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Validation
    if (!formData.name.trim()) {
      setErrorMessage('Institution name is required');
      return;
    }
    if (!formData.contactPerson.trim()) {
      setErrorMessage('Contact person name is required');
      return;
    }
    if (!formData.email.trim() || !isValidStrictEmail(formData.email)) {
      setErrorMessage('Please enter a valid official email address');
      return;
    }
    if (!formData.phone.trim() || formData.phone.trim().length < 7) {
      setErrorMessage('Please enter a valid contact phone number (minimum 7 digits)');
      return;
    }
    if (!formData.address.trim()) {
      setErrorMessage('Address is required');
      return;
    }
    if (!formData.city.trim()) {
      setErrorMessage('City is required');
      return;
    }

    setLoading(true);

    try {
      const res = await axiosInstance.post('/institutions/apply/request-otp', {
        name: formData.name.trim(),
        contactPerson: formData.contactPerson.trim(),
        email: formData.email.trim().toLowerCase(),
        phone: formData.phone.trim(),
        address: formData.address.trim(),
        city: formData.city.trim(),
        state: formData.state.trim() || 'Kerala',
        postalCode: formData.postalCode.trim(),
        notes: formData.notes.trim(),
      });

      if (res.data?.success && res.data?.data) {
        setOtpData(res.data.data);
        setOtp('');
        setRemainingAttempts(null);
        setIsLocked(false);
        setIsExpired(false);
        setStep('otp');
      } else {
        throw new Error(res.data?.message || 'Failed to request verification code');
      }
    } catch (err: any) {
      console.error('Request OTP error:', err);
      const msg = err.response?.data?.message || err.message || 'Failed to submit application. Please try again.';
      setErrorMessage(msg);
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Verify OTP
  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpData) return;
    setErrorMessage(null);

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMessage('Please enter the 6-digit verification code sent to your email.');
      return;
    }

    setLoading(true);

    try {
      const res = await axiosInstance.post('/institutions/apply/verify-otp', {
        applicationId: otpData.applicationId,
        challengeId: otpData.challengeId,
        email: otpData.email,
        otp: cleanOtp,
      });

      if (res.data?.success && res.data?.data) {
        setSubmittedApplication(res.data.data);
        setStep('success');
      } else {
        throw new Error(res.data?.message || 'Verification failed');
      }
    } catch (err: any) {
      console.error('Verification error:', err);
      const status = err.response?.status;
      const data = err.response?.data;
      const msg = data?.message || err.message || 'Failed to verify code.';

      if (status === 423) {
        setIsLocked(true);
        setErrorMessage(msg || 'Too many failed verification attempts. Please request a new verification code.');
      } else if (status === 401) {
        if (typeof data?.remainingAttempts === 'number') {
          setRemainingAttempts(data.remainingAttempts);
        }
        if (msg.toLowerCase().includes('expired')) {
          setIsExpired(true);
        }
        setErrorMessage(msg);
      } else {
        setErrorMessage(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Resend OTP
  const handleResendOtp = async () => {
    if (!otpData || cooldownSeconds > 0 || resending) return;
    setErrorMessage(null);
    setResending(true);

    try {
      const res = await axiosInstance.post('/institutions/apply/request-otp', {
        name: formData.name.trim(),
        contactPerson: formData.contactPerson.trim(),
        email: formData.email.trim().toLowerCase(),
        phone: formData.phone.trim(),
        address: formData.address.trim(),
        city: formData.city.trim(),
        state: formData.state.trim() || 'Kerala',
        postalCode: formData.postalCode.trim(),
        notes: formData.notes.trim(),
      });

      if (res.data?.success && res.data?.data) {
        setOtpData(res.data.data);
        setOtp('');
        setRemainingAttempts(null);
        setIsLocked(false);
        setIsExpired(false);
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Failed to resend verification code.';
      setErrorMessage(msg);
    } finally {
      setResending(false);
    }
  };

  const handleReset = () => {
    setSubmittedApplication(null);
    setOtpData(null);
    setOtp('');
    setFormData({
      name: '',
      contactPerson: '',
      email: '',
      phone: '',
      address: '',
      city: '',
      state: 'Kerala',
      postalCode: '',
      notes: '',
    });
    setErrorMessage(null);
    setRemainingAttempts(null);
    setIsLocked(false);
    setIsExpired(false);
    setStep('form');
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const currentStepNumber = step === 'form' ? 1 : step === 'otp' ? 2 : 3;

  const underlineFieldClass =
    'w-full bg-transparent border-0 focus:outline-none py-2 text-sm text-white placeholder:text-gray-500/70 transition-colors';

  const gradientLine = (
    <div
      className="h-[1.5px] w-full rounded-full transition-all duration-300 group-focus-within:h-[2px] group-focus-within:brightness-125"
      style={{
        background:
          'linear-gradient(90deg, rgba(168,85,247,0.45) 0%, rgba(245,208,254,0.95) 36%, rgba(192,132,252,0.55) 68%, rgba(255,255,255,0.75) 100%)',
        boxShadow: '0 0 10px rgba(192,132,252,0.32)',
      }}
    />
  );

  return (
    <div
      className="min-h-screen text-white font-sans relative overflow-hidden flex flex-col justify-between selection:bg-purple-500/30"
      style={{
        background:
          'radial-gradient(ellipse 65% 55% at 54% 8%, rgba(91, 33, 182, 0.32), transparent 65%), radial-gradient(ellipse 55% 50% at 12% 92%, rgba(126, 34, 206, 0.36), transparent 65%), radial-gradient(ellipse 45% 40% at 74% 96%, rgba(139, 92, 246, 0.25), transparent 65%), linear-gradient(155deg, #06010f 0%, #100422 50%, #070211 100%)',
      }}
    >
      {/* Professional Bottom-Left Animated Lighting Wave */}
      <style jsx>{`
        @keyframes leftWaveDrift {
          0%, 100% {
            transform: translate3d(0px, 0px, 0) scale(1);
          }
          50% {
            transform: translate3d(10px, -7px, 0) scale(1.02);
          }
        }
        @keyframes ribbonAFloat {
          0%, 100% {
            transform: translate3d(0px, 0px, 0) skewY(0deg);
          }
          50% {
            transform: translate3d(4px, -5px, 0) skewY(-0.5deg);
          }
        }
        @keyframes ribbonBFloat {
          0%, 100% {
            transform: translate3d(0px, 0px, 0) skewX(0deg);
          }
          50% {
            transform: translate3d(-4px, 4px, 0) skewX(0.6deg);
          }
        }
        @keyframes silkLightFlow {
          0% {
            stroke-dashoffset: 680;
            opacity: 0.15;
          }
          45% {
            opacity: 0.95;
          }
          100% {
            stroke-dashoffset: -120;
            opacity: 0.15;
          }
        }
        @keyframes pinchCorePulse {
          0%, 100% {
            opacity: 0.55;
            transform: scale(0.92);
          }
          50% {
            opacity: 0.92;
            transform: scale(1.12);
          }
        }
        @keyframes leftWavePulse {
          0%, 100% {
            opacity: 0.84;
            filter: drop-shadow(0 0 20px rgba(216, 180, 254, 0.5));
          }
          50% {
            opacity: 1;
            filter: drop-shadow(0 0 38px rgba(232, 121, 249, 0.85));
          }
        }
        @keyframes leftBloomBreath {
          0%, 100% {
            opacity: 0.5;
            transform: scale(0.96);
          }
          50% {
            opacity: 0.82;
            transform: scale(1.06);
          }
        }
        .apply-wave-drift {
          animation: leftWaveDrift 12s ease-in-out infinite;
          transform-origin: bottom left;
        }
        .apply-wave-pulse {
          animation: leftWavePulse 6s ease-in-out infinite;
        }
        .apply-ribbon-a {
          animation: ribbonAFloat 9s ease-in-out infinite;
          transform-origin: 162px 222px;
        }
        .apply-ribbon-b {
          animation: ribbonBFloat 11s ease-in-out infinite;
          transform-origin: 162px 222px;
        }
        .apply-silk-flow-a {
          stroke-dasharray: 150 650;
          animation: silkLightFlow 5.8s cubic-bezier(0.4, 0, 0.2, 1) infinite;
        }
        .apply-silk-flow-b {
          stroke-dasharray: 120 680;
          animation: silkLightFlow 6.8s cubic-bezier(0.4, 0, 0.2, 1) infinite;
          animation-delay: -2.4s;
        }
        .apply-pinch-core {
          animation: pinchCorePulse 5.5s ease-in-out infinite;
          transform-origin: 162px 222px;
        }
        .apply-bloom-breath {
          animation: leftBloomBreath 7.5s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .apply-wave-drift,
          .apply-wave-pulse,
          .apply-ribbon-a,
          .apply-ribbon-b,
          .apply-silk-flow-a,
          .apply-silk-flow-b,
          .apply-pinch-core,
          .apply-bloom-breath {
            animation: none !important;
          }
        }
      `}</style>

      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {/* Bottom-left intense radial ambient bloom */}
        <div
          className="apply-bloom-breath absolute -bottom-28 -left-24 w-[520px] h-[380px] rounded-full blur-[110px]"
          style={{
            background:
              'radial-gradient(circle, rgba(168,85,247,0.72) 0%, rgba(109,40,217,0.42) 48%, transparent 76%)',
          }}
        />
        {/* Bottom-center-left & bottom-right soft purple blooms matching photo */}
        <div
          className="apply-bloom-breath absolute -bottom-24 left-[32%] w-[360px] h-[220px] rounded-full blur-[100px]"
          style={{
            animationDelay: '-2.5s',
            background:
              'radial-gradient(circle, rgba(147,51,234,0.42) 0%, transparent 72%)',
          }}
        />
        <div
          className="apply-bloom-breath absolute -bottom-24 right-[18%] w-[380px] h-[220px] rounded-full blur-[110px]"
          style={{
            animationDelay: '-4.8s',
            background:
              'radial-gradient(circle, rgba(168,85,247,0.38) 0%, transparent 72%)',
          }}
        />

        {/* Animated bottom-left glowing silk ribbon wave (exact geometry from reference photo) */}
        <svg
          className="apply-wave-drift apply-wave-pulse mix-blend-screen absolute bottom-0 left-0 w-[520px] sm:w-[620px] h-[300px] sm:h-[360px]"
          viewBox="0 0 620 360"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <filter id="silkGlowFilter" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="7" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="pinchHotspot" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="14" />
            </filter>
            <linearGradient id="ribbonAGrad" x1="0%" y1="15%" x2="82%" y2="95%">
              <stop offset="0%" stopColor="#A855F7" stopOpacity="0.9" />
              <stop offset="36%" stopColor="#FFFFFF" stopOpacity="1" />
              <stop offset="56%" stopColor="#E879F9" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#6B21A8" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ribbonBGrad" x1="0%" y1="80%" x2="72%" y2="70%">
              <stop offset="0%" stopColor="#7E22CE" stopOpacity="0.25" />
              <stop offset="32%" stopColor="#F5D0FE" stopOpacity="0.95" />
              <stop offset="48%" stopColor="#FFFFFF" stopOpacity="1" />
              <stop offset="72%" stopColor="#C084FC" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#581C87" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="leftPocketFill" x1="0%" y1="45%" x2="75%" y2="75%">
              <stop offset="0%" stopColor="#9333EA" stopOpacity="0.58" />
              <stop offset="55%" stopColor="#C084FC" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#3B0764" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="lowerFoldFill" x1="15%" y1="55%" x2="75%" y2="95%">
              <stop offset="0%" stopColor="#A855F7" stopOpacity="0.45" />
              <stop offset="45%" stopColor="#7E22CE" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#1E053B" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Left luminous pocket between Ribbon A & Ribbon B */}
          <path
            d="M-10 108 C 52 122, 108 175, 162 222 C 110 218, 48 250, -10 302 Z"
            fill="url(#leftPocketFill)"
          />

          {/* Lower silk fold fanning rightwards */}
          <path
            d="M-10 302 C 48 250, 110 218, 162 222 C 218 228, 255 232, 365 292 L 455 365 L -10 365 Z"
            fill="url(#lowerFoldFill)"
          />

          {/* Soft ambient glow at the exact crossing pinch point */}
          <ellipse
            className="apply-pinch-core"
            cx="162"
            cy="222"
            rx="48"
            ry="30"
            fill="#F5D0FE"
            filter="url(#pinchHotspot)"
          />

          {/* Ribbon A: steep diagonal from upper-left through pinch point to bottom */}
          <g className="apply-ribbon-a">
            <path
              d="M-10 108 C 54 122, 108 175, 162 222 C 228 278, 315 322, 462 362"
              stroke="url(#ribbonAGrad)"
              strokeWidth="3.6"
              strokeLinecap="round"
              filter="url(#silkGlowFilter)"
            />
            <path
              className="apply-silk-flow-a"
              d="M-10 108 C 54 122, 108 175, 162 222 C 228 278, 315 322, 462 362"
              stroke="#FFFFFF"
              strokeWidth="2.4"
              strokeLinecap="round"
              filter="url(#silkGlowFilter)"
            />
          </g>

          {/* Ribbon B: lower-left rising through pinch point into soft right-hand arch */}
          <g className="apply-ribbon-b">
            <path
              d="M-10 302 C 48 250, 110 216, 162 222 C 214 228, 258 226, 365 292"
              stroke="url(#ribbonBGrad)"
              strokeWidth="2.8"
              strokeLinecap="round"
              filter="url(#silkGlowFilter)"
            />
            <path
              className="apply-silk-flow-b"
              d="M-10 302 C 48 250, 110 216, 162 222 C 214 228, 258 226, 365 292"
              stroke="#F5D0FE"
              strokeWidth="2"
              strokeLinecap="round"
              filter="url(#silkGlowFilter)"
            />
          </g>

          {/* Secondary subtle inner fold line */}
          <path
            d="M-10 142 C 50 156, 104 190, 162 222 C 220 256, 285 288, 388 338"
            stroke="url(#ribbonAGrad)"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.55"
          />
        </svg>
      </div>

      {/* Main Content Container */}
      <main className="relative z-10 w-full max-w-6xl mx-auto px-6 sm:px-10 py-10 lg:py-14 flex-1 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* LEFT COLUMN: Branding & Hero Typography */}
          <div className={`lg:col-span-4 space-y-6 pt-2 ${step === 'success' ? 'lg:pt-20' : 'lg:pt-16'}`}>
            <div>
              <Link href="/" className="inline-block group">
                <div className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                  AL MAVAHIB <span className="text-fuchsia-400">2K26</span>
                </div>
                <div className="text-[11px] font-semibold tracking-[0.22em] text-gray-400 uppercase mt-0.5 group-hover:text-gray-300 transition-colors">
                  INSTITUTION PORTAL
                </div>
              </Link>
            </div>

            {step === 'success' ? (
              <div>
                <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-medium text-gray-200 bg-white/[0.04] border border-purple-400/35 shadow-[0_0_20px_rgba(168,85,247,0.18)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-fuchsia-400 shadow-[0_0_8px_rgba(232,121,249,0.9)]" />
                  Institution Registration
                </span>
              </div>
            ) : (
              <>
                <div>
                  <span
                    className="inline-flex items-center px-5 py-2 rounded-full text-xs sm:text-sm font-semibold text-white border border-purple-400/55"
                    style={{
                      background:
                        'linear-gradient(90deg, rgba(126, 34, 206, 0.72) 0%, rgba(168, 85, 247, 0.58) 100%)',
                      boxShadow:
                        '0 0 24px rgba(168, 85, 247, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.35)',
                    }}
                  >
                    Institution Registration
                  </span>
                </div>

                <div className="space-y-3 pt-1">
                  <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight leading-[1.08] text-white">
                    Apply for
                    <br />
                    <span className="bg-gradient-to-r from-white via-purple-200 to-fuchsia-300 bg-clip-text text-transparent">
                      Registration
                    </span>
                  </h1>
                  <p className="text-sm text-gray-300/90 leading-relaxed max-w-xs">
                    Register your institution for AL MAVAHIB 2K26 Art Festival.
                  </p>
                </div>
              </>
            )}
          </div>

          {/* RIGHT COLUMN: 3-Step Stepper & Active Step Form */}
          <div className="lg:col-span-8 space-y-8">
            {/* 3-Step Stepper */}
            <nav aria-label="Registration progress" className="flex flex-wrap items-center gap-3 sm:gap-5">
              {[
                { num: 1, label: 'Institution Details' },
                { num: 2, label: 'Email Verification' },
                { num: 3, label: 'Registration Complete' },
              ].map((item, idx) => {
                const isActive = currentStepNumber === item.num;
                const isCompleted = currentStepNumber > item.num;
                return (
                  <React.Fragment key={item.num}>
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                          isActive
                            ? 'bg-purple-600 text-white shadow-[0_0_16px_rgba(168,85,247,0.75)]'
                            : isCompleted
                              ? 'bg-purple-500/20 border border-purple-400/50 text-purple-300'
                              : 'border border-purple-400/45 text-gray-300'
                        }`}
                      >
                        {isCompleted ? <CheckCircle2 size={14} /> : item.num}
                      </span>
                      <span
                        className={`text-xs sm:text-sm font-medium ${
                          isActive ? 'text-white font-semibold' : isCompleted ? 'text-gray-300' : 'text-gray-300/80'
                        }`}
                      >
                        {item.label}
                      </span>
                    </div>
                    {idx < 2 && (
                      <div className="hidden sm:block flex-1 min-w-[24px] max-w-[64px] h-px bg-purple-400/35" />
                    )}
                  </React.Fragment>
                );
              })}
            </nav>

            {step === 'success' && submittedApplication ? (
              /* Step 3: Success Screen */
              <div className="space-y-6 pt-4">
                <div className="space-y-2.5">
                  <span className="block text-[11px] font-bold uppercase tracking-[0.16em] text-fuchsia-400">
                    Email Verified &amp; Submitted
                  </span>
                  <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                    Thank you for applying!
                  </h2>
                  <p className="text-sm text-gray-300/90 leading-relaxed max-w-xl">
                    Your institution registration for{' '}
                    <strong className="text-white font-semibold">{submittedApplication.name}</strong> has been
                    successfully received and submitted for review. Thank you for participating in{' '}
                    <span className="text-white font-medium">AL MAVAHIB 2K26 Art Festival</span>.
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-xl bg-white/[0.03] border border-purple-400/20 text-gray-300 text-xs sm:text-sm leading-relaxed max-w-xl flex items-center gap-3.5">
                  <div className="w-8 h-8 rounded-full bg-purple-500/15 border border-purple-400/30 flex items-center justify-center text-purple-300 shrink-0 shadow-[0_0_14px_rgba(168,85,247,0.25)]">
                    <Sparkles size={15} />
                  </div>
                  <span>
                    Once our administration reviews and approves your application, your institution will receive its official credentials to access the participant portal.
                  </span>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/15 hover:border-purple-400/40 text-gray-200 hover:text-white text-xs sm:text-sm font-medium transition-all cursor-pointer"
                  >
                    Submit Another Application
                  </button>
                  <Link
                    href="/"
                    className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 via-fuchsia-500 to-pink-500 hover:brightness-110 text-white text-xs sm:text-sm font-semibold shadow-[0_0_24px_rgba(217,70,239,0.45)] transition-all inline-flex items-center gap-2"
                  >
                    <span>Go to Festival Home</span>
                    <span aria-hidden="true">&rarr;</span>
                  </Link>
                </div>
              </div>
            ) : step === 'otp' && otpData ? (
              /* Step 2: OTP Verification Screen */
              <div className="space-y-6 pt-2 max-w-md">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-300">
                    <ShieldCheck size={14} className="text-purple-400" />
                    <span>Email Verification</span>
                  </div>
                  <h2 className="text-2xl font-bold text-white">Enter Verification Code</h2>
                  <p className="text-xs sm:text-sm text-gray-300">
                    We sent a 6-digit verification code to{' '}
                    <strong className="text-white font-mono">{otpData.email}</strong>.
                  </p>
                </div>

                {errorMessage && (
                  <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-red-200 text-xs flex items-start gap-2.5">
                    <AlertCircle size={16} className="shrink-0 text-red-400 mt-0.5" />
                    <div className="flex-1 font-medium">
                      {errorMessage}
                      {remainingAttempts !== null && remainingAttempts > 0 && (
                        <span className="block text-[11px] mt-1 text-red-300">
                          {remainingAttempts} attempt(s) remaining before security lockout.
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <form onSubmit={handleVerifyOtp} className="space-y-6">
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-gray-300 flex items-center justify-between">
                      <span>6-Digit Verification Code</span>
                      {expirySeconds > 0 ? (
                        <span className="flex items-center gap-1 text-[11px] text-purple-300 font-mono">
                          <Clock size={12} />
                          Expires in {formatTime(expirySeconds)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-red-400 font-semibold">Code Expired</span>
                      )}
                    </label>
                    <div className="relative">
                      <KeyRound size={18} className="absolute left-0 top-1/2 -translate-y-1/2 text-purple-300/70" />
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={otp}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                          setOtp(val);
                          if (errorMessage) setErrorMessage(null);
                        }}
                        placeholder="123456"
                        disabled={loading || isLocked}
                        className="w-full bg-transparent border-0 border-b border-purple-400/60 focus:border-fuchsia-300 focus:outline-none pl-8 pr-2 py-2.5 text-white placeholder-gray-600 text-2xl font-mono tracking-[0.35em] font-bold"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setStep('form');
                        setErrorMessage(null);
                      }}
                      className="text-xs text-gray-300 hover:text-white transition-colors cursor-pointer"
                    >
                      &larr; Edit Details
                    </button>

                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={handleResendOtp}
                        disabled={cooldownSeconds > 0 || resending}
                        className="text-xs text-purple-300 hover:text-purple-200 font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw size={12} className={resending ? 'animate-spin' : ''} />
                        <span>
                          {cooldownSeconds > 0 ? `Resend in ${cooldownSeconds}s` : 'Resend Code'}
                        </span>
                      </button>

                      <button
                        type="submit"
                        disabled={loading || otp.length !== 6 || isLocked || isExpired}
                        className="px-6 py-2.5 rounded-full bg-gradient-to-r from-purple-600 via-violet-500 to-fuchsia-500 hover:brightness-110 text-white font-bold text-xs sm:text-sm shadow-[0_0_24px_rgba(168,85,247,0.45)] transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {loading ? 'Verifying...' : 'Verify & Submit →'}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            ) : (
              /* Step 1: Institution Details Form (Exact Layout from Reference Photo) */
              <form onSubmit={handleRequestOtp} className="space-y-6">
                {errorMessage && (
                  <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-red-200 text-xs flex items-start gap-2.5">
                    <AlertCircle size={16} className="shrink-0 text-red-400 mt-0.5" />
                    <div className="flex-1 font-medium">{errorMessage}</div>
                  </div>
                )}

                {/* Section 1: Institution Identity */}
                <div className="space-y-2.5">
                  <h2 className="text-sm font-bold text-white tracking-tight">Institution Identity</h2>
                  <div className="group">
                    <label className="text-[11px] font-medium text-gray-300 block">
                      Institution Name <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      name="name"
                      required
                      maxLength={150}
                      value={formData.name}
                      onChange={handleChange}
                      placeholder=""
                      className={underlineFieldClass}
                    />
                    {gradientLine}
                  </div>
                </div>

                {/* Section 2: Representative Contact */}
                <div className="space-y-2.5">
                  <h2 className="text-sm font-bold text-white tracking-tight">Representative Contact</h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    <div className="group">
                      <label className="text-[11px] font-medium text-gray-300 block">
                        Contact Person <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="text"
                        name="contactPerson"
                        required
                        maxLength={100}
                        value={formData.contactPerson}
                        onChange={handleChange}
                        className={underlineFieldClass}
                      />
                      {gradientLine}
                    </div>
                    <div className="group">
                      <label className="text-[11px] font-medium text-gray-300 block">
                        Official Email <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="email"
                        name="email"
                        required
                        maxLength={254}
                        value={formData.email}
                        onChange={handleChange}
                        className={underlineFieldClass}
                      />
                      {gradientLine}
                    </div>
                    <div className="group">
                      <label className="text-[11px] font-medium text-gray-300 block">
                        Phone Number <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="tel"
                        name="phone"
                        required
                        maxLength={20}
                        value={formData.phone}
                        onChange={handleChange}
                        className={underlineFieldClass}
                      />
                      {gradientLine}
                    </div>
                  </div>
                </div>

                {/* Section 3: Physical Address & Location */}
                <div className="space-y-3">
                  <h2 className="text-sm font-bold text-white tracking-tight">
                    Physical Address &amp; Location
                  </h2>
                  <div className="group">
                    <label className="text-[11px] font-medium text-gray-300 block">
                      Street Address / Campus <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      name="address"
                      required
                      maxLength={500}
                      value={formData.address}
                      onChange={handleChange}
                      className={underlineFieldClass}
                    />
                    {gradientLine}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    <div className="group">
                      <label className="text-[11px] font-medium text-gray-300 block">
                        City / Town <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="text"
                        name="city"
                        required
                        maxLength={100}
                        value={formData.city}
                        onChange={handleChange}
                        className={underlineFieldClass}
                      />
                      {gradientLine}
                    </div>
                    <div className="group">
                      <label className="text-[11px] font-medium text-gray-300 block">
                        State <span className="text-rose-400">*</span>
                      </label>
                      <select
                        name="state"
                        value={formData.state}
                        onChange={handleChange}
                        className={`${underlineFieldClass} cursor-pointer`}
                      >
                        <option value="Kerala" className="bg-[#110424] text-white">Kerala</option>
                        <option value="Karnataka" className="bg-[#110424] text-white">Karnataka</option>
                        <option value="Tamil Nadu" className="bg-[#110424] text-white">Tamil Nadu</option>
                        <option value="Maharashtra" className="bg-[#110424] text-white">Maharashtra</option>
                        <option value="Delhi" className="bg-[#110424] text-white">Delhi</option>
                        <option value="Other" className="bg-[#110424] text-white">Other</option>
                      </select>
                      {gradientLine}
                    </div>
                    <div className="group">
                      <label className="text-[11px] font-medium text-gray-300 block">
                        Postal / PIN Code <span className="text-rose-400">*</span>
                      </label>
                      <input
                        type="text"
                        name="postalCode"
                        maxLength={20}
                        value={formData.postalCode}
                        onChange={handleChange}
                        className={underlineFieldClass}
                      />
                      {gradientLine}
                    </div>
                  </div>
                </div>

                {/* Section 4: Additional Notes */}
                <div className="pt-1 group">
                  <label className="text-xs font-semibold text-white block">
                    Additional Notes ( Optional)
                  </label>
                  <textarea
                    name="notes"
                    rows={2}
                    maxLength={1000}
                    value={formData.notes}
                    onChange={handleChange}
                    className={`${underlineFieldClass} resize-y`}
                  />
                  {gradientLine}
                </div>

                {/* Bottom Action Bar */}
                <div className="pt-3 flex items-center justify-end gap-6">
                  <Link
                    href="/"
                    className="text-xs sm:text-sm font-semibold text-gray-200 hover:text-white transition-colors"
                  >
                    Cancel
                  </Link>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-6 py-3 rounded-full bg-gradient-to-r from-purple-600 via-violet-500 to-fuchsia-500 hover:brightness-110 text-white font-bold text-xs sm:text-sm shadow-[0_0_26px_rgba(168,85,247,0.48)] transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      <span>Continue to Email Verification &rarr;</span>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
