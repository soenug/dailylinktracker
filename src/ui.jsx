import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle, Building2, ExternalLink, FileText, Link2, LoaderCircle, Pencil, ShieldCheck, Sparkles, X,
} from 'lucide-react';
import ApplicationStatus, { ApplicationStatusLabel, applicationLabels } from './ApplicationStatus.jsx';

const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/$/u, '');

export async function api(path, { method = 'GET', body, signal, format = 'json' } = {}) {
  const response = await fetch(`${apiBase}/api${path}`, {
    method, signal, credentials: 'include',
    ...(method !== 'GET' ? {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    } : {}),
  });
  const data = response.status === 204 ? null : response.ok && format === 'text'
    ? await response.text() : await response.json();
  if (response.status === 401 && path !== '/session' && !signal?.aborted) {
    window.dispatchEvent(new Event('tracker:session-expired'));
  }
  if (!response.ok) throw Object.assign(new Error(data?.message || 'Something went wrong.'), {
    status: response.status, data,
  });
  return data;
}

const asDay = (value) => new Date(`${value}T00:00:00Z`);
export function dayLabel(day, options = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(asDay(day));
}
export const moveDay = (day, offset) => new Date(asDay(day).getTime() + offset * 86_400_000)
  .toISOString().slice(0, 10);
export function weekLabel(start, end) {
  const withYear = { month: 'short', day: 'numeric', year: 'numeric' };
  return `${dayLabel(start, start.slice(0, 4) !== end.slice(0, 4) ? withYear : undefined)} – ${dayLabel(end, withYear)}`;
}

export const hostFor = (url) => new URL(url).hostname.replace(/^www\./u, '');
const knownTags = { hybrid: 0, 'public trust': 1, 'in person': 2, remote: 3, 'on site': 4, 'security clearance': 5 };
export function toneFor(label) {
  const key = label.toLowerCase();
  return Object.hasOwn(knownTags, key) ? knownTags[key]
    : [...key].reduce((sum, character) => sum + character.codePointAt(0), 0) % 6;
}
export const initials = (name) => name.trim().split(/\s+/u).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
export function Tag({ label }) {
  return <span className={`tag tone-${toneFor(label)}`}><span className="tag-dot" />{label}</span>;
}

export function Busy({ label = 'Loading…' }) {
  return <div className="state-box" role="status"><LoaderCircle className="spin" size={23} />{label}</div>;
}

export function Problem({ message, retry }) {
  return <div className="notice error-notice" role="alert">
    <AlertCircle size={19} /><div>{message}</div>
    {retry && <button className="button small secondary" onClick={retry}>Try again</button>}
  </div>;
}

export function Empty({ icon: Icon = Link2, title, action, children }) {
  return <div className="empty">
    <span className="empty-icon"><Icon size={22} /></span>
    <strong>{title}</strong><p>{children}</p>{action}
  </div>;
}

export function Drawer({ title, icon: Icon = Link2, busy, onClose, children }) {
  const dialog = useRef(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    element.querySelector('input, select, textarea')?.focus();
    return () => { if (element.open) element.close(); };
  }, []);
  return <dialog ref={dialog} className="drawer" aria-labelledby={id}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="drawer-layout input-drawer">
      <header className="drawer-header"><span className="drawer-icon"><Icon size={22} /></span>
        <button className="icon-button" disabled={busy} onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}><X size={21} /></button></header>
      <div className="drawer-body"><h2 id={id}>{title}</h2>{children}</div>
    </div>
  </dialog>;
}

export function StatusLabels({ item, showValid = false }) {
  return <div className="link-statuses">
    {item.status === 'invalid' ? <span className="status-label invalid-label" title={item.statusNote || undefined}><AlertCircle size={12} /> Invalid</span>
      : showValid && <span className="status-label valid-label"><ShieldCheck size={12} /> Valid</span>}
    {item.needsReview && <span className="status-label edited-label" title={item.editedBy ? `Last edited by ${item.editedBy}` : undefined}>
      <Pencil size={11} /> Edited · needs recheck
    </span>}
  </div>;
}

