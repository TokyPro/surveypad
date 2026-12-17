/**
 * Rounds to the penny exactly as the current SurveyPad does (binary floating point), so that prices match.
 * 0.58 x 3.75 gives 2.17 here; exact decimal arithmetic would give 2.18. Changing this changes customer prices.
 */
export const r2 = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;
export const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const gbp = (v: number): string =>
  `${v < 0 ? "-" : ""}£${Math.abs(r2(v)).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
