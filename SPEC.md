# Frontier Freight: SPEC (v1.4, reflects what is built)
Single-player trade game, 1876 American West. Wagons carry goods between 45 towns, with weather and outlaw events, a shootout, guards, repairs and four skills. Supersedes v1.3. Where this file and the code disagree, the code wins; fix this file.

## Stack
- Vanilla JS ES modules, Canvas (map) + DOM (UI). No build step, no libraries.
- `package.json` at the root: `{"type":"module"}` (required for Node tests) plus scripts: `npm test`, `npm run validate`, `npm run playtest`, `npm run serve`.
- PWA (manifest.json, sw.js), Android Chrome, portrait, touch. Offline after the first load.
- Saves: localStorage `ff_save_v1`. Also `ff_save_backup` (last import or new game, for undo), `ff_device_id`, `ff_muted`, `ff_install_dismissed`.
- Engine modules are pure: no DOM, Date.now(), Math.random(). They receive `state`, `now` (ms), `rng` (mulberry32). `main.js` and `src/ui/*` are the impure layer.
- Each data-using module exports `init(data)`. Tests and tools load /data with fs, the browser with fetch.
- Budget: assets under 15 MB (repo is about 1.4 MB), each image under 300 KB, each sound under 200 KB. `node validate.js` enforces this.

## Files
```
/index.html /style.css /manifest.json /sw.js /package.json /validate.js /README.md /NEXT.md /SPEC.md
/src/   main.js config.js state.js economy.js travel.js events.js combat.js progression.js contracts.js
        awards.js repair.js guards.js status.js transfer.js                       (engine)
/src/ui/ fmt.js hud.js map_view.js market_ui.js inventory_ui.js contracts_ui.js skills_ui.js combat_ui.js
         settings_ui.js install.js audio.js                                         (shipping UI)
/src/ui/ mock.js dev_main.js                                                        (DEV ONLY, never cached by sw.js)
/data/  towns goods economy wagons events contracts skills flavor (.json), gen_economy.js (builds economy.json)
/art/   map.jpg (1536x1152, registered to the projection), goods_<id>.svg (40), wagon_<id>.svg (6),
        town_normal|boom|bust.svg, marker_wagon.svg, tab_<map|market|wagons|contracts|skills>.svg, ui_panel.png, icon_192.png, icon_512.png
/audio/ ambient.ogg travel.ogg gunshot.ogg cash.ogg                                 (synthesized)
/fonts/ Rye-Regular, AlegreyaSans-Regular, AlegreyaSans-Bold (.woff2) + licenses
/tests/ *.test.js (one per module)     /tools/ run_tests.js playtest.js     /docs/ SYNC_PLAN.md PLAYTEST.md
```

## Conventions
- IDs: snake_case. Money: integer dollars. Weight: lbs. Distance: miles. Timestamps: real ms.
- Map coordinate space 2048x1536 px, linear projection, lon -125..-93, lat 49.5..25.5. Towns store lat/lon only; pixels via `toPixel`. The image is stretched to that space; it was warped to match the projection, so `CAL` stays 0.
- config.js exports: MILES_PER_PIXEL=1.08, GAME_MIN_PER_REAL_SEC=8 (one game-day = 3 real minutes), STARTING_CASH=500, TERRAINS, CAL, toPixel, mulberry32.
- Travel is timestamp-based. Trip terrain = destination town's `terrain`.
- rng is created in main.js from `seed + lastTick_ms` so reloads do not replay the same sequence.
- Tuning numbers live in `TUNING`/`RATES`/constants blocks at the top of the module that uses them (see "Balance and tuning").

## Data (validated by `node validate.js`)
towns.json (45): {id, name, lat, lon, region, pop, terrain, tags[2-4]}
- DEVIATION: `region` holds state/territory names, not the six v1.2 regions. Accepted as is.
- tags: mining farming ranching railhead fort lumber river_port coastal trading_post boomtown capital
goods.json (40): {id, name, category, base_price, weight, perish, tier}. wagons.json (6): buckboard, farm_wagon, freight_wagon, conestoga, mule_team, stagecoach with {capacity, speed_mph, durability, guard_slots, cost, unlock_level, terrain_mult}.
economy.json: {town_id:{good_id:{prod,cons}}} (units per game-day; already scaled for market size, see Balance).
events.json (20: 12 weather, 8 outlaw, outlaw strength 1 to 5), contracts.json (20), skills.json (4: trailcraft, marksmanship, bargaining, animal_handling; `effect.per_level` is the single source for effect sizes).
flavor.json: {towns:{id:{desc<=140}}, events:{message_id:text}}

