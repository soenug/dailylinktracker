import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowRight, CalendarDays, CheckCircle2, ChevronRight, FlaskConical, Globe2, Layers3, LayoutDashboard, Link2,
  LoaderCircle, LogOut, ShieldCheck, Sparkles, Users, X,
} from 'lucide-react';
import LinkForm from './AddLink.jsx';
import Categories from './Categories.jsx';
import WeeklyOverview from './Dashboard.jsx';
import DailyDashboard from './DailyDashboard.jsx';
import History from './History.jsx';
import Invite from './Invite.jsx';
import Members, { roleLabels } from './Members.jsx';
import Moderation, { ValidityDrawer } from './Moderation.jsx';
import Rules from './Rules.jsx';
import { api, Brand, Busy, dayLabel, FeatureBadge, initials, Problem } from './ui.jsx';
import './styles.css';

const defaultOptions = { categories: [], tags: [] };
const nav = [
  { route: 'dashboard', label: 'Dashboard', short: 'Week', icon: LayoutDashboard, detail: 'Weekly overview and daily counts' },
  { route: 'daily', label: 'Daily links', short: 'Daily', icon: CalendarDays, detail: 'Links saved on a single date' },
  { route: 'links', label: 'Link history', short: 'History', icon: Link2, detail: 'Browse links for a date range' },
  { route: 'review', label: 'Link review', short: 'Review', icon: ShieldCheck, detail: 'Recheck edits and set link validity', access: 'admin' },
  { route: 'categories', label: 'Categories', short: 'Groups', icon: Layers3, detail: 'Add, rename, or remove categories', access: 'edit' },
  { route: 'rules', label: 'Tag rules', short: 'Tags', icon: Sparkles, detail: 'Set keywords for automatic tags', access: 'edit' },
  { route: 'members', label: 'Members', short: 'Team', icon: Users, detail: 'Invite teammates and manage roles', access: 'admin' },
];
const validDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value || '') || value < '1900-01-01' || value > '9998-12-31') return '';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
};

function SignIn({ demoAccounts, onLogin }) {
  const [values, setValues] = useState({ username: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const signIn = async (credentials) => {
    setBusy(true);
    setError('');
    try { onLogin(await api('/session', { method: 'POST', body: credentials })); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return <main className="signin-shell">
    <div className="signin-brand"><Brand /></div>
    <div className="signin-grid">
      <div className="signin-intro"><FeatureBadge /><h1>One place for your team’s links.</h1>
        <p>Save what’s worth keeping, spot repeat links, and review the week together.</p></div>
      <section className="panel signin-card">
        <h2>Sign in</h2><p>Use your team account, or ask an admin to invite you.</p>
        {error && <Problem message={error} />}
        <form onSubmit={(event) => { event.preventDefault(); signIn(values); }}>
          <fieldset disabled={busy}>
            <label htmlFor="account-name">Email or username</label><input id="account-name" required autoComplete="username"
              maxLength={254} value={values.username} onChange={(event) => setValues({ ...values, username: event.target.value })} />
            <label htmlFor="account-password">Password</label><input id="account-password" type="password" required autoComplete="current-password"
              maxLength={200} value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })} />
            <button className="button primary">{busy ? <><LoaderCircle size={17} className="spin" /> Signing in…</>
              : <>Sign in <ArrowRight size={17} /></>}</button>
          </fieldset>
        </form>
        {Boolean(demoAccounts?.length) && <div className="demo-signin">
          <div className="demo-role-buttons">{demoAccounts.map(({ username, role, name, originalRole }) =>
            <button key={username} className="button small secondary" disabled={busy}
              onClick={() => signIn({ username, password: 'tracker-demo' })}>
              Demo as {roleLabels[role]}{role !== originalRole ? ` (${name})` : ''}
            </button>)}</div>
          <small>Uses a separate workspace with sample entries.</small></div>}
      </section>
    </div>
  </main>;
}

function SidebarItem({ item, current, go }) {
  const [dismissed, setDismissed] = useState(false);
  const { route, label, short, detail, icon: Icon } = item;
  const tooltip = `nav-tip-${route}`;
  return <div className={`nav-item${dismissed ? ' hide-tip' : ''}`} onPointerEnter={() => setDismissed(false)}>
    <a href={`#/${route}`} className={current ? 'active' : ''} aria-label={label}
      aria-describedby={tooltip} aria-current={current ? 'page' : undefined}
      onBlur={() => setDismissed(false)} onFocus={() => setDismissed(false)}
      onKeyDown={(event) => { if (event.key === 'Escape') setDismissed(true); }}
      onClick={(event) => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault(); setDismissed(true); go(route);
        }
      }}>
      <Icon size={19} /><span className="nav-label">{label}</span><span className="nav-short">{short}</span>
      {current && <ChevronRight className="nav-chevron" size={15} />}
    </a>
    <div className="nav-tooltip" role="tooltip" id={tooltip}><strong>{label}</strong><p>{detail}</p></div>
  </div>;
}

