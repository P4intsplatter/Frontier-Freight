// Settings modal: back up and move a game between devices, undo an import, start a new game.
// api needs: exportCode() -> Promise<string>, exportFile() -> {filename, text},
//   previewImport(text) -> Promise<{ok:false,error} | {ok:true, compact, relation, current, incoming}>,
//   applyImport() -> {ok, error?}, hasBackup() -> bool, undoImport() -> {ok, error?}, newGame() -> {ok},
//   storagePersisted() -> Promise<boolean|null>, requestPersist() -> Promise<boolean>
import { money } from './fmt.js';

let root, api, box = null;
let view = null;

export function mount(rootEl, state, a) { root = rootEl; api = a; }
export function update() { /* static screen: re-rendered by its own actions */ }

export function open() {
  close();
  box = document.createElement('div');
  box.className = 'modal settings';
  box.addEventListener('click', onClick);
  box.addEventListener('change', onChange);
  box.addEventListener('input', (e) => { if (view && e.target.matches('[data-paste]')) view.paste = e.target.value; });
  root.appendChild(box);
  view = { step: 'main', code: '', paste: '', note: null, pending: null, persisted: null };
  render();
  Promise.resolve(api.storagePersisted()).then((p) => { if (box && view) { view.persisted = p; render(); } });
}

function close() {
  if (box) { box.remove(); box = null; }
  view = null;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = (ms) => (ms ? new Date(ms).toLocaleString() : 'never saved');

function describe(s) {
  return `Level ${s.level}, ${money(s.cash)}, ${s.wagons} wagon${s.wagons === 1 ? '' : 's'}<br><small>Saved: ${esc(when(s.savedAt_ms))}</small>`;
}

const WARN = {
  older: 'This save is older than the game on this device.',
  different_game: 'This is a different game from the one on this device.',
  newer: 'This save is newer than the game on this device.',
  same: 'This looks like the same save you already have.',
};

function render() {
  if (!box || !view) return;
  const note = view.note ? `<p class="note ${view.note.good ? 'pos' : 'neg'}">${esc(view.note.text)}</p>` : '<p class="note"></p>';

  if (view.step === 'confirm_import') {
    const p = view.pending;
    box.innerHTML = `<h3>Import this game?</h3>
      <div class="card"><b>This device now</b><span>${describe(p.current)}</span></div>
      <div class="card"><b>Imported</b><span>${describe(p.incoming)}</span></div>
      <p class="${p.relation === 'newer' || p.relation === 'same' ? '' : 'neg'}">${WARN[p.relation]}</p>
      ${p.compact ? '<small>Market prices reset to normal and recover by themselves.</small>' : ''}
      <small>Your current game is backed up first, so you can undo this in Settings.</small>
      ${note}
      <div class="acts"><button class="btn alt" data-do="cancel_import">Cancel</button>
        <button class="btn" data-do="apply_import">Replace my game</button></div>`;
    return;
  }

  if (view.step === 'confirm_new') {
    box.innerHTML = `<h3>Start a new game?</h3>
      <p>Your current game is backed up first, so you can undo this in Settings.</p>${note}
      <div class="acts"><button class="btn alt" data-do="cancel_new">Keep playing</button>
        <button class="btn" data-do="apply_new">New game</button></div>`;
    return;
  }

  const persisted = view.persisted === true
    ? '<small>Your browser has promised to keep this game\'s data.</small>'
    : view.persisted === false
      ? '<small>Your browser may clear this game\'s data if the phone runs low on space.</small><div class="row-btns"><button class="btn alt" data-do="persist">Protect my saves</button></div>'
      : '';

  box.innerHTML = `<h3>Settings</h3>${note}
    <h4>Move your game to another device</h4>
    <small>On this device, copy a save code or download a file. Send it to yourself, then import it on the other device.</small>
    <div class="row-btns"><button class="btn" data-do="copy">Copy save code</button>
      <button class="btn alt" data-do="download">Download file</button></div>
    ${view.code ? `<textarea readonly rows="4" aria-label="Save code" data-code>${esc(view.code)}</textarea>
      <small>Codes skip market prices, which recover on their own. The file keeps everything.</small>` : ''}
    <h4>Import a game</h4>
    <textarea rows="3" placeholder="Paste a save code here" aria-label="Paste a save code" data-paste>${esc(view.paste)}</textarea>
    <div class="row-btns"><button class="btn" data-do="import_code">Import code</button>
      <label class="btn alt" style="display:inline-flex;align-items:center">Import file
        <input type="file" accept=".json,application/json,text/plain" data-file hidden></label></div>
    ${api.hasBackup() ? '<div class="row-btns"><button class="btn alt" data-do="undo">Undo last import or new game</button></div>' : ''}
    <h4>Game</h4>
    <div class="row-btns"><button class="btn alt" data-do="new_game">New game</button></div>
    ${persisted}
    <div class="acts"><button class="btn" data-do="close">Close</button></div>`;
}

async function readPaste() {
  const ta = box.querySelector('[data-paste]');
  view.paste = ta ? ta.value : view.paste;
  return view.paste;
}

async function previewFrom(text) {
  const r = await api.previewImport(text);
  if (!box || !view) return;
  if (!r.ok) { view.note = { text: r.error, good: false }; render(); return; }
  view.pending = r;
  view.note = null;
  view.step = 'confirm_import';
  render();
}

async function onClick(e) {
  const b = e.target.closest('[data-do]');
  if (!b || !view) return;
  const act = b.dataset.do;
  view.note = null;

  if (act === 'close') return close();

  if (act === 'copy') {
    view.code = await api.exportCode();
    let copied = false;
    try { await navigator.clipboard.writeText(view.code); copied = true; } catch (err) { /* clipboard blocked */ }
    view.note = copied
      ? { text: 'Save code copied. Paste it into Settings on your other device.', good: true }
      : { text: 'Select the code below and copy it.', good: true };
    render();
    const ta = box && box.querySelector('[data-code]');
    if (ta && !copied) { ta.focus(); ta.select(); }
    return;
  }

  if (act === 'download') {
    const { filename, text } = api.exportFile();
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    view.note = { text: 'Save file downloaded.', good: true };
    return render();
  }

  if (act === 'import_code') return previewFrom(await readPaste());
  if (act === 'cancel_import') { view.step = 'main'; view.pending = null; return render(); }

  if (act === 'apply_import') {
    const r = api.applyImport();
    if (!r.ok) { view.step = 'main'; view.note = { text: r.error, good: false }; return render(); }
    return close();
  }

  if (act === 'undo') {
    const r = api.undoImport();
    if (!r.ok) { view.note = { text: r.error, good: false }; return render(); }
    return close();
  }

  if (act === 'new_game') { view.step = 'confirm_new'; return render(); }
  if (act === 'cancel_new') { view.step = 'main'; return render(); }
  if (act === 'apply_new') { api.newGame(); return close(); }

  if (act === 'persist') {
    const ok = await api.requestPersist();
    view.persisted = ok;
    view.note = ok ? { text: 'Saves protected.', good: true } : { text: 'Your browser said no. Back up with a save file now and then.', good: false };
    return render();
  }
}

async function onChange(e) {
  const input = e.target.closest('[data-file]');
  if (!input || !input.files || !input.files[0] || !view) return;
  const file = input.files[0];
  if (file.size > 2_000_000) { view.note = { text: 'That file is too large to be a save.', good: false }; return render(); }
  let text = '';
  try { text = await file.text(); } catch (err) { view.note = { text: 'Could not read that file.', good: false }; return render(); }
  input.value = '';
  return previewFrom(text);
}
