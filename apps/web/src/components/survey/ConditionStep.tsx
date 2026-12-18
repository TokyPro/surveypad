import { useState } from "react";
import { FINISH, gbp, isLatexRate, type Room } from "@surveypad/engine";
import type { StepProps } from "./context";
import { NumBox, PickOther, Tick, between, money0 } from "./inputs";
import { byName, unitCost } from "./products";

export const EXISTING = {
  none: "Bare subfloor, nothing to lift", carpet: "Carpet or carpet tiles", vinyl: "Vinyl or safety vinyl", lvt: "Vinyl tiles", timber: "Timber or laminate", ceramic: "Ceramic or stone tiles", other: "Other",
};
export const SUBFLOOR_TYPE = { timber: "Timber", metal: "Metal", concrete: "Concrete", quarry: "Quarry tiles", ceramic: "Ceramic tiles", other: "Other" };
export const SUBFLOOR = { sound: "Sound, ready to lay", latex: "Minor defects, smooth with latex", ply: "Timber boards, ply overlay needed", screed: "Screed damaged, repair and latex" };

const repairOf = (r: Room) => r.repairPct ?? (r.subfloor === "sound" ? 0 : 100);
const PREPARATION = { dpm: "Surface DPM", latex: "Latex", ply: "Ply" } as const;
type Prep = keyof typeof PREPARATION;

/**
 * A wet reading needs a DPM and latex, and the condition may need latex or ply: they are ticked here, and unticked again
 * when the reading or the condition changes back. What was ticked by hand stays.
 */
export function withPreparation(r: Room): { room: Room; removed: string[] } {
  const wet = (r.moisture ?? 0) > 75, auto = new Set<Prep>(r.autoPrep), removed: string[] = [], next = { ...r };
  const want: Record<Prep, boolean> = { dpm: wet, latex: wet || r.subfloor === "latex" || r.subfloor === "screed", ply: r.subfloor === "ply" };
  for (const k of ["dpm", "latex", "ply"] as const) {
    if (want[k] && !next[k]) { next[k] = true; auto.add(k); }
    else if (!want[k] && next[k] && auto.has(k)) { next[k] = false; auto.delete(k); removed.push(PREPARATION[k]); }
    else if (!next[k]) auto.delete(k);
  }
  return { room: { ...next, autoPrep: [...auto] }, removed };
}