## State
{version:1, seed, cash, level, xp, skills:{id:xp}, wagons:[{uid,type_id,hp,guards,cargo,spoil?,location|null,trip|null}],
 towns:{id:{stock,shock}}, contracts:{active:[],available:[]}, lastTick_ms, log:[], meta?:{rev,savedAt_ms,deviceId}}
- `hp` may be fractional (free healing); the UI rounds. `spoil` is carried fractional spoilage per good, removed when empty.
- `meta` is stamped by `save(state, {now, deviceId})`; used to compare saves across devices. `seed` identifies a game.
- `towns[id].shock[goodId] = {mult, until_ms}`: temporary single-good price shocks (drought, strike, ore strike). They do not change a town's status.
- `towns[id].mood = {kind: 'boom'|'bust', until_ms}` (v1.10, optional): the town's current boom or bust (see Town moods).
- Starter wagon = lowest `unlock_level` wagon (buckboard), starting in Omaha.

`wagons[].cost` (v1.9, optional): `{ goodId: average price paid per unit }`, set by `economy.trade` when buying (blended by quantity), cleared when the cargo is sold out, and pruned each tick and on load for cargo that is gone. The ledger's "bought at" is the quantity-weighted average over all wagons carrying that good (`ledger.holdings`); cargo from before v1.9 shows "?".

`seen` (v1.6, extended v1.7): `{ [townId]: { at_ms, st, g: { [goodId]: [buy, sell, stock, flag] } } }`. `st` is the town's status when last seen (normal/boom/bust); `flag` is reserved and always 0 (v1.7 saves may hold 1 or 2; nothing reads it). `src/seen.js` snapshots every town that has a wagon in it each tick and again just before a trip starts. Unvisited towns have no entry. Only the ledger and map sheet read it; the engine never does.

## Money on each wagon, selling wagons (v1.16)
There is no shared `state.cash` any more: every wagon has `cash` (a whole, non-negative number) and money only moves in three ways. What a wagon sells, delivers or loots goes onto that wagon, and what it buys, repairs, hires or pays off comes out of it (`economy.trade`, `contracts.deliver`, `combat.resolve`, `guards.hire`, `repair.repair`). Two wagons that are both parked in the same town can transfer money (`purse.transfer`, `api.transferMoney`); a wagon on the road cannot send or receive. And a sold wagon's price plus the money it carried go to another wagon parked in that town. Totals (`purse.totalCash`) are used for wealth (mishaps), the HUD's "All wagons" line, save summaries and the bot's net worth.
- **Buying a wagon** (`fleet.buy`, `api.buyWagon`) is paid from the active wagon, which must be parked in a town. The new wagon appears in that town with $0. Unlock levels are unchanged.
- **Selling a wagon** (`fleet.sell`, `api.sellWagon`) pays a third of the type's price (`fleet.RESALE_FRACTION`). The wagon has to be parked in a town, empty of cargo, and another wagon of yours has to be parked there to receive the money; you can never sell your last wagon. Its guards leave with it. The Wagons tab asks for a second tap.
- **Saves:** older saves kept one pool in `state.cash`; `migrate` puts it on the first wagon and drops the field. Save codes carry each wagon's money.
- **Wagon names:** `api.wagonName` adds " #N" once you own more than one wagon, so two buckboards can be told apart.
- **Measured with the bot** (3 seeds, 6 h median net worth): $371k with the old shared pool, $365k with purses. The bot splits money evenly between wagons that share a town, so it barely feels this rule. The rule matters for a person who sends profit from one wagon straight to a bargain far away. `purse.TUNING.requireTogether = false` restores the shared pool for balance comparisons.

