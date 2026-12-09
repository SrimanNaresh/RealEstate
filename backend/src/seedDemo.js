// Seeds realistic demo data into an EXISTING workspace through the public API (so every business rule applies).
// Usage: node src/seedDemo.js <email> <password> [baseUrl]
// Creates: project, layout with a generated plan image, 24 mapped plots, published layout, employees, broker,
// customers, enquiries with follow-ups, a site visit, bookings, receipts and an expense.
import zlib from 'node:zlib';

const [email, password, baseArg] = process.argv.slice(2);
if (!email || !password) { console.error('Usage: node src/seedDemo.js <email> <password> [baseUrl]'); process.exit(1); }
const BASE = (baseArg || `http://127.0.0.1:${process.env.PORT || 5210}`) + '/api/v1';
let token;
async function call(method, path, body, headers = {}) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

/* ---- tiny PNG encoder for the generated layout plan ---- */
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(w, h, px) {
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function drawPlan(W, H, rects) {
  const px = Buffer.alloc(W * H * 3, 0xff);
  const fill = (x0, y0, x1, y1, c) => { for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) px.set(c, (y * W + x) * 3); };
  const box = (x0, y0, x1, y1, c, t = 2) => { fill(x0, y0, x1, y0 + t, c); fill(x0, y1 - t, x1, y1, c); fill(x0, y0, x0 + t, y1, c); fill(x1 - t, y0, x1, y1, c); };
  fill(0, 0, W, H, [250, 248, 240]);
  fill(40, 380, W - 40, 440, [205, 205, 205]); // main road
  fill(W / 2 - 30, 40, W / 2 + 30, H - 40, [205, 205, 205]); // cross road
  fill(W - 220, 470, W - 60, 740, [200, 230, 200]); // park
  for (const r of rects) box(r[0], r[1], r[2], r[3], [60, 60, 60], 3);
  box(20, 20, W - 20, H - 20, [30, 30, 30], 4);
  return png(W, H, px);
}

