import { useState } from "react";
import { gbp, pricingSchema } from "@surveypad/engine";
import { api, download } from "../../api";
import { clearUndo } from "../../undo";
import type { Revision } from "../../types";
import CustomerBody from "./CustomerBody";
import RemoveQuote from "./RemoveQuote";
import { MAX_REVISIONS, errorText, pricedOf, when, type JobPricing } from "./usePricing";

/** The revisions of a quote that has been sent, and the way to the next one. Nothing shows before that. */
export default function QuoteRevisions({ p }: { p: JobPricing }) {
  const { job, revision: cur, revisionNo: no } = p, [ask, setAsk] = useState(false), [shown, setShown] = useState<number | null>(null), [message, setMessage] = useState("");
  if (!cur || (cur.status === "draft" && job.revisions.length < 2)) return null;
  const sent = cur.status !== "draft", accepted = cur.status === "accepted", open = job.revisions.find((r) => r.revisionNo === shown);
  const save = (r: Revision) => download(`/jobs/${job.id}/quote/revisions/${r.revisionNo}/pdf`).then((name) => setMessage(`Saved ${name}.`), (err) => setMessage(errorText(err)));
  const amend = () => p.run(() => api(`/jobs/${job.id}/quote/amend`, { method: "POST", body: {} })).then((ok) => { if (ok) { clearUndo(); setShown(null); } setAsk(false); });
  return (
    <section className="panel stack" style={{ marginBottom: 14, gap: 10 }}>
      <h2 style={{ margin: 0 }}>Quote revisions</h2>
      {sent ? (
        <>
          <div className="note ok">
            <b>Revision {no} {accepted ? "accepted" : "sent"}{cur.sent ? ` ${when(cur.sent.at)}` : ""}.</b> The survey is locked so it matches the quote the customer has.{" "}
            {accepted ? "An accepted quote can't be amended: an admin has to clear the acceptance on the Customer quote tab first."
              : `To change anything, start revision ${no + 1}: everything carries over to edit, with the same job number, and revision ${no} stays here unchanged.`}
          </div>
          {!accepted && !["closed", "cancelled"].includes(job.status) && (
            <div className="row" style={{ gap: 8 }}>
              {no >= MAX_REVISIONS ? <span className="err">This job has reached {MAX_REVISIONS} revisions, the most SurveyPad keeps. Start a new job for further changes.</span>
                : ask ? <><button className="btn primary" disabled={p.busy} onClick={amend}>Start revision {no + 1}</button><button className="btn" onClick={() => setAsk(false)}>Cancel</button></>
                  : <button className="btn primary" onClick={() => setAsk(true)}>Amend quote</button>}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="note warn">
            <b>Revision {no}, started {when(cur.createdAt)}.</b> Change the survey and pricing as needed, then send the quote again from the Customer quote tab. Earlier revisions are kept below. If this revision isn't needed, remove it to go back to revision {no - 1}.
          </div>
          <div className="row" style={{ gap: 8, alignItems: "center" }}><RemoveQuote p={p} /></div>
        </>
      )}
      <div className="tablewrap"><table>
        <thead><tr><th>Rev</th><th>Started</th><th>Sent</th><th>Acumatica</th><th className="num">Total</th><th>Accepted</th><th /></tr></thead>
        <tbody>
          {[...job.revisions].sort((a, b) => b.revisionNo - a.revisionNo).map((r) => (
            <tr key={r.id}>
              <td><b>{r.revisionNo}</b>{r.id === cur.id && <> <span className="tag">Current</span></>}</td>
              <td className="mono" style={{ fontSize: 13 }}>{when(r.createdAt)}</td><td className="mono" style={{ fontSize: 13 }}>{when(r.sent?.at) || "Not sent"}</td>
              <td className="mono">{r.surveySnapshot?.job.acumaticaQuote}</td><td className="num">{gbp(r.status === "draft" ? p.priced.total : r.totals.total)}</td>
              <td>{r.accepted && `By ${r.accepted.byName} ${when(r.accepted.at)}`}</td>
              <td style={{ whiteSpace: "nowrap" }}>
                {r.surveySnapshot && <><button className="btn small" onClick={() => setShown(shown === r.revisionNo ? null : r.revisionNo)}>{shown === r.revisionNo ? "Hide" : "View"}</button>{" "}<button className="btn small" onClick={() => save(r)}>Download</button></>}
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {message && <span className="muted" style={{ fontSize: 13 }}>{message}</span>}
      {open?.surveySnapshot && (
        <div className="panel stack">
          <div className="row" style={{ justifyContent: "space-between" }}><h2 style={{ margin: 0 }}>Revision {open.revisionNo}{open.id === cur.id ? " (current)" : ""}</h2><button className="btn small" onClick={() => setShown(null)}>Close</button></div>
          <CustomerBody
            job={open.surveySnapshot.job} rooms={open.surveySnapshot.rooms} pricing={pricingSchema.parse(open.pricing)} priced={pricedOf(open)} preparedBy={open.surveySnapshot.job.surveyorName ?? open.sent?.byName ?? ""}
            reference={[open.surveySnapshot.job.acumaticaQuote && `Quotation ${open.surveySnapshot.job.acumaticaQuote}`, `Revision ${open.revisionNo}`].filter(Boolean).join(" · ")}
          />
        </div>
      )}
    </section>
  );
}
