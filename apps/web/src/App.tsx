import { useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { useReachable } from "./api";
import { loadJob, useQueue } from "./sync";
import { undoLast, useUndo } from "./undo";
import { useView, useVisibleJobs, ViewProvider } from "./view";
import { jobNo } from "./types";
import { JOB_TABS, stageMarks, type JobTab } from "./stages";
import Logo from "./components/Logo";
import Dictation from "./components/Dictation";
import LoginPage from "./pages/Login";
import JobsPage from "./pages/JobsPage";
import WorkPage from "./pages/WorkPage";
import TeamPage from "./pages/TeamPage";
import ArchivePage from "./pages/ArchivePage";
import JobPage from "./pages/JobPage";
import PendingPage from "./pages/PendingPage";
import RatesPage from "./pages/RatesPage";

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/** Always visible: what is still only on this device. */
function SyncStatus() {
  const queue = useQueue(), online = useReachable(), blocked = queue.find((q) => q.state !== "pending");
  return (
    <span role="status" className="row" style={{ gap: 6 }}>
      {!online && <span className="pill s-warn" title="You are looking at the last data copied to this device">Offline</span>}
      {blocked && <Link className="pill s-bad" to="/pending">Sending blocked: please check</Link>}
      {queue.length > 0 && <Link className="pill s-idle" to="/pending">{queue.length} waiting to be sent</Link>}
    </span>
  );
}

function Account() {
  const { user, logout } = useAuth();
  const { me, viewAs, setViewAs, users } = useView();
  const queue = useQueue(), undo = useUndo(), navigate = useNavigate();
  const [undoing, setUndoing] = useState(false);
  const leave = () => {
    if (queue.length && !confirm(`${queue.length} item(s) have not been sent yet. They stay on this device and will go the next time you sign in here. Sign out?`)) return;
    logout();
  };
  return (
    <div className="acct">
      <SyncStatus />
      <span className="who"><i aria-hidden="true">{initials(me.name)}</i><span>{me.name}</span></span>
      {user?.role === "admin" && (
        <select aria-label="View as" value={viewAs?.id ?? ""} onChange={(e) => { const u = users.find((x) => x.id === e.target.value) ?? null; setViewAs(u); navigate(u ? "/work" : "/"); scrollTo(0, 0); }}>
          <option value="">Admin view</option>
          <optgroup label="Surveyor's view">{users.filter((u) => u.role === "surveyor" && u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</optgroup>
        </select>
      )}
      <button className="btn small" disabled={!undo || undoing} title={undo ? `Undo: ${undo.label}` : "Nothing to undo"}
        onClick={() => { setUndoing(true); void undoLast().catch((e: unknown) => alert(e instanceof Error ? e.message : "It could not be undone")).finally(() => setUndoing(false)); }}>Undo</button>
      <button className="btn small" onClick={leave}>Sign out</button>
    </div>
  );
}

const LAST_JOB = "surveypad_last_job";
function useOpenJob() {
  const m = useLocation().pathname.match(/^\/jobs\/([^/]+)/), open = m?.[1] ?? null;
  useEffect(() => { if (open) sessionStorage.setItem(LAST_JOB, open); }, [open]);
  return open;
}

function Tabs({ jobId }: { jobId: string | null }) {
  const { isAdmin } = useView();
  const path = useLocation().pathname, navigate = useNavigate(), bar = useRef<HTMLElement>(null);
  const job = useQuery({ queryKey: ["job", jobId], queryFn: () => loadJob(jobId!), enabled: !!jobId });
  const marks = job.data ? stageMarks(job.data) : null;
  const external = (job.data?.pricing as { basis?: string } | undefined)?.basis === "external";
  const shown = JOB_TABS.filter(([t]) => !external || (t !== "plan" && t !== "sheets"));
  const current = path.split("/")[3] ?? "survey";
  useEffect(() => { bar.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [path]);
  const top = isAdmin ? [["/", "Jobs and SLAs"], ["/team", "Team"], ["/rates", "Rates"]] : [["/work", "My work"]];
  return (
    <nav className="tabs" role="tablist" ref={bar}>
      {top.map(([to, label]) => <button key={to} role="tab" aria-selected={path === to || (to === "/" && path === "/archive")} onClick={() => navigate(to!)}>{label}</button>)}
      {jobId && job.data && <>
        {isAdmin && <span className="muted mono" style={{ alignSelf: "center", fontSize: 12, padding: "0 4px 0 10px", borderLeft: "1px solid var(--line)", whiteSpace: "nowrap" }}>{jobNo(job.data.number)}</span>}
        {shown.map(([t, label], i) => {
          const mk = marks?.[t as JobTab], next = marks?.next === t;
          return (
            <button key={t} role="tab" aria-selected={t === current} className={next ? "next" : ""} title={mk ? (mk.state === "done" ? "Done" : mk.text) : next ? "Next step" : undefined} onClick={() => navigate(`/jobs/${jobId}/${t}`)}>
              <span className="snum">{mk?.state === "done" ? "✓" : i + 1}</span>{label}{mk?.text && <span className={`smark ${mk.state}`}>{mk.text}</span>}
            </button>
          );
        })}
        <button onClick={() => navigate(isAdmin ? "/" : "/work")}>Close job</button>
      </>}
    </nav>
  );
}

function Shell() {
  const { viewAs, setViewAs } = useView();
  const openId = useOpenJob(), navigate = useNavigate(), { jobs } = useVisibleJobs();
  const picked = openId ?? sessionStorage.getItem(LAST_JOB) ?? "";
  return (
    <>
      <header className="top">
        <div className="wrap">
          <div className="bar">
            <div className="brandrow"><span><Logo height={30} /></span><NavLink to="/" className="brand" style={{ textDecoration: "none", color: "inherit" }}>SurveyPad.ai</NavLink></div>
            <Account />
            <div className="jobpick">
              <label htmlFor="jobSel">Job</label>
              <select id="jobSel" value={jobs.some((j) => j.id === picked) ? picked : ""} onChange={(e) => e.target.value && navigate(`/jobs/${e.target.value}/survey`)}>
                <option value="">{jobs.length ? "Choose a job" : "No jobs yet"}</option>
                {jobs.map((j) => <option key={j.id} value={j.id}>{jobNo(j.number)} · {j.siteName || j.clientName}</option>)}
              </select>
            </div>
          </div>
          <Tabs jobId={openId} />
        </div>
      </header>
      {viewAs && (
        <div className="wrap"><div className="note warn row" style={{ marginTop: 12, justifyContent: "space-between", gap: 10 }}>
          <span style={{ flex: "1 1 320px", minWidth: 0 }}>You're seeing {viewAs.name}'s surveyor account: their own jobs only, with no rates, approvals or SLA date edits.</span>
          <button className="btn small" onClick={() => { setViewAs(null); navigate("/"); }}>Back to admin</button>
        </div></div>
      )}
      <main className="wrap" id="main"><Outlet /></main>
      <Dictation />
    </>
  );
}

function Protected() {
  const { user, loading } = useAuth(), location = useLocation();
  if (loading) return <main className="wrap"><span className="spinner" /></main>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <ViewProvider><Shell /></ViewProvider>;
}

function Home() {
  const { isAdmin, me } = useView();
  return isAdmin || me.role === "manager" ? <JobsPage /> : <Navigate to="/work" replace />;
}
function AdminOnly({ children }: { children: React.ReactNode }) {
  return useView().isAdmin ? <>{children}</> : <Navigate to="/" replace />;
}
function JobHome() {
  return <Navigate to={`/jobs/${useParams().id}/survey`} replace />;
}

export default function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route element={<Protected />}>
        <Route path="/" element={<Home />} />
        <Route path="/work" element={<WorkPage />} />
        <Route path="/team" element={<AdminOnly><TeamPage /></AdminOnly>} />
        <Route path="/archive" element={<ArchivePage />} />
        <Route path="/rates" element={<AdminOnly><RatesPage /></AdminOnly>} />
        <Route path="/settings" element={<Navigate to="/rates" replace />} />
        <Route path="/pending" element={<PendingPage />} />
        <Route path="/jobs/:id" element={<JobHome />} />
        <Route path="/jobs/:id/:tab" element={<JobPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
