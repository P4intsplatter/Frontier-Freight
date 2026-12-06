// Skills tab: player level plus the four skills with level, XP bar and effect text.
// api needs: skills() -> {player:{level,xp,need,pct}, skills:[{id,name,level,max,into,need,pct,effect,now}]}
import { num } from './fmt.js';

let root, api, last = '';

export function mount(rootEl, state, a) {
  root = rootEl; api = a;
  root.innerHTML = '<div class="sk"></div>';
  render();
}

export function update() { render(); }

const bar = (pct, label) =>
  `<div class="cap" role="img" aria-label="${label}"><i style="width:${Math.round(Math.max(0, Math.min(1, pct)) * 100)}%"></i></div>`;

function skill(s) {
  const maxed = s.level >= s.max;
  const prog = maxed ? 'Max level' : `${num(s.into)} / ${num(s.need)} XP to level ${s.level + 1}`;
  return `<div class="card sk-card"><div class="sk-head" style="display:flex;justify-content:space-between;gap:8px"><b>${s.name}</b><span>Level ${s.level} / ${s.max}</span></div>
    ${bar(s.pct, prog)}<small>${prog}</small>
    <small>${s.effect}</small><small class="pos">${s.now}</small></div>`;
}

function render() {
  if (!root) return;
  const { player, skills } = api.skills();
  const pNeed = player.need > 0 ? `${num(player.xp)} / ${num(player.need)} XP to level ${player.level + 1}` : 'Max level';
  const html = `<div class="card sk-card"><div class="sk-head" style="display:flex;justify-content:space-between;gap:8px"><b>Player</b><span>Level ${player.level}</span></div>
    ${bar(player.pct, pNeed)}<small>${pNeed}</small>
    <small>Higher levels unlock bigger wagons and better goods. All XP comes from your skills.</small></div>
    ${skills.map(skill).join('')}`;
  if (html === last) return;
  last = html;
  root.querySelector('.sk').innerHTML = html;
}
