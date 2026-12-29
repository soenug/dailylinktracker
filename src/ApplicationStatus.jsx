import { useEffect, useState } from 'react';

export const applicationLabels = {
  not_applied: 'Not Applied',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
};

export const adminApplicationLabels = {
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
};

export function ApplicationStatusLabel({ status = 'not_applied' }) {
  return <div className="application-control">
    <span className="application-mobile-label" aria-hidden="true">Application status</span>
    <span className="application-pill" data-status={status}>{applicationLabels[status]}</span>
  </div>;
}

export default function ApplicationStatus({ status, title, save, admin = false }) {
  const [saved, setSaved] = useState(status ?? 'not_applied');
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setSaved(status ?? 'not_applied'); }, [status]);

  if (admin && saved === 'not_applied') {
    return <ApplicationStatusLabel status="not_applied" />;
  }
  if (!admin && saved !== 'not_applied') {
    return <ApplicationStatusLabel status={saved} />;
  }

  const options = admin
    ? adminApplicationLabels
    : { not_applied: applicationLabels.not_applied, applied: applicationLabels.applied };

  const change = async (event) => {
    const next = event.target.value;
    if (!admin && next !== 'applied') return;
    if (admin && next === 'not_applied') return;
    setPending(next);
    setError('');
    try {
      setSaved(await save(next));
    } catch (err) { setError(err.message); }
    finally { setPending(null); }
  };

  return <div className="application-control">
    <span className="application-mobile-label" aria-hidden="true">Application status</span>
    <select value={pending ?? saved} data-status={pending ?? saved} onChange={change}
      disabled={pending !== null} aria-label={`Application status for ${title}`}>
      {Object.entries(options).map(([value, label]) => (
        <option value={value} key={value}>{label}</option>
      ))}
    </select>
    {error && <span className="application-error" role="alert">{error}</span>}
  </div>;
}
