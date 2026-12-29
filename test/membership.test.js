import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';
import { createApi } from '../server/api.js';
import { seedDemo } from '../server/demo.js';
import { INVITE_WINDOW, linkInput } from '../server/domain.js';
import { invitationMailer } from '../server/mail.js';
import { openStore } from '../server/store.js';

const password = 'membership-test-password';
const instant = Date.parse('2026-03-08T12:00:00Z');
const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0];

async function connect(t, store, options) {
  const app = express();
  app.use('/api', createApi(store, options));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = (path, method = 'GET', body, cookie) => fetch(`${origin}/api${path}`, {
    method,
    headers: {
      ...(cookie && { Cookie: cookie }),
      ...(method !== 'GET' && { 'Content-Type': 'application/json', Origin: origin }),
    },
    ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
  });
  return { call, signIn: (username) => call('/session', 'POST', { username, password }) };
}

test('only admins manage members, and invite acceptance uses the emailed identity exactly once', async (t) => {
  const store = await openStore(':memory:', 'UTC');
  t.after(() => store.close());
  const owner = await store.bootstrapAdmin('owner@example.com', 'Owner', password, instant);
  const existing = await store.addUser('legacy', 'Legacy teammate', password, 'scrapper');
  await assert.rejects(() => store.bootstrapAdmin('someone@example.com', 'Another', password, instant), /Use Members/u);
  let now = instant;
  const deliveries = [];
  const { call, signIn } = await connect(t, store, {
    now: () => now,
    sendInvite: async (message) => {
      if (message.email === 'bounced@example.com') throw Object.assign(new Error('SMTP mock'), { code: 'EREJECTED' });
      deliveries.push(message);
    },
  });
  const admin = cookieFrom(await signIn('OWNER@EXAMPLE.COM'));
  const scrapper = cookieFrom(await signIn('legacy'));
  assert.equal((await call('/members')).status, 401);
  assert.equal((await call('/members', 'GET', null, scrapper)).status, 403);
  assert.equal((await call(`/members/${existing.id}`, 'PATCH', {}, scrapper)).status, 403);
  assert.equal((await call('/invitations/1', 'DELETE', {}, scrapper)).status, 403);
  assert.equal((await call('/register', 'POST', { email: 'open-signups@example.com', password })).status, 401);
  assert.equal((await call('/invite/accept', 'POST', { password, name: 'No token' })).status, 404);

  const send = (email, role = 'bidder', cookie = admin) => call('/invitations', 'POST', { email, role }, cookie);
  assert.equal((await send('blocked@example.com', 'admin', scrapper)).status, 403);
  assert.equal((await send('bad@example.com, copy@example.com')).status, 400);
  assert.equal((await send('owner@example.com')).status, 409);
  const sent = await send(' Bidder@Example.com ');
  assert.equal(sent.status, 201);
  const { invitation, previewUrl } = await sent.json();
  assert.equal(previewUrl, undefined);
  assert.deepEqual(invitation, { id: 1, email: 'bidder@example.com', role: 'bidder', expiresAt: new Date(now + INVITE_WINDOW).toISOString() });
  assert.deepEqual(deliveries.map(({ email, role }) => [email, role]), [['bidder@example.com', 'bidder']]);
  assert.equal((await send(invitation.email)).status, 409);
  assert.equal((await send('bounced@example.com')).status, 502);
  const roster = await (await call('/members', 'GET', null, admin)).json();
  assert.deepEqual(roster.invitations, [invitation]);
  assert.equal(roster.members.length, 2);
  assert.equal(roster.members.find(({ id }) => id === existing.id).email, null);
  assert(!JSON.stringify(roster).includes(deliveries[0].token));

  const { token } = deliveries[0];
  const preview = (value) => call('/invite/preview', 'POST', { token: value });
  assert.deepEqual(await (await preview(token)).json(), { email: invitation.email, role: invitation.role });
  const setup = { token, name: 'New Bidder', password, email: 'ignored@example.com', role: 'admin' };
  assert.equal((await call('/invite/accept', 'POST', { ...setup, password: 'short' })).status, 400);
  const acceptances = await Promise.all([call('/invite/accept', 'POST', setup), call('/invite/accept', 'POST', setup)]);
  assert.deepEqual(acceptances.map(({ status }) => status).sort(), [201, 404]);
  const joined = acceptances.find(({ status }) => status === 201);
  const bidder = cookieFrom(joined);
  const { user } = await joined.json();
  assert.equal(user.email, invitation.email);
  assert.equal(user.role, 'bidder');
  assert.equal((await preview(token)).status, 404);
  assert.equal((await call('/members', 'GET', null, bidder)).status, 403);
  assert.equal((await signIn('bidder@example.com')).status, 200);

  const patch = (id, body, cookie = admin) => call(`/members/${id}`, 'PATCH', body, cookie);
  assert.equal((await patch(owner.id, { version: 0, name: 'Owner', email: 'owner@example.com', role: 'bidder' })).status, 409);
  assert.equal((await patch(user.id, { version: 0, name: user.name, email: null, role: 'bidder' })).status, 400);
  const memberDetails = { version: 0, name: 'Updated Bidder', email: 'updated@example.com', role: 'scrapper' };
  const edited = await patch(user.id, memberDetails);
  assert.equal(edited.status, 200);
  const { name, email, role, version } = await edited.json();
  assert.deepEqual({ name, email, role, version }, { ...memberDetails, version: 1 });
  assert.equal((await patch(user.id, memberDetails)).status, 409);
  assert.equal((await call('/links', 'GET', null, bidder)).status, 401);
  assert.equal((await signIn(invitation.email)).status, 401);
  const updatedSignIn = await signIn(memberDetails.email);
  assert.equal((await updatedSignIn.json()).user.role, 'scrapper');

  const revoked = await (await send('revoke@example.com')).json();
  assert.equal((await call(`/invitations/${revoked.invitation.id}`, 'DELETE', {}, admin)).status, 204);
  assert.equal((await preview(deliveries.at(-1).token)).status, 404);
  const expiring = await send('expire@example.com');
  assert.equal(expiring.status, 201);
  now += INVITE_WINDOW;
  assert.equal((await preview(deliveries.at(-1).token)).status, 404);
});

