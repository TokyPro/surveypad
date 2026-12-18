import { useState } from "react";
import { Link } from "react-router-dom";
import { gbp } from "@surveypad/engine";
import { api, download } from "../../api";
import CustomerBody from "../../components/pricing/CustomerBody";
import Modal from "../../components/pricing/Modal";
import RemoveQuote from "../../components/pricing/RemoveQuote";
import { errorText, projectName, quoteRef, slaPill, usePricing, when, type JobPricing } from "../../components/pricing/usePricing";
import { jobNo } from "../../types";
import { useView } from "../../view";
import { SentPill } from "./PricingTab";
import type { JobTabProps } from "./props";

const METHODS = { verbal: "Verbal", email: "Email", portal: "Portal" } as const;
type Method = keyof typeof METHODS;
/** The mail server can be slow: giving up early would invite a second send. */
const SEND_TIMEOUT = 120_000;
const vatWord = (p: JobPricing) => (p.priced.reverseCharge ? "ex VAT (reverse charge)" : "inc VAT");
/** The time now as a date and time box writes it. */
const localNow = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** The quotation as the customer will read it, and the steps that send it and record the answer. */
export default function CustomerTab({ job, queue, onChanged }: JobTabProps) {
  const p = usePricing(job, queue, onChanged), { me, isAdmin } = useView();
  const [form, setForm] = useState<"" | "send" | "email" | "accept">(""), [message, setMessage] = useState("");
  if (!p) return <div className="panel"><span className="spinner" /></div>;
  const { priced: q, pricing, revision: rev, revisionNo: no } = p;
  if (!q.lines.length) {
    return <div className="panel"><h2>Nothing to show yet</h2><p className="muted">{pricing.basis === "external" ? "Enter the quote on the Site survey tab first." : "Add rooms on the Site survey tab first."}</p></div>;
  }

  const ready = !p.blockers.length, sent = p.locked && !!rev?.sent, waiting = !p.locked || rev?.status === "sent", closed = ["closed", "cancelled"].includes(job.status);
  const pill = slaPill(job, no);
  const savePdf = async () => {
    setMessage("Preparing the PDF…");
    try {
      const current = p.locked ? rev! : await p.ensurePriced();
      setMessage(`Saved ${await download(`/jobs/${job.id}/quote/revisions/${current.revisionNo}/pdf`)}. Open it to print or send.`);
    } catch (err) { setMessage(errorText(err)); }
    onChanged();
  };
  const startSend = () => {
    if (!ready) { p.setError(p.blockers[0]!); return; }
    p.setError(null);
    setForm("send");
  };
  const revised = new Date(rev?.sent?.at ?? rev?.createdAt ?? Date.now()).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const reference = [job.acumaticaQuote && `Quotation ${job.acumaticaQuote}`, no > 1 && `Revision ${no}, ${revised}`].filter(Boolean).join(" · ");
  // A quote already sent shows the rooms and the details it was sent with.
  const snap = p.locked ? rev?.surveySnapshot : null;

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "flex-end", alignItems: "flex-start", gap: 12 }}>
        <div className="stack" style={{ alignItems: "flex-end", gap: 8 }}>
          <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
            {ready && (sent || !p.locked) && <button className="btn" onClick={savePdf}>Save as PDF to print</button>}
            {ready && !p.locked && <button className="btn" onClick={() => { setMessage(""); setForm(form === "email" ? "" : "email"); }}>Email to customer</button>}
            {ready && waiting && !closed && <button className={`btn${sent ? " primary" : ""}`} onClick={() => { p.setError(null); setForm("accept"); }}>Quote accepted</button>}
            {!p.locked && form !== "send" && <button className="btn primary" onClick={startSend}>Mark quote sent</button>}
          </div>
          {!p.locked && <div className="row" style={{ gap: 8, justifyContent: "flex-end", alignItems: "center" }}><RemoveQuote p={p} /></div>}
          {sent ? <SentPill p={p} /> : form === "send" ? <SendForm p={p} onClose={() => setForm("")} /> : <span className={`pill ${pill.tone}`}>{pill.text}</span>}
          {p.error && form !== "accept" && <div className="err" role="alert">{p.error}</div>}
        </div>
      </div>
      {message && <div className="muted" style={{ fontSize: 13 }}>{message}</div>}
      {sent && rev!.sent!.delivery?.provider === "dev-outbox" && (
        <div className="note warn">No mail server is set up: the quote is recorded as sent but the customer received no email. Save the PDF and send it to them.</div>
      )}
      {form === "email" && ready && !p.locked && (
        <EmailPanel p={p} onSent={() => { setForm(""); setMessage("Marked as sent. Add the Acumatica quote number in Job details if there is one."); }} />
      )}
      {form === "accept" && <AcceptForm p={p} onClose={() => setForm("")} />}

      <CustomerBody
        job={snap?.job ?? job} rooms={snap?.rooms ?? p.rooms} pricing={pricing} priced={q} reference={reference} preparedBy={snap?.job.surveyorName ?? job.surveyorName ?? me.name}
        choice={pricing.basis !== "external" && pricing.basis !== "pricelist" && (
          <div className="row noprint" style={{ justifyContent: "flex-end", marginBottom: -6 }}>
            <label className="check">
              <input type="checkbox" disabled={p.locked} checked={pricing.showRoomPrices} onChange={(e) => void p.save("Price of each room on the quote", { showRoomPrices: e.target.checked })} />
              {" "}Show the price of each room, split into materials, consumables, labour and other
            </label>
          </div>
        )}
        editor={p.locked ? undefined : (
          <label className="field">
            <span>Text for the customer (appears on the quote and the PDF below the last pricing item)</span>
            <textarea
              key={pricing.quoteText} rows={3} maxLength={4000} defaultValue={pricing.quoteText} placeholder="Optional, for example exclusions, access, details of stage payments or timing notes"
              onBlur={(e) => { const text = e.target.value.trimEnd(); if (text !== pricing.quoteText) void p.save("Text for the customer", { quoteText: text }); }}
            />
          </label>
        )}
      />

      {rev?.accepted ? (
        <div className="panel stack">
          <div className="note ok">Accepted by {rev.accepted.byName} on {when(rev.accepted.at)}{howAccepted(rev.accepted)}. Total {gbp(q.total)} {vatWord(p)}.</div>
          {isAdmin && job.status === "accepted" && (
            <div><button className="btn small" disabled={p.busy} onClick={() => p.run(() => api(`/jobs/${job.id}/quote/accept/clear`, { method: "POST", body: {} }))}>Clear acceptance</button></div>
          )}
        </div>
      ) : !ready && <div className="panel stack"><h2>Customer sign-off</h2><Blockers p={p} /></div>}
    </div>
  );
}

