# NEXT (handoff for the next agent)
Status: v1.4. Everything on the original task list is built and tested except painted art and cloud sync. All 13 checks pass with `npm test`.
Rules (unchanged): keep engine modules pure, one file plus one test per task, run `node tests/<name>.test.js` (or `npm test` for everything), output only changed files. Read SPEC.md first; where it disagrees with the code, the code wins.

## Done
### P0: make it run
- [x] 1. `src/contracts.js` + test.
- [x] 2. `src/main.js`: loads /data, inits modules, tick loop, events, combat, saves, UI api.
- [x] 3. Root files: `manifest.json` in the root, `sw.js` precaching everything except mock.js and dev_main.js.
- [x] 4. Repo cleanup, `tests/travel.test.js`.
### P1: playable and balanced
- [x] 5. Clock set to 8 game-min per real second; event rates lowered; level comes only from skill XP (`src/awards.js` + `progression.addXp`). The economy and XP were re-tuned after the playthrough (see docs/PLAYTEST.md).
- [x] 6. Skills tab (`src/ui/skills_ui.js`, `api.skills()`); skill effect sizes now come from `data/skills.json` everywhere (travel, market, combat).
- [x] 7. Outlaw events start combat; results apply loot, cargo loss, damage and XP; the result screen shows XP and level-ups.
- [x] 8. `map.jpg` warped to the game's projection (CAL stays 0), 287 KB.
### P2: polish
- [x] 9. `validate.js`.
- [x] 10. Save errors handled; install prompt (`src/ui/install.js`). **Still to do on a real phone:** the offline test (load once online, go to airplane mode, reload).
- [x] 11. Audio: four synthesized .ogg files, mute button, `src/ui/audio.js`.
- [ ] 12. Replace procedural PNGs with painted art using the style.md prefix. Needs real image generation; not started.
### Added along the way (agreed with the owner)
- [x] Combat rebalance: tuning block, pay-off at 25% of cargo value, better fleeing, guards (one-time $100 hire, desert 25% per guard on arriving in a boom town).
- [x] Repair: free slow heal in town, plus paid instant repair (10% of cargo value, scaled by missing HP, minimum $20). Wagons under 25% HP cannot travel.
- [x] Town status (boom/bust) fixed: `src/status.js`.
- [x] Save transfer: copy/paste save codes and `.json` files, undo, new game, persistent-storage request, second-tab guard. Replaces the old "Step 7: Supabase". No accounts, single player.
- [x] Playtest bot (`tools/playtest.js`) and test runner (`tools/run_tests.js`).
- [x] README.md, docs/SYNC_PLAN.md, docs/PLAYTEST.md.

