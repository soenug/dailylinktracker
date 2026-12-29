export const DAY = 86_400_000;
export const DUPLICATE_WINDOW = 15 * DAY;
export const REVIEW_WINDOW = 15 * 60_000;
export const INVITE_WINDOW = 7 * DAY;
export const ROLES = ['admin', 'scrapper', 'bidder'];
export const APPLICATION_STATUSES = ['not_applied', 'applied', 'interviewing', 'offer'];
export const ADMIN_APPLICATION_STATUSES = ['applied', 'interviewing', 'offer'];
export const canEditLinks = (role) => role === 'admin' || role === 'scrapper';

export const DEFAULT_RULES = [
  { label: 'Hybrid', phrases: ['hybrid'] },
  { label: 'Public Trust', phrases: ['public trust'] },
  { label: 'In Person', phrases: ['in person'] },
  { label: 'Remote', phrases: ['remote', 'fully remote'] },
  { label: 'On Site', phrases: ['on site', 'onsite'] },
  { label: 'Security Clearance', phrases: ['security clearance', 'active clearance'] },
];

export const DEFAULT_CATEGORIES = ['Job Posting', 'Company Update', 'Research', 'Other'];

export class InputError extends Error {}

export function clean(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

export const keyFor = (value) => clean(value).toLowerCase();

export function emailAddress(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u.test(email)
    || email.indexOf('@') > 64) throw new InputError('Enter a valid email address.');
  return email;
}

export function text(value, label, max) {
  if (typeof value !== 'string') throw new InputError(`${label} is required.`);
  const result = clean(value);
  if (!result || result.length > max) {
    throw new InputError(`${label} must be between 1 and ${max} characters.`);
  }
  return result;
}

export function publicUrl(raw) {
  if (!/^https?:\/\//iu.test(raw) || /[\u0000-\u001f\u007f]/u.test(raw)) {
    throw new InputError('Enter a complete web address, starting with https:// or http://.');
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new InputError('Enter a complete web address, starting with https:// or http://.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new InputError('Use an HTTP or HTTPS address without credentials or a custom port.');
  }
  return url;
}

export function urlKey(input) {
  const url = new URL(input);
  url.hash = '';
  url.hostname = url.hostname.replace(/\.$/u, '');
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/$/u, '');
  for (const name of url.searchParams.keys().toArray()) {
    if (/^(utm_.+|fbclid|gclid|msclkid)$/iu.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.href;
}

export function linkUrl(body) {
  const raw = typeof body?.url === 'string' ? body.url.trim() : '';
  if (raw.length > 2048) throw new InputError('This address is too long.');
  const url = publicUrl(raw).href;
  if (url.length > 4096) throw new InputError('This address is too long.');
  return url;
}

export function optionalCompany(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw new InputError('Company is required.');
  const company = clean(value);
  if (company.length > 100) throw new InputError('Company must be between 1 and 100 characters.');
  return company;
}

export function linkInput(body, companyOverride) {
  const company = companyOverride === undefined
    ? text(body?.company, 'Company', 100)
    : text(companyOverride, 'Company', 100);
  const category = text(body?.category, 'Category', 60);
  const url = linkUrl(body);
  return { company, category, url, companyKey: keyFor(company), urlKey: urlKey(url) };
}

export function validateRules(input) {
  if (!Array.isArray(input) || input.length > 30) {
    throw new InputError('You can set up to 30 tag rules.');
  }
  const used = new Set();
  return input.map((item) => {
    const label = text(item?.label, 'Tag name', 40);
    if (used.has(keyFor(label))) throw new InputError('Each tag name must be unique.');
    used.add(keyFor(label));
    if (!Array.isArray(item?.phrases) || !item.phrases.length || item.phrases.length > 12) {
      throw new InputError(`“${label}” needs between 1 and 12 phrases.`);
    }
    return { label, phrases: [...new Set(item.phrases.map((phrase) => text(phrase, 'Phrase', 80)))] };
  });
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export function findTags(content, rules) {
  const normalized = keyFor(content).replace(/[\p{Pd}\u2212]/gu, '-');
  return rules.filter(({ phrases }) => phrases.some((phrase) => {
    const pattern = keyFor(phrase).replace(/[\p{Pd}\u2212]/gu, '-')
      .split(/[\s-]+/u).filter(Boolean).map(escapeRegex).join('[\\s-]+');
    return pattern && new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern}(?![\\p{L}\\p{M}\\p{N}])`, 'u')
      .test(normalized);
  })).map(({ label }) => label);
}

export function dayFormatter(timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  return (millis) => {
    const parts = Object.fromEntries(formatter.formatToParts(millis).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
}

export function dayStamp(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day ?? '')) throw new InputError('Enter a valid calendar date.');
  const stamp = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== day
    || day < '0001-01-01') {
    throw new InputError('Enter a valid calendar date.');
  }
  return stamp;
}

export const shiftDay = (day, offset) => new Date(dayStamp(day) + offset * DAY).toISOString().slice(0, 10);
export const startOfWeek = (day) => shiftDay(day, -((new Date(dayStamp(day)).getUTCDay() + 6) % 7));
