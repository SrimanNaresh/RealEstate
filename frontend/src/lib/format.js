const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export const money = v => (v === null || v === undefined || v === '' ? '-' : '₹' + inr.format(Number(v)));
export const money0 = v => (v === null || v === undefined || v === '' ? '-' : '₹' + inr0.format(Number(v)));
export const number = v => (v === null || v === undefined || v === '' ? '-' : num.format(Number(v)));
/** Compact Indian notation for KPI tiles: 1.2 L, 3.4 Cr. */
export function compactMoney(v) {
  const n = Number(v || 0); const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return '₹' + inr0.format(n);
}
const pad = n => String(n).padStart(2, '0');
export function date(v) {
  if (!v) return '-';
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00') : new Date(s);
  if (isNaN(d)) return s;
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}
export function dateTime(v) {
  if (!v) return '-';
  const d = new Date(v); if (isNaN(d)) return String(v);
  return `${date(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** For <input type="datetime-local"> */
export const toLocalInput = v => { if (!v) return ''; const d = new Date(v); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const fromLocalInput = v => (v ? new Date(v).toISOString() : null);
export const label = s => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : '-');
export const dateOnly = v => (v ? String(v).slice(0, 10) : '');

export const STATUS_TONE = {
  AVAILABLE: 'green', UNDER_FOLLOWUP: 'amber', HOLD: 'orange', BOOKED: 'blue', SOLD: 'red', REGISTERED: 'purple', BLOCKED: 'grey', NOT_FOR_SALE: 'dark', CANCELLED: 'red',
  ACTIVE: 'green', TRIAL: 'blue', EXPIRED: 'red', SUSPENDED: 'red', INACTIVE: 'grey', PLANNING: 'grey', ON_HOLD: 'amber', COMPLETED: 'green', CLOSED: 'dark',
  NEW: 'blue', CONTACTED: 'amber', INTERESTED: 'green', SITE_VISIT: 'purple', NEGOTIATION: 'orange', CONVERTED: 'green', LOST: 'red',
  PENDING: 'amber', SCHEDULED: 'blue', DRAFT: 'grey', PUBLISHED: 'green', SUPERSEDED: 'grey', ARCHIVED: 'dark',
  AGREEMENT_COMPLETED: 'purple', PARTIALLY_REGISTERED: 'purple', CANCELLATION_PENDING: 'orange', POSTED: 'green', REVERSED: 'red',
  REQUESTED: 'amber', APPROVED: 'blue', PAID: 'green', REJECTED: 'red', PENDING_APPROVAL: 'amber', PARTIALLY_PAID: 'orange', HOT: 'red', HIGH: 'orange', MEDIUM: 'blue', LOW: 'grey',
};
export const PLOT_COLORS = {
  AVAILABLE: '#2ea043', UNDER_FOLLOWUP: '#d29922', HOLD: '#e8710a', BOOKED: '#1f6feb', SOLD: '#cf222e', REGISTERED: '#8250df', BLOCKED: '#6e7781', NOT_FOR_SALE: '#24292f',
};

/** A plot's status for display: SOLD once its booking is fully paid (worked out by the server), else its own status. */
export const saleStatus = p => p?.sale_status || p?.status;
/** Taken by a customer: shown solid on the drawings. */
export const TAKEN = ['BOOKED', 'SOLD', 'REGISTERED'];
/** The customer who has a booked or sold plot, for the drawings; null while it is free. */
export const buyerOf = p => (TAKEN.includes(p?.status) && String(p.customer_name || '').trim()) || null;

export const PAYMENT_MODES = ['CASH', 'UPI', 'NEFT_RTGS', 'IMPS', 'CHEQUE', 'BANK_TRANSFER', 'OTHER'];
export const COMM_MODES = ['CALL', 'WHATSAPP', 'MEETING', 'VISIT', 'EMAIL', 'SMS', 'OTHER'];
export const BASIS = ['PCT_GROSS', 'PCT_NET', 'PCT_AGREED', 'FIXED_PER_PLOT', 'FIXED_PER_SQFT'];
export const BASIS_LABEL = { PCT_GROSS: '% of gross value', PCT_NET: '% of net (after discount)', PCT_AGREED: '% of agreed value', FIXED_PER_PLOT: 'Fixed per plot', FIXED_PER_SQFT: 'Fixed per sq.ft' };
export const FACINGS = ['NORTH', 'SOUTH', 'EAST', 'WEST', 'NORTH_EAST', 'NORTH_WEST', 'SOUTH_EAST', 'SOUTH_WEST'];
export const PROJECT_STATUS = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CLOSED'];
export const PLOT_STATUS = ['AVAILABLE', 'UNDER_FOLLOWUP', 'HOLD', 'BOOKED', 'REGISTERED', 'BLOCKED', 'NOT_FOR_SALE'];
export const ENQUIRY_STATUS = ['NEW', 'CONTACTED', 'INTERESTED', 'SITE_VISIT', 'NEGOTIATION', 'CONVERTED', 'LOST', 'CLOSED'];
export const BOOKING_STATUS = ['BOOKED', 'AGREEMENT_COMPLETED', 'PARTIALLY_REGISTERED', 'REGISTERED', 'CANCELLATION_PENDING', 'CANCELLED'];

/* ---- Land area: projects, layouts and plots use different units; compare in sq.ft ---- */
export const SQFT_PER_UNIT = { SQFT: 1, SQM: 10.7639104, ACRE: 43560, CENT: 435.6, HECTARE: 107639.104, ARE: 1076.39104, GROUND: 2400 };
export const toSqft = (v, unit) => (v === null || v === undefined || v === '' ? null : Number(v) * (SQFT_PER_UNIT[String(unit || 'SQFT').toUpperCase()] ?? 1));
export const sqft = v => (v === null || v === undefined ? '-' : `${number(Math.round(v))} sq.ft`);
export const acres = v => `${(Number(v) / 43560).toLocaleString('en-IN', { maximumFractionDigits: 2 })} acres`;
