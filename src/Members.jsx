import { useEffect, useState } from 'react';
import { ChevronRight, ExternalLink, LoaderCircle, MailPlus, Pencil, Trash2, Users } from 'lucide-react';
import { api, Busy, Drawer, Empty, initials, Problem } from './ui.jsx';

export const roleLabels = { admin: 'Admin', scrapper: 'Scrapper', bidder: 'Bidder' };
const expires = (value) => new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' });
const bidderHref = ({ id, name }) => {
  const slug = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/gu, '');
  return `#/daily/${id}${slug ? `-${encodeURIComponent(slug)}` : ''}`;
};

function RoleSelect({ value, onChange, disabled }) {
  return <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
    {Object.entries(roleLabels).map(([role, label]) => <option value={role} key={role}>{label}</option>)}
  </select>;
}

function EditMember({ member, keepAdmin, onClose, onSaved, onReload }) {
  const [values, setValues] = useState({ name: member.name, email: member.email || '', role: member.role });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const setField = (field, value) => setValues((current) => ({ ...current, [field]: value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await api(`/members/${member.id}`, {
        method: 'PATCH', body: { ...values, email: values.email || null, version: member.version },
      }));
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  };
  const stale = error?.data?.code === 'member_changed';
  return <Drawer title="Edit member" icon={Pencil} busy={busy} onClose={onClose}>
    <p className="drawer-summary">Update the member’s profile or change what they can access.</p>
    {error && <Problem message={error.message} retry={stale ? onReload : undefined} />}
    <form className="member-edit" onSubmit={submit}>
      <fieldset disabled={busy || stale}>
        <label>Name <input value={values.name} onChange={(event) => setField('name', event.target.value)}
          required maxLength={80} autoComplete="off" /></label>
        <label>Email <input type="email" value={values.email} onChange={(event) => setField('email', event.target.value)}
          required={Boolean(member.email)} maxLength={254} autoComplete="off" /></label>
        <label>Role <RoleSelect value={values.role} onChange={(role) => setField('role', role)} disabled={keepAdmin} /></label>
        {keepAdmin && <small className="muted">Assign another admin before changing this member’s role.</small>}
      </fieldset>
      <div className="capture-footer">
        <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button primary" disabled={busy || stale}>{busy ? 'Saving…' : 'Save member'}</button>
      </div>
    </form>
  </Drawer>;
}

function DeleteMember({ member, isSelf, onClose, onDeleted, onReload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const remove = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/members/${member.id}`, { method: 'DELETE', body: { version: member.version } });
      onDeleted(member);
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  };
  const stale = error?.data?.code === 'member_changed';
  return <Drawer title="Delete member" icon={Trash2} busy={busy} onClose={onClose}>
    <p className="drawer-summary">Permanently delete <strong>{member.name}</strong>’s account?
      {isSelf ? ' You’ll be signed out immediately.' : ' They’ll lose access and be signed out.'}
      {' '}Any application statuses on this account will be removed. Shared links will stay.</p>
    {error && <Problem message={error.message} retry={stale ? onReload : undefined} />}
    <form className="capture-footer" onSubmit={remove}>
      <button type="button" className="button secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="button danger" disabled={busy || stale}>
        {busy ? <LoaderCircle size={16} className="spin" /> : <Trash2 size={16} />}
        {busy ? 'Deleting…' : 'Delete member'}
      </button>
    </form>
  </Drawer>;
}

export default function Members({ user, demo, onProfileChange, onSelfDeleted, notify }) {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('scrapper');
  const [sending, setSending] = useState(false);
  const [revoking, setRevoking] = useState(null);
  const [preview, setPreview] = useState(null);
  const refresh = () => setReload((value) => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    api('/members', { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((err) => { if (!controller.signal.aborted) setLoadError(err.message); });
    return () => controller.abort();
  }, [reload]);

  const invite = async (event) => {
    event.preventDefault();
    setSending(true);
    setActionError('');
    setPreview(null);
    try {
      const { invitation, previewUrl } = await api('/invitations', { method: 'POST', body: { email, role } });
      if (previewUrl) setPreview({ id: invitation.id, href: previewUrl, email: invitation.email });
      setEmail('');
      refresh();
      notify(previewUrl ? 'Demo invitation created. No email was sent.' : `Invitation sent to ${invitation.email}.`);
    } catch (err) { setActionError(err.message); }
    finally { setSending(false); }
  };
  const revoke = async (invitation) => {
    setRevoking(invitation.id);
    setActionError('');
    try {
      await api(`/invitations/${invitation.id}`, { method: 'DELETE' });
      setPreview((current) => current?.id === invitation.id ? null : current);
      refresh();
      notify('Invitation revoked.');
    } catch (err) { setActionError(err.message); }
    finally { setRevoking(null); }
  };
  const save = (member) => {
    setEditing(null);
    refresh();
    notify('Member updated.');
    if (member.id === user.id) onProfileChange(member);
  };
  const removed = (member) => {
    setDeleting(null);
    if (member.id === user.id) { onSelfDeleted(); return; }
    setData((current) => ({ ...current, members: current.members.filter(({ id }) => id !== member.id) }));
    refresh();
    notify('Member deleted.');
  };
  const adminCount = data?.members.filter((member) => member.role === 'admin').length;
  return <>
    <header className="page-heading"><div><p className="eyebrow">ADMIN</p><h1>Members</h1>
      <p>Invite teammates and manage who can access the workspace.</p></div></header>
    <section className="panel member-panel" aria-labelledby="invite-heading">
      <div className="section-head"><div className="section-title"><span className="section-icon tone-0"><MailPlus size={19} /></span>
        <div><h2 id="invite-heading">Invite a teammate</h2><p>Each invitation works once and expires in 7 days.</p></div>
      </div></div>
      <div className="member-panel-body">
        <form onSubmit={invite}>
          <fieldset className="invite-fields" disabled={sending}>
            <label>Email <input type="email" value={email} onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com" autoComplete="off" maxLength={254} required /></label>
            <label>Role <RoleSelect value={role} onChange={setRole} /></label>
            <button className="button primary">{sending ? <LoaderCircle size={16} className="spin" /> : <MailPlus size={16} />}
              {demo ? 'Create demo invite' : 'Send invite'}</button>
          </fieldset>
        </form>
        {actionError && <Problem message={actionError} />}
        {preview && <div className="notice invite-preview"><div><strong>Demo only: no email sent</strong>
          <p>Open the invitation for {preview.email} to test account setup.</p></div>
          <a className="button small secondary" href={preview.href} target="_blank" rel="noreferrer">Open demo invite <ExternalLink size={14} /></a></div>}
      </div>
    </section>
    <section className="panel member-panel" aria-labelledby="members-heading">
      <div className="section-head"><div className="section-title"><span className="section-icon tone-0"><Users size={19} /></span>
        <div><h2 id="members-heading">Workspace members</h2><p>{data ? `${data.members.length} members` : 'Current accounts and roles'}</p></div>
      </div></div>
      {loadError ? <div className="member-panel-body"><Problem message={loadError} retry={refresh} /></div>
        : !data ? <Busy label="Loading members…" /> : <ul className="member-list">
          {data.members.map((member) => <li key={member.id}>
            <div className="member-person"><span className="avatar">{initials(member.name)}</span><div>
              <strong>{member.role === 'bidder'
                ? <a className="member-bidder" href={bidderHref(member)} aria-label={`View applications for ${member.name}`}>
                  {member.name} <ChevronRight size={14} /></a> : member.name}
                {member.id === user.id && <small> · You</small>}</strong>
              <span>{member.email || `Username: ${member.username}`}</span>
            </div></div>
            <span className={`member-role role-${member.role}`}>{roleLabels[member.role]}</span>
            <div className="member-actions">
              <button className="button small secondary" onClick={() => setEditing(member)} aria-label={`Edit ${member.name}`}>
                <Pencil size={14} /> Edit
              </button>
              <button className="icon-button member-delete" onClick={() => setDeleting(member)}
                disabled={member.role === 'admin' && adminCount === 1} aria-label={`Delete ${member.name}`}
                title={member.role === 'admin' && adminCount === 1 ? 'The workspace must keep at least one admin' : 'Delete member'}>
                <Trash2 size={16} />
              </button>
            </div>
          </li>)}
        </ul>}
    </section>
    {data && !loadError && <section className="panel member-panel" aria-labelledby="pending-heading">
      <div className="section-head"><div className="section-title"><span className="section-icon tone-0"><MailPlus size={18} /></span>
        <div><h2 id="pending-heading">Pending invitations</h2><p>Invitations that haven’t been accepted.</p></div>
      </div></div>
      {data.invitations.length ? <ul className="member-list">
        {data.invitations.map((invitation) => <li key={invitation.id}>
          <div className="member-person"><div><strong>{invitation.email}</strong><span>Expires {expires(invitation.expiresAt)}</span></div></div>
          <span className={`member-role role-${invitation.role}`}>{roleLabels[invitation.role]}</span>
          <button className="button small secondary" disabled={revoking !== null} onClick={() => revoke(invitation)}
            aria-label={`Revoke invitation for ${invitation.email}`}>{revoking === invitation.id ? 'Revoking…' : 'Revoke'}</button>
        </li>)}
      </ul> : <Empty icon={MailPlus} title="No pending invitations">New invitations appear here until accepted or expired.</Empty>}
    </section>}
    {editing && <EditMember member={editing} keepAdmin={editing.role === 'admin' && adminCount === 1}
      onClose={() => setEditing(null)} onSaved={save} onReload={() => { setEditing(null); refresh(); }} />}
    {deleting && <DeleteMember member={deleting} isSelf={deleting.id === user.id} onClose={() => setDeleting(null)}
      onDeleted={removed} onReload={() => { setDeleting(null); refresh(); }} />}
  </>;
}