function Sidebar({ route, user, navigation, logout, demo, go }) {
  return <aside className="sidebar">
    <a className="brand-link" href="#/dashboard" onClick={(event) => { event.preventDefault(); go('dashboard'); }} aria-label="Link Tracker dashboard"><Brand /></a>
    <div className="workspace-nav"><p>WORKSPACE</p>
      <nav aria-label="Workspace">{navigation.map((item) => <SidebarItem key={item.route} item={item}
        current={item.route === route} go={go} />)}</nav>
    </div>
    <div className="sidebar-bottom">
      {demo && <div className="demo-pill"><FlaskConical size={14} /> Demo workspace</div>}
      <div className="account">
        <span className="avatar">{initials(user.name)}</span><div className="account-text"><strong title={user.name}>{user.name}</strong>
          <span>{roleLabels[user.role]}</span></div>
        <button className="icon-button" onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={17} /></button>
      </div>
    </div>
  </aside>;
}

function Workspace({ session, onLogout, onProfileChange }) {
  const isAdmin = session.user.role === 'admin';
  const isBidder = session.user.role === 'bidder';
  const canEdit = isAdmin || session.user.role === 'scrapper';
  const navigation = nav.filter(({ access }) => !access || (access === 'admin' ? isAdmin : canEdit));
  const [hash, setHash] = useState(() => location.hash);
  const [path, query = ''] = hash.split('?');
  const params = new URLSearchParams(query);
  const day = validDay(params.get('day'));
  const bidderMatch = isAdmin && path.match(/^#\/daily\/([1-9]\d*)(?:-[^/?#]+)?$/u);
  const bidderId = bidderMatch && Number.isSafeInteger(Number(bidderMatch[1])) ? bidderMatch[1] : '';
  const route = bidderId ? 'bidderDaily' : path === '#/dashboard' && day ? 'daily'
    : navigation.find((item) => `#/${item.route}` === path)?.route || 'dashboard';
  const from = validDay(params.get('from'));
  const to = validDay(params.get('to'));
  const historyFilters = { day, tag: params.get('tag')?.slice(0, 40) || '',
    ...(!day && from && to && from <= to ? { from, to } : {}) };
  const [week, setWeek] = useState(null);
  const [anchor, setAnchor] = useState('');
  const [weekError, setWeekError] = useState('');
  const [options, setOptions] = useState(defaultOptions);
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState(null);
  const [toast, setToast] = useState(null);
  const pageName = bidderId ? 'Bidder applications' : nav.find((item) => item.route === route).label;
  const notify = (message, error = false) => setToast({ message, error });

  useEffect(() => {
    const changed = () => { setHash(location.hash); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  useEffect(() => { document.title = `${pageName} | Daily Link Tracker`; }, [pageName]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (route !== 'dashboard') return;
    const controller = new AbortController();
    setWeek(null);
    setWeekError('');
    const target = `/week${anchor ? `?date=${encodeURIComponent(anchor)}` : ''}`;
    api(target, { signal: controller.signal }).then(setWeek)
      .catch((err) => { if (!controller.signal.aborted) setWeekError(err.message); });
    return () => controller.abort();
  }, [anchor, revision, route]);
  useEffect(() => {
    const controller = new AbortController();
    api('/filters', { signal: controller.signal }).then(setOptions).catch(() => {});
    return () => controller.abort();
  }, [revision]);

  const go = (target, filters = {}) => {
    const search = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
    const next = `#/${target}${search ? `?${search}` : ''}`;
    if (location.hash !== next) location.hash = next;
    setHash(next);
    window.scrollTo(0, 0);
  };
  const refresh = () => setRevision((value) => value + 1);
  const saved = (entry) => {
    refresh();
    notify(`Link saved for ${dayLabel(entry.day)}.`);
  };
  const add = canEdit ? (category = '') => go('daily', { add: '1', category }) : undefined;
  const actions = {
    onEdit: canEdit ? (item) => setDialog({ kind: 'edit', item }) : undefined,
    onReview: isAdmin ? (item) => setDialog({ kind: 'review', item }) : undefined,
  };
  const closeDialog = () => setDialog(null);
  const reload = () => { closeDialog(); refresh(); };
  const logout = async () => {
    try { await api('/session', { method: 'DELETE' }); onLogout(); }
    catch (err) { notify(err.message, true); }
  };
  return <div className="workspace">
    <a className="skip-link" href="#main-content" onClick={(event) => {
      event.preventDefault();
      document.getElementById('main-content').focus();
    }}>Skip to content</a>
    <Sidebar route={bidderId ? 'daily' : route} user={session.user} navigation={navigation} logout={logout} demo={session.demo} go={go} />
    <div className="work-area">
      <header className="topbar">
        <div className="breadcrumb"><span>Workspace</span><ChevronRight size={15} /><strong>{pageName}</strong></div>
        <div className="topbar-meta"><span><Globe2 size={15} /> <span>{session.timeZone.replaceAll('_', ' ')}</span></span>
          <span className="topbar-avatar avatar" title={session.user.name}>{initials(session.user.name)}</span></div>
      </header>
      <main id="main-content" tabIndex={-1} className="main-content">
        {route === 'daily' && <DailyDashboard selectedDay={day} initialToday={session.today} categories={options.categories}
          revision={revision} selectDay={(next) => go('daily', { day: next })} {...actions}
          exportScope={isBidder ? 'valid' : isAdmin ? 'all' : null} showApplication={isBidder}
          capture={canEdit && <LinkForm categories={options.categories} initialCategory={params.get('category')?.slice(0, 60) || ''}
            focusRequest={params.has('add')} onSaved={saved} onCategoriesChanged={refresh} />} />}
        {bidderId && <DailyDashboard key={`bidder-${bidderId}`} bidderId={bidderId} selectedDay={day}
          initialToday={session.today} categories={options.categories} revision={revision}
          selectDay={(next) => go(path.slice(2), { day: next })} />}
        {route === 'dashboard' && <WeeklyOverview data={week} error={weekError} retry={() => setRevision((value) => value + 1)}
          selectWeek={setAnchor} showDay={(next) => go('daily', { day: next === week?.today ? '' : next })}
          showLinks={(filters) => go('links', filters)} addLink={add && (() => add())} />}
        {route === 'links' && <History key={query} initialFilters={historyFilters} options={options}
          revision={revision} onAdd={add} showApplication={isBidder} {...actions} />}
        {route === 'review' && <Moderation revision={revision} {...actions} />}
        {route === 'categories' && <Categories onChanged={refresh} notify={notify} />}
        {route === 'rules' && <Rules notify={notify} />}
        {route === 'members' && <Members user={session.user} demo={session.demo} notify={notify}
          onSelfDeleted={() => { go('dashboard'); onLogout(); }}
          onProfileChange={(member) => {
            if (member.role !== session.user.role) go('dashboard');
            onProfileChange(member);
          }} />}
      </main>
      <footer className="app-footer"><span>Daily Link Tracker</span><span>Shared team workspace</span></footer>
    </div>
    {dialog?.kind === 'edit' && <LinkForm categories={options.categories} item={dialog.item}
      onClose={closeDialog} onReload={reload} onCategoriesChanged={refresh} onSaved={(entry) => {
        notify(entry.version === dialog.item.version ? 'No changes to save.' : 'Link updated and queued for review.');
        reload();
      }} />}
    {dialog?.kind === 'review' && <ValidityDrawer item={dialog.item} onClose={closeDialog} onReload={reload}
      onSaved={(entry) => { notify(`Review saved. Link marked ${entry.status}.`); reload(); }} />}
    {toast && <div className={`toast${toast.error ? ' toast-error' : ''}`} role={toast.error ? 'alert' : 'status'}>
      {!toast.error && <CheckCircle2 size={19} />}<span>{toast.message}</span>
      <button className="icon-button" aria-label="Dismiss message" onClick={() => setToast(null)}><X size={17} /></button></div>}
  </div>;
}

function App() {
  const [session, setSession] = useState(null);
  const [hash, setHash] = useState(() => location.hash);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api('/session', { signal: controller.signal }).then(setSession)
      .catch((err) => { if (!controller.signal.aborted) setError(err.message); });
    const expired = () => setSession((current) => current && ({ ...current, user: null }));
    window.addEventListener('tracker:session-expired', expired);
    return () => { controller.abort(); window.removeEventListener('tracker:session-expired', expired); };
  }, [attempt]);
  useEffect(() => {
    const changed = () => setHash(location.hash);
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    let controller;
    const refresh = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      api('/session', { signal: request.signal }).then((updated) => {
        if (!request.signal.aborted) setSession((current) => current?.user?.id === userId ? updated : current);
      }).catch(() => {});
    };
    window.addEventListener('focus', refresh);
    return () => { controller?.abort(); window.removeEventListener('focus', refresh); };
  }, [userId]);
  if (!session) return <main className="startup">
    {error ? <Problem message={error} retry={() => setAttempt((value) => value + 1)} /> : <Busy label="Opening workspace…" />}
  </main>;
  const [path, query] = hash.split('?');
  if (path === '#/invite') {
    const token = new URLSearchParams(query).get('token');
    return <Invite key={token ?? ''} token={token} signedIn={Boolean(session.user)} onAccepted={(accepted) => {
      history.replaceState(null, '', '#/dashboard');
      setHash('#/dashboard');
      setSession(accepted);
    }} />;
  }
  if (!session.user) return <SignIn demoAccounts={session.demoAccounts} onLogin={setSession} />;
  return <Workspace key={`${userId}:${session.user.role}`} session={session}
    onProfileChange={(user) => setSession((current) => current?.user?.id === user.id ? { ...current, user } : current)}
    onLogout={() => {
      setSession((current) => ({ ...current, user: null }));
      if (session.demo) setAttempt((value) => value + 1);
    }} />;
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
