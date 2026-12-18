import { useEffect, useState, type InputHTMLAttributes } from "react";

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> {
  value: number | null;
  /** Called once the box is left or Enter is pressed. null = emptied, or not a number. */
  onSave: (v: number | null) => void;
}

/** A number typed freely and saved when the box is left. A value that is refused goes back to what it was. */
export default function NumberBox({ value, onSave, ...rest }: Props) {
  const shown = value === null ? "" : String(value), [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    if (text === shown) return;
    const n = parseFloat(text);
    setText(shown);
    onSave(Number.isNaN(n) ? null : n);
  };
  return (
    <input
      type="number" min="0" step="0.01" {...rest} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
    />
  );
}
