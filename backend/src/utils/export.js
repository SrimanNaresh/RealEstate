import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

/** columns: [{key, header, width?, money?}] */
export async function sendXlsx(res, filename, title, columns, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 30) || 'Report');
  ws.columns = columns.map(c => ({ header: c.header, key: c.key, width: c.width || Math.max(12, c.header.length + 4) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const o = {};
    for (const c of columns) { let v = r[c.key]; if (v instanceof Date) v = v.toISOString().slice(0, 10); o[c.key] = c.money && v != null ? Number(v) : v; }
    ws.addRow(o);
  }
  columns.forEach((c, i) => { if (c.money) ws.getColumn(i + 1).numFmt = '#,##0.00'; });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}

const fmtMoney = v => (v == null ? '' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtCell = (v, c) => { if (v == null) return ''; if (v instanceof Date) return v.toISOString().slice(0, 10); return c.money ? fmtMoney(v) : String(v); };

export function pdfTable(doc, columns, rows, { startY } = {}) {
  const usable = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const totalW = columns.reduce((s, c) => s + (c.width || 12), 0);
  const widths = columns.map(c => ((c.width || 12) / totalW) * usable);
  let y = startY ?? doc.y;
  const drawHeader = () => {
    doc.font('Helvetica-Bold').fontSize(8);
    let x = doc.page.margins.left;
    doc.rect(x, y - 2, usable, 14).fill('#1f3a5f').fillColor('#ffffff');
    columns.forEach((c, i) => { doc.text(c.header, x + 2, y, { width: widths[i] - 4, align: c.money ? 'right' : 'left', lineBreak: false, ellipsis: true }); x += widths[i]; });
    doc.fillColor('#000000'); y += 16; doc.font('Helvetica').fontSize(8);
  };
  drawHeader();
  rows.forEach((r, idx) => {
    if (y > doc.page.height - doc.page.margins.bottom - 20) { doc.addPage(); y = doc.page.margins.top; drawHeader(); }
    let x = doc.page.margins.left;
    if (idx % 2) doc.rect(x, y - 2, usable, 13).fill('#f2f5f9').fillColor('#000000');
    columns.forEach((c, i) => { doc.text(fmtCell(r[c.key], c), x + 2, y, { width: widths[i] - 4, align: c.money ? 'right' : 'left', lineBreak: false, ellipsis: true }); x += widths[i]; });
    y += 13;
  });
  doc.y = y + 6;
  doc.x = doc.page.margins.left;
}

export function startPdf(res, filename, { title, subtitle, company, landscape = false } = {}) {
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 36 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}.pdf"`);
  doc.pipe(res);
  if (company) doc.font('Helvetica-Bold').fontSize(13).text(company.company_name || '', { align: 'left' });
  if (company?.address) doc.font('Helvetica').fontSize(8).text([company.address, company.city, company.state, company.pincode].filter(Boolean).join(', '));
  if (company?.mobile || company?.email) doc.fontSize(8).text([company.mobile, company.email].filter(Boolean).join(' | '));
  doc.moveDown(0.6);
  if (title) doc.font('Helvetica-Bold').fontSize(12).fillColor('#1f3a5f').text(title).fillColor('#000000');
  if (subtitle) doc.font('Helvetica').fontSize(8).fillColor('#555555').text(subtitle).fillColor('#000000');
  doc.moveDown(0.5);
  return doc;
}

export async function sendPdfTable(res, filename, title, columns, rows, company, subtitle) {
  const doc = startPdf(res, filename, { title, company, subtitle: subtitle || `Generated ${new Date().toLocaleString('en-IN', { timeZone: company?.timezone || 'Asia/Kolkata' })}`, landscape: columns.length > 7 });
  pdfTable(doc, columns, rows);
  doc.end();
}

/** If ?format=xlsx|pdf, stream export and return true. */
export async function maybeExport(req, res, { filename, title, columns, rows }) {
  const f = req.query.format;
  if (!f) return false;
  if (f === 'xlsx') { await sendXlsx(res, filename, title, columns, rows); return true; }
  if (f === 'pdf') { await sendPdfTable(res, filename, title, columns, rows, req.tenant); return true; }
  return false;
}
export { fmtMoney };
