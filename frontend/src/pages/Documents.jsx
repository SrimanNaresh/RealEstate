import { useState } from 'react';
import { api, openFile } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { UploadDocModal } from '../components/DocumentsPanel.jsx';
import { FormModal, clearOptionsCache } from '../components/Form.jsx';
import { ConfirmModal, ErrorBox, PageHead, SimpleTable, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';

const ENTITY_TYPES = ['PROJECT', 'LAYOUT', 'PLOT', 'CUSTOMER', 'BOOKING', 'REGISTRATION', 'RECEIPT', 'BROKER', 'EXPENSE', 'EMPLOYEE', 'REFUND'];

export default function Documents() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('all');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [up, setUp] = useState(false);
  const [del, setDel] = useState(null);
  const [cat, setCat] = useState(null);
  const docs = useAsync(() => api.get('/documents', { q: q || undefined, document_type: type || undefined }), [q, type]);
  const cats = useAsync(() => api.get('/masters/document-categories'), []);
  const rows = Array.isArray(docs.data) ? docs.data : docs.data?.data || [];
  const catRows = Array.isArray(cats.data) ? cats.data : cats.data?.data || [];
  return (
    <>
      <PageHead title="Documents" sub="Central register of uploaded files. Files are private and opened through short-lived signed links.">
        {!readOnly && can('documents.create') && tab === 'all' && <button className="btn primary" onClick={() => setUp(true)}>Upload</button>}
        {!readOnly && can('settings.edit') && tab === 'categories' && <button className="btn primary" onClick={() => setCat({ is_required: false, entity_type: 'BOOKING' })}>New category</button>}
      </PageHead>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'all', label: 'All documents' }, { key: 'categories', label: 'Checklist categories' }]} />
      {tab === 'all' && <div className="card">
        <div className="filters">
          <input className="input search" placeholder="Search title or file name…" value={q} onChange={e => setQ(e.target.value)} />
          <input className="input" placeholder="Document type" value={type} onChange={e => setType(e.target.value)} list="doc-type-list" />
          <datalist id="doc-type-list">{catRows.map(c => <option key={c.id} value={c.category_name} />)}</datalist>
        </div>
        <ErrorBox error={docs.error} />
        <SimpleTable rows={rows} empty="No documents." columns={[
          { header: 'Type', key: 'document_type' },
          { header: 'Title', render: r => <button className="link-btn" onClick={() => openFile(r.file_id).catch(e => toast(e.message, 'error'))}>{r.title || r.filename}</button> },
          { header: 'Linked to', render: r => (r.links || '').split(',').filter(Boolean).map(l => <span key={l} className="chip">{label(l.split(':')[0])}</span>) },
          { header: 'Uploaded', render: r => <>{dateTime(r.created_at)}<div className="small muted">{r.uploaded_by_name}</div></> },
          { header: '', render: r => !readOnly && can('documents.cancel', 'documents.admin') ? <button className="btn sm danger" onClick={() => setDel(r)}>Delete</button> : null },
        ]} />
      </div>}
      {tab === 'categories' && <div className="card"><SimpleTable rows={catRows} empty="No categories." onRow={!readOnly && can('settings.edit') ? r => setCat(r) : undefined} columns={[
        { header: 'Applies to', render: r => label(r.entity_type) }, { header: 'Category', key: 'category_name' }, { header: 'Required', render: r => (r.is_required ? <span className="badge amber">Required</span> : 'Optional') }]} /></div>}
      {up && <UploadDocModal onClose={() => setUp(false)} onDone={() => { docs.reload(); toast('Uploaded', 'success'); }} />}
      {del && <ConfirmModal title="Delete document" tone="danger" confirmLabel="Delete" message={`Delete "${del.title}"?`} onClose={() => setDel(null)} onConfirm={async () => { await api.del(`/documents/${del.id}`); docs.reload(); }} />}
      {cat && <FormModal title={cat.id ? 'Edit category' : 'New category'} onClose={() => setCat(null)} initial={cat}
        fields={[!cat.id && { name: 'entity_type', label: 'Applies to', type: 'select', options: ENTITY_TYPES, required: true }, { name: 'category_name', label: 'Category name', required: true },
          { name: 'is_required', label: 'Required', type: 'checkbox', checkLabel: 'Show as missing until uploaded' }].filter(Boolean)}
        onSubmit={async v => { if (cat.id) await api.put(`/masters/document-categories/${cat.id}`, v); else await api.post('/masters/document-categories', v); clearOptionsCache(); cats.reload(); }} />}
    </>
  );
}
