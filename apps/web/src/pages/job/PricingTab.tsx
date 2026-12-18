import { useState } from "react";
import { CATEGORIES, agreedPrices, gbp, type Line } from "@surveypad/engine";
import { download } from "../../api";
import Acumatica from "../../components/pricing/Acumatica";
import { Totals } from "../../components/pricing/CustomerBody";
import Ledger, { OwnCosts } from "../../components/pricing/Ledger";
import Margins, { WasteWarning } from "../../components/pricing/Margins";
import QuoteRevisions from "../../components/pricing/QuoteRevisions";
import { errorText, percent, projectName, siteLine, slaPill, usePricing, when, type JobPricing } from "../../components/pricing/usePricing";
import { jobNo, type VersionedRoom } from "../../types";
import { useView } from "../../view";
import type { JobTabProps } from "./props";

/** The internal side of the quote: costs, margins, contribution and the rows for Acumatica. */
export default function PricingTab({ job, queue, onChanged }: JobTabProps) {
  const p = usePricing(job, queue, onChanged), { me } = useView(), [message, setMessage] = useState("");
  if (!p) return <div className="panel"><span className="spinner" /></div>;
  const { priced: q, pricing, revisionNo: no } = p, external = pricing.basis === "external";
  if (!q.lines.length) {
    return <div className="panel"><h2>No survey data</h2><p className="muted">{external ? "Enter the quote lines and the cost budget on the Site survey tab first." : "Add rooms on the Site survey tab first."}</p></div>;
  }

  const savePdf = async () => {
    setMessage("Preparing the PDF…");
    try { setMessage(`Saved ${await download(`/jobs/${job.id}/quote/pricing/pdf`)}.`); } catch (err) { setMessage(errorText(err)); }
  };
  const missing = q.lines.filter((l) => l.missingRate), pill = slaPill(job, no), sent = p.locked && !!p.revision?.sent;
  const refer = !!job.surveyedAt && !p.locked && q.costing.status === "approval_required" && !p.approved, method = methodName(p);
  return (
    <div className="stack">
      <div className="qhead">
        <div>
          <div className="eyebrow">Pricing · {jobNo(job.number)} · internal, not for the customer</div>
          <h1>{job.clientName}</h1>
          <div className="muted">{[projectName(job), siteLine(job)].filter(Boolean).join(", ")}</div>
          <div className="ref">Prepared {when(Date.now())} · {job.surveyorName ?? me.name} · {q.area.toFixed(1)} m²</div>
        </div>
        <div className="stack" style={{ alignItems: "flex-end" }}>
          <button className="btn" onClick={savePdf}>Save as PDF</button>
          {message && <span className="muted" style={{ fontSize: 12 }}>{message}</span>}
          {method && <div className="muted" style={{ fontSize: 13, maxWidth: 300 }}>Pricing method: <b>{method}</b> (changed at the top of the Site survey tab)</div>}
          <label className="field" style={{ width: "min(300px,100%)" }}>
            <span>VAT</span>
            <select disabled={p.locked} value={pricing.reverseCharge ? "drc" : ""} onChange={(e) => void p.save("VAT", { reverseCharge: e.target.value === "drc" })}>
              <option value="">Standard rate {q.vatPct}%</option>
              <option value="drc">Domestic reverse charge (main contractor)</option>
            </select>
          </label>
          {sent ? <SentPill p={p} /> : <span className={`pill ${pill.tone}`}>{pill.text}</span>}
        </div>
      </div>
      {p.error && <div className="note bad" role="alert">{p.error}</div>}
      {refer && (
        <div className="note bad" style={{ margin: "0 0 12px" }}>
          <b>Refer this job for admin approval.</b> Contribution is {percent(q.costing.contributionPct)}, below the {p.settings.approval}% approval level. An admin must approve the price on the Pricing tab before the quote can be sent.
        </div>
      )}
      <WasteWarning p={p} />
      {missing.length > 0 && <div className="note bad">{missing.length} line{missing.length > 1 ? "s need" : " needs"} a cost rate: {names(missing)}.</div>}
      {q.warnings.filter((w) => !w.startsWith("Check the waste costs")).map((w) => <div key={w} className="note warn">{w}.</div>)}
      <OwnCosts lines={q.lines} />
      <TemplateNotes p={p} />
      {sent && <div className="note" style={{ fontSize: 13 }}>Task rates on this job are fixed at what they were when the quote was sent. Later rate uploads don't change it.</div>}
      {sent && <div className="note">Revision {no} has been {p.revision!.accepted ? "accepted" : "sent"}, so its prices are locked. To change them, amend the quote.</div>}
      {!p.locked && no > 1 && <div className="note warn">Revision {no}: send it again when the changes are done.</div>}
      <QuoteRevisions p={p} />
      <Margins p={p} />
      <Ledger p={p} />
      <Totals p={q}>{q.area > 0 && <span className="muted" style={{ gridColumn: "1/-1", fontSize: 12 }}>{gbp(q.subtotal / q.area)} per m² ex VAT, all-in</span>}</Totals>
      <Acumatica p={p} />
    </div>
  );
}

const names = (lines: Line[]) => [...new Set(lines.map((l) => `${l.room}, ${l.task}${l.priceSource === "surveyor" ? " (surveyor's price)" : ""}`))].join("; ");

function methodName({ pricing, template, priceList }: JobPricing): string {
  if (pricing.basis === "external") return "priced outside SurveyPad (Excel)";
  if (pricing.basis === "fixed") return template?.name ?? "fixed price room template";
  if (pricing.basis === "pricelist") return priceList?.name || priceList?.client || "client price list";
  return "";
}

export function SentPill({ p }: { p: JobPricing }) {
  return (
    <span className="pill s-ok">
      {p.revisionNo > 1 ? `Revision ${p.revisionNo} · ` : ""}Sent {when(p.revision!.sent!.at)}{p.job.acumaticaQuote ? ` · Acumatica ${p.job.acumaticaQuote}` : ""}
    </span>
  );
}

const small = { fontSize: 13 };
/** Jobs priced from a client's fixed prices or price list: what is covered, and what to check. */
function TemplateNotes({ p }: { p: JobPricing }) {
  return p.pricing.basis === "fixed" ? <FixedNotes p={p} /> : p.pricing.basis === "pricelist" && p.priceList ? <ListNotes p={p} /> : null;
}

function FixedNotes({ p: { rooms, priced: q, template: t } }: { p: JobPricing }) {
  const none = rooms.filter((r) => !agreedPrices(r, t)), own = rooms.filter((r) => r.fixedOwn), noCost = q.lines.filter((l) => l.priceSource === "room" && !l.cost && l.sell);
  const changes = (r: VersionedRoom) => {
    const base = r.kind === "stairs" ? t?.stairs : t?.room;
    return CATEGORIES.filter((c) => r.fixedOwn![c] !== (base?.[c] ?? 0)).map((c) => `${c.toLowerCase()} ${gbp(r.fixedOwn![c])} (template ${gbp(base?.[c] ?? 0)})`).join(", ");
  };
  return (
    <>
      <div className="note" style={small}>
        Fixed price rooms from <b>{t?.name ?? "the client template"}</b>. Each room is priced at its fixed materials, labour, consumables and other whatever its size; add-on works on steps 6 and 7 are priced at cost + margin. Costs are SurveyPad's, so the margins below are the real margins at the fixed prices.
      </div>
      {none.length > 0 && (
        <div className="note warn" style={small}>
          No fixed price, so priced at cost + margin: {none.map((r) => r.name).join(", ")}.{none.some((r) => r.kind === "stairs") && " Stairways only have fixed prices if the template's Stairway column has them."}
        </div>
      )}
      {own.length > 0 && (
        <div className="note warn" style={small}>
          <b>Fixed prices changed by the surveyor:</b> {own.map((r) => `${r.name}: ${changes(r)}${r.fixedOwn!.reason ? `, reason: ${r.fixedOwn!.reason}` : ""}`).join("; ")}. Check these for the office check.
        </div>
      )}
      {noCost.length > 0 && <div className="note warn" style={small}>Fixed price with no cost in SurveyPad: {names(noCost)}.</div>}
    </>
  );
}

function ListNotes({ p: { rooms, priced: q, priceList } }: { p: JobPricing }) {
  const list = priceList!, off = q.lines.filter((l) => l.priceSource === "standard" || l.priceSource === "surveyor"), noItem = rooms.filter((r) => !r.priceItem), assumed = q.lines.filter((l) => l.assumed);
  return (
    <>
      <div className="note" style={small}>
        Priced from <b>{list.name || list.client}</b> ({list.client}{list.rebate ? `, rebate ${list.rebate}%` : ""}). Costs are SurveyPad's, so the margins below are the real margins at the agreed prices.
      </div>
      {noItem.length > 0 && <div className="note bad">No client price item chosen for the floor finish in {noItem.map((r) => r.name).join(", ")}: priced at Crown's price until one is chosen on step 5.</div>}
      {off.length > 0 && (
        <div className="note warn"><b>Not on the client's price list:</b> {names(off)}. Priced at Crown's price unless the surveyor has set one in the breakdown below. Check these for the office check.</div>
      )}
      {assumed.length > 0 && <div className="note warn" style={small}>Assumed cost (no material cost on the price list): {names(assumed)}.</div>}
    </>
  );
}
