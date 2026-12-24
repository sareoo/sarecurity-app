<p align="center">
  <img src="public/icons/icon-classic-512.png" alt="Sarecurity logo" width="128" height="128">
</p>

<h1 align="center">Sarecurity</h1>

<p align="center">A self-hosted cyber security news reader for teams, in the style of Feedly or Inoreader, with built-in AI analysis from the provider of your choice: OpenAI, Anthropic, Gemini, Azure, local models and more.</p>

<p align="center">
  <a href="#install">Install</a> | <a href="#docker">Docker</a> | <a href="#sharing-with-your-team">Team setup</a> | <a href="#security">Security</a> | <a href="#android-app">Android app</a>
</p>

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/desktop-dark.png" alt="Article list and reader in the dark theme"></td>
    <td width="50%"><img src="docs/screenshots/desktop-cards-light.png" alt="Article cards in the light theme"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/dashboard-dark.png" alt="Dashboard with activity charts and source statistics"></td>
    <td width="50%" align="center"><img src="docs/screenshots/mobile-dark.png" alt="Mobile article list layout" width="260"></td>
  </tr>
</table>

Screenshots show a demo workspace with sample headlines and placeholder thumbnails.

## Features

**Sources**
- 25+ built-in security feeds: News, Blogs, Advisories (CISA, NCSC UK, SANS ISC) and Threat Intel.
- News-search feeds from Google News or Bing News, in 20 languages and regions.
- **Discover new RSS feeds from the search bar**: type a site name, topic or feed URL to see matching feeds and subscribe with one click (built-in catalogue plus public Feedly search).
- Custom RSS/Atom feeds. You can paste a website address and its feed is found automatically.
- Password-protected feeds (HTTP Basic).
- Social and video: Bluesky, Mastodon, Reddit and YouTube channels (videos play inline).
- **Monitor page** for sites without RSS. It creates an article whenever the page's text changes, showing the lines added and removed, optionally limited to lines containing a word.
- **Web feed builder**: for sites without RSS where you want a normal list of articles. Load a page in the preview, click the element that repeats for each item (an article card, list row or headline) - repeating siblings are selected automatically - and see a live preview of the feed with each item's title, link, summary, image and date before creating it. You can also switch to **Area changes** to watch just one selected part of a page and get an article whenever its text changes. Open it from the **Web feed builder** tab in Add, the link under the RSS / Website tab, the blank-workspace shortcuts, or the quick-add button. Selectors are stored with the feed and re-checked on every refresh.
- **Save page**: keeps a clean, readable copy of any web page. A bookmarklet is included.
- **Share to Sarecurity**: once installed as an app (or added to the Home Screen), Sarecurity appears in the Android/iOS/Chrome share sheet. Share a link to open the **Share to Sarecurity** sheet and choose **Save page**, **Add feed**, **Analyze with AI** (saves the page and runs AI analysis on it) or **Open link**. The web manifest declares a `share_target` (`GET /share?url=&title=&text=`); signed-out visitors sign in first and return to the shared link. The Android APK has supported the same share sheet since version 1.4.0.
- Bulk add RSS feed URLs: paste a list or upload TXT/CSV/OPML, then optionally file the new feeds (and any already-subscribed feeds in the list) into an existing folder or a new folder. OPML import and export.
- New members start with a **blank workspace** and a guided first-run **tutorial** (reopen it anytime from the profile menu or Settings → General). Add sources from the blank-state shortcuts, the built-in cyber source catalogue, or bulk URL import.

