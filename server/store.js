import { createHash, randomBytes, scryptSync } from 'node:crypto';
import {
  DAY, DEFAULT_CATEGORIES, DEFAULT_RULES, DUPLICATE_WINDOW, INVITE_WINDOW, REVIEW_WINDOW, ROLES,
  dayFormatter, dayStamp, InputError, keyFor, shiftDay, startOfWeek, text,
} from './domain.js';
import { connectDb, migrate } from './db.js';

const SESSION_WINDOW = 14 * DAY;
const isoOrNull = (value) => value === null || value === undefined ? null : new Date(Number(value)).toISOString();
export const token = () => randomBytes(32).toString('base64url');
const hashToken = (value) => createHash('sha256').update(value).digest('hex');
export const defaultZone = process.env.TEAM_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const defaultDb = () => process.env.DATABASE_URL || '';
const asJson = (value) => typeof value === 'string' ? JSON.parse(value) : value;
const tagsOf = (row) => asJson(row.tags) ?? [];

function entry(row, dayFor) {
  return {
    id: row.id, url: row.url, title: row.title, company: row.company, category: row.category,
    tags: tagsOf(row), scanStatus: row.scan_status, scanMessage: row.scan_message,
    createdAt: new Date(Number(row.created_at)).toISOString(), day: dayFor(Number(row.created_at)), addedBy: row.added_by,
    status: row.status, needsReview: Boolean(row.needs_review), statusNote: row.status_note,
    version: row.version, editedAt: isoOrNull(row.edited_at), editedBy: row.edited_by,
    reviewedAt: isoOrNull(row.reviewed_at), reviewedBy: row.reviewed_by,
    ...(row.application_status && { applicationStatus: row.application_status }),
    ...(row.has_application_snapshot != null && {
      hasApplicationSnapshot: Boolean(row.has_application_snapshot),
    }),
  };
}

function helpers(client) {
  return {
    one: async (sql, params = []) => (await client.query(sql, params)).rows[0],
    many: async (sql, params = []) => (await client.query(sql, params)).rows,
    run: (sql, params = []) => client.query(sql, params),
  };
}

