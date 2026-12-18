import { useSyncExternalStore } from "react";

/** One change made on this device that can be put back, newest last. */
interface Step { label: string; run: () => Promise<unknown> | unknown }
const LIMIT = 30;
let steps: Step[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Call after a change was saved. `run` must write the earlier values back through the same API or queue. */
export function pushUndo(label: string, run: Step["run"]) {
  steps = [...steps, { label, run }].slice(-LIMIT);
  emit();
}
export function clearUndo() { steps = []; emit(); }
export async function undoLast() {
  const step = steps.at(-1);
  if (!step) return;
  steps = steps.slice(0, -1);
  emit();
  await step.run();
}
export function useUndo(): Step | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => steps.at(-1) ?? null);
}
