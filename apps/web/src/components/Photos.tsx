import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, useReachable } from "../api";
import type { QueueItem } from "../db";
import { addPhoto, discard, retry } from "../sync";
import type { JobDetail } from "../types";

export function Waiting({ item }: { item: QueueItem }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(item.photo!);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <figure className="photo">
      {url && <img src={url} alt={item.caption || "Photo waiting to be sent"} />}
      <figcaption>{item.state === "error" ? <span className="chip late">Refused</span> : <span className="chip warn">Waiting</span>} {item.caption}</figcaption>
      {item.state === "error" && (
        <div className="small">
          {item.message}
          <button type="button" className="small ghost" onClick={() => void retry(item.id)}>Try again</button>
          <button type="button" className="small ghost" onClick={() => void discard(item.id)}>Remove</button>
        </div>
      )}
    </figure>
  );
}

export default function Photos({ job, roomId, queue, locked }: { job: JobDetail; roomId: string; queue: QueueItem[]; locked: boolean }) {
  const qc = useQueryClient(), online = useReachable();
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const waiting = queue.filter((q) => q.kind === "photo" && q.roomId === roomId);
  const stored = job.photos.filter((p) => p.roomId === roomId && !waiting.some((q) => q.id === p.id));

  const add = async (list: File[]) => {
    setError(null);
    for (const f of list) {
      try {
        await addPhoto(job.id, roomId, f, caption.trim());
      } catch {
        setError(`“${f.name}” could not be saved: the image format isn't recognised, or the device is full.`);
      }
    }
    setCaption("");
  };
  const remove = async (id: string) => {
    if (!confirm("Remove this photo from the survey?")) return;
    try {
      await api(`/jobs/${job.id}/photos/${id}`, { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: ["job", job.id] });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong");
    }
  };

  if (job.secureSite) return <div className="alert info" style={{ marginBottom: 0 }}>Secure site: photos are switched off.</div>;
  return (
    <fieldset>
      <legend>Photos{stored.length + waiting.length ? ` (${stored.length + waiting.length})` : ""}</legend>
      {error && <div className="alert error">{error}</div>}
      <div className="photos">
        {stored.map((p) => (
          <figure className="photo" key={p.id}>
            <a href={`/api/jobs/${job.id}/photos/${p.id}`} target="_blank" rel="noreferrer">
              <img loading="lazy" src={`/api/jobs/${job.id}/photos/${p.id}`} alt={p.caption || "Survey photo"} />
            </a>
            <figcaption>{p.caption}</figcaption>
            {!locked && <button type="button" className="small ghost" disabled={!online} onClick={() => void remove(p.id)}>Remove</button>}
          </figure>
        ))}
        {waiting.map((q) => <Waiting key={q.id} item={q} />)}
      </div>
      {!locked && (
        <div className="row">
          <input className="grow" style={{ width: "auto" }} maxLength={300} placeholder="Caption (optional)" aria-label="Photo caption" value={caption} onChange={(e) => setCaption(e.target.value)} />
          <label className="btn">
            + Photo
            <input type="file" accept="image/*" multiple className="visually-hidden" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; void add(l); }} />
          </label>
        </div>
      )}
    </fieldset>
  );
}
