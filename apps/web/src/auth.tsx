import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, setToken } from "./api";
import type { User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  can: (action: "approve" | "rates" | "admin") => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(!!localStorage.getItem("surveypad_token"));

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: User }>("/auth/me").then((r) => r.user),
    enabled,
    retry: false,
  });

  useEffect(() => {
    if (me.error && (me.error as { status?: number }).status === 401) {
      setToken(null);
      setEnabled(false);
      qc.clear();
    }
  }, [me.error, qc]);

  const loginMutation = useMutation({
    mutationFn: async ({ email, password }: { email: string; password: string }) => {
      const r = await api<{ user: User; token: string }>("/auth/login", { method: "POST", body: { email, password } });
      setToken(r.token);
      return r.user;
    },
    onSuccess: (user) => {
      setEnabled(true);
      qc.setQueryData(["me"], user);
      qc.invalidateQueries();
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
      void api("/auth/logout", { method: "POST" }).catch(() => undefined);
      setToken(null);
      setEnabled(false);
      qc.clear();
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
