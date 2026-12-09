import { z } from 'zod';
import { badRequest } from './errors.js';

export { z };
/** Parse req.body with a zod schema; throws a 400 with field errors. */
export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const details = r.error.issues.map(i => ({ field: i.path.join('.'), message: i.message }));
    throw badRequest('Validation failed: ' + details.map(d => `${d.field || 'body'} ${d.message}`).join('; '), details);
  }
  return r.data;
}
const emptyToNull = v => (v === '' || v === undefined ? null : v);
export const zs = {
  str: (max = 200) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable()).optional(),
  reqStr: (max = 200) => z.string().trim().min(1, 'is required').max(max),
  num: () => z.preprocess(v => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().finite().nullable()).optional(),
  nonNeg: () => z.preprocess(v => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().finite().min(0, 'must be >= 0').nullable()).optional(),
  reqNonNeg: () => z.preprocess(v => Number(v), z.number().finite().min(0, 'must be >= 0')),
  positive: () => z.preprocess(v => Number(v), z.number().finite().gt(0, 'must be > 0')),
  uuid: () => z.preprocess(emptyToNull, z.string().uuid().nullable()).optional(),
  reqUuid: () => z.string().uuid('must be a valid id'),
  date: () => z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'must be a date').nullable()).optional(),
  reqDate: () => z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'must be a date'),
  datetime: () => z.preprocess(emptyToNull, z.string().min(10).nullable()).optional(),
  bool: () => z.preprocess(v => v === true || v === 'true' || v === 1 || v === '1', z.boolean()).optional(),
  mobile: () => z.string().trim().regex(/^(\+91[\-\s]?)?[6-9]\d{9}$/, 'must be a valid Indian mobile number'),
  optMobile: () => z.preprocess(emptyToNull, z.string().trim().regex(/^(\+91[\-\s]?)?[6-9]\d{9}$/, 'must be a valid Indian mobile number').nullable()).optional(),
  pan: () => z.preprocess(v => (emptyToNull(v) ? String(v).toUpperCase() : null), z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'must be a valid PAN').nullable()).optional(),
  email: () => z.preprocess(emptyToNull, z.string().trim().toLowerCase().email().nullable()).optional(),
  enumOpt: vals => z.preprocess(emptyToNull, z.enum(vals).nullable()).optional(),
};
