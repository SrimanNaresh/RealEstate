import { round2, round4 } from '../utils/money.js';
import { badRequest } from '../utils/errors.js';

export const BASIS = ['PCT_GROSS', 'PCT_NET', 'PCT_AGREED', 'FIXED_PER_PLOT', 'FIXED_PER_SQFT'];

/**
 * Resolve the commission rule for a broker on a project.
 * Priority: explicit (entered on booking) > broker+project rule > broker rule > project rule > broker default.
 */
export async function resolveRule(runner, tenantId, brokerId, projectId, explicit = {}) {
  if (explicit.commission_basis && explicit.commission_rate != null) return { basis: explicit.commission_basis, rate: Number(explicit.commission_rate), source: 'BOOKING' };
  const rules = await runner.query(`SELECT TOP 1 calculation_type, rate,
      CASE WHEN broker_id=@b AND project_id=@p THEN 1 WHEN broker_id=@b AND project_id IS NULL THEN 2 WHEN broker_id IS NULL AND project_id=@p THEN 3 ELSE 9 END AS pri
    FROM commission_rules WHERE tenant_id=@t AND is_active=1 AND (broker_id=@b OR broker_id IS NULL) AND (project_id=@p OR project_id IS NULL)
      AND NOT (broker_id IS NULL AND project_id IS NULL)
    ORDER BY pri`, { t: tenantId, b: brokerId, p: projectId });
  if (rules[0]) return { basis: rules[0].calculation_type, rate: Number(rules[0].rate), source: 'RULE' };
  const br = await runner.one('SELECT default_basis, default_rate FROM brokers WHERE id=@b AND tenant_id=@t', { b: brokerId, t: tenantId });
  if (br?.default_basis && br.default_rate != null) return { basis: br.default_basis, rate: Number(br.default_rate), source: 'BROKER_DEFAULT' };
  return { basis: 'PCT_NET', rate: 0, source: 'NONE' };
}

/** Commission = Commission Base x Commission Rate, then x broker share %. */
export function calcCommission({ basis, rate }, { gross, net, agreed, plotCount, area }, sharePct = 100) {
  let base;
  let amount;
  switch (basis) {
    case 'PCT_GROSS': base = gross; amount = base * rate / 100; break;
    case 'PCT_NET': base = net; amount = base * rate / 100; break;
    case 'PCT_AGREED': base = agreed; amount = base * rate / 100; break;
    case 'FIXED_PER_PLOT': base = plotCount; amount = base * rate; break;
    case 'FIXED_PER_SQFT': base = round4(area); amount = base * rate; break;
    default: throw badRequest(`Unknown commission basis ${basis}`);
  }
  return { base_amount: round2(base), commission_amount: round2(amount * (Number(sharePct) || 100) / 100) };
}
