// combat.js: pure engine module (no DOM, Date.now(), Math.random()).
import { skillLevelFromXp, skillBonus } from "./progression.js";
import { cargoValue } from "./repair.js";

// Every combat number lives here so balance changes (and the tests) touch one block.
export const TUNING = {
  playerHpBase: 44,         // crew HP = this + wagon durability * playerHpFrac ...
  playerHpFrac: 0.45,
  guardHp: 16,              // ... + this per guard ...
  marksHp: 6,               // ... + this per marksmanship level
  outlawHpBase: 15,         // outlaw HP = base + strength * perStrength
  outlawHpPerStrength: 13,
  hitBase: 0.51,            // your hit chance = base + marksmanship bonus (per_level in skills.json), max hitMax
  hitMax: 0.92,
  dmgBase: 9,               // your damage = base + marksmanship level * perMark + random 0..spread
  dmgPerMark: 2.2,
  dmgSpread: 8,
  guardHit: 0.3,            // each guard also fires once per round
  guardDmg: 6,
  outlawHitBase: 0.37,      // outlaw hit chance = base + strength * perStrength (max outlawHitMax)
  outlawHitPerStrength: 0.045,
  outlawHitMax: 0.85,
  outlawDmgBase: 5,         // outlaw damage = base + strength * perStrength + random 0..spread
  outlawDmgPerStrength: 6,
  outlawDmgSpread: 6,
  coverFactor: 0.35,        // damage taken while in cover
  fleeBase: 0.45,           // flee chance = base + hpRatio * fleeHp + animal_handling * fleeAnimal - strength * fleeStrength
  fleeHp: 0.3,
  fleeAnimal: 0.03,
  fleeStrength: 0.03,
  fleeMin: 0.15,
  fleeMax: 0.9,
  payoffFrac: 0.25,         // pay-off = this share of the cargo's base value ...
  payoffMin: 25,            // ... but never less than this
};

let catalog = { wagons: [] };

export function init(data) {
  if (!data || typeof data !== "object") return;
  catalog = { wagons: Array.isArray(data.wagons) ? data.wagons : [] };
}

const level = (state, skillId) => skillLevelFromXp(skillId, Number(state?.skills?.[skillId]) || 0);
const findWagon = (state, uid) => (Array.isArray(state?.wagons) ? state.wagons.find((w) => w && w.uid === uid) || null : null);
const wagonDef = (typeId) => catalog.wagons.find((w) => w && w.id === typeId) || null;

/** Dollars to pay the outlaws off for this wagon's current cargo. */
export function payoffCost(wagon) {
  return Math.max(TUNING.payoffMin, Math.round(cargoValue(wagon || {}) * TUNING.payoffFrac));
}

/**
 * Start a combat encounter.
 * @returns combatState
 */
export function startCombat(state, wagonUid, outlawStrength, rng) {
  const T = TUNING;
  const wagon = findWagon(state, wagonUid);
  const strength = Math.max(1, Math.min(10, Number(outlawStrength) || 1));
  const marks = level(state, "marksmanship");
  const animal = level(state, "animal_handling");
  const guards = Math.max(0, Number(wagon?.guards) || 0);
  const def = wagon ? wagonDef(wagon.type_id) : null;
  const baseHp = Number(def?.durability) || Number(wagon?.hp) || 80;

  const playerHp = Math.round(T.playerHpBase + baseHp * T.playerHpFrac + guards * T.guardHp + marks * T.marksHp);
  const outlawHp = Math.round(T.outlawHpBase + strength * T.outlawHpPerStrength);

  return {
    wagonUid,
    outlawStrength: strength,
    outlawHp,
    outlawMax: outlawHp,
    playerHp,
    playerMax: playerHp,
    ammo: 6,
    cover: false,
    status: "active",
    rounds: 0,
    log: [`Outlaws (strength ${strength}) block the trail.`],
    marksLevel: marks,
    marksBonus: skillBonus(state, "marksmanship"),
    animalLevel: animal,
    guards,
    payoffCost: payoffCost(wagon),
    paid: 0,
  };
}

/**
 * Apply a player action and resolve the outlaw response for one round.
 * actions: "shoot" | "take_cover" | "reload" | "flee" | "payoff"
 * Status afterwards: "active" | "won" | "lost" | "fled" | "paid"
 * @returns updated combatState
 */
