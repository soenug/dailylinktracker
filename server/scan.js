import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { load, loadBuffer } from 'cheerio';
import ipaddr from 'ipaddr.js';
import { clean, findTags, publicUrl } from './domain.js';

const MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 4;
const GLOBAL_V6 = ipaddr.parse('2000::');
const SPECIAL_V6 = [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
].map(([prefix, bits]) => [ipaddr.parse(prefix), bits]);

export function isPublicAddress(address) {
  const parsed = ipaddr.parse(address);
  if (parsed.range() !== 'unicast') return false;
  return parsed.kind() === 'ipv4' || (parsed.match(GLOBAL_V6, 3)
    && !SPECIAL_V6.some(([prefix, bits]) => parsed.match(prefix, bits)));
}

class ScanError extends Error {}

async function publicAddresses(url, signal) {
  const host = url.hostname.replace(/^\[|\]$/gu, '').replace(/\.$/u, '');
  if (signal.aborted) throw signal.reason;
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new ScanError('Only public web pages can be scanned.');
    return [{ address: host, family: isIP(host) }];
  }
  if (!host.includes('.') || /\.(?:localhost|local|internal|onion)$/iu.test(host)) {
    throw new ScanError('Only public web pages can be scanned.');
  }
  const addresses = await new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    lookup(host, { all: true })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new ScanError('Only public web pages can be scanned.');
  }
  return addresses;
}

async function download(url, signal) {
  const addresses = await publicAddresses(url, signal);
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      signal,
      agent: false,
      autoSelectFamily: true,
      lookup(_hostname, options, callback) {
        if (typeof options === 'function') callback = options;
        if (options?.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
      headers: {
        'User-Agent': 'DailyLinkTracker/1.0',
        Accept: 'text/html, application/xhtml+xml, text/plain;q=0.9',
        'Accept-Encoding': 'identity',
      },
    }, (response) => {
      response.on('error', reject);
      const { statusCode: status, headers } = response;
      const close = (error) => { reject(error); response.destroy(); };
      if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
        resolve({ redirect: headers.location });
        response.destroy();
        return;
      }
      if (status < 200 || status >= 300) {
        close(new ScanError(`The site returned HTTP ${status}.`));
        return;
      }
      const contentType = (headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (!['text/html', 'application/xhtml+xml', 'text/plain'].includes(contentType)) {
        close(new ScanError('Automatic tags are available for HTML and plain-text pages.'));
        return;
      }
      if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') {
        close(new ScanError('The site sent an unsupported response encoding.'));
        return;
      }
      if (Number(headers['content-length']) > MAX_BYTES) {
        close(new ScanError('The page is too large to scan.'));
        return;
      }
      let size = 0;
      const chunks = [];
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) close(new ScanError('The page is too large to scan.'));
        else chunks.push(chunk);
      });
      response.on('end', () => resolve({
        contentType, charset: /charset\s*=\s*["']?([^;"'\s]+)/iu.exec(headers['content-type'])?.[1],
        buffer: Buffer.concat(chunks),
      }));
    });
    request.on('error', reject);
    request.end();
  });
}

function isJobPosting(type) {
  return typeof type === 'string'
    && (type === 'JobPosting' || /^https?:\/\/schema\.org\/JobPosting$/u.test(type));
}

function htmlFragmentText(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  if (!/<[a-z][\s\S]*>/iu.test(value)) return normalizePageText(value);
  const $ = load('<div id="root"></div>', null, false);
  $('#root').append(value);
  return normalizePageText($('#root').text());
}

function normalizePageText(value) {
  return String(value || '')
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n[ \t]+/gu, '\n')
    .replace(/[ \t]{2,}/gu, ' ')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

