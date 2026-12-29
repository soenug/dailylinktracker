import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import express from 'express';
import { createApi } from '../server/api.js';
import { companyFromUrl } from '../server/company.js';
import { DEFAULT_RULES, DUPLICATE_WINDOW, REVIEW_WINDOW, linkInput } from '../server/domain.js';
import { isPublicAddress, pageTextFromBuffer, parsePage } from '../server/scan.js';
import { openStore } from '../server/store.js';

const form = { company: 'Acme Federal', category: 'Job Posting', url: 'https://example.com/careers?a=1&b=2' };
const scan = { status: 'scanned', title: 'Program Analyst', company: '', tags: ['Hybrid', 'Public Trust'], message: '' };
const variant = { ...form, company: '  ACME   Federal ', url: 'https://EXAMPLE.com/careers/?b=2&utm_source=mail&a=1#apply' };
const now = Date.parse('2026-03-08T07:59:59Z');

test('parses HTML and plain text with whole-word, case-insensitive, hyphen-aware tags', () => {
  const html = Buffer.from(`<title>Ignored Title</title><body><nav>REMOTE</nav><main><h1>Program Analyst</h1>
    <p>HYBRID role</p>
    <p>PUBLIC <b>TRUST</b></p><p>in‑person interviews</p>
    <p>hybridized trial</p><p hidden>active clearance</p><script>onsite</script></main></body>`);
  assert.deepEqual(parsePage(html, 'text/html', 'utf-8', DEFAULT_RULES), {
    status: 'scanned', title: 'Program Analyst', company: '', tags: ['Hybrid', 'Public Trust', 'In Person'], message: '',
  });
  assert.deepEqual(parsePage(Buffer.from('nonremotely; Hybridized'), 'text/plain', '', DEFAULT_RULES).tags, []);
  assert.deepEqual(parsePage(Buffer.from('Experience in C++'), 'text/plain', '', [
    { label: 'C++', phrases: ['C++'] },
  ]).tags, ['C++']);
  assert.equal(parsePage(Buffer.from('<script>remote</script>'), 'text/html', '', DEFAULT_RULES).status, 'unavailable');
});

test('prefers the main h1 title, then a unique JobPosting title, and reads hiringOrganization', () => {
  const page = (heading, ...items) => Buffer.from(`<title>Careers | Acme</title>
    <script type="application/ld+json">${JSON.stringify({ '@graph': items })}</script>
    <script type="application/ld+json">{bad json}</script>
    <main>${heading}In-person interviews</main>`);
  const job = {
    '@type': ['Thing', 'https://schema.org/JobPosting'], title: '  Cloud  Engineer  ',
    hiringOrganization: { name: '  Acme Federal  ' },
  };
  const headed = parsePage(page('<h1>Staff Software Engineer</h1>', job), 'text/html', 'utf-8', DEFAULT_RULES);
  assert.equal(headed.title, 'Staff Software Engineer');
  assert.equal(headed.company, 'Acme Federal');
  assert.deepEqual(headed.tags, ['In Person']);
  const structured = parsePage(page('', job, { ...job }), 'text/html', 'utf-8', DEFAULT_RULES);
  assert.equal(structured.title, 'Cloud Engineer');
  const listing = parsePage(page('', job, { ...job, title: 'Research Analyst' }), 'text/html', 'utf-8', DEFAULT_RULES);
  assert.equal(listing.title, 'Careers | Acme');
});

test('returns company and position title together from one page parse', () => {
  const html = Buffer.from(`<!doctype html><html><head>
    <script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting',
      title: 'Senior Backend Engineer',
      hiringOrganization: { '@type': 'Organization', name: 'Northwind Labs' },
    })}</script>
    <title>Careers</title></head><body><div id="app"></div></body></html>`);
  const result = parsePage(html, 'text/html', 'utf-8', DEFAULT_RULES);
  assert.equal(result.status, 'scanned');
  assert.equal(result.company, 'Northwind Labs');
  assert.equal(result.title, 'Senior Backend Engineer');
});

