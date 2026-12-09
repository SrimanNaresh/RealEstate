import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from './DataTable.jsx';
import { FormModal, clearOptionsCache } from './Form.jsx';
import { PageHead, useToast } from './ui.jsx';

/**
 * Config-driven list + create/edit page.
 * cfg: {title, sub, path, perm, columns, fields, filters, toEdit(row), onRow, exportName, createLabel, editable}
 */
export default function ResourcePage({ cfg, embedded }) {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [edit, setEdit] = useState(null);
  const [key, setKey] = useState(0);
  const canCreate = !readOnly && can(`${cfg.perm}.create`);
  const canEdit = !readOnly && can(`${cfg.perm}.edit`) && cfg.editable !== false;
  const cols = [...cfg.columns];
  if (canEdit && cfg.fields && !cfg.onRow) cols.push({ header: '', key: '_e', render: r => <button className="btn sm" onClick={() => setEdit(r)}>Edit</button> });
  const save = async v => {
    const body = cfg.toBody ? cfg.toBody(v) : v;
    if (edit?.id) await api.put(`${cfg.writePath || cfg.path}/${edit.id}`, body); else await api.post(cfg.writePath || cfg.path, body);
    toast(edit?.id ? 'Saved' : 'Created', 'success'); clearOptionsCache(); setKey(k => k + 1);
  };
  return (
    <>
      {!embedded && <PageHead title={cfg.title} sub={cfg.sub}>
        {canCreate && cfg.fields && <button className="btn primary" onClick={() => setEdit({})}>{cfg.createLabel || `New ${cfg.singular || ''}`}</button>}
      </PageHead>}
      {embedded && canCreate && cfg.fields && <div className="row mb"><button className="btn primary sm" onClick={() => setEdit({})}>{cfg.createLabel || 'Add'}</button></div>}
      <DataTable path={cfg.path} columns={cols} filters={cfg.filters} exportName={cfg.exportName} reloadKey={key} search={cfg.search !== false}
        onRow={cfg.onRow || (canEdit && cfg.fields ? r => setEdit(r) : undefined)} params={cfg.params} />
      {edit && <FormModal title={edit.id ? `Edit ${cfg.singular || ''}` : (cfg.createLabel || `New ${cfg.singular || ''}`)} fields={typeof cfg.fields === 'function' ? cfg.fields(edit) : cfg.fields}
        initial={edit.id ? (cfg.toEdit ? cfg.toEdit(edit) : edit) : (cfg.defaults || {})} onSubmit={save} onClose={() => setEdit(null)} />}
    </>
  );
}
