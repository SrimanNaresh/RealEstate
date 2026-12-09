import { useState } from 'react';
import { api, openFile, uploadFile } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { dateTime } from '../lib/format.js';
import { useOptions } from './Form.jsx';
import { ConfirmModal, ErrorBox, Field, Modal, SimpleTable, Spinner, useAsync, useToast } from './ui.jsx';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.xlsx';
const fmtSize = b => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);

export function UploadDocModal({ entityType, entityId, onClose, onDone }) {
  const cats = useOptions('/masters/document-categories');
  const options = cats.filter(c => !entityType || c.entity_type === entityType);
  const [file, setFile] = useState(null);
  const [type, setType] = useState('');
  const [title, setTitle] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async () => {
    if (!file || !type) { setErr({ message: 'Choose a file and document type' }); return; }
    setBusy(true); setErr(null);
    try {
      const file_id = await uploadFile(file);
      await api.post('/documents', { file_id, document_type: type, title: title || file.name, remarks, links: entityType ? [{ entity_type: entityType, entity_id: entityId }] : [] });
      onDone(); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title="Upload document" onClose={onClose} size="narrow" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={submit}>{busy ? <Spinner /> : 'Upload'}</button></>}>
      <ErrorBox error={err} />
      <div className="stack">
        <Field label="File" required hint="PDF, JPG, PNG or XLSX"><input type="file" className="input" accept={ACCEPT} onChange={e => setFile(e.target.files[0] || null)} style={{ paddingTop: 6 }} /></Field>
        <Field label="Document type" required>
          <input className="input" list="doc-types" value={type} onChange={e => setType(e.target.value)} placeholder="e.g. Sale agreement" />
          <datalist id="doc-types">{options.map(c => <option key={c.id} value={c.category_name} />)}</datalist>
        </Field>
        <Field label="Title"><input className="input" value={title} onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="Remarks"><textarea className="input" value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export default function DocumentsPanel({ entityType, entityId }) {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [up, setUp] = useState(false);
  const [del, setDel] = useState(null);
  const docs = useAsync(() => api.get('/documents', { entity_type: entityType, entity_id: entityId }), [entityType, entityId]);
  const checklist = useAsync(() => api.get('/documents/checklist', { entity_type: entityType, entity_id: entityId }).catch(() => null), [entityType, entityId, docs.data]);
  const rows = Array.isArray(docs.data) ? docs.data : docs.data?.data || [];
  const missing = (checklist.data?.items || checklist.data || []).filter?.(i => i.is_required && !i.uploaded) || [];
  return (
    <div>
      <div className="row mb">
        {!readOnly && can('documents.create') && <button className="btn primary sm" onClick={() => setUp(true)}>Upload document</button>}
        {missing.length > 0 && <span className="badge amber">Missing: {missing.map(m => m.category_name).join(', ')}</span>}
      </div>
      <ErrorBox error={docs.error} />
      <SimpleTable rows={rows} empty="No documents uploaded." columns={[
        { header: 'Type', key: 'document_type' },
        { header: 'Title', render: r => <button className="link-btn" onClick={() => openFile(r.file_id).catch(e => toast(e.message, 'error'))}>{r.title || r.filename}</button> },
        { header: 'Size', render: r => fmtSize(r.file_size) },
        { header: 'Uploaded', render: r => <>{dateTime(r.created_at)}<div className="small muted">{r.uploaded_by_name}</div></> },
        { header: '', render: r => !readOnly && can('documents.cancel', 'documents.admin') ? <button className="btn sm danger" onClick={() => setDel(r)}>Delete</button> : null },
      ]} />
      {up && <UploadDocModal entityType={entityType} entityId={entityId} onClose={() => setUp(false)} onDone={() => { docs.reload(); toast('Document uploaded', 'success'); }} />}
      {del && <ConfirmModal title="Delete document" tone="danger" confirmLabel="Delete" message={`Delete "${del.title}"? This removes it from all linked records.`}
        onClose={() => setDel(null)} onConfirm={async () => { await api.del(`/documents/${del.id}`); docs.reload(); }} />}
    </div>
  );
}