test('captures job page text from JSON-LD description when the body is empty', () => {
  const html = Buffer.from(`<!doctype html><html><head>
    <script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting',
      title: 'Platform Engineer',
      hiringOrganization: { name: 'Example' },
      description: '<p>Build APIs.</p><p>Remote friendly role with Public Trust.</p>',
    })}</script>
    <title>Careers</title></head><body><div id="app"></div></body></html>`);
  const text = pageTextFromBuffer(html);
  assert.match(text, /Build APIs/u);
  assert.match(text, /Remote friendly role with Public Trust/u);
  const parsed = parsePage(html, 'text/html', 'utf-8', DEFAULT_RULES);
  assert.equal(parsed.title, 'Platform Engineer');
  assert.deepEqual(new Set(parsed.tags), new Set(['Remote', 'Public Trust']));
});

test('normalizes duplicates but preserves the actual URL and meaningful parameters', () => {
  assert.equal(linkInput(form).urlKey, linkInput(variant).urlKey);
  assert.equal(linkInput(form).companyKey, linkInput(variant).companyKey);
  assert.match(linkInput(variant).url, /utm_source=mail/u);
  assert.notEqual(linkInput(form).urlKey, linkInput({ ...form, url: 'https://example.com/careers?a=2&b=2' }).urlKey);
  assert.match(linkInput({ ...form, url: 'https://example.com/ａｐｐｌｙ' }).url, /%EF%BD%81/u);
  for (const url of ['mailto:test@example.com', 'https://user:pass@example.com/', 'https://example.com:8443/path']) {
    assert.throws(() => linkInput({ ...form, url }));
  }
});

test('scanner allows public addresses and excludes special network ranges', () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '169.254.1.2', '100.64.0.1', '::1', '::ffff:8.8.8.8', 'fc00::1', '2001:db8::1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ['8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPublicAddress(address), true, address);
});

test('infers company names from common ATS and career URL patterns', () => {
  assert.equal(companyFromUrl('https://mutualofomaha.wd108.myworkdayjobs.com/External/job/Remote/Role_1'), 'Mutual of Omaha');
  assert.equal(companyFromUrl('https://jobs.ashbyhq.com/montecarlodata/ea86bb66-c471-4e7e-b0f1-42d1c78dc2d1'), 'Monte Carlo');
  assert.equal(companyFromUrl('https://job-boards.greenhouse.io/embed/job_app?for=hudl&token=1'), 'Hudl');
  assert.equal(companyFromUrl('https://ats.rippling.com/en-GB/positron/jobs/48ee7c43-d46a-41fa-bb8a-7d4bab6e1bc3'), 'Positron');
  assert.equal(companyFromUrl('https://join.sephora.com/careers/job/790319384773'), 'Sephora');
  assert.equal(companyFromUrl('https://www.dice.com/job-detail/b08b454a-fa6a-4799-8e85-a7215876db12'), '');
});

