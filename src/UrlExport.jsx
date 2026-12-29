import { useEffect, useRef, useState } from 'react';
import { ClipboardCopy, FileText, LoaderCircle } from 'lucide-react';
import { api, dayLabel, Problem } from './ui.jsx';

export default function UrlExport({ day, validOnly }) {
  const [urls, setUrls] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const output = useRef(null);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  const load = async () => {
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const text = await api(`/links/export?${new URLSearchParams({ day })}`, {
        format: 'text', signal: controller.signal,
      });
      if (!controller.signal.aborted) setUrls(text);
    } catch (err) {
      if (!controller.signal.aborted) { setUrls(null); setError(err.message); }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(urls);
      setFeedback('URLs copied.');
    } catch {
      output.current?.focus();
      output.current?.select();
      setFeedback('URLs selected. Use your device’s copy command.');
    }
  };
  const count = urls ? urls.split('\n').length : 0;
  return <section className="daily-export" aria-label="URL export">
    <div className="export-toolbar">
      <div className="export-actions">
        <button type="button" className="button small secondary" disabled={busy} onClick={load}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <FileText size={15} />}
          {busy ? 'Exporting…' : urls === null ? 'Export URLs' : 'Refresh URLs'}
        </button>
        {!busy && urls && <button type="button" className="button small secondary" onClick={copy}>
          <ClipboardCopy size={15} /> Copy URLs
        </button>}
      </div>
      <p className="muted">{validOnly ? 'Valid links only' : 'All validity statuses'} · All categories on the selected date</p>
    </div>
    {error && <Problem message={error} />}
    {!busy && urls !== null && <p className="muted" role="status">
      {feedback || (count ? `${count} ${count === 1 ? 'URL' : 'URLs'}`
        : `No ${validOnly ? 'valid ' : ''}links to export for ${dayLabel(day)}.`)}
    </p>}
    {!busy && urls && <textarea ref={output} readOnly aria-label="Exported URLs" value={urls}
      spellCheck={false} rows={Math.min(count, 7)} />}
  </section>;
}
