import { createContext, useContext, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { useAuth } from "./auth";
import type { JobSummary, User } from "./types";

/** An administrator can look at the app as one of the surveyors sees it. The server's rights do not change. */
interface View {
  /** Whose screen is shown: the signed-in person, or the surveyor an administrator chose. */
  me: User;
  /** False while an administrator looks at a surveyor's account. */
  isAdmin: boolean;
  viewAs: User | null;
  setViewAs: (u: User | null) => void;
  users: User[];
}
const Ctx = createContext<View | null>(null);

export function ViewProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [viewAs, setViewAs] = useState<User | null>(null);
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<{ users: User[] }>("/users").then((r) => r.users), enabled: !!user });
  if (!user) return null;
  const seen = user.role === "admin" ? viewAs : null;
  return <Ctx.Provider value={{ me: seen ?? user, isAdmin: user.role === "admin" && !seen, viewAs: seen, setViewAs, users: users.data ?? [] }}>{children}</Ctx.Provider>;
}
export function useView(): View {
  const v = useContext(Ctx);
  if (!v) throw new Error("useView must be used inside ViewProvider");
  return v;
}

/** The jobs of the screen being shown: all of them for an administrator, their own for a surveyor. Archived ones are left out. */
export function useVisibleJobs() {
  const { me, viewAs } = useView();
  const q = useQuery({ queryKey: ["jobs"], queryFn: () => api<{ jobs: JobSummary[] }>("/jobs").then((r) => r.jobs), refetchInterval: 60_000 });
  const jobs = (q.data ?? []).filter((j) => !j.archivedAt && (!viewAs || j.surveyorId === me.id));
  return { ...q, jobs };
}
