// Cooldown Care: the website where the player has an account. They agree to saving there when they sign up, and connect
// this phone with a one-time code, so the password is never typed here. Only a check-up's numbers and answers go: never
// camera images. The player can disconnect, or delete the account, at any time. The server is server/ in this repository.

// The website's address. Change this line to the hosted https:// address before building the APK. As it is, it means a
// laptop running the server, reached from the phone with "adb reverse tcp:8000 tcp:8000".
export const CARE_SITE = 'http://localhost:8000';

const native = () => globalThis.CooldownNative?.careRequest ? globalThis.CooldownNative : null;
const pending = new Map();
let seq = 0;

if (typeof window !== 'undefined') {
  window.__cooldownHttp = (id, status, text) => {
    const done = pending.get(id);
    if (!done) return;
    pending.delete(id);
    done({ status, text });
  };
}

export class CareError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function cleanServer(url) {
  const u = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+(:\d+)?(\/[^\s]*)?$/i.test(u)) return null;
  if (/^http:/i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?(\/|$)/i.test(u)) return null; // HTTPS, or this phone
  return u;
}

async function send(server, method, path, { token, body, wait = 70_000 } = {}) {
  const url = `${server}/api/v1${path}`;
  const json = body === undefined ? '' : JSON.stringify(body);
  let status;
  let text;
  const n = native();
  if (n) {
    const id = `c${++seq}`;
    ({ status, text } = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ status: 0, text: 'timeout' });
      }, wait); // a free host can take up to a minute to wake up
      pending.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      n.careRequest(id, method, url, token || '', json);
    }));
  } else {
    try {
      const r = await fetch(url, {
        method,
        headers: { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: json || undefined,
      });
      status = r.status;
      text = await r.text();
    } catch {
      status = 0;
      text = '';
    }
  }
  if (status === 0) throw new CareError('Could not reach the Cooldown Care server. Check the address and the connection.', 0);
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (status >= 400) {
    const d = data?.detail;
    const msg = typeof d === 'string' ? d : Array.isArray(d) ? (path === '/reports' ? 'The server did not accept the check-up.' : 'The server did not accept the request. The app may need an update.') : `The server answered ${status}.`;
    throw new CareError(msg, status);
  }
  return data;
}

/** "ABCD-2345" from what was typed, or null. The same letters as the server's: no 0, O, 1, I or L. */
export function cleanCode(text) {
  const c = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/.test(c) ? `${c.slice(0, 4)}-${c.slice(4)}` : null;
}

/** What the account calls this phone: its model, from the browser's own description. */
export function phoneName(ua = globalThis.navigator?.userAgent || '') {
  const m = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(ua);
  return m && m[1] !== 'K' ? m[1].trim().slice(0, 80) : /Android/.test(ua) ? 'Android phone' : 'Web browser';
}

/** The patient's side of the API. care = { server, token, ... } from the encrypted store. */
export const careApi = {
  health: (server) => send(server, 'GET', '/health'),
  connect: (server, code, phone) => send(server, 'POST', '/accounts/connect', { body: { code, phone } }),
  disconnect: (care) => send(care.server, 'DELETE', '/patients/me/phone', { token: care.token }),
  me: (care) => send(care.server, 'GET', '/patients/me', { token: care.token }),
  coach: (care) => send(care.server, 'GET', '/coach', { token: care.token }),
  coachPlan: (care, ask) => send(care.server, 'POST', '/coach/plan', { token: care.token, body: ask, wait: 125_000 }), // an AI can think for a while
  upload: (care, report) => send(care.server, 'POST', '/reports', { token: care.token, body: report }),
  newCode: (care) => send(care.server, 'POST', '/patients/me/share-code', { token: care.token }),
  revoke: (care, linkId) => send(care.server, 'DELETE', `/patients/me/doctors/${encodeURIComponent(linkId)}`, { token: care.token }),
  deleteAccount: (care) => send(care.server, 'DELETE', '/patients/me', { token: care.token }),
};
