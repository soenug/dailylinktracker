import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { CategoryPanel, LinkResults, useLinkResults } from './LinkResults.jsx';
import UrlExport from './UrlExport.jsx';
import { dayLabel, Empty, moveDay } from './ui.jsx';

const firstDay = '1900-01-01';

export default function DailyDashboard({
  selectedDay, initialToday, categories, revision, selectDay, capture, onEdit, onReview, exportScope, showApplication, bidderId,
}) {
  const [category, setCategory] = useState('');
  const [knownToday, setKnownToday] = useState(initialToday);
  const [knownBidder, setKnownBidder] = useState(null);
  const endpoint = bidderId ? `/members/${bidderId}/daily` : '/links';
  const results = useLinkResults({ day: selectedDay || 'today', category }, revision, endpoint);
  const currentToday = results.data?.today;
  const currentBidder = results.data?.bidder;
  useEffect(() => { if (currentToday) setKnownToday(currentToday); }, [currentToday]);
  useEffect(() => { if (currentBidder) setKnownBidder(currentBidder); }, [currentBidder]);
  const today = currentToday || knownToday;
  const day = selectedDay || today;
  const isToday = day === today;
  const setDay = (value) => selectDay(value === today ? '' : value);
  const bidder = !results.error && (currentBidder || knownBidder);

  return <>
    <header className="page-heading daily-heading">
      <div><p className="eyebrow">{bidderId ? 'BIDDER APPLICATIONS' : 'YOUR WORKSPACE'}</p>
        <h1>{bidderId ? bidder ? `${bidder.name}’s applications` : 'Bidder applications' : 'Daily links'}</h1>
        <p>{bidderId
          ? 'Update Applied or later for this bidder. Not Applied stays with the bidder. Leaving Applied saves the job page as text.'
          : 'Browse saved positions by date and category.'}</p></div>
      {bidderId && <a className="button secondary" href="#/members"><ArrowLeft size={16} /> Back to Members</a>}
    </header>
    {capture}
    <section className="panel daily-panel" aria-label="Daily links">
      <div className="daily-date">
        <div className="week-label">
          <span className="week-icon"><CalendarDays size={20} /></span>
          <div><h2>{day ? dayLabel(day, { dateStyle: 'full' }) : 'Saved date'}</h2>
            <p>{!day || isToday ? 'Today' : 'Selected date'}</p></div>
        </div>
        <div className="daily-date-controls">
          <button type="button" className="button small secondary" disabled={isToday} onClick={() => selectDay('')}>Today</button>
          <input type="date" aria-label="Select saved date" min={firstDay} max={today} value={day || ''}
            onChange={(event) => {
              const { value, validity } = event.target;
              if (value && validity.valid) setDay(value);
            }} />
          <div className="week-arrows">
            <button type="button" className="icon-button" disabled={!day || day <= firstDay}
              onClick={() => setDay(moveDay(day, -1))} aria-label="Previous day"><ChevronLeft size={18} /></button>
            <button type="button" className="icon-button" disabled={!day || !today || day >= today}
              onClick={() => setDay(moveDay(day, 1))} aria-label="Next day"><ChevronRight size={18} /></button>
          </div>
        </div>
      </div>
      {exportScope && day && <UrlExport key={`${day}:${revision}`} day={day} validOnly={exportScope === 'valid'} />}
      <CategoryPanel categories={categories} category={category} onChange={setCategory}>
        <LinkResults results={results} onEdit={onEdit} onReview={onReview}
          showApplication={showApplication || Boolean(bidderId)}
          applicationBidderId={bidderId || undefined}
          empty={<Empty title={category ? `No links in ${category}` : isToday ? 'No links saved today' : 'No links saved on this date'}
            action={category && <button className="button small secondary" onClick={() => setCategory('')}>View all categories</button>}>
          {category ? 'Try another category or pick a different date.' : isToday && capture
            ? 'Use the form above to start today’s log.' : 'Choose another date to browse saved links.'}
        </Empty>} />
      </CategoryPanel>
    </section>
  </>;
}
