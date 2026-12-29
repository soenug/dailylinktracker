import { clean } from './domain.js';

const KNOWN_HOSTS = {
  instacart: 'Instacart',
  sephora: 'Sephora',
  metacareers: 'Meta',
  firstam: 'First American',
  reyrey: 'Reynolds and Reynolds',
  octane: 'Octane',
  mheducation: 'McGraw Hill',
  bill: 'Bill.com',
  godaddy: 'GoDaddy',
  mongodb: 'MongoDB',
  brex: 'Brex',
  '7seventy': '7Seventy',
  scalis: 'Scalis',
  calcareers: 'State of California',
  mutualofomaha: 'Mutual of Omaha',
  highmarkhealth: 'Highmark Health',
  mckesson: 'McKesson',
  cvshealth: 'CVS Health',
  spscommerce: 'SPS Commerce',
  relx: 'RELX',
};

const SLUG_NAMES = {
  montecarlodata: 'Monte Carlo',
  claritymovescapital: 'Clarity Moves Capital',
  'knox-systems': 'Knox Systems',
  'inductive-automation-llc': 'Inductive Automation',
  'k-id': 'K-ID',
  pearlhealth: 'Pearl Health',
  '11x-ai': '11x',
  cgsfederal: 'CGS Federal',
  'quantum-computing-inc': 'Quantum Computing Inc',
  extrahopnetworks: 'ExtraHop',
  'stellar-health': 'Stellar Health',
  'a-place-for-mom': 'A Place for Mom',
  welkinhealthinc: 'Welkin Health',
  horizon3ai: 'Horizon3.ai',
  beazleysecurity: 'Beazley Security',
  'sharp-performance': 'Sharp Performance',
  'aalyria-careers': 'Aalyria',
  ebizcharge: 'EBizCharge',
  intellishift: 'IntelliShift',
  'd-wave-quantum': 'D-Wave',
  'respondology-careers': 'Respondology',
  'genios-ai': 'Genios AI',
  pdwcareers: 'PDW',
  thriveglobal: 'Thrive Global',
  'aerospike-inc': 'Aerospike',
  supplierio: 'Supplier.io',
  coherehealth: 'Cohere Health',
  planetlabs: 'Planet Labs',
  ninjaone: 'NinjaOne',
  zetaglobal: 'Zeta Global',
  smartsheetjobads: 'Smartsheet',
  capitaltg: 'Capital TG',
  zone5technologies: 'Zone5 Technologies',
  'solen-software-group': 'Solen Software Group',
  gdms: 'General Dynamics Mission Systems',
  'weekday-1': 'Weekday',
  transform9: 'Transform9',
};

function titleCaseSlug(slug) {
  const key = clean(slug).toLowerCase();
  if (!key) return '';
  if (SLUG_NAMES[key]) return SLUG_NAMES[key];
  if (KNOWN_HOSTS[key]) return KNOWN_HOSTS[key];
  return key
    .replace(/-careers$/iu, '')
    .replace(/[-_]+/gu, ' ')
    .replace(/\b\w/gu, (char) => char.toUpperCase());
}

function hostBrand(hostname) {
  const host = hostname.replace(/^www\./iu, '');
  const parts = host.split('.');
  const root = parts[0];
  if (KNOWN_HOSTS[root]) return KNOWN_HOSTS[root];
  if (parts.length >= 3 && ['careers', 'jobs', 'join', 'apply'].includes(parts[0])) {
    return titleCaseSlug(parts[1]);
  }
  if (parts.length >= 2) return titleCaseSlug(root);
  return '';
}

/** Infer a company name from common ATS and career-site URL patterns. */
export function companyFromUrl(raw) {
  let url;
  try { url = new URL(raw); }
  catch { return ''; }
  const host = url.hostname.replace(/^www\./iu, '');
  const path = url.pathname;
  const params = url.searchParams;
  let match;

  match = host.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/iu);
  if (match) return titleCaseSlug(match[1]);

  match = path.match(/workday:([a-z0-9-]+):/iu);
  if (match) return titleCaseSlug(match[1]);

  if (/^(?:jobs\.ashbyhq\.com|jobs\.lever\.co|jobs\.gem\.com|apply\.workable\.com|jobs\.dover\.com)$/iu.test(host)) {
    const slug = path.split('/').filter(Boolean)[0];
    if (slug && !['j', 'embed', 'job_app'].includes(slug)) return titleCaseSlug(slug);
  }

  if (host === 'ats.rippling.com') {
    const segs = path.split('/').filter(Boolean);
    const idx = segs.findIndex((part) => !/^en(?:-[a-z]{2})?$/iu.test(part));
    if (idx >= 0) return titleCaseSlug(segs[idx]);
  }

  if (host.includes('greenhouse.io')) {
    const board = params.get('for') || path.split('/').filter(Boolean)[0];
    if (board && board !== 'embed') return titleCaseSlug(board);
  }

  match = host.match(/^([a-z0-9-]+)\.bamboohr\.com$/iu);
  if (match) return titleCaseSlug(match[1]);

  match = host.match(/^([a-z0-9-]+)\.breezy\.hr$/iu);
  if (match) return titleCaseSlug(match[1]);

  match = host.match(/^([a-z0-9-]+)(?:\.[a-z]{2})?\.teamtailor\.com$/iu);
  if (match) return titleCaseSlug(match[1]);

  match = host.match(/^(?:careers|jobs|referral\d*)-([a-z0-9-]+)\.icims\.com$/iu);
  if (match) return titleCaseSlug(match[1]);

  match = host.match(/^([a-z0-9-]+)\.applytojob\.com$/iu);
  if (match) {
    const slug = match[1].replace(/^\d+_/u, '');
    // Opaque ApplyToJob tenants look like random ids, not brand names.
    if (/^[a-z]+(?:-[a-z0-9]+)+$/iu.test(slug) || /^[a-z]{3,}$/iu.test(slug)) return titleCaseSlug(slug);
    return '';
  }

  match = host.match(/^([a-z0-9-]+)\.alphastaff-hiring\.com$/iu);
  if (match) return titleCaseSlug(match[1]);

  match = host.match(/^([a-z0-9-]+)\.clearcompany\.com$/iu);
  if (match) return titleCaseSlug(match[1]);

  if (host.includes('smartrecruiters.com')) {
    match = path.match(/\/company\/([^/]+)/iu);
    if (match) return titleCaseSlug(match[1]);
  }

  if (host.includes('dayforcehcm.com')) {
    const segs = path.split('/').filter(Boolean);
    const lang = segs.findIndex((part) => /^en(?:-[a-z]{2})?$/iu.test(part));
    if (lang >= 0 && segs[lang + 1]) return titleCaseSlug(segs[lang + 1]);
  }

  if (host.includes('metacareers.com')) return 'Meta';

  // Skip job aggregators / opaque portals — company belongs on the destination page.
  if (/(?:^|\.)(?:dice|theladders|superworq|bestjobtool|searchwithjack|engradar|ripplehire|paycomonline|oraclecloud)\./iu.test(host)
    || host === 'dice.com' || host.endsWith('.dice.com')) {
    return '';
  }

  return hostBrand(host);
}
