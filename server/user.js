import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { emailAddress, keyFor, text } from './domain.js';
import { openStore } from './store.js';

try {
  const { values, positionals } = parseArgs({ options: { role: { type: 'string' } }, allowPositionals: true });
  const identifier = keyFor(positionals[0]);
  const email = identifier.includes('@') ? emailAddress(positionals[0]) : null;
  if ((!email && !/^[a-z0-9][a-z0-9._-]{1,39}$/u.test(identifier)) || positionals.length > 2
    || (values.role !== undefined && values.role !== 'admin')) {
    throw new Error('Usage: npm run user -- admin@example.com "Display Name" (or use an existing username). Invite other members in the app.');
  }
  const name = text(positionals[1] ?? identifier, 'Display name', 80);
  const password = randomBytes(18).toString('base64url');
  const store = await openStore(process.env.DATABASE_URL ? { url: process.env.DATABASE_URL } : { dataDir: 'data/pg' });
  try {
    const user = await store.bootstrapAdmin(email ?? identifier, name, password, Date.now());
    console.log(`Sign-in: ${email ?? identifier}\nRole: ${user.role}\nPassword: ${password}\nExisting sessions for this account were revoked.`);
  } finally { await store.close(); }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
