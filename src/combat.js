// combat.js
const SKILL_IDS = ["trailcraft", "marksmanship", "bargaining", "animal_handling"];

let catalog = {
  skills: [],
  wagons: [],
};

export function init(data) {
  if (!data || typeof data !== "object") return;
  catalog = {
    skills: Array.isArray(data.skills) ? data.skills : [],
    wagons: Array.isArray(data.wagons) ? data.wagons : [],
  };
}

function skillLevel(state, skillId) {
  const xp = Number(state?.skills?.[skillId]) || 0;
  const def = catalog.skills.find((s) => s && s.id === skillId);
  if (!def || !Array.isArray(def.xp_curve) || def.xp_curve.length < 2) {
    return Math.min(5, Math.floor(xp / 100));
  }
  const [base, growth] = def.xp_curve;
  const max = Number(def.max_level) || 5;
  let level = 0;
  let need = base;
  let remaining = xp;
  while (level < max && remaining >= need) {
    remaining -= need;
    level += 1;
    need = Math.round(need * (growth || 1.5));
  }
  return level;
}

function findWagon(state, wagonUid) {
  if (!state || !Array.isArray(state.wagons)) return null;
  return state.wagons.find((w) => w && w.uid === wagonUid) || null;
}

function wagonDef(typeId) {
  return catalog.wagons.find((w) => w && w.id === typeId) || null;
}

/**
 * Start a combat encounter.
 * @returns combatState
 */
export function startCombat(state, wagonUid, outlawStrength, rng) {
  const wagon = findWagon(state, wagonUid);
  const strength = Math.max(1, Math.min(10, Number(outlawStrength) || 1));
  const marks = skillLevel(state, "marksmanship");
  const guards = Math.max(0, Number(wagon?.guards) || 0);
  const def = wagon ? wagonDef(wagon.type_id) : null;
  const baseHp = Number(def?.durability) || Number(wagon?.hp) || 80;

  const playerHp = Math.round(baseHp * 0.45 + guards * 18 + marks * 6);
  const outlawHp = Math.round(strength * 22 + 8);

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
    guards,
  };
}

/**
 * Apply a player action and resolve the outlaw response for one round.
 * actions: "shoot" | "take_cover" | "flee" | "reload"
 * @returns updated combatState
 */
export function playerAction(combatState, action, rng) {
  if (!combatState || combatState.status !== "active") {
    return combatState;
  }

  const next = {
    ...combatState,
    log: [...(combatState.log || [])],
    cover: false,
  };
  next.rounds = (next.rounds || 0) + 1;

  const r = typeof rng === "function" ? rng : () => 0.5;
  const marks = Number(next.marksLevel) || 0;
  const strength = Number(next.outlawStrength) || 1;

  if (action === "reload") {
    next.ammo = 6;
    next.log.push("You break open the cylinder and reload.");
  } else if (action === "take_cover") {
    next.cover = true;
    next.log.push("You dive behind a rock and keep your head down.");
  } else if (action === "flee") {
    // Chance scales with remaining playerHp ratio and inversely with outlaw strength
    const hpRatio = next.playerHp / Math.max(1, next.playerMax);
    const fleeChance = Math.min(0.85, 0.35 + hpRatio * 0.35 - strength * 0.04);
    if (r() < fleeChance) {
      next.status = "fled";
      next.log.push("You cut the team loose and race clear of the ambush.");
      return next;
    }
    next.log.push("The outlaws cut you off — no clean escape.");
  } else if (action === "shoot") {
    if (next.ammo <= 0) {
      next.log.push("Click. Empty chambers — you need to reload.");
    } else {
      next.ammo -= 1;
      const hitChance = Math.min(0.92, 0.38 + marks * 0.07 + (next.cover ? 0.05 : 0));
      if (r() < hitChance) {
        const dmg = Math.round(9 + marks * 2.2 + r() * 8);
        next.outlawHp = Math.max(0, next.outlawHp - dmg);
        next.log.push(`Your shot hits hard for ${dmg}.`);
        if (next.outlawHp <= 0) {
          next.status = "won";
          next.log.push("The last outlaw drops. The trail is clear.");
          return next;
        }
      } else {
        next.log.push("Your shot goes wide into the dust.");
      }
    }
  } else {
    next.log.push("You hesitate.");
  }

  // Outlaw counter-attack (unless already resolved)
  if (next.status === "active") {
    const coverFactor = next.cover ? 0.45 : 1;
    const baseOutlawHit = Math.min(0.88, 0.42 + strength * 0.07);
    if (r() < baseOutlawHit) {
      const raw = Math.round(6 + strength * 3.5 + r() * 7);
      const dmg = Math.max(1, Math.round(raw * coverFactor));
      next.playerHp = Math.max(0, next.playerHp - dmg);
      next.log.push(
        next.cover
          ? `Bullets crack the cover — you take ${dmg}.`
          : `A slug finds you for ${dmg}.`
      );
      if (next.playerHp <= 0) {
        next.status = "lost";
        next.log.push("You go down under the hail of lead.");
      }
    } else {
      next.log.push("Their shots kick dust past your boots.");
    }
  }

  return next;
}

