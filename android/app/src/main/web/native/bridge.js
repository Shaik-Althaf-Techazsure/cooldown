// Runs only inside the Cooldown Android app, before the app's own scripts. window.CooldownNative comes
// from the app's Java code (NativeBridge.java). This file points the app at the libraries bundled in the
// APK, and swaps the browser features that Android's WebView lacks for native ones: voice, sharing,
// saving files, wake lock, screen rotation, battery and vibration. The app's own code stays the same.
(() => {
  const N = window.CooldownNative;
  if (!N) return;

  window.COOLDOWN_APP = N.appVersion();
  window.COOLDOWN_VENDOR = new URL('vendor', location.href).href;
  document.documentElement.classList.add('in-app');

  const def = (obj, key, value) => {
    try {
      Object.defineProperty(obj, key, { value, configurable: true, writable: true });
    } catch (err) {
      console.warn('Cooldown bridge could not set', key, err);
    }
  };
  const toBase64 = (blob) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });

  // Full screen: the app always runs full screen, so the request simply succeeds.
  def(Element.prototype, 'requestFullscreen', function requestFullscreen() {
    return Promise.resolve();
  });

  // Rotation: landscape for a match, portrait for everything else.
  if (window.ScreenOrientation) {
    def(ScreenOrientation.prototype, 'lock', function lock(orientation) {
      N.setOrientation(String(orientation || 'any'));
      return Promise.resolve();
    });
    def(ScreenOrientation.prototype, 'unlock', function unlock() {
      N.setOrientation('portrait');
    });
  }

  // Wake lock: keeps the screen on while any lock is held. Like a browser, every lock is released
  // when Cooldown goes to the background; the app asks again when it comes back.
  const locks = new Set();
  const releaseLock = (sentinel) => {
    if (sentinel.released) return;
    sentinel.released = true;
    locks.delete(sentinel);
    if (!locks.size) N.keepScreenOn(false);
    sentinel.onrelease?.({ type: 'release' });
  };
  def(navigator, 'wakeLock', {
    async request() {
      if (document.hidden) throw new DOMException('The page is not visible', 'NotAllowedError');
      const sentinel = { type: 'screen', released: false, onrelease: null, addEventListener() {}, removeEventListener() {}, release: async () => releaseLock(sentinel) };
      locks.add(sentinel);
      N.keepScreenOn(true);
      return sentinel;
    },
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) [...locks].forEach(releaseLock);
  });

  // Battery, read from Android each time the app asks.
  def(navigator, 'getBattery', async () => {
    const b = JSON.parse(N.battery());
    return { level: b.level / 100, charging: !!b.charging, chargingTime: Infinity, dischargingTime: Infinity, addEventListener() {}, removeEventListener() {} };
  });

  // Vibration.
  def(navigator, 'vibrate', (pattern) => {
    N.vibrate(JSON.stringify([].concat(pattern || 0).map(Number)));
    return true;
  });

  // Voice: the phone's own text-to-speech engine, through the Web Speech API the app already uses.
  const utterances = new Map();
  let nextId = 0;
  class Utterance {
    constructor(text = '') {
      Object.assign(this, { text, lang: '', voice: null, rate: 1, pitch: 1, volume: 1, onstart: null, onend: null, onerror: null });
    }
    addEventListener(type, fn) {
      this[`on${type}`] = fn;
    }
  }
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    onvoiceschanged: null,
    getVoices: () => [],
    speak(u) {
      const id = `u${++nextId}`;
      utterances.set(id, u);
      synth.speaking = true;
      N.speak(String(u.text || ''), String(u.voice?.lang || u.lang || 'en-IN'), Number(u.rate) || 1, id);
    },
    cancel() {
      utterances.clear();
      synth.speaking = false;
      N.stopSpeaking();
    },
    pause() {},
    resume() {},
    addEventListener() {},
    removeEventListener() {},
  };
  window.__cooldownTtsEvent = (id, type) => {
    const u = utterances.get(id);
    if (!u) return;
    if (type === 'start') return u.onstart?.({ type });
    utterances.delete(id);
    synth.speaking = utterances.size > 0;
    (type === 'error' ? u.onerror : u.onend)?.({ type });
  };
  def(window, 'speechSynthesis', synth);
  def(window, 'SpeechSynthesisUtterance', Utterance);

  // Sharing: Android's share sheet.
  def(navigator, 'canShare', (data) => !!data && (!!data.text || !!data.url || !!data.title || (Array.isArray(data.files) && data.files.length === 1)));
  def(navigator, 'share', async (data = {}) => {
    const file = data.files?.[0];
    N.share(
      String(data.title || ''),
      [data.text, data.url].filter(Boolean).join(' '),
      file ? await toBase64(file) : '',
      file ? file.type || 'application/octet-stream' : '',
      file ? file.name || 'cooldown' : '',
    );
  });

  // Downloads (data export, the weekly card): saved to Download/Cooldown on the phone.
  async function save(a) {
    try {
      const blob = await (await fetch(a.href)).blob();
      N.saveFile(await toBase64(blob), blob.type || 'application/octet-stream', a.getAttribute('download') || 'cooldown-file');
    } catch (err) {
      console.error('Cooldown could not save the file', err);
    }
  }
  const isDownload = (a) => a?.hasAttribute('download') && /^(blob|data):/.test(a.href);
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickOrSave() {
    if (isDownload(this)) return void save(this);
    return click.call(this);
  };
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[download]');
      if (isDownload(a)) {
        e.preventDefault();
        save(a);
      }
    },
    true,
  );

  // Back button (called by MainActivity): close what is open first, like the on-screen ✕ would.
  const shown = (sel) => {
    const el = document.querySelector(sel);
    return el && !el.hidden ? el : null;
  };
  const press = (sel) => {
    document.querySelector(sel)?.click();
    return 'handled';
  };
  window.__cooldownBack = () => {
    const modal = document.querySelector('.modal.show');
    if (modal) {
      window.bootstrap?.Modal.getOrCreateInstance(modal).hide();
      return 'handled';
    }
    if (shown('#arcadeView')) return press('#arcadeView [data-action="arcQuit"]');
    if (shown('#fitView')) return press('#fitView [data-action="fitQuit"]');
    if (shown('#pvtView')) return press('#pvtView [data-action="pvtCancel"]');
    if (shown('#cooldownView')) return 'hint';
    if (shown('#playView')) return press('#playView [data-action="exitPlay"]');
    if (window.__welcomeBack?.()) return 'handled';
    const screen = location.hash.replace(/^#\/?/, '').split('/')[0];
    return !screen || screen === 'home' || screen === 'welcome' ? 'exit' : 'route';
  };
})();
