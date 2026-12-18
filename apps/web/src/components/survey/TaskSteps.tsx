import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, MOVE_FURNITURE, OBSTACLE, OBSTACLES, extraQuantity, gbp, num, r2, type Category, type Obstacle, type Rate, type Room } from "@surveypad/engine";
import type { StepProps, SurveyContext } from "./context";
import { NumBox, money0 } from "./inputs";
import { byName, canAdd, sentence, unitCost } from "./products";

type Extra = Room["extras"][number];
const CUSTOM = "__custom";
const priceOf = (r: Rate, ctx: SurveyContext) =>
  (r.cost === null ? "priced per job" : `${r.basis === "sell" ? `${gbp(r.cost)} charged` : gbp(unitCost(r, ctx.settings?.margins))} per ${r.unit || "unit"}`);

/** Step 6: any task of the rate book, or an item described and priced by hand. */
export function TasksStep({ room, onChange, ctx }: StepProps) {
  const [find, setFind] = useState(""), added = useRef<string | null>(null), list = useRef<HTMLDivElement>(null), what = room.kind === "stairs" ? "stairway" : "room";
  const offered = useMemo(() => ctx.rates.filter(canAdd), [ctx.rates]);
  const groups = useMemo(() => {
    const g = new Map<string, Rate[]>();
    for (const r of offered) { const k = r.group || "OTHER"; g.set(k, [...(g.get(k) ?? []), r]); }
    return [...g];
  }, [offered]);
  useEffect(() => {
    if (!added.current) return;
    list.current?.querySelector<HTMLInputElement>(`[data-task="${added.current}"] input[type=number]`)?.focus();
    added.current = null;
  }, [room.extras]);
  const add = (task: string) => {
    const id = crypto.randomUUID(), rate = ctx.rates.find((r) => r.task === task);
    const extra: Extra = { id, task: task === CUSTOM ? null : task, description: "", quantity: 1, per: null, rate: null, category: "Labour", template: false };
    if (rate) extra.quantity = measured(room, rate.unit);
    added.current = id;
    setFind("");
    onChange({ ...room, extras: [...room.extras, extra] });
  };
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean), full = room.extras.length >= 100;
  const hits = words.length ? offered.filter((r) => words.every((w) => r.task.toLowerCase().includes(w) || r.group.toLowerCase().includes(w))).sort((a, b) => byName(a.task, b.task)).slice(0, 15) : [];
  return (
    <>
      <p className="muted" style={{ margin: 0 }}>Anything not covered by the other steps, such as cleaning the new floor. Each task is added on top at Crown's rate and margin and shows on the Pricing tab and in the Acumatica rows.</p>
      <label className="field" style={{ maxWidth: 640 }}><span>Add a task or material</span>
        <select id="taskAdd" value="" disabled={full} onChange={(e) => e.target.value && add(e.target.value)}>
          <option value="">Choose from the Rates workbook ({offered.length})</option><option value={CUSTOM}>Custom item (describe and price)</option>
          {groups.map(([g, rows]) => <optgroup key={g} label={sentence(g)}>{rows.map((r) => <option key={r.task} value={r.task}>{r.task} · {priceOf(r, ctx)}</option>)}</optgroup>)}
        </select>
      </label>
      <label className="field" style={{ maxWidth: 520 }}><span>Or find a task</span><input id="taskFind" type="search" autoComplete="off" placeholder="For example: clean, labour, paint" value={find} onChange={(e) => setFind(e.target.value)} /></label>
      <div id="taskHits">
        {words.length > 0 && !hits.length && <p className="muted" style={{ margin: 0 }}>No task matches "{find.trim().toLowerCase()}". Add a custom item instead.</p>}
        {hits.length > 0 && <div className="stack" style={{ gap: 6 }}>{hits.map((r) => (
          <button key={r.task} type="button" className="btn small" disabled={full} style={{ justifyContent: "space-between", textAlign: "left", width: "100%", maxWidth: 640 }} onClick={() => add(r.task)}><span>+ {r.task}</span><span className="muted">{priceOf(r, ctx)}</span></button>
        ))}</div>}
      </div>
      <div className="row" style={{ gap: 8 }}><button type="button" className="btn small" disabled={full} onClick={() => add(CUSTOM)}>Add a custom item</button></div>
      {room.extras.length ? (
        <div ref={list} className="stack" style={{ gap: 8 }}>
          <div className="phhead"><span>Tasks on this {what}</span></div>
          {room.extras.map((x) => <TaskRow key={x.id} extra={x} room={room} ctx={ctx} onChange={(next) => onChange({ ...room, extras: next ? room.extras.map((y) => (y.id === x.id ? next : y)) : room.extras.filter((y) => y.id !== x.id) })} />)}
        </div>
      ) : <p className="muted" style={{ margin: 0 }}>No other tasks on this {what}.</p>}
    </>
  );
}
/** A task priced by the m2 or the metre starts at the size of the room. */
function measured(room: Room, unit: string): number {
  const at = (per: "area" | "perimeter") => r2(extraQuantity(room, { per, quantity: 1 } as Extra)) || 1;
  return unit === "m2" ? at("area") : unit === "lm" ? at("perimeter") : 1;
}

