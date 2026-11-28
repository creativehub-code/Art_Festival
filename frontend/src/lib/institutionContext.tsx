'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import axiosInstance from '@/lib/axiosInstance';

export interface InstitutionProfile {
  _id: string;
  name: string;
  code: string;
  email: string;
  contactPerson: string;
  phone: string;
  address: string;
  city: string;
  state?: string;
  postalCode?: string;
  defaultTeamId?: {
    _id: string;
    name: string;
    code?: string;
  } | string;
}

export interface InstitutionSessionInfo {
  id: string;
  expiresAt: string;
  lastActivityAt?: string;
  createdAt?: string;
}

interface InstitutionContextType {
  institution: InstitutionProfile | null;
  session: InstitutionSessionInfo | null;
  isLoading: boolean;
  error: string | null;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
}

const InstitutionContext = createContext<InstitutionContextType | undefined>(undefined);

export function InstitutionProvider({ children }: { children: React.ReactNode }) {
  const [institution, setInstitution] = useState<InstitutionProfile | null>(null);
  const [session, setSession] = useState<InstitutionSessionInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const router = useRouter();
  const pathname = usePathname();

  const isPublicInstitutionRoute =
    pathname === '/institution/login' ||
    pathname === '/institution/apply' ||
    pathname === '/institution/portal' ||
    pathname === '/institution/register';

  const refreshSession = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await axiosInstance.get('/institutions/portal/me');
      if (res.data?.success && res.data?.data) {
        setInstitution(res.data.data.institution);
        setSession(res.data.data.session);
      } else {
        setInstitution(null);
        setSession(null);
      }
    } catch (err: any) {
      setInstitution(null);
      setSession(null);
      // Only set error message if not on public routes
      if (!isPublicInstitutionRoute) {
        setError(err.response?.data?.message || 'Session expired or unauthenticated.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [isPublicInstitutionRoute]);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  // Auth protection for non-public institution routes
  useEffect(() => {
    if (!isLoading && !institution && !isPublicInstitutionRoute) {
      router.replace('/institution/login');
    }
  }, [isLoading, institution, isPublicInstitutionRoute, router]);

  const logout = async () => {
    try {
      await axiosInstance.post('/institutions/portal/logout');
    } catch (e) {
      // Ignore logout errors
    } finally {
      setInstitution(null);
      setSession(null);
      router.replace('/institution/login');
    }
  };

  return (
    <InstitutionContext.Provider
      value={{
        institution,
        session,
        isLoading,
        error,
        refreshSession,
        logout,
      }}
    >
      {children}
    </InstitutionContext.Provider>
  );
}

export function useInstitutionSession() {
  const context = useContext(InstitutionContext);
  if (!context) {
    throw new Error('useInstitutionSession must be used within an InstitutionProvider');
  }
  return context;
}
