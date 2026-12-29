import React, { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { User, Session } from "@supabase/supabase-js";
import { setSessionUserId } from "@/hooks/use-session-state";
import { AUTH_INVALID_REFRESH_EVENT, clearStoredAuthSession, isInvalidRefreshTokenError } from "@/lib/auth-storage";
import { clearIDBPersistedQueryCache } from "@/lib/query-persister";
import { clearBlacklistCache } from "@/lib/blacklist-cache";
import { canManage } from "@/lib/role-access";



type AppRole = "cashier" | "cashier_slots" | "pit" | "manager" | "shift_manager" | "reception" | "finance_manager" | "surveillance" | "super_admin" | "hr" | "account_manager" | "boss" | "general_manager";

const PROFILE_LOAD_TIMEOUT_MS = 8000;

const withTimeout = async <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
};

type ManagerOverride = {
  active: boolean;
  managerId: string | null;
  managerName: string | null;
};

type AuthState = {
  hrSiteOnly?: boolean;
  user: User | null;
  session: Session | null;
  roles: AppRole[];
  casinoId: string | null;
  displayName: string | null;
  loading: boolean;
  hasRole: (role: AppRole) => boolean;
  isManager: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  managerOverride: ManagerOverride;
  activateManagerOverride: (managerId: string, managerName: string) => void;
  deactivateManagerOverride: () => void;
  /** Override casinoId (used by CasinoProvider for subdomain routing) */
  overrideCasinoId: (id: string | null) => void;
  /** The profile's original casino_id (before any override) */
  primaryCasinoId: string | null;
};