function TaskRow({ extra: x, room, ctx, onChange }: { extra: Extra; room: Room; ctx: SurveyContext; onChange: (x: Extra | null) => void }) {
  const [section, setSection] = useState<string | null>(null);
  const groups = useMemo(() => {
    const g = new Map<string, string[]>();
    for (const r of ctx.rates) if (canAdd(r) || r.task === x.task) { const k = sentence(r.group || "OTHER"); g.set(k, [...(g.get(k) ?? []), r.task]); }
    const known = x.task === null || ctx.rates.some((r) => r.task === x.task);
    return [["Custom item", [CUSTOM]], ...(known ? [] : [["Not in the rate book", [x.task!]]]), ...[...g].sort((a, b) => byName(a[0], b[0])).map(([k, t]) => [k, [...t].sort(byName)])] as [string, string[]][];
  }, [ctx.rates, x.task]);
  const value = x.task ?? CUSTOM, own = groups.find(([, t]) => t.includes(value))?.[0] ?? "Custom item", shown = section ?? own, tasks = groups.find(([k]) => k === shown)?.[1] ?? [];
  const rate = ctx.rates.find((r) => r.task === x.task), custom = x.task === null, byHand = custom || rate?.cost === null;
  const choose = (v: string) => {
    const next = ctx.rates.find((r) => r.task === v);
    setSection(null);
    onChange({ ...x, task: v === CUSTOM ? null : v, per: null, quantity: next ? measured(room, next.unit) : x.quantity });
  };
  return (
    <div className="taskrow" data-task={x.id}>
      <span className="step2">
        <select aria-label="Task section" value={shown} onChange={(e) => setSection(e.target.value)}>{groups.map(([k]) => <option key={k}>{k}</option>)}</select>
        <select aria-label="Task" value={shown === own ? value : ""} onChange={(e) => choose(e.target.value)}>
          {shown !== own && <option value="" disabled>Choose a task ({tasks.length})</option>}
          {tasks.map((t) => <option key={t} value={t}>{t === CUSTOM ? "Custom item (describe and price)" : t}</option>)}
        </select>
      </span>
      <NumBox aria-label="Quantity" title={x.per ? `Follows the ${x.per === "area" ? "floor area" : "perimeter"}` : undefined} value={r2(extraQuantity(room, x))} onChange={(v) => onChange({ ...x, quantity: v ?? 0, per: null })} />
      <span className="muted unit">{custom ? "unit" : rate?.unit ?? ""}</span>
      {byHand ? <>
        <input maxLength={300} aria-label={custom ? "Item description" : "Product detail"} placeholder={custom ? "Describe the item" : "Product detail"} value={x.description} onChange={(e) => onChange({ ...x, description: e.target.value })} />
        <NumBox aria-label="Cost rate" placeholder="Cost £" value={x.rate} check={money0} onChange={(v) => onChange({ ...x, rate: v })} />
      </> : <span className="muted" style={{ fontSize: 13 }}>{gbp(unitCost(rate, ctx.settings?.margins))} cost per {rate?.unit ?? "unit"}</span>}
      {custom && <select aria-label="Category" value={x.category} onChange={(e) => onChange({ ...x, category: e.target.value as Category })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}
      <button type="button" className="btn small danger" onClick={() => onChange(null)}>Remove</button>
    </div>
  );
}

/* ------------------------------------------------- furniture and obstacles */

export function FurnitureStep({ room, onChange, ctx }: StepProps) {
  const set = (patch: Partial<Room>) => onChange({ ...room, ...patch });
  const units = room.furnitureUnits, people = room.furniturePeople, fixed = num(room.furnitureFixed), rate = ctx.rates.find((r) => r.task === MOVE_FURNITURE), per = unitCost(rate, ctx.settings?.margins), worked = r2(per * units * people);
  const text = `${units} unit${units === 1 ? "" : "s"} × ${people} ${people === 1 ? "person" : "people"}`;
  return (
    <>
      {room.kind === "room" && (
        <div className="stack" style={{ gap: 8 }}><b>Furniture or appliances to move</b>
          <div className="row" style={{ gap: 10, alignItems: "flex-end" }}>
            <label className="field" style={{ flex: "0 1 170px" }}><span>Units to move</span><NumBox whole max={5000} placeholder="0" value={units || null} check={(v) => (v < 0 || v > 5000 ? "Enter 0 to 5,000." : "")} onChange={(v) => set({ furnitureUnits: v ?? 0 })} /></label>
            <label className="field" style={{ flex: "0 1 170px" }}><span>People needed</span><NumBox whole min={1} max={50} value={people} check={(v) => (v < 1 || v > 50 ? "Enter 1 to 50." : "")} onChange={(v) => v !== null && set({ furniturePeople: v })} /></label>
            <label className="field" style={{ flex: "0 1 200px" }}><span>Fixed cost £ (optional)</span><NumBox value={room.furnitureFixed || null} check={money0} placeholder={units ? worked.toFixed(2) : ""} onChange={(furnitureFixed) => set({ furnitureFixed })} /></label>
          </div>
          {!rate ? <div className="note bad">The Rates workbook in use has no "{MOVE_FURNITURE}" row, so moving can't be costed. An admin should add it on the Rates tab.</div>
            : fixed > 0 ? <div className="note" style={{ margin: 0 }}>Cost: fixed <b>{gbp(fixed)}</b>{units ? ` (calculated ${gbp(per)} per unit × ${text} = ${gbp(worked)})` : ""}. Clear the fixed cost to use the calculation.</div>
            : units > 0 ? <div className="note" style={{ margin: 0 }}>Cost: {gbp(per)} per unit × {text} = <b>{gbp(worked)}</b>. Enter a fixed cost to use a different figure.</div>
            : <small className="muted">Cost is {gbp(per)} per unit × units × people. Leave units blank if nothing needs moving.</small>}
        </div>
      )}
      {(units > 0 || fixed > 0) && room.extras.some((x) => x.task === MOVE_FURNITURE) && <div className="note warn">Moving furniture or appliances is also added under Other tasks or materials (step 6), so it's priced twice. Remove one.</div>}
      <Obstacles room={room} onChange={onChange} ctx={ctx} />
    </>
  );
}

function Obstacles({ room, onChange, ctx }: StepProps) {
  const set = (patch: Partial<Room>) => onChange({ ...room, ...patch }), count = (k: Obstacle) => room.obstacles[k] ?? 0;
  const put = (k: Obstacle, v: number) => { const { [k]: _gone, ...rest } = room.obstacles; set({ obstacles: v > 0 ? { ...rest, [k]: Math.min(1000, v) } : rest }); };
  const inline = { gap: 6, fontSize: 13 } as const, wc = unitCost(ctx.rates.find((r) => r.task === OBSTACLE.wc.task), ctx.settings?.margins);
  return (
    <div className="field"><span>Fixed obstacles to work around</span>
      <div className="stack" style={{ gap: 6 }}>
        {OBSTACLES.map((k) => {
          const n = count(k), label = OBSTACLE[k].label;
          return (
            <div key={k} className="row" style={{ gap: 8 }}>
              <label className="check" style={{ flex: "0 1 270px" }}><input type="checkbox" checked={n > 0} onChange={(e) => put(k, e.target.checked ? 1 : 0)} /> {label}</label>
              {n > 0 && <label className="row" style={inline}>How many <NumBox whole min={1} max={1000} style={{ width: 76 }} aria-label={`Number of ${label.toLowerCase()}`} value={n} check={(v) => (v < 1 ? "Untick it if there are none." : v > 1000 ? "Enter 1 to 1,000." : "")} onChange={(v) => v && put(k, v)} /></label>}
              {n > 0 && k === "ramp" && <label className="row" style={inline}>Total width (m) <NumBox style={{ width: 86 }} aria-label="Total width of the level changes in metres" placeholder={(n * 0.9).toFixed(2)} value={room.rampWidth || null} onChange={(rampWidth) => set({ rampWidth })} /></label>}
              {n > 0 && k === "wc" && <label className="row" style={inline}>Cost each £ <NumBox style={{ width: 96 }} aria-label="Cost of each WC" placeholder={gbp(wc)} value={room.wcCost || null} check={money0} onChange={(wcCost) => set({ wcCost })} /></label>}
              {n > 0 && k === "other" && <>
                <input style={{ flex: "1 1 200px" }} maxLength={300} placeholder="Describe the obstacle" aria-label="Describe the other obstacle" value={room.obstacleOther} onChange={(e) => set({ obstacleOther: e.target.value })} />
                <label className="row" style={inline}>Cost each £ <NumBox style={{ width: 96 }} aria-label="Cost of each other obstacle" placeholder="Required" value={room.obstacleOtherCost || null} check={money0} onChange={(obstacleOtherCost) => set({ obstacleOtherCost })} /></label>
              </>}
            </div>
          );
        })}
      </div>
      {count("ramp") > 0 && !(num(room.rampWidth) > 0) && <div className="note warn" style={{ margin: 0 }}>Enter the total width of the level changes. Until then it's priced at 0.9 m each.</div>}
      {count("other") > 0 && !(num(room.obstacleOtherCost) > 0) && <div className="note warn" style={{ margin: 0 }}>Enter what the other obstacle will cost so the quote can price it.</div>}
      <small className="muted">{ctx.secure ? "Photos are off for this prison or secure site, so these ticks are the record." : "Each one ticked is priced on the quote. Add a photo of each on the next step if you can."}</small>
    </div>
  );
}
