import { useState } from 'react';
import { AlertCircle, ExternalLink, LoaderCircle, ShieldCheck } from 'lucide-react';
import { CategoryPanel, LinkResults, useLinkResults } from './LinkResults.jsx';
import { api, Drawer, Empty, hostFor, Problem, StatusLabels } from './ui.jsx';

export default function Moderation({ revision, onEdit, onReview }) {
  const [view, setView] = useState('');
  const results = useLinkResults({ review: view === 'Invalid' ? 'invalid' : view === 'All links' ? '' : 'edited' }, revision);
  return <>
    <header className="page-heading"><div><p className="eyebrow">ADMIN</p><h1>Link review</h1>
      <p>Recheck edited links and confirm which ones are valid.</p></div></header>
    <section className="panel history-panel">
      <CategoryPanel categories={['Invalid', 'All links']} category={view} onChange={setView}
        groupLabel="Validity filters" allLabel="Needs recheck">
        <LinkResults results={results} showDate showValid onEdit={onEdit} onReview={onReview}
          empty={<Empty icon={ShieldCheck} title={view === 'Invalid' ? 'No invalid links' : view ? 'No links saved yet' : 'No links to recheck'}>
            {view === 'Invalid' ? 'Links marked invalid appear here.' : view ? 'Saved links will appear here.'
              : 'When someone edits a saved link, it appears here until an admin checks it.'}
          </Empty>} />
      </CategoryPanel>
    </section>
  </>;
}

export function ValidityDrawer({ item, onSaved, onClose, onReload }) {
  const [status, setStatus] = useState(item.status);
  const [note, setNote] = useState(item.statusNote || '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const stale = error?.data?.code === 'link_changed';
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await api(`/links/${item.id}/status`, {
        method: 'PATCH', body: { version: item.version, status, note },
      }));
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  };
  return <Drawer title="Review validity" icon={ShieldCheck} busy={busy} onClose={onClose}>
    <p className="drawer-summary">Open the link to check it, then record its current status.</p>
    <div className="review-card validity-target"><div>
      <strong>{item.title || 'Untitled position'}</strong>
      <p>{item.company} · {item.category}</p>
      <p><a href={item.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open {hostFor(item.url)}</a></p>
      <StatusLabels item={item} showValid />
      {item.editedBy && <p>Last edited by {item.editedBy}</p>}
    </div></div>
    {error && <Problem message={error.message} retry={stale ? onReload : undefined} />}
    <form className="validity-form" onSubmit={save}>
      <fieldset disabled={busy}>
        <legend>Validity status</legend>
        <label><input type="radio" name="validity" value="valid" checked={status === 'valid'} onChange={() => setStatus('valid')} />
          <ShieldCheck size={18} className="valid-choice" /> Valid</label>
        <label><input type="radio" name="validity" value="invalid" checked={status === 'invalid'} onChange={() => setStatus('invalid')} />
          <AlertCircle size={18} className="invalid-choice" /> Invalid</label>
      </fieldset>
      {status === 'invalid' && <label className="capture-field">Reason (optional)
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500}
          disabled={busy} placeholder="e.g. Posting is no longer available" rows={3} />
      </label>}
      <div className="capture-footer"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button primary" disabled={busy || stale}>
          {busy ? <LoaderCircle size={17} className="spin" /> : <ShieldCheck size={17} />} Save review
        </button></div>
    </form>
  </Drawer>;
}