/**
 * Apply combat outcome to the game state.
 * Mutates state (wagon hp, cargo, cash via returned loot).
 * @returns {won, lootCash, cargoLost, damage}
 */
export function resolve(state, wagonUid, combatState) {
  const result = {
    won: false,
    lootCash: 0,
    cargoLost: {},
    damage: 0,
  };

  if (!state || !combatState) return result;

  const wagon = findWagon(state, wagonUid);
  if (!wagon) return result;

  const strength = Number(combatState.outlawStrength) || 1;
  const status = combatState.status || "active";

  if (status === "won") {
    result.won = true;
    // Loot scales with outlaw strength; small random component via remaining hp ratio
    const hpRatio = Math.max(0, combatState.outlawMax ? combatState.outlawHp / combatState.outlawMax : 0);
    result.lootCash = Math.round(strength * 28 + (1 - hpRatio) * 15 + strength * 8);
    state.cash = (Number(state.cash) || 0) + result.lootCash;
    // Light residual damage even on win
    const residual = Math.round(strength * 1.5);
    result.damage = residual;
    wagon.hp = Math.max(0, (Number(wagon.hp) || 0) - residual);
  } else if (status === "lost") {
    result.won = false;
    // Heavy cargo loss and wagon damage
    const lossFraction = Math.min(0.85, 0.35 + strength * 0.08);
    const cargo = wagon.cargo && typeof wagon.cargo === "object" ? wagon.cargo : {};
    for (const [gid, qty] of Object.entries(cargo)) {
      const q = Number(qty) || 0;
      if (q <= 0) continue;
      const lost = Math.max(1, Math.round(q * lossFraction));
      result.cargoLost[gid] = lost;
      cargo[gid] = Math.max(0, q - lost);
      if (cargo[gid] === 0) delete cargo[gid];
    }
    wagon.cargo = cargo;
    const dmg = Math.round(18 + strength * 9);
    result.damage = dmg;
    wagon.hp = Math.max(0, (Number(wagon.hp) || 0) - dmg);
  } else if (status === "fled") {
    result.won = false;
    // Partial cargo loss + moderate damage
    const lossFraction = Math.min(0.4, 0.12 + strength * 0.04);
    const cargo = wagon.cargo && typeof wagon.cargo === "object" ? wagon.cargo : {};
    for (const [gid, qty] of Object.entries(cargo)) {
      const q = Number(qty) || 0;
      if (q <= 0) continue;
      const lost = Math.round(q * lossFraction);
      if (lost > 0) {
        result.cargoLost[gid] = lost;
        cargo[gid] = Math.max(0, q - lost);
        if (cargo[gid] === 0) delete cargo[gid];
      }
    }
    wagon.cargo = cargo;
    const dmg = Math.round(8 + strength * 4);
    result.damage = dmg;
    wagon.hp = Math.max(0, (Number(wagon.hp) || 0) - dmg);
  } else {
    // Still active / unresolved — apply modest damage only
    const dmg = Math.round(strength * 3);
    result.damage = dmg;
    wagon.hp = Math.max(0, (Number(wagon.hp) || 0) - dmg);
  }

  // Ensure hp never exceeds durability
  const def = wagonDef(wagon.type_id);
  if (def && Number.isFinite(def.durability)) {
    wagon.hp = Math.min(wagon.hp, def.durability);
  }

  return result;
}