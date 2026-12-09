// Row-level data scope by role: ALL, ASSIGNED (employee's own records), OWN (broker's own records).
const isId = v => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const NONE = '1=0';

export function scopeFilter(req, { employeeCol, brokerCol }) {
  if (req.dataScope === 'ASSIGNED') return employeeCol && isId(req.employeeId) ? `${employeeCol}='${req.employeeId}'` : NONE;
  if (req.dataScope === 'OWN') return brokerCol && isId(req.brokerId) ? `${brokerCol}='${req.brokerId}'` : NONE;
  return '1=1';
}
