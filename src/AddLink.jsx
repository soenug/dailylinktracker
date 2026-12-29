import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Building2, Check, Link2, LoaderCircle, Pencil, Plus, ScanLine, Sparkles, Tags, TriangleAlert,
} from 'lucide-react';
import { api, dayLabel, Drawer, hostFor, Problem, Tag } from './ui.jsx';

const BATCH_MAX = 25;
const PASTED_URL = /https?:\/\/[^\s<>"']+/giu;

function parseUrls(text) {
  const seen = new Set();
  const urls = [];
  let duplicates = 0;
  for (const line of String(text).split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const found = trimmed.match(PASTED_URL);
    const candidates = found?.length
      ? found.map((raw) => raw.replace(/[.,);\]}>]+$/u, ''))
      : [trimmed];
    for (const value of candidates) {
      if (!value) continue;
      if (seen.has(value)) {
        duplicates += 1;
        continue;
      }
      seen.add(value);
      urls.push(value);
    }
  }
  const omitted = Math.max(0, urls.length - BATCH_MAX);
  return { urls: urls.slice(0, BATCH_MAX), duplicates, omitted };
}

function missingHumanFields(row) {
  const missing = [];
  if (!String(row.company || '').trim()) missing.push('company name');
  if (!String(row.title || '').trim()) missing.push('position title');
  return missing;
}

function isReadyRow(row) {
  return Boolean(row.reviewId) && !row.duplicate && !missingHumanFields(row).length
    && String(row.category || '').trim();
}

function CategorySelect({ id, categories, value, onChange, disabled, required = true }) {
  return <div className="field-with-icon"><Tags size={17} />
    <select id={id} value={value} onChange={onChange} required={required} disabled={disabled}>
      <option value="">{required ? 'Choose a category' : 'No default category'}</option>
      {[...new Set([...categories, ...(value ? [value] : [])])].map((category) => (
        <option key={category} value={category}>{category}</option>
      ))}
    </select>
  </div>;
}

function EditLinkForm({
  categories, item, onClose, onSaved, onCategoriesChanged, onReload,
}) {
  const [form, setForm] = useState({
    url: item.url, company: item.company || '', category: item.category || '',
  });
  const [review, setReview] = useState(null);
  const [title, setTitle] = useState(item.title || '');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const id = useId();
  const reviewHeading = useRef(null);
  const linkField = useRef(null);

  useEffect(() => {
    if (review) reviewHeading.current?.focus();
    else linkField.current?.focus();
  }, [review]);

  const inspect = async (event) => {
    event.preventDefault();
    setError(null);
    setBusy('inspect');
    try {
      const result = await api('/inspect', {
        method: 'POST', body: { url: form.url, linkId: item.id, version: item.version },
      });
      setTitle(result.scan.title || '');
      setForm((current) => ({
        ...current,
        company: result.company || current.company,
        category: result.category || current.category,
      }));
      setReview(result);
    } catch (err) { setError(err); }
    finally { setBusy(''); }
  };

  const save = async (event) => {
    event.preventDefault();
    setError(null);
    setBusy('save');
    try {
      const saved = await api(`/links/${item.id}`, {
        method: 'PATCH',
        body: {
          reviewId: review.reviewId, title, company: form.company, category: form.category,
        },
      });
      onSaved(saved);
    } catch (err) {
      if (err.data?.code === 'duplicate') setReview({ ...review, duplicate: err.data.duplicate });
      if (err.data?.code === 'review_expired') setReview(null);
      if (err.data?.code === 'category_removed') {
        setReview(null);
        setForm((current) => ({ ...current, category: '' }));
        onCategoriesChanged();
      }
      setError(err);
    } finally { setBusy(''); }
  };

  const stale = error?.data?.code === 'link_changed';
  return <Drawer title="Edit link" icon={Pencil} busy={Boolean(busy)} onClose={onClose}>
    <div className="capture-content">
      <p className="drawer-summary">Saving changes flags this link for an admin to recheck. Its current validity stays the same.</p>
      {error && <Problem message={error.message} retry={stale ? onReload : undefined} />}
      {!review ? <form onSubmit={inspect}>
        <fieldset disabled={Boolean(busy)} className="capture-fields">
          <div className="capture-field"><label htmlFor={`${id}-url`}>Web address</label>
            <div className="field-with-icon"><Link2 size={17} /><input id={`${id}-url`} type="url" ref={linkField}
              value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })}
              required maxLength={2048} /></div></div>
        </fieldset>
        <div className="capture-footer">
          <p><Sparkles size={15} /> Detects company, title, and tags from the page when possible.</p>
          <button className="button primary" disabled={Boolean(busy) || stale}>
            {busy === 'inspect' ? <><LoaderCircle className="spin" size={17} /> Checking…</> : <>Check link <ArrowRight size={17} /></>}
          </button>
        </div>
      </form> : <form className="review-content" onSubmit={save}>
        <h3 ref={reviewHeading} tabIndex={-1}>Review changes</h3>
        <p className="muted">{hostFor(review.url)}</p>
        {review.duplicate && <div className="notice warning-notice" role="alert">
          <TriangleAlert size={20} /><div><strong>Company already saved</strong><p>{review.duplicate.reason}</p></div>
        </div>}
        <fieldset disabled={Boolean(busy)} className="capture-fields review-fields">
          <div className="capture-field"><label htmlFor={`${id}-company`}>Company</label>
            <div className="field-with-icon"><Building2 size={17} /><input id={`${id}-company`}
              value={form.company} required maxLength={100}
              onChange={(event) => {
                setForm({ ...form, company: event.target.value });
                if (review.duplicate) setReview({ ...review, duplicate: null });
              }} /></div></div>
          <div className="capture-field"><label htmlFor={`${id}-category`}>Category</label>
            <CategorySelect id={`${id}-category`} categories={categories} value={form.category}
              onChange={(event) => setForm({ ...form, category: event.target.value })} /></div>
          <div className="capture-field capture-field-title"><label htmlFor={`${id}-title`}>Position title</label>
            <input id={`${id}-title`} value={title} required maxLength={180}
              onChange={(event) => setTitle(event.target.value)} /></div>
        </fieldset>
        <div className="capture-footer">
          <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => setReview(null)}>
            <ArrowLeft size={17} /> Back
          </button>
          <button className="button primary" disabled={Boolean(busy) || stale || Boolean(review.duplicate)
            || !form.company.trim() || !title.trim() || !form.category.trim()}>
            {busy === 'save' ? <LoaderCircle className="spin" size={17} /> : <Pencil size={16} />}
            {busy === 'save' ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>}
    </div>
  </Drawer>;
}

