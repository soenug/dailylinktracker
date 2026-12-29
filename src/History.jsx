import { useState } from 'react';
import { CalendarDays, Filter, Plus, Search, X } from 'lucide-react';
import { CategoryPanel, LinkResults, useLinkResults } from './LinkResults.jsx';
import { dayLabel, Empty, Problem, weekLabel } from './ui.jsx';

const noPeriod = { from: '', to: '' };

export default function History({ initialFilters, options, revision, onAdd, onEdit, onReview, showApplication }) {
  const { from, to, day, ...initialSearch } = initialFilters;
  const [filters, setFilters] = useState(initialSearch);
  const [period, setPeriod] = useState({ from: from || day || '', to: to || day || '' });
  const [draft, setDraft] = useState(period);
  const [periodError, setPeriodError] = useState('');
  const hasPeriod = Boolean(period.from && period.to);
  const results = useLinkResults({ ...filters, ...period, all: hasPeriod ? '1' : '' }, revision);
  const category = filters.category || '';
  const filtered = hasPeriod || Object.values(filters).some(Boolean);
  const update = (key, value) => setFilters((existing) => ({ ...existing, [key]: value }));
  const applyPeriod = (event) => {
    event.preventDefault();
    if (draft.from > draft.to) { setPeriodError('The end date must be on or after the start date.'); return; }
    setPeriod(draft);
    setPeriodError('');
  };
  const setDate = (key, value) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setPeriodError('');
  };
  const clearPeriod = () => { setPeriod(noPeriod); setDraft(noPeriod); setPeriodError(''); };
  const reset = () => { setFilters({}); clearPeriod(); };
  const add = () => onAdd(category);
  return <>
    <header className="page-heading"><div><p className="eyebrow">YOUR WORKSPACE</p><h1>Link history</h1>
      <p>Choose a period to see all links saved during those dates.</p></div>
      {onAdd && <button className="button primary" onClick={add}><Plus size={18} /> Add a link</button>}</header>
    <section className="panel history-panel">
      <form className="period-toolbar" onSubmit={applyPeriod}>
        <div className="section-title"><span className="section-icon tone-0"><CalendarDays size={18} /></span>
          <div><h2>Saved period</h2><p>Includes both dates.</p></div></div>
        <label>Start date <input type="date" min="1900-01-01" max="9998-12-31" required
          value={draft.from} onChange={(event) => setDate('from', event.target.value)} /></label>
        <label>End date <input type="date" min="1900-01-01" max="9998-12-31" required
          value={draft.to} onChange={(event) => setDate('to', event.target.value)} /></label>
        <button className="button small primary">Apply dates</button>
        {(hasPeriod || draft.from || draft.to) && <button className="button small secondary" type="button" onClick={clearPeriod}>All dates</button>}
      </form>
      {periodError && <div className="panel-state"><Problem message={periodError} /></div>}
      <div className="filter-toolbar">
        <div className="field-with-icon search-field"><Search size={18} />
          <label htmlFor="history-search" className="sr-only">Search saved links</label>
          <input id="history-search" type="search" placeholder="Search position, URL, or company…" value={filters.q || ''}
            onChange={(event) => update('q', event.target.value)} maxLength={200} /></div>
        <div className="filter-group">
          <Filter size={17} className="filter-icon" />
          <select aria-label="Filter by tag" value={filters.tag || ''} onChange={(event) => update('tag', event.target.value)}>
            <option value="">All tags</option>{[...new Set([...options.tags, ...(filters.tag ? [filters.tag] : [])])].map((value) => <option key={value}>{value}</option>)}</select>
        </div>
      </div>
      <CategoryPanel categories={options.categories} category={category} onChange={(value) => update('category', value)}>
        <LinkResults results={results} showDate={!hasPeriod || period.from !== period.to} onEdit={onEdit}
          onReview={onReview} showApplication={showApplication}
          empty={<Empty icon={filtered ? Search : undefined}
          title={filtered ? 'No matching links' : 'No links saved yet'}
          action={(filtered || onAdd) && <button className="button small secondary" onClick={filtered ? reset : add}>{filtered ? 'Clear filters' : 'Add a link'}</button>}>
          {filtered ? 'Try another date, category, or search.' : 'Links your team adds will appear here.'}
        </Empty>}>
          <span className="range-chip"><CalendarDays size={14} />
            {hasPeriod ? period.from === period.to ? dayLabel(period.from, { dateStyle: 'medium' }) : weekLabel(period.from, period.to) : 'All dates'}
            {hasPeriod && <button className="icon-button" aria-label="Clear selected period" onClick={clearPeriod}><X size={14} /></button>}
          </span>
          {filtered && <button className="text-button" onClick={reset}>Clear filters</button>}
        </LinkResults>
      </CategoryPanel>
    </section>
  </>;
}
