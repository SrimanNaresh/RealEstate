// Central decimal/rounding rules: all money math is done in integer paise,
// rounded half-up to 2 decimals. Rates/areas keep 4 decimals.
export const toPaise = v => Math.round((Number(v) || 0) * 100 + Number.EPSILON * Math.sign(Number(v) || 0));
export const fromPaise = p => Math.round(p) / 100;
export const round2 = v => fromPaise(toPaise(v));
export const round4 = v => Math.round((Number(v) || 0) * 10000) / 10000;
export const add = (...vals) => fromPaise(vals.reduce((s, v) => s + toPaise(v), 0));
export const sub = (a, b) => fromPaise(toPaise(a) - toPaise(b));
/** amount = qty x rate, rounded to paise */
export const mul = (qty, rate) => round2(round4(qty) * Number(rate || 0));
export const pct = (base, percent) => round2((Number(base) || 0) * (Number(percent) || 0) / 100);
export const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
