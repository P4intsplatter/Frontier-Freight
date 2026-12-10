// transfer.js: move a save between devices as a short code or a .json file. Pure engine module
// (no DOM, Date.now(), Math.random()); `now` is passed in where needed.
//
//   code:  FF1.<base64url of deflate-raw JSON>.<crc32 hex>
//          "compact" codes leave out town market stock (85% of a save). migrate() rebuilds it from the
//          game seed and the economy recovers on its own, so a transfer only resets prices.
//   file:  plain JSON {format, version, state} with everything in it.
//
// state.init(data) must have been called first (migrate() needs the catalog).
import { migrate } from './state.js';
import { totalCash } from './purse.js';

export const FORMAT = 'frontier-freight-save';
export const PREFIX = 'FF1';
export const SUPPORTED_VERSION = 1;
const MAX_CHARS = 2_000_000;

// ---------- small codec helpers ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32hex(str) {
  let c = 0xffffffff;
  for (let i = 0; i < str.length; i++) c = CRC_TABLE[(c ^ str.charCodeAt(i)) & 0xff] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

function toB64Url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(str) {
  const b = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const w = stream.writable.getWriter();
  w.write(bytes);
  w.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}
const deflate = (bytes) => pipe(bytes, new CompressionStream('deflate-raw'));
const inflate = (bytes) => pipe(bytes, new DecompressionStream('deflate-raw'));

const fail = (error) => ({ ok: false, error });

// ---------- encode ----------
/** A save code. compact (default) drops town stock; pass {compact:false} to keep everything. */
export async function encodeSave(state, { compact = true } = {}) {
  const s = migrate(state);
  if (compact) delete s.towns;
  const json = JSON.stringify({ f: FORMAT, k: compact ? 'c' : 'f', s });
  const b64 = toB64Url(await deflate(new TextEncoder().encode(json)));
  return `${PREFIX}.${b64}.${crc32hex(b64)}`;
}

/** Text for a downloadable .json file (full save). */
export function fileText(state) {
  const s = migrate(state);
  return JSON.stringify({ format: FORMAT, version: s.version, state: s }, null, 1);
}

// ---------- decode ----------
/**
 * Read a code, a file's text, or a bare save object.
 * opts.wagonTypes: optional Set of valid wagon type ids; saves with unknown wagons are rejected.
 * @returns {ok:true, state, compact} | {ok:false, error}
 */
export async function decodeSave(text, opts = {}) {
  if (typeof text !== 'string') return fail('Nothing to import.');
  let t = text.trim();
  if (!t) return fail('Nothing to import.');
  if (t.length > MAX_CHARS) return fail('That is too large to be a save.');

  let obj;
  try {
    if (t.startsWith('{')) {
      obj = JSON.parse(t);
    } else {
      t = t.replace(/\s+/g, '');
      const m = /^FF1\.([A-Za-z0-9_-]+)\.([0-9a-f]{8})$/.exec(t);
      if (!m) {
        return fail(t.startsWith(`${PREFIX}.`)
          ? 'The code is damaged or cut off. Copy it again in full.'
          : 'That does not look like a Frontier Freight save code.');
      }
      if (crc32hex(m[1]) !== m[2]) return fail('The code is damaged or cut off. Copy it again in full.');
      obj = JSON.parse(new TextDecoder().decode(await inflate(fromB64Url(m[1]))));
    }
  } catch (e) {
    return fail('Could not read that save.');
  }

  let raw, compact = false;
  if (obj && obj.f === FORMAT && obj.s) { raw = obj.s; compact = obj.k === 'c'; }
  else if (obj && obj.format === FORMAT && obj.state) raw = obj.state;
  else if (obj && Array.isArray(obj.wagons) && ('cash' in obj || obj.wagons.some((w) => w && 'cash' in w))) raw = obj; // a bare save object
  else return fail('That is not a Frontier Freight save.');

  if (!raw || typeof raw !== 'object') return fail('That is not a Frontier Freight save.');
  if ((Number(raw.version) || 1) > SUPPORTED_VERSION) return fail('This save is from a newer version of the game. Update the game first.');
  if (!Array.isArray(raw.wagons) || raw.wagons.length === 0) return fail('That save has no wagons.');
  // money is on each wagon now (older saves kept one number in raw.cash); either must be a real number
  if ('cash' in raw && !Number.isFinite(Number(raw.cash))) return fail('That save is damaged (bad cash value).');
  if (raw.wagons.some((w) => w && 'cash' in w && !Number.isFinite(Number(w.cash)))) return fail('That save is damaged (bad cash value).');
  if (opts.wagonTypes && raw.wagons.some((w) => !opts.wagonTypes.has(w && w.type_id))) {
    return fail('That save uses a wagon this version of the game does not have.');
  }
  return { ok: true, state: migrate(raw), compact };
}

// ---------- after decoding ----------
/**
 * Make an imported save safe to run on this device's clock. If the other device's clock ran ahead,
 * timestamps would be in the future: pull the last tick and any trip back to `now`.
 */
export function prepareImport(state, now) {
  const s = JSON.parse(JSON.stringify(state));
  if (Number.isFinite(now)) {
    if (s.lastTick_ms > now) s.lastTick_ms = now;
    if (s.market_ms > now) s.market_ms = now;
    for (const e of Object.values(s.seen || {})) if (e.at_ms > now) e.at_ms = now;
    for (const w of s.wagons) {
      const trip = w.trip;
      if (trip && trip.depart_ms > now) {
        const shift = trip.depart_ms - now;
        trip.depart_ms -= shift;
        trip.eta_ms -= shift;
        for (const ev of trip.events || []) if (Number.isFinite(ev.trigger_ms)) ev.trigger_ms -= shift;
      }
    }
  }
  return s;
}

/** What the player needs to see when deciding between two saves. */
export function summarize(state) {
  const meta = state.meta || {};
  return {
    level: state.level,
    cash: totalCash(state),
    wagons: state.wagons.length,
    seed: state.seed,
    savedAt_ms: Number(meta.savedAt_ms) || 0,
    rev: Number(meta.rev) || 0,
    deviceId: meta.deviceId || '',
  };
}

/** 'different_game' | 'newer' | 'older' | 'same': how `incoming` relates to `local` (same seed = same game). */
export function compare(local, incoming) {
  if (local.seed !== incoming.seed) return 'different_game';
  const a = Number(local.meta && local.meta.savedAt_ms) || 0;
  const b = Number(incoming.meta && incoming.meta.savedAt_ms) || 0;
  return b > a ? 'newer' : b < a ? 'older' : 'same';
}
