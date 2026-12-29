import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Layers3, LoaderCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, Busy, Empty, Problem } from './ui.jsx';

const linkCount = (count) => `${count} ${count === 1 ? 'link' : 'links'}`;

export default function Categories({ onChanged, notify }) {
  const [rows, setRows] = useState(null);
  const [action, setAction] = useState(null);
  const [label, setLabel] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [revision, setRevision] = useState(0);
  const field = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    api('/categories', { signal: controller.signal }).then(({ categories }) => {
      if (!controller.signal.aborted) setRows(categories);
    }).catch((err) => { if (!controller.signal.aborted) setError(err); });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => { if (action) field.current?.focus(); }, [action]);

  const reload = () => { setError(null); setRevision((value) => value + 1); };
  const start = (kind, item) => {
    setLabel(item?.label || '');
    setMoveTo('');
    setError(null);
    setAction({ kind, item });
  };
  const close = () => { setAction(null); setError(null); };
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { kind, item } = action;
    try {
      if (kind === 'add') {
        await api('/categories', { method: 'POST', body: { label } });
        notify('Category added.');
      } else if (kind === 'rename') {
        await api(`/categories/${item.id}`, { method: 'PATCH', body: { label, previousLabel: item.label } });
        notify('Category renamed.');
      } else {
        const { moved } = await api(`/categories/${item.id}`, {
          method: 'DELETE', body: { previousLabel: item.label, moveTo: moveTo || undefined },
        });
        notify(moved ? `Category removed. Moved ${linkCount(moved)}.` : 'Category removed.');
      }
      close();
      reload();
      onChanged();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  };
  const removing = action?.kind === 'remove';
  const needsDestination = removing && action.item.linkCount > 0;
  const destinations = rows?.filter((item) => item.id !== action?.item?.id) ?? [];
  return <>
    <header className="page-heading"><div><p className="eyebrow">YOUR WORKSPACE</p><h1>Categories</h1>
      <p>Manage the tabs your team uses to organize links.</p></div>
      <button className="button primary" disabled={!rows || busy} onClick={() => start('add')}><Plus size={18} /> Add category</button></header>
    <section className="panel categories-panel">
      <div className="section-head"><div className="section-title"><span className="section-icon tone-0"><Layers3 size={18} /></span>
        <div><h2>Link categories</h2><p>Renaming a category updates its saved links.</p></div></div></div>
      {action && <form className="category-editor" aria-label="Category editor" onSubmit={submit}>
        <h3>{removing ? `Remove ${action.item.label}?` : action.kind === 'rename' ? 'Rename category' : 'Add a category'}</h3>
        {removing ? <>
          <p>{needsDestination ? `Choose where to move ${linkCount(action.item.linkCount)}. No links will be deleted.` : 'This category has no saved links.'}</p>
          {needsDestination && (destinations.length ? <div className="category-editor-field">
            <label htmlFor="category-destination">Move links to</label>
            <select id="category-destination" ref={field} required value={moveTo} disabled={busy} onChange={(event) => setMoveTo(event.target.value)}>
              <option value="">Choose a category</option>
              {destinations.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </div> : <p>Add another category before removing this one.</p>)}
        </> : <label>Category name <input ref={field} required maxLength={60} disabled={busy}
          value={label} onChange={(event) => setLabel(event.target.value)} placeholder="e.g. Applications" /></label>}
        <div className="category-editor-actions">
          <button type="button" className="button small secondary" disabled={busy} onClick={close}>Cancel</button>
          <button className={`button small ${removing ? 'remove-button' : 'primary'}`} disabled={busy
            || error?.data?.code === 'category_changed' || (needsDestination ? !moveTo : !removing && !label.trim())}>
            {busy && <LoaderCircle size={16} className="spin" />}{removing ? 'Remove category' : 'Save category'}</button>
        </div>
      </form>}
      {error && <div className="panel-state"><Problem message={error.message}
        retry={!rows || error.data?.code === 'category_changed' ? () => { close(); reload(); } : undefined} /></div>}
      {!rows ? !error && <Busy label="Loading categories…" /> : rows.length ? <ul className="category-list">
        {rows.map((item) => <li key={item.id} className="category-row">
          <span className="entry-icon tone-0"><FolderOpen size={17} /></span>
          <div className="category-row-label"><strong>{item.label}</strong><span>{linkCount(item.linkCount)}</span></div>
          <button className="icon-button" disabled={busy} onClick={() => start('rename', item)}
            aria-label={`Rename ${item.label}`} title="Rename category"><Pencil size={16} /></button>
          <button className="icon-button remove-category" disabled={busy} onClick={() => start('remove', item)}
            aria-label={`Remove ${item.label}`} title="Remove category"><Trash2 size={16} /></button>
        </li>)}
      </ul> : <Empty icon={Layers3} title="No categories yet">Add one here or name a new category when saving a link.</Empty>}
    </section>
  </>;
}
