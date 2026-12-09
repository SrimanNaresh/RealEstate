// End-to-end smoke test against a running API. Usage: node scripts/smoke.mjs [baseUrl]
const BASE = (process.argv[2] || 'http://127.0.0.1:5210') + '/api/v1';
let token = null; let pass = 0; let fail = 0;
const stamp = Date.now().toString().slice(-7);

async function call(method, path, body, { expect = [200, 201], raw = false, tok = token } = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = raw ? await res.arrayBuffer() : await res.json().catch(() => null);
  const ok = [].concat(expect).includes(res.status);
  if (ok) pass++; else { fail++; console.log(`FAIL ${method} ${path} -> ${res.status}`, JSON.stringify(data)?.slice(0, 400)); }
  return { status: res.status, data, ok };
}
const step = (s) => console.log(`- ${s}`);
const today = new Date().toISOString().slice(0, 10);
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function uploadPng() {
  const u = await call('POST', '/files/upload-url', { filename: 'plan.png', mime_type: 'image/png', file_size: PNG.length });
  const fd = new FormData(); fd.append('file', new Blob([PNG], { type: 'image/png' }), 'plan.png');
  const put = await fetch(BASE.replace('/api/v1', '') + u.data.upload_url, { method: 'PUT', body: fd });
  if (put.ok) pass++; else { fail++; console.log('FAIL upload PUT', put.status, await put.text()); }
  await call('POST', '/files/complete', { file_id: u.data.file_id });
  return u.data.file_id;
}

async function register(name) {
  const email = `owner${stamp}${name}@example.com`;
  const r = await call('POST', '/auth/register', { company_name: `${name} Promoters ${stamp}`, contact_person: 'Owner', email, mobile: '98' + stamp.padStart(8, '1').slice(0, 8), password: 'Test@12345' });
  return { token: r.data?.access_token, email, tenant: r.data?.tenant };
}

