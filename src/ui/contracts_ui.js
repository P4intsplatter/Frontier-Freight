// Contracts tab: available and active freight contracts.
// api needs: contracts(now) -> {available:[V], active:[V]}, acceptContract(id) -> {ok, error?},
//            deliverContract(id) -> {ok, reward?, error?}, data.goods
// V = {id, title, goodId, qty, fromName, toName, reward, deadlineMs|null, minLevel, locked, canDeliver}
import { money, num, dur, pretty, ART } from './fmt.js';

let root, api, S, N = 0, last = '', note = { text: '', good: true };

export function mount(rootEl, state, a) {
  root = rootEl; api = a; S = state;
  root.innerHTML = '<p class="note" role="status"></p><div class="ct"></div>';
  root.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.accept) {
      const r = api.acceptContract(b.dataset.accept);
      note = r.ok ? { text: 'Contract accepted.', good: true } : { text: r.error || 'Could not accept.', good: false };
    } else if (b.dataset.deliver) {
      const r = api.deliverContract(b.dataset.deliver);
      note = r.ok ? { text: `Delivered. Earned ${money(r.reward)}.`, good: true } : { text: r.error || 'Could not deliver.', good: false };
    }
    render();
  };
  render();
}

export function update(state, now) { S = state; N = now; render(); }

function card(c, active) {
  const g = api.data.goods.find(x => x.id === c.goodId) || { name: pretty(c.goodId) };
  const left = c.deadlineMs ? ` | ${c.deadlineMs > N ? dur(c.deadlineMs - N) + ' left' : 'Overdue'}` : '';
  const btn = active
    ? `<button class="btn" data-deliver="${c.id}" ${c.canDeliver ? '' : 'disabled'}>Deliver</button>`
    : `<button class="btn" data-accept="${c.id}" ${c.locked ? 'disabled' : ''}>${c.locked ? `Level ${c.minLevel}` : 'Accept'}</button>`;
  return `<div class="row ct-row"><img src="${ART.good(c.goodId)}" alt="" width="40" height="40" onerror="this.style.visibility='hidden'">
    <div class="nm"><b>${c.title}</b><small>${num(c.qty)} ${g.name}: ${c.fromName} to ${c.toName}${left}</small>
    <small>Reward ${money(c.reward)}</small></div>${btn}</div>`;
}

function render() {
  if (!root) return;
  const { available, active } = api.contracts(N);
  const html = `<h2 class="sec">Active</h2>${active.map(c => card(c, true)).join('') || '<p class="empty">No active contracts.</p>'}
    <h2 class="sec">Available</h2>${available.map(c => card(c, false)).join('') || '<p class="empty">No contracts posted right now.</p>'}`;
  const key = html + note.text + note.good;
  if (key === last) return;
  last = key;
  root.querySelector('.ct').innerHTML = html;
  const n = root.querySelector('.note'); n.textContent = note.text; n.className = 'note ' + (note.good ? 'pos' : 'neg');
}
