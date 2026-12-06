# Playtest report (v1.4)

`tools/playtest.js` is a bot that plays the real engine modules the way a player would: it picks the best route
(with one step of lookahead), buys and sells one unit at a time so every unit is priced at the stock level it actually
trades at (the market screen re-prices after every tap, so a patient player feels the same), takes contracts when they pay,
fights, pays off or flees outlaws, repairs, hires guards and buys wagons. It decides instantly and never misclicks.
So read its numbers as **the fastest realistic pace**. A human is slower; the "casual" strategy models a phone player.

Re-run: `npm run playtest -- --hours 12 --seeds 5 --strategy trader` (strategies: `trader`, `cautious`, `fighter`, `casual`).
Try numbers without editing files: `--tune '{"economy":{"sellMult":0.5},"awards":{"payoutPerBargainXp":8}}'`.
`tests/playtest.test.js` keeps the early curve inside wide bounds.

## What the first run found (before any tuning)
1. **A game-breaking bug:** cargo that can spoil lost at least one unit on every tick, about one per second, whatever the
   spoilage rate. A four-minute trip wiped out most of a load, and 33 of the 40 goods spoil. Fractional spoilage is now carried
   between ticks (`wagon.spoil`). Regression test in `tests/economy.test.js`.
2. **XP farming:** every sale gave at least 1 XP, so tapping "sell 1" repeatedly farmed levels. The minimum was removed.
3. **A runaway economy:** with the original numbers the bot turned $500 into about $6 million in the first hour and $414 million by hour 12,
   reaching level 30 in under an hour. The economy produced about $475,000 of goods per game-day, price spreads between producer and
   consumer towns were about 4x, every good in every town had a 10-unit minimum stock that refilled constantly, and wagons cost
   $180 to $5,500. Even a bot that traded one unit at a time got millions within hours.
4. `townStatus` never returned boom or bust (found earlier while building guard desertion).

## What was changed
| Dial | Before | Now |
|---|---|---|
| Market size (every town's prod and cons in economy.json) | 1.0 | 0.12 |
| Price floor / ceiling (x base price) | 0.45 / 2.6 | 0.6 / 1.7 |
| Dealer cut (what a town pays, share of its price) | 0.72 | 0.53 |
| Extra price pressure where demand beats supply | up to +50% | up to +20% |
| Minimum shelf stock per good | 10 units | 3 units |
| Wagon prices | 180 / 450 / 1,150 / 2,400 / 4,200 / 5,500 | 2x: 360 / 900 / 2,300 / 4,800 / 8,400 / 11,000 |
| XP per dollar sold / delivered | $20 / $10 | $10 / $8 |
All now live in `economy.TUNING`, `awards.RATES` and the data files (see SPEC.md "Balance and tuning").

## Results with the shipped numbers
Medians over 5 seeds, 12 hours of continuous play. Net worth = cash + cargo at base price + wagons at cost + guards.

| Hour | trader: net | level | wagons | cautious: net | fighter: net |
|---|---|---|---|---|---|
| 1 | $2.8k | 3 | 2 | $1.7k | $3.3k |
| 2 | $23k | 7 | 3 | $9.2k | $19k |
| 4 | $119k | 12 | 4 | $98k | $106k |
| 8 | $368k | 19 | 6 | $407k | $400k |
| 12 | $790k | 26 | 6 | $815k | $805k |

Unlock times (trader, median hours): level 3 at 0.76, farm wagon 0.86, freight wagon 1.99 (level 7), level 10 at 2.9,
conestoga 3.28, mule team 5.36 (level 15), stagecoach 7.62. Cautious and fighter are within about half an hour of those.

Casual phone player (a 15-minute session every 4 hours, 3 seeds, 72 hours, medians): farm wagon at hour 12, level 5 at hour 20,
freight wagon at hour 32, level 10 at hour 44, net worth $51k on day 2 and $111k on day 3. The first 8 hours are slow because
a trip often outlasts a session and the sale waits for the next one.

## What the numbers say
- **Unlocks arrive at a sensible pace for a first play-through:** the first upgrade within the first hour of continuous play, the
  last wagon in under 8 hours for an optimizing bot, likely 20 to 40 hours for a human.
- **Money still compounds hard after the stagecoach** (about $100k an hour at hour 12) and there is nothing to spend it on.
  That is an end-game design question, not a tuning slip. See NEXT.md open items.
- **Combat barely moves the economy.** About 3% of trips (61 fights in 2,030 trips) run into outlaws, and paying everyone off
  costs only about $44k of $4.9 million traded. That is why trader, cautious and fighter finish within a few percent of each other.
  If outlaws should feel like a threat, raise the event chances in `events.js` or the outlaw weights in `data/events.json`.
- **Guards are a steady money sink:** the trader hired 390 and lost 377 to boom-town desertion (about $39k). It re-hires constantly,
  because boom towns are where the money is.
- **Contracts are rarely competitive** for an optimizing bot (3 to 5 deliveries in 12 hours). They give XP and a goal, not better pay
  than trading. Consider bonuses if you want players to use them.
- **No soft-locks** in any run (zero minutes stuck with no cash and no cargo), and cash, HP and state stayed valid in every seed.

## Limits of this tool
- The bot ignores the user interface, so it cannot find UI problems, and it never hesitates, so a human will be slower.
- It plans with current prices and one step of lookahead, so cleverer players may find better routes.
- Its fight and pay-off decisions use a quick Monte Carlo estimate; real players will be less exact.
- It never sells wagons or buys the same wagon type twice (the game has no way to sell wagons).