test('bidders edit their own status; admins update selected bidders and snapshot Applied exits', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-link-applications-'));
  const store = await openStore(dir, 'UTC');
  t.after(async () => { await store.close(); rmSync(dir, { recursive: true, force: true }); });
  for (const [name, role] of [['admin', 'admin'], ['scrapper', 'scrapper'], ['first', 'bidder'], ['second', 'bidder']]) {
    await store.addUser(name, name, password, role);
  }
  const input = linkInput({ url: 'https://example.com/job', company: 'Example', category: 'Job Posting' });
  const scan = { title: 'Engineer', company: '', tags: [], status: 'scanned', message: '' };
  const link = await store.insertLink(input, scan, 'scrapper', instant);
  const previous = await store.insertLink({ ...input, category: 'Research' }, scan, 'scrapper', instant - 86_400_000);
  const firstId = (await store.userByName('first')).id;
  const secondId = (await store.userByName('second')).id;
  const { call, signIn } = await connect(t, store, {
    now: () => instant,
    pageText: async () => ({ text: 'Job posting body for Example Engineer.', message: '' }),
  });
  const [admin, scrapper, first, second] = await Promise.all(['admin', 'scrapper', 'first', 'second'].map(async (name) => cookieFrom(await signIn(name))));
  const list = (session) => call(`/links?day=${link.day}&all=1`, 'GET', null, session).then((response) => response.json());
  const setStatus = (session, status, id = link.id, bidderId) => call(`/links/${id}/application`, 'PATCH', {
    status, ...(bidderId != null && { bidderId }),
  }, session);
  assert.equal((await list(first)).items[0].applicationStatus, 'not_applied');
  assert.equal((await list(second)).items[0].applicationStatus, 'not_applied');
  assert.equal((await setStatus(scrapper, 'interviewing')).status, 403);
  assert.equal((await setStatus(admin, 'applied')).status, 400);
  assert.equal((await setStatus(admin, 'applied', link.id, firstId)).status, 400);
  assert.equal((await setStatus(admin, 'not_applied', link.id, firstId)).status, 400);
  assert.equal((await setStatus(first, 'rejected')).status, 400);
  assert.equal((await setStatus(first, 'interviewing')).status, 400);
  assert.equal((await setStatus(first, 'offer', 999)).status, 404);

  assert.deepEqual(await (await setStatus(first, 'applied')).json(), { applicationStatus: 'applied' });
  assert.equal((await list(first)).items[0].applicationStatus, 'applied');
  assert.equal((await setStatus(first, 'applied')).status, 400);
  assert.equal((await setStatus(first, 'interviewing')).status, 400);
  assert.equal((await setStatus(first, 'not_applied')).status, 400);
  assert.equal((await list(second)).items[0].applicationStatus, 'not_applied');
  assert.deepEqual((await list(admin)).items[0], link);
  assert.deepEqual((await list(scrapper)).items[0], link);
  const target = `/members/${firstId}/daily`;
  assert.equal((await call(target)).status, 401);
  for (const cookie of [scrapper, first, second]) assert.equal((await call(target, 'GET', null, cookie)).status, 403);
  assert.equal((await call(`/members/${(await store.userByName('scrapper')).id}/daily`, 'GET', null, admin)).status, 404);
  const overview = (path) => call(path, 'GET', null, admin).then((response) => response.json());
  const current = await overview(target);
  assert.deepEqual(current.bidder, { id: firstId, name: 'first' });
  assert.equal(current.day, link.day);
  assert.deepEqual(current.items, [{ ...link, applicationStatus: 'applied', hasApplicationSnapshot: false }]);
  assert.deepEqual((await overview(`${target}?day=${previous.day}&category=research`)).items,
    [{ ...previous, applicationStatus: 'not_applied', hasApplicationSnapshot: false }]);
  assert.equal((await overview(`${target}?day=${previous.day}&category=Job+Posting`)).total, 0);
  assert.equal((await overview(`/members/${secondId}/daily`)).items[0].applicationStatus, 'not_applied');

  const moved = await (await setStatus(admin, 'interviewing', link.id, firstId)).json();
  assert.deepEqual(moved, { applicationStatus: 'interviewing', hasApplicationSnapshot: true });
  assert.deepEqual(await (await setStatus(admin, 'offer', link.id, firstId)).json(), {
    applicationStatus: 'offer', hasApplicationSnapshot: true,
  });
  const snapshotPath = `/members/${firstId}/links/${link.id}/application-snapshot`;
  assert.equal((await call(snapshotPath, 'GET', null, first)).status, 403);
  const snapshot = await (await call(snapshotPath, 'GET', null, admin)).json();
  assert.equal(snapshot.content, 'Job posting body for Example Engineer.');
  assert.equal(snapshot.fromStatus, 'applied');
  assert.equal(snapshot.toStatus, 'interviewing');
  assert.equal(snapshot.capturedBy, 'admin');
  assert.equal((await overview(target)).items[0].hasApplicationSnapshot, true);
  assert.equal((await overview(target)).items[0].applicationStatus, 'offer');

  const reopened = await openStore(dir, 'UTC');
  try {
    const bidderId = (await reopened.userByName('first')).id;
    assert.equal((await reopened.list({ bidderId, page: 1, size: 15 })).items[0].applicationStatus, 'offer');
    assert.equal((await reopened.getApplicationSnapshot(bidderId, link.id)).content, 'Job posting body for Example Engineer.');
  } finally { await reopened.close(); }
});

