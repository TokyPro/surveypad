import { useQuery } from "@tanstack/react-query";
import { api, type ApiError } from "../../api";
import { STATUS_LABEL, type AuditEntry, type JobDetail } from "../../types";

/* ------------------------------------------------------------------ activity */

export default function History({ job }: { job: JobDetail }) {
  const audit = useQuery({
    queryKey: ["job-audit", job.id],
    queryFn: () => api<{ entries: AuditEntry[] }>(`/jobs/${job.id}/audit`).then((r) => r.entries),
  });

  return (
    <div className="split">
      <div className="card">
        <h2>Audit log</h2>
        {audit.isLoading ? <span className="spinner" /> : audit.error ? <div className="alert error">{(audit.error as ApiError).message}</div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
              <tbody>
                {(audit.data ?? []).map((e) => (
                  <tr key={e.id}>
                    <td className="small nowrap">{new Date(e.at).toLocaleString("en-GB")}</td>
                    <td className="small">{e.userName}</td>
                    <td><span className="pill-badge">{e.action}</span></td>
                    <td className="small mono" style={{ wordBreak: "break-word" }}>{JSON.stringify(e.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="card">
        <h2>Steps</h2>
        <div className="stack" style={{ gap: 8 }}>
          {job.history.map((h) => (
            <div key={h.id} style={{ borderLeft: "3px solid var(--accent)", paddingLeft: 10 }}>
              <div><strong>{STATUS_LABEL[h.status] ?? h.status}</strong> <span className="muted small">· {new Date(h.at).toLocaleString("en-GB")} · {h.byName}</span></div>
              {h.note && <div className="small muted">{h.note}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