async function main() {
  step('health'); await call('GET', '/health');
  step('public plans'); await call('GET', '/public/plans');
  step('register tenant A');
  const A = await register('Alpha'); token = A.token;
  if (!token) { console.log('No token from register; aborting'); process.exit(1); }
  await call('GET', '/auth/me');
  step('login'); const lg = await call('POST', '/auth/login', { email: A.email, password: 'Test@12345' }); token = lg.data?.access_token || token;
  await call('POST', '/auth/login', { email: A.email, password: 'wrong' }, { expect: 401 });
  await call('GET', '/subscriptions/current');

  step('project / layout / plots');
  const pr = await call('POST', '/projects', { project_code: 'P1', name: 'Green Meadows', location: 'Coimbatore', total_area: 10, area_unit: 'ACRE', status: 'ACTIVE' });
  const projectId = pr.data?.id;
  const ly = await call('POST', '/layouts', { project_id: projectId, layout_code: 'L1', name: 'Phase 1', total_area: 100000 });
  const layoutId = ly.data?.id;
  const plotIds = [];
  for (let i = 1; i <= 3; i++) {
    const p = await call('POST', '/plots', { layout_id: layoutId, site_number: String(i), length_ft: 30, width_ft: 40, facing: 'EAST', standard_rate: 1500 });
    plotIds.push(p.data?.id);
  }
  await call('POST', '/plots', { layout_id: layoutId, site_number: '1', length_ft: 30, width_ft: 40, standard_rate: 1500 }, { expect: 409 });
  await call('GET', `/plots?layout_id=${layoutId}`);

  step('layout plan upload + mapping + publish');
  const fileId = await uploadPng();
  const v = await call('POST', `/layouts/${layoutId}/upload`, { file_id: fileId, image_width: 1000, image_height: 800 });
  const versionId = v.data?.id;
  const mappings = plotIds.map((id, i) => ({ plot_id: id, polygon: [[0.1 + i * 0.2, 0.1], [0.25 + i * 0.2, 0.1], [0.25 + i * 0.2, 0.3], [0.1 + i * 0.2, 0.3]] }));
  await call('POST', `/layouts/${layoutId}/map`, { version_id: versionId, mappings: [{ plot_id: plotIds[0], polygon: [[0, 0], [1, 1], [1, 0], [0, 1]] }] }, { expect: 400 });
  await call('POST', `/layouts/${layoutId}/map`, { version_id: versionId, mappings });
  await call('POST', `/layouts/${layoutId}/publish`, { version_id: versionId });
  const map = await call('GET', `/layouts/${layoutId}/map`);
  if (map.data?.regions?.length !== 3) { fail++; console.log('FAIL map regions', map.data?.regions?.length); } else pass++;

  step('CRM: customer, enquiry, follow-up, visit');
  const cu = await call('POST', '/customers', { name: 'Ravi Kumar', mobile: '9876543210', city: 'Coimbatore' });
  const customerId = cu.data?.id;
  await call('POST', '/customers', { name: 'Ravi K', mobile: '9876543210' }, { expect: 409 });
  const en = await call('POST', '/enquiries', { customer_id: customerId, priority: 'HOT', interests: [{ plot_id: plotIds[0] }], first_followup_at: new Date(Date.now() + 3600e3).toISOString() });
  const enquiryId = en.data?.id;
  await call('GET', '/followups/due'); await call('GET', '/followups?view=upcoming');
  await call('POST', `/enquiries/${enquiryId}/followups`, { remarks: 'Called, interested', outcome: 'INTERESTED', next_followup_at: new Date(Date.now() + 86400e3).toISOString() }, { expect: [200, 201, 400] });
  await call('POST', '/site-visits', { customer_id: customerId, enquiry_id: enquiryId, project_id: projectId, visit_date: new Date(Date.now() + 86400e3).toISOString(), plot_ids: [plotIds[0]] }, { expect: [200, 201, 400] });

  step('hold / release');
  await call('POST', `/plots/${plotIds[1]}/hold`, { customer_id: customerId, hours: 2 });
  await call('POST', `/plots/${plotIds[1]}/hold`, { customer_id: customerId, hours: 2 }, { expect: [409, 422] });
  await call('POST', `/plots/${plotIds[1]}/release-hold`, { remarks: 'test' });

  step('broker + booking');
  const br = await call('POST', '/brokers', { name: 'Suresh Broker', mobile: '9123456780', default_basis: 'PCT_NET', default_rate: 2 });
  const brokerId = br.data?.id;
  const bookingBody = { project_id: projectId, layout_id: layoutId, enquiry_id: enquiryId, plots: [{ plot_id: plotIds[0], rate: 1500 }], customers: [{ customer_id: customerId, ownership_share: 100 }], discount: 50000, advance_amount: 100000, brokers: [{ broker_id: brokerId }] };
  const prev = await call('POST', '/bookings/preview', bookingBody);
  console.log('  preview:', JSON.stringify(prev.data?.totals || prev.data)?.slice(0, 200));
  const bk = await call('POST', '/bookings', bookingBody);
  const bookingId = bk.data?.id;
  await call('POST', '/bookings', bookingBody, { expect: [409, 422] }); // double booking blocked
  await call('GET', `/bookings/${bookingId}`);
  await call('GET', `/bookings/${bookingId}/pdf?type=booking`, null, { raw: true });

  step('receipts, statement');
  const rc = await call('POST', '/receipts', { receipt_date: today, customer_id: customerId, amount: 500000, payment_mode: 'BANK_TRANSFER', reference_number: 'UTR1', allocations: [{ booking_id: bookingId, amount: 500000 }] });
  await call('POST', '/receipts', { receipt_date: today, customer_id: customerId, amount: 10, payment_mode: 'CASH', allocations: [{ booking_id: bookingId, amount: 20 }] }, { expect: 422 });
  await call('GET', `/receipts/${rc.data?.id}/pdf`, null, { raw: true });
  await call('GET', `/customers/${customerId}/statement`);
  const bal = await call('GET', `/bookings/${bookingId}`);
  console.log('  balance:', JSON.stringify(bal.data?.balance));

  step('commissions');
  const cm = await call('GET', `/commissions?booking_id=${bookingId}`);
  const cpId = cm.data?.data?.[0]?.id;
  if (cpId) await call('POST', `/commissions/${cpId}/approve`, {}, { expect: [200, 403, 422] });

  step('expenses');
  const cats = await call('GET', '/masters/expense-categories');
  const catId = (cats.data?.data || cats.data)?.[0]?.id;
  await call('POST', '/expenses', { expense_date: today, category_id: catId, project_id: projectId, amount: 12000, payment_mode: 'CASH', payee: 'JCB Rentals', remarks: 'JCB rent' });

  step('registration');
  const det = await call('GET', `/bookings/${bookingId}`);
  const bpId = det.data?.plots?.[0]?.id;
  await call('POST', '/registrations', { booking_id: bookingId, booking_plot_id: bpId, registration_date: today, registration_number: `REG-${stamp}`, sro_name: 'Coimbatore SRO', registration_value: 1700000 });

  step('cancellation flow on second booking');
  const bk2 = await call('POST', '/bookings', { ...bookingBody, enquiry_id: undefined, plots: [{ plot_id: plotIds[2], rate: 1500 }], brokers: [] });
  await call('POST', `/bookings/${bk2.data?.id}/cancel-request`, { reason: 'Customer withdrew', cancellation_date: today, deduction_amount: 0, refund_amount: 0, release_plots: true });
  await call('POST', `/bookings/${bk2.data?.id}/approve-cancellation`, {}, { expect: [200, 403, 422] });

  step('dashboard + reports');
  const dash = await call('GET', '/dashboard/summary');
  console.log('  kpis:', JSON.stringify(dash.data?.kpis));
  for (const rp of ['plot-stock', 'bookings', 'collections', 'collections-detail', 'outstanding', 'followups', 'commissions', 'employee-performance', 'project-summary', 'expenses', 'site-visits']) await call('GET', `/reports/${rp}`);
  await call('GET', '/reports/plot-stock?format=xlsx', null, { raw: true });
  await call('GET', '/reports/bookings?format=pdf', null, { raw: true });
  await call('GET', '/audit-logs');
  await call('GET', '/roles'); await call('GET', '/users'); await call('GET', '/employees');

  step('tenant isolation');
  const B = await register('Beta');
  await call('GET', `/projects/${projectId}`, null, { tok: B.token, expect: 404 });
  await call('GET', `/bookings/${bookingId}`, null, { tok: B.token, expect: 404 });
  await call('GET', `/customers/${customerId}`, null, { tok: B.token, expect: 404 });
  const bl = await call('GET', '/projects', null, { tok: B.token });
  if ((bl.data?.data || []).length !== 0) { fail++; console.log('FAIL tenant B sees projects'); } else pass++;
  await call('GET', '/admin/tenants', null, { expect: 403 });

  if (process.env.DUMP) { // print response shapes (used when building UI tables)
    const shape = v => (v && typeof v === 'object' && !Array.isArray(v)) ? Object.keys(v).map(k => Array.isArray(v[k]) ? `${k}[${v[k][0] && typeof v[k][0] === 'object' ? Object.keys(v[k][0]).join(',') : ''}]` : (v[k] && typeof v[k] === 'object' ? `${k}{${Object.keys(v[k]).join(',')}}` : k)).join(' ') : JSON.stringify(v)?.slice(0, 200);
    for (const ep of ['/projects', '/layouts', '/plots', '/customers', '/enquiries', '/followups?view=all', '/site-visits', '/bookings', '/registrations', '/receipts', '/refunds', '/expenses', '/commissions', '/commission-payments', '/employees', '/brokers', '/commission-rules', '/incentives', '/documents', '/users', '/roles', '/audit-logs', '/login-logs', '/landowners', '/masters/lead-sources', '/masters/expense-categories', '/masters/document-categories', '/tenant/settings', '/tenant/profile', '/subscriptions/current', '/subscriptions/usage', '/permissions/catalogue', `/bookings/${bookingId}`, `/customers/${customerId}`, `/enquiries/${enquiryId}`, `/projects/${projectId}`, `/plots/${plotIds[0]}`, `/customers/${customerId}/statement`]) {
      const r = await call('GET', ep);
      const d = r.data; const row = Array.isArray(d?.data) ? d.data[0] : Array.isArray(d) ? d[0] : d;
      console.log('#', ep.replace(/[0-9A-Fa-f-]{36}/g, ':id'), '=>', shape(row));
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
