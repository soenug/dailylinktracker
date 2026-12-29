import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { demoAccounts } from './demo.js';
import { companyFromUrl } from './company.js';
import {
  ADMIN_APPLICATION_STATUSES, canEditLinks, clean, dayStamp, emailAddress,
  InputError, keyFor, linkInput, linkUrl, optionalCompany, ROLES, text, urlKey, validateRules,
} from './domain.js';
import { capturePageText, scanPage } from './scan.js';

const derive = promisify(scrypt);
const dummy = { salt: randomBytes(16).toString('hex'), password_hash: randomBytes(64).toString('hex') };
const cookieName = 'tracker_session';
const cookieValue = (req) => req.headers.cookie?.match(/(?:^|;\s*)tracker_session=([^;]*)/u)?.[1];
const normalizeOrigin = (value) => {
  try { return new URL(value).origin; } catch { return ''; }
};
const reviewPattern = /^[\w-]{43}$/u;
const unavailable = { status: 'unavailable', title: '', company: '', tags: [], message: 'The site could not be read.' };

function boundedDate(value) {
  if (!value) return undefined;
  dayStamp(value);
  if (value < '1900-01-01' || value > '9998-12-31') throw new InputError('Enter a valid calendar date.');
  return value;
}

function positiveId(value, label) {
  if (!['string', 'number'].includes(typeof value) || !/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new InputError(`Invalid ${label} ID.`);
  }
  return Number(value);
}

function linkVersion(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new InputError('Reload the link before making a change.');
  return value;
}

function memberRole(value) {
  if (!ROLES.includes(value)) throw new InputError('Choose an admin, scrapper, or bidder role.');
  return value;
}

function memberVersion(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new InputError('Reload the member before making changes.');
  return value;
}

const pageNumber = (value) => Math.max(1, Math.min(1_000_000, Math.floor(Number(value) || 1)));
const memberChanged = (res) => res.status(409).json({
  code: 'member_changed', message: 'This member changed. Reload the list and try again.',
});
const lastAdmin = (res) => res.status(409).json({ message: 'The workspace must keep at least one admin.' });