## Market tab list, arrival, melodeons (v1.15)
The Market tab lists only goods the town has at least one whole unit of, plus anything on the active wagon (any town buys what you carry). There are no category filters on this tab (the ledger keeps its own); lot-size chips stay. When a trip ends and the wagon is the active one, the Map tab is showing, and nothing else is on screen (title screen, ledger, Settings or a fight, which are `.splash`, `.ledger` and `.modal` without `hidden`), `main.processTrips` calls `hud.showTab('market')`. `hud.currentTab()` and `hud.showTab(id)` are the helpers. `TUNING.bustStockCap = { parlor_organs: 5 }` limits listed goods to that many in a bust town: the market step, the start of a bust and a bank run all clamp the shelf, and the good keeps its cheap glut price (`priceMin`) so the cap limits how many you can take, not how cheap they are. Before the cap a bust town held a median 23 melodeons (up to 84) at $170 to $200 against $925 in a boom town.

## Dealings tax and the bank run (v1.14)
Everything you sell in one town in one visit counts together (`towns[id].deal = {sold}`, gross dollars). It is taxed in brackets: only the slice above each line pays that bracket's rate (`TUNING.taxTiers`: over $2,000 at 2.5%, over $5,000 at 5%, over $10,000 at 7.5%). A visit total is used rather than one sale so splitting a sale into lots cannot dodge it. If one sale takes the total across `TUNING.bankRunOver` ($25,000) the town's bank fails, once per visit: half of every stack (rounded up) on every wagon of yours in that town is looted, the town goes bust for `moodMaxDays`, and a line is added to the log. The Market tab shows a "Sold here this visit" line, and a sale that would break the bank needs a second tap (`api.previewSale` runs the sale on a copy of the game). The visit ends when your last wagon leaves (`economy.releaseLock`, from `travel.startTrip`) or at the next market step. `trade()` returns `{ gross, tax, bankRun? }`; `cost` is the net payout, negative. Measured with the bot (3 seeds, 6 h median net worth): $680k with no tax, $195k at 5/10/15%, $339k at 2.5/5/7.5% (shipped; about cancels the sell-price hold), $426k at 5/10/15% with the lines at $8k/$20k/$40k.

## Trail mishaps (v1.14)
`src/mishaps.js`, scenes in `data/mishaps.json` (one or two per good, checked by `node validate.js`). Wealth is cash plus all cargo at base prices. Under `minWealth` ($2,000) nothing is ever lost on the road. At or over it, each trip has an `chance` (8%) of one mishap, rolled when the trip starts and fired 20 to 80% of the way along (a trip event with `type: 'mishap'`). One kind of good in the wagon, chosen evenly, loses 5 to 15% of its stack (at least one unit), with a scene for that good: theft, escape, weather, accident or charity. Each guard has a 30% chance (90% at most) to stop a theft. At or over `bigWealth` ($100,000) it is a catastrophe scene and every stack loses 6 to 14%. The text is the scene plus an appended "You lose N noun." so the grammar is always right. The bot (tools/playtest.js) plays the same rules and stops short of the bank run. Measured: about 8 mishaps an hour for the bot, and a 13% lower 6 h net worth.

## Sell-price hold (v1.13)
The first sale of a good in a town fixes its sell quote and a unit allowance by price tier (`TUNING.hold*`): quote under $20 holds 40 units, $20 to $100 holds 10, over $100 holds 4. Units inside the allowance pay the held quote and still go onto the town's shelves; the rest of a lot, and every later sale, pays the market's current price, which by then reflects everything you sold, so the price drops. A lot straddling the limit is priced in two parts. Buying is never held. The hold lives in `towns[id].lock = {goodId: {sell, left}}` and ends when your last wagon leaves the town (`economy.releaseLock`, called by `travel.startTrip`), or at the next market step (every 5 real minutes), whichever comes first. The Market tab shows "Sell price held for N more". Measured with the bot: it roughly doubles the pace (median net worth 2 h $22k to $64k, 4 h $182k to $333k). The cheap tier alone changes almost nothing; the $20+ tiers cause nearly all of it. 40/6/2 stays close to the old pace ($29k, $164k).

## Market size (v1.12)
`MARKET_VOLUME` in config.js (5) multiplies every town's production, consumption and shelves (`TUNING.volume`), and new games start with shelves scaled to match. Why: at 1 the median shelf held about 3 units (60% of markets under 5), selling 5 dropped the sell price 30% and buying 5 raised the buy price a third, so a second unit was never worth it. At 5 the median shelf holds about 14, 33% are under 5, and selling 5 moves the sell price about 11%. `tests/economy.test.js` guards these numbers. An unlimited price hold during a visit was tried and rejected: it removes all price impact and the playtest bot reached $4M in 4 hours (vs $182k at this size). The v1.13 hold is capped by units for that reason.

