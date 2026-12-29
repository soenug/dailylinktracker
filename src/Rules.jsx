import { useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api, Busy, Empty, Problem, Tag } from './ui.jsx';

let nextRow = 0;
const toRows = (rules) => rules.map(({ label, phrases }) => ({ id: nextRow++, label, phrases: phrases.join('\n') }));

export default function Rules({ notify }) {
  const [rows, setRows] = useState(null);
  const [savedRows, setSavedRows] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [focusId, setFocusId] = useState(null);
  const newLabel = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api('/rules', { signal: controller.signal }).then(({ rules }) => {
      const initial = toRows(rules);
      setRows(initial);
      setSavedRows(initial);
    }).catch((err) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => { if (focusId !== null) newLabel.current?.focus(); }, [focusId]);
  const update = (id, field, value) => setRows((current) => current.map((row) => row.id === id ? { ...row, [field]: value } : row));
  const remove = (id) => setRows((current) => current.filter((row) => row.id !== id));
  const add = () => {
    const id = nextRow++;
    setRows((current) => [...current, { id, label: '', phrases: '' }]);
    setFocusId(id);
  };
  const dirty = JSON.stringify(rows) !== JSON.stringify(savedRows);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { rules } = await api('/rules', { method: 'PUT', body: {
        rules: rows.map(({ label, phrases }) => ({ label, phrases: phrases.split('\n').map((p) => p.trim()).filter(Boolean) })),
      } });
      const updated = toRows(rules);
      setRows(updated);
      setSavedRows(updated);
      notify('Tag rules saved.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return <>
    <header className="page-heading"><div><p className="eyebrow">YOUR WORKSPACE</p><h1>Tag rules</h1>
      <p>Choose which words and phrases become tags on new links.</p></div></header>
    {!rows ? error ? <Problem message={error} retry={() => setAttempt((value) => value + 1)} /> : <Busy label="Loading tag rules…" />
      : <section className="panel rules-panel">
        <div className="section-head"><div className="section-title"><span className="section-icon tone-0"><Sparkles size={18} /></span>
          <div><h2>Automatic tags</h2><p>Matches any phrase, ignoring capitalization. Put one phrase per line.</p></div></div></div>
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            {rows.length ? <div className="rules-list">{rows.map((row, index) => <div className="rule-row" key={row.id}>
              <label>Tag name <input ref={focusId === row.id ? newLabel : undefined}
                aria-label={`Tag name ${index + 1}`} maxLength={40} required value={row.label} placeholder="e.g. Hybrid"
                onChange={(event) => update(row.id, 'label', event.target.value)} />
                {row.label.trim() && <Tag label={row.label.trim()} />}</label>
              <label>Matching phrases <textarea rows={2} aria-label={`Matching phrases ${index + 1}`}
                required value={row.phrases} maxLength={972} placeholder="e.g. hybrid schedule"
                onChange={(event) => update(row.id, 'phrases', event.target.value)} /></label>
              <button type="button" className="icon-button delete-rule" onClick={() => remove(row.id)}
                aria-label={`Remove ${row.label || `rule ${index + 1}`}`}><Trash2 size={17} /></button>
            </div>)}</div> : <Empty icon={Sparkles} title="No automatic tags">Add a rule to detect keywords in new links.</Empty>}
            <div className="rules-add"><button type="button" onClick={add} className="button secondary small" disabled={rows.length >= 30}><Plus size={16} /> Add rule</button></div>
            {error && <div className="panel-state"><Problem message={error} /></div>}
            <footer className="rules-footer"><p>Changes apply to new scans. Saved tags stay as they are.</p>
              <div><button type="button" className="button secondary" disabled={!dirty} onClick={() => { setRows(savedRows); setError(''); }}>Discard</button>
                <button className="button primary" disabled={!dirty}>{busy ? <LoaderCircle size={16} className="spin" /> : <Check size={17} />} Save rules</button></div></footer>
          </fieldset>
        </form>
      </section>}
  </>;
}