const AuthContext = createContext<AuthState | null>(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be within AuthProvider");
  return ctx;
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [profileCasinoId, setProfileCasinoId] = useState<string | null>(null);
  const [casinoIdOverride, setCasinoIdOverride] = useState<string | null | undefined>(undefined);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [managerOverride, setManagerOverride] = useState<ManagerOverride>({
    active: false,
    managerId: null,
    managerName: null,
  });

  // Track current user id in a ref to avoid stale closures in onAuthStateChange
  const currentUserIdRef = useRef<string | null>(null);
  // Track profile fetch version to ignore stale results
  const profileVersionRef = useRef(0);

  const fetchProfile = useCallback(async (userId: string) => {
    const [{ data: profile, error: profileError }, { data: userRoles, error: rolesError }] = await withTimeout(
      Promise.all([
        supabase.from("profiles").select("casino_id, display_name, disabled_at").eq("user_id", userId).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", userId),
      ]),
      PROFILE_LOAD_TIMEOUT_MS,
      "Profile load",
    );

    if ((profile as { disabled_at?: string | null } | null)?.disabled_at) {
      await supabase.auth.signOut();
      throw new Error("User account is disabled");
    }

    if (profileError) console.error("fetchProfile profile error", profileError);
    if (rolesError) console.error("fetchProfile roles error", rolesError);

    const rawRoles = (userRoles ?? []).map(r => r.role as AppRole);
    // Roles are independent entities (see ROLE_CAPABILITIES / public.role_capabilities).
    // Legacy UI checks still test `.includes("manager")`; until those call sites are
    // migrated to capabilities, any role holding the `manage.core` capability gets a
    // compatibility marker. This is driven by the capability map, NOT by role aliasing.
    // `boss` keeps read-level UI parity (its DB rights stay read-only by policy).
    if (!rawRoles.includes("manager") && (canManage(rawRoles) || rawRoles.includes("boss"))) {
      rawRoles.push("manager");
    }


    return {
      profileCasinoId: profile?.casino_id ?? null,
      displayName: profile?.display_name ?? null,
      roles: rawRoles,
    };
  }, []);

  // Apply profile data to state
  const applyProfile = useCallback((profile: { profileCasinoId: string | null; displayName: string | null; roles: AppRole[] }) => {
    setProfileCasinoId(profile.profileCasinoId);
    setDisplayName(profile.displayName);
    setRoles(profile.roles);
  }, []);

  // Clear all user-specific state on sign-out
  const handleSignedOut = useCallback(() => {
    currentUserIdRef.current = null;
    profileVersionRef.current += 1;
    setUser(null);
    setSession(null);
    setRoles([]);
    setProfileCasinoId(null);
    setCasinoIdOverride(undefined);
    setDisplayName(null);
    setProfileLoading(false);
    setManagerOverride({ active: false, managerId: null, managerName: null });
  }, []);

  // Load profile for a given user, with version tracking to ignore stale results
  const loadProfileForUser = useCallback((userId: string) => {
    const version = ++profileVersionRef.current;
    setProfileLoading(true);

    void fetchProfile(userId)
      .then((profile) => {
        if (profileVersionRef.current !== version) return; // stale
        applyProfile(profile);
      })
      .catch((error) => {
        console.error("loadProfileForUser error", error);
        if (profileVersionRef.current !== version) return;
        // Don't clear roles on network error if we already have them (offline resilience)
      })
      .finally(() => {
        if (profileVersionRef.current === version) {
          setProfileLoading(false);
        }
      });
  }, [fetchProfile, applyProfile]);

  // Process a session update from getSession or onAuthStateChange
  const processSession = useCallback((nextSession: Session | null) => {
    const nextUserId = nextSession?.user?.id ?? null;
    const prevUserId = currentUserIdRef.current;

    setSession(nextSession);
    setUser(nextSession?.user ?? null);
    setSessionUserId(nextUserId);

    if (!nextUserId) {
      // Signed out
      if (prevUserId) handleSignedOut();
      return;
    }

    if (nextUserId !== prevUserId) {
      // Смена пользователя без явного signOut (напр., быстрый re-login).
      // Обязательно чистим кэш, чтобы данные предыдущего юзера не текли к новому.
      if (prevUserId && prevUserId !== nextUserId) {
        try {
          const qc = (window as any).__reactQueryClient;
          if (qc && typeof qc.clear === "function") {
            void qc.cancelQueries?.();
            qc.clear();
          }
          void clearIDBPersistedQueryCache().catch(() => undefined);
          void clearBlacklistCache().catch(() => undefined);
        } catch (e) {
          console.warn("[Auth] cache clear on user change failed", e);
        }
      }
      currentUserIdRef.current = nextUserId;
      loadProfileForUser(nextUserId);
    }
    // Same user (TOKEN_REFRESHED, etc.) — do nothing, keep existing roles/profile
  }, [handleSignedOut, loadProfileForUser]);


  // Single initialization effect — NO dependency on user state
  useEffect(() => {
    let mounted = true;
    let timeoutId: ReturnType<typeof setTimeout>;

    const clearInvalidSession = () => {
      if (!mounted) return;
      clearStoredAuthSession();
      handleSignedOut();
      setAuthReady(true);
      void supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    };

    window.addEventListener(AUTH_INVALID_REFRESH_EVENT, clearInvalidSession);

    // Safety timeout: if getSession hangs (known Supabase issue), force ready after 5s.
    // Additionally — if we have a token stashed in localStorage but no session
    // materialised, try refreshSession() so the user doesn't get stuck with
    // casinoId=null and every per-casino query disabled forever.
    timeoutId = setTimeout(() => {
      if (mounted && !authReady) {
        console.warn("[Auth] getSession timed out after 5s, forcing ready state");
        setAuthReady(true);
        try {
          const hasStoredToken = Object.keys(localStorage).some(
            (k) => k.startsWith("sb-") && k.endsWith("-auth-token")
          );
          if (hasStoredToken && !currentUserIdRef.current) {
            console.warn("[Auth] stored token found but no session — attempting refreshSession()");
            void supabase.auth.refreshSession().then(({ data, error }) => {
              if (error) {
                console.error("[Auth] refreshSession failed", error);
                if (isInvalidRefreshTokenError(error)) clearInvalidSession();
                return;
              }
              if (data.session && mounted) processSession(data.session);
            });
          }
        } catch (e) {
          console.warn("[Auth] safety refreshSession check failed", e);
        }
      }
    }, 5000);

    // 1. Set up the listener FIRST (Supabase docs recommendation)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        if (!mounted) return;
        // Keep Realtime websocket auth in sync with refreshed tokens —
        // otherwise existing channels keep using a stale JWT and RLS
        // silently drops postgres_changes payloads (no error, just no events).
        try {
          supabase.realtime.setAuth(nextSession?.access_token ?? null);
        } catch (e) {
          console.warn("[Auth] realtime.setAuth failed", e);
        }
        processSession(nextSession);
        setAuthReady(true);
      }
    );


    // 2. Then restore session from storage
    void supabase.auth.getSession()
      .then(({ data: { session } }) => {
        if (!mounted) return;
        try {
          supabase.realtime.setAuth(session?.access_token ?? null);
        } catch (e) {
          console.warn("[Auth] realtime.setAuth (initial) failed", e);
        }
        processSession(session);
      })

      .catch((error) => {
        console.error("getSession error", error);
        if (isInvalidRefreshTokenError(error)) clearInvalidSession();
      })
      .finally(() => {
        if (mounted) {
          clearTimeout(timeoutId);
          setAuthReady(true);
        }
      });

    return () => {
      mounted = false;
      clearTimeout(timeoutId);
      window.removeEventListener(AUTH_INVALID_REFRESH_EVENT, clearInvalidSession);
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Intentionally empty — runs once, uses refs for current state

  const loading = !authReady || (!!user && profileLoading);

  const hasRole = useCallback(
    (role: AppRole) => roles.includes(role) || (role === "manager" && managerOverride.active),
    [roles, managerOverride.active]
  );

  // Shift Manager has full operational manager parity (approve expenses, override,
  // close cage, reopen tables, edit past rota, blacklist, etc.) — but financial
  // surfaces remain role-gated separately via roles arrays in AppSidebar/RoleGuard.
  const isManager =
    roles.includes("manager") ||
    roles.includes("shift_manager") ||
    managerOverride.active;

  const activateManagerOverride = useCallback((managerId: string, managerName: string) => {
    setManagerOverride({ active: true, managerId, managerName });
  }, []);

  const deactivateManagerOverride = useCallback(() => {
    setManagerOverride({ active: false, managerId: null, managerName: null });
  }, []);

  const overrideCasinoId = useCallback((id: string | null) => {
    setCasinoIdOverride(id);
  }, []);

  const signIn = async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };

    const userId = data.user?.id;
    if (userId) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("disabled_at")
        .eq("user_id", userId)
        .maybeSingle();
      if (profile?.disabled_at) {
        await supabase.auth.signOut();
        return { error: "User account is disabled" };
      }
    }

    return { error: null };
  };

  const signOut = async () => {
    handleSignedOut();
    setSessionUserId(null);
    // Изоляция кэша между пользователями на одном ПК: полностью выкидываем
    // in-memory React Query кэш, IndexedDB-персистер и blacklist-кэш до
    // выхода из сессии — иначе следующий пользователь увидит остатки
    // предыдущего до первого рефетча.
    try {
      const qc = (window as any).__reactQueryClient;
      if (qc && typeof qc.clear === "function") {
        await qc.cancelQueries?.();
        qc.clear();
      }
      await clearIDBPersistedQueryCache();
      await clearBlacklistCache();
    } catch (e) {
      console.warn("[Auth] cache clear on signOut failed", e);
    }
    await supabase.auth.signOut();
  };


  // casinoId: use override if set, otherwise profile's casino
  const casinoId = casinoIdOverride !== undefined ? casinoIdOverride : profileCasinoId;

  return (
    <AuthContext.Provider value={{
      user, session, roles, casinoId, displayName, loading,
      hasRole, isManager, signIn, signOut,
      managerOverride, activateManagerOverride, deactivateManagerOverride,
      overrideCasinoId, primaryCasinoId: profileCasinoId,
    }}>
      {children}
    </AuthContext.Provider>
  );
};


export function HrSiteBoundary({children,site}:{children:React.ReactNode;site:string}) {
  const auth = useAuth();
  return <AuthContext.Provider value={{...auth, casinoId:site, roles:["hr"], hrSiteOnly:true,
    hasRole: role=>role==="hr", isManager:false, activateManagerOverride:()=>{},
    managerOverride:{active:false,managerId:null,managerName:null}}}>
    {children}
  </AuthContext.Provider>;
}