## Town moods, boom and bust (v1.10)
`status.townStatus` reads `towns[id].mood`; a `boomtown`-tagged town is booming all the time except while a bust mood is on it. Moods are rolled in the economy's market step: `TUNING.moodPerDay` (3% per town per game-day; half that for boomtowns, which can only go bust), lasting `moodMinDays` to `moodMaxDays` (4 to 8) game-days.
- **Boom:** every price, what the town charges and what it pays, is x`boomPrice` (1.25). Goods the town produces stock up to x`boomStock` (1.6) of normal, and jump x`boomOnset` (1.4) when the boom starts. Other goods are unchanged.
- **Bust:** every price is x`bustPrice` (0.7) (measured at about 0.62 once shelves settle), shelves settle at `bustStock` (0.3) of normal and drop to `bustOnset` (0.4) at once, and the town buys less, so consumed goods do not drain to zero.
- Prices are computed against the mood-scaled shelf, so the mood sets the price level and scarcity still moves prices within it. The Market tab shows a one-line explanation under the town name.
- **Luxuries in a bust** (distress sales): a bust town's luxury goods (whiskey, cigars, pocket watches, parlor organs) pile up to `bustLuxury` (2x) of the normal shelf instead of draining, and at least `bustLuxuryOnset` (1.5x) of it arrives at once. They are not scarce, so the glut makes them cheap (price floor 0.6 of base, times the bust level). Only luxuries a town already deals in are affected.
- **Whole units:** a town sells `floor(stock)`, and the Market tab, the ledger snapshot and `ui/fmt.units` all use the same rule. The Buy button is disabled at zero.
- Single-good shocks are separate and no longer mean boom or bust.

## Geography (v1.10)
`data/gen_economy.js` scales production only (never consumption) by place, then writes `data/economy.json`: farm goods fall with latitude above 41 degrees (about half in the Dakotas, about a third in Montana) and in desert and mountain country; metal ore is cut east of 95 degrees west (Missouri lead excepted); timber follows forest and mountain terrain; redwood is California coast only; coal is stronger east of the Rockies. Regions short of a good import it, so it is dear there. Rerun `node data/gen_economy.js` after changing rules.

## Title screen and Settings (v1.9)
`src/ui/splash_ui.js` opens on every launch: Continue (only if a save existed at boot, with level, cash, wagons and save time), New Game (asks first when a save exists; backs the old game up so Settings can undo it) and Load Game. Settings (gear) has Save Game (writes the browser save now), Load Game (paste a code or pick a file; backs up first), Reset Game (same as New Game), Copy code, Download file, Undo, and Main menu (back to the title screen). Art hook: `--splash-art` in style.css. `GAME_VERSION` in config.js is shown on the title screen.

## Mercantile Ledger (v1.7)
`src/ledger.js` (pure) turns `seen` into columns (towns, in first-visited order) and rows (goods) and works out the marks, always judged only against towns the player has seen: good buy (the lowest buy seen among towns that had stock, and only when a higher sell price has been seen for that good: a buy nothing you have seen pays more for is never marked), good sell (the highest sell seen, and only when a lower buy has been seen), age class from real time since last seen (live under 2.5 s, fresh under 2 min, aging under 6 min, stale after; `FRESH_MS`/`STALE_MS`), and the town's boom/bust status when last seen. `src/ui/ledger_ui.js` is a full-screen overlay opened from the Market tab or the map town sheet. It compares two towns at a time (default: the two most recently visited; two dropdowns pick any pair of visited towns; choosing the other column's town swaps them). The good-price marks are judged against every visited town, not just the two shown. An "In my wagons" toggle limits rows to goods in any wagon, and carried goods show "bought at: $X" under the name. Art hooks: `--ledger-art` on `:root` and the `.lg-*` classes in style.css.

