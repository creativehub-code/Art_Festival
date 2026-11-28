'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function ApplyRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/institution/apply');
  }, [router]);

  return (
    <div className="min-h-screen bg-[#080A12] text-white flex items-center justify-center">
      <div className="flex items-center gap-3 text-sm text-gray-400">
        <div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
        <span>Redirecting to Institution Application...</span>
      </div>
    </div>
  );
}
