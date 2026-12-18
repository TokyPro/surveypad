import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";

const asText = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
type Native = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onBlur" | "onFocus" | "type">;

/**
 * A number box. What is typed is passed on at once; a value that can't be right shows its reason by the box, is not
 * passed on, and goes back to the saved one when the box is left.
 */
export function NumBox({ value, onChange, check, whole, ...rest }: Native & { value: number | null; onChange: (v: number | null) => void; check?: (v: number) => string; whole?: boolean }) {
  const [text, setText] = useState(() => asText(value)), [error, setError] = useState(""), typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(asText(value)); }, [value]);
  return (
    <>
      <input
        type="number" inputMode={whole ? "numeric" : "decimal"} min={0} step={whole ? 1 : 0.01} {...rest} value={text}
        onFocus={() => { typing.current = true; }}
        onChange={(e) => {
          const t = e.target.value, n = t.trim() === "" ? null : Number(t);
          setText(t);
          const bad = n === null ? "" : Number.isNaN(n) ? "Enter a number." : check ? check(n) : n < 0 ? "Can't be below 0." : "";
          setError(bad);
          if (!bad) onChange(n === null ? null : whole ? Math.floor(n) : n);
        }}
        onBlur={() => { typing.current = false; setError(""); setText(asText(value)); }}
      />
      {error && <span className="err fe" role="alert">{error}</span>}
    </>
  );
}

export const between = (lo: number, hi: number, message: string) => (v: number) => (v < lo || v > hi ? message : "");
export const aboveZero = (v: number) => (v <= 0 ? "Must be more than 0 m." : "");
export const money0 = (v: number) => (v < 0 ? "Can't be below £0." : "");

export function Tick({ label, checked, onChange, style, disabled }: { label: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; style?: React.CSSProperties; disabled?: boolean }) {
  return <label className="check" style={style}><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}

/** A list with an "Other" choice, which opens a box to describe it. */
export function PickOther({ value, options, blank, other, onValue, onOther, placeholder, label }: {
  value: string; options: Record<string, string>; blank: string; other: string; onValue: (v: string) => void; onOther: (v: string) => void; placeholder: string; label: string;
}) {
  return (
    <>
      <select value={value} onChange={(e) => onValue(e.target.value)}>
        <option value="">{blank}</option>
        {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {value === "other" && <input className="otherbox" maxLength={200} value={other} placeholder={placeholder} aria-label={label} onChange={(e) => onOther(e.target.value)} />}
    </>
  );
}

/** Names must be unique on a job: prices, the quote and the Acumatica rows are grouped by name. */
export const nameTaken = (names: string[], n: string) => names.some((x) => x.trim().toLowerCase() === n.trim().toLowerCase());
export function freeName(names: string[], base: string) {
  const b = base.trim() || "Room";
  if (!nameTaken(names, b)) return b;
  const stem = b.replace(/ \d+$/, "");
  let k = 2;
  while (nameTaken(names, `${stem} ${k}`)) k++;
  return `${stem} ${k}`;
}

export function NameBox({ label, value, others, onChange }: { label: string; value: string; others: string[]; onChange: (v: string) => void }) {
  const [text, setText] = useState(value), typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(value); }, [value]);
  const name = text.trim();
  const error = !name ? "Enter a name." : nameTaken(others, name) ? `"${name}" is already used on this job. Use a different name, such as "${freeName(others, name)}".` : "";
  return (
    <label className="field wide">
      <span>{label}</span>
      <input
        value={text} maxLength={120} onFocus={() => { typing.current = true; }}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (t.trim() && !nameTaken(others, t)) onChange(t.trim());
        }}
        onBlur={() => { typing.current = false; setText(value); }}
      />
      <span className="err" role="alert">{error}</span>
    </label>
  );
}
