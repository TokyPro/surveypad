import { useId, type ReactNode } from "react";

/** A dialog over the page. Escape or a tap outside closes it. */
export default function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <div
      className="modalback" role="dialog" aria-modal="true" aria-labelledby={id}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
    >
      <div className="panel stack modalbox"><h2 id={id} style={{ margin: 0 }}>{title}</h2>{children}</div>
    </div>
  );
}
