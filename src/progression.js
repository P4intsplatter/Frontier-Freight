// progression.js
let catalog = {
  skills: [],
  wagons: [],
  goods: [],
};

export function init(data) {
  if (!data || typeof data !== "object") return;
  catalog = {
    skills: Array.isArray(data.skills) ? data.skills : [],
    wagons: Array.isArray(data.wagons) ? data.wagons : [],
    goods: Array.isArray(data.goods) ? data.goods : [],
  };
}

function skillDef(skillId) {
  return catalog.skills.find((s) => s && s.id === skillId) || null;
}

// Fallback effect sizes, identical to data/skills.json, used when skills data is not loaded (tests).
const DEFAULT_PER_LEVEL = { trailcraft: 0.04, marksmanship: 0.06, bargaining: 0.03, animal_handling: 0.035 };

// Walk the xp curve: level reached, XP into the current level, XP needed for the next one.
function walk(skillId, xp) {
  const def = skillDef(skillId);
  const rawXp = Math.max(0, Number(xp) || 0);
  if (!def || !Array.isArray(def.xp_curve) || def.xp_curve.length < 2) {
    const max = 5;
    const level = Math.min(max, Math.floor(rawXp / 100));
    return { level, max, into: level >= max ? 0 : rawXp - level * 100, need: level >= max ? 0 : 100 };
  }
  const [base, growth] = def.xp_curve.map(Number);
  const max = Number(def.max_level) || 10;
  let level = 0;
  let need = base > 0 ? base : 80;
  let remaining = rawXp;
  const g = growth > 1 ? growth : 1.4;
  while (level < max && remaining >= need) {
    remaining -= need;
    level += 1;
    need = Math.round(need * g);
  }
  return level >= max ? { level, max, into: 0, need: 0 } : { level, max, into: remaining, need };
}

/**
 * Compute current level for a skill from its XP.
 * Uses xp_curve: [base, growth]. Level starts at 0.
 */
export function skillLevelFromXp(skillId, xp) {
  return walk(skillId, xp).level;
}

/** {level, max, into, need, pct}: progress toward the next level (need is 0 at max level). */
export function skillProgress(skillId, xp) {
  const w = walk(skillId, xp);
  return { ...w, pct: w.need > 0 ? Math.min(1, w.into / w.need) : 1 };
}

/** Fractional bonus from a skill: level * effect.per_level (e.g. 0.12 = +12%). */
export function skillBonus(state, skillId) {
  const def = skillDef(skillId);
  const per = Number(def?.effect?.per_level);
  const perLevel = Number.isFinite(per) ? per : DEFAULT_PER_LEVEL[skillId] || 0;
  return skillLevelFromXp(skillId, state?.skills?.[skillId]) * perLevel;
}

/** Player level progress. Same curve as addXp: 100 * level^1.6, capped at level 30. */
export function playerProgress(state) {
  const level = Math.max(1, Number(state?.level) || 1);
  const xp = Math.max(0, Number(state?.xp) || 0);
  const need = level >= 30 ? 0 : Math.round(100 * Math.pow(level, 1.6));
  return { level, xp, need, pct: need > 0 ? Math.min(1, xp / need) : 1 };
}

/**
 * Add XP to a skill. Mutates state.skills[skillId].
 * @returns {{ leveledUp: boolean, newLevel: number, oldLevel: number }}
 */
export function addXp(state, skillId, amount) {
  const result = { leveledUp: false, newLevel: 0, oldLevel: 0 };
  if (!state || typeof state !== "object") return result;
  if (!state.skills || typeof state.skills !== "object") {
    state.skills = {};
  }

  const id = String(skillId || "");
  if (!id) return result;

  const prevXp = Number(state.skills[id]) || 0;
  const add = Math.max(0, Number(amount) || 0);
  const oldLevel = skillLevelFromXp(id, prevXp);

  state.skills[id] = prevXp + add;
  const newLevel = skillLevelFromXp(id, state.skills[id]);

  result.oldLevel = oldLevel;
  result.newLevel = newLevel;
  result.leveledUp = newLevel > oldLevel;

  // Also feed a portion into global player XP / level (keeps state.level in sync)
  if (add > 0) {
    const globalGain = Math.round(add * 0.35);
    state.xp = (Number(state.xp) || 0) + globalGain;
    // Simple global level curve: 100 * level^1.6
    let lvl = Number(state.level) || 1;
    let need = Math.round(100 * Math.pow(lvl, 1.6));
    while (state.xp >= need && lvl < 30) {
      state.xp -= need;
      lvl += 1;
      need = Math.round(100 * Math.pow(lvl, 1.6));
    }
    state.level = lvl;
  }

  return result;
}

/**
 * Return currently unlocked wagons and goods based on player level.
 * @returns {{ wagons: string[], goods: string[] }}
 */
export function unlocked(state) {
  const level = Math.max(1, Number(state?.level) || 1);
  const wagons = [];
  for (const w of catalog.wagons) {
    if (!w || !w.id) continue;
    const req = Number(w.unlock_level) || 1;
    if (req <= level) wagons.push(w.id);
  }

  // Goods unlock by tier: tier 1 always, tier 2 at level 5, tier 3 at level 12
  const goods = [];
  for (const g of catalog.goods) {
    if (!g || !g.id) continue;
    const tier = Number(g.tier) || 1;
    if (tier <= 1) {
      goods.push(g.id);
    } else if (tier === 2 && level >= 5) {
      goods.push(g.id);
    } else if (tier >= 3 && level >= 12) {
      goods.push(g.id);
    }
  }

  return { wagons, goods };
}