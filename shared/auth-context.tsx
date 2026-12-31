'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authClient, authErrorText } from '@/shared/auth-client';
import type { UserRole } from '@/shared/types';

type SignedInUser = { id: string; email: string; role: UserRole };

interface AuthContextType {
  user: SignedInUser | null;
  role: UserRole | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** Resolves to true when the account still needs its email confirmed before it can sign in. */
  signUp: (email: string, password: string, role: UserRole) => Promise<boolean>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const SESSION_TIMEOUT_MS = 60 * 60 * 1000;
/** Shared by every tab, so an idle tab can't sign out one that is being used. */
const ACTIVITY_KEY = 'elevatr-last-activity';
const ACTIVITY_EVENTS = ['mousedown', 'keydown', 'scroll', 'touchstart', 'mousemove'] as const;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { data: session, isPending, refetch } = authClient.useSession();
  // Only the first check counts as loading. Later ones run in the background, for example when the
  // tab gets focus again, and must not swap a half-filled form for a spinner.
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (!isPending) setChecked(true);
  }, [isPending]);
  const loading = !checked;
  const user = session?.user ?? null;
  const role = user?.role ?? null;
  const signedIn = !!user;
  const router = useRouter();
  const lastActivityRef = useRef(0);

  const signOut = useCallback(async () => {
    const { error } = await authClient.signOut();
    if (error) console.error('Sign out failed:', error.message);
    // Interview pages work from their link alone, and the candidate may be mid-interview in another tab.
    if (!/^\/(video-)?interview\//.test(window.location.pathname)) router.push('/login');
  }, [router]);

  // Signs the user out after an hour of inactivity. Activity is kept in a ref so that
  // constant mouse movement does not re-render the whole application.
  useEffect(() => {
    if (!signedIn) return;

    const recordActivity = () => {
      lastActivityRef.current = Date.now();
    };
    recordActivity();
    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, recordActivity, { passive: true }));

    const timer = window.setInterval(() => {
      let shared = 0;
      try {
        shared = Number(window.localStorage.getItem(ACTIVITY_KEY)) || 0;
        if (lastActivityRef.current > shared) window.localStorage.setItem(ACTIVITY_KEY, String(lastActivityRef.current));
      } catch {
        // Storage can be blocked. This tab's own activity still counts.
      }
      if (Date.now() - Math.max(shared, lastActivityRef.current) > SESSION_TIMEOUT_MS) void signOut();
    }, 30_000);

    return () => {
      ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, recordActivity));
      window.clearInterval(timer);
    };
  }, [signedIn, signOut]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await authClient.signIn.email({ email, password });
    if (error) throw new Error(authErrorText(error));
    await refetch();
  }, [refetch]);

  const signUp = useCallback(async (email: string, password: string, selectedRole: UserRole) => {
    const { data, error } = await authClient.signUp.email({ email, password, name: email.split('@')[0], role: selectedRole });
    if (error) throw new Error(authErrorText(error));
    // Without a token there is no session yet: the address has to be confirmed first.
    if (!data.token) return true;
    await refetch();
    return false;
  }, [refetch]);

  const value = useMemo(
    () => ({ user, role, loading, signIn, signUp, signOut }),
    [user, role, loading, signIn, signUp, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
