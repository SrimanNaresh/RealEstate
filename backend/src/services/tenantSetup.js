import { ROLE_TEMPLATES, DEFAULT_LEAD_SOURCES, DEFAULT_EXPENSE_CATEGORIES, DEFAULT_SETTINGS } from '../permissions.js';

/** Seed roles, settings and masters for a new tenant inside the registration transaction. */
export async function seedTenant(tx, tenantId) {
  const perms = await tx.query('SELECT id, permission_key FROM permissions');
  const permId = Object.fromEntries(perms.map(p => [p.permission_key, p.id]));
  const roleIds = {};
  for (const tpl of ROLE_TEMPLATES) {
    const r = await tx.one(`INSERT INTO roles(tenant_id, role_name, description, is_system, data_scope) OUTPUT inserted.id
      VALUES (@t,@n,@d,1,@s)`, { t: tenantId, n: tpl.role_name, d: tpl.description, s: tpl.data_scope });
    roleIds[tpl.role_name] = r.id;
    const ids = [...new Set(tpl.permissions)].map(k => permId[k]).filter(Boolean);
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      await tx.exec(`INSERT INTO role_permissions(role_id, permission_id) SELECT @r, value FROM OPENJSON(@ids) WITH (value UNIQUEIDENTIFIER '$')`,
        { r: r.id, ids: JSON.stringify(chunk) });
    }
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await tx.exec('INSERT INTO tenant_settings(tenant_id, setting_key, setting_value) VALUES (@t,@k,@v)', { t: tenantId, k, v });
  }
  for (const s of DEFAULT_LEAD_SOURCES) await tx.exec('INSERT INTO lead_sources(tenant_id, source_name) VALUES (@t,@s)', { t: tenantId, s });
  for (const c of DEFAULT_EXPENSE_CATEGORIES) await tx.exec('INSERT INTO expense_categories(tenant_id, category_name) VALUES (@t,@c)', { t: tenantId, c });
  const docCats = [['PROJECT', 'Parent deed', 1], ['PROJECT', 'Encumbrance certificate (EC)', 1], ['PROJECT', 'Patta / Chitta', 0], ['PROJECT', 'Survey records', 0],
    ['PROJECT', 'Approval document', 1], ['PROJECT', 'Project photograph', 0], ['CUSTOMER', 'ID proof', 0], ['CUSTOMER', 'Address proof', 0],
    ['BOOKING', 'Booking form', 1], ['BOOKING', 'Agreement', 0], ['REGISTRATION', 'Sale deed', 1], ['RECEIPT', 'Payment proof', 0], ['EXPENSE', 'Bill / invoice', 0]];
  for (const [e, n, r] of docCats) await tx.exec('INSERT INTO document_categories(tenant_id, entity_type, category_name, is_required) VALUES (@t,@e,@n,@r)', { t: tenantId, e, n, r: !!r });
  return roleIds;
}