function ApplicationSnapshotDrawer({ bidderId, item, onClose }) {
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api(`/members/${bidderId}/links/${item.id}/application-snapshot`)
      .then((data) => { if (active) setSnapshot(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [bidderId, item.id]);
  const title = item.title || 'Untitled position';
  return <Drawer title="Saved page text" icon={FileText} onClose={onClose}>
    <p className="drawer-summary">{title} · {item.company}</p>
    <p className="muted"><a href={item.url} target="_blank" rel="noreferrer">{item.url}</a></p>
    {error && <Problem message={error} />}
    {!error && !snapshot && <p className="muted"><LoaderCircle className="spin" size={16} /> Loading saved text…</p>}
    {snapshot && <>
      <p className="muted">Captured when status moved from {applicationLabels[snapshot.fromStatus] || snapshot.fromStatus} to{' '}
        {applicationLabels[snapshot.toStatus] || snapshot.toStatus}
        {' · '}{new Date(snapshot.capturedAt).toLocaleString()} · {snapshot.capturedBy}</p>
      {snapshot.message && !snapshot.content ? <Problem message={snapshot.message} /> : null}
      {snapshot.message && snapshot.content ? <p className="muted">{snapshot.message}</p> : null}
      {snapshot.content
        ? <pre className="application-snapshot-text">{snapshot.content}</pre>
        : !snapshot.message && <p className="muted">No page text was available for this URL.</p>}
    </>}
  </Drawer>;
}

export function Entries({
  items, showDate, showValid, showApplication, readOnlyApplication, applicationBidderId, onEdit, onReview,
}) {
  const [snapshotItem, setSnapshotItem] = useState(null);
  const [snapshotIds, setSnapshotIds] = useState(() => new Set());
  const adminApplication = Boolean(applicationBidderId);
  return <>
    <div className="table-scroll">
      <table className={`entries${showDate ? ' dated-entries' : ''}${showApplication ? ' application-entries' : ''}`} role="table">
        <caption className="sr-only">Saved links</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col">Position title</th><th scope="col">Company</th>
          <th scope="col">Tags</th>{showDate && <th scope="col">Saved date</th>}
          {showApplication && <th scope="col">Application Status</th>}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody role="rowgroup">{items.map((item) => {
          const title = item.title || 'Untitled position';
          const flagged = item.status === 'invalid' ? 'invalid-entry' : item.needsReview ? 'edited-entry' : undefined;
          const hasSnapshot = item.hasApplicationSnapshot || snapshotIds.has(item.id);
          return <tr key={item.id} role="row" className={flagged}>
            <td role="cell" className="position-cell"><div className="entry-link"><span className={`entry-icon tone-${toneFor(item.company)}`}><Link2 size={17} /></span>
              <div className="entry-text"><a className="entry-title" href={item.url} target="_blank" rel="noreferrer" title={title}>{title}</a>
                {!item.title && <span className="muted">{hostFor(item.url)}</span>}
                {(showValid || flagged) && <StatusLabels item={item} showValid={showValid} />}</div></div></td>
            <td role="cell" className="position-company"><span className="company-cell"><Building2 size={14} />{item.company}</span></td>
            <td role="cell" className="position-tags">{item.tags.length ? <div className="tags">{item.tags.map((label) => <Tag key={label} label={label} />)}</div>
              : <span className="muted" title={item.scanMessage}>{item.scanStatus === 'unavailable' ? 'Not scanned' : 'No tags'}</span>}</td>
            {showDate && <td role="cell" className="position-date"><div className="date-cell">
              <time dateTime={item.day} title={dayLabel(item.day, { dateStyle: 'full' })}>{dayLabel(item.day, { dateStyle: 'medium' })}</time>
            </div></td>}
            {showApplication && <td role="cell" className="position-application">
              {readOnlyApplication ? <ApplicationStatusLabel status={item.applicationStatus} />
                : <ApplicationStatus status={item.applicationStatus} title={title} admin={adminApplication}
                  save={async (status) => {
                    const result = await api(`/links/${item.id}/application`, {
                      method: 'PATCH',
                      body: {
                        status,
                        ...(adminApplication ? { bidderId: Number(applicationBidderId) } : {}),
                      },
                    });
                    if (result.hasApplicationSnapshot) {
                      setSnapshotIds((current) => new Set(current).add(item.id));
                    }
                    return result.applicationStatus;
                  }} />}
              {adminApplication && hasSnapshot && <button type="button"
                className="button small secondary application-snapshot-button"
                onClick={() => setSnapshotItem(item)}>
                <FileText size={14} /> View saved page
              </button>}
            </td>}
            <td role="cell" className="position-open"><div className="entry-actions">
              {onReview && <button className="icon-button open-link review-action" onClick={() => onReview(item)}
                aria-label={`Review validity of ${title}`} title="Review validity"><ShieldCheck size={16} /></button>}
              {onEdit && <button className="icon-button open-link" onClick={() => onEdit(item)}
                aria-label={`Edit link for ${title}`} title="Edit link"><Pencil size={14} /></button>}
              <a className="icon-button open-link" href={item.url} target="_blank" rel="noreferrer" aria-label={`Open ${title} in a new tab`}><ExternalLink size={16} /></a>
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {snapshotItem && <ApplicationSnapshotDrawer bidderId={applicationBidderId} item={snapshotItem}
      onClose={() => setSnapshotItem(null)} />}
  </>;
}

export function Brand() {
  return <div className="brand"><img src="/mark.svg" width="38" height="38" alt="" />
    <div><strong>Link Tracker</strong><span>DAILY WORKSPACE</span></div></div>;
}

export function FeatureBadge() {
  return <span className="feature-badge"><Sparkles size={14} /> Smart link capture</span>;
}
