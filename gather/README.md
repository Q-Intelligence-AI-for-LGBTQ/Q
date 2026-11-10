# Gather

A standalone social platform stored in the Q repository for source distribution. It has its own package, server, database, and run commands. It is excluded from the Q deployment and type checks; it is not connected to Q routes, authentication, navigation, or build scripts. There are **no seeded users, posts, communities, messages, analytics, or demo accounts**. The database starts empty. Test records are created only in a temporary directory and removed after testing.

This is a working first release of the core web application, not the complete production platform described in the original brief. See [feature status](docs/FEATURES.md).

## Run

Requires Node.js 24 or newer. No third-party packages, service accounts, API keys or installation steps are required.

```sh
cd gather
npm start
```

From a Windows checkout at `D:\dev\Q`, run `cd D:\dev\Q\gather`, then `npm start`. Open http://localhost:3000 in a browser. To use another port in PowerShell, run `$env:PORT="3106"` before `npm start`. Register your own account. The first account has no special privileges. The default port is 3000; set `PORT` to avoid colliding with another application. `npm run dev -- --port 4173` also accepts a port for managed preview.

`DATA_DIR` selects persistent storage (defaults to `./data`). Back up the SQLite database and the uploads directory together. `data/` is excluded from source control. One Node process owns the database; horizontal scaling and distributed storage are not implemented.

## Verification

```sh
npm run build
npm test
```

Build checks JavaScript syntax; there is no bundler or dependency installation. The test suite exercises real HTTP requests against a separate server and temporary SQLite database: initial empty state, authentication, owner authorization, followers/private visibility, drafts, publishing, search, reactions, comments, votes, file access, scheduling, message isolation/read receipts, community membership, notifications, blocking, reports/admin permissions, auditing, cross-origin write rejection, export, and deletion.

API verification passed. Browser verification is incomplete: the managed preview relay timed out before exposing its browser URL. No production deployment has been made. The supplied Sites starter/setup/publishing helpers are absent from this executor, and this implementation requires a Node server with a durable volume rather than static hosting. Do not deploy only `public/`: authentication, persistence, and uploads require `server.mjs`.

## Administration

Create a genuine account normally, then grant access explicitly from the server:

```sh
node admin.mjs grant existing_username
```

Refresh the app. The Moderation section shows submitted reports; administrators can dismiss a report or remove a reported post. Decisions and grants are audited. Revoke using `node admin.mjs revoke existing_username`. No default administrator or hardcoded credentials exist.

## Current behavior

- Passwords are salted and hashed using scrypt. Sessions use random server-side tokens, HttpOnly/SameSite cookies and seven-day expiry. HTTPS proxy requests receive Secure cookies. Login/register attempts are limited per socket IP in memory; this must be adapted to the production proxy topology.
- Server-side authorization protects record changes, private/follower post access, media and messages. Block relationships prevent further direct messages and hide posts.
- Drafts and scheduled records persist on the server. Due posts publish on the next authenticated API access; there is no background scheduler yet.
- Stories expire from feeds after 24 hours. Expired records remain stored until the account/post is deleted; automatic retention cleanup is not implemented.
- Private accounts only allow existing followers. New membership/follow requests are not implemented; the UI and API state this rather than auto-approving requests.
- Direct messages are plain text with emoji support. The active conversation polls every six seconds when the composer is empty. Read receipts are updated by opening a conversation. Messages are **not end-to-end encrypted**.
- Media accepts JPEG, PNG, WebP, GIF, MP4, WebM, MP3/MP4 audio, OGG, WAV and PDF up to 20 MB per file/four files per post. Uploads remain private until included in a visible post. PDFs are served as downloads; SVG/HTML uploads are rejected. Media transcoding, malware scanning, signature validation and CDN streaming are not implemented.
- Tags/mentions are highlighted as text. Mentions do not resolve accounts or generate notifications. Search matches post text, including literal hashtags, and user display names/usernames. Trending ranks real likes/comments; “For you” currently shows recent posts, not AI personalization.
- In-app notifications reflect real likes, comments, follows and messages. Email, SMS, push delivery and preferences are not configured.
- Creator statistics are database counts, including real zeros. There are no invented reach, demographics, retention or growth figures.
- Account deletion removes relational records and the account's uploaded files. Export contains profile, posts and messages. Backup retention, legal policies and GDPR compliance processes still require implementation; this build makes no compliance claim.

## Production work

Use HTTPS and a trusted reverse proxy, durable volume backups, central rate limiting, password recovery and verified identity/contact workflows before public launch. Configure moderation operations, abuse handling, upload scanning, operational monitoring and the outstanding product services. This code does not provision external subscriptions or chargeable services.

## Social integrations found

Directory search found Metricool, Supermetrics Marketing Agent, Windsor.ai and vidIQ. Metricool was reported installed by the connection check, but its tools were not available in this task; no connected social accounts were verified. These ChatGPT/Codex plugins are not automatically embedded integrations for Gather. Cross-network publishing needs each provider's supported application API and real account authorization. No external posts were sent or fabricated.
