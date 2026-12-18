import { Fragment } from "react";
import { CATEGORIES, gbp, wasteTwice, type Category, type Pricing } from "@surveypad/engine";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { useView } from "../../view";
import NumberBox from "./NumberBox";
import { percent, when, type JobPricing } from "./usePricing";

const STATUS = {
  on_target: { tone: "s-ok", text: "On target" }, below_target: { tone: "s-warn", text: "Below target" }, approval_required: { tone: "s-bad", text: "Approval required" },
} as const;
const MAX_MARGIN = 95;
const s = (n: number) => (n === 1 ? "" : "s");

export function WasteWarning({ p }: { p: JobPricing }) {
  const text = wasteTwice(p.priced.lines, p.pricing), cut = text?.indexOf(":") ?? 0;
  return text ? <div className="note warn" style={{ margin: 0 }}><b>{text.slice(0, cut + 1)}</b>{text.slice(cut + 1)}</div> : null;
}

/** What the job makes: margins by category, contribution, approval, and the costs of the job itself. */
export default function Margins({ p }: { p: JobPricing }) {
  const { can } = useAuth(), { viewAs } = useView(), { job, pricing, settings, priced, revision: rev } = p, c = priced.costing;
  const external = pricing.basis === "external", agreed = pricing.basis !== "standard", status = STATUS[c.status], over = pricing.marginOverride;
  const share = (v: number) => percent(c.sell ? (v / c.sell) * 100 : 0), crew = Math.max(c.fitterDays, 1), vans = c.labour + c.employment + c.van;

  const usable = (v: number | null): v is number => v !== null && v >= 0 && v < MAX_MARGIN;
  const setMargin = (k: Category, v: number | null) => {
    if (!usable(v)) return;
    const { [k]: _old, ...rest } = over;
    void p.save(`${k} margin ${v}%`, { marginOverride: v === settings.margins[k] ? rest : { ...rest, [k]: v } });
  };
  const setAll = (v: number | null) => {
    if (usable(v)) void p.save(`All margins ${v}%`, { marginOverride: Object.fromEntries(CATEGORIES.filter((k) => v !== settings.margins[k]).map((k) => [k, v])) });
  };
  const approve = () => p.run(async () => {
    await p.ensurePriced();
    await api(`/jobs/${job.id}/quote/approve`, { method: "POST", body: {} });
  });
  const cost = (k: "hotels" | "parking" | "hire" | "skips" | "otherCosts" | "rebatePct", label: string, step = "1") => (
    <label className="field">
      <span>{label}</span>
      <NumberBox step={step} value={pricing[k]} onSave={(v) => void p.save(label, { [k]: Math.min(Math.max(0, v ?? 0), k === "rebatePct" ? 100 : 1_000_000) } as Partial<Pricing>)} />
    </label>
  );
  const ledger: { label: string; value: number; strong?: boolean }[] = [
    { label: "Materials and labour margin", value: c.sell - c.cost },
    { label: "Additional Job Costs", value: -c.jobCosts },
    { label: "Gross profit", value: c.grossProfit, strong: true },
    ...[{ label: "Customer rebate", value: -c.rebate }, { label: "Other employment costs", value: -c.employment }, { label: "Crown van costs", value: -c.van }].filter((x) => x.value < 0),
    { label: "Contribution", value: c.contribution, strong: true },
  ];
  const autoDays = Math.max(1, Math.floor(c.labour / (settings.fitterDay * c.fitters) + 1e-9));

  return (
    <fieldset disabled={p.locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <section className="panel stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>Margin and contribution</h2>
          <div className="row" style={{ gap: 8 }}>
            <span className={`pill ${status.tone}`}>Contribution {percent(c.contributionPct)} · {status.text}</span>
            {c.status === "approval_required" && (
              p.approved ? <span className="pill s-ok" title={when(rev?.approval?.at)}>Approved by {rev!.approval!.byName}</span>
                : can("approve") && !viewAs ? <button className="btn small primary" disabled={p.busy} onClick={approve}>Approve this price</button>
                  : <span className="muted" style={{ fontSize: 13 }}>Needs admin approval before it is sent or signed</span>
            )}
          </div>
        </div>
        <div className="sumgrid">
          <div className="tablewrap"><table>
            <thead><tr><th>Category</th><th className="num">Cost</th><th className="num">Margin</th><th className="num">Quotation</th></tr></thead>
            <tbody>
              {CATEGORIES.map((k) => {
                const v = c.categories[k], changed = !agreed && over[k] !== undefined;
                return (
                  <tr key={k}>
                    <td>{k}{changed && <span className="tag">Override</span>}</td><td className="num">{gbp(v.cost)}</td>
                    <td className="num">
                      {agreed ? (
                        <>{v.sell ? percent(((v.sell - v.cost) / v.sell) * 100) : "–"}<div className="muted" style={{ fontSize: 11 }}>Target {settings.margins[k]}%</div></>
                      ) : (
                        <>
                          <span className="mgin"><NumberBox step="0.5" max="90" value={over[k] ?? settings.margins[k]} aria-label={`${k} margin percent`} onSave={(n) => setMargin(k, n)} />%</span>
                          {changed && <div className="muted" style={{ fontSize: 11 }}>Default {settings.margins[k]}%</div>}
                        </>
                      )}
                    </td>
                    <td className="num">{gbp(v.sell)}</td>
                  </tr>
                );
              })}
              <tr className="tot"><td>Total</td><td className="num">{gbp(c.cost)}</td><td className="num">{share(c.sell - c.cost)}</td><td className="num">{gbp(c.sell)}</td></tr>
            </tbody>
          </table></div>
          <div style={{ minWidth: 0 }}>
            <dl className="ledger">
              {ledger.map(({ label, value, strong }) => (
                <Fragment key={label}>
                  <dt className={strong ? "strong" : undefined}>{label}</dt>
                  <dd className={strong ? "strong" : undefined}>{gbp(value)}{strong && <> <small>{share(value)}</small></>}</dd>
                </Fragment>
              ))}
            </dl>
            <div className="tablewrap" style={{ marginTop: 12 }}><table className="out">
              <thead><tr><th /><th className="num">Total</th><th className="num">Per fitter per day</th></tr></thead>
              <tbody>
                <tr><td>Labour Budget</td><td className="num">{gbp(c.labour)}</td><td className="num">{gbp(c.labour / crew)}</td></tr>
                <tr>
                  <td><b>Total Labour and Van Related Costs</b><div className="muted" style={{ fontSize: 12 }}>Labour, other employment costs and van costs: the budget if a subcontractor did the work</div></td>
                  <td className="num"><b>{gbp(vans)}</b></td><td className="num"><b>{gbp(vans / crew)}</b></td>
                </tr>
              </tbody>
            </table></div>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 12 }}>
              {c.fitterDays} fitter-day{s(c.fitterDays)}: {c.days} working day{s(c.days)} × {c.fitters} fitter{s(c.fitters)}{c.daysEstimated ? " (days estimated from the labour budget)" : ""}.
            </p>
          </div>
        </div>
        {external ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Priced in Excel: the quotation and the cost budget are what was entered on the Site survey tab, and the margins are what they make. Contribution below {settings.approval}% needs admin approval.</p>
        ) : agreed ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Client template: the quotation is the client's agreed prices and the margins are what those prices make on SurveyPad's costs. Anything not covered by the agreed prices is priced at cost + the default margins. Contribution below {settings.approval}% needs admin approval.</p>
        ) : (
          <>
            <div className="row" style={{ gap: 10, alignItems: "flex-end" }}>
              <label className="field" style={{ flex: "0 0 150px" }}><span>Set all margins to %</span><NumberBox step="0.5" max="90" placeholder="e.g. 40" value={null} onSave={setAll} /></label>
              {Object.keys(over).length ? (
                <>
                  <label className="field" style={{ flex: "1 1 280px" }}>
                    <span>Reason for override</span>
                    <input
                      key={pricing.marginReason} defaultValue={pricing.marginReason} maxLength={500} placeholder="e.g. Framework rate agreed, repeat client, competitive tender"
                      onBlur={(e) => { if (e.target.value !== pricing.marginReason) void p.save("Reason for the margins", { marginReason: e.target.value }); }}
                    />
                  </label>
                  <button className="btn" onClick={() => void p.save("Margins reset", { marginOverride: {}, marginReason: "" })}>Reset to default margins</button>
                </>
              ) : <span className="muted" style={{ fontSize: 13, paddingBottom: 8 }}>Edit a margin in the table to override it for this job only. Defaults are set on the Rates tab.</span>}
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>Margins can be changed for this job; the defaults are set by an admin on the Rates tab. Contribution below {settings.approval}% needs admin approval.</p>
          </>
        )}
        <div className="form">
          <label className="field">
            <span>Working days on site</span>
            <NumberBox step="0.5" value={pricing.days} placeholder={`${autoDays} (auto)`} onSave={(v) => void p.save("Working days on site", { days: v !== null && v > 0 ? Math.min(v, 1000) : null })} />
          </label>
          <label className="field">
            <span>Fitters on site</span>
            <NumberBox step="1" value={pricing.fitters} onSave={(v) => void p.save("Fitters on site", { fitters: Math.min(100, Math.max(1, Math.round(v ?? 1))) })} />
          </label>
          {external ? cost("rebatePct", "Client rebate %", "0.1") : (
            <>
              {cost("hotels", "Hotels £")}{cost("parking", "Parking £")}{cost("hire", "Equipment hire £")}{cost("skips", "Skips and waste £")}
              {cost("otherCosts", "Other job costs £")}{cost("rebatePct", "Customer rebate %", "0.5")}
            </>
          )}
        </div>
        <WasteWarning p={p} />
        <div className="note">
          Labour budget for priced work: <b className="mono">{gbp(c.labour)}</b> over {c.fitterDays} fitter-days, so <b className="mono">{gbp(c.labour / crew)}</b> per fitter-day against a fitter day cost of {gbp(settings.fitterDay)}
          {c.daysEstimated ? " (days estimated from the labour budget)" : ""}. This is the labour budget the scheduler shows once the job is ready to schedule.
        </div>
      </section>
    </fieldset>
  );
}
