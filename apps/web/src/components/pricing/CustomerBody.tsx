import { Fragment, type ReactNode } from "react";
import { CUSTOMER_CATEGORIES, FINISH, categorySell, gbp, preparation, roomSize, type Priced, type Pricing, type Room } from "@surveypad/engine";
import Logo from "../Logo";
import { projectName, siteLine } from "./usePricing";

interface Props {
  job: { siteName: string; siteAddress: string; sitePostcode: string; clientName: string };
  /** Quotation number and revision, when there is something to say. */
  reference: string;
  preparedBy: string;
  rooms: Room[];
  pricing: Pricing;
  priced: Priced;
  /** Above the table: the choice to show room prices. */
  choice?: ReactNode;
  /** In place of the text for the customer while it can still be written. */
  editor?: ReactNode;
}

/** The quotation as the customer reads it: rooms, finishes and prices. No costs or margins. */
export default function CustomerBody({ job, reference, preparedBy, rooms, pricing, priced: p, choice, editor }: Props) {
  const site = siteLine(job);
  return (
    <>
      <div>
        <Logo height={46} />
        <div className="eyebrow" style={{ marginTop: 12 }}>Crown FM · quotation</div>
        <h1>{projectName(job)}</h1>
        <div className="muted">{[site, job.clientName, reference, `prepared by ${preparedBy}`].filter(Boolean).join(" · ")}</div>
      </div>
      {choice}
      {pricing.basis === "external" ? <ExternalTable p={p} /> : p.costing.agreed ? <AgreedTables agreed={p.costing.agreed} /> : <RoomTable rooms={rooms} p={p} prices={pricing.showRoomPrices} />}
      {editor ?? (pricing.quoteText && <div style={{ whiteSpace: "pre-wrap", margin: "4px 0" }}>{pricing.quoteText}</div>)}
      <Totals p={p} />
    </>
  );
}

export function Totals({ p, children }: { p: Priced; children?: ReactNode }) {
  return (
    <div className="totals">
      <span>Subtotal ex VAT</span><span className="num">{gbp(p.subtotal)}</span>
      {p.reverseCharge ? (
        <>
          <span>VAT</span><span className="num">Reverse charge</span>
          <span className="muted" style={{ gridColumn: "1/-1", fontSize: 12, maxWidth: "44ch" }}>
            Reverse charge: customer to account to HMRC for the VAT. VAT at {p.vatPct}% would be {gbp((p.subtotal * p.vatPct) / 100)}.
          </span>
        </>
      ) : <><span>VAT {p.vatPct}%</span><span className="num">{gbp(p.vat)}</span></>}
      <span className="grand">Total</span><span className="grand num">{gbp(p.total)}</span>
      {children}
    </div>
  );
}

function RoomTable({ rooms, p, prices }: { rooms: Room[]; p: Priced; prices: boolean }) {
  const several = rooms.some((r) => r.count > 1), columns = p.costing.categories.Other.sell ? [...CUSTOMER_CATEGORIES, "Other" as const] : CUSTOMER_CATEGORIES;
  return (
    <div className="tablewrap"><table>
      <thead><tr>
        <th>Room</th>{several && !prices && <th className="num">Qty</th>}<th>Finish</th><th className="num">{several ? "Area each" : "Area"}</th><th>Preparation included</th>
        {prices && <>{columns.map((c) => <th key={c} className="num">{c}</th>)}<th className="num">Price</th><th className="num">Qty</th><th className="num">Amount ex VAT</th></>}
      </tr></thead>
      <tbody>
        {rooms.map((r) => {
          const own = p.lines.filter((l) => l.roomId === r.id), sell = p.rooms.find((x) => x.id === r.id)?.sell ?? 0;
          return (
            <tr key={r.id}>
              <td>{r.name}</td>{several && !prices && <td className="num">{r.count}</td>}<td>{r.product || FINISH[r.finish].label}</td>
              <td className="num" style={{ whiteSpace: "nowrap" }}>{roomSize(r).area.toFixed(1)} m²</td><td>{preparation(r)}</td>
              {prices && <>{columns.map((c) => <td key={c} className="num">{gbp(categorySell(own, c) / r.count)}</td>)}<td className="num">{gbp(sell / r.count)}</td><td className="num">{r.count}</td><td className="num"><b>{gbp(sell)}</b></td></>}
            </tr>
          );
        })}
        {prices && <tr className="tot"><td colSpan={6 + columns.length}>Total</td><td className="num"><b>{gbp(p.subtotal)}</b></td></tr>}
      </tbody>
    </table></div>
  );
}

function ExternalTable({ p }: { p: Priced }) {
  return (
    <div className="tablewrap"><table>
      <thead><tr><th>Description</th><th className="num">Price ex VAT</th></tr></thead>
      <tbody>{p.lines.filter((l) => l.kind === "external").map((l, i) => <tr key={i}><td style={{ whiteSpace: "pre-line" }}>{l.task}</td><td className="num">{gbp(l.sell)}</td></tr>)}</tbody>
    </table></div>
  );
}

const amount = (v: number) => v.toLocaleString("en-GB", { maximumFractionDigits: 2 });
function AgreedTables({ agreed }: { agreed: NonNullable<Priced["costing"]["agreed"]> }) {
  const tables = [
    { title: `Priced at the agreed rates (${agreed.list})`, rows: agreed.items, total: "Agreed rates total", always: true },
    { title: "Additional items not on the price list", rows: agreed.extras, total: "Additional items total", always: false },
  ];
  return tables.filter((t) => t.always || t.rows.length).map((t) => (
    <Fragment key={t.title}>
      <h3 style={{ margin: "14px 0 6px" }}>{t.title}</h3>
      <div className="tablewrap"><table>
        <thead><tr><th>Room</th><th>Item</th><th className="num">Quantity</th><th className="num">Rate</th><th className="num">Amount ex VAT</th></tr></thead>
        <tbody>
          {t.rows.map((x, i) => (
            <tr key={i}>
              <td>{x.room}</td><td>{x.code ? <><b>{x.code}</b><div className="muted" style={{ fontSize: 12, maxWidth: "52ch" }}>{x.desc}</div></> : x.desc}</td>
              <td className="num" style={{ whiteSpace: "nowrap" }}>{amount(x.quantity)} {x.unit}</td><td className="num" style={{ whiteSpace: "nowrap" }}>{gbp(x.rate)}</td><td className="num">{gbp(x.amount)}</td>
            </tr>
          ))}
          {!t.rows.length && <tr><td colSpan={5} className="muted">Nothing priced from the price list yet.</td></tr>}
          <tr className="tot"><td colSpan={4}>{t.total}</td><td className="num"><b>{gbp(t.rows.reduce((s, x) => s + x.amount, 0))}</b></td></tr>
        </tbody>
      </table></div>
    </Fragment>
  ));
}