/** `onAsbestos`: a building-wide answer also fills the rooms not answered yet. */
export function ConditionStep({ room, onChange, ctx, onAsbestos }: StepProps & { onAsbestos: (v: Room["asbestos"]) => void }) {
  const [removed, setRemoved] = useState<string[]>([]);
  const set = (patch: Partial<Room>) => onChange({ ...room, ...patch });
  const tick = (k: "uplift" | Prep, v: boolean) => { setRemoved([]); set({ [k]: v, autoPrep: room.autoPrep.filter((x) => x !== k) }); };
  const prepare = (r: Room) => { const p = withPreparation(r); setRemoved(p.removed); return p.room; };
  const setCondition = (subfloor: Room["subfloor"]) => {
    const r = prepare({ ...room, subfloor });
    onChange(subfloor === "sound" ? { ...r, ply: false, repairPct: 0 } : repairOf(r) === 0 ? { ...r, repairPct: 100 } : r);
  };
  const moisture = room.moisture ?? 0, latexed = room.latex || (room.dpm && room.kind === "room"), standard = FINISH[room.finish].latex, many = removed.length > 1;
  const latexes = ctx.rates.filter(isLatexRate).sort((a, b) => byName(a.task, b.task)), latex = latexes.some((x) => x.task === room.latexTask) ? room.latexTask : standard;
  const cost = (task: string) => unitCost(ctx.rates.find((x) => x.task === task), ctx.settings?.margins);
  return (
    <>
      <div className="form">
        <label className="field wide"><span>Existing floor</span>
          <PickOther value={room.existing} options={EXISTING} blank="Choose what's there now" other={room.existingOther} placeholder="Describe the existing floor" label="Describe the existing floor"
            onValue={(v) => set({ existing: v as Room["existing"], ...(v ? { uplift: v !== "none" } : {}) })} onOther={(existingOther) => set({ existingOther })} />
        </label>
        <label className="field"><span>Existing subfloor</span>
          <PickOther value={room.subfloorType} options={SUBFLOOR_TYPE} blank="Choose (required)" other={room.subfloorTypeOther} placeholder="Describe the subfloor" label="Describe the existing subfloor"
            onValue={(v) => set({ subfloorType: v as Room["subfloorType"] })} onOther={(subfloorTypeOther) => set({ subfloorTypeOther })} />
        </label>
        <label className="field"><span>Moisture (% RH)</span>
          <NumBox max={100} step="any" placeholder="Optional" value={room.moisture} check={between(0, 100, "Enter 0 to 100.")} onChange={(v) => onChange(prepare({ ...room, moisture: v }))} />
        </label>
        {moisture > 65 && <div id="moistWarn" className="field full"><div className="note warn" style={{ margin: 0 }}>High Relative Humidity, floor may need to be dried out before new floorcovering can be installed.</div></div>}
        <label className="field wide"><span>Subfloor condition</span>
          <select value={room.subfloor} onChange={(e) => setCondition(e.target.value as Room["subfloor"])}><option value="">Choose condition (required)</option>{Object.entries(SUBFLOOR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="field wide"><span>Subfloor area to repair or replace (approx. %)</span>
          <NumBox max={100} step={5} value={repairOf(room)} check={between(0, 100, "Enter 0 to 100.")} onChange={(repairPct) => set({ repairPct })} />
          <small className="muted">Latex and ply are priced on this share of the floor area.</small>
        </label>
      </div>
      <div className="field"><span>Preparation</span>
        <div className="checks">
          <Tick label="Uplift and recycle existing" checked={room.uplift} onChange={(v) => tick("uplift", v)} />
          {room.uplift && (
            <span className="row" style={{ gap: 6, alignItems: "center", display: "inline-flex" }}>
              <Tick label="Waste Disposal & Recycling Cost" checked={room.wasteDisposal} onChange={(wasteDisposal) => set({ wasteDisposal })} />
              <label style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>£<NumBox style={{ width: 90 }} aria-label="Waste Disposal and Recycling cost £" disabled={!room.wasteDisposal} value={room.wasteDisposalCost ?? 0} check={money0} onChange={(wasteDisposalCost) => set({ wasteDisposalCost })} /></label>
            </span>
          )}
          <Tick label="Prime and latex smooth" checked={room.latex} onChange={(v) => tick("latex", v)} />
          <Tick label="6mm ply overlay" checked={room.ply} onChange={(v) => tick("ply", v)} />
          <Tick label="Apply Surface DPM" checked={room.dpm} onChange={(v) => tick("dpm", v)} />
        </div>
      </div>
      {removed.length > 0 && <div className="note warn" role="status">{removed.join(" and ")} unticked: SurveyPad had added {many ? "them" : "it"} for the earlier reading or condition. Tick {many ? "them" : "it"} again if still needed.</div>}
      {room.uplift && <Tick label="Existing floor is stuck down (uplift rate +50%)" checked={room.upliftStuck} onChange={(upliftStuck) => set({ upliftStuck })} />}
      {latexed && <>
        <label className="field" style={{ maxWidth: 520 }}><span>Latex product</span>
          <select value={latex} onChange={(e) => set({ latexTask: e.target.value === standard ? "" : e.target.value })}>
            {latexes.map((x) => <option key={x.task} value={x.task}>{x.task} · {gbp(unitCost(x, ctx.settings?.margins))}/m²{x.task === standard ? " (standard for this finish)" : ""}</option>)}
          </select>
        </label>
        <label className="field" style={{ maxWidth: 360 }}><span>Latex application depth 100% = standard</span>
          <NumBox min={10} max={400} step={5} value={room.latexDepthPct} check={between(10, 400, "Enter 10 to 400.")} onChange={(v) => v !== null && set({ latexDepthPct: v })} />
          <small className="muted" id="latexMm">Priced for the standard 3 mm. {Math.round(room.latexDepthPct)}% ≈ {((3 * room.latexDepthPct) / 100).toFixed(1)} mm average.</small>
        </label>
      </>}
      {room.ply && (
        <label className="field" style={{ maxWidth: 360 }}><span>Plywood cost per m² (£)</span>
          <NumBox value={room.plyRate} check={money0} placeholder={`${gbp(cost("Plywood - 6mm for Subfloor"))} standard (high grade)`} onChange={(plyRate) => set({ plyRate })} />
          <small className="muted">Leave blank for the standard high-grade price, or enter the price of the grade you'll use.</small>
        </label>
      )}
      {moisture > 75 && !room.dpm && <div className="note bad">Moisture {moisture}% RH is above 75%. A surface DPM is needed before adhesives or latex.</div>}
      {room.uplift && (
        <div className="stack" style={{ gap: 8 }}>
          <label className="field" style={{ maxWidth: 520 }}><span>Asbestos check before uplift (required)</span>
            <select value={room.asbestos} onChange={(e) => { const v = e.target.value as Room["asbestos"]; set({ asbestos: v }); if (v && v !== "acm") onAsbestos(v); }}>
              <option value="">Choose (required)</option><option value="clear">Asbestos register checked: no ACMs in this area</option><option value="post2000">Building constructed after 2000</option><option value="acm">ACMs present or suspected</option>
            </select>
            <small className="muted">Fills in the other rooms on this job that aren't answered yet. "ACMs present" applies to this room only.</small>
          </label>
          {room.asbestos === "acm" && <div className="note bad">Asbestos present or suspected. Crown fitters must not lift this floor. Untick uplift and note the exclusion, or refer the uplift to a licensed contractor.</div>}
        </div>
      )}
    </>
  );
}