test('only admins can delete members, leaving shared links and invalidating sessions', async (t) => {
  const store = await openStore(':memory:', 'UTC');
  t.after(() => store.close());
  const owner = await store.addUser('admin', 'Admin', password, 'admin');
  const editor = await store.addUser('scrapper', 'Editor', password, 'scrapper');
  const bidder = await store.addUser('bidder', 'Bidder', password, 'bidder', 'bidder@example.com');
  const input = linkInput({ url: 'https://example.com/job', company: 'Example', category: 'Job Posting' });
  const scan = { title: 'Engineer', company: '', tags: [], status: 'scanned', message: '' };
  const link = await store.insertLink(input, scan, editor.name, instant);
  await store.setApplicationStatus(bidder.id, link.id, 'offer');
  await store.updateMember(bidder.id, 0, { name: 'New Bidder Name', email: bidder.email, role: 'bidder' }, instant);

  const scanStarted = Promise.withResolvers();
  const scanFinished = Promise.withResolvers();
  const { call, signIn } = await connect(t, store, {
    now: () => instant, demo: true, scanner: () => { scanStarted.resolve(); return scanFinished.promise; },
  });
  const [adminCookie, editorCookie, bidderCookie] = await Promise.all(['admin', 'scrapper', bidder.email].map(async (name) =>
    cookieFrom(await signIn(name))));
  const remove = (id, version, cookie) => call(`/members/${id}`, 'DELETE', { version }, cookie);
  assert.equal((await remove(bidder.id, 1)).status, 401);
  assert.equal((await remove(bidder.id, 1, editorCookie)).status, 403);
  assert.equal((await remove(editor.id, 0, bidderCookie)).status, 403);
  assert.equal((await remove(owner.id, 0, adminCookie)).status, 409);
  assert.equal((await (await remove(bidder.id, 0, adminCookie)).json()).code, 'member_changed');
  assert.equal((await remove(bidder.id, 1, adminCookie)).status, 204);
  assert.equal((await call('/links', 'GET', null, bidderCookie)).status, 401);
  assert.equal((await signIn(bidder.email)).status, 401);
  assert.equal((await call(`/members/${bidder.id}/daily`, 'GET', null, adminCookie)).status, 404);
  assert.equal((await store.list({ bidderId: bidder.id, page: 1, size: 15 })).items[0].applicationStatus, 'not_applied');

  const response = await call('/invitations', 'POST', { email: bidder.email, role: 'bidder' }, adminCookie);
  const { previewUrl } = await response.json();
  const token = new URLSearchParams(previewUrl.split('?')[1]).get('token');
  const joined = await (await call('/invite/accept', 'POST', { token, name: bidder.name, password })).json();
  assert(joined.user.id > bidder.id);
  assert.equal((await remove(bidder.id, 1, adminCookie)).status, 204);
  assert.equal((await call(`/members/${joined.user.id}/daily`, 'GET', null, adminCookie)).status, 200);

  const inspecting = call('/inspect', 'POST', input, editorCookie);
  await scanStarted.promise;
  try { assert.equal((await remove(editor.id, 0, adminCookie)).status, 204); }
  finally { scanFinished.resolve(scan); }
  assert.equal((await inspecting).status, 401);
  assert.deepEqual(await store.getLink(link.id), link);

  const backup = await store.addUser('backup', 'Backup Admin', password, 'admin');
  const self = await remove(owner.id, 0, adminCookie);
  assert.equal(self.status, 204);
  assert.match(self.headers.get('set-cookie'), /^tracker_session=;/u);
  assert.equal((await call('/members', 'GET', null, adminCookie)).status, 401);
  const backupCookie = cookieFrom(await signIn(backup.username));
  assert.equal((await remove(backup.id, 0, backupCookie)).status, 409);
});

