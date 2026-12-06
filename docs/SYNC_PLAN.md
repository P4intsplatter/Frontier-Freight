# Cloud sync plan: Google Drive (not built yet)

Status: designed, not implemented. Cross-device play works today through save codes and files (Settings).
This document is the plan for automatic sync on top of that, using the player's own Google Drive.

## Goals and non-goals

- Goal: the same game on a computer and a phone, with no server run by the game's author.
- Goal: never silently lose progress. Two devices that both changed always get a visible choice.
- Non-goals: multiplayer, leaderboards, or realtime sync. Syncing on open, on a timer, and on a button is enough.

## Why Drive's hidden app folder

The Drive API has an `appDataFolder` space: a folder only this app can read, invisible in the player's Drive UI,
reached with the narrow scope `https://www.googleapis.com/auth/drive.appdata`. The game stores one file there.
No backend, no database, no passwords, and the data stays in the player's own account.
(Check Google's current scope documentation at build time: `drive.appdata` is listed as a non-sensitive scope,
which should mean no app verification review is needed. Confirm before relying on it.)

## Setup each fork owner does once

1. Create a Google Cloud project and enable the **Google Drive API**.
2. Configure the **OAuth consent screen** (External). While it is in Testing, add your own Google account as a test user.
3. Create an **OAuth client ID**, type Web application. Under Authorized JavaScript origins add your site
   (for example `https://yourname.github.io`) and `http://localhost:8000` for local testing.
4. Put the client ID in `src/sync_config.js` as `GOOGLE_CLIENT_ID`. The client ID is public; the browser flow has no secret.
5. When `GOOGLE_CLIENT_ID` is empty, the sync section of Settings stays hidden and the game works as it does now.

## Authentication

Use Google Identity Services' token model: `google.accounts.oauth2.initTokenClient({client_id, scope, callback})`,
then `requestAccessToken()` from a tap. Loaded from `https://accounts.google.com/gsi/client` (not cached by the service worker;
sync is online-only and fails quietly offline).

- Access tokens last about an hour and the browser-only flow gives no refresh token. Expect a sign-in prompt
  at the start of a session; re-requesting with `prompt: ''` is usually silent while the Google session and consent exist.
- Token requests must come from a user gesture or the browser blocks the popup. So syncing on open only happens if a
  token is still valid; otherwise Settings shows "Sign in to sync".
- Keep the token in memory only. Remember just a flag, `ff_sync_enabled`, so the UI knows to offer re-sign-in.

## Data

One file, `ff_save.json`, in `appDataFolder`, containing exactly what `transfer.fileText(state)` produces (full save,
town stock included, about 37 KB). Metadata also goes in Drive `appProperties` so it can be read without downloading:
`{rev, savedAt_ms, deviceId, seed}`. Reuse `src/transfer.js` for encoding, decoding, validation, clock clamping
(`prepareImport`) and the summaries shown to the player (`summarize`, `compare`). Do not write a second parser.

Drive calls (all with `Authorization: Bearer <token>`):

- find: `GET /drive/v3/files?spaces=appDataFolder&q=name%3D'ff_save.json'&fields=files(id,modifiedTime,appProperties)`
- download: `GET /drive/v3/files/{id}?alt=media`
- create: `POST /upload/drive/v3/files?uploadType=multipart` with metadata `{name, parents:['appDataFolder'], appProperties}`
- update: `PATCH /upload/drive/v3/files/{id}?uploadType=multipart`
- delete (Settings > Disconnect > "Delete cloud copy"): `DELETE /drive/v3/files/{id}`

## Sync policy

Remember `lastSynced = {rev, savedAt_ms}` in localStorage after every successful pull or push. Then:

| Local changed since lastSynced | Cloud changed since lastSynced | Action |
|---|---|---|
| no | no | nothing |
| yes | no | push |
| no | yes | pull (show a toast: "Loaded your newer game from Google Drive") |
| yes | yes | **conflict**: show both saves (reuse the import confirm screen) and let the player choose; the loser is backed up |

"Changed" means the metadata differs from `lastSynced` (compare `rev` and `savedAt_ms`; `seed` differing means a different game and also asks).
Never push a save older than the cloud copy without confirmation.

When to sync:

- Pull on open (if a token is valid) and when the tab becomes visible again after more than a few minutes.
- Push a few seconds after the last change (debounced, at most once a minute), on **Sync now**, and best effort when the tab hides
  (`fetch` with `keepalive: true`; it can fail silently because the token may have expired, which is why the debounced push matters).
- Never poll in the background.

## Settings UI (only when `GOOGLE_CLIENT_ID` is set)

A "Cloud sync (Google Drive)" section: **Sign in**, then **Sync now**, "Last synced: <time>", **Disconnect**
(forget the flag and token), and **Delete cloud copy**. Errors are one line of plain language
("Could not reach Google Drive. Your game is safe on this device.").

## Failure modes to handle

Offline; token expired or revoked (show Sign in again); popup blocked; Drive quota full (rare for 40 KB); a cloud file
that fails `decodeSave` validation (do not overwrite it, tell the player, offer to replace it); device clock ahead
(already handled by `prepareImport`); two tabs open (the existing storage-event guard covers local saves; sync runs only in the tab that holds the lock).

## Work items

1. `src/sync_config.js`: `export const GOOGLE_CLIENT_ID = ''`.
2. `src/sync_google.js`: token handling plus `find/download/upload/remove` with an injectable `fetch` and token getter, so it can be tested in Node with a fake Drive. Pure policy function `decide(local, cloud, lastSynced)` returning `push | pull | conflict | none`.
3. `tests/sync_google.test.js`: policy table above, fake-Drive round trip, expired token, corrupt cloud file.
4. Settings section and conflict screen (reuse the import confirm layout).
5. README: replace the "planned" section with real setup steps.
6. Manual test on two real devices: first sync, edit on each, conflict, offline play then reconnect, disconnect.

## Alternatives considered

- **Dropbox (OAuth with PKCE):** gives refresh tokens in a browser-only app, so fewer sign-in prompts. Needs a Dropbox account.
- **GitHub Gist with a personal access token:** no app registration, but pasting a token on each device is awkward, especially on a phone.
- **Cloudflare Worker + KV with a random sync code:** the smoothest for players (type a code, no accounts), at the cost of a small
  backend. Rough design: `PUT/GET /save/<16-character code>`, bodies capped near 64 KB, rate limiting, 1 year expiry on idle keys.
  **Anyone forking the repository would have to deploy their own Worker and KV namespace** and point `sync_config.js` at it; one shared Worker
  would put everyone's storage, quota and abuse on its owner.
