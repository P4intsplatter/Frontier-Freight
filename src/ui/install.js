// Install prompt: shows an "Install app" button when the browser says the PWA can be installed.
// Hidden after install, and for a week after the player dismisses the browser's prompt.
const KEY = 'ff_install_dismissed';
const WEEK_MS = 7 * 24 * 3600 * 1000;

function dismissedRecently() {
  try {
    const t = Number(localStorage.getItem(KEY));
    return Number.isFinite(t) && t > 0 && Date.now() - t < WEEK_MS;
  } catch (e) {
    return false;
  }
}

export function mount(parent = document.body) {
  let deferred = null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = 'Install app';
  btn.hidden = true;
  Object.assign(btn.style, {
    position: 'fixed', right: '12px', bottom: 'calc(72px + env(safe-area-inset-bottom))', zIndex: 40,
    boxShadow: '0 2px 8px rgba(0,0,0,.4)',
  });
  parent.appendChild(btn);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep the event so the player starts the prompt from our button
    if (dismissedRecently()) return;
    deferred = e;
    btn.hidden = false;
  });

  btn.addEventListener('click', async () => {
    if (!deferred) return;
    const ev = deferred;
    deferred = null;
    btn.hidden = true;
    try {
      ev.prompt();
      const choice = await ev.userChoice;
      if (choice && choice.outcome === 'dismissed') {
        try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* storage unavailable */ }
      }
    } catch (e) {
      console.error('install prompt failed', e);
    }
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    btn.hidden = true;
  });
  return btn;
}
