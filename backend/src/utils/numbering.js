// Transaction-safe, tenant-specific document numbering with financial-year prefix.
export function financialYear(date, fyStartMonth = 4) {
  const d = date ? new Date(date) : new Date();
  const m = d.getMonth() + 1;
  const start = m >= fyStartMonth ? d.getFullYear() : d.getFullYear() - 1;
  if (fyStartMonth === 1) return String(start);
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * Allocate the next number for a document type inside the caller's transaction
 * (UPDLOCK + HOLDLOCK serialises concurrent requests for the same sequence).
 */
export async function nextNumber(tx, tenantId, docType, date) {
  const t = await tx.one('SELECT fy_start_month FROM tenants WHERE id=@t', { t: tenantId });
  const fy = financialYear(date, t?.fy_start_month || 4);
  const settings = await tx.query(`SELECT setting_key, setting_value FROM tenant_settings
     WHERE tenant_id=@t AND setting_key IN (@pk, 'number_padding')`, { t: tenantId, pk: `prefix_${docType}` });
  const map = Object.fromEntries(settings.map(s => [s.setting_key, s.setting_value]));
  const prefix = map[`prefix_${docType}`] || docType.slice(0, 2);
  const pad = parseInt(map.number_padding || '4', 10);
  const row = await tx.one(`
    UPDATE document_sequences WITH (UPDLOCK, HOLDLOCK) SET next_number = next_number + 1
      OUTPUT deleted.next_number AS n
      WHERE tenant_id=@t AND document_type=@d AND financial_year=@fy`, { t: tenantId, d: docType, fy });
  let n = row?.n;
  if (!n) {
    await tx.exec(`INSERT INTO document_sequences(tenant_id, document_type, financial_year, next_number) VALUES (@t,@d,@fy,2)`, { t: tenantId, d: docType, fy });
    n = 1;
  }
  return `${prefix}/${fy}/${String(n).padStart(pad, '0')}`;
}

/** Simple running codes (customers, employees, brokers) without FY. */
export async function nextCode(tx, tenantId, docType) {
  const settings = await tx.query(`SELECT setting_key, setting_value FROM tenant_settings WHERE tenant_id=@t AND setting_key IN (@pk,'number_padding')`, { t: tenantId, pk: `prefix_${docType}` });
  const map = Object.fromEntries(settings.map(s => [s.setting_key, s.setting_value]));
  const prefix = map[`prefix_${docType}`] || docType.slice(0, 3);
  const row = await tx.one(`UPDATE document_sequences WITH (UPDLOCK, HOLDLOCK) SET next_number = next_number + 1
      OUTPUT deleted.next_number AS n WHERE tenant_id=@t AND document_type=@d AND financial_year='ALL'`, { t: tenantId, d: docType });
  let n = row?.n;
  if (!n) { await tx.exec(`INSERT INTO document_sequences(tenant_id, document_type, financial_year, next_number) VALUES (@t,@d,'ALL',2)`, { t: tenantId, d: docType }); n = 1; }
  return `${prefix}${String(n).padStart(parseInt(map.number_padding || '4', 10), '0')}`;
}
