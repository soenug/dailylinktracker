import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { createApi } from './api.js';
import { seedDemo } from './demo.js';
import { invitationMailer } from './mail.js';
import { openStore } from './store.js';

const demo = process.argv.includes('--demo');
const dev = demo || process.argv.includes('--dev') || process.env.NODE_ENV !== 'production';
const host = demo ? '127.0.0.1' : process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || (demo ? 4173 : 3000));
const sendInvite = demo ? undefined : invitationMailer();
const frontendOrigins = [...new Set([
  process.env.FRONTEND_URL,
  process.env.PUBLIC_APP_URL,
  ...(process.env.CORS_ORIGINS ?? '').split(','),
  ...(dev ? ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:4173', 'http://localhost:4173'] : []),
].map((value) => value?.trim()).filter(Boolean))];

if (!demo && process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
  throw new Error('Set DATABASE_URL to the Supabase PostgreSQL connection string.');
}

const store = await openStore(demo
  ? { dataDir: 'data/demo-pg' }
  : process.env.DATABASE_URL
    ? { url: process.env.DATABASE_URL }
    : { dataDir: 'data/pg' });
if (demo) await seedDemo(store);

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1' || process.env.RENDER) app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  strictTransportSecurity: process.env.COOKIE_SECURE === '1' && !demo ? undefined : false,
}));
app.use(cors({
  origin(origin, callback) {
    if (!origin || frontendOrigins.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));
app.get('/health', async (_req, res) => {
  try {
    await store.ping();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
app.use('/api', createApi(store, {
  demo,
  sendInvite,
  cookieSecure: !demo && (process.env.COOKIE_SECURE === '1' || process.env.NODE_ENV === 'production'),
  cookieSameSite: process.env.COOKIE_SAMESITE === 'none' ? 'none' : 'strict',
  allowedOrigins: frontendOrigins,
}));

app.listen(port, host, () => {
  console.log(`Daily Link Tracker API listening on http://${host}:${port}${demo ? ' (demo)' : ''}`);
});
