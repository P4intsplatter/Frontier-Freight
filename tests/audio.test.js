import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAudio, FILES, VOLUME, MUTE_KEY } from '../src/ui/audio.js';

// ---- minimal fakes (no browser needed)
function fakeEnv({ failFiles = [], noAudioContext = false, storageValue = null } = {}) {
  const sources = [];
  const store = { v: storageValue };
  class FakeParam {
    constructor() { this.value = 0; this.calls = []; }
    setValueAtTime(v) { this.value = v; this.calls.push(['set', v]); }
    linearRampToValueAtTime(v) { this.value = v; this.calls.push(['ramp', v]); }
    setTargetAtTime(v) { this.value = v; this.calls.push(['target', v]); }
    cancelScheduledValues() {}
  }
  class FakeGain { constructor() { this.gain = new FakeParam(); } connect() {} }
  class FakeSource {
    constructor() { this.loop = false; this.started = false; this.stopped = false; sources.push(this); }
    connect() {} start() { this.started = true; } stop() { this.stopped = true; }
  }
  class FakeCtx {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {}; FakeCtx.last = this; }
    createGain() { return new FakeGain(); }
    createBufferSource() { return new FakeSource(); }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async decodeAudioData(buf) { return { id: new TextDecoder().decode(buf) }; }
  }
  const listeners = {};
  const btn = { style: {}, attrs: {}, text: '', listeners: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(e, f) { this.listeners[e] = f; } };
  Object.defineProperty(btn, 'textContent', { get() { return this.text; }, set(v) { this.text = v; } });
  const document = {
    hidden: false, body: { appendChild(el) { document.mounted = el; } },
    createElement: () => btn,
    addEventListener(e, f) { (listeners[e] ||= []).push(f); },
  };
  const fetchFn = async (url) => {
    if (failFiles.some((f) => url.includes(f))) return { ok: false };
    return { ok: true, arrayBuffer: async () => new TextEncoder().encode(url).buffer };
  };
  const storage = { getItem: () => store.v, setItem: (k, v) => { assert.equal(k, MUTE_KEY); store.v = v; } };
  const env = { document, window: noAudioContext ? {} : { AudioContext: FakeCtx }, fetch: fetchFn, storage };
  return { env, sources, listeners, btn, store, ctx: () => FakeCtx.last };
}
const tap = async (f) => { for (const fn of f.listeners.pointerdown || []) await fn(); await new Promise((r) => setTimeout(r, 5)); };

// ---- the sound files exist and are small
for (const [name, url] of Object.entries(FILES)) {
  const path = new URL(`../${url}`, import.meta.url);
  assert.ok(fs.existsSync(path), `${url} exists`);
  assert.ok(fs.statSync(path).size < 200 * 1024, `${url} is under 200 KB`);
  assert.ok(url.endsWith('.ogg'));
  assert.ok(VOLUME[name] > 0 && VOLUME[name] <= 1);
}

// ---- nothing happens before the first tap; then buffers load and ambient starts
{
  const f = fakeEnv();
  const a = createAudio(f.env);
  const btn = a.mount();
  assert.equal(f.sources.length, 0);
  assert.equal(a._state().unlocked, false);
  assert.equal(a.play('cash'), false, 'cannot play before unlock');
  assert.equal(btn.attrs['aria-pressed'], 'false');

  await tap(f);
  assert.deepEqual(a._state().buffers.sort(), Object.keys(FILES).sort());
  assert.deepEqual(a._state().loops, ['ambient']);
  const amb = f.sources[0];
  assert.equal(amb.loop, true);
  assert.equal(amb.started, true);

  assert.equal(a.play('cash'), true);
  assert.equal(f.sources.at(-1).loop, false);
  assert.equal(f.sources.at(-1).started, true);
  assert.equal(a.play('nope'), false);
}

// ---- the travel loop follows setTraveling, including calls made before unlock
{
  const f = fakeEnv();
  const a = createAudio(f.env);
  a.mount();
  a.setTraveling(true); // before the first tap
  await tap(f);
  assert.deepEqual(a._state().loops.sort(), ['ambient', 'travel']);
  const travel = f.sources.find((s) => s.loop && s !== f.sources[0]);
  a.setTraveling(false);
  assert.deepEqual(a._state().loops, ['ambient']);
  assert.equal(travel.stopped, true);
  a.setTraveling(true);
  assert.deepEqual(a._state().loops.sort(), ['ambient', 'travel']);
}

// ---- mute: silences effects, drops the travel loop, persists, and un-mutes cleanly
{
  const f = fakeEnv();
  const a = createAudio(f.env);
  const btn = a.mount();
  await tap(f);
  a.setTraveling(true);
  a.setMuted(true);
  assert.equal(a.isMuted(), true);
  assert.equal(f.store.v, '1');
  assert.equal(a.play('gunshot'), false, 'muted effects do not play');
  assert.deepEqual(a._state().loops, ['ambient'], 'travel loop stops while muted');
  assert.equal(btn.attrs['aria-pressed'], 'true');
  assert.equal(f.ctx().createGain().gain.value, 0); // sanity: fake params start at 0

  await btn.listeners.click(); // the button toggles back on
  assert.equal(a.isMuted(), false);
  assert.equal(f.store.v, '0');
  assert.equal(a.play('gunshot'), true);
  assert.deepEqual(a._state().loops.sort(), ['ambient', 'travel'], 'travel loop returns after un-muting');
}

// ---- a saved mute setting is respected on the next visit
{
  const f = fakeEnv({ storageValue: '1' });
  const a = createAudio(f.env);
  a.mount();
  assert.equal(a.isMuted(), true);
  await tap(f);
  assert.equal(a.play('cash'), false);
}

// ---- failure modes stay quiet
{
  const missing = fakeEnv({ failFiles: ['gunshot'] });
  const a = createAudio(missing.env);
  a.mount();
  await tap(missing);
  assert.ok(!a._state().buffers.includes('gunshot'));
  assert.equal(a.play('gunshot'), false);
  assert.equal(a.play('cash'), true, 'other sounds still work');

  const none = fakeEnv({ noAudioContext: true });
  const b = createAudio(none.env);
  b.mount();
  await tap(none);
  assert.equal(b.play('cash'), false);
  b.setTraveling(true);
  b.setMuted(true);
}

// ---- hiding the tab suspends audio
{
  const f = fakeEnv();
  const a = createAudio(f.env);
  a.mount();
  await tap(f);
  f.env.document.hidden = true;
  for (const fn of f.listeners.visibilitychange) fn();
  assert.equal(f.ctx().state, 'suspended');
  f.env.document.hidden = false;
  for (const fn of f.listeners.visibilitychange) fn();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(f.ctx().state, 'running');
}

console.log('audio.test.js OK');
