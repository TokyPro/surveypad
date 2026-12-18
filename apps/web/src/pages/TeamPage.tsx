import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { Note, useAction } from "../components/rates/shared";
import { useAuth } from "../auth";
import { useVisibleJobs } from "../view";
import type { Role, User } from "../types";

interface Branch { id: string; name: string }

const ROLES: [Role, string][] = [["surveyor", "Surveyor"], ["manager", "Manager"], ["admin", "Admin"]];
const ROLE_HELP = "A surveyor sees the jobs given to them, a manager the jobs of their branch, an admin everything, including this page and Rates.";

const useUsers = () => useQuery({ queryKey: ["users"], queryFn: () => api<{ users: User[] }>("/users").then((r) => r.users) });
const useBranches = () => useQuery({ queryKey: ["branches"], queryFn: () => api<{ branches: Branch[] }>("/branches").then((r) => r.branches) });

function BranchSelect({ value, branches, label, onChange, disabled }: { value: string | null; branches: Branch[]; label: string; onChange: (v: string | null) => void; disabled?: boolean }) {
  return (
    <select aria-label={label} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">No branch</option>
      {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
  );
}

/** One person: every change is saved at once, and the server says when it is not allowed (last admin, manager without a branch). */
function Person({ person, branches, openJobs, isMe, run, busy }: { person: User; branches: Branch[]; openJobs: number; isMe: boolean; run: ReturnType<typeof useAction>["run"]; busy: boolean }) {
  const qc = useQueryClient(), [password, setPassword] = useState<string | null>(null);
  const patch = (body: Partial<User> & { password?: string }, said: string) => run(async () => {
    await api(`/users/${person.id}`, { method: "PATCH", body });
    await qc.invalidateQueries({ queryKey: ["users"] });
    return said;
  });
  return (
    <tr className={person.active ? undefined : "off"} style={person.active ? undefined : { opacity: 0.55 }}>
      <td><b>{person.name}</b>{isMe && <span className="muted"> (you)</span>}<div className="muted" style={{ fontSize: 12 }}>{person.email}</div></td>
      <td>
        <select aria-label={`Role of ${person.name}`} value={person.role} disabled={busy} onChange={(e) => void patch({ role: e.target.value as Role }, `${person.name} is now ${e.target.value}.`)}>
          {ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </td>
      <td><BranchSelect label={`Branch of ${person.name}`} value={person.branchId} branches={branches} disabled={busy} onChange={(v) => void patch({ branchId: v }, `${person.name}'s branch changed.`)} /></td>
      <td className="num">{openJobs || <span className="muted">0</span>}</td>
      <td>{person.active ? <span className="pill s-ok">Active</span> : <span className="pill s-idle">Deactivated</span>}</td>
      <td>
        {password === null ? (
          <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
            <button className="btn small" disabled={busy} onClick={() => setPassword("")}>Set password</button>
            <button className="btn small" disabled={busy} onClick={() => void patch({ active: !person.active }, `${person.name} ${person.active ? "deactivated: they can no longer sign in" : "reactivated"}.`)}>
              {person.active ? "Deactivate" : "Reactivate"}
            </button>
          </div>
        ) : (
          <form className="row" style={{ gap: 6, flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); void patch({ password }, `New password set for ${person.name}.`).then((ok) => ok && setPassword(null)); }}>
            <input type="password" autoComplete="new-password" minLength={8} required placeholder="8 characters or more" aria-label={`New password for ${person.name}`} value={password} onChange={(e) => setPassword(e.target.value)} style={{ width: 170 }} />
            <button className="btn small primary" disabled={busy}>Save</button>
            <button type="button" className="btn small" onClick={() => setPassword(null)}>Cancel</button>
          </form>
        )}
      </td>
    </tr>
  );
}

function AddPerson({ branches }: { branches: Branch[] }) {
  const qc = useQueryClient(), { busy, message, run } = useAction();
  const blank = { name: "", email: "", role: "surveyor" as Role, branchId: null as string | null, password: "" };
  const [form, setForm] = useState(blank);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api("/users", { method: "POST", body: form });
      await qc.invalidateQueries({ queryKey: ["users"] });
      setForm(blank);
      return `${form.name} can now sign in with ${form.email} and the password you chose.`;
    });
  };
  return (
    <section className="panel stack">
      <h2>Add a person</h2>
      <form className="form" onSubmit={submit}>
        <label className="field"><span>Name</span><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="field"><span>E-mail (to sign in)</span><input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label className="field"><span>Role</span>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="field"><span>Branch{form.role === "manager" && " (required for a manager)"}</span><BranchSelect label="Branch" value={form.branchId} branches={branches} onChange={(v) => setForm({ ...form, branchId: v })} /></label>
        <label className="field"><span>First password</span><input type="password" autoComplete="new-password" minLength={8} required placeholder="8 characters or more" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
        <div className="field" style={{ justifyContent: "flex-end" }}><button className="btn primary" disabled={busy}>Add person</button></div>
      </form>
      <Note message={message} />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>Give them the password yourself: SurveyPad does not send it.</p>
    </section>
  );
}

function Branches({ branches, users }: { branches: Branch[]; users: User[] }) {
  const qc = useQueryClient(), { busy, message, run } = useAction(), [name, setName] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api("/branches", { method: "POST", body: { name } });
      await qc.invalidateQueries({ queryKey: ["branches"] });
      setName("");
      return `Branch ${name} added.`;
    });
  };
  return (
    <section className="panel stack">
      <h2>Branches</h2>
      <div className="row" style={{ gap: 6 }}>
        {branches.map((b) => {
          const n = users.filter((u) => u.branchId === b.id && u.active).length;
          return <span key={b.id} className="tag" style={{ marginLeft: 0, fontSize: 13, padding: "2px 8px" }}>{b.name}{n > 0 && ` · ${n}`}</span>;
        })}
      </div>
      <form className="row" style={{ gap: 8 }} onSubmit={add}>
        <input required aria-label="New branch name" placeholder="New branch name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn small primary" disabled={busy}>Add branch</button>
      </form>
      <Note message={message} />
    </section>
  );
}

/** Only administrators reach this page; the server checks every change again. */
export default function TeamPage() {
  const { user } = useAuth(), users = useUsers(), branches = useBranches(), { jobs } = useVisibleJobs(), { busy, message, run } = useAction();
  const list = users.data ?? [], places = branches.data ?? [];
  const open = (id: string) => jobs.filter((j) => j.surveyorId === id).length;
  const people = [...list].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  const error = users.error ?? branches.error;
  return (
    <div className="stack">
      <div>
        <div className="eyebrow">People</div>
        <h1>Team</h1>
        <p className="muted" style={{ maxWidth: "72ch" }}>{ROLE_HELP}</p>
      </div>
      <section className="panel stack">
        <h2>People ({list.filter((u) => u.active).length} active)</h2>
        {error ? <div className="note bad" style={{ margin: 0 }}>{error.message}</div> : !users.data ? <span className="spinner" /> : (
          <div className="tablewrap"><table>
            <thead><tr><th>Name</th><th>Role</th><th>Branch</th><th className="num">Open jobs</th><th>Status</th><th /></tr></thead>
            <tbody>{people.map((p) => <Person key={p.id} person={p} branches={places} openJobs={open(p.id)} isMe={p.id === user?.id} run={run} busy={busy} />)}</tbody>
          </table></div>
        )}
        <Note message={message} />
      </section>
      <AddPerson branches={places} />
      <Branches branches={places} users={list} />
    </div>
  );
}