## Rules (as implemented)
- **Market.** Price = base * clamp((baseline/(stock+0.25*baseline))^priceExp, priceMin, priceMax) * demand pressure * shock * side. Side is 1.0 less half the bargaining bonus when buying, and sellMult plus the bargaining bonus when selling. Each trade is priced at the stock level when it happens, in whole units (the market screen trades 1/5/10/25 per tap and re-prices between taps). Stock: dq/dt = (prod-cons) + driftK*(baseline-q), solved exactly per tick, clamped to [0, cap]; baseline = max(depthFloor, (prod+cons)*4), cap = max(2*baseline, prod*20). Random shocks are generated inside tick.
- **Market step (v1.8).** Town stock, town spoilage and shock rolls change in one step every `TUNING.marketStepMs` (5 real minutes); `state.market_ms` is the time of the last step and is saved. Between steps prices only move when the player trades. A long absence is one exact catch-up step. Shock chance is `1-(1-shockPerDay)^gameDaysSinceLastStep` (8% per game-day), where before v1.8 it was rolled on every tick. Wagon cargo spoilage stays continuous. Set `marketStepMs` to 0 for the old every-tick behaviour (the engine tests do).
- **Spoilage.** Perishable cargo loses `perish * spoilMult * game-days` of its quantity; fractions are carried so tick size does not matter.
- **Travel.** mph = speed_mph * terrain_mult * (1+trailcraft bonus) * (1+animal_handling bonus). Duration ms = max(1000, miles/mph*60*1000/GAME_MIN_PER_REAL_SEC). A wagon below 25% durability cannot leave town (WAGON_TOO_DAMAGED).
- **Events.** Rolled once when a trip starts (`rollEvents`), stored in `trip.events` with trigger times, fired by main.js when due. First-event chance 0.40 - 0.03*trailcraft level (min 0.10), second 0.10 - 0.01*level (min 0.03). Outlaw events leave `trip.pendingCombat`, which main.js turns into a fight (one at a time, others queue).
- **Combat.** Actions: shoot, take_cover, reload, flee, payoff. Ends: won, lost, fled, paid. Numbers in `TUNING` (combat.js). Guards add crew HP and a support shot per round. Flee chance rises with animal_handling. Pay-off costs `payoffFrac` (25%) of the cargo's base value, minimum $25, and ends the fight with no loss and no XP. Losing costs 43% to 75% of cargo plus damage; fleeing costs 11% to 23%.
- **Guards.** $100 each, up to the wagon's `guard_slots`, hired in town. On arrival in a boom town (a `boomtown`-tagged town, or a town with an active boom mood) each guard has a 25% chance to desert.
- **Repair.** Parked wagons heal 25% of max HP per game-day for free. Paying repairs instantly: max(10% of cargo base value, $20) times the share of HP missing, minimum $1.
- **XP and level.** XP comes from arrival (trailcraft per mile, animal_handling per mile), sales (bargaining per dollar, no minimum so tapping single units cannot farm it), contract delivery, and fights (marksmanship). `progression.addXp` passes 35% of skill XP to the player's XP; level follows 100*level^1.6 (max 30). Wagons unlock by level.
- **Contracts.** Templates resolve `from_tag`/`to_tag` to real towns, price = good base price * qty * reward_mult, deadlines are game-days converted by GAME_MIN_PER_REAL_SEC. Up to 5 active.