async function main() {
  const login = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then(r => r.json());
  if (!login.access_token) throw new Error('Login failed: ' + JSON.stringify(login));
  token = login.access_token;
  console.log('Signed in. Seeding demo data…');

  const project = await call('POST', '/projects', { project_code: 'GM', name: 'Green Meadows', project_type: 'Residential plots', location: 'Saravanampatti, Coimbatore', district: 'Coimbatore', state: 'Tamil Nadu',
    survey_numbers: '112/1A, 112/2', total_area: 4.2, area_unit: 'ACRE', status: 'ACTIVE', approval_authority: 'DTCP', approval_number: 'DTCP/118/2026', rera_number: 'TN/29/Layout/0457/2026' });
  const layout = await call('POST', '/layouts', { project_id: project.id, layout_code: 'GM-P1', name: 'Phase 1', area_unit: 'SQFT', total_area: 182952, saleable_area: 120000, road_area: 42000, park_area: 18000 });

  // 24 plots in 4 blocks of 6 around the cross road; rectangles in image pixels
  const W = 1400, H = 900; const rects = []; const plots = [];
  const blocks = [[60, 60], [W / 2 + 50, 60], [60, 460], [W / 2 + 50, 460]];
  let n = 1;
  for (const [bx, by] of blocks) for (let row = 0; row < 2; row++) for (let col = 0; col < 3; col++) {
    const x0 = bx + col * 190, y0 = by + row * 150, r = [x0, y0, x0 + 180, y0 + 140];
    if (bx > W / 2 && by > 400 && col === 2) continue; // park area
    rects.push(r);
    plots.push({ site_number: String(n), length_ft: 30 + (col === 2 ? 10 : 0), width_ft: 40 + row * 5, facing: row === 0 ? 'NORTH' : 'SOUTH', road_width_ft: row === 0 ? 30 : 23,
      plot_type: col === 0 ? 'CORNER' : 'REGULAR', standard_rate: 1450 + (row === 0 ? 100 : 0), special_rate: col === 0 ? 1700 : null, rect: r });
    n++;
  }
  const created = [];
  for (const p of plots) { const { rect, ...body } = p; const row = await call('POST', '/plots', { ...body, layout_id: layout.id }); created.push({ ...row, rect }); }

  // upload generated plan
  const buf = drawPlan(W, H, rects);
  const up = await call('POST', '/files/upload-url', { filename: 'green-meadows-phase1.png', mime_type: 'image/png', file_size: buf.length });
  const fd = new FormData(); fd.append('file', new Blob([buf], { type: 'image/png' }), 'plan.png');
  const put = await fetch(BASE.replace('/api/v1', '') + up.upload_url, { method: 'PUT', body: fd });
  if (!put.ok) throw new Error('upload failed ' + put.status);
  await call('POST', '/files/complete', { file_id: up.file_id });
  const version = await call('POST', `/layouts/${layout.id}/versions`, { file_id: up.file_id, image_width: W, image_height: H, remarks: 'DTCP approved plan' });
  await call('POST', `/layouts/${layout.id}/map`, { version_id: version.id, mappings: created.map(p => ({ plot_id: p.id, polygon: [[p.rect[0] / W, p.rect[1] / H], [p.rect[2] / W, p.rect[1] / H], [p.rect[2] / W, p.rect[3] / H], [p.rect[0] / W, p.rect[3] / H]] })) });
  await call('POST', `/layouts/${layout.id}/publish`, { version_id: version.id });
  console.log(`Layout published with ${created.length} mapped plots.`);

  const emp = await call('POST', '/employees', { name: 'Karthik R', mobile: '9876500011', designation: 'Sales Executive', project_ids: [project.id], status: 'ACTIVE' });
  const emp2 = await call('POST', '/employees', { name: 'Priya S', mobile: '9876500012', designation: 'Senior Sales Executive', project_ids: [project.id], status: 'ACTIVE' });
  const broker = await call('POST', '/brokers', { name: 'Arun Realty', mobile: '9123400001', default_basis: 'PCT_NET', default_rate: 2, status: 'ACTIVE' });
  const sources = await call('GET', '/masters/lead-sources');
  const src = (Array.isArray(sources) ? sources : sources.data || [])[0];

  const people = [['Ravi Kumar', '9840100001', 'Coimbatore'], ['Lakshmi Narayanan', '9840100002', 'Tiruppur'], ['Mohammed Irfan', '9840100003', 'Coimbatore'],
    ['Deepa Venkat', '9840100004', 'Erode'], ['Suresh Babu', '9840100005', 'Pollachi'], ['Anitha Raj', '9840100006', 'Coimbatore']];
  const customers = [];
  for (const [name, mobile, city] of people) customers.push(await call('POST', '/customers', { name, mobile, whatsapp: mobile, city, state: 'Tamil Nadu', customer_type: 'INDIVIDUAL' }));

  const soon = h => new Date(Date.now() + h * 3600e3).toISOString();
  const enquiries = [];
  for (let i = 0; i < customers.length; i++) {
    enquiries.push(await call('POST', '/enquiries', { customer_id: customers[i].id, source_id: src?.id, priority: ['HOT', 'HIGH', 'MEDIUM', 'MEDIUM', 'LOW', 'HIGH'][i],
      assigned_employee_id: i % 2 ? emp2.id : emp.id, broker_id: i === 0 ? broker.id : null, budget: 1800000 + i * 150000, required_area: 1200,
      interests: [{ project_id: project.id, layout_id: layout.id, plot_id: created[i + 2].id }], first_followup_at: soon(i < 3 ? -20 + i * 12 : 24 * i) }));
  }
  await call('POST', `/enquiries/${enquiries[1].id}/followups`, { communication_mode: 'CALL', notes: 'Discussed pricing and corner plot options', customer_response: 'Will visit this weekend', new_status: 'INTERESTED', next_followup_at: soon(30) });
  await call('POST', '/site-visits', { enquiry_id: enquiries[1].id, project_id: project.id, visit_date: soon(48), employee_id: emp2.id, plot_ids: [created[3].id, created[4].id] });

  const today = new Date().toISOString().slice(0, 10);
  const book = async (i, plotIdx, rate, discount, brokers = []) => call('POST', '/bookings', {
    project_id: project.id, layout_id: layout.id, enquiry_id: enquiries[i].id, employee_id: i % 2 ? emp2.id : emp.id,
    plots: plotIdx.map(k => ({ plot_id: created[k].id, rate })), customers: [{ customer_id: customers[i].id, ownership_share: 100 }],
    discount, advance_amount: 200000, payment_terms: '10% on booking, balance before registration', expected_registration_date: new Date(Date.now() + 45 * 86400e3).toISOString().slice(0, 10), brokers,
  }, { 'Idempotency-Key': `demo-${layout.id}-${i}` });
  const b1 = await book(0, [0], 1700, 25000, [{ broker_id: broker.id }]);
  const b2 = await book(2, [7, 8], 1450, 0);
  await call('POST', '/receipts', { receipt_date: today, customer_id: customers[0].id, amount: 500000, payment_mode: 'NEFT_RTGS', reference_number: 'UTR2026120901', allocations: [{ booking_id: b1.id, amount: 500000 }] }, { 'Idempotency-Key': `demo-r1-${b1.id}` });
  await call('POST', '/receipts', { receipt_date: today, customer_id: customers[2].id, amount: 300000, payment_mode: 'UPI', reference_number: 'UPI88231', allocations: [{ booking_id: b2.id, amount: 300000 }] }, { 'Idempotency-Key': `demo-r2-${b2.id}` });
  await call('POST', `/plots/${created[5].id}/hold`, { customer_id: customers[3].id, hours: 24, remarks: 'Customer arranging advance' });
  const cats = await call('GET', '/masters/expense-categories');
  const cat = (Array.isArray(cats) ? cats : cats.data || [])[0];
  if (cat) await call('POST', '/expenses', { expense_date: today, category_id: cat.id, project_id: project.id, payee: 'Sri Murugan Earthmovers', amount: 48000, payment_mode: 'CASH', remarks: 'Road levelling' });
  console.log(`Demo data ready: 1 project, 1 published layout, ${created.length} plots, 6 customers, 6 enquiries, 2 bookings, 2 receipts.`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
