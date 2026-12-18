import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, useReachable } from "../api";
import { Waiting } from "../components/Photos";
import { discard, discardRoom, retry, sync, useQueue } from "../sync";
import { jobNo, type JobSummary } from "../types";

/** Reachable whatever happened to the job: reassigned, deleted or locked, unsent work is still shown here. */
export default function PendingPage() {
  const queue = useQueue(), online = useReachable();
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api<{ jobs: JobSummary[] }>("/jobs").then((r) => r.jobs) });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Waiting to be sent</h1>
          <div className="sub">Saved on this device, not on the server yet</div>
        </div>
        <button className="primary" disabled={!queue.length} onClick={() => void sync()}>Send now</button>
      </div>
      {!online && <div className="alert warn">Offline: sending starts again as soon as the server answers.</div>}
      {!queue.length && <div className="card empty">Everything is on the server.</div>}
      <div className="stack">
        {queue.map((q) => {
          const job = jobs.data?.find((j) => j.id === q.jobId), room = q.room;
          return (
            <div className="card" key={q.id}>
              <div className="row between">
                <strong>{room ? `Room “${room.name}”` : "Photo"}</strong>
                {job ? <Link to={`/jobs/${job.id}`}>{jobNo(job.number)} · {job.clientName}</Link> : <span className="small muted">Job not found, or no longer yours to open</span>}
              </div>
              {q.kind === "photo" ? <div className="photos" style={{ marginTop: 8 }}><Waiting item={q} /></div> : (
                <>
                  <div className="small muted">
                    {room!.kind === "stairs" ? `Stairs, ${room!.stairs.steps ?? "?"} steps` : `${room!.width ?? "?"} × ${room!.length ?? "?"} m`}{room!.product && ` · ${room!.product}`}
                  </div>
                  {room!.notes && <p className="small" style={{ whiteSpace: "pre-wrap" }}>{room!.notes}</p>}
                  {q.state !== "pending" && <div className="alert error" style={{ margin: "8px 0" }}>{q.state === "conflict" ? "Changed or deleted on another device: open the job to choose which version to keep." : q.message}</div>}
                </>
              )}
              {(q.state !== "pending" || !job) && q.kind === "room" && (
                <div className="row">
                  {q.state === "error" && <button className="small" onClick={() => void retry(q.id)}>Try again</button>}
                  <button className="small danger" onClick={() => { if (confirm("Delete this unsent work for good?")) void (q.version === 0 ? discardRoom(q.jobId, q.id) : discard(q.id)); }}>Discard</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
