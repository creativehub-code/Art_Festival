'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ShieldAlert, ArrowRight, HelpCircle } from 'lucide-react';

export default function RegisterRedirectPage() {
  const router = useRouter();
  const [rejectedQuery, setRejectedQuery] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 1. Extract strictly from URL fragment (#token=...)
    let fragmentToken = '';
    if (window.location.hash) {
      const match =
        window.location.hash.match(/token=([a-f0-9]{64})/i) ||
        window.location.hash.match(/token=([^\s&]+)/i);
      if (match) fragmentToken = match[1];
    }

    if (fragmentToken) {
      // Immediate fragment-based redirect only; never forward query parameters
      window.location.replace(`/institution/login#token=${encodeURIComponent(fragmentToken)}`);
      return;
    }

    const hasQueryToken = Boolean(
      window.location.search && window.location.search.toLowerCase().includes('token=')
    );

    const wasAlreadyRejected = Boolean((window as any).__insecureQueryRejected);

    if (hasQueryToken || wasAlreadyRejected) {
      (window as any).__insecureQueryRejected = true;
      setRejectedQuery(true);

      // Immediately sanitize browser address bar so query token is never retained in URL
      if (window.history && window.history.replaceState && window.location.search) {
        window.history.replaceState(null, '', window.location.pathname);
      }
      return;
    }

    // Default: no token at all -> redirect to login
    router.replace('/institution/login');
  }, [router]);

  if (rejectedQuery) {
    return (
      <div className="min-h-screen bg-[#080A12] flex items-center justify-center p-4">
        {/* Glow effects */}
        <div className="fixed inset-0 overflow-hidden pointer-events-none">
          <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[500px] h-[300px] bg-rose-600/10 blur-[120px] rounded-full" />
        </div>

        <div className="w-full max-w-md relative z-10">
          <div className="bg-[#0D0F1E] border border-rose-500/30 rounded-2xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl text-center space-y-5">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 mx-auto">
              <ShieldAlert size={28} />
            </div>

            <div className="space-y-2">
              <h1 className="text-xl font-bold text-white tracking-tight">
                Insecure Registration Link Rejected
              </h1>
              <p className="text-xs text-rose-300/90 leading-relaxed font-medium">
                Registration tokens supplied via URL query parameters (<code className="font-mono text-rose-200">?token=...</code>) are blocked for festival security.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-black/40 border border-white/10 text-left text-xs text-gray-400 space-y-2 leading-relaxed">
              <div className="flex items-center gap-1.5 text-gray-300 font-semibold">
                <HelpCircle size={14} className="text-purple-400" />
                <span>How to access your portal:</span>
              </div>
              <p>
                • Check your approval email for the approved registration link containing a URL fragment (<code className="font-mono text-purple-300">#token=...</code>).
              </p>
              <p>
                • If your link was copied incorrectly or expired, please contact the festival administrator to request a newly issued link.
              </p>
            </div>

            <div className="space-y-2.5 pt-2">
              <Link
                href="/institution/login"
                onClick={() => {
                  if (typeof window !== 'undefined') {
                    delete (window as any).__insecureQueryRejected;
                  }
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-lg shadow-purple-500/25"
              >
                <span>Go to Institution Portal Login</span>
                <ArrowRight size={14} />
              </Link>
              <Link
                href="/apply"
                className="block text-xs text-gray-500 hover:text-gray-300 transition-colors"
              >
                Need to apply as a new institution?
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#080A12] flex items-center justify-center">
      <div className="flex items-center gap-3 text-sm text-gray-400">
        <div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
        <span>Redirecting to Institution Portal...</span>
      </div>
    </div>
  );
}