## Engine API (as implemented)
- config: see above
- state: `init(data) newGame(seed) migrate(s) save(s, stamp?) load()`
- economy: `init getPrice(state,town,good,"buy"|"sell") tick(state,now,rng) trade(state,uid,town,good,qty) TUNING`  (qty > 0 buys, qty < 0 sells; returns {ok, cost, error?}, cost is negative for a sale)
- travel: `init distanceMiles(a,b) speedFor(state,uid,terrain) startTrip(state,uid,toId,now) progress(state,uid,now)`  (progress lands arrived wagons; the UI uses main.js's pure version instead)
- events: `init rollEvents(state,uid,now,rng) applyEvent(state,uid,event)`
- combat: `init TUNING payoffCost(wagon) startCombat(state,uid,strength,rng) playerAction(cs,action,rng) resolve(state,uid,cs)`; combatState.status "active"|"won"|"lost"|"fled"|"paid"
- progression: `init skillLevelFromXp skillProgress skillBonus playerProgress addXp unlocked`
- contracts: `init refresh(state,now,rng) accept(state,id,now) deliver(state,uid,id,now) view(state,now)`
- awards: `RATES forArrival forSale forDelivery forCombat combatXp describe`
- repair: `init maxHp canTravel cargoValue repairCost quote heal(state,fromMs,toMs) repair(state,uid)` plus constants
- guards: `init slotsFor quote hire rollDesertion` plus GUARD_COST, DESERT_CHANCE
- status: `init townStatus(state,townId,now)` -> "boom" | "bust" | "normal"
- transfer: `encodeSave decodeSave fileText prepareImport summarize compare` (save codes `FF1.<payload>.<crc>`)

## UI api (provided by main.js; mock.js is an older reference and is not kept in sync)
Every UI module exports `mount(rootEl, state, api)` and `update(state, now)`. Tabs are built by hud.js.
- Shared: data:{towns,goods,wagons}, toPixel, town(id), townName(id), blurb(id), townStatus(id), activeWagon(), cycleWagon(), setActiveWagon(uid), wagonName(w), openSettings()
- Market/travel: getPrice, trade(uid,town,good,qty), cargoWeight(uid), capacityFor(uid), quoteTrip(uid,to,now) -> {distanceMiles, etaMs}, startTrip(uid,to,now), progress(uid,now) -> {fraction,x,y,arrived}
- Wagons: buyWagon(typeId), repairQuote(uid), repair(uid), guardQuote(uid), hireGuard(uid)
- Contracts: contracts(now) -> {available:[V], active:[V]}, acceptContract(id), deliverContract(id). V = {id,title,goodId,qty,fromName,toName,reward,deadlineMs|null,minLevel,locked,canDeliver}
- Combat: combat() -> combatState|null, combatAction(action), combatResolve() -> {won,status,paid,lootCash,cargoLost,damage,xp,xpSkill,levelUps}. combatResolve is called ONCE, applies the result, and clears combat() to null.
- Skills: skills() -> {player, skills:[{id,name,level,max,xp,into,need,pct,effect,now}]}
- Save transfer: exportCode(), exportFile(), previewImport(text), applyImport(), hasBackup(), undoImport(), newGame(), storagePersisted(), requestPersist()
- Tabs: Map, Market, Wagons, Contracts, Skills. Combat and Settings are modals appended to #app. Sound has a mute button; the install button appears when the browser offers it.

## Balance and tuning
Numbers were tuned with `tools/playtest.js`, a bot that plays the real engine (see docs/PLAYTEST.md for results).
- Market size: every town's prod/cons in economy.json is 0.12 of the original (a pure data scale). `data/gen_economy.js` generates economy.json; its `MARKET_SIZE` constant is that 0.12, and re-running `node data/gen_economy.js` reproduces the shipped file exactly. `economy.TUNING`: priceMin 0.6, priceMax 1.7, priceExp 0.55, demandCap 0.2, sellMult 0.53, depthFloor 3, driftK 0.3, volume 1 (spare dial).
- Wagon costs are 2x the original: buckboard 360, farm wagon 900, freight 2300, conestoga 4800, mule team 8400, stagecoach 11000.
- XP rates (`awards.RATES`): 4 miles per trailcraft XP, 8 per animal_handling XP, $10 per bargaining XP on sales, $8 on deliveries.
- Combat (`combat.TUNING`): a new buckboard beats strength 1 about 98% of the time, strength 3 about 30%, strength 5 almost never; guards and marksmanship raise this a lot.
- Marksmanship accuracy is +3% per level (skills.json).
- Events: see Rules.
To try numbers without editing files: `node tools/playtest.js --tune '{"economy":{"sellMult":0.5},"awards":{"payoutPerBargainXp":8}}'`.

## Deviations and known issues
- `region` field deviation in towns.json (see Data).
- Taking cover is weak: it costs your shot and helps mainly with guards.
- Late game has no money sinks after the stagecoach: money keeps growing with nothing to buy.
- Strength 5 outlaws are only beatable with a strong build; new players should pay off or flee.
- The market screen shows the marginal unit price; a trade's average price differs slightly. The trade result reports the real total.
- `mock.js` and `dev_main.js` are dev-only references and are out of date.
- Painted art (NEXT.md P2 item 12) is not done; art is procedural SVG/PNG.
- Cloud sync is designed (docs/SYNC_PLAN.md) but not built. Cross-device play works through save codes and files.