### v1.6 and v1.7
- [x] Price visibility (D2) as a **Mercantile Ledger** (v1.7): everything the player has seen, one page per visited town, with marks for stale entries, best buy / best sell so far, and boom / bust prices. Opens from the Market tab ("Open Mercantile Ledger") and the town sheet ("Open ledger", which scrolls to that town). Tests: `seen.test.js`, `ledger.test.js`.
- [x] v1.8: market changes once per 5 real minutes (`TUNING.marketStepMs` in economy.js); shock rate fixed to the stated 8% per game-day (it was being rolled every tick); ledger shows two towns with pickers and smaller type so it fits without sideways scrolling.
- [x] v1.9: ledger "bought at" (average price paid, per wagon and good) and an "In my wagons" toggle; title screen (Continue / New Game / Load Game) and Settings with Save Game, Load Game, Reset Game, Main menu.
- [x] v1.10: ledger marks are profit-based (a circled buy needs a higher sell seen elsewhere; a double-underlined sell needs a lower buy seen); town moods: boom pays more and stocks producers, bust is cheap and nearly bare (see SPEC); geography in the economy generator; the old per-good boom/bust triangles and shock-based town status are gone.
- [x] v1.11: last-unit bug (stock 0.6 showed as "1 for sale" but could not be bought; the screen now floors like trade() does, Buy is disabled at 0); luxuries pile up cheap in bust towns; "bought at" shown next to "On wagon" on the Market tab.
- [x] v1.11: the travelling wagon now faces the town it is heading to (the marker was turned 90 degrees too far).
- [x] v1.12: markets are 5x bigger (`MARKET_VOLUME`), so buying and selling several units no longer wrecks the price. Bot median net worth: $22k at 2 h, $182k at 4 h, $885k at 12 h (docs/PLAYTEST.md still shows the older table; rerun `npm run playtest` and update it when you next retune).
- [x] v1.17: tapping the town your active wagon is parked in opens its market; tapping a town where another wagon of yours is parked offers "Open <wagon>" (makes it active, opens its market) next to the ledger and send buttons.
- [x] v1.16: money lives on each wagon and moves only between wagons parked in the same town ("Move money" on the Wagons tab); old wagons can be sold for a third of their price; wagons are numbered once you own several; the HUD shows the active wagon's money and the fleet total. See SPEC. Bot: barely affected (see SPEC), so this is mostly about feel and the Denver-to-Los-Angeles trick.
- [ ] Ideas not built: sell a wagon that still has cargo (move the goods to another wagon first); an "Auto-share" button that evens out money between wagons in town; a note on the map for where each wagon's money is; the bot selling surplus wagons; guards that can move between wagons.
- [x] v1.15: Market tab shows only goods in stock or on your wagon, category filters removed from it; the market opens on its own when the wagon you are watching arrives; melodeons capped at 5 in bust towns (`TUNING.bustStockCap`, add more goods there if another becomes an exploit; pocket watches and cigars are the likeliest).
- [ ] Not done: melodeon price swing is still large ($170-$200 in a bust town vs $925 in a boom town, only 5 at a time now); the ledger still has category filters (say if you want them gone there too).
- [x] v1.14: dealings tax by visit total (2.5% over $2k, 5% over $5k, 7.5% over $10k, brackets), bank run past $25k in one visit (half the goods on your wagons in town, town goes bust, two-tap warning), trail mishaps (none under $2k wealth, one good over, a percentage of the load over $100k, a scene for each of the 40 goods, guards stop thefts). See SPEC.
- [ ] Money sinks to come (your notes): build a theatre, start a bank as an investment, a mansion in a small town, a rail-station art commission. When they arrive: sinks should scale with wealth (flat prices stop mattering past a point); an investment could change a town's mood or tax (a theatre makes it boom, a bank protects against the bank run); and the tax and mishaps are placeholders for "insurance" and "bribes" the player might buy. The tax rate is one line (`TUNING.taxTiers`) if sinks make it less needed.
- [ ] Not built: a "tax paid so far" total on the Skills or Ledger screen, wagons or guards injured in a riot, towns that tax at different rates (territory vs state), tax on profit instead of sales (needs the price-paid record on every sale).
- [x] v1.13: tiered sell-price hold (40 / 10 / 4 units by price), see SPEC. Balance guard bounds in tests/playtest.test.js were widened to fit (2 h net < 120k, 4 h net < 600k, level at 2 h <= 12, freight wagon from 1.0 h). To slow the pace, lower `holdMidUnits` and `holdDearUnits` in economy.js TUNING first (40/6/2 is close to the pre-hold pace).
- [ ] Idea, not built: hold the *buy* price too, a "held for N more" hint on the buy side, and showing the hold in the ledger.
- [ ] Not done: "bought at" on the Market tab and Wagons tab (the data is there: `wagon.cost`); profit per unit against the current sell price; title-screen art (`--splash-art`); audio starts on first tap, so no title music yet.
- [ ] Ideas not done: a "market updates in M:SS" line on the Market tab; a "best seen" column or footnote in the ledger saying which visited town has the best price.
- [ ] `docs/PLAYTEST.md` figures predate the market step; rerun `npm run playtest` when you next retune.
- [ ] Ledger art: set `--ledger-art` (style.css) or restyle `.lg-*`. Handwriting font is Caveat (OFL, in fonts/).
- [ ] Ideas not done: profit hint between two towns, sort columns by distance, a back-button/swipe to close, per-good "price history" over several visits.
- [ ] Pre-existing: page scrolls sideways by 16 px at 320 px wide (checked on v1.4 too).