**Reading and organising**
- Resizable panes: drag the edges and double-click to reset. Collapsible sidebar (`[`), three list densities, thumbnails on or off, adjustable reader text size and width.
- Load the full article from the website (Readability), stored once loaded. Feeds can be set to always load it.
- Folders, tags, Read later, starring and per-article notes. Notes are searchable and included in AI reports.
- Bulk actions: select rows with the checkboxes (shift-click selects a range), then mark read or unread, star, save for later, tag, hide or create an AI report.
- **Rules**: when text contains X, then tag, star, save for later, mark read, alert or hide.
- **Filters**: mute words and remove duplicate stories. Anything hidden can be reviewed in *Filtered out*.
- **Spotlights**: highlight chosen terms in colour.
- Sort by newest, oldest or priority (severity, alerts and stars first).
- **Saved searches as smart views**: save the current search, unread/all filter, sort, feed, folder, tag, alert or starred/read-later view with **Save search** (or `+` next to *Saved searches* in the sidebar) and it appears as a sidebar item under *Saved searches*. Click it to re-apply the saved search and filters; it queries live, so new articles show up as feeds refresh. Right-click a saved search (or use its ⋯ button) to rename or delete it. Saved per person in `settings.savedSearches` (`id`, `name`, `view`, `target`, `q`, `unread`, `sort`) and deep-linked with `#saved/<id>`.
- **Command palette**: press `Ctrl+K` (or `⌘K` on macOS), or use the search icon in the top bar, to jump to any view, saved search, dashboard, folder, feed, article, action or setting. Type to filter commands and search articles at the same time (`↑`/`↓` to move, `Enter` to open, `Esc` to close). Run actions such as Refresh all feeds, Generate headlines, AI briefing, Add feed, Save current search, New alert, Mark all in view read or open any Settings tab.
- Text-to-speech, using the browser's voices.
- Dashboard with statistics.
- **Custom dashboards**: build named dashboards from tiles for folders, feeds, alerts, CVE views (all, critical, high, KEV, ransomware-linked, new this week) and custom charts (articles or alerts per day over 30 days, articles by source, unread by feed or folder, matches by alert, CVEs by severity, AI severity, tags and top mentions, shown as bars, a line or a donut). Tiles snap to a responsive 12-column grid (6 columns on tablets, one on phones); in edit mode drag a tile by its handle (or focus the handle and use the arrow keys) to rearrange it, drag the right side, bottom side or corner handles to resize it to any width from 2-12 columns and any height from 1-6 rows (arrow keys also resize a focused handle; touch dragging works on phones), or use the width and height selects. Each tile shows its unread/total counts and, when tall enough, the latest articles or CVEs for one-click navigation; chart tiles open the matching view. Dashboards are personal settings, saved automatically, with the classic Overview kept as its own tab.
- 24 colour themes, from light and dark palettes (including **Nord**, **Sage**, **Lavender** and **Sky**) to bold accents like **Crimson**, **Solar** (a light theme with Palo Alto orange), **Catalonian** (senyera gold and red, with the same folded newspaper shape as the other icons containing the Sagrada Família), **Falcon** (CrowdStrike red), **New Black** (near-black and orange), true-black **AMOLED**, **Buzz** (yellow on very dark grey) and **England** (white and red, with an inverted white folded newspaper icon with red text blocks, a larger borderless red St George's cross (1/4 of the icon) and the foreground page tick), plus a festive **Christmas** theme (evergreen, cranberry red and gold, with subtle string lights and snowfall) and a **Birthday** theme (violet with balloons and a light scattering of falling confetti), **self-hosted default fonts** for the interface, article text, headings and code/IOCs (defaults: **Lexend** for the interface and article text, **Arvo** for headings, **Google Sans Code** for code/IOCs; bundled in `public/fonts/`, preloaded and cached by the service worker so they load fast and offline without any external request), optional **Google Fonts** families if you type a custom one, and custom CSS. Each colour theme also switches the browser-tab favicon to the Sarecurity book in that theme's colours (the Catalonian theme uses the folded newspaper shape with the Sagrada Família inside and England uses an inverted white folded newspaper with red text blocks, a red mini St George's cross and the foreground page tick), the same set is available as transparent installable web app icons, and the Android app offers the same set as selectable launcher icons. The Christmas icon uses the gold brand colour from the top-left logo.
- Seasonal themes: add an optional birthday (month and day only, never the year) in Settings → General and the Birthday theme switches on automatically for that day only, greeting you by your display name. Each December, if you are not already using it, the app prompts once to switch to the Christmas theme.

**Alerts**
- Email: instant keyword or rule alerts, a daily or weekly digest, or both, over any SMTP server. Customise the digest's subject, heading, intro, footer, accent colour, article limit and the details shown on each article, with a live preview. AI briefings are sent as email-safe HTML (headings, lists, bold, links, tables and code styled inline), so recipients do not need a Markdown-capable client. An optional Article intelligence section can also group related stories into combined AI headlines and summaries.
- Web Push notifications on phones and computers, even when Sarecurity is closed. Turn it on per browser or device in Settings → Notifications and send a test notification.
- Desktop notifications while the app is open.

**CVE tracker (optional, on by default)**
- Dedicated **CVE tracker** section listing recent vulnerabilities from NVD combined with CISA's Known Exploited Vulnerabilities (KEV) catalogue. Filter by severity, KEV-only, ransomware-linked, vendor, weakness (CWE) or free-text search, and sort by newest, severity or exploited first.
- Each CVE opens in the reader pane with description, CVSS score and vector, weaknesses, affected products and vendors, references, CISA KEV date added, remediation due date, required action, known ransomware use and KEV notes.
- **CVE dashboard**: totals for tracked CVEs, actively exploited (KEV), ransomware-linked, critical/high and recent additions, a 12-month CISA KEV additions chart, a grouped bar chart of Low/Medium/High/Critical CVEs published in the last 30 days by source (NVD and CISA KEV), severity mix, top vendors, products and weaknesses, data-source status and lists of recent KEV and critical/high CVEs. Click any tile or bar to jump to the matching filtered list.
- Data is cached on the server in `data/cve-cache.json` for 6 hours, refreshed automatically when stale or on demand with **Refresh**. A failed source keeps its last good data.
- Turn the section off in Settings → General to hide it from the sidebar and stop AI from using CVE data.

**AI (any provider: cloud, Azure or local)**
- Article analysis: summary, severity, CVEs, threat actors, IOCs, recommended actions, mentions (companies, products, people and places) and suggested tags.
- Ask questions about an article, with presets.
- Translate an article into 18 languages.
- AI briefing for the current view, with a generic default prompt that each person can customise for their own briefings and digest emails, and intelligence reports from selected articles. Briefing controls include scope (view, all feeds, alerts, starred, read later), a window from one hour to 365 days (presets or custom hours/days/weeks), maximum articles, unread-only, briefing style (standard, executive, technical, threat intelligence or actions first) and length (concise, standard or detailed). Choices are remembered per account, and style and length also shape AI digest briefings.
- **Article intelligence**: a dedicated section that draws from All articles, groups similar articles locally (by shared terms, CVEs and alert matches), and asks AI for one combined headline and short summary per story, weaving in the alert names the coverage triggered. Each story card shows its alert badges and summary, while its source articles stay hidden until you press **Show N source articles** (each story expands and collapses independently; the open state is kept when you open an article and press Back). Click any source article to open it in the reader, and Back returns to the story list. Results are cached per workspace with the model and provider that generated them, highlight how many new articles arrived since (so you can regenerate), and use **Generate headlines** / **Regenerate headlines**. It respects AI enablement, the chosen provider, shared credits and member daily limits. Automatic headlines can run on a schedule from **Settings → AI → Article intelligence — automatic headlines**: turn on **Run automatic headlines on a schedule**, pick every 6 or 12 hours, daily, every 2 days, weekly or a custom interval from 1 to 720 hours, and set the time of day the run happens (server local time, default 08:00). The settings box shows the next and last run times, and the Article intelligence page shows the active schedule in its status line. Scheduled runs reuse the team AI connection, count against the workspace's daily AI allowance under the `intelligence-auto` usage kind, and retry later (about every 15 minutes) if AI is unavailable or a run fails. Settings are stored per person in `settings.intelSchedule` (`enabled`, `frequency`, `customHours`, `time`) and exposed by `GET /api/intelligence` (`schedule.nextRunAt`, `lastAutoAt`). Manual regeneration is `POST /api/intelligence/generate`. The same combined headlines can optionally be included in digest emails (see Email alerts & digests). While AI is generating, AI buttons show a translucent theme-coloured gradient sweep and loading messages shimmer; when generation finishes successfully a small cartoon pop of straight lines bursts from the button (disabled when the system asks for reduced motion).
- **AI CVE triage briefing**: generate a prioritised Markdown briefing from the CVE tracker (priority mix, actively exploited KEV, ransomware-linked, critical/high, current filters or a single CVE) with the same style and length options.
- **CVE-aware AI**: when the CVE tracker is enabled, article analysis, article Q&A, AI briefings, reports and digest briefings automatically receive matching tracker details (severity, CVSS, CISA KEV status and due date, required action, ransomware use) for any CVE IDs mentioned in your articles. Nothing is added for CVEs that are not in the tracker, and the tracker is never queried if the model does not need it.

## Install

The install scripts install Node.js if it's missing or too old (Sarecurity needs **22.22.2+, 24.15+ or 26+**), then the npm packages.

**Windows** (PowerShell 5.1 or 7):

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1            # install only
.\install.ps1 -Start                                                # install, then run
.\install.ps1 -Service -BindHost 0.0.0.0 -AppPassword 'Strong-Pass' # auto-start as a scheduled task
```

**Windows one-line install from GitHub:**

```powershell
irm "https://raw.githubusercontent.com/sareoo/sarecurity-app/main/install.ps1" | iex
```

This downloads the repository archive into `%LOCALAPPDATA%\Programs\Sarecurity`, keeps any existing `data\` folder, installs Node.js if needed, installs the npm packages and starts Sarecurity. Use `$b='branch'` before the command if your default branch is not `main`; set `$env:SARECURITY_INSTALL_DIR` to choose a different install folder. For an auto-start scheduled task instead, run the downloaded `install.ps1 -Service` afterwards.

Node.js comes from winget, then Chocolatey (when run as admin), then a portable, checksum-verified copy from nodejs.org. The portable copy needs no admin rights. Use `-PortableNode` to go straight to the portable copy and `-DryRun` to preview.

**Linux / macOS** (bash):

```bash
bash install.sh                 # install only
bash install.sh --start         # install, then run
bash install.sh --service --host 0.0.0.0 --password 'Strong-Pass'   # systemd service
```

It installs the official, checksum-verified Node.js build into `/usr/local`, or into `~/.local` when you have no sudo. Alpine uses `apk`. Basic tools (curl, tar and so on) come from apt, dnf, yum, zypper, pacman, apk or brew. Run it as your normal user; it uses sudo only when it needs to. Use `--dry-run` to preview.

No compilers or build tools are needed: none of the dependencies are native add-ons. The machine needs internet access to nodejs.org and the npm registry during install.

### Upgrading

Copy the new files over the old install, keeping the `data/` folder, and run the same script again. It will:

1. back up `db.json`, `system.json` and every team member's workspace to `data/backups/backup-<date-time>/` (the 10 newest are kept)
2. stop the background task or service, if one exists
3. reinstall the exact package versions from `package-lock.json` (`npm ci`)
4. restart the task or service and check that it's listening again

Settings and data from older versions are migrated automatically on first start.

### What to back up

Everything that matters lives in `data/`:

| Path | Contains |
|---|---|
| `data/system.json` | team-wide settings (app name, AI provider and keys, SMTP server), team members, sign-in settings, active sessions and AI usage counters |
| `data/db.json` | the owner's workspace: feeds, articles, alerts, notes and personal settings |
| `data/users/<id>/db.json` | each team member's own workspace |
| `data/rate-limits.json` | recent rate-limit counters (sign-in, AI, discovery), kept across restarts |
| `data/branding/` | uploaded logo and favicon |
| `data/backups/` | automatic backups made by the install scripts |

Keep it private: API keys and the SMTP password are stored unencrypted. `.gitignore` already excludes it.

## Run

```
npm start
```

Then open http://localhost:3000.

| Environment variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` to make it reachable from other machines. |
| `TLS_CERT` / `TLS_KEY` | – | PEM certificate and key: serve HTTPS directly. Recommended when sharing with a team. |
| `TRUST_PROXY` | – | Set to `true` (or a hop count) when running behind a reverse proxy such as IIS, nginx or Caddy that terminates HTTPS. Required for passkeys behind a proxy, and so cookies and email links use https (installers: `-TrustProxy` / `--trust-proxy`). The proxy must send `X-Forwarded-Proto`. |
| `APP_USER` / `APP_PASSWORD` | – | An extra shared HTTP Basic password in front of everything (optional) |
| `AUTH_DISABLED` | – | Emergency switch: bypass email sign-in, so everyone is the owner |
| `DATA_DIR` | `./data` | Where all data is stored |
| `NVD_API_KEY` | - | Optional NVD API key for the CVE tracker (higher rate limit when paging through many CVEs) |
| `CVE_TTL_MS` | `21600000` (6 hours) | How long the CVE cache stays fresh before it is refreshed automatically |
| `CVE_NVD_DAYS` | `30` | How many recent days of NVD CVEs to fetch (1–120) |
| `CVE_NVD_URL` / `CVE_KEV_URL` | NVD API 2.0 / CISA KEV JSON | Override the CVE data sources (useful for mirrors or testing) |

## Docker

The repository includes a `Dockerfile`, `.dockerignore` and `docker-compose.yml` to run Sarecurity as a single Node container. The image installs production dependencies only, runs as the non-root `node` user (UID/GID 1000), exposes container port 3000 and includes a healthcheck against `/api/auth/status`. All persistent state lives in `./data`, which is mounted into the container at `/app/data`. By default the container port is published as `127.0.0.1:5000` on the host.

### Requirements

- Docker Engine with Docker Compose (`docker compose`).
- The host `data/` directory must be readable and writable by UID/GID 1000. If needed, run `sudo chown -R 1000:1000 data`.

### Start with Docker Compose

1. Stop any existing Sarecurity process that uses the same `data/` folder or host port 5000, for example `sudo systemctl stop sarecurity.service`.
2. From the project directory, build and start the container:

   ```bash
   docker compose up -d --build
   ```

3. Check the container and logs:

   ```bash
   docker compose ps
   docker compose logs -f app
   ```

4. Open http://localhost:5000. The compose file publishes the app on `127.0.0.1:5000` by default, ready for a reverse proxy such as nginx, Caddy or IIS. To expose it on all interfaces instead, change the port mapping to `0.0.0.0:5000:3000`.

### Data and upgrades

- The compose file bind-mounts `./data` into the container. Existing installations can keep their current `data/` directory in place; settings and workspaces are migrated automatically on first start.
- Never bake `data/` into the image. It is excluded by `.dockerignore` and contains API keys, SMTP credentials, sessions, uploaded branding and every workspace.
- Back up the host `data/` directory regularly.
- Upgrade the app with:

  ```bash
  docker compose build --no-cache
  docker compose up -d
  ```

- Run only one container/replica against a given `data/` directory. Do not run the systemd service and the container against the same data at the same time.

### Configuration

Edit `docker-compose.yml` or place a `.env` file next to it:

- `APP_PORT` changes the published host port (default `5000`). The container always listens on port `3000`.
- `TRUST_PROXY` defaults to `true` inside the compose file for use behind a reverse proxy that terminates HTTPS and sends `X-Forwarded-Proto`. Set `TRUST_PROXY=` (empty) in `.env` only when clients connect directly without a reverse proxy. Passkeys behind a proxy require the proxy to send `X-Forwarded-Proto` and `TRUST_PROXY` to be enabled.
- Uncomment `APP_USER` and `APP_PASSWORD` for an extra HTTP Basic password in front of everything.
- For direct HTTPS from the container, mount the certificate and key read-only and uncomment `TLS_CERT` and `TLS_KEY` in `docker-compose.yml`.

### Recovery and maintenance

If sign-in needs to be disabled from the host:

```bash
docker compose stop app
docker compose run --rm app npm run auth-off
docker compose start app
```

Alternatively, set `AUTH_DISABLED: "1"` in the container environment and restart it, then remove the setting once sign-in is fixed.

Run a one-off command in the container with `docker compose exec app <command>`, or `docker compose run --rm app <command>` while the app is stopped. The container handles `SIGTERM` and flushes pending data before exiting.

## Sharing with your team

Each person gets their own profile: their own feeds, folders, articles, read and starred state, notes, tags, alerts, rules, theme, optional birthday and email-alert preferences. Team-wide settings are shared and only admins can change them: the app name, logo, AI provider and keys, the mail server, and the refresh interval.

**1. Make it reachable.** Run with `HOST=0.0.0.0`, ideally over HTTPS: either set `TLS_CERT`/`TLS_KEY` (installers: `-TlsCert`/`-TlsKey` or `--tls-cert`/`--tls-key`), or put it behind your reverse proxy with `TRUST_PROXY=true` (installers: `-TrustProxy` / `--trust-proxy`, and the proxy must send `X-Forwarded-Proto`). Without HTTPS, sign-in codes and session cookies cross the network unencrypted.

**2. Choose how people sign in.** Turn on either method, or both, in Settings → **Authentication**:

- **Username + password:** no mail server needed. First set your own password in the profile menu → **Account security**.
- **Email link / code:** set up the SMTP server first (Settings → Notifications → **Save & send test email**), because sign-in links are sent through it.
- **Passkey:** once someone has added a passkey in **Account security**, they can sign in from the **Passkey** tab with no password, email code or extra two-factor step.

**3. Switch sign-in on.** In **Authentication**:

- Under **Settings → Notifications → Admin email & app address**, enter your own email (you're the owner and admin) and the address your team will use, e.g. `https://news.example.com`.
- For email sign-in, list the email addresses or whole domains that may sign in with an email link/code (each uses their own account).
- Tick **Require sign-in (turn authentication on)** and click **Save authentication settings**.

You can't lock yourself out. Email sign-in sends you a test email first, password sign-in requires your password to be set, and your current browser stays signed in.

**4. Add people.**

- **Password accounts:** in the Team tab, **Add a person** with a username and a temporary password (**Generate** makes one). They must choose their own password at their first sign-in.
- **Email:** in the Team tab, use **Add & send invite** (available once SMTP is configured); they get a sign-in link and a 6-digit code valid for the link lifetime set in Authentication.

Sessions last **72 hours** (adjustable), then people sign in again. New members start with an **empty workspace and a guided tutorial** by default; under **Settings → Team → New members start with** you can instead choose to give every newly created account (password or email invite) a copy of your feeds, folders and alerts. Built-in cyber sources can still be added in one click from the blank workspace, the catalogue, or Settings → General (**Add default cyber sources**).

### Two-factor authentication: strongly recommended

Everyone can add a second factor in **Account security**:

- **Authenticator app:** scan a QR code with Microsoft Authenticator, Google Authenticator, Authy, 1Password, Bitwarden and similar apps.
- **Passkey:** Windows Hello, Touch ID / Face ID, a phone, or a security key. Passkeys need the app to be opened over HTTPS by its name (not an IP address); `http://localhost` also works. Behind a reverse proxy that terminates HTTPS, set `TRUST_PROXY=true` (installers: `-TrustProxy` / `--trust-proxy`) and have the proxy send `X-Forwarded-Proto`, or set **App address used in emails** to the `https://` address.
- **Recovery codes:** 10 one-time codes are issued with the first factor, for a lost device.

It's optional, but pushed hard:

- After every password sign-in without a second factor, people land on a **"Strongly recommended: protect your account"** page. They can only skip it for now.
- The profile button shows a warning ring until it's done.
- The Team tab marks each person with 2FA enabled or `no 2FA`.
- Admins can tick **Require two-factor authentication**. Accounts without one can then only reach Account security until they add one.

Email links and passkeys are complete sign-in methods on their own, so they skip the second-factor step. A password sign-in still asks for your authenticator app, passkey or recovery code once you have one set up. Removing a factor or generating new recovery codes asks for the current password. If someone loses their device, an admin can **Reset two-factor** from the Team tab after confirming who they are.

How sign-in is protected:

- **Passwords:** hashed with scrypt, at least 12 characters, and common or name-based passwords are rejected. Wrong passwords and unknown usernames get the same reply in the same time. Ten failed tries per account in 15 minutes locks it temporarily.
- **Authenticator codes:** each code works once (no replay), and codes lock after 5 wrong tries.
- **Email links and codes:** single-use, expiring after 15 minutes (invites last for the session length). Links carry the token after `#`, so it never reaches server logs, and they need a click on **Continue**, so email scanners that pre-open links can't use them up.
- **Stored secrets:** passwords, codes, links, sessions and recovery codes are stored only as hashes.
- **Sign-in page:** doesn't reveal which addresses or usernames exist.
- **Cookies:** `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS. Cross-site requests are blocked.
- **Changing your password** signs you out everywhere else.
- **Outbound fetches:** feeds, full articles, saved pages and monitored pages only connect to public `http(s)` addresses. Loopback, private, link-local, reserved and internal hostnames are rejected, every redirect is checked again, credentials are not forwarded across origins, and responses are capped at 20 MB.
- **Headers:** every response sends a Content-Security-Policy, Permissions-Policy, `X-Frame-Options`, `nosniff`, `Referrer-Policy` and `X-Robots-Tag: noindex`. Scripts are restricted to the app's own external files (no inline scripts or inline event handlers); HSTS is sent over HTTPS. API responses are `no-store`.
- **Caching:** HTML always revalidates. CSS/JS referenced with `?v=` are cached for a year as immutable, so bump the version in the page when changing those files. The sign-in page inlines the base stylesheet and defers its scripts so first paint is not blocked.
- **Data files:** on Linux/macOS, `data/` and its files are kept owner-only (`700` directories, `600` files) and new files inherit that automatically.
- **Rate limits:** sign-in, recovery, AI and discovery limits are saved in `data/rate-limits.json`, so restarting the server does not reset them. `CF-Connecting-IP` is only trusted when the request comes from a local/private reverse proxy (or with `TRUST_PROXY`); a direct client cannot spoof it or `X-Forwarded-For` to dodge limits.

**Managing the team:** the Team tab lists everyone with their sign-in methods, 2FA status, last sign-in and activity. From there you can:

- make someone an admin or member
- set a temporary password
- reset their two-factor
- sign them out everywhere
- disable or remove them (removing also deletes their data)

Everyone manages their own name, username, password and second factors in **Account security**, from the round profile button in the top bar.

**Locked out** (e.g. the mail server stopped working)? Stop the server and run `npm run auth-off`, or start it once with `AUTH_DISABLED=1`. Then fix the problem and switch sign-in back on.

## Alerts

Alerts live in the sidebar. Click **＋** next to *Alerts*, or right-click an alert, folder or feed. An alert has:

- a name and colour
- words to match (any or all of them) and words to exclude
- where to look: all feeds, one folder or one feed
- what happens when it triggers: email, browser notification (desktop and push), star, read later and/or a tag

A live preview shows which current articles would match. Each alert gets its own view with an unread count. Every matching alert appears as its own colour bubble — in the article list, in the reader, on the dashboard and in digest emails — using the alert's colour.

## Email alerts & digests

Set up email in **Settings → Notifications**. The mail server and sender are shared team-wide (admin only); each person chooses their own recipients, schedule and digest style.

- **When:** instant alerts after each refresh, a digest, or both. Digests run daily or weekly (pick the day) at the chosen server-local hour.
- **What:** only articles that trigger an email-enabled alert, or every new article.
- **Digest style:** customise the subject line, heading, intro message, footer/sign-off, accent colour and the maximum number of articles. Choose whether each article shows its source, date, summary, alert badges (in each alert's colour) and AI severity.
- **Placeholders:** `{app}`, `{date}` and `{count}` work in the subject, heading, intro and footer.
- **Preview:** **Preview digest** renders the current design in the app (using recent articles, or example items in an empty workspace). **Save & send test email** and **Send digest now** use the same customisation.
- **AI:** tick *Include AI analysis / briefing in emails* to add AI summaries, severity and a digest briefing. The briefing uses your personal AI briefing prompt from **Settings → General** (or the built-in generic prompt when blank). Your saved briefing style and length also apply to digest briefings.
- **Article intelligence:** tick *Include Article intelligence in digest emails* to add an **Article intelligence** section to each digest. The digest's articles are grouped the same way as the Article intelligence page (shared terms, CVEs and alert matches) and AI writes one combined headline and summary per story, with the alert badges of the stories it covers. It is per person (`settings.email.includeIntelligence`), uses the shared AI connection and counts as one AI request per digest under the `digest-intelligence` usage kind (subject to the member switch and daily limit). Each story also links to its source articles. Tick *Only send Article intelligence stories in digests* (`settings.email.intelligenceOnly`) to use the combined stories as the digest content and hide the individual article list; if AI is unavailable, the limit is reached or the model fails, the normal article list is still sent so the digest is never empty. **Preview digest** shows example Article intelligence stories when the option is on. The same combined stories are available on the Article intelligence page.

## Push notifications

Push notifications reach your phone or computer even when Sarecurity is closed.

- **Turn it on:** open **Settings → Notifications → Push notifications** and tick *Send push notifications to this device*. Allow notifications when the browser asks. Each browser and device is turned on separately, and **Send test notification** checks the whole path.
- **Which alerts are pushed:** articles that match an alert with *Browser notification (desktop and push)* switched on. This is separate from email settings, so push works even when email alerts are off. Each matching article is sent as its own notification with the full article title, source and matched alert names, so notifications are not grouped or condensed into a bullet list; tapping a notification opens that article. Desktop notifications sent by the open app work the same way.
- **Notification action buttons:** alert notifications carry **Mark read**, **Save later** and **Open** actions (payload `actions` plus `articleId`). Pressing **Mark read** or **Save later** updates the article on the server without opening the app and keeps any open Sarecurity window in sync (here and via `sf-article-updated`); **Open** (or tapping the notification itself) opens the article. Browsers cap how many buttons a notification can show (Chrome shows two, so *Mark read* and *Save later* appear there and tapping the notification opens it); all three actions are included in the payload and the service worker respects each browser's `Notification.maxActions`.
- **Sign-in alerts:** with **Sign-in alerts** switched on in **Settings → Notifications**, every successful sign-in (email link, password with or without 2FA, or passkey) sends a push notification to that account's subscribed devices. It shows the IP address, a friendly browser/device summary, the raw user agent and the time in UTC, and tapping it opens **Account security**. It uses the same Web Push subscriptions, so at least one device must have push notifications turned on. Sign-in alerts are on by default and can be switched off per account.
- **Phones and tablets:** Android Chrome, Edge, Firefox and Samsung Internet support Web Push directly. The Sarecurity Android app (version 1.1.0 and later, with the corrected status-bar icon in 1.2.0) also supports Web Push through notification delegation: notifications are posted by the Sarecurity app itself and open the app when tapped. On iPhone and iPad, Web Push needs iOS/iPadOS 16.4 or later and the app must first be added to the Home Screen from Safari.
- **Requirements:** the app must be served over HTTPS (or `http://localhost`) and the server needs outbound HTTPS access to the browser push services (Google FCM, Mozilla, Apple or Microsoft). On phones, keep notifications allowed for the browser/app and do not force-stop the browser.
- **How it works:** the server generates VAPID keys once and stores them in `data/system.json`. Each person's subscribed devices are stored in their own workspace, capped at 20 devices, and expired subscriptions are removed automatically after a push service rejects them. To stop notifications on a device, untick the switch there (or sign out from that browser); to stop a rule from pushing, switch off its browser notification action.

## Sidebar right-click menus

- **Folder:** add a feed, bulk-add feeds into it, add a news search or monitored page, create an alert for it, mark all read, refresh, collapse, new folder, rename, delete (and choose whether to keep its feeds).
- **Feed:** refresh, mark read, boost, pause, move to folder, rename or edit, create an alert, open the website, unsubscribe.
- **Alert:** edit, mark read, enable or disable, duplicate, delete.
- **Empty space:** add a feed, bulk-add URLs, search, alert or folder, refresh all, OPML.

## AI setup

Open **Settings → AI**, pick a provider and click **Save & test connection**. You can also optionally tick **Use Gemini Nano on-device when available** to prefer on-device prompts while keeping the server-side provider for background tasks and as a fallback. Each provider keeps its own endpoint, model and key, so you can switch between them freely.

| Group | Providers |
|---|---|
| Cloud | OpenAI, Anthropic (Claude), Google Gemini, Mistral AI, xAI (Grok), DeepSeek, Cohere, Perplexity, Groq, Together AI, OpenRouter |
| Microsoft Azure | Azure OpenAI / Foundry deployments, Azure AI Foundry Models, Azure OpenAI v1 API |
| Local / self-hosted | Ollama, LM Studio, and any OpenAI-compatible server (vLLM, LocalAI, llama.cpp, LiteLLM…). The key is optional. |
| On-device (optional) | **Gemini Nano** - tick **Use Gemini Nano on-device when available** in Settings -> AI. Interactive actions use it when it is ready on the device; otherwise they fall back to the server-side provider above. |

- **Optional Gemini Nano (on-device):** tick the checkbox to prefer on-device prompts for interactive actions (article analysis, Q&A, translation, briefings, reports, CVE briefings, Article intelligence and Test connection); the server prepares prompts/data and stores results. If Gemini Nano is not available on the current device, those actions automatically use the configured server-side provider. Server-side background jobs (scheduled Article intelligence, digest emails, automatic alert analysis) always use the server-side provider. On desktop browsers it uses Chrome's built-in AI Prompt API (`window.LanguageModel` / legacy `window.ai.languageModel`) and requires **desktop Chrome 148+** (Windows 10/11, macOS 13+, Linux or Chromebook Plus) with ~22 GB free storage and a supported GPU/CPU. On **Android**, the native WebView app (version 1.8.0+) exposes Gemini Nano through **ML Kit GenAI Prompt API / AICore** (`NanoBridge` JS bridge), requiring Android 8+ (API 26) and a supported device with AICore and a locked bootloader. Chrome for Android's web browser still does not support the Prompt API foundation model. While Gemini Nano is running a prompt, the loading message says **This could take a while...**. The settings panel shows availability, a **Download Gemini Nano** / **Check Gemini Nano** button, a live download progress bar (percentage on desktop, MB downloaded + indeterminate bar on Android), elapsed-time updates, a timeout message and platform-specific guidance. If the desktop download stalls, open `chrome://on-device-internals` and check the Broker State.
- **Fetch models** lists the models an endpoint offers. It works for local servers too, and shows exactly which models you have installed.
- For cloud providers, leave the endpoint blank to use the official URL, or enter a proxy or gateway.
- Claude goes through the official `@anthropic-ai/sdk` and defaults to `claude-opus-5-5`. On models that support it, Sarecurity turns on Anthropic's server-side refusal fallback (`fallbacks: "default"`). If Claude declines a request, Anthropic re-runs it on a fallback model, and the result names the model that actually answered.
- **Every AI output** names the model that produced it, in quotes, along with the provider. That covers article analyses, Q&A answers, translations, briefings, reports, copied briefings and emails, for example: by “claude-opus-5-5” · Anthropic (Claude).
- **Shared credits:** the admin can switch off **Allow team members to use the shared AI connection** and set a **daily AI request limit per member** (default 100; 0 means no limit). Members' interactive requests plus their email digest AI use the same daily allowance and are rate-limited; admins are not capped. Usage (today and last 7 days) appears for each person in the Team tab, and an automatic digest still sends without the AI briefing if a member has reached their limit. The same applies to the optional Article intelligence section in digest emails (`digest-intelligence` usage kind).

## Appearance

- **List or card view:** switch from the toolbar menu under View, or in Settings -> Appearance. In card view, articles open in a side panel; press `Esc` to close it.
- **Drag and drop:** drag a feed onto a folder in the sidebar to move it.
- **Mobile layout and quick add:** on phones and narrow windows the app uses a compact single-row header without the search bar; the profile and Settings buttons are hidden from the top bar and available at the bottom of the hamburger sidebar (Profile opens a sheet with account security, theme & appearance, tutorial, display name, team and sign out). The remaining action buttons fill the width, with bigger article titles/summaries and larger form fields. The command palette, profile sheet and Settings slide in from the bottom on mobile (no fade), and Settings tabs slide in as they switch (disabled when the system asks for reduced motion). The floating quick-action button (default Search content) and the search icon open the command palette on mobile because the top-bar search box is hidden there. An optional floating quick-action button sits in the bottom-right corner (on by default). By default it focuses the content search box so you can search articles, notes and tags from anywhere; in Settings -> Appearance it can instead be pointed at any Add tab - feed, news search, save page, monitor page, social, bulk URLs, catalogue or OPML. Pull down at the top of the article list, dashboard or reader to refresh all feeds, with a pull indicator that shows when to release and while refreshing; this works with touch on phones and tablets and by click-dragging downward with a mouse on desktop. Decorative motion (snow, confetti) is disabled when the system asks for reduced motion.
- **Logo and favicon:** upload your own in Settings → Appearance (PNG, JPG, GIF, WebP, SVG or ICO, up to 512 KB). They're stored in `data/branding/`. Uploaded SVGs are served with a sandboxing Content-Security-Policy, so scripts inside them can't run. Without a custom upload, the favicon follows the active colour theme.

- **Installable web app icon:** in Settings -> Appearance -> **Web app icon**, choose any of the 25 transparent icons (Classic, the Sarecurity book in the 22 theme colours, the Catalonian folded newspaper with the Sagrada Família or the England St George's cross newspaper) or leave it on **Match theme** to follow the active colour theme. The choice updates `/manifest.webmanifest` and the PNG icons under `/icons/icon-<theme>-*.png` used by browser installs (Chrome/Edge Install app, Add to Home Screen). An **Install web app** button appears when the browser offers installation. Already-installed apps may need to be reinstalled or re-added to pick up a changed icon; the browser-tab favicon and custom uploaded branding are unchanged.
- Also in Settings → Appearance: 24 colour themes (also available from the collapsible Theme section in your profile menu), shown in a compact two-column picker (including **Christmas**, with festive lights, a tree accent and gentle snowfall, and **Birthday**, with balloons and sparse falling confetti; decorative motion is disabled when the system asks for reduced motion), self-hosted fonts by default (Lexend, Arvo and Google Sans Code, downloaded and cached with the app; typing another family loads it from Google Fonts), a **Use terminal fonts** button that makes every text style in the Terminal theme use its monospace font, and custom CSS. Set an optional birthday (month and day only) in Settings → General: the Birthday theme applies automatically for that day and greets you as “Happy birthday, [display name]!”, then your saved theme returns. In December the app offers to switch to the Christmas theme once per year, and an explicit theme choice always takes precedence.

## Offline reading

Sarecurity keeps a snapshot of your workspace in the browser or Android app so you can read saved articles without a connection.

- **How it works:** when you are online and signed in, the service worker (`public/sw.js`) caches the app shell, the CSS/JS the page uses, and the latest API responses: settings, feeds, article lists (unread, all, starred, read later, alerts, hidden), dashboard stats, CVEs and the first 10 recent article details. Requests are network-first, so online data is always current and the cache is only used when the connection fails. Cached API responses are marked so the app shows an offline banner ("Offline - showing articles saved on this device" or "Can't reach Sarecurity") with a **Try again** button.
- **Reading offline:** opening a saved article works normally, and marking it read is queued and sent when the connection returns. Views that are not saved yet show a clear offline message with **Try again** instead of an error. Actions that need the server (refreshing feeds, AI, saving settings) wait until you reconnect.
- **Settings:** **Settings -> General -> Offline reading (this device)** shows how many recent articles are saved, lets you turn saving on or off for that browser/app (on by default, stored per device), and has **Clear offline articles** to remove the cached API data. Clearing keeps the app shell so the page can still open offline. The cache refreshes after a manual refresh, when you reconnect, and at most every 10 minutes.
- **Privacy:** sign-in, push subscription, MFA, onboarding, email preview and Android Auto endpoints are never cached. Signing out, session expiry and **Clear offline articles** remove cached workspace data and queued reads from the device; the notification handlers in the service worker continue to work alongside offline caching.
- **Mobile app:** the Android wrapper uses the same web app and service worker, so offline reading works there too.

## Android app

A signed native **WebView** wrapper is available for personal sideloading: `android/Sarecurity-1.8.12.apk` (package `uk.sarecurity.feed`, Android 8.0 / API 26+). Version 1.8.12 cleans up the Catalonian and England themed icons (no stray folded-page line across the front sheet; England word lines restored). Version 1.8.11 adds Android 13+ **themed icon** support (monochrome layers) for all 25 launcher icons — the book, Catalonian newspaper and England newspaper variants each include a matching alpha silhouette for Material You themed icons. Version 1.8.10 rebuilds the APK with the centred England St George's cross launcher and notification icon included. Version 1.8.9 centres the England cross vertically between the top and bottom text bars (equal 1.4-unit gaps, cross size unchanged). Version 1.8.8 keeps the WebView on a hardware layer with a high-priority renderer and explicit hardware acceleration, and the mobile slide transitions use 3D-composited transforms with `will-change`/`backface-visibility` so they stay smooth without an end-of-animation flash. Version 1.8.7 makes the Android back button close the open command palette, modal, profile sheet, sidebar or context menu before navigating back or leaving the app (via `window.__sfHandleBack()`), and the palette also pushes a history entry so back closes it cleanly. Version 1.8.6 adds a first-login **Android extras** introduction (shown once per app install) walking through notifications (with a native **Open notification settings** button via `SarecurityApp` bridge), Android Auto setup, choosing an app icon, and optionally downloading/enabling **Gemini Nano**; reopen it any time from the profile menu. Separate **Generate with Gemini Nano** buttons (with the Google Gemini icon) sit next to the existing AI generate buttons (AI briefing/report modal, AI CVE briefing, Article intelligence, article analyse/Ask/Translate); while running, each button morphs into an animated theme-coloured CPU/NPU chip (pulsing pins and a spinning AI diamond badge at the top-right) and then morphs back. The separate buttons appear only when **Use Gemini Nano on-device when available** is enabled in Settings -> AI and the current device actually supports Gemini Nano (available, downloading or downloadable); they stay hidden otherwise. Every AI generation task (briefings, reports, CVE briefings, Article intelligence, article analysis, Ask, Translate and Nano generations) shows a **Cancel** button next to it while running, which aborts the request/generation and clears the loading state without an error. On-device Nano tasks also work **offline**: the browser builds the prompts and parses the results locally for analysis, Q&A, translation, briefings, reports, CVE briefings and Article intelligence using the cached articles/CVEs on the device, shows the result immediately, queues the generated text in a local outbox (`sf-nano-outbox-v1`) and syncs it to the server when the connection returns. Version 1.8.5 keeps every launcher icon labelled **Sarecurity** (previously each icon alias was labelled with its icon name such as "Classic"); the icon picker still lists each design name, and the app name shown inside the web app can be customised in **Settings -> General -> App name**. Version 1.8.4 removes the diagonal newspaper tick line from the Catalonian and England icons and matches their text-bar proportions to the book icons. Version 1.8.3 re-centres every launcher icon glyph in its adaptive-icon foreground (the artwork was slightly left of centre). Version 1.8.2 fixes Android 15 edge-to-edge layout by padding the WebView out of the status/navigation bars and keyboard while colouring those bar areas with the active theme's panel colour via `SarecurityTheme.setColor()`. Version 1.8.0 replaces the Trusted Web Activity host with a native WebView so the web app can call Android's on-device **Gemini Nano** through ML Kit GenAI / AICore via a `SarecurityNano` JavaScript bridge. Version 1.8.1 adds a native **passkey bridge** (`window.SarecurityPasskey` using Android Credential Manager / Google Password Manager); `/account` and passkey sign-in now work in the Android app on Android 9+ (server accepts the Android `android:apk-key-hash:…` origin and `assetlinks.json` includes `delegate_permission/common.get_login_creds`). The WebView keeps cookies/local storage and the normal web sign-in, handles file uploads, downloads, external links, share intents, the native icon picker and Android Auto media service. Web Push notification delegation is a TWA/Chrome feature and is not available in the WebView host; use a cloud/local AI provider there and the web app in Chrome for Web Push. The web app serves its manifest at `/manifest.webmanifest`, icons under `/icons/` (including the monochrome `/icons/badge-96.png` notification badge), and its Android Digital Asset Links at `/.well-known/assetlinks.json`; those three paths are reachable without a session so Android can verify the wrapper.

See `android/README.md` for install steps, signing details and rebuild instructions. Keep `android/keystore/` backed up: updates must be signed with the same key.

**Fonts in the Android app:** the WebView app uses the same self-hosted default fonts from the web app, which the service worker downloads and caches by default on first launch (so they are available offline and render immediately on later launches). Custom Google Fonts chosen in Settings still load over the network when selected.

**Share to Sarecurity in the Android app:** version 1.4.0 adds the share target to the APK. Sarecurity now appears in the Android share sheet for shared links and text; sharing opens the app's **Share to Sarecurity** sheet (**Save page**, **Add feed**, **Analyze with AI**, **Open link**, **Cancel**) using the same `/share` page as the installed web app. Install 1.4.0 over an older version to get it.

**Android Auto:** version 1.3.0 adds an Android Auto media library. In the car, open **Sarecurity** from the media apps to browse **Latest news**, **Unread**, **Alerts**, **Saved pages**, **Read later**, **Starred** and your **Feeds**, and have articles read aloud by the phone's text-to-speech engine (with voice search). Pair once in **Settings -> General -> Android Auto -> Connect Android Auto** (or long-press the app icon -> **Connect Android Auto** and enter the 8-character code). Pairing creates a revocable device token stored hashed on the server; the car app can only reach the read-only `/api/auto/*` endpoints, and played articles are marked read. Sideloaded apps need **Unknown sources** enabled in Android Auto's developer settings to appear in the car.

**Push notifications in the Android app:** versions 1.1.0–1.7.0 (TWA host) added Android notification delegation, the `POST_NOTIFICATIONS` permission, a proper monochrome Sarecurity status-bar icon, and notifications matching the chosen app icon. **Version 1.8.0 replaces the TWA with a native WebView host for on-device Gemini Nano, so Web Push delegation is not active in 1.8.0**; use the web app in Chrome for Web Push, or a cloud/local AI provider on Android. Version 1.7.0 makes Android notifications follow the chosen app icon: the status-bar small icon uses the book, Catalonian newspaper/Sagrada or England newspaper/cross silhouette, and the notification large icon matches the selected launcher icon; web push payloads also use the active theme's app icon and matching badge. Web Push alerts are posted by Sarecurity (under its own name and icon, in a **Security alerts** notification channel) instead of the browser, and tapping one opens the Sarecurity app. Install 1.2.0 over 1.0.0 or 1.1.0, open **Settings → Notifications → Push notifications**, allow notifications when asked, and use **Send test notification**. Version 1.0.0 did not support push in the wrapper.

**App icon:** version 1.6.0 (updated in 1.6.1 through 1.8.12) lets you change the launcher icon to any of 25 built-in designs: Classic, the Sarecurity book in each of the 22 theme colours, the Catalonian folded newspaper with the Sagrada Família inside, or the England inverted white folded newspaper with red text blocks matching the book icons' word proportions and a larger borderless red St George's cross. The Christmas icon uses the gold brand colour. In the Android app open **Settings -> Appearance -> Android app icon -> Change app icon** (or long-press the Sarecurity icon on the phone and choose **Change app icon**), then tap the icon you want. The choice is remembered across launches and app updates; a few launchers may take a few seconds to refresh the home-screen icon. The same themes are available for browser installs under **Settings -> Appearance -> Web app icon**.

**Notifications in Android Auto:** version 1.5.0 makes alerts appear in the car while the phone is connected to Android Auto. Alerts are posted as Android Auto-compatible notifications (the app now declares the `notification` car capability alongside `media`), so they show as heads-up cards and in the car's notification centre and can be read aloud, with **Reply** and **Mark read** actions. **Mark read** marks the alert read and clears it; **Reply** is only an acknowledgement (dismisses the card and marks it read where possible) because Sarecurity does not accept replies. Outside Android Auto notifications look and behave as before.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `j` / `k` | Next / previous article |
| `s` | Star |
| `l` | Read later |
| `m` | Mark read / unread |
| `x` | Select |
| `f` | Load full article |
| `v` | Open original |
| `a` | AI analyse |
| `r` | Refresh |
| `[` | Toggle sidebar |
| `/` | Search |
| `Ctrl+K` / `⌘K` | Command palette (jump to views, feeds, articles, actions and settings) |
| `Esc` | Close / clear selection |
| `Ctrl+/` / `⌘+/` | Show the keyboard shortcuts list |

In the app, open the **Keyboard shortcuts** section from your profile menu, **Settings -> General**, the blank-workspace shortcut link, the command palette, or by pressing `Ctrl+/` (`⌘+/` on macOS). It groups reading/navigation, article actions, command-palette and help shortcuts, and `Esc` or the close button dismisses it.