export function playerAction(combatState, action, rng) {
  if (!combatState || combatState.status !== "active") return combatState;
  const T = TUNING;

  const next = { ...combatState, log: [...(combatState.log || [])], cover: false };
  next.rounds = (next.rounds || 0) + 1;

  const r = typeof rng === "function" ? rng : () => 0.5;
  const marks = Number(next.marksLevel) || 0;
  const animal = Number(next.animalLevel) || 0;
  const strength = Number(next.outlawStrength) || 1;

  if (action === "payoff") {
    next.status = "paid";
    next.paid = Number(next.payoffCost) || 0;
    next.log.push(`You hand over $${next.paid} and the outlaws let you pass.`);
    return next;
  }

  if (action === "reload") {
    next.ammo = 6;
    next.log.push("You break open the cylinder and reload.");
  } else if (action === "take_cover") {
    next.cover = true;
    next.log.push("You dive behind a rock and keep your head down.");
  } else if (action === "flee") {
    const hpRatio = next.playerHp / Math.max(1, next.playerMax);
    const chance = Math.max(T.fleeMin, Math.min(T.fleeMax,
      T.fleeBase + hpRatio * T.fleeHp + animal * T.fleeAnimal - strength * T.fleeStrength));
    if (r() < chance) {
      next.status = "fled";
      next.log.push("You cut the team loose and race clear of the ambush.");
      return next;
    }
    next.log.push("The outlaws cut you off, no clean escape.");
  } else if (action === "shoot") {
    if (next.ammo <= 0) {
      next.log.push("Click. Empty chambers, you need to reload.");
    } else {
      next.ammo -= 1;
      const hit = Math.min(T.hitMax, T.hitBase + (Number(next.marksBonus) || 0));
      if (r() < hit) {
        const dmg = Math.round(T.dmgBase + marks * T.dmgPerMark + r() * T.dmgSpread);
        next.outlawHp = Math.max(0, next.outlawHp - dmg);
        next.log.push(`Your shot hits hard for ${dmg}.`);
      } else {
        next.log.push("Your shot goes wide into the dust.");
      }
    }
  } else {
    next.log.push("You hesitate.");
  }

  // Guards fire every round, whatever you did.
  for (let i = 0; i < (Number(next.guards) || 0) && next.outlawHp > 0; i++) {
    if (r() < T.guardHit) {
      const dmg = Math.round(T.guardDmg + r() * 4);
      next.outlawHp = Math.max(0, next.outlawHp - dmg);
      next.log.push(`A guard puts a round in them for ${dmg}.`);
    }
  }
  if (next.outlawHp <= 0) {
    next.status = "won";
    next.log.push("The last outlaw drops. The trail is clear.");
    return next;
  }

  // Outlaw counter-attack
  const coverFactor = next.cover ? T.coverFactor : 1;
  const outlawHit = Math.min(T.outlawHitMax, T.outlawHitBase + strength * T.outlawHitPerStrength);
  if (r() < outlawHit) {
    const raw = Math.round(T.outlawDmgBase + strength * T.outlawDmgPerStrength + r() * T.outlawDmgSpread);
    const dmg = Math.max(1, Math.round(raw * coverFactor));
    next.playerHp = Math.max(0, next.playerHp - dmg);
    next.log.push(next.cover ? `Bullets crack the cover, you take ${dmg}.` : `A slug finds you for ${dmg}.`);
    if (next.playerHp <= 0) {
      next.status = "lost";
      next.log.push("You go down under the hail of lead.");
    }
  } else {
    next.log.push("Their shots kick dust past your boots.");
  }
  return next;
}

function takeCargo(wagon, fractionFn, roundFn) {
  const lost = {};
  const cargo = wagon.cargo && typeof wagon.cargo === "object" ? wagon.cargo : {};
  for (const [gid, qty] of Object.entries(cargo)) {
    const q = Number(qty) || 0;
    if (q <= 0) continue;
    const n = roundFn(q * fractionFn);
    if (n > 0) {
      lost[gid] = n;
      cargo[gid] = Math.max(0, q - n);
      if (cargo[gid] === 0) delete cargo[gid];
    }
  }
  wagon.cargo = cargo;
  return lost;
}

/**
 * Apply combat outcome to the game state.
 * Mutates state (wagon hp, cargo, cash).
 * @returns {won, paid, lootCash, cargoLost, damage}
 */
export function resolve(state, wagonUid, combatState) {
  const result = { won: false, paid: 0, lootCash: 0, cargoLost: {}, damage: 0 };
  if (!state || !combatState) return result;
  const wagon = findWagon(state, wagonUid);
  if (!wagon) return result;

  const strength = Number(combatState.outlawStrength) || 1;
  const status = combatState.status || "active";
  const hurt = (dmg) => {
    result.damage = dmg;
    wagon.hp = Math.max(0, (Number(wagon.hp) || 0) - dmg);
  };

  if (status === "won") {
    result.won = true;
    const hpRatio = Math.max(0, combatState.outlawMax ? combatState.outlawHp / combatState.outlawMax : 0);
    result.lootCash = Math.round(strength * 28 + (1 - hpRatio) * 15 + strength * 8);
    wagon.cash = Math.max(0, Math.round(Number(wagon.cash) || 0)) + result.lootCash;
    hurt(Math.round(strength * 1.5));
  } else if (status === "paid") {
    // Take what was agreed, or everything the player has if cash somehow fell short.
    result.paid = Math.min(Number(combatState.paid) || 0, Math.max(0, Math.round(Number(wagon.cash) || 0)));
    wagon.cash = Math.max(0, Math.round(Number(wagon.cash) || 0)) - result.paid;
  } else if (status === "lost") {
    result.cargoLost = takeCargo(wagon, Math.min(0.85, 0.35 + strength * 0.08), (x) => Math.max(1, Math.round(x)));
    hurt(Math.round(18 + strength * 9));
  } else if (status === "fled") {
    result.cargoLost = takeCargo(wagon, Math.min(0.3, 0.08 + strength * 0.03), Math.round);
    hurt(Math.round(6 + strength * 3));
  } else {
    hurt(Math.round(strength * 3)); // unresolved: modest damage only
  }

  const def = wagonDef(wagon.type_id);
  if (def && Number.isFinite(def.durability)) wagon.hp = Math.min(wagon.hp, def.durability);
  return result;
}
