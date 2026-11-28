// Combat modal. Shown whenever api.combat() returns a combatState; hidden when it returns null.
// api needs: combat() -> combatState|null, combatAction(action) -> combatState,
//   combatResolve() -> {won, lootCash, cargoLost, damage}. It is called once, applies the result to state, and must clear combat() to null.
// combatState: {outlawHp, outlawMax, playerHp, playerMax, ammo, cover, status:"active"|"won"|"lost"|"fled", rounds, log[]}
import { money, num, pretty } from './fmt.js';

let root, api, box, last = '', result = null;

export function mount(rootEl, state, a) {
  root = rootEl; api = a;
  box = document.createElement('div');
  box.className = 'modal'; box.hidden = true;
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Outlaw attack');
  root.appendChild(box);
  box.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.act) api.combatAction(b.dataset.act);
    else if (b.dataset.done) result = null;
    else if (b.dataset.finish) result = api.combatResolve();
    render();
  };
}

export function update() { render(); }

const bar = (v, max, cls) => `<div class="cap ${cls}" role="img" aria-label="${num(v)} of ${num(max)}"><i style="width:${Math.max(0, Math.min(100, v / max * 100))}%"></i></div>`;

function render() {
  if (!box) return;
  const c = api.combat();
  if (!c && !result) { if (!box.hidden) { box.hidden = true; last = ''; } return; }
  let html;
  if (result) {
    const lost = Object.entries(result.cargoLost || {}).map(([g, q]) => `${num(q)} ${pretty(g)}`).join(', ');
    html = `<h3>${result.won ? 'The outlaws are beaten' : 'You lost the fight'}</h3>
      ${result.lootCash ? `<p class="pos">Loot: ${money(result.lootCash)}</p>` : ''}
      ${lost ? `<p class="neg">Cargo lost: ${lost}</p>` : ''}
      ${result.damage ? `<p class="neg">Wagon damage: ${num(result.damage)}</p>` : ''}
      <button class="btn" data-done="1">Continue</button>`;
  } else {
    const over = c.status !== 'active';
    const msg = { won: 'The outlaws are down.', lost: 'You are overwhelmed.', fled: 'You got away.' }[c.status];
    html = `<h3>Outlaws!</h3>
      <small>Outlaws</small>${bar(c.outlawHp, c.outlawMax, 'foe')}
      <small>Your crew</small>${bar(c.playerHp, c.playerMax, 'me')}
      <p class="sub">Ammo ${c.ammo}${c.cover ? ' | In cover' : ''}</p>
      <ul class="clog">${(c.log || []).slice(-4).map(l => `<li>${l}</li>`).join('')}</ul>
      ${over ? `<p><b>${msg}</b></p><button class="btn" data-finish="1">Continue</button>` : `<div class="acts">
        <button class="btn" data-act="shoot" ${c.ammo > 0 ? '' : 'disabled'}>Shoot</button>
        <button class="btn" data-act="take_cover">Take cover</button>
        <button class="btn" data-act="reload" ${c.ammo >= 6 ? 'disabled' : ''}>Reload</button>
        <button class="btn" data-act="flee">Flee</button></div>`}`;
  }
  if (html === last) return;
  last = html; box.innerHTML = html; box.hidden = false;
}
