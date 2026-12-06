# Frontier Freight

A single-player trading game set in the 1876 American West. Haul goods between 45 towns by wagon, ride out
weather and outlaws, hire guards, take contracts, and grow from a buckboard to a freight outfit.
Built with plain JavaScript (no build step, no libraries). Installs as a phone app (PWA) and works offline.

## Play

Open the game's GitHub Pages address in a browser. On Android Chrome, choose **Install app** (or the browser menu's
"Add to Home screen") to play full screen and offline. Portrait mode works best.

## Run it locally

The service worker needs `localhost` or HTTPS, so use a tiny local server instead of opening the file directly:

```
python3 -m http.server 8000
```

then open http://localhost:8000.

## Tests and data checks

Node 18 or newer, nothing to install:

```
npm test                 # every test file plus validate.js, one line each
npm run validate         # data checks only
npm run playtest         # a bot plays the real game for 12 hours and prints the progression curve
```

`validate.js` checks every data file (schemas, ranges, cross-references), that every town produces and consumes
something, and that the art and audio files exist and stay within their size limits.

`tools/playtest.js` is a balance tool: it plays the engine like a player (trading, contracts, fights, repairs, guards,
wagon purchases) and reports cash, level and unlock times. `tests/playtest.test.js` uses it to catch economy blow-ups.
Results and method are in `docs/PLAYTEST.md`; Its options are listed at the top of the file.

## Where things are

```
index.html, style.css, manifest.json, sw.js      the app shell and service worker
src/            engine modules (pure: no DOM, no clock, no Math.random) and main.js, which wires them up
src/ui/         screens: map, market, wagons, contracts, skills, combat, settings
data/           towns, goods, economy, wagons, events, contracts, skills, flavor text (JSON)
art/, audio/, fonts/                             images, sounds, fonts
tests/          one test file per module, plus a balance regression test
tools/          run_tests.js (the test runner) and playtest.js (the balance bot)
docs/           design notes: SYNC_PLAN.md (cloud sync plan), PLAYTEST.md (balance results)
SPEC.md, NEXT.md   the specification and the handoff notes for whoever works on it next
```

Balance numbers live in a few clearly marked places: `src/config.js` (game clock speed), `TUNING` in
`src/economy.js` and `src/combat.js`, `RATES` in `src/awards.js`, the constants at the top of `src/repair.js` and
`src/guards.js`, and the JSON files in `data/`. After changing any of them, run `npm run playtest` and `npm test`.

## Saves, and playing on more than one device

Your game is saved automatically in this browser's storage. That has two consequences:

- Each browser and device has its **own** game, and clearing site data, uninstalling the app, or changing the
  site's address (for example renaming the GitHub repository) deletes or hides it.
- To move a game to another device, or just to keep a backup, use **Settings** (the gear in the top bar):
  1. On the device you have been playing on, tap **Copy save code** (or **Download file**).
  2. Send the code to yourself: a message, an email, a notes app.
  3. On the other device, open Settings, paste it under **Import a game**, and tap **Import code**
     (or **Import file**). You will see both games side by side before anything is replaced.
  4. Your previous game is backed up first. **Undo last import or new game** puts it back.

Save codes leave out market prices (they are most of a save's size and recover on their own), so prices reset
to normal after a transfer. The downloaded file keeps everything. The game keeps running while you are away,
so switching devices works like coming back to your wagons after a break.

Only one tab or window should have the game open. If another tab saves the game, this one asks you to reload
rather than overwrite it. The game also asks the browser to protect its saved data from being cleared.

## Publishing your own copy (GitHub Pages)

1. Fork or copy the repository.
2. In the repository's **Settings > Pages**, publish from the main branch, root folder.
3. **Every time you release a change, bump `VERSION` in `sw.js`** (for example `ff-v5` to `ff-v6`). The service
   worker serves cached files until that string changes, so players will keep seeing the old game otherwise.
4. Anyone who plays on the new address starts with an empty save. Use the transfer steps above to bring a game across.

## Cloud sync (planned, not built yet): you must create your own backend

Automatic sync between devices is designed but not implemented. The plan is in `docs/SYNC_PLAN.md`.
It needs accounts and credentials that belong to whoever hosts the game, so **if you fork this repository and want
sync, you must create your own** and put your own values in the config file. You cannot reuse the original author's.

- **Google Drive sync (the planned approach):** create your own Google Cloud project, enable the Drive API,
  create an OAuth client ID for a web app, authorize your site's address (and `http://localhost:8000` for testing),
  and paste the client ID into `src/sync_config.js`. Players then sign in with their own Google account and the
  save lives in a hidden app folder in their own Drive. No server is involved.
- **Cloudflare Worker (the alternative):** if sync is ever built on a Worker instead, you must create and deploy
  **your own Worker** (and its storage) on your own Cloudflare account, and point `src/sync_config.js` at it. Do not
  share one Worker between forks: its storage, quota and abuse are the owner's problem.

Step-by-step setup instructions will go here when sync is implemented. Until then, the save code and file transfer
above work everywhere with no setup.

## Credits

- Fonts: Rye and Alegreya Sans, both under the SIL Open Font License (license texts are in `fonts/`).
- Sound effects are generated by script and need no attribution.
- The map art is a custom painting adjusted to the game's coordinates.
- License for the code: not chosen yet. Add a `LICENSE` file before inviting contributions.
