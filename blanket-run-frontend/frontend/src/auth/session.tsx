import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, type UserProfile } from "../api";
import { useToast } from "../components/Toast";

interface SessionCtx {
  user: UserProfile | null;
  ready: boolean;
  signIn: (email: string, password: string) => Promise<UserProfile>;
  signOut: (message?: string) => Promise<void>;
  setUser: (u: UserProfile) => void;
  refresh: () => Promise<void>;
  handleError: (e: unknown, fallback?: string) => void;
}

const Ctx = createContext<SessionCtx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [ready, setReady] = useState(false);
  const toast = useToast();

  useEffect(() => {
    let live = true;
    api
      .currentUser()
      .then((u) => live && setUser(u))
      .catch(() => live && setUser(null))
      .finally(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setUser(await api.currentUser());
  }, []);

  useEffect(() => {
    if (!user) return;
    return api.subscribe(() => {
      api.currentUser().then((u) => {
        setUser((prev) => {
          if (!u) return null;
          if (prev && prev.approvalStatus === u.approvalStatus && prev.activeStatus === u.activeStatus && prev.name === u.name && prev.proofKey === u.proofKey && prev.isVerifiedNGO === u.isVerifiedNGO) return prev;
          return u;
        });
      });
    });
  }, [user?.userId]);

  const signIn = useCallback(async (email: string, password: string) => {
    const u = await api.signIn(email, password);
    setUser(u);
    return u;
  }, []);

  const signOut = useCallback(
    async (message?: string) => {
      await api.signOut().catch(() => {});
      setUser(null);
      location.hash = "home";
      if (message) toast.show({ title: message, tone: "neutral" });
    },
    [toast],
  );

  const handleError = useCallback(
    (e: unknown, fallback = "Something went wrong. Please try again.") => {
      if (e instanceof ApiError) {
        if (e.status === 401) {
          signOut("Your session ended. Please sign in again.");
          return;
        }
        toast.show({ title: e.code === "PENDING_APPROVAL" ? "Waiting for approval" : e.code === "CONFLICT" ? "That changed a moment ago" : "Couldn't do that", body: e.message, tone: "warning" });
        return;
      }
      toast.show({ title: fallback, tone: "danger" });
    },
    [signOut, toast],
  );

  const value = useMemo(() => ({ user, ready, signIn, signOut, setUser, refresh, handleError }), [user, ready, signIn, signOut, refresh, handleError]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSession outside SessionProvider");
  return c;
}