test('duplicate window blocks the same company for 15 days, including different URLs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-link-test-'));
  let store = await openStore(dir, 'America/Los_Angeles');
  try {
    await store.insertLink(linkInput(form), scan, 'Maya', now - DUPLICATE_WINDOW);
    await store.close();
    store = await openStore(dir, 'America/Los_Angeles');
    assert.equal((await store.duplicate(linkInput(variant), now)).addedBy, 'Maya');
    assert.equal((await store.duplicate(linkInput({ ...form, url: 'https://example.com/other-role' }), now)).addedBy, 'Maya');
    assert.equal(await store.duplicate(linkInput(variant), now + 1), null);
    assert.equal(await store.duplicate(linkInput({ ...form, company: 'A different company' }), now), null);
    assert.equal((await store.list({ query: 'program analyst', page: 1, size: 15 })).total, 1);
  } finally { await store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('weekly counts are Monday–Sunday in the configured time zone across a DST change', async () => {
  const store = await openStore(':memory:', 'America/Los_Angeles');
  try {
    const dates = ['2026-03-02T07:59:59Z', '2026-03-02T08:00:00Z', '2026-03-08T07:59:59Z',
      '2026-03-09T06:59:59Z', '2026-03-09T07:00:00Z'];
    for (const [i, value] of dates.entries()) {
      await store.insertLink(linkInput(i === 3 ? { ...form, company: 'Beta' } : variant),
        i === 3 ? { ...scan, tags: [] } : scan, 'Maya', Date.parse(value));
    }
    const totals = await store.week('2026-03-08', Date.parse(dates[4]));
    assert.equal(totals.start, '2026-03-02');
    assert.equal(totals.end, '2026-03-08');
    assert.deepEqual(totals.days.map(({ count }) => count), [1, 0, 0, 0, 0, 1, 1]);
    assert.deepEqual([totals.total, totals.prior, totals.companies, totals.tagged], [3, 1, 2, 2]);
    assert.equal((await store.list({ day: '2026-03-08', page: 1, size: 15 })).total, 1);
    assert.equal((await store.list({ from: totals.start, to: totals.end, tag: 'hybrid', page: 1, size: 15 })).total, 2);
  } finally { await store.close(); }
});

test('the selected date and category apply before pagination and use team-local midnight', async () => {
  const store = await openStore(':memory:', 'America/Los_Angeles');
  try {
    const midnight = Date.parse('2026-03-08T08:00:00Z');
    const nextMidnight = Date.parse('2026-03-09T07:00:00Z');
    for (let i = 0; i < 17; i++) await store.insertLink(linkInput(form), { ...scan, title: `Position ${i}` }, 'Maya', midnight + i);
    for (const instant of [midnight - 1, nextMidnight]) await store.insertLink(linkInput(form), scan, 'Maya', instant);
    await store.insertLink(linkInput({ ...form, category: 'Research' }), { ...scan, title: 'Research role' }, 'Maya', midnight);
    const list = (category, page) => store.list({ day: '2026-03-08', category, page, size: 15 });
    assert.equal((await list('', 1)).total, 18);
    const second = await list('job posting', 2);
    assert.equal(second.total, 17);
    assert.deepEqual(second.items.map(({ title }) => title), ['Position 1', 'Position 0']);
    assert.deepEqual((await list('Research', 1)).items.map(({ title }) => title), ['Research role']);
    const period = await store.list({ from: '2026-03-08', to: '2026-03-09', page: 1, size: null });
    assert.equal(period.total, 19);
    assert.equal(period.items.length, 19);
    assert(period.items.every(({ day }) => ['2026-03-08', '2026-03-09'].includes(day)));
  } finally { await store.close(); }
});

test('reopening the database preserves custom categories, links, and pending reviews', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-link-catalog-'));
  let store = await openStore(dir, 'UTC');
  try {
    const input = linkInput({ ...form, category: 'Full Stack' });
    const user = await store.addUser('maya', 'Maya Patel', 'example-maya-test-password');
    const link = await store.insertLink(input, scan, user.name, now);
    const review = await store.createReview(user, input, scan, now);
    await store.close();
    store = await openStore(dir, 'UTC');

    assert.equal(store.publicUser(await store.userByName('maya')).role, 'scrapper');
    assert.equal(store.publicUser(await store.userByName('maya')).email, null);
    assert((await store.addUser('new-member', 'New Member', 'example-test-password')).id > user.id);
    assert.equal((await store.getLink(link.id)).status, 'valid');
    const { id } = await store.categoryFor('full stack');
    assert.equal((await store.categories()).find((item) => item.id === id).linkCount, 1);
    await store.renameCategory(id, 'Full Stack', 'Software Engineering');
    assert.deepEqual((await store.list({ category: 'Software Engineering', page: 1, size: 15 })).items,
      [{ ...link, category: 'Software Engineering', version: 1 }]);
    assert.equal((await store.saveReview(user, review, null, now + 1, {
      company: 'Legacy Review Co', title: scan.title,
    })).saved.category, 'Software Engineering');
    const unused = await store.categoryFor('Other');
    assert.equal((await store.removeCategory(unused.id, 'Other')).removed, true);
    await store.updateStatus(link.id, 1, 'invalid', 'Posting removed', 'Admin', now + 2);
    await store.close();
    store = await openStore(dir, 'UTC');
    assert.equal(await store.categoryFor('Other'), undefined);
    assert.equal(await store.categoryFor('Full Stack'), undefined);
    assert.equal((await store.categories()).find((item) => item.id === id).linkCount, 2);
    assert.equal((await store.getLink(link.id)).status, 'invalid');
  } finally { await store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('shared API requires login and a review; it detects a duplicate saved by another user mid-review', async (t) => {
  const store = await openStore(':memory:', 'America/Los_Angeles');
  await store.addUser('maya', 'Maya Patel', 'example-maya-test-password');
  await store.addUser('alex', 'Alex Morgan', 'example-alex-test-password');
  let clock = now;
  const scanner = async (url, rules) => url.includes('unavailable')
    ? { status: 'unavailable', title: '', company: '', tags: [], message: 'Test source was unavailable.' }
    : parsePage(Buffer.from('<title>Careers</title><main><h1>Program Analyst</h1>Hybrid with Public Trust.</main>'), 'text/html', '', rules);
  const app = express();
  app.use('/api', createApi(store, { now: () => clock, scanner }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(async () => { await store.close(); resolve(); })));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = (path, method = 'GET', body, cookie) => fetch(`${origin}/api${path}`, {
    method, headers: {
      ...(cookie && { Cookie: cookie }),
      ...(method !== 'GET' && { 'Content-Type': 'application/json', Origin: origin }),
    },
    ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
  });
  async function login(username) {
    const response = await call('/session', 'POST', { username, password: `example-${username}-test-password` });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).today, '2026-03-07');
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; SameSite=Strict/u);
    return cookie.split(';')[0];
  }

  assert.equal((await call('/week')).status, 401);
  const maya = await login('maya');
  const alex = await login('alex');
  assert.equal((await call('/links', 'POST', form, maya)).status, 400);
  const first = await (await call('/inspect', 'POST', form, maya)).json();
  const second = await (await call('/inspect', 'POST', variant, alex)).json();
  assert.equal(first.duplicate, null);
  assert.equal(second.duplicate, null);
  assert.equal(first.scan.title, 'Program Analyst');
  assert.deepEqual(first.scan.tags, scan.tags);
  const inferred = await (await call('/inspect', 'POST', {
    url: 'https://jobs.ashbyhq.com/radar/e150018a-7556-4e76-9d1d-b1c0c6d59115',
  }, maya)).json();
  assert.equal(inferred.company, 'Radar');
  assert.equal(inferred.scan.title, 'Program Analyst');
  assert.equal((await call('/links', 'POST', { reviewId: first.reviewId }, alex)).status, 409);
  const saved = await call('/links', 'POST', {
    reviewId: first.reviewId, title: '  Senior   Program Analyst  ',
    company: form.company, category: form.category,
  }, maya);
  assert.equal(saved.status, 201);
  const savedLink = await saved.json();
  assert.equal(savedLink.addedBy, 'Maya Patel');
  assert.equal(savedLink.title, 'Senior Program Analyst');
  assert.equal((await call('/links', 'POST', { reviewId: first.reviewId }, maya)).status, 409);
  const blocked = await call('/links', 'POST', {
    reviewId: second.reviewId, company: variant.company, category: variant.category, title: 'Another role',
  }, alex);
  assert.equal(blocked.status, 409);
  const warning = await blocked.json();
  assert.match(warning.duplicate.reason, /company was already saved.*15 days/iu);
  assert.equal(warning.duplicate.addedBy, 'Maya Patel');
  assert.equal((await call('/links', 'POST', {
    reviewId: second.reviewId, acknowledged: warning.duplicate.id,
    company: variant.company, category: variant.category, title: 'Another role',
  }, alex)).status, 409);
  const otherCompany = await call('/links', 'POST', {
    reviewId: second.reviewId, company: 'Northwind Labs', category: variant.category, title: 'Another role',
  }, alex);
  assert.equal(otherCompany.status, 201);
  const repeat = await (await call('/inspect', 'POST', form, maya)).json();
  assert.equal(repeat.duplicate.addedBy, 'Maya Patel');
  const week = await (await call('/week', 'GET', null, maya)).json();
  assert.deepEqual([week.total, week.companies, week.tagged], [2, 2, 2]);
  const filtered = await (await call('/links?q=ACME&tag=public+trust', 'GET', null, alex)).json();
  assert.equal(filtered.total, 1);

  const custom = [{ label: 'Flexible', phrases: ['hybrid'] }];
  assert.equal((await call('/rules', 'PUT', { rules: custom }, alex)).status, 200);
  const afterRule = await (await call('/inspect', 'POST', form, maya)).json();
  assert.deepEqual(afterRule.scan.tags, ['Flexible']);
  assert.deepEqual((await (await call('/links', 'GET', null, maya)).json()).items[0].tags, scan.tags);

  const failedScan = await (await call('/inspect', 'POST', {
    ...form, company: 'Unavailable Co', category: 'Research', url: 'https://example.com/unavailable',
  }, maya)).json();
  assert.equal(failedScan.scan.status, 'unavailable');
  assert.equal((await call('/links', 'POST', { reviewId: failedScan.reviewId }, maya)).status, 400);
  clock = Date.parse('2026-03-08T08:00:00Z');
  const manual = await call('/links', 'POST', {
    reviewId: failedScan.reviewId, title: 'Research Lead',
    company: 'Unavailable Co', category: 'Research',
  }, maya);
  assert.equal(manual.status, 201);
  const today = await (await call('/links?day=today&category=research', 'GET', null, alex)).json();
  assert.equal(today.today, '2026-03-08');
  assert.equal(today.day, '2026-03-08');
  assert.equal(today.total, 1);
  assert.equal(today.items[0].title, 'Research Lead');
  const yesterday = await (await call('/links?day=2026-03-07&category=Job+Posting', 'GET', null, alex)).json();
  assert.equal(yesterday.total, 2);
  assert(yesterday.items.some(({ title }) => title === 'Senior Program Analyst'));
  assert(yesterday.items.some(({ company }) => company === 'Northwind Labs'));
  const titlePath = `/links/${savedLink.id}/title`;
  const edit = { title: 'Lead Program Analyst', previousTitle: savedLink.title };
  assert.equal((await call(titlePath, 'PATCH', edit)).status, 401);
  const corrected = await call(titlePath, 'PATCH', edit, alex);
  assert.equal(corrected.status, 200);
  const correctedLink = { ...savedLink, title: edit.title, version: 1, needsReview: true,
    editedAt: new Date(clock).toISOString(), editedBy: 'Alex Morgan' };
  assert.deepEqual(await corrected.json(), correctedLink);
  assert.equal((await call(titlePath, 'PATCH', edit, alex)).status, 200);
  assert.equal((await call(titlePath, 'PATCH', { ...edit, title: 'Stale change' }, maya)).status, 409);
  const search = await (await call('/links?q=Lead+Program+Analyst', 'GET', null, maya)).json();
  assert.deepEqual(search.items, [correctedLink]);

  const periodResponse = await call('/links?from=2026-03-07&to=2026-03-08&all=1', 'GET', null, maya);
  const period = await periodResponse.json();
  assert.equal(periodResponse.status, 200);
  assert.equal(period.size, null);
  assert.equal(period.items.length, 3);
  assert.equal((await call('/links?from=2026-03-08&to=2026-03-07&all=1', 'GET', null, maya)).status, 400);

  assert.equal((await call('/categories')).status, 401);
  const { categories } = await (await call('/categories', 'GET', null, maya)).json();
  const research = categories.find(({ label }) => label === 'Research');
  assert.equal(research.linkCount, 1);
  const creation = await call('/categories', 'POST', { label: '  Open roles ' }, maya);
  assert.equal(creation.status, 201);
  const newCategory = await creation.json();
  assert.equal((await call('/categories', 'POST', { label: 'open roles' }, alex)).status, 409);
  assert.equal((await call(`/categories/${newCategory.id}`, 'PATCH', {
    previousLabel: 'Open roles', label: 'Applications',
  }, alex)).status, 200);
  const pending = await (await call('/inspect', 'POST', {
    ...form, company: 'Category Probe', category: 'Research',
  }, maya)).json();
  const removal = { previousLabel: 'Research' };
  assert.equal((await call(`/categories/${research.id}`, 'DELETE', removal, maya)).status, 409);
  const removed = await call(`/categories/${research.id}`, 'DELETE', { ...removal, moveTo: newCategory.id }, maya);
  assert.deepEqual(await removed.json(), { moved: 1 });
  const categoriesAfter = await (await call('/filters', 'GET', null, maya)).json();
  assert(categoriesAfter.categories.includes('Applications'));
  assert(!categoriesAfter.categories.includes('Research'));
  const moved = await (await call('/links?day=today&category=Applications', 'GET', null, alex)).json();
  assert.deepEqual(moved.items, [{ ...today.items[0], category: 'Applications', version: 1 }]);
  const stale = await call('/links', 'POST', {
    reviewId: pending.reviewId, title: 'Stale category', company: 'Category Probe',
  }, maya);
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, 'category_removed');

  clock += REVIEW_WINDOW;
  assert.equal((await (await call('/links', 'POST', { reviewId: afterRule.reviewId }, maya)).json()).code, 'review_expired');
  assert.equal((await call('/session', 'DELETE', {}, maya)).status, 204);
  assert.equal((await call('/links', 'GET', null, maya)).status, 401);
});

