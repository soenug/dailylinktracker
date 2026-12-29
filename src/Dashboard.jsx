import {
  ArrowDownRight, ArrowRight, ArrowUpRight, BarChart3, Building2, CalendarDays, ChevronLeft,
  ChevronRight, Link2, Plus, Sparkles, Tags,
} from 'lucide-react';
import {
  Busy, dayLabel, Empty, moveDay, Problem, Tag, toneFor, weekLabel,
} from './ui.jsx';

function WeekArtwork() {
  return <svg className="hero-art" viewBox="0 0 480 230" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="hero-stroke" x1="140" y1="110" x2="470" y2="110" gradientUnits="userSpaceOnUse">
        <stop stopColor="#ab96ff" stopOpacity="0" /><stop offset="1" stopColor="#d0c0ff" stopOpacity=".5" />
      </linearGradient>
    </defs>
    <g stroke="url(#hero-stroke)">
      {Array.from({ length: 10 }, (_, i) => <rect key={i} x={168 + i * 11} y={-84 + i * 12}
        width={330 - i * 6} height={330 - i * 6} rx={63 - i * 3} transform="rotate(29 345 94)" />)}
      <path d="M25 154h400M66 189h405M45 119h425M118 84h360" opacity=".34" />
    </g>
    <circle cx="344" cy="72" r="3" fill="#d2c1ff" /><circle cx="406" cy="164" r="4" fill="#bca5ff" />
    <circle cx="287" cy="166" r="2" fill="#d2c1ff" />
  </svg>;
}

function Metric({ icon: Icon, tone, name, value, children }) {
  return <article className="panel metric">
    <span className={`metric-icon tone-${tone}`}><Icon size={20} /></span>
    <div><h2>{name}</h2><strong>{value}</strong><div className="metric-context">{children}</div></div>
  </article>;
}

function LinkChart({ week, showDay }) {
  const step = Math.max(1, Math.ceil(Math.max(...week.days.map(({ count }) => count)) / 4));
  const max = step * 4;
  return <section className="panel chart-panel">
    <div className="section-head"><div className="section-title"><span className="section-icon tone-0"><BarChart3 size={18} /></span>
      <div><h2>Links by day</h2><p>How many links were saved each day.</p></div></div>
      <span className="chart-legend"><i /> Links saved</span></div>
    <div className="chart" aria-label="Daily link totals">
      <div className="chart-scale" aria-hidden="true">{[4, 3, 2, 1, 0].map((n) => <span key={n}>{n * step}</span>)}</div>
      <div className="chart-grid" aria-hidden="true">{[4, 3, 2, 1, 0].map((n) => <span key={n} />)}</div>
      <div className="chart-days">
        {week.days.map(({ day, count }) => <button key={day} type="button" disabled={day > week.today} onClick={() => showDay(day)}
          className={`chart-day${day === week.today ? ' chart-today' : ''}${day > week.today ? ' chart-future' : ''}`}
          aria-label={`${dayLabel(day, { weekday: 'long', month: 'long', day: 'numeric' })}: ${count} ${count === 1 ? 'link' : 'links'}.`}>
          <div className="bar-track">
            <div className={`bar${count ? '' : ' zero'}`} style={{ '--height': `${count / max * 100}%` }}>
              {count > 0 && <span className="bar-count">{count}</span>}
            </div>
          </div>
          <span className="bar-label">{dayLabel(day, { weekday: 'short' })}</span>
        </button>)}
      </div>
    </div>
  </section>;
}

function TopTags({ week, showTag }) {
  const highest = week.topTags[0]?.count || 1;
  return <section className="panel top-tags-panel">
    <div className="section-head"><div className="section-title"><span className="section-icon tone-1"><Tags size={18} /></span>
      <div><h2>Top detected tags</h2><p>Most frequent keywords this week.</p></div></div></div>
    {!week.topTags.length ? <Empty icon={Sparkles} title="No tags detected yet">Detected tags appear here as links are saved.</Empty>
      : <div className="tag-ranking">{week.topTags.map(({ label, count }) => <button key={label} type="button"
        className={`rank-item tone-${toneFor(label)}`} onClick={() => showTag(label)} aria-label={`View links tagged ${label}`}>
        <span className="rank-label"><Tag label={label} /><strong>{count}</strong></span>
        <span className="rank-track"><span style={{ '--progress': `${count / highest * 100}%` }} /></span>
      </button>)}</div>}
  </section>;
}

export default function WeeklyOverview({ data, error, retry, selectWeek, showDay, showLinks, addLink }) {
  const current = data && data.today >= data.start && data.today <= data.end;
  const change = data ? data.total - data.prior : 0;
  return <>
    <div className="hero">
      <WeekArtwork />
      <div className="hero-content">
        <span className="hero-eyebrow"><span /> TEAM LINK LOG</span>
        <h1>Weekly overview</h1>
        <p>See what your team saved and which keywords turned up this week.</p>
        {addLink && <button className="button hero-button" onClick={addLink}><Plus size={18} /> Add a link</button>}
      </div>
    </div>
    <div className="week-heading">
      <div className="week-label"><span className="week-icon"><CalendarDays size={20} /></span>
        <div><h2>{data ? weekLabel(data.start, data.end) : 'Your week'}</h2><p>{current ? 'Current week' : 'Monday to Sunday'}</p></div></div>
      <div className="week-actions">
        <button className="button small secondary" onClick={() => selectWeek('')} disabled={!data || current}>This week</button>
        <div className="week-arrows">
          <button className="icon-button" disabled={!data} onClick={() => selectWeek(moveDay(data.start, -7))} aria-label="Previous week"><ChevronLeft size={18} /></button>
          <button className="icon-button" disabled={!data || current || data.start > data.today} onClick={() => selectWeek(moveDay(data.start, 7))} aria-label="Next week"><ChevronRight size={18} /></button>
        </div>
      </div>
    </div>
    {error ? <Problem message={error} retry={retry} /> : !data ? <Busy label="Loading weekly activity…" /> : <>
      <div className="metric-grid">
        <Metric icon={Link2} tone={0} name="Links saved" value={data.total}>
          {change !== 0 ? <><span className={`trend${change < 0 ? ' trend-down' : ''}`}>
            {change > 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}{change > 0 ? '+' : ''}{change}</span> vs. previous week</> : 'Same as the previous week'}
        </Metric>
        <Metric icon={Building2} tone={1} name="Companies" value={data.companies}>Unique companies in this week</Metric>
        <Metric icon={Sparkles} tone={3} name="Links with tags" value={data.tagged}>
          {data.total ? `${Math.round(data.tagged / data.total * 100)}% of links saved this week` : 'No links tagged this week'}
        </Metric>
      </div>
      <div className="insights-grid">
        <LinkChart week={data} showDay={showDay} />
        <TopTags week={data} showTag={(tag) => showLinks({ tag, from: data.start, to: data.end })} />
      </div>
      <section className="panel weekly-browse"><div className="section-head">
        <div className="section-title"><span className="section-icon tone-0"><Link2 size={18} /></span>
          <div><h2>Links from this week</h2><p>Browse the week’s positions by category in link history.</p></div></div>
        <button className="button small secondary" onClick={() => showLinks({ from: data.start, to: data.end })}>Browse links <ArrowRight size={15} /></button>
      </div></section>
    </>}
  </>;
}
