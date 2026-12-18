import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, getToken, isReachable, onReachable, setToken, SIGNED_OUT } from "./api";
import { claimDevice, forgetCopies } from "./db";
import { sync } from "./sync";
import type { User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  can: (action: "approve" | "rates" | "admin") => boolean;
}

const LEAVING = "surveypad_leaving";
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(!!localStorage.getItem("surveypad_token"));

  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const { user } = await api<{ user: User }>("/auth/me");
      await claimDevice(user.id);
      return user;
    },
    enabled,
    retry: false,
  });

  useEffect(() => {
    // Back to the sign-in page; work typed or waiting stays on the device for the same person.
    const out = () => { setEnabled(false); qc.clear(); };
    addEventListener(SIGNED_OUT, out);
    // Signed out without a network: the server's cookie is cleared as soon as it answers again.
    const finish = () => {
      if (isReachable() && !getToken() && localStorage.getItem(LEAVING)) {
        void api("/auth/logout", { method: "POST" }).then(() => localStorage.removeItem(LEAVING)).catch(() => undefined);
      }
    };
    const stop = onReachable(finish);
    addEventListener("online", finish);
    finish();
    return () => { removeEventListener(SIGNED_OUT, out); removeEventListener("online", finish); stop(); };
  }, [qc]);

  const loginMutation = useMutation({
    mutationFn: async ({ email, password }: { email: string; password: string }) => {
      const r = await api<{ user: User; token: string }>("/auth/login", { method: "POST", body: { email, password } });
      await claimDevice(r.user.id);
      setToken(r.token);
      localStorage.removeItem(LEAVING);
      return r.user;
    },
    onSuccess: (user) => {
      setEnabled(true);
      qc.setQueryData(["me"], user);
      qc.invalidateQueries();
      void sync();
    },
  });

  const user = me.data ?? null;

  const value: AuthState = {
    user,
    loading: enabled && me.isLoading,
    login: async (email, password) => {
      await loginMutation.mutateAsync({ email, password });
    },
    logout: () => {
      setToken(null);
      localStorage.setItem(LEAVING, "1");
      void api("/auth/logout", { method: "POST" }).then(() => localStorage.removeItem(LEAVING)).catch(() => undefined);
      setEnabled(false);
      qc.clear();
      void forgetCopies();
    },
    can: (action) => {
      if (!user) return false;
      if (action === "approve") return user.role === "admin" || user.role === "manager";
      if (action === "rates") return user.role === "admin";
      return user.role === "admin";
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
