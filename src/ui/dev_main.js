// DEV ONLY: stand-in for main.js. It owns the clock; UI modules only receive `now`.
import { createMock } from './mock.js';
import * as hud from './hud.js';
import * as map from './map_view.js';
import * as market from './market_ui.js';
import * as inventory from './inventory_ui.js';
import * as contracts from './contracts_ui.js';
import * as combat from './combat_ui.js';

const root = document.getElementById('app');
const { state, api, tick } = createMock(Date.now());

hud.mount(root, state, api);
map.mount(root.querySelector('#p-map'), state, api);
market.mount(root.querySelector('#p-market'), state, api);
inventory.mount(root.querySelector('#p-wagons'), state, api);
contracts.mount(root.querySelector('#p-contracts'), state, api);
combat.mount(root.querySelector('#app'), state, api);
window.fight = () => api.startFight(); // dev: type fight() in the console

function slow() { // once per second (D11)
  const now = Date.now();
  tick(now);
  hud.update(state, now);
  market.update(state, now);
  inventory.update(state, now);
  contracts.update(state, now);
  combat.update(state, now);
}
slow();
setInterval(slow, 1000);

(function frame() { // map redraws only when dirty or a wagon is moving
  map.update(state, Date.now());
  requestAnimationFrame(frame);
})();