export default function LinkForm({
  categories, initialCategory = '', item, focusRequest, onClose, onSaved, onCategoriesChanged, onReload,
}) {
  const id = useId();
  const textField = useRef(null);
  const reviewHeading = useRef(null);
  const [text, setText] = useState('');
  const [defaultCategory, setDefaultCategory] = useState(initialCategory);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [summary, setSummary] = useState(null);

  const reviewing = rows !== null;
  useEffect(() => {
    if (item) return undefined;
    // Depend on reviewing, not rows, so typing in company/title does not steal focus.
    if (reviewing) reviewHeading.current?.focus();
    else if (focusRequest) textField.current?.focus();
    return undefined;
  }, [item, reviewing, focusRequest]);

  if (item) {
    return <EditLinkForm categories={categories} item={item} onClose={onClose} onSaved={onSaved}
      onCategoriesChanged={onCategoriesChanged} onReload={onReload} />;
  }

  const parsed = parseUrls(text);
  const urls = parsed.urls;
  const readyRows = rows?.filter((row) => isReadyRow(row) && row.included !== false) ?? [];

  const inspect = async (event) => {
    event.preventDefault();
    setError(null);
    setSummary(null);
    if (!urls.length) {
      setError(Object.assign(new Error('Paste at least one web address.'), { status: 400 }));
      return;
    }
    setBusy('inspect');
    try {
      const result = await api('/inspect-batch', {
        method: 'POST',
        body: { urls, ...(defaultCategory ? { category: defaultCategory } : {}) },
      });
      setRows(result.items.map((item) => {
        const row = {
          ...item,
          company: item.company || '',
          category: item.category || defaultCategory || '',
          title: item.scan?.title || '',
        };
        return { ...row, included: isReadyRow(row) };
      }));
    } catch (err) { setError(err); }
    finally { setBusy(''); }
  };

  const updateRow = (index, patch) => {
    setRows((current) => current.map((row, rowIndex) => {
      if (rowIndex !== index) return row;
      const next = { ...row, ...patch };
      if (Object.hasOwn(patch, 'company') && row.duplicate) next.duplicate = null;
      if (isReadyRow(next) && (row.duplicate || missingHumanFields(row).length)) next.included = true;
      return next;
    }));
  };

  const save = async (event) => {
    event.preventDefault();
    setError(null);
    setSummary(null);
    const items = readyRows.map((row) => ({
      reviewId: row.reviewId,
      company: row.company,
      category: row.category,
      title: row.title,
    }));
    if (!items.length) {
      setError(Object.assign(new Error(
        'No ready links to save. Incomplete rows stay here for human review.',
      ), { status: 400 }));
      return;
    }
    setBusy('save');
    try {
      const result = await api('/links/batch', { method: 'POST', body: { items } });
      const savedUrls = new Set(result.saved.map((saved) => saved.url));
      const remaining = rows.map((row) => {
        const failure = result.failed.find((item) => item.reviewId === row.reviewId);
        if (failure) {
          return {
            ...row,
            included: false,
            duplicate: failure.duplicate || row.duplicate,
            error: failure.message,
          };
        }
        return row;
      }).filter((row) => !savedUrls.has(row.url));
      setSummary({
        saved: result.saved.length,
        failed: result.failed.length,
        leftover: remaining.filter((row) => missingHumanFields(row).length > 0).length,
      });
      if (result.saved.length) {
        onSaved(result.saved[result.saved.length - 1]);
        setDefaultCategory(result.saved.at(-1)?.category || defaultCategory);
      }
      if (!remaining.length) {
        setRows(null);
        setText('');
      } else {
        setRows(remaining);
      }
      if (!result.saved.length && result.failed.length) {
        setError(Object.assign(new Error(result.failed[0]?.message || 'None of the links could be saved.'), {
          status: 409, data: result.failed[0],
        }));
      }
      if (result.failed.some((item) => item.code === 'category_removed')) onCategoriesChanged();
    } catch (err) {
      if (err.data?.code === 'category_removed') onCategoriesChanged();
      setError(err);
    } finally { setBusy(''); }
  };

  return <section className="panel inline-capture" aria-labelledby={`${id}-heading`}>
    <div className="section-head"><div className="section-title"><span className="section-icon tone-0"><Plus size={19} /></span>
      <div><h2 id={`${id}-heading`}>Add links</h2>
        <p>Paste one or many URLs. New links are recorded for today and start as valid.</p></div>
    </div></div>
    <div className="capture-content">
      {error && <Problem message={error.message} />}
      {summary && !error && <div className="notice" role="status">
        <Check size={18} />
        <div><strong>{summary.saved} saved</strong>
          {summary.failed ? <p>{summary.failed} could not be saved. Review the rows below.</p> : null}
          {!summary.failed && summary.leftover
            ? <p>{summary.leftover} left for human review.</p> : null}
        </div>
      </div>}
      {!rows ? <form onSubmit={inspect}>
        <fieldset disabled={Boolean(busy)} className="capture-fields">
          <div className="capture-field"><label htmlFor={`${id}-urls`}>Web addresses</label>
            <textarea id={`${id}-urls`} ref={textField} rows={8} value={text}
              placeholder={'https://example.com/job-one\nhttps://example.com/job-two'}
              onChange={(event) => { setText(event.target.value); setError(null); }}
              required />
            <p className="muted">{urls.length
              ? [
                `${urls.length} unique link${urls.length === 1 ? '' : 's'}`,
                parsed.duplicates ? `${parsed.duplicates} duplicate${parsed.duplicates === 1 ? '' : 's'} skipped` : '',
                parsed.omitted ? `max ${BATCH_MAX}` : '',
              ].filter(Boolean).join(' · ')
              : `One URL per line, up to ${BATCH_MAX}.`}</p>
          </div>
          <div className="capture-field"><label htmlFor={`${id}-default-category`}>Default category</label>
            <CategorySelect id={`${id}-default-category`} categories={categories} value={defaultCategory}
              required={false} onChange={(event) => setDefaultCategory(event.target.value)} />
          </div>
        </fieldset>
        <div className="capture-footer">
          <p><Sparkles size={15} /> Checks every link for company, title, tags, and 15-day company duplicates.</p>
          <button className="button primary" disabled={Boolean(busy) || !urls.length}>
            {busy === 'inspect'
              ? <><LoaderCircle className="spin" size={17} /> Checking {urls.length}…</>
              : <>Check {urls.length || ''} link{urls.length === 1 ? '' : 's'} <ArrowRight size={17} /></>}
          </button>
        </div>
      </form> : <form className="review-content batch-review" onSubmit={save}>
        <div className="batch-review-head">
          <h3 ref={reviewHeading} tabIndex={-1}>Review {rows.length} link{rows.length === 1 ? '' : 's'}</h3>
          <p className="muted">{readyRows.length} ready to save
            {rows.some((row) => missingHumanFields(row).length && !row.duplicate && row.reviewId)
              ? ' · incomplete rows need human review' : ''}</p>
        </div>
        <div className="batch-list">
          {rows.map((row, index) => {
            const missing = missingHumanFields(row);
            const blocked = Boolean(row.duplicate) || !row.reviewId;
            const needsHuman = !blocked && missing.length > 0;
            const canInclude = isReadyRow(row);
            return <article key={row.reviewId || row.url}
              className={`batch-row${blocked || needsHuman ? ' batch-row-blocked' : ''}`}>
              <div className="batch-row-top">
                <label className="batch-include">
                  <input type="checkbox" checked={row.included !== false && canInclude}
                    disabled={!canInclude || Boolean(busy)}
                    onChange={(event) => updateRow(index, { included: event.target.checked })} />
                  <span className="batch-url"><a href={row.url} target="_blank" rel="noreferrer">{hostFor(row.url)}</a>
                    <span className="muted">{row.url}</span></span>
                </label>
                {row.duplicate ? <span className="batch-status danger">Duplicate company</span>
                  : !row.reviewId ? <span className="batch-status danger">Check failed</span>
                    : needsHuman ? <span className="batch-status warn">Needs human review</span>
                      : <span className="batch-status ok">Ready</span>}
              </div>
              {row.duplicate && <div className="notice warning-notice" role="alert">
                <TriangleAlert size={18} /><div><p>{row.duplicate.reason}</p>
                  {row.duplicate.url && <p><a href={row.duplicate.url} target="_blank" rel="noreferrer">View previous link</a>
                    {row.duplicate.day ? ` · ${dayLabel(row.duplicate.day, { dateStyle: 'medium' })}` : ''}
                    {row.duplicate.addedBy ? ` · ${row.duplicate.addedBy}` : ''}</p>}
                </div>
              </div>}
              {needsHuman && <div className="notice warning-notice" role="status">
                <TriangleAlert size={18} /><div>
                  <strong>Needs human review</strong>
                  <p>Missing {missing.join(' and ')}. This link is skipped until those fields are filled.</p>
                </div>
              </div>}
              {row.error && !row.duplicate && <p className="batch-error">{row.error}</p>}
              <fieldset disabled={Boolean(busy) || blocked} className="capture-fields review-fields">
                <div className={`capture-field${missing.includes('company name') ? ' capture-field-missing' : ''}`}>
                  <label htmlFor={`${id}-company-${index}`}>Company</label>
                  <div className="field-with-icon"><Building2 size={17} />
                    <input id={`${id}-company-${index}`} value={row.company} maxLength={100}
                      required={canInclude}
                      placeholder={needsHuman ? 'Required for save' : undefined}
                      onChange={(event) => updateRow(index, { company: event.target.value })} /></div></div>
                <div className="capture-field"><label htmlFor={`${id}-category-${index}`}>Category</label>
                  <CategorySelect id={`${id}-category-${index}`} categories={categories} value={row.category}
                    required={canInclude}
                    onChange={(event) => updateRow(index, { category: event.target.value })} /></div>
                <div className={`capture-field capture-field-title${missing.includes('position title') ? ' capture-field-missing' : ''}`}>
                  <label htmlFor={`${id}-title-${index}`}>Position title</label>
                  <input id={`${id}-title-${index}`} value={row.title} maxLength={180}
                    required={canInclude}
                    placeholder={needsHuman ? 'Required for save' : undefined}
                    onChange={(event) => updateRow(index, { title: event.target.value })} /></div>
              </fieldset>
              <div className="batch-tags">
                <span className="entry-icon tone-1"><ScanLine size={16} /></span>
                {row.scan?.tags?.length
                  ? <div className="tags">{row.scan.tags.map((label) => <Tag key={label} label={label} />)}</div>
                  : <p className="muted">{row.scan?.message || 'No configured keywords were found.'}</p>}
              </div>
            </article>;
          })}
        </div>
        <div className="capture-footer">
          <button type="button" className="button secondary" disabled={Boolean(busy)}
            onClick={() => { setRows(null); setError(null); setSummary(null); }}>
            <ArrowLeft size={17} /> Back
          </button>
          <button className="button primary" disabled={Boolean(busy) || !readyRows.length}>
            {busy === 'save'
              ? <><LoaderCircle className="spin" size={17} /> Saving…</>
              : <><Check size={17} /> Save {readyRows.length} link{readyRows.length === 1 ? '' : 's'}</>}
          </button>
        </div>
      </form>}
    </div>
  </section>;
}
