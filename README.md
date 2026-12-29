# Daily Link Tracker

A shared web workspace for saving links by company and category, spotting duplicates, and reviewing the week's activity. Named team accounts share one history and one set of tag rules.

The production layout is:

- **Frontend** on [Vercel](https://vercel.com)
- **Backend API** on [Render](https://render.com)
- **PostgreSQL** on [Supabase](https://supabase.com)

## Try it locally

Install Node.js 20 or newer, then run:

```sh
npm ci
npm run demo
```

Open the Vite URL printed in the terminal (usually [http://127.0.0.1:5173](http://127.0.0.1:5173)), then choose an Admin, Scrapper, or Bidder demo account on the sign-in page. Demo mode uses `data/demo-pg`, separate from your team's database. In the demo, **Members → Create demo invite** gives you a local preview link without sending email.

## Start a real workspace locally

1. Copy `.env.example` to `.env`. Set `TEAM_TIME_ZONE` to the team's IANA time zone, such as `America/Los_Angeles` or `Europe/London`.
2. Optionally set `DATABASE_URL` to a PostgreSQL database. Without it, local runs use `data/pg`.
3. Run `npm run user -- admin@example.com "Jordan Lee"` with your admin email. The command creates the first admin or resets an existing admin's password and signs out their sessions; it prints a generated password. For an existing admin account without email, use its existing username. Existing accounts keep their roles and can still sign in with their usernames.
4. Configure `PUBLIC_APP_URL` (the workspace address used in invitation emails), `MAIL_FROM`, `SMTP_HOST`, and the SMTP settings described in `.env.example`. The default is port 587 with STARTTLS. Use your mail provider's sender address and credentials. Without SMTP configuration, sign-in works for existing accounts, but the app cannot send invitations.
5. Run `npm run dev`. The API listens on port 3000 and Vite proxies `/api` to it. Sign in at the Vite URL. Add teammates via **Members → Send invite**; there is no public registration.

On Windows PowerShell, use `npm.cmd` if your execution policy blocks `npm.ps1`.

## Deploy

### 1. Supabase database

1. Create a Supabase project.
2. Copy the PostgreSQL URI from **Project Settings → Database**. Prefer the **direct** connection or the **session** pooler on port `5432`. The transaction pooler on port `6543` is a poor fit for this long-running API.
3. Keep that URI as `DATABASE_URL`. The API creates tables on startup.

### 2. Render backend

1. Create a Render **Web Service** from this repository, or apply `render.yaml`.
2. Build command: `npm ci`
3. Start command: `npm start`
4. Health check path: `/health`
5. Set environment variables:
   - `DATABASE_URL` — the Supabase URI
   - `NODE_ENV=production`
   - `HOST=0.0.0.0`
   - `TRUST_PROXY=1`
   - `COOKIE_SECURE=1`
   - `TEAM_TIME_ZONE` — the team's IANA time zone
   - `FRONTEND_URL` and `PUBLIC_APP_URL` — the Vercel site URL, such as `https://your-app.vercel.app`
   - SMTP settings if invitations should send email
6. After the first deploy, create the admin from your machine with the same `DATABASE_URL`:

```sh
npm run user -- admin@example.com "Jordan Lee"
```

Render provides `PORT` automatically.

If the browser will call the Render URL directly, also set `COOKIE_SAMESITE=none`. Prefer the Vercel rewrite below so the session cookie stays first-party.

### 3. Vercel frontend

1. Import the same repository into Vercel.
2. Framework preset: Vite. Build command: `npm run build`. Output directory: `dist`.
3. Recommended: proxy API calls through Vercel so cookies stay on the frontend origin. After you know the Render URL, add this rewrite **above** the SPA fallback in `vercel.json`:

```json
{
  "rewrites": [
    { "source": "/api/:path*", "destination": "https://your-api.onrender.com/api/:path*" },
    { "source": "/((?!assets/).*)", "destination": "/index.html" }
  ]
}
```

Leave `VITE_API_URL` empty in that setup.

4. Alternative: set Vercel env `VITE_API_URL=https://your-api.onrender.com` and set Render `COOKIE_SAMESITE=none`. Browsers may treat that session cookie as third-party unless the frontend and API share a parent domain.

Invitation emails use `PUBLIC_APP_URL`, which should be the Vercel address.

## How it works

- **Dashboard** opens to the weekly overview. It covers Monday through Sunday in the team's time zone. Use the arrows to browse previous weeks, click a day's bar to open that date in **Daily links**, or click a top tag to view matches from that week.
- **Daily links** starts on today's date. Use the date picker or day arrows and a category tab to see each entry's position title, company, tags, and any review badges.
- In **Link history**, set a start and end date and choose **Apply dates** to list every matching link in that inclusive period. Search and category or tag filters still apply. Use **All dates** to clear the period.
- Use **Categories** to add or rename a category. If you remove a category with saved links, choose another category to move them to. No links are deleted.
- **Admins and scrappers** can add links at the top of **Daily links**. Enter a web address, company, and category, then choose **Check link** and confirm the position title before saving. If the title isn't found, enter it manually. Use the pencil beside an existing link to edit it. New entries are dated at save time, even when you're browsing a different date; editing preserves the original date.
- New links start valid. Only **admins** can change validity. Invalid links stand out in the lists, and edits appear in **Link review → Needs recheck** without changing the last validity decision. The next admin review clears the recheck flag. Admins can also browse **Invalid** or **All links** and record a reason with a validity decision.
- Only **admins** can see **Members**, send or revoke invitations, and edit names, email addresses, and roles. Recipients create their password using a single-use link valid for seven days. Changing another member’s email or role signs out their existing sessions. Deleting a member ends their sessions and removes their application statuses, but keeps shared links. The last admin cannot be deleted.
- **Bidders** cannot edit shared links. They can set their own **Application Status** in **Daily links** and **Link history**: Not Applied (default), Applied, Interviewing, or Offer. Admins can select a bidder’s name in **Members** to view that person’s statuses by date and category. This view is read-only. In **Daily links**, choose **Export URLs → Copy URLs** to get the selected date's valid URLs, one per line across all categories. Admins can also export the selected date, including invalid links; scrappers do not have export access.
- The duplicate check uses a rolling 15-day window and a case-insensitive company name. It ignores common tracking parameters, URL fragments, and a final slash for matching, but preserves the saved address. A warning identifies when and by whom the previous link was saved. **Save anyway** deliberately logs it as a new entry.
- Public HTML and plain-text pages are scanned for case-insensitive keyword matches. The workspace starts with rules for Hybrid, Public Trust, In Person, Remote, On Site, and Security Clearance. Rules can be changed for future scans without changing tags on older entries. If a site blocks scanning, requires sign-in or JavaScript rendering, or returns an unsupported file, the link can still be saved; tags might be missing.

Run `npm test` for domain and API checks.