## Bugs found by the playthrough and fixed
- Cargo that can spoil lost one unit per tick (about one per second), wiping out most cargo on any trip. Fractional spoilage is now carried; test added.
- Each sale gave at least 1 XP, so tapping single-unit sales farmed XP. The minimum is gone.
- The market was far too generous (a bot compounded $500 into millions within hours). Market size, price spread, dealer cut, wagon prices and XP rates were re-tuned; numbers are in SPEC.md "Balance and tuning".

## Open items, in priority order
1. **Real-device checks** (only the owner can do these): install the PWA, offline reload, sound, import/export between phone and computer, the second-tab warning. Report anything that looks wrong.
2. **Contracts are rarely worth taking for an optimizing player** (the bot did about 3 in 12 hours). Consider a reward bonus, extra XP, or making contracts the way to unlock something. Test with `tools/playtest.js`.
3. **Late-game money has no sinks** after the stagecoach (guard re-hiring and repairs are small). Options: more expensive upgrades, wagon upgrades, town investments, or a score or prestige goal.
4. **Cloud sync**: designed in docs/SYNC_PLAN.md (Google Drive app folder). Forks need their own credentials; see README. Not started.
5. **Combat polish**: taking cover is weak; strength 5 outlaws are very hard for new players (pay-off or flee is the answer by design).
6. **Painted art** (item 12) and a license file (README says not chosen).
7. `src/ui/mock.js` and `dev_main.js` are out of date. Delete them or refresh them; they are never shipped.

## DEV switch: travel speedup (before every release, check this)
- `DEFAULT_TRAVEL_SPEEDUP` in `src/config.js` is **30** for route proofing (Omaha to Yankton about 8 s, to Portland about 100 s for a buckboard). It divides trip duration only; market regen, spoilage, repair and contract deadlines keep the normal clock.
- Browser override: `?travel=N` (saved in localStorage), `?travel=1` for real pacing, `?travel=reset` to clear. Node tests and `tools/playtest.js` always use 1.
- **Set `DEFAULT_TRAVEL_SPEEDUP` to 1 and bump `VERSION` in sw.js before releasing to players.**

## How to work on it
- Run everything: `npm test`. Balance runs: `npm run playtest -- --hours 12 --seeds 5 --strategy trader` (strategies: trader, cautious, fighter, casual). Try numbers without editing files with `--tune`.
- Market size lives in `MARKET_SIZE` in `data/gen_economy.js`; change it and run `node data/gen_economy.js` rather than editing economy.json by hand. (`data/` also holds a few scratch `.txt` files from earlier work; they are not used by the game and can be deleted.)
- If you change how main.js drives the engine (events, landing, XP, desertion), mirror it in `processTrips()` in tools/playtest.js.
- **Bump `VERSION` in sw.js on every release** (now `ff-v21`) or players keep the cached old game.
- Add a test with every new module; `validate.js` must stay clean; keep images under 300 KB and sounds under 200 KB.
- Save format changes need a `migrate()` update in state.js and a test.

## Decisions made with the owner
- Single player, no accounts. Cross-device play by save codes and files now, Google Drive sync later.
- Combat: tune the numbers and add escape options (pay-off 25%, guards as a one-time hire that may desert in boom towns).
- Repair: free slow heal plus paid repair scaled by missing HP and cargo value.
- GitHub Pages hosting; each fork brings its own sync credentials.