function howAccepted(a: { method?: Method; poReceived?: boolean }): string {
  const how = [a.method && METHODS[a.method], a.poReceived && "PO received"].filter(Boolean).join(", ");
  return how && ` (${how})`;
}

function Blockers({ p }: { p: JobPricing }) {
  return <div className="note bad">The quote can't be accepted yet.<ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{p.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>;
}

/** Records a quote sent outside SurveyPad: Acumatica's number and when it left. */
function SendForm({ p, onClose }: { p: JobPricing; onClose: () => void }) {
  const [number, setNumber] = useState(p.job.acumaticaQuote), [opened] = useState(localNow), [at, setAt] = useState(opened);
  const save = async () => {
    const sentAt = new Date(at);
    if (!at || Number.isNaN(sentAt.getTime())) { p.setError("Enter when the quote was sent."); return; }
    if (sentAt.getTime() > Date.now() + 60_000) { p.setError("The sent time can't be in the future."); return; }
    const ok = await p.run(async () => {
      await p.ensurePriced();
      // Left as it was: sent now, to the second.
      const time = at === opened ? {} : { sentAt: sentAt.toISOString() };
      await api(`/jobs/${p.job.id}/quote/send`, { method: "POST", timeout: SEND_TIMEOUT, body: { by: "hand", acumaticaQuote: number.trim(), ...time } });
    });
    if (ok) onClose();
  };
  return (
    <form className="row" style={{ justifyContent: "flex-end" }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className="field"><span>Acumatica quote no.</span><input maxLength={50} placeholder="e.g. 0000078161" value={number} onChange={(e) => setNumber(e.target.value)} /></label>
      <label className="field"><span>Sent</span><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
      <button className="btn primary" type="submit" disabled={p.busy}>Save</button>
      <button className="btn" type="button" onClick={() => { p.setError(null); onClose(); }}>Cancel</button>
    </form>
  );
}

/** The server sends the quotation itself, with its PDF attached, and marks it as sent. */
function EmailPanel({ p, onSent }: { p: JobPricing; onSent: () => void }) {
  const { job } = p, usable = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(job.clientEmail);
  const send = async () => {
    const ok = await p.run(async () => {
      await p.ensurePriced();
      await api(`/jobs/${job.id}/quote/send`, { method: "POST", timeout: SEND_TIMEOUT, body: { by: "email" } });
    });
    if (ok) onSent();
  };
  return (
    <div className="panel stack" style={{ gap: 8, marginTop: 8 }}>
      <h3 style={{ margin: 0 }}>Email the quotation</h3>
      {usable ? (
        <>
          <p style={{ margin: 0 }}>To: <b>{job.clientEmail}</b></p>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Quotation {quoteRef(job, p.revisionNo)} for {projectName(job)} goes as a PDF attached to an email with the quote summary. Replies come to you. Sending it marks the quote as sent.
          </p>
          <div><button className="btn primary" disabled={p.busy} onClick={send}>{p.busy ? "Sending…" : "Send the email"}</button></div>
        </>
      ) : (
        <>
          <div className="note warn" style={{ margin: 0 }}>Add the client email address (for quotation) in Job details first.</div>
          <div><Link className="btn small" to={`/jobs/${job.id}/survey`}>Open Job details</Link></div>
        </>
      )}
    </div>
  );
}

/** Who accepted the quote and how. A quote not marked as sent yet is marked as sent now. */
function AcceptForm({ p, onClose }: { p: JobPricing; onClose: () => void }) {
  const { job } = p, [by, setBy] = useState(""), [method, setMethod] = useState<Method | null>(null), [poReceived, setPo] = useState(false), [error, setError] = useState("");
  const record = async () => {
    setError(!by.trim() ? "Enter who accepted the quote." : !method ? "Choose how it was accepted." : "");
    if (!by.trim() || !method) return;
    const ok = await p.run(async () => {
      if (!p.locked) {
        await p.ensurePriced();
        await api(`/jobs/${job.id}/quote/send`, { method: "POST", timeout: SEND_TIMEOUT, body: { by: "hand" } });
      }
      await api(`/jobs/${job.id}/quote/accept`, { method: "POST", body: { acceptedBy: by.trim(), method, poReceived } });
    });
    if (ok) onClose();
  };
  return (
    <Modal title={`Quote accepted: ${jobNo(job.number)}`} onClose={onClose}>
      <p style={{ margin: 0 }}>{projectName(job)} for {job.clientName}. Total {gbp(p.priced.total)} {vatWord(p)}.</p>
      {p.blockers.length ? (
        <><Blockers p={p} /><div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Close</button></div></>
      ) : (
        <>
          <label className="field"><span>Accepted by</span><input autoFocus autoComplete="off" maxLength={200} placeholder="Name of the person who accepted" value={by} onChange={(e) => setBy(e.target.value)} /></label>
          <div className="field">
            <span>Method of acceptance</span>
            <div className="row" style={{ gap: 14 }}>
              {(Object.keys(METHODS) as Method[]).map((k) => (
                <label key={k} className="check"><input type="radio" name="accept-method" checked={method === k} onChange={() => setMethod(k)} /> {METHODS[k]}</label>
              ))}
            </div>
          </div>
          <label className="check"><input type="checkbox" checked={poReceived} onChange={(e) => setPo(e.target.checked)} /> PO received</label>
          {(error || p.error) && <div className="err" role="alert">{error || p.error}</div>}
          <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
            <button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={p.busy} onClick={record}>Record acceptance</button>
          </div>
        </>
      )}
    </Modal>
  );
}
