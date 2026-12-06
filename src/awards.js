// awards.js: pure XP rules. Player level is derived only from skill XP, through progression.addXp
// (35% of skill XP feeds state.xp, and state.level follows the curve in progression.js).
// All tuning numbers live in RATES so playtesting only touches this block.
import { addXp } from './progression.js';

export const RATES = {
  milesPerTrailcraftXp: 4,   // 200 mile trip = 50 trailcraft XP
  milesPerAnimalXp: 8,       // 200 mile trip = 25 animal_handling XP
  payoutPerBargainXp: 10,    // $1,000 sale = 100 bargaining XP
  rewardPerBargainXp: 8,     // $320 contract = 40 bargaining XP
  fightWinXp: 15,            // marksmanship, plus strengthBonusXp per outlaw strength
  strengthBonusXp: 5,
  fightOtherXp: 5,           // lost or fled: you still learned something
};

function grant(state, skillId, amount, ups) {
  const xp = Math.floor(amount);
  if (!(xp > 0)) return;
  const before = Number(state.level) || 1;
  const r = addXp(state, skillId, xp);
  if (r.leveledUp) ups.push({ type: 'skill', id: skillId, level: r.newLevel });
  if ((Number(state.level) || 1) > before) ups.push({ type: 'level', level: state.level });
}

/** Wagon arrived after `miles`. Returns level-ups for toasts. */
export function forArrival(state, miles) {
  const ups = [];
  const m = Math.max(0, Number(miles) || 0);
  grant(state, 'trailcraft', Math.max(1, m / RATES.milesPerTrailcraftXp), ups);
  grant(state, 'animal_handling', m / RATES.milesPerAnimalXp, ups);
  return ups;
}

/** Sold goods for `payout` dollars. No minimum: otherwise tapping "sell 1" over and over would farm XP. */
export function forSale(state, payout) {
  const ups = [];
  const p = Math.max(0, Number(payout) || 0);
  if (p > 0) grant(state, 'bargaining', p / RATES.payoutPerBargainXp, ups);
  return ups;
}

/** Delivered a contract worth `reward` dollars. */
export function forDelivery(state, reward) {
  const ups = [];
  const r = Math.max(0, Number(reward) || 0);
  if (r > 0) grant(state, 'bargaining', Math.max(1, r / RATES.rewardPerBargainXp), ups);
  return ups;
}

/** Marksmanship XP for a finished shootout (status "won", "lost", "fled" or "paid"). */
export function combatXp(status, strength) {
  if (status === 'paid') return 0; // no fight, nothing learned
  const s = Math.max(1, Number(strength) || 1);
  return status === 'won' ? RATES.fightWinXp + s * RATES.strengthBonusXp : RATES.fightOtherXp;
}

/** Shootout finished with combatState.status "won", "lost" or "fled". */
export function forCombat(state, status, strength) {
  const ups = [];
  grant(state, 'marksmanship', combatXp(status, strength), ups);
  return ups;
}

/** Text for a toast, or '' when nothing leveled. */
export function describe(ups, skillName = (id) => id) {
  const lines = [];
  for (const u of ups) {
    if (u.type === 'level') lines.push(`You reached level ${u.level}!`);
    else lines.push(`${skillName(u.id)} is now level ${u.level}.`);
  }
  return lines.join(' ');
}
