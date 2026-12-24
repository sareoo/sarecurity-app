# Sarecurity 1.8.12

Sarecurity is a self-hosted cyber security news reader for teams. Each person gets their own feeds, folders, articles, read and starred state, notes, tags, alerts, rules, themes and settings, while admins manage shared workspace settings, team accounts and sign-in.

## Highlights

- **Feeds and sources:** RSS and websites, web feed builder for sites without RSS, bulk URL import, news searches, social and video accounts, page monitoring, saved pages, a built-in security source catalogue and OPML import/export.
- **Reading experience:** three-pane list view, article cards, compact and titles-only densities, adjustable reader width and text size, 24 colour themes, self-hosted default fonts, custom fonts and custom CSS, and spotlight terms.
- **Alerts and automation:** named alert rules that tag, star, save for later, mark read, hide, or raise email and push notifications. Includes sender filters, deduplication and a dashboard with trends, charts and feed health.
- **Email and notifications:** instant alerts, daily or weekly digests with live preview and custom styling, SMTP support, Web Push notifications, and sign-in alerts.
- **AI features:** optional support for multiple server-side AI providers plus optional on-device Gemini Nano. Includes article analysis, Ask, translation, AI briefings, reports, CVE triage briefings, Article intelligence combined headlines, and scheduled automatic headlines. AI tasks can be cancelled.
- **CVE tracker:** NVD and CISA KEV data with severity, ransomware and KEV filters, dashboards, CVE context for AI, and optional scheduled automatic intelligence.
- **Security:** email link/code and username/password sign-in, passkeys, optional required two-factor authentication with authenticator apps and recovery codes, session controls, allowlisted email addresses/domains, and hashed storage for passwords, codes, sessions and recovery codes.
- **Offline and mobile:** installable PWA with offline article caching, offline Gemini Nano prompts with queued sync, mobile-first layout, hamburger profile/settings sheet, smooth slide transitions and an optional floating quick-add button.
- **Android app:** native WebView wrapper with Android 13+ themed icons for all 25 launcher designs, centred England icon, launcher icon picker, Gemini Nano bridge, passkey bridge, Android Auto media support, share target, back-button handling and first-login Android extras introduction.
- **Admin setup:** first-run web setup wizard covering branding, email/SMTP, authentication, AI and sources, with server-side completion and a replay option.
- **Docker support:** `Dockerfile`, `.dockerignore` and `docker-compose.yml` for running the app as a non-root container with persistent `data/` storage, healthcheck and reverse-proxy configuration.

## Install

Windows local:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Start
```

Windows one-line install from GitHub:

```powershell
irm "https://raw.githubusercontent.com/sareoo/sarecurity-app/main/install.ps1" | iex
```

Linux / macOS:

```bash
bash install.sh --service --host 0.0.0.0 --password 'Strong-Pass'
```

Docker:

```bash
docker compose up -d --build
```

## Android app

The signed Android APK is attached to this release:

- `Sarecurity-1.8.12.apk`
- Package: `uk.sarecurity.feed`
- Android 8.0 / API 26+
- SHA-256: `9D905334E91631598847523AE644972E4478C4F715365A5A5F4C09D6D87B9B76`

Installing over an older version keeps your data, sign-in and chosen app icon.

## Data and privacy

All runtime data lives in `data/`:

- `system.json` for team settings, AI provider keys, SMTP configuration, users, sessions and auth settings
- `db.json` and `users/<id>/db.json` for workspaces
- `branding/` for uploaded logos and favicons
- `backups/` for installer backups

Keep `data/` private and backed up: API keys and the SMTP password are stored unencrypted there. It is excluded from Git and Docker images by `.gitignore` and `.dockerignore`.

## Notes

- No database or external service is required; Node.js 22.22.2+, 24.15+ or 26+ is required.
- The app runs as a single container/process against a `data/` directory.
- See `README.md` for full configuration, environment variables, deployment, backup and upgrade instructions.