function structuredJobFields($) {
  const titles = new Set();
  const companies = new Set();
  const descriptions = [];
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    let data;
    try { data = JSON.parse($(script).text()); }
    catch { continue; }
    const stack = [data];
    while (stack.length) {
      const item = stack.pop();
      if (Array.isArray(item)) {
        for (const child of item) stack.push(child);
      } else if (item && typeof item === 'object') {
        if ([item['@type']].flat().some(isJobPosting)) {
          if (typeof item.title === 'string') {
            const title = clean(item.title);
            if (title) titles.add(title);
          }
          const org = item.hiringOrganization;
          const name = typeof org === 'string' ? org : org?.name;
          if (typeof name === 'string') {
            const company = clean(name).slice(0, 100);
            if (company) companies.add(company);
          }
          const description = htmlFragmentText(item.description)
            || normalizePageText(item.description);
          if (description) descriptions.push(description);
        }
        if (item['@graph']) stack.push(item['@graph']);
      }
    }
  }
  return {
    title: titles.size === 1 ? titles.values().next().value : '',
    company: companies.size === 1 ? companies.values().next().value : '',
    description: descriptions.length === 1 ? descriptions[0]
      : descriptions.sort((left, right) => right.length - left.length)[0] || '',
  };
}

const MAX_SNAPSHOT_CHARS = 200_000;

function readablePage(buffer, contentType, charset) {
  let title = '';
  let company = '';
  let content = '';
  if (contentType === 'text/plain') {
    let decoder;
    try { decoder = new TextDecoder(charset || 'utf-8'); }
    catch { decoder = new TextDecoder(); }
    content = decoder.decode(buffer);
  } else {
    const $ = loadBuffer(buffer, { encoding: { transportLayerEncodingLabel: charset } });
    const structured = structuredJobFields($);
    company = structured.company;
    const metaDescription = clean($('meta[name="description"]').attr('content'))
      || clean($('meta[property="og:description"]').attr('content'));
    $('script, style, noscript, template, svg, nav, footer, [hidden], [aria-hidden="true"]').remove();
    $('br').replaceWith('\n');
    $('p, li, article, section, h1, h2, h3, h4, h5, h6, tr, dt, dd')
      .each((_, node) => { $(node).append('\n'); });
    const main = $('main, [role="main"], article, [itemtype*="JobPosting"]').first();
    const heading = clean((main.length ? main.find('h1') : $('h1')).first().text());
    const documentTitle = clean($('meta[property="og:title"]').attr('content'))
      || clean($('title').first().text());
    title = (heading || structured.title || documentTitle).slice(0, 180);
    const bodyText = normalizePageText((main.length ? main : $('body')).text());
    content = structured.description || bodyText || metaDescription;
  }
  const text = normalizePageText(content);
  return { title, company, text };
}

export function parsePage(buffer, contentType, charset, rules) {
  const { title, company, text: content } = readablePage(buffer, contentType, charset);
  // Many ATS pages expose the job via h1 / JSON-LD while the readable body is empty
  // (client-rendered). Keep title and company from that pass instead of dropping them.
  if (!content) {
    if (title || company) {
      return {
        status: 'scanned', title, company, tags: findTags(title, rules),
        message: '',
      };
    }
    return unavailable('No readable page text was available.', title, company);
  }
  return { status: 'scanned', title, company, tags: findTags(`${title} ${content}`, rules), message: '' };
}

const unavailable = (message, title = '', company = '') => ({
  status: 'unavailable', title, company, tags: [], message,
});

async function fetchPage(input) {
  const signal = AbortSignal.timeout(8_000);
  try {
    let url = publicUrl(input);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const result = await download(url, signal);
      if (!result.redirect) return { ...result, error: null };
      url = publicUrl(new URL(result.redirect, url).href);
    }
    return { error: 'The site redirected too many times.' };
  } catch (error) {
    const message = error instanceof ScanError ? error.message
      : signal.aborted ? 'The site took too long to respond.'
        : 'The site could not be reached or read. You can still save the link.';
    return { error: message };
  }
}

export async function scanPage(input, rules) {
  const result = await fetchPage(input);
  if (result.error) return unavailable(result.error);
  return parsePage(result.buffer, result.contentType, result.charset, rules);
}

export function pageTextFromBuffer(buffer, contentType = 'text/html', charset = 'utf-8') {
  return readablePage(buffer, contentType, charset).text.slice(0, MAX_SNAPSHOT_CHARS);
}

export async function capturePageText(input) {
  const result = await fetchPage(input);
  if (result.error) return { text: '', message: result.error };
  const text = pageTextFromBuffer(result.buffer, result.contentType, result.charset);
  if (!text) return { text: '', message: 'No readable page text was available.' };
  return { text, message: '' };
}
