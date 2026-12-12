/* eslint-disable react-refresh/only-export-components */
import { createContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import {
  restoreSession,
  signIn as suiteSignIn,
  signInWithPasskey as suiteSignInWithPasskey,
  signUp as suiteSignUp,
  signOut as suiteSignOut,
  switchOrg as suiteSwitchOrg,
  getStoredToken,
  SESSION_REFRESHED_EVENT,
  type SuiteSession,
  type SuiteMembership,
  type SignUpInput,
} from '../auth/suiteAuth';
import { logLogin, logLogout, logLoginFailed } from '../utils/auditLog';

export interface User {
  /** Station Manager user id. */
  id: string;
  email: string;
  name: string;
  /**
   * The active brigade — 1:1 with the user's current Station Manager
   * organizationId. Named `brigadeId` (this app's own domain vocabulary)
   * throughout the rest of the codebase.
   */
  brigadeId?: string;
  role?: 'owner' | 'admin' | 'viewer';
}

export type AuthMembership = SuiteMembership;

export interface AuthContextType {
  isAuthenticated: boolean;
  user: User | null;
  isLoading: boolean;
  /** Whether the active brigade's Station Manager org grants Fire Santa Run. */
  santaRunEnabled: boolean;
  /**
   * Whether Station Manager reports this user as a platform administrator.
   * Gates the /admin portal. Suite-wide, not brigade-scoped.
   */
  isPlatformAdmin: boolean;
  organizationName: string | null;
  planCode: string | null;
  /** Every StationKit organisation this user belongs to (multi-brigade membership). */
  memberships: AuthMembership[];
  login: (email: string, password: string) => Promise<void>;
  /** Sign in with a passkey — no username needed, the browser's own picker shows every passkey it holds. */
  loginWithPasskey: () => Promise<void>;
  signup: (input: SignUpInput) => Promise<void>;
  logout: () => Promise<void>;
  /** Switch the active brigade for a multi-brigade member; reissues the session. */
  switchBrigade: (organizationId: string) => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | null>(null);

function sessionToUser(session: SuiteSession): User {
  return {
    id: session.userId,
    email: session.email,
    name: session.email,
    brigadeId: session.organizationId,
    role: session.role,
  };
}

/**
 * Authentication context backed by Station Manager (the StationKit suite
 * identity provider) — replaces the previous Microsoft Entra External ID
 * integration.
 *
 * In dev mode (VITE_DEV_MODE=true):
 * - Automatically provides a mock authenticated user
 * - No actual authentication required
 *
 * In production mode:
 * - On load, silently resumes an existing Station Manager sign-in via the
 *   cross-subdomain SSO cookie (no redirect); falls back to a stored token.
 * - `login`/`signup` call Station Manager directly.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const isDevMode = import.meta.env.VITE_DEV_MODE === 'true';
  // Dev mode starts already signed in with a mock identity. Seeding that via
  // lazy initial state (rather than a setState in the effect below) means the
  // first render has the same values the effect used to apply one commit later.
  const [isLoading, setIsLoading] = useState(!isDevMode);
  const [user, setUser] = useState<User | null>(() =>
    isDevMode
      ? {
          id: 'dev-user-1',
          email: 'dev@example.com',
          name: 'Development User',
          brigadeId: import.meta.env.VITE_MOCK_BRIGADE_ID || 'dev-brigade-1',
          role: 'admin',
        }
      : null,
  );
  const [santaRunEnabled, setSantaRunEnabled] = useState(isDevMode);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(isDevMode);
  const [organizationName, setOrganizationName] = useState<string | null>(
    isDevMode ? 'Development Brigade' : null,
  );
  const [planCode, setPlanCode] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<AuthMembership[]>([]);

  const applySession = useCallback((session: SuiteSession) => {
    setUser(sessionToUser(session));
    setSantaRunEnabled(session.santaRunEnabled);
    setIsPlatformAdmin(session.isPlatformAdmin);
    setOrganizationName(session.organizationName ?? null);
    setPlanCode(session.planCode);
    setMemberships(session.memberships);
  }, []);

  const clearSession = useCallback(() => {
    setUser(null);
    setSantaRunEnabled(false);
    setIsPlatformAdmin(false);
    setOrganizationName(null);
    setPlanCode(null);
    setMemberships([]);
  }, []);

  useEffect(() => {
    if (isDevMode) return;

    let cancelled = false;

    // Don't hold the app — including the public, no-login pages — on the
    // loading screen while we wait on Station Manager (a separate origin that
    // can be cold). Give the restore a short budget, then render as anonymous;
    // if a session resolves afterwards it's applied in the background and the
    // UI updates. A visitor with a stored token is probably signed in, so wait
    // a little longer for them before falling back to the anonymous view.
    const softTimeoutMs = getStoredToken() ? 4000 : 1500;
    const softTimer = window.setTimeout(() => {
      if (!cancelled) setIsLoading(false);
    }, softTimeoutMs);

    (async () => {
      try {
        const session = await restoreSession();
        if (cancelled) return;
        if (session) {
          applySession(session);
          logLogin(session.userId, session.email);
        } else {
          clearSession();
        }
      } catch (error) {
        console.error('[Auth] Failed to restore session:', error);
        if (!cancelled) clearSession();
      } finally {
        if (!cancelled) {
          window.clearTimeout(softTimer);
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(softTimer);
    };
  }, [isDevMode, applySession, clearSession]);

  // Pick up any identity/entitlement changes from a background
  // useSessionKeepAlive refresh (src/auth/suiteAuth.ts refreshSession) —
  // least-invasive way to keep this context in sync without a dedicated
  // refresh entry point of its own.
  useEffect(() => {
    if (isDevMode) return;
    const onSessionRefreshed = (event: Event) => {
      const session = (event as CustomEvent<SuiteSession>).detail;
      if (session) applySession(session);
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onSessionRefreshed);
    return () => window.removeEventListener(SESSION_REFRESHED_EVENT, onSessionRefreshed);
  }, [isDevMode, applySession]);

  const login = async (email: string, password: string) => {
    if (isDevMode) return;
    try {
      const session = await suiteSignIn(email, password);
      applySession(session);
      logLogin(session.userId, session.email);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      logLoginFailed(email, message);
      throw error;
    }
  };

  const loginWithPasskey = async () => {
    if (isDevMode) return;
    const session = await suiteSignInWithPasskey();
    applySession(session);
    logLogin(session.userId, session.email);
  };

  const signup = async (input: SignUpInput) => {
    if (isDevMode) return;
    const session = await suiteSignUp(input);
    applySession(session);
    logLogin(session.userId, session.email);
  };

  const logout = async () => {
    if (isDevMode) {
      return;
    }
    if (user) {
      logLogout(user.id, user.email);
    }
    try {
      await suiteSignOut();
    } finally {
      clearSession();
    }
  };

  const switchBrigade = async (organizationId: string) => {
    if (isDevMode) return;
    const session = await suiteSwitchOrg(organizationId);
    applySession(session);
  };

  const value: AuthContextType = {
    isAuthenticated: !!user,
    user,
    isLoading,
    santaRunEnabled,
    isPlatformAdmin,
    organizationName,
    planCode,
    memberships,
    login,
    loginWithPasskey,
    signup,
    logout,
    switchBrigade,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
