import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getStoredSession } from '../api/client';
import type { AuthSession } from '../types';

interface AuthContextValue {
  session: AuthSession | null;
  isLoading: boolean;
  setSession: (session: AuthSession | null) => void;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSessionState] = useState<AuthSession | null>(() => getStoredSession());
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(getStoredSession()));
  const queryClient = useQueryClient();

  const setSession = useCallback((next: AuthSession | null) => {
    setSessionState(next);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const me = await api.getMe();
      setSessionState(me);
    } catch {
      setSessionState(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (getStoredSession()) {
      void refreshSession();
    } else {
      setIsLoading(false);
    }
  }, [refreshSession]);

  const logout = useCallback(async () => {
    await api.logout();
    setSessionState(null);
    queryClient.clear();
  }, [queryClient]);

  return (
    <AuthContext.Provider value={{ session, isLoading, setSession, refreshSession, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
