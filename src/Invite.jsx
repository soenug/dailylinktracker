import { useEffect, useState } from 'react';
import { ArrowRight, LoaderCircle, Mail } from 'lucide-react';
import { roleLabels } from './Members.jsx';
import { api, Brand, Busy, Problem } from './ui.jsx';

export default function Invite({ token, onAccepted, signedIn }) {
  const [invitation, setInvitation] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!/^[\w-]{43}$/u.test(token || '')) {
      setError('This invitation link is incomplete. Ask an admin for a new one.');
      return;
    }
    const controller = new AbortController();
    api('/invite/preview', { method: 'POST', body: { token }, signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setInvitation(result);
    }).catch((err) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [token]);
  const accept = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const session = await api('/invite/accept', { method: 'POST',
        body: { token, name: form.get('name'), password: form.get('password') } });
      onAccepted(session);
    } catch (err) {
      if (err.status === 404) setInvitation(null);
      setError(err.message);
    } finally { setBusy(false); }
  };
  return <main className="signin-shell">
    <div className="signin-brand"><Brand /></div>
    <div className="signin-grid">
      <div className="signin-intro"><span className="feature-badge"><Mail size={14} /> Workspace invitation</span>
        <h1>Join your team.</h1><p>Set up your account to start using Daily Link Tracker.</p></div>
      <section className="panel signin-card">
        <h2>Accept invitation</h2>
        {invitation && <p>You’re joining as <strong>{roleLabels[invitation.role]}</strong>.</p>}
        {error && <Problem message={error} />}
        {!invitation && !error && <Busy label="Checking invitation…" />}
        {invitation && <form onSubmit={accept}>
          <fieldset disabled={busy}>
            <label htmlFor="invite-email">Email</label>
            <input id="invite-email" type="email" autoComplete="username" value={invitation.email} readOnly />
            <label htmlFor="invite-name">Your name</label>
            <input id="invite-name" name="name" autoComplete="name" required maxLength={80} />
            <label htmlFor="invite-password">Choose a password</label>
            <input id="invite-password" name="password" type="password" autoComplete="new-password" required
              minLength={12} maxLength={200} aria-describedby="invite-password-hint" />
            <small className="muted" id="invite-password-hint">Use at least 12 characters.</small>
            <button className="button primary">{busy ? <><LoaderCircle size={16} className="spin" /> Creating account…</>
              : <>Join workspace <ArrowRight size={17} /></>}</button>
          </fieldset>
        </form>}
        <a className="invite-back" href="#/dashboard">{signedIn ? 'Back to workspace' : 'Back to sign in'}</a>
      </section>
    </div>
  </main>;
}