test('role permissions enforce link review, editing, and date-scoped URL exports', async (t) => {
  const store = await openStore(':memory:', 'America/Los_Angeles');
  for (const role of ['admin', 'scrapper', 'bidder']) await store.addUser(role, role, 'test-role-password', role);
  let clocks = now;
  let scans = 0;
  const app = express();
  app.use('/api', createApi(store, {
    now: () => clocks,
    scanner: async (url) => {
      scans++;
      return url.includes('/changed') ? { ...scan, title: 'Changed job', tags: ['Remote'] } : scan;
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(async () => { await store.close(); resolve(); })));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path, method = 'GET', body, session) => fetch(`${origin}/api${path}`, {
    method,
    headers: {
      ...(session && { Cookie: session }),
      ...(method !== 'GET' && { 'Content-Type': 'application/json', Origin: origin }),
    },
    ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
  });
  const signIn = async (role) => {
    const response = await request('/session', 'POST', { username: role, password: 'test-role-password' });
    assert.equal((await response.json()).user.role, role);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const [admin, scrapper, bidder] = await Promise.all(['admin', 'scrapper', 'bidder'].map(signIn));
  assert.equal((await request('/links/export')).status, 401);
  const exportFor = (day, session) => request(`/links/export?${new URLSearchParams({ day })}`, 'GET', null, session);
  assert.equal((await request('/links/export', 'GET', null, bidder)).status, 400);
  assert.equal((await exportFor('2026-02-30', bidder)).status, 400);
  assert.equal((await exportFor('2026-03-07', scrapper)).status, 403);
  assert.equal((await request('/inspect', 'POST', form, bidder)).status, 403);
  assert.equal((await request('/links', 'POST', {}, bidder)).status, 403);
  assert.equal((await request('/categories', 'POST', { label: 'New' }, bidder)).status, 403);

  const inspect = (body) => request('/inspect', 'POST', body, scrapper).then((response) => response.json());
  const originalReview = await inspect({ ...form, status: 'invalid' });
  const created = await request('/links', 'POST', { reviewId: originalReview.reviewId, status: 'invalid' }, scrapper);
  assert.equal(created.status, 201);
  const added = await created.json();
  assert.deepEqual([added.status, added.needsReview, added.version], ['valid', false, 0]);
  const path = `/links/${added.id}`;
  assert.equal((await request(path, 'PATCH', {}, bidder)).status, 403);
  assert.equal((await request(`${path}/title`, 'PATCH', {}, bidder)).status, 403);
  for (const cookie of [scrapper, bidder]) {
    assert.equal((await request(`${path}/status`, 'PATCH', { version: 0, status: 'invalid' }, cookie)).status, 403);
  }

  const noOp = await inspect({ ...form, linkId: added.id, version: 0 });
  assert.equal(noOp.duplicate, null);
  assert.deepEqual(await (await request(path, 'PATCH', { reviewId: noOp.reviewId }, scrapper)).json(), added);
  assert.equal(scans, 1);
  const invalid = await (await request(`${path}/status`, 'PATCH', { version: 0, status: 'invalid', note: 'Closed' }, admin)).json();
  assert.deepEqual([invalid.status, invalid.statusNote, invalid.reviewedBy, invalid.needsReview, invalid.version],
    ['invalid', 'Closed', 'admin', false, 1]);
  clocks += 10;

  const editedForm = { ...form, category: 'Research', url: 'https://example.com/changed', linkId: added.id, version: 1 };
  const editedReview = await inspect(editedForm);
  assert.deepEqual(editedReview.scan.tags, ['Remote']);
  const edited = await (await request(path, 'PATCH', { reviewId: editedReview.reviewId, title: 'Corrected position' }, scrapper)).json();
  assert.deepEqual([edited.url, edited.category, edited.title, edited.status, edited.needsReview, edited.editedBy, edited.version],
    [editedForm.url, 'Research', 'Corrected position', 'invalid', true, 'scrapper', 2]);
  assert.equal(edited.createdAt, added.createdAt);
  const queue = await (await request('/links?review=edited', 'GET', null, admin)).json();
  assert.deepEqual(queue.items, [edited]);
  assert.equal((await request(`${path}/status`, 'PATCH', { version: 1, status: 'valid' }, admin)).status, 409);

  assert.equal(added.day, '2026-03-07');
  const plain = await exportFor(added.day, bidder);
  assert.equal(plain.status, 200);
  assert.match(plain.headers.get('content-type'), /^text\/plain/u);
  assert.equal(await plain.text(), '');
  assert.equal(await (await request(`/links/export?day=${added.day}&status=invalid&role=admin`, 'GET', null, bidder)).text(), '');
  assert.equal(await (await exportFor(added.day, admin)).text(), editedForm.url);
  assert.equal((await request('/links', 'GET', null, bidder)).status, 200);

  const reviewed = await (await request(`${path}/status`, 'PATCH', { version: 2, status: 'valid' }, admin)).json();
  assert.deepEqual([reviewed.status, reviewed.statusNote, reviewed.needsReview, reviewed.version], ['valid', '', false, 3]);
  assert.equal((await (await request('/links?review=edited', 'GET', null, admin)).json()).total, 0);

  const target = await store.insertLink(linkInput({
    ...form, company: 'Duplicate Co', url: 'https://example.com/duplicate',
  }), scan, 'scrapper', now);
  const duplicate = await inspect({
    ...form, company: 'Duplicate Co', url: 'https://example.com/other-dup', linkId: added.id, version: 3,
  });
  assert.equal(duplicate.duplicate.id, target.id);
  assert.equal((await request(path, 'PATCH', {
    reviewId: duplicate.reviewId, company: 'Duplicate Co', category: form.category, title: 'Changed',
  }, scrapper)).status, 409);
  assert.equal((await request(path, 'PATCH', {
    reviewId: duplicate.reviewId, acknowledged: target.id,
    company: 'Duplicate Co', category: form.category, title: 'Changed',
  }, scrapper)).status, 409);
  const renamed = await request(path, 'PATCH', {
    reviewId: duplicate.reviewId, company: 'Unique Co', category: form.category, title: 'Changed',
  }, scrapper);
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json()).needsReview, true);
  const otherCategory = await store.insertLink(linkInput({
    ...form, company: 'Export Co', category: 'Research', url: 'https://example.com/research',
  }), scan, 'scrapper', now);
  const nextDay = await store.insertLink(linkInput({
    ...form, company: 'Next Day Co', url: 'https://example.com/next',
  }), scan, 'scrapper', Date.parse('2026-03-08T08:00:00Z'));
  const previousDay = await store.insertLink(linkInput({
    ...form, company: 'Previous Day Co', url: 'https://example.com/previous',
  }), scan, 'scrapper', Date.parse('2026-03-07T07:59:59Z'));
  assert.equal(await (await exportFor(added.day, bidder)).text(),
    [otherCategory.url, target.url, 'https://example.com/other-dup'].join('\n'));
  assert.equal(await (await exportFor(nextDay.day, bidder)).text(), nextDay.url);
  assert.equal(await (await exportFor(previousDay.day, bidder)).text(), previousDay.url);
});

