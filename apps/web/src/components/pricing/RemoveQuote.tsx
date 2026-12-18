import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { clearUndo } from "../../undo";
import { useView } from "../../view";
import { jobNo } from "../../types";
import Modal from "./Modal";
import { errorText, projectName, type JobPricing } from "./usePricing";

/** Removes a revision that was never sent, or the whole job while its first quote has not been sent. */
export default function RemoveQuote({ p }: { p: JobPricing }) {
  const { job, revision: rev, revisionNo: no } = p, { me, isAdmin } = useView(), navigate = useNavigate(), qc = useQueryClient();
  const [ask, setAsk] = useState(false), [typed, setTyped] = useState(""), [error, setError] = useState(""), ref = jobNo(job.number);
  if (p.locked) return null;
  if (rev && no > 1) {
    const remove = () => p.run(() => api(`/jobs/${job.id}/quote/revisions/current`, { method: "DELETE" })).then((ok) => { if (ok) clearUndo(); setAsk(false); });
    return ask ? (
      <>
        <span className="err" style={{ fontSize: 13 }}>Remove revision {no}? Its changes are lost and the job goes back to revision {no - 1} as it was sent.</span>
        <button className="btn small danger" disabled={p.busy} onClick={remove}>Yes, remove it</button><button className="btn small" onClick={() => setAsk(false)}>Keep it</button>
      </>
    ) : <button className="btn small danger" onClick={() => setAsk(true)}>Remove revision {no}</button>;
  }
  if (job.firstSentAt || !(isAdmin || job.surveyorId === me.id)) return null;
  const remove = async () => {
    try {
      await api(`/jobs/${job.id}`, { method: "DELETE" });
      clearUndo();
      await qc.invalidateQueries({ queryKey: ["jobs"] });
      navigate("/");
    } catch (err) { setError(errorText(err)); }
  };
  const same = typed.trim().toUpperCase() === ref;
  return (
    <>
      <button className="btn small danger" onClick={() => setAsk(true)}>Remove quote (deletes the job)</button>
      {ask && (
        <Modal title={`Delete ${ref}?`} onClose={() => setAsk(false)}>
          <p style={{ margin: 0 }}>{projectName(job)} for {job.clientName}.</p>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>This permanently removes the job, its rooms, photos and quote from SurveyPad. It can't be undone. If it might be needed again, put it on hold or cancel it instead.</p>
          <label className="field"><span>Type {ref} to confirm</span><input autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && same) void remove(); }} /></label>
          {error && <div className="err">{error}</div>}
          <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><button className="btn" onClick={() => setAsk(false)}>Keep the job</button><button className="btn danger" disabled={!same} onClick={remove}>Delete permanently</button></div>
        </Modal>
      )}
    </>
  );
}