test('demo startup does not recreate a removed demo member', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-link-demo-members-'));
  let store = await openStore(dir, 'UTC');
  t.after(async () => { await store.close(); rmSync(dir, { recursive: true, force: true }); });
  await seedDemo(store);
  const { id } = await store.userByName('bidder');
  assert((await store.deleteMember(id, 0)).deleted);
  await store.close();
  store = await openStore(dir, 'UTC');
  await seedDemo(store);
  assert.equal(await store.userByName('bidder'), undefined);
  const { call } = await connect(t, store, { demo: true });
  const session = await (await call('/session')).json();
  assert.deepEqual(session.demoAccounts.map(({ username }) => username), ['demo', 'scrapper']);
  assert((await store.addUser('newbidder', 'New Bidder', password, 'bidder')).id > id);
});

test('the SMTP adapter sends to the entered address and puts the token in the configured app URL fragment', async (t) => {
  const message = [];
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    let data = false;
    let pending = '';
    socket.write('220 local ESMTP test\r\n');
    socket.on('data', (chunk) => {
      pending += chunk;
      for (let split; (split = pending.indexOf('\r\n')) !== -1;) {
        const line = pending.slice(0, split);
        pending = pending.slice(split + 2);
        if (data && line !== '.') message.push(line);
        else if (line === '.') { data = false; socket.write('250 queued\r\n'); }
        else if (line === 'DATA') { data = true; socket.write('354 send data\r\n'); }
        else if (line === 'QUIT') socket.end('221 bye\r\n');
        else {
          if (line.startsWith('RCPT TO')) message.push(line);
          socket.write('250 OK\r\n');
        }
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise((resolve) => server.close(resolve));
  });
  assert.equal(invitationMailer({}), undefined);
  const mail = invitationMailer({
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.address().port), SMTP_REQUIRE_TLS: '0',
    MAIL_FROM: 'invites@example.com', PUBLIC_APP_URL: 'https://links.example.com/',
  });
  const token = 'example-test-token';
  await mail({ email: 'recipient@example.com', role: 'bidder', token });
  assert(message.some((line) => /RCPT TO:<recipient@example\.com>/iu.test(line)));
  // Nodemailer uses quoted-printable for UTF-8 mail; decode its soft wrapping and the equals sign.
  const body = message.join('\r\n').replace(/=\r\n/gu, '').replaceAll('=3D', '=');
  assert(body.includes(`https://links.example.com/#/invite?token=${token}`));
});