test('batch inspect and save handle several links and company collisions', async (t) => {
  const store = await openStore(':memory:', 'America/Los_Angeles');
  await store.addUser('maya', 'Maya Patel', 'example-maya-test-password');
  const app = express();
  app.use('/api', createApi(store, {
    now: () => now,
    scanner: async (url) => ({
      status: 'scanned',
      title: url.includes('two') ? 'Second Role' : 'First Role',
      company: url.includes('shared') ? 'Shared Co' : (url.includes('two') ? 'Batch Two' : 'Batch One'),
      tags: ['Remote'],
      message: '',
    }),
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(async () => { await store.close(); resolve(); })));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = (path, method = 'GET', body, cookie) => fetch(`${origin}/api${path}`, {
    method, headers: {
      ...(cookie && { Cookie: cookie }),
      ...(method !== 'GET' && { 'Content-Type': 'application/json', Origin: origin }),
    },
    ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
  });
  const login = await call('/session', 'POST', { username: 'maya', password: 'example-maya-test-password' });
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const batch = await (await call('/inspect-batch', 'POST', {
    category: 'Job Posting',
    urls: [
      'https://example.com/one',
      'https://example.com/shared-a',
      'https://example.com/shared-b',
      'https://example.com/two',
      'https://example.com/one',
    ],
  }, cookie)).json();
  assert.equal(batch.count, 4);
  assert.equal(batch.items[0].company, 'Batch One');
  assert.equal(batch.items[1].company, 'Shared Co');
  assert.equal(batch.items[2].duplicate.addedBy, 'this batch');
  assert.equal(batch.items[3].company, 'Batch Two');

  const saved = await call('/links/batch', 'POST', {
    items: [
      {
        reviewId: batch.items[0].reviewId, company: 'Batch One', category: 'Job Posting', title: 'First Role',
      },
      {
        reviewId: batch.items[1].reviewId, company: 'Shared Co', category: 'Job Posting', title: 'Shared Role',
      },
      {
        reviewId: batch.items[2].reviewId, company: 'Shared Co', category: 'Job Posting', title: 'Blocked Role',
      },
      {
        reviewId: batch.items[3].reviewId, company: 'Batch Two', category: 'Job Posting', title: 'Second Role',
      },
    ],
  }, cookie);
  assert.equal(saved.status, 201);
  const body = await saved.json();
  assert.equal(body.saved.length, 3);
  assert.equal(body.failed.length, 1);
  assert.equal(body.failed[0].code, 'duplicate');
  assert.equal((await store.list({ page: 1, size: 15 })).total, 3);

  const incomplete = await (await call('/inspect-batch', 'POST', {
    category: 'Job Posting',
    urls: ['https://example.com/needs-human'],
  }, cookie)).json();
  const blocked = await call('/links/batch', 'POST', {
    items: [{
      reviewId: incomplete.items[0].reviewId, company: '', category: 'Job Posting', title: '',
    }],
  }, cookie);
  assert.equal(blocked.status, 409);
  const blockedBody = await blocked.json();
  assert.equal(blockedBody.saved.length, 0);
  assert.equal(blockedBody.failed[0].code, 'needs_review');
  assert.match(blockedBody.failed[0].message, /company name and position title/iu);
});
