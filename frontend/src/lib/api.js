// API client: in-memory access token + httpOnly refresh cookie, automatic single-flight refresh.
const BASE = '/api/v1';
let accessToken = null;
let refreshing = null;
const listeners = new Set();

export const setToken = t => { accessToken = t; };
export const getToken = () => accessToken;
export const onAuthLost = fn => { listeners.add(fn); return () => listeners.delete(fn); };

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status; this.code = body?.error?.code; this.details = body?.error?.details; this.body = body;
  }
}

export async function refresh() {
  if (!refreshing) {
    refreshing = fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => null)); const d = await r.json(); accessToken = d.access_token; return d; })
      .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  }
  return refreshing;
}

async function raw(method, path, { body, form, headers = {}, retry = true } = {}) {
  const h = { ...headers };
  if (accessToken) h.Authorization = `Bearer ${accessToken}`;
  let payload;
  if (form) payload = form; else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers: h, body: payload, credentials: 'same-origin' });
  if (res.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    try { await refresh(); } catch { accessToken = null; listeners.forEach(f => f()); throw new ApiError(401, { error: { message: 'Session expired. Please sign in again.' } }); }
    return raw(method, path, { body, form, headers, retry: false });
  }
  return res;
}

export async function request(method, path, opts) {
  const res = await raw(method, path, opts);
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const api = {
  get: (p, params) => request('GET', p + qs(params)),
  post: (p, body, opts = {}) => request('POST', p, { body: body ?? {}, ...opts }),
  put: (p, body) => request('PUT', p, { body }),
  patch: (p, body) => request('PATCH', p, { body }),
  del: p => request('DELETE', p),
  form: (p, form) => request('POST', p, { form }),
};

export function qs(params) {
  if (!params) return '';
  const e = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return e.length ? '?' + new URLSearchParams(e).toString() : '';
}

/** Download an authenticated file (xlsx/pdf export) and save or open it. */
export async function download(path, params, { open = false } = {}) {
  const res = await raw('GET', path + qs(params));
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const name = decodeURIComponent((/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd) || [])[1] || 'download');
  const url = URL.createObjectURL(blob);
  if (open && blob.type === 'application/pdf') { window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60000); return; }
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Upload a File/Blob through the signed-URL handshake. Returns file_id. */
export async function uploadFile(file, filename) {
  const name = filename || file.name || 'upload';
  const mime = file.type || (name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
  const u = await api.post('/files/upload-url', { filename: name, mime_type: mime, file_size: file.size });
  const fd = new FormData(); fd.append('file', file, name);
  const res = await fetch(u.upload_url, { method: 'PUT', body: fd });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  await api.post('/files/complete', { file_id: u.file_id });
  return u.file_id;
}

export async function openFile(fileId) {
  const r = await api.get(`/files/${fileId}/download-url`);
  window.open(r.url, '_blank', 'noopener');
}

export const newIdempotencyKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