export async function openStore(options = {}, timeZone = defaultZone) {
  const config = typeof options === 'string'
    ? (options === ':memory:' ? { memory: true, timeZone } : { dataDir: options, timeZone })
    : { timeZone, ...options };
  const zone = config.timeZone || defaultZone;
  const dayFor = dayFormatter(zone);
  const db = await connectDb({
    url: config.memory || config.dataDir ? undefined : (config.url ?? defaultDb()) || undefined,
    dataDir: config.memory ? undefined : config.dataDir,
  });
  await migrate(db);
  const { one, many, run } = helpers(db);

  await run("INSERT INTO settings (key, value) VALUES ('rules', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(DEFAULT_RULES)]);
  await run(`
    INSERT INTO settings (key, value)
    SELECT 'user_id_sequence', coalesce(max(id), 0)::text FROM users
    ON CONFLICT (key) DO UPDATE SET value = GREATEST(settings.value::int, excluded.value::int)::text
  `);

  const addCategoryRow = (label, client = db) => helpers(client).run(
    'INSERT INTO categories (label, label_key) VALUES ($1, $2) ON CONFLICT (label_key) DO NOTHING RETURNING id',
    [label, keyFor(label)],
  );
  const categoryByKey = (key, client = db) => helpers(client).one('SELECT id, label FROM categories WHERE label_key = $1', [key]);
  const categoryById = (id, client = db) => helpers(client).one('SELECT id, label, label_key FROM categories WHERE id = $1', [id]);

  await db.transaction(async (tx) => {
    const q = helpers(tx);
    const marker = await q.run("INSERT INTO settings (key, value) VALUES ('category_catalog', '1') ON CONFLICT (key) DO NOTHING");
    if (!marker.rowCount) return;
    for (const label of DEFAULT_CATEGORIES) await addCategoryRow(label, tx);
    await q.run(`
      INSERT INTO categories (label, label_key)
      SELECT min(category), normalized(category) FROM links
      GROUP BY normalized(category) ORDER BY normalized(category)
      ON CONFLICT (label_key) DO NOTHING
    `);
    await q.run(`
      UPDATE reviews SET input = jsonb_set(input, '{categoryId}',
        to_jsonb((SELECT id FROM categories WHERE label_key = normalized(input->>'category'))))
    `);
  });

  const changeLinkCategory = (label, key, client = db) => helpers(client).run(
    'UPDATE links SET category = $1, version = version + 1 WHERE normalized(category) = $2',
    [label, key],
  );
  const categorySize = (key, client = db) => helpers(client).one(
    'SELECT count(*)::int AS total FROM links WHERE normalized(category) = $1', [key],
  );
  const linkById = (id, client = db) => helpers(client).one('SELECT * FROM links WHERE id = $1', [id]);
  const userByName = (username, client = db) => helpers(client).one('SELECT * FROM users WHERE username = $1', [username]);
  const userByEmail = (email, client = db) => helpers(client).one('SELECT * FROM users WHERE email = $1', [email]);
  const userById = (id, client = db) => helpers(client).one('SELECT * FROM users WHERE id = $1', [id]);
  const adminCount = (client = db) => helpers(client).one("SELECT count(*)::int AS total FROM users WHERE role = 'admin'");
  const publicUser = (row) => row && { id: row.id, username: row.username, name: row.display_name, role: row.role, email: row.email };
  const member = (row) => ({ ...publicUser(row), version: row.profile_version });
  const publicInvite = (row) => ({ id: row.id, email: row.email, role: row.role, expiresAt: isoOrNull(row.expires_at) });
  const activeInviteByEmail = (email, now, client = db) => helpers(client).one(
    'SELECT id FROM invitations WHERE email = $1 AND expires_at > $2', [email, now],
  );
  const activeInviteByToken = (value, now, client = db) => helpers(client).one(
    'SELECT * FROM invitations WHERE token_hash = $1 AND expires_at > $2', [hashToken(value), now],
  );
  const revokeInvite = (id, client = db) => helpers(client).run('DELETE FROM invitations WHERE id = $1', [id]);
  const nextUserId = async (client) => (await helpers(client).one(`
    UPDATE settings SET value = (value::int + 1)::text WHERE key = 'user_id_sequence'
    RETURNING value::int AS id
  `)).id;

  const writeUser = async (client, username, name, password, role, email) => {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    const existing = await userByName(username, client);
    const id = existing?.id ?? await nextUserId(client);
    const user = await helpers(client).one(`
      INSERT INTO users (id, username, display_name, salt, password_hash, role, email)
      VALUES ($1, $2, $3, $4, $5, coalesce($6, 'scrapper'), $7)
      ON CONFLICT (username) DO UPDATE SET display_name = excluded.display_name,
        salt = excluded.salt, password_hash = excluded.password_hash, role = coalesce($8, users.role),
        email = coalesce(excluded.email, users.email), profile_version = users.profile_version + 1
      RETURNING *
    `, [id, username, name, salt, hash, role, email, role]);
    await helpers(client).run('DELETE FROM sessions WHERE user_id = $1', [user.id]);
    await helpers(client).run('DELETE FROM reviews WHERE user_id = $1', [user.id]);
    return publicUser(user);
  };

  const duplicate = async (input, now, existing, client = db) => {
    if (existing === undefined) existing = input.linkId ? await linkById(input.linkId, client) : null;
    if (existing?.company_key === input.companyKey) return null;
    const match = await helpers(client).one(`
      SELECT id, url, created_at, added_by FROM links
      WHERE company_key = $1 AND created_at BETWEEN $2 AND $3 AND id <> $4
      ORDER BY created_at DESC, id DESC LIMIT 1
    `, [input.companyKey, now - DUPLICATE_WINDOW, now, existing?.id ?? 0]);
    return match ? {
      id: match.id, url: match.url, day: dayFor(Number(match.created_at)), addedBy: match.added_by,
      reason: 'This company was already saved within the last 15 days.',
    } : null;
  };

  const canonicalCategory = async (label, client = db) => {
    const key = keyFor(label);
    let category = await categoryByKey(key, client);
    if (!category) {
      await addCategoryRow(label, client);
      category = await categoryByKey(key, client);
    }
    return category.label;
  };

  const insertLink = async (input, scan, owner, now, client = db) => {
    const q = helpers(client);
    const row = await q.one(`
      INSERT INTO links (url, url_key, company, company_key, category, title, tags,
                         scan_status, scan_message, added_by, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
      RETURNING *
    `, [input.url, input.urlKey, input.company, input.companyKey, await canonicalCategory(input.category, client),
      scan.title, JSON.stringify(scan.tags), scan.status, scan.message, owner, now]);
    return entry(row, dayFor);
  };

  const editLink = async (existing, input, scan, owner, now, client = db) => {
    const category = await canonicalCategory(input.category, client);
    const tags = JSON.stringify(scan.tags);
    const existingTags = JSON.stringify(tagsOf(existing));
    if (existing.url === input.url && existing.company === input.company && existing.category === category
      && existing.title === scan.title && existingTags === tags && existing.scan_status === scan.status
      && existing.scan_message === scan.message) return entry(existing, dayFor);
    const updated = await helpers(client).one(`
      UPDATE links SET url = $1, url_key = $2, company = $3, company_key = $4, category = $5,
        title = $6, tags = $7::jsonb, scan_status = $8, scan_message = $9, edited_at = $10, edited_by = $11,
        needs_review = TRUE, version = version + 1 WHERE id = $12 RETURNING *
    `, [input.url, input.urlKey, input.company, input.companyKey, category,
      scan.title, tags, scan.status, scan.message, now, owner, existing.id]);
    return entry(updated, dayFor);
  };

  const teamDateParams = (start, end) => [dayStamp(start) - DAY, dayStamp(end) + 2 * DAY, start, end, zone];
  const teamDateRange = 'created_at >= $1 AND created_at < $2 AND team_day(created_at, $5) BETWEEN $3 AND $4';

  const entriesBetween = (start, end) => many(`
    SELECT * FROM links WHERE ${teamDateRange}
    ORDER BY created_at DESC, id DESC
  `, teamDateParams(start, end));

  return {
    timeZone: zone, dayFor,
    async addUser(username, name, password, role = null, email = null) {
      if (role !== null && !ROLES.includes(role)) throw new Error('Choose admin, scrapper, or bidder.');
      return db.transaction((tx) => writeUser(tx, username, name, password, role, email));
    },
    async seedDemoUsers(accounts, password) {
      await db.transaction(async (tx) => {
        const marker = await helpers(tx).run(
          "INSERT INTO settings (key, value) VALUES ('demo_accounts_seeded', '1') ON CONFLICT (key) DO NOTHING",
        );
        if (!marker.rowCount) return;
        for (const [username, name, role] of accounts) {
          if (!await userByName(username, tx) || (role === 'admin' && !(await adminCount(tx)).total)) {
            await writeUser(tx, username, name, password, role, null);
          }
        }
      });
    },
    async bootstrapAdmin(identifier, name, password, now) {
      return db.transaction(async (tx) => {
        const email = identifier.includes('@') ? identifier : null;
        const existing = email ? await userByEmail(email, tx) : await userByName(identifier, tx);
        if (existing?.role !== 'admin' && (await adminCount(tx)).total) {
          throw new Error('Use Members to invite new users. This command can only bootstrap the first admin or reset an existing admin.');
        }
        if (email && await activeInviteByEmail(email, now, tx)) throw new Error('An active invitation already uses this email.');
        const username = existing?.username ?? (email ? `invited:${token()}` : identifier);
        return writeUser(tx, username, name, password, 'admin', email);
      });
    },
    insertLink: (...args) => db.transaction((tx) => insertLink(...args, tx)),
    close: () => db.close(),
    userByName: (username) => userByName(username),
    loginUser: (identifier) => (identifier.includes('@') ? userByEmail : userByName)(identifier),
    async members(now) {
      return {
        members: (await many('SELECT * FROM users ORDER BY lower(display_name), id')).map(member),
        invitations: (await many('SELECT * FROM invitations WHERE expires_at > $1 ORDER BY id DESC', [now])).map(publicInvite),
      };
    },
    async bidder(id) {
      const row = await userById(id);
      return row?.role === 'bidder' ? { id: row.id, name: row.display_name } : undefined;
    },
    async issueInvite(email, role, now) {
      return db.transaction(async (tx) => {
        if (await userByEmail(email, tx)) return { memberExists: true };
        if (await activeInviteByEmail(email, now, tx)) return { pending: true };
        await helpers(tx).run('DELETE FROM invitations WHERE expires_at <= $1', [now]);
        const value = token();
        const row = await helpers(tx).one(`
          INSERT INTO invitations (token_hash, email, role, expires_at) VALUES ($1, $2, $3, $4) RETURNING *
        `, [hashToken(value), email, role, now + INVITE_WINDOW]);
        return { value, invitation: publicInvite(row) };
      });
    },
    async revokeInvite(id) {
      return Boolean((await revokeInvite(id)).rowCount);
    },
    async readInvite(value, now) {
      const row = await activeInviteByToken(value, now);
      return row && publicInvite(row);
    },
    async acceptInvite(value, name, salt, hash, now) {
      return db.transaction(async (tx) => {
        const row = await helpers(tx).one(
          'SELECT * FROM invitations WHERE token_hash = $1 AND expires_at > $2 FOR UPDATE',
          [hashToken(value), now],
        );
        if (!row || await userByEmail(row.email, tx)) return undefined;
        const user = await helpers(tx).one(`
          INSERT INTO users (id, username, display_name, salt, password_hash, role, email)
          VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *
        `, [await nextUserId(tx), `invited:${token()}`, name, salt, hash, row.role, row.email]);
        await revokeInvite(row.id, tx);
        return publicUser(user);
      });
    },
    async updateMember(id, version, { name, email, role }, now, keepSession) {
      return db.transaction(async (tx) => {
        const existing = await userById(id, tx);
        if (!existing) return {};
        if (existing.profile_version !== version) return { conflict: true };
        if (existing.role === 'admin' && role !== 'admin' && (await adminCount(tx)).total <= 1) return { lastAdmin: true };
        if (existing.email && !email) return { emailRequired: true };
        const emailOwner = email && await userByEmail(email, tx);
        if (emailOwner && emailOwner.id !== id) return { emailTaken: true };
        if (email !== existing.email && email && await activeInviteByEmail(email, now, tx)) return { pending: true };
        if (existing.display_name === name && existing.email === email && existing.role === role) return { saved: member(existing) };
        const updated = await helpers(tx).one(`
          UPDATE users SET display_name = $1, email = $2, role = $3, profile_version = profile_version + 1
          WHERE id = $4 RETURNING *
        `, [name, email, role, id]);
        if (existing.email !== email || existing.role !== role) {
          await helpers(tx).run('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [id, keepSession ? hashToken(keepSession) : '']);
        }
        return { saved: member(updated) };
      });
    },
    async deleteMember(id, version) {
      return db.transaction(async (tx) => {
        const existing = await userById(id, tx);
        if (!existing) return {};
        if (existing.profile_version !== version) return { conflict: true };
        if (existing.role === 'admin' && (await adminCount(tx)).total <= 1) return { lastAdmin: true };
        await helpers(tx).run('DELETE FROM users WHERE id = $1', [id]);
        return { deleted: true };
      });
    },
    async getLink(id) {
      const row = await linkById(id);
      return row && entry(row, dayFor);
    },
    async urlsForDay(day, { validOnly }) {
      const rows = await many(`
        SELECT url FROM links WHERE ${teamDateRange}${validOnly ? " AND status = 'valid'" : ''}
        ORDER BY created_at DESC, id DESC
      `, teamDateParams(day, day));
      return rows.map(({ url }) => url);
    },
    async hasLinks() {
      return Boolean(await one('SELECT 1 FROM links LIMIT 1'));
    },
    publicUser,
    async newSession(user, now) {
      const value = token();
      await run('DELETE FROM sessions WHERE expires_at <= $1', [now]);
      await run('INSERT INTO sessions VALUES ($1, $2, $3)', [hashToken(value), user.id, now + SESSION_WINDOW]);
      return { value, maxAge: SESSION_WINDOW };
    },
    async session(value, now) {
      if (!/^[\w-]{43}$/u.test(value ?? '')) return undefined;
      return publicUser(await one(`
        SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.expires_at > $2
      `, [hashToken(value), now]));
    },
    async endSession(value) {
      if (value) await run('DELETE FROM sessions WHERE id = $1', [hashToken(value)]);
    },
    async rules() {
      return asJson((await one("SELECT value FROM settings WHERE key = 'rules'")).value);
    },
    async setRules(rules) {
      await run("UPDATE settings SET value = $1 WHERE key = 'rules'", [JSON.stringify(rules)]);
    },
    duplicate,
    async createReview(user, input, scan, now) {
      const id = token();
      const payload = { ...input };
      if (payload.category && payload.categoryId == null) {
        payload.categoryId = (await categoryByKey(keyFor(payload.category)))?.id ?? null;
      }
      await run('DELETE FROM reviews WHERE expires_at <= $1', [now]);
      await run('INSERT INTO reviews VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)', [
        id, user.id, JSON.stringify(payload), JSON.stringify(scan), now + REVIEW_WINDOW,
      ]);
      return id;
    },
    async saveReview(user, id, acknowledged, now, fields = {}, editId = null) {
      return db.transaction(async (tx) => {
        const q = helpers(tx);
        const row = await q.one('SELECT * FROM reviews WHERE id = $1 AND user_id = $2 AND expires_at > $3 FOR UPDATE',
          [id, user.id, now]);
        if (!row) return { expired: true };
        const input = asJson(row.input);
        if ((input.linkId ?? null) !== editId) return { expired: true };
        const existing = editId ? await linkById(editId, tx) : null;
        if (editId && (!existing || existing.version !== input.expectedVersion)) return { conflict: true };
        if (fields.company !== undefined) {
          input.company = text(fields.company, 'Company', 100);
          input.companyKey = keyFor(input.company);
        } else if (!input.company) {
          throw new InputError('Company is required.');
        }
        if (fields.category !== undefined) {
          input.category = text(fields.category, 'Category', 60);
          input.categoryId = (await categoryByKey(keyFor(input.category), tx))?.id ?? null;
        } else if (!input.category) {
          throw new InputError('Category is required.');
        }
        if (input.categoryId) {
          const currentCategory = await categoryById(input.categoryId, tx);
          if (!currentCategory) return { categoryRemoved: true };
          input.category = currentCategory.label;
        }
        const match = await duplicate(input, now, existing, tx);
        if (match) return { duplicate: match };
        const scan = asJson(row.scan);
        const title = text(fields.title === undefined ? scan.title : fields.title, 'Position title', 180);
        const saved = existing ? await editLink(existing, input, { ...scan, title }, user.name, now, tx)
          : await insertLink(input, { ...scan, title }, user.name, now, tx);
        await q.run('DELETE FROM reviews WHERE id = $1', [id]);
        return { saved };
      });
    },
    async updateTitle(id, title, previousTitle, owner, now) {
      return db.transaction(async (tx) => {
        const existing = await linkById(id, tx);
        if (!existing) return {};
        if (existing.title === title) return { saved: entry(existing, dayFor) };
        if (existing.title !== previousTitle) return { conflict: true };
        const saved = await helpers(tx).one(`
          UPDATE links SET title = $1, edited_at = $2, edited_by = $3, needs_review = TRUE,
            version = version + 1 WHERE id = $4 RETURNING *
        `, [title, now, owner, id]);
        return { saved: entry(saved, dayFor) };
      });
    },
    async updateStatus(id, version, status, note, owner, now) {
      return db.transaction(async (tx) => {
        const existing = await linkById(id, tx);
        if (!existing) return {};
        if (existing.version !== version) return { conflict: true };
        const saved = await helpers(tx).one(`
          UPDATE links SET status = $1, status_note = $2, needs_review = FALSE, reviewed_at = $3,
            reviewed_by = $4, version = version + 1 WHERE id = $5 RETURNING *
        `, [status, note, now, owner, id]);
        return { saved: entry(saved, dayFor) };
      });
    },
    categoryFor: (label) => categoryByKey(keyFor(label)),
    async categories() {
      return many(`
        WITH totals AS (SELECT normalized(category) AS label_key, count(*)::int AS total FROM links GROUP BY 1)
        SELECT c.id, c.label, coalesce(t.total, 0) AS "linkCount"
        FROM categories c LEFT JOIN totals t USING (label_key) ORDER BY c.id
      `);
    },
    async createCategory(label) {
      const result = await addCategoryRow(label);
      return result.rowCount ? { category: { id: result.rows[0].id, label, linkCount: 0 } } : { exists: true };
    },
    async renameCategory(id, previousLabel, label) {
      return db.transaction(async (tx) => {
        const category = await categoryById(id, tx);
        if (!category) return {};
        if (category.label !== previousLabel && category.label !== label) return { conflict: true };
        const key = keyFor(label);
        const other = await categoryByKey(key, tx);
        if (other && other.id !== id) return { exists: true };
        if (category.label !== label) {
          await helpers(tx).run('UPDATE categories SET label = $1, label_key = $2 WHERE id = $3', [label, key, id]);
          await changeLinkCategory(label, category.label_key, tx);
        }
        return { category: { id, label, linkCount: (await categorySize(key, tx)).total } };
      });
    },
    async removeCategory(id, previousLabel, moveTo) {
      return db.transaction(async (tx) => {
        const category = await categoryById(id, tx);
        if (!category) return { removed: true };
        if (category.label !== previousLabel) return { conflict: true };
        const destination = moveTo && await categoryById(moveTo, tx);
        if (moveTo && (!destination || destination.id === id)) return { invalidDestination: true };
        const { total } = await categorySize(category.label_key, tx);
        if (total && !destination) return { needsDestination: true };
        if (total) await changeLinkCategory(destination.label, category.label_key, tx);
        await helpers(tx).run('DELETE FROM categories WHERE id = $1', [id]);
        return { removed: true, moved: total };
      });
    },
    async filters() {
      const categories = (await many('SELECT label FROM categories ORDER BY id')).map(({ label }) => label);
      const tags = (await many(`
        SELECT min(j.value) AS label FROM links l, jsonb_array_elements_text(l.tags) AS j(value)
        GROUP BY normalized(j.value) ORDER BY normalized(j.value)
      `)).map(({ label }) => label);
      return { categories, tags };
    },
    async getApplicationStatus(bidderId, linkId) {
      if (!await linkById(linkId)) return null;
      return (await one(
        'SELECT status FROM applications WHERE bidder_id = $1 AND link_id = $2',
        [bidderId, linkId],
      ))?.status ?? 'not_applied';
    },
    async setApplicationStatus(bidderId, linkId, status) {
      return db.transaction(async (tx) => {
        if (!await linkById(linkId, tx)) return { missing: true };
        const previous = (await helpers(tx).one(
          'SELECT status FROM applications WHERE bidder_id = $1 AND link_id = $2',
          [bidderId, linkId],
        ))?.status ?? 'not_applied';
        if (status === 'not_applied') {
          await helpers(tx).run('DELETE FROM applications WHERE bidder_id = $1 AND link_id = $2', [bidderId, linkId]);
        } else {
          await helpers(tx).run(`
            INSERT INTO applications (bidder_id, link_id, status) VALUES ($1, $2, $3)
            ON CONFLICT (bidder_id, link_id) DO UPDATE SET status = excluded.status
          `, [bidderId, linkId, status]);
        }
        return { previous, status };
      });
    },
    async saveApplicationSnapshot({
      bidderId, linkId, content, message = '', fromStatus, toStatus, capturedAt, capturedBy,
    }) {
      const row = await one(`
        INSERT INTO application_snapshots
          (bidder_id, link_id, content, message, from_status, to_status, captured_at, captured_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id, captured_at, captured_by, from_status, to_status, message
      `, [bidderId, linkId, content, message, fromStatus, toStatus, capturedAt, capturedBy]);
      return {
        id: row.id,
        capturedAt: new Date(Number(row.captured_at)).toISOString(),
        capturedBy: row.captured_by,
        fromStatus: row.from_status,
        toStatus: row.to_status,
        message: row.message,
      };
    },
    async getApplicationSnapshot(bidderId, linkId) {
      const row = await one(`
        SELECT content, message, from_status, to_status, captured_at, captured_by
        FROM application_snapshots
        WHERE bidder_id = $1 AND link_id = $2
        ORDER BY captured_at DESC, id DESC LIMIT 1
      `, [bidderId, linkId]);
      if (!row) return null;
      return {
        content: row.content,
        message: row.message,
        fromStatus: row.from_status,
        toStatus: row.to_status,
        capturedAt: new Date(Number(row.captured_at)).toISOString(),
        capturedBy: row.captured_by,
      };
    },
    async list({ query, category, tag, day, from, to, review, page, size, bidderId }) {
      const clauses = [];
      const params = [];
      const add = (value) => {
        params.push(value);
        return `$${params.length}`;
      };
      if (query) {
        const needle = add(keyFor(query));
        clauses.push(`(position(${needle} in company_key) > 0 OR position(${needle} in normalized(title)) > 0
          OR position(${needle} in normalized(url)) > 0 OR position(${needle} in normalized(category)) > 0
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(links.tags) AS tag_value
            WHERE position(${needle} in normalized(tag_value)) > 0
          ))`);
      }
      if (category) { clauses.push(`normalized(category) = ${add(keyFor(category))}`); }
      if (tag) {
        clauses.push(`EXISTS (SELECT 1 FROM jsonb_array_elements_text(links.tags) AS tag_value WHERE normalized(tag_value) = ${add(keyFor(tag))})`);
      }
      if (review === 'edited') clauses.push('needs_review = TRUE');
      if (review === 'invalid') clauses.push("status = 'invalid'");
      if (day || (from && to)) {
        const start = day || from;
        const end = day || to;
        const [rangeStart, rangeEnd, startDay, endDay, tz] = teamDateParams(start, end);
        clauses.push(`created_at >= ${add(rangeStart)} AND created_at < ${add(rangeEnd)}
          AND team_day(created_at, ${add(tz)}) BETWEEN ${add(startDay)} AND ${add(endDay)}`);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const countParams = [...params];
      let applicationField = '';
      if (bidderId) {
        const bidder = add(bidderId);
        const snapshotBidder = add(bidderId);
        applicationField = `, coalesce((SELECT status FROM applications
          WHERE bidder_id = ${bidder} AND link_id = links.id), 'not_applied') AS application_status,
          EXISTS(SELECT 1 FROM application_snapshots WHERE bidder_id = ${snapshotBidder} AND link_id = links.id)
            AS has_application_snapshot`;
      }
      const ordered = `SELECT links.*${applicationField} FROM links ${where} ORDER BY ${review === 'edited' ? 'edited_at' : 'created_at'} DESC, id DESC`;
      if (size === null) {
        const items = (await many(ordered, params)).map((row) => entry(row, dayFor));
        return { items, total: items.length, page: 1, size: null };
      }
      const { total } = await one(`SELECT count(*)::int AS total FROM links ${where}`, countParams);
      const items = (await many(`${ordered} LIMIT ${add(size)} OFFSET ${add((page - 1) * size)}`, params))
        .map((row) => entry(row, dayFor));
      return { items, total, page, size };
    },
    async week(anchor, now) {
      const today = dayFor(now);
      const start = startOfWeek(anchor || today);
      const end = shiftDay(start, 6);
      const rows = await entriesBetween(start, end);
      const previousStart = shiftDay(start, -7);
      const previousEnd = shiftDay(start, -1);
      const prior = (await entriesBetween(previousStart, previousEnd)).length;
      const days = Array.from({ length: 7 }, (_, index) => ({ day: shiftDay(start, index), count: 0 }));
      const dayIndex = new Map(days.map((day) => [day.day, day]));
      const companies = new Set();
      const tagIndex = new Map();
      let tagged = 0;
      for (const row of rows) {
        dayIndex.get(dayFor(Number(row.created_at))).count++;
        companies.add(row.company_key);
        const tags = tagsOf(row);
        if (tags.length) tagged++;
        for (const label of tags) {
          const key = keyFor(label);
          if (!tagIndex.has(key)) tagIndex.set(key, { label, count: 0 });
          tagIndex.get(key).count++;
        }
      }
      const topTags = [...tagIndex.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
      return {
        start, end, today, timeZone: zone, days, total: rows.length, companies: companies.size, tagged, prior,
        topTags: topTags.slice(0, 5), recent: rows.slice(0, 5).map((row) => entry(row, dayFor)),
      };
    },
    ping: () => one('SELECT 1 AS ok'),
  };
}