export function createApi(store, {
  now = Date.now, scanner = scanPage, pageText = capturePageText, demo = false, cookieSecure = false, sendInvite,
  allowedOrigins = [], cookieSameSite = 'strict',
} = {}) {
  const api = express.Router();
  const sameSite = cookieSameSite === 'none' ? 'none' : 'strict';
  const cookieOptions = (secure) => ({
    httpOnly: true, secure: sameSite === 'none' ? true : secure, sameSite, path: '/',
  });
  const allowed = new Set(allowedOrigins.map(normalizeOrigin).filter(Boolean));
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    if (origin && origin !== requestOrigin && !allowed.has(origin)) {
      return res.status(403).json({ message: 'This request must come from the tracker.' });
    }
    if (!req.is('application/json')) {
      return res.status(415).json({ message: 'Use JSON for this request.' });
    }
    return next();
  });
  api.use(express.json({ limit: '96kb' }));
  const BATCH_MAX = 25;

  const limiter = (limit, message, options) => rateLimit({
    windowMs: 60_000, limit, handler: (_req, res) => res.status(429).json({ message }), ...options,
  });
  const editorOnly = (req, res, next) => canEditLinks(req.user.role) ? next()
    : res.status(403).json({ message: 'Bidders have read-only access.' });
  const adminOnly = (req, res, next) => req.user.role === 'admin' ? next()
    : res.status(403).json({ message: 'Only admins can change link validity.' });
  const memberAdminOnly = (req, res, next) => req.user.role === 'admin' ? next()
    : res.status(403).json({ message: 'Only admins can manage members and invitations.' });
  const linkChanged = (res) => res.status(409).json({
    code: 'link_changed', message: 'This link changed since you opened it. Reload it before making another change.',
  });
  const sessionBody = async (user, instant) => ({
    user, demo, timeZone: store.timeZone, today: store.dayFor(instant),
    ...(demo && { demoAccounts: (await Promise.all(demoAccounts.map(async ([username, , originalRole]) => {
      const account = await store.userByName(username);
      return account ? [{ username, role: account.role, name: account.display_name, originalRole }] : [];
    }))).flat() }),
  });
  const startSession = async (req, res, user, status = 200) => {
    const instant = now();
    const { value, maxAge } = await store.newSession(user, instant);
    await store.endSession(cookieValue(req));
    res.cookie(cookieName, value, { ...cookieOptions(cookieSecure || req.secure), maxAge });
    return res.status(status).json(await sessionBody(user, instant));
  };
  const invalidInvite = (res) => res.status(404).json({
    message: 'This invitation is no longer available. Ask an admin for a new one.',
  });

  api.get('/session', async (req, res) => {
    const instant = now();
    const user = await store.session(cookieValue(req), instant) ?? null;
    res.json(await sessionBody(user, instant));
  });

  api.post('/session', limiter(12, 'Too many sign-in attempts. Try again in a minute.'), async (req, res) => {
    const identifier = keyFor(req.body?.username);
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length > 200 || identifier.length > 254) {
      throw new InputError('Enter your email or username and password.');
    }
    const row = await store.loginUser(identifier);
    const credential = row ?? dummy;
    const candidate = await derive(password, credential.salt, 64);
    const matches = timingSafeEqual(candidate, Buffer.from(credential.password_hash, 'hex'));
    const current = await store.loginUser(identifier);
    if (!row || !matches || current?.id !== row.id || current.password_hash !== credential.password_hash) {
      return res.status(401).json({ message: 'That email, username, or password is incorrect.' });
    }
    return startSession(req, res, store.publicUser(current));
  });

  api.delete('/session', async (req, res) => {
    await store.endSession(cookieValue(req));
    res.clearCookie(cookieName, cookieOptions(cookieSecure || req.secure)).status(204).end();
  });

  api.post('/invite/preview', limiter(30, 'Too many invitation requests. Try again in a minute.'), async (req, res) => {
    const { token } = req.body ?? {};
    const invitation = typeof token === 'string' && reviewPattern.test(token) && await store.readInvite(token, now());
    if (!invitation) return invalidInvite(res);
    return res.json({ email: invitation.email, role: invitation.role });
  });
  api.post('/invite/accept', limiter(12, 'Too many invitation attempts. Try again in a minute.'), async (req, res) => {
    const { token } = req.body ?? {};
    if (typeof token !== 'string' || !reviewPattern.test(token) || !await store.readInvite(token, now())) return invalidInvite(res);
    const name = text(req.body?.name, 'Name', 80);
    const { password } = req.body ?? {};
    if (typeof password !== 'string' || password.length < 12 || password.length > 200) {
      throw new InputError('Choose a password between 12 and 200 characters.');
    }
    const salt = randomBytes(16).toString('hex');
    const hash = (await derive(password, salt, 64)).toString('hex');
    const user = await store.acceptInvite(token, name, salt, hash, now());
    return user ? startSession(req, res, user, 201) : invalidInvite(res);
  });

  api.use(async (req, res, next) => {
    req.user = await store.session(cookieValue(req), now());
    if (!req.user) return res.status(401).json({ message: 'Sign in to open the workspace.' });
    return next();
  });

  api.get('/members', memberAdminOnly, async (_req, res) => res.json(await store.members(now())));
  api.get('/members/:id/daily', memberAdminOnly, async (req, res) => {
    const bidder = await store.bidder(positiveId(req.params.id, 'member'));
    if (!bidder) return res.status(404).json({ message: 'This member no longer exists or is not a bidder.' });
    const today = store.dayFor(now());
    const day = req.query.day === 'today' ? today : boundedDate(req.query.day) ?? today;
    return res.json({
      ...await store.list({ day, category: clean(req.query.category).slice(0, 60), page: pageNumber(req.query.page), size: 15, bidderId: bidder.id }),
      day, today, bidder,
    });
  });
  api.get('/members/:id/links/:linkId/application-snapshot', memberAdminOnly, async (req, res) => {
    const bidder = await store.bidder(positiveId(req.params.id, 'member'));
    if (!bidder) return res.status(404).json({ message: 'This member no longer exists or is not a bidder.' });
    const snapshot = await store.getApplicationSnapshot(bidder.id, positiveId(req.params.linkId, 'link'));
    if (!snapshot) return res.status(404).json({ message: 'No saved page text is available for this application.' });
    return res.json(snapshot);
  });
  api.patch('/members/:id', memberAdminOnly, async (req, res) => {
    const id = positiveId(req.params.id, 'member');
    const version = memberVersion(req.body?.version);
    const name = text(req.body?.name, 'Name', 80);
    const role = memberRole(req.body?.role);
    const email = req.body?.email === null ? null : emailAddress(req.body?.email);
    const result = await store.updateMember(id, version, { name, email, role }, now(), id === req.user.id && cookieValue(req));
    if (result.conflict) return memberChanged(res);
    if (result.lastAdmin) return lastAdmin(res);
    if (result.emailRequired) return res.status(400).json({ message: 'Enter an email address for this member.' });
    if (result.emailTaken) return res.status(409).json({ message: 'This email is already assigned to a member.' });
    if (result.pending) return res.status(409).json({ message: 'Revoke the pending invitation for this email before assigning it.' });
    return result.saved ? res.json(result.saved) : res.status(404).json({ message: 'That member could not be found.' });
  });
  api.delete('/members/:id', memberAdminOnly, async (req, res) => {
    const id = positiveId(req.params.id, 'member');
    const result = await store.deleteMember(id, memberVersion(req.body?.version));
    if (result.conflict) return memberChanged(res);
    if (result.lastAdmin) return lastAdmin(res);
    if (result.deleted && id === req.user.id) res.clearCookie(cookieName, cookieOptions(cookieSecure || req.secure));
    return res.status(204).end();
  });
  api.post('/invitations', memberAdminOnly, limiter(12, 'Too many invitation requests. Try again in a minute.', {
    keyGenerator: (req) => `user:${req.user.id}`,
  }), async (req, res) => {
    const email = emailAddress(req.body?.email);
    const role = memberRole(req.body?.role);
    if (!demo && !sendInvite) return res.status(503).json({ message: 'Email delivery is not configured for this workspace.' });
    const result = await store.issueInvite(email, role, now());
    if (result.memberExists) return res.status(409).json({ message: 'This email is already assigned to a member.' });
    if (result.pending) return res.status(409).json({ message: 'This email already has an invitation. Revoke it to send a new one.' });
    if (demo) {
      return res.status(201).json({ invitation: result.invitation, previewUrl: `/#/invite?token=${result.value}` });
    }
    try { await sendInvite({ email, role, token: result.value }); }
    catch (error) {
      await store.revokeInvite(result.invitation.id);
      console.error('Invitation delivery failed:', error?.code || 'mail error');
      return res.status(502).json({ message: 'The email could not be sent. Check delivery settings and try again.' });
    }
    return res.status(201).json({ invitation: result.invitation });
  });
  api.delete('/invitations/:id', memberAdminOnly, async (req, res) => {
    const id = positiveId(req.params.id, 'invitation');
    await store.revokeInvite(id);
    return res.status(204).end();
  });

  api.get('/week', async (req, res) => res.json(await store.week(boundedDate(req.query.date), now())));
  api.get('/filters', async (_req, res) => res.json(await store.filters()));
  const categoryExists = (res) => res.status(409).json({ message: 'A category with this name already exists.' });
  const categoryChanged = (res) => res.status(409).json({
    code: 'category_changed', message: 'The categories changed. Reload them before trying again.',
  });
  api.get('/categories', async (_req, res) => res.json({ categories: await store.categories() }));
  api.post('/categories', editorOnly, async (req, res) => {
    const result = await store.createCategory(text(req.body?.label, 'Category name', 60));
    return result.exists ? categoryExists(res) : res.status(201).json(result.category);
  });
  api.patch('/categories/:id', editorOnly, async (req, res) => {
    const id = positiveId(req.params.id, 'category');
    const label = text(req.body?.label, 'Category name', 60);
    const previousLabel = text(req.body?.previousLabel, 'Previous category name', 60);
    const result = await store.renameCategory(id, previousLabel, label);
    if (result.exists) return categoryExists(res);
    if (result.conflict || !result.category) return categoryChanged(res);
    return res.json(result.category);
  });
  api.delete('/categories/:id', editorOnly, async (req, res) => {
    const id = positiveId(req.params.id, 'category');
    const previousLabel = text(req.body?.previousLabel, 'Category name', 60);
    const moveTo = req.body?.moveTo == null ? null : positiveId(req.body.moveTo, 'destination category');
    const result = await store.removeCategory(id, previousLabel, moveTo);
    if (result.conflict || result.invalidDestination || result.needsDestination) return categoryChanged(res);
    return res.json({ moved: result.moved ?? 0 });
  });
  api.get('/links', async (req, res) => {
    const page = pageNumber(req.query.page);
    const today = store.dayFor(now());
    const day = req.query.day === 'today' ? today : boundedDate(req.query.day);
    const from = boundedDate(req.query.from);
    const to = boundedDate(req.query.to);
    if ((from || to) && (!from || !to || from > to)) throw new InputError('Enter a valid date range.');
    const size = req.query.all === '1' && (day || (from && to)) ? null : 15;
    res.json({ ...await store.list({
      query: clean(req.query.q).slice(0, 200), category: clean(req.query.category).slice(0, 60),
      tag: clean(req.query.tag).slice(0, 40), day, from, to, page, size, review: req.query.review,
      bidderId: req.user.role === 'bidder' ? req.user.id : undefined,
    }), day: day ?? null, today });
  });
  api.get('/links/export', async (req, res) => {
    const { role } = req.user;
    if (role !== 'admin' && role !== 'bidder') {
      return res.status(403).json({ message: 'URL export is available to admins and bidders.' });
    }
    const day = boundedDate(req.query.day);
    if (!day) throw new InputError('Select a saved date to export URLs.');
    return res.type('text/plain').send((await store.urlsForDay(day, { validOnly: role === 'bidder' })).join('\n'));
  });

  const scanLimit = limiter(18, 'Too many links were checked recently. Try again in a minute.', {
    keyGenerator: (req) => `user:${req.user.id}`,
  });
  const batchScanLimit = limiter(6, 'Too many batch checks recently. Try again in a minute.', {
    keyGenerator: (req) => `user:${req.user.id}`,
  });
  let activeScans = 0;
  const runScan = async (url) => {
    if (activeScans >= 8) {
      const error = new Error('busy');
      error.code = 'scanner_busy';
      throw error;
    }
    activeScans++;
    try { return await scanner(url, await store.rules()); }
    catch { return unavailable; }
    finally { activeScans--; }
  };
  const buildInspect = async ({
    url, providedCompany = '', providedCategory = '', editing, linkId, expectedVersion, sessionToken, checkedAt,
  }) => {
    let scan;
    if (editing?.url === url) {
      scan = {
        title: editing.title, company: '', status: editing.scanStatus,
        message: editing.scanMessage, tags: editing.tags,
      };
    } else {
      scan = await runScan(url);
    }
    const currentUser = await store.session(sessionToken, checkedAt);
    if (!currentUser || !canEditLinks(currentUser.role)) {
      const error = new Error('unauthorized');
      error.code = 'unauthorized';
      throw error;
    }
    const company = providedCompany || clean(scan.company) || companyFromUrl(url)
      || (editing ? editing.company : '');
    const category = providedCategory || (editing ? editing.category : '');
    const input = {
      url,
      urlKey: urlKey(url),
      company,
      companyKey: company ? keyFor(company) : '',
      category,
      categoryId: category ? (await store.categoryFor(category))?.id ?? null : null,
    };
    if (linkId != null) {
      input.linkId = linkId;
      input.expectedVersion = expectedVersion;
    }
    const duplicate = company ? await store.duplicate(input, checkedAt) : null;
    const reviewId = await store.createReview(currentUser, input, scan, checkedAt);
    return { reviewId, scan, duplicate, url: input.url, company, category: category || null };
  };
  api.post('/inspect', editorOnly, scanLimit, async (req, res) => {
    const url = linkUrl(req.body);
    const providedCompany = optionalCompany(req.body?.company);
    let providedCategory = '';
    if (req.body?.category != null && req.body.category !== '') {
      providedCategory = text(req.body.category, 'Category', 60);
    }
    let editing;
    let linkId;
    let expectedVersion;
    if (req.body?.linkId != null) {
      linkId = positiveId(req.body.linkId, 'link');
      expectedVersion = linkVersion(req.body.version);
      editing = await store.getLink(linkId);
      if (!editing) return res.status(404).json({ message: 'That link could not be found.' });
      if (editing.version !== expectedVersion) return linkChanged(res);
    }
    const checkedAt = now();
    const sessionToken = cookieValue(req);
    try {
      return res.json(await buildInspect({
        url, providedCompany, providedCategory, editing, linkId, expectedVersion, sessionToken, checkedAt,
      }));
    } catch (error) {
      if (error.code === 'unauthorized') {
        return res.status(401).json({ message: 'Sign in to open the workspace.' });
      }
      if (error.code === 'scanner_busy') {
        return res.status(429).json({ message: 'The scanner is busy. Try again shortly.' });
      }
      throw error;
    }
  });
  api.post('/inspect-batch', editorOnly, batchScanLimit, async (req, res) => {
    const raw = req.body?.urls;
    if (!Array.isArray(raw) || !raw.length) throw new InputError('Paste at least one web address.');
    if (raw.length > BATCH_MAX) throw new InputError(`Check up to ${BATCH_MAX} links at a time.`);
    let providedCategory = '';
    if (req.body?.category != null && req.body.category !== '') {
      providedCategory = text(req.body.category, 'Category', 60);
    }
    const seenKeys = new Set();
    const urls = [];
    for (const value of raw) {
      if (typeof value !== 'string') throw new InputError('Each link must be a web address.');
      const url = linkUrl({ url: value.trim() });
      const key = urlKey(url);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      urls.push(url);
    }
    if (!urls.length) throw new InputError('Paste at least one web address.');
    const checkedAt = now();
    const sessionToken = cookieValue(req);
    if (!await store.session(sessionToken, checkedAt)) {
      return res.status(401).json({ message: 'Sign in to open the workspace.' });
    }
    const items = [];
    const concurrency = 3;
    let next = 0;
    let unauthorized = false;
    const workers = Array.from({ length: Math.min(concurrency, urls.length) }, async () => {
      while (next < urls.length) {
        const index = next;
        next += 1;
        try {
          items[index] = await buildInspect({
            url: urls[index], providedCategory, sessionToken, checkedAt,
          });
        } catch (error) {
          if (error.code === 'unauthorized') {
            unauthorized = true;
            return;
          }
          if (error.code === 'scanner_busy') {
            items[index] = {
              url: urls[index], company: companyFromUrl(urls[index]), category: providedCategory || null,
              reviewId: null, duplicate: null, scan: {
                ...unavailable, message: 'The scanner is busy. Check this link again.',
              },
              error: 'scanner_busy',
            };
          } else throw error;
        }
      }
    });
    await Promise.all(workers);
    if (unauthorized) return res.status(401).json({ message: 'Sign in to open the workspace.' });
    const knownCompanies = new Map();
    for (const item of items) {
      if (!item?.company) continue;
      const companyKey = keyFor(item.company);
      const prior = knownCompanies.get(companyKey);
      if (!item.duplicate && prior) {
        item.duplicate = {
          id: null, url: prior.url, day: null, addedBy: 'this batch',
          reason: 'This company appears earlier in the same batch.',
        };
      }
      if (!knownCompanies.has(companyKey)) knownCompanies.set(companyKey, { url: item.url });
    }
    return res.json({ items, count: items.length });
  });
  const saveLink = async (req, res, editingId = null) => {
    const { reviewId, acknowledged, title, company, category } = req.body ?? {};
    if (typeof reviewId !== 'string' || !reviewPattern.test(reviewId)) {
      throw new InputError('Check the link before saving it.');
    }
    const missing = [];
    if (company !== undefined && !clean(company)) missing.push('company name');
    if (title !== undefined && !clean(title)) missing.push('position title');
    if (missing.length) {
      throw new InputError(`Missing ${missing.join(' and ')}. A person must fill these in before saving.`);
    }
    const result = await store.saveReview(req.user, reviewId, acknowledged, now(), { title, company, category }, editingId);
    if (result.expired) return res.status(409).json({
      code: 'review_expired', message: 'This review expired or was already saved. Check the link again.',
    });
    if (result.categoryRemoved) return res.status(409).json({
      code: 'category_removed', message: 'This category was removed. Choose another category and check the link again.',
    });
    if (result.conflict) return linkChanged(res);
    if (result.duplicate) return res.status(409).json({
      code: 'duplicate',
      message: 'This company was already saved within the last 15 days. It cannot be saved again yet.',
      duplicate: result.duplicate,
    });
    return res.status(editingId ? 200 : 201).json(result.saved);
  };
  api.post('/links', editorOnly, (req, res) => saveLink(req, res));
  api.post('/links/batch', editorOnly, async (req, res) => {
    const entries = req.body?.items;
    if (!Array.isArray(entries) || !entries.length) throw new InputError('Nothing to save.');
    if (entries.length > BATCH_MAX) throw new InputError(`Save up to ${BATCH_MAX} links at a time.`);
    const saved = [];
    const failed = [];
    for (const entry of entries) {
      if (typeof entry?.reviewId !== 'string' || !reviewPattern.test(entry.reviewId)) {
        failed.push({ reviewId: entry?.reviewId ?? null, code: 'invalid', message: 'Check the link before saving it.' });
        continue;
      }
      const missing = [];
      if (!clean(entry?.company)) missing.push('company name');
      if (!clean(entry?.title)) missing.push('position title');
      if (missing.length) {
        failed.push({
          reviewId: entry.reviewId,
          code: 'needs_review',
          message: `Missing ${missing.join(' and ')}. A person must fill these in before saving.`,
        });
        continue;
      }
      try {
        const result = await store.saveReview(req.user, entry.reviewId, undefined, now(), {
          title: entry.title, company: entry.company, category: entry.category,
        });
        if (result.expired) {
          failed.push({
            reviewId: entry.reviewId, code: 'review_expired',
            message: 'This review expired or was already saved. Check the link again.',
          });
        } else if (result.categoryRemoved) {
          failed.push({
            reviewId: entry.reviewId, code: 'category_removed',
            message: 'This category was removed. Choose another category and check the link again.',
          });
        } else if (result.duplicate) {
          failed.push({
            reviewId: entry.reviewId, code: 'duplicate',
            message: 'This company was already saved within the last 15 days. It cannot be saved again yet.',
            duplicate: result.duplicate,
          });
        } else {
          saved.push(result.saved);
        }
      } catch (error) {
        if (error instanceof InputError) {
          failed.push({ reviewId: entry.reviewId, code: 'needs_review', message: error.message });
        } else throw error;
      }
    }
    return res.status(saved.length ? 201 : 409).json({ saved, failed });
  });
  api.patch('/links/:id', editorOnly, (req, res) => saveLink(req, res, positiveId(req.params.id, 'link')));
  api.patch('/links/:id/application', async (req, res) => {
    const id = positiveId(req.params.id, 'link');
    const { status } = req.body ?? {};
    let bidderId;
    if (req.user.role === 'bidder') {
      bidderId = req.user.id;
    } else if (req.user.role === 'admin') {
      bidderId = positiveId(req.body?.bidderId, 'bidder');
      if (!await store.bidder(bidderId)) {
        return res.status(404).json({ message: 'This member no longer exists or is not a bidder.' });
      }
    } else {
      return res.status(403).json({ message: 'Only bidders or admins can set application status.' });
    }
    const current = await store.getApplicationStatus(bidderId, id);
    if (current == null) return res.status(404).json({ message: 'That link could not be found.' });
    if (req.user.role === 'bidder') {
      if (status !== 'applied' || current !== 'not_applied') {
        throw new InputError('Bidders can only change Not Applied to Applied.');
      }
    } else if (!ADMIN_APPLICATION_STATUSES.includes(status)) {
      throw new InputError('Admins can set Applied, Interviewing, or Offer.');
    } else if (current === 'not_applied') {
      throw new InputError('Admins can only update statuses that are already Applied or later.');
    }
    const result = await store.setApplicationStatus(bidderId, id, status);
    if (result.missing) return res.status(404).json({ message: 'That link could not be found.' });
    const response = { applicationStatus: status };
    if (req.user.role === 'admin' && result.previous === 'applied' && status !== 'applied') {
      const link = await store.getLink(id);
      const captured = await pageText(link.url);
      await store.saveApplicationSnapshot({
        bidderId,
        linkId: id,
        content: captured.text || captured.message || 'No readable page text was available.',
        message: captured.text ? '' : captured.message,
        fromStatus: result.previous,
        toStatus: status,
        capturedAt: now(),
        capturedBy: req.user.name,
      });
      response.hasApplicationSnapshot = true;
    } else if (req.user.role === 'admin' && await store.getApplicationSnapshot(bidderId, id)) {
      response.hasApplicationSnapshot = true;
    }
    return res.json(response);
  });
  api.patch('/links/:id/status', adminOnly, async (req, res) => {
    const id = positiveId(req.params.id, 'link');
    const version = linkVersion(req.body?.version);
    const { status, note } = req.body ?? {};
    if (status !== 'valid' && status !== 'invalid') throw new InputError('Choose valid or invalid.');
    if (note != null && (typeof note !== 'string' || clean(note).length > 500)) {
      throw new InputError('Keep the status note to 500 characters or fewer.');
    }
    const result = await store.updateStatus(id, version, status, status === 'invalid' ? clean(note) : '', req.user.name, now());
    if (result.conflict) return linkChanged(res);
    if (!result.saved) return res.status(404).json({ message: 'That link could not be found.' });
    return res.json(result.saved);
  });
  api.patch('/links/:id/title', editorOnly, async (req, res) => {
    const id = positiveId(req.params.id, 'link');
    const title = text(req.body?.title, 'Position title', 180);
    const previousTitle = req.body?.previousTitle;
    if (typeof previousTitle !== 'string' || previousTitle.length > 180) throw new InputError('A previous title is required.');
    const result = await store.updateTitle(id, title, previousTitle, req.user.name, now());
    if (result.conflict) return res.status(409).json({ message: 'A teammate changed this title. Reload the link before editing it again.' });
    if (!result.saved) return res.status(404).json({ message: 'That link could not be found.' });
    return res.json(result.saved);
  });
  api.get('/rules', async (_req, res) => res.json({ rules: await store.rules() }));
  api.put('/rules', editorOnly, async (req, res) => {
    const rules = validateRules(req.body?.rules);
    await store.setRules(rules);
    res.json({ rules });
  });
  api.use((_req, res) => res.status(404).json({ message: 'That endpoint could not be found.' }));
  api.use((error, _req, res, _next) => {
    if (error instanceof InputError) return res.status(400).json({ message: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid request data.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: 'The request is too large.' });
    console.error(error);
    return res.status(500).json({ message: 'Something went wrong. Please try again.' });
  });
  return api;
}
