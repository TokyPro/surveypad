import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { FINISH, newRoom, priceJob, pricingSchema, roomMissing, roomSchema, type Room, type Settings as EngineSettings } from "@surveypad/engine";
import { api, ApiError } from "../../api";
import { useActiveRates, useProducts, useSettings } from "../../hooks";
import RoomEditor from "../../components/RoomEditor";
import Photos from "../../components/Photos";
import RoomConflict from "../../components/RoomConflict";
import { discardRoom, keepMine, mergeRooms, queryClient, saveRoom, settled } from "../../sync";
import { money, type JobDetail } from "../../types";
import type { JobTabProps } from "./props";
import JobHeader from "./JobHeader";

/* ------------------------------------------------------------------ survey */

interface Draft { id: string; version: number; data: Room; dirty: boolean }

export default function SurveyTab({ job, queue, active, onChanged }: JobTabProps & { active: boolean }) {
  const qc = useQueryClient();
  const rates = useActiveRates();
  const settings = useSettings();
  const products = useProducts();
  const rooms = useMemo(() => mergeRooms(job.rooms, queue), [job.rooms, queue]);
  const [selectedId, setSelectedId] = useState<string | null>(rooms[0]?.id ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ room: string; missing: string[] }[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const lockedReason = job.status === "accepted" || job.status === "closed" || job.status === "cancelled"
    ? "This job is locked."
    : job.currentRevision && ["sent", "accepted"].includes(job.currentRevision.status)
      ? "The quote has been sent: create a revision (Quote tab) to change the survey."
      : null;
  const waiting = queue.find((q) => q.id === draft?.id) ?? null;

  // The editor follows the saved room until something is typed; from then on the text on screen is never replaced.
  useEffect(() => {
    const r = rooms.find((x) => x.id === selectedId);
    setDraft((d) => (!r ? null : d?.id === r.id && d.dirty ? d : { id: r.id, version: r.version, data: r, dirty: false }));
  }, [selectedId, rooms]);

  /** Saves on the device first; the sync sends it as soon as the server answers. */
  const persist = async (d: Draft): Promise<boolean> => {
    const ok = roomSchema.safeParse(d.data);
    if (!ok.success) {
      const issue = ok.error.issues[0]!;
      setError(issue.path[0] === "name" ? "Give the room a name before saving it." : `Wrong value (${issue.path.join(".")}): ${issue.message}`);
      return false;
    }
    try {
      await saveRoom(job.id, { ...ok.data, id: d.id }, d.version);
    } catch {
      setError("It could not be saved on this device: free some space, then try again.");
      return false;
    }
    setError(null);
    setDraft((cur) => (cur?.id === d.id && cur.data === d.data ? { ...cur, dirty: false } : cur));
    return true;
  };

  // Nothing typed is lost when the tablet goes to sleep or another tab is opened.
  const unsaved = useRef<() => void>(() => undefined);
  unsaved.current = () => { if (draft?.dirty && !lockedReason) void persist(draft); };
  // Leaving the job: a missing name must not cost the whole room.
  const leaving = useRef<() => void>(() => undefined);
  leaving.current = () => {
    if (draft?.dirty && !lockedReason) void persist({ ...draft, data: { ...draft.data, name: draft.data.name.trim() || "Unnamed room" } });
  };
  useEffect(() => {
    const hide = () => { if (document.hidden) unsaved.current(); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); leaving.current(); };
  }, []);
  useEffect(() => { if (!active) unsaved.current(); }, [active]);

  const select = async (id: string) => {
    if (id === selectedId) return;
    if (draft?.dirty && (lockedReason ? !confirm("This job is locked: your last changes to this room will be lost. Continue?") : !(await persist(draft)))) return;
    setDraft((d) => d && { ...d, dirty: false });
    setSelectedId(id);
  };

  const addRoom = async () => {
    if (draft?.dirty && !(await persist(draft))) return;
    const id = crypto.randomUUID();
    if (await persist({ id, version: 0, data: { ...newRoom({ name: `Room ${rooms.length + 1}`, width: 4, length: 4 }), id }, dirty: true })) setSelectedId(id);
  };

  const deleteRoom = useMutation({
    mutationFn: async (roomId: string) => {
      // A first save still on its way would bring the room back after it was deleted.
      await settled();
      const known = queryClient.getQueryData<JobDetail>(["job", job.id]) ?? job;
      if (known.rooms.some((r) => r.id === roomId)) await api(`/jobs/${job.id}/rooms/${roomId}`, { method: "DELETE" });
      await discardRoom(job.id, roomId);
    },
    onSuccess: () => { setError(null); setDraft(null); setSelectedId(null); onChanged(); },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Something went wrong"),
  });

  const complete = useMutation({
    mutationFn: () => api(`/jobs/${job.id}/survey/complete`, { method: "POST" }),
    onSuccess: () => {
      setError(null); setProblems(null); setNotice("Survey completed.");
      qc.invalidateQueries({ queryKey: ["job", job.id] }); qc.invalidateQueries({ queryKey: ["jobs"] }); onChanged();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "survey_incomplete") {
        setProblems((err.details as { problems: { room: string; missing: string[] }[] }).problems);
      } else setError(err instanceof ApiError ? err.message : "Something went wrong");
    },
  });

  const preview = useMemo(() => {
    if (!draft || !rates.data || !settings.data) return null;
    try {
      const pricing = pricingSchema.parse(job.pricing);
      const result = priceJob({
        rooms: [draft.data], pricing, rates: rates.data.rates, settings: settings.data as unknown as EngineSettings,
        template: null, pinnedRates: {},
      });
      const own = result.lines.filter((l) => l.roomId === draft.data.id);
      return {
        cost: own.reduce((t, l) => t + l.cost, 0),
        sell: own.reduce((t, l) => t + l.sell, 0),
        missing: roomMissing(draft.data),
        lines: own,
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "No preview available", cost: 0, sell: 0, missing: [], lines: [] };
    }
  }, [draft, rates.data, settings.data, job.pricing]);

  return (
    <div className="stack">
      <JobHeader job={job} onChanged={onChanged} />
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}
      {problems && (
        <div className="alert error">
          The survey can't be completed yet:
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {problems.map((p) => <li key={p.room}><strong>{p.room}</strong>: {p.missing.join(", ")}</li>)}
          </ul>
        </div>
      )}
      {lockedReason && <div className="alert info">{lockedReason}</div>}
      {!settings.data && <div className="alert warn">Loading settings…</div>}

      <div className="card tight">
        <div className="row between">
          <div className="row">
            <span className="small muted">Survey:</span>
            {job.surveyedAt ? (
              job.surveyDirty
                ? <span className="chip warn">Changed since it was completed</span>
                : <span className="chip ok">Completed on {new Date(job.surveyedAt).toLocaleDateString("en-GB")}</span>
            ) : <span className="chip">Not completed yet</span>}
            <span className="small muted">{rooms.length} room{rooms.length > 1 ? "s" : ""}</span>
          </div>
          <div className="row">
            <button className="small" disabled={!!lockedReason} onClick={() => void addRoom()}>+ Room</button>
            <button className="primary small" disabled={!!lockedReason || complete.isPending || !rooms.length || !!draft?.dirty || queue.length > 0}
              title={draft?.dirty ? "Save the room first" : queue.length ? "Wait until everything has been sent to the server" : undefined} onClick={() => complete.mutate()}>Complete the survey</button>
          </div>
        </div>
      </div>

      <div className="split">
        <div className="stack">
          {rooms.length === 0 ? (
            <div className="card empty">
              No rooms yet. Add one to start the survey.
            </div>
          ) : (
            <div className="room-list">
              {rooms.map((r) => {
                const miss = roomMissing(r);
                return (
                  <button key={r.id} className={`room-item ${r.id === selectedId ? "active" : ""}`} onClick={() => void select(r.id)} type="button">
                    <div className="grow">
                      <div style={{ fontWeight: 600 }}>{r.name || "Unnamed"} {r.count > 1 && <span className="pill-badge">×{r.count}</span>}</div>
                      <div className="small muted">{r.kind === "stairs" ? "Stairs" : `${(r.width ?? 0)} × ${(r.length ?? 0)} m`} · {FINISH[r.finish].label}</div>
                    </div>
                    {queue.some((q) => q.id === r.id) && <span className="chip accent">Not sent</span>}
                    {miss.length > 0 ? <span className="chip warn">{miss.length} to fill in</span> : <span className="chip ok">Complete</span>}
                  </button>
                );
              })}
            </div>
          )}

          {draft && (
            <div className="card">
              {waiting && <RoomConflict key={waiting.state} item={waiting}
                onKeep={async () => { if (!draft.dirty || (await persist(draft))) await keepMine(waiting); }}
                onResolved={() => setDraft((d) => d && { ...d, dirty: false })} />}
              <RoomEditor
                room={draft.data}
                rates={rates.data?.rates ?? []}
                products={products.data ?? []}
                onChange={(r) => setDraft({ ...draft, data: r, dirty: true })}
              />
              <div style={{ marginTop: 12 }}>
                <Photos job={job} roomId={draft.id} queue={queue} locked={!!lockedReason} />
              </div>
              <div className="row between" style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                <button
                  className="danger small" type="button" disabled={!!lockedReason || deleteRoom.isPending}
                  onClick={() => { if (draft && confirm(`Delete the room “${draft.data.name}”?`)) deleteRoom.mutate(draft.id); }}
                >
                  Delete room
                </button>
                <div className="row">
                  <span className="small muted">{draft.dirty ? "Unsaved changes" : waiting ? "Saved on this device" : "Saved"}</span>
                  <button type="button" className="small" disabled={!draft.dirty} onClick={() => { const r = rooms.find((x) => x.id === draft.id); if (r) setDraft({ id: r.id, version: r.version, data: r, dirty: false }); }}>Undo changes</button>
                  <button className="primary" type="button" disabled={!!lockedReason || !draft.dirty} onClick={() => void persist(draft)}>
                    Save room
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card" style={{ position: "sticky", top: 70 }}>
            <h2>Room price preview</h2>
            {!draft ? <p className="muted small">Choose a room to see its indicative price.</p> : !preview ? <p className="muted small">Loading…</p> : "error" in preview && preview.error ? (
              <div className="alert error">{preview.error}</div>
            ) : (
              <>
                <div className="stat-row">
                  <div className="stat"><div className="label">Cost</div><div className="value">{money(preview.cost)}</div></div>
                  <div className="stat"><div className="label">Sell ex VAT</div><div className="value">{money(preview.sell)}</div></div>
                </div>
                <p className="small muted" style={{ marginTop: 8 }}>
                  Worked out on this device with the active rates. The price that counts is the server's, when the quote is priced.
                </p>
                {preview.missing.length > 0 && (
                  <div className="alert warn">Still to fill in: {preview.missing.join(", ")}</div>
                )}
                <div className="table-wrap" style={{ marginTop: 8 }}>
                  <table>
                    <thead><tr><th>Task or material</th><th className="num">Qty</th><th className="num">Sell</th></tr></thead>
                    <tbody>
                      {preview.lines.map((l, i) => (
                        <tr key={i}>
                          <td className="small">{l.task}{l.note ? <div className="muted small">{l.note}</div> : null}</td>
                          <td className="num mono">{l.quantity.toFixed(2)}</td>
                          <td className="num mono">{money(l.sell)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

