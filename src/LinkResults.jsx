import { useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api, Busy, Entries, Problem } from './ui.jsx';

export function useLinkResults(filters, revision, endpoint = '/links') {
  const search = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const [paging, setPaging] = useState({ search, page: 1 });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const page = paging.search === search ? paging.page : 1;
  const wait = filters.q ? 180 : 0;
  const request = JSON.stringify([endpoint, search, page, revision, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(search);
    params.set('page', page);
    const timer = setTimeout(() => {
      api(`${endpoint}?${params}`, { signal: controller.signal }).then((data) => {
        if (controller.signal.aborted) return;
        const last = data.size === null ? 1 : Math.max(1, Math.ceil(data.total / data.size));
        if (page > last) setPaging({ search, page: last });
        else setResult({ request, data });
      }).catch((err) => {
        if (!controller.signal.aborted) setResult({ request, error: err.message });
      });
    }, wait);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [endpoint, page, request, search, wait]);
  return {
    page,
    setPage: (next) => setPaging({ search, page: next }),
    ...(result?.request === request ? result : {}),
    retry: () => setAttempt((value) => value + 1),
  };
}

export function CategoryPanel({ categories, category, onChange, children,
  groupLabel = 'Link categories', allLabel = 'All categories',
}) {
  const id = useId();
  const buttons = useRef([]);
  const values = ['', ...new Set([...categories, ...(category ? [category] : [])])];
  const selected = values.indexOf(category);
  const keyDown = (event, index) => {
    const last = values.length - 1;
    const targets = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      Home: 0,
      End: last,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    const next = targets[event.key];
    buttons.current[next]?.focus();
    onChange(values[next]);
  };
  return <>
    <div className="category-tabs" role="tablist" aria-label={groupLabel}>
      {values.map((value, index) => <button key={value} type="button" ref={(node) => { buttons.current[index] = node; }}
        id={`${id}-category-${index}`} role="tab" aria-selected={index === selected} aria-controls={`${id}-links`}
        tabIndex={index === selected ? 0 : -1} onClick={() => onChange(value)} onKeyDown={(event) => keyDown(event, index)}>
        {value || allLabel}
      </button>)}
    </div>
    <div className="category-panel" id={`${id}-links`} role="tabpanel" aria-labelledby={`${id}-category-${selected}`} tabIndex={0}>
      {children}
    </div>
  </>;
}

export function LinkResults({
  results, showDate, showValid, showApplication, readOnlyApplication, applicationBidderId, onEdit, onReview, empty, children,
}) {
  const { data, error, retry, page, setPage } = results;
  return <>
    <div className="history-summary"><span aria-live="polite">
      {data ? `${data.total} ${data.total === 1 ? 'link' : 'links'}` : 'Saved links'}
    </span>{children}</div>
    {error ? <div className="panel-state"><Problem message={error} retry={retry} /></div>
      : !data ? <Busy label="Loading saved links…" />
        : data.items.length ? <Entries items={data.items} showDate={showDate} showValid={showValid} showApplication={showApplication}
          readOnlyApplication={readOnlyApplication} applicationBidderId={applicationBidderId}
          onEdit={onEdit} onReview={onReview} /> : empty}
    {data?.size && data.total > data.size && <div className="pagination">
      <span>Showing {(data.page - 1) * data.size + 1}–{Math.min(data.page * data.size, data.total)} of {data.total}</span>
      <div className="week-arrows">
        <button className="icon-button" onClick={() => setPage(page - 1)} disabled={page === 1} aria-label="Previous page"><ChevronLeft size={17} /></button>
        <button className="icon-button" onClick={() => setPage(page + 1)} disabled={page * data.size >= data.total} aria-label="Next page"><ChevronRight size={17} /></button>
      </div>
    </div>}
  </>;
}
