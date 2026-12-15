// Small UI helpers: DOM lookups, formatting, SVG rings and sparklines, modals and toasts.
// Modals and toasts use Bootstrap when it has loaded, and a plain fallback when it has not.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function fmt(x, digits = 0, unit = '') {
  if (x == null || Number.isNaN(Number(x))) return '–';
  return `${Number(x).toFixed(digits)}${unit}`;
}

export function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function fmtDate(ts, opts = { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) {
  return new Date(ts).toLocaleString('en-IN', opts);
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// A score ring: value 0-100, or null for an empty ring.
export function ring(value, { size = 112, stroke = 10, label = '', color = '#3ccfe0' } = {}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  const dash = (c * v) / 100;
  const text = value == null ? '–' : Math.round(value);
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label || 'Score')}: ${text}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#2a4558" stroke-width="${stroke}"/>
    ${v > 0 ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${dash} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>` : ''}
    <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" class="ring-num">${text}</text>
  </svg>`;
}

// A progress ring for the cooldown steps.
export function progressRing(frac, { size = 220, stroke = 14, color = '#3ccfe0', inner = '' } = {}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = c * Math.max(0, Math.min(1, frac));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#2a4558" stroke-width="${stroke}"/>
    ${dash > 0 ? `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${dash} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>` : ''}
    <foreignObject x="${stroke}" y="${stroke}" width="${size - 2 * stroke}" height="${size - 2 * stroke}">
      <div xmlns="http://www.w3.org/1999/xhtml" class="ring-inner">${inner}</div>
    </foreignObject>
  </svg>`;
}

// A sparkline of numbers; nulls are skipped.
export function spark(values, { w = 300, h = 64, color = '#3ccfe0', label = 'Trend', empty = 'Play at least two matches to see a trend.' } = {}) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length < 2) return `<p class="small text-secondary mb-0">${esc(empty)}</p>`;
  const ys = pts.map(([, v]) => v);
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const span = max - min || 1;
  const n = values.length - 1 || 1;
  const xy = pts.map(([i, v]) => [6 + (i / n) * (w - 12), h - 8 - ((v - min) / span) * (h - 16)]);
  const d = xy.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const dots = xy.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${color}"/>`).join('');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}: ${ys.map((v) => Math.round(v)).join(', ')}">
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>${dots}</svg>`;
}

export class Modal {
  constructor(el) {
    this.el = el;
  }
  get bs() {
    return window.bootstrap ? window.bootstrap.Modal.getOrCreateInstance(this.el, { backdrop: 'static', keyboard: false }) : null;
  }
  show() {
    if (this.bs) return this.bs.show();
    this.el.classList.add('show', 'd-block');
    this.el.removeAttribute('aria-hidden');
    this.el.setAttribute('aria-modal', 'true');
    if (!this._backdrop) {
      this._backdrop = document.createElement('div');
      this._backdrop.className = 'modal-backdrop show';
      document.body.appendChild(this._backdrop);
    }
  }
  hide() {
    if (this.bs) return this.bs.hide();
    this.el.classList.remove('show', 'd-block');
    this.el.setAttribute('aria-hidden', 'true');
    this._backdrop?.remove();
    this._backdrop = null;
  }
}

export function toast(message, kind = 'info') {
  const wrap = $('#toasts');
  if (!wrap) return;
  const el = document.createElement('div');
  const tone = { info: 'text-bg-dark', ok: 'text-bg-success', warn: 'text-bg-warning', danger: 'text-bg-danger' }[kind] || 'text-bg-dark';
  el.className = `toast align-items-center border-0 ${tone}`;
  el.setAttribute('role', kind === 'danger' ? 'alert' : 'status');
  el.innerHTML = `<div class="d-flex"><div class="toast-body">${esc(message)}</div>
    <button type="button" class="btn-close btn-close-white me-2 m-auto" aria-label="Close"></button></div>`;
  wrap.appendChild(el);
  const close = () => el.remove();
  el.querySelector('.btn-close').addEventListener('click', close);
  if (window.bootstrap) {
    el.addEventListener('hidden.bs.toast', close);
    window.bootstrap.Toast.getOrCreateInstance(el, { delay: 4200 }).show();
  } else {
    el.classList.add('show');
    setTimeout(close, 4200);
  }
}

// A yes or no question in the shared confirm modal. Resolves true or false.
export function confirmDialog({ title, body, ok = 'OK', cancel = 'Cancel', danger = false }) {
  const el = $('#confirmModal');
  const modal = new Modal(el);
  $('#confirmTitle').textContent = title;
  $('#confirmBody').innerHTML = body;
  const okBtn = $('#confirmOk');
  const cancelBtn = $('#confirmCancel');
  okBtn.textContent = ok;
  okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  cancelBtn.textContent = cancel;
  cancelBtn.hidden = !cancel;
  return new Promise((resolve) => {
    const done = (v) => {
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      modal.hide();
      resolve(v);
    };
    okBtn.onclick = () => done(true);
    cancelBtn.onclick = () => done(false);
    modal.show();
  });
}

export function sizeCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = canvas.getBoundingClientRect();
  if (!r.width) return;
  const w = Math.round(r.width * dpr);
  const h = Math.round(r.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const TONES = { cool: ['#3ccfe0', '#8af0f8'], amber: ['#ffc35a', '#ffe0a0'], hot: ['#ff7a50', '#ffae90'] };
const toneOf = (v) => (v >= 60 ? 'cool' : v >= 35 ? 'amber' : 'hot');

// A battery gauge that animates from its last level to the new one. Build it once per container.
export function setBattery(el, level, { charging = false, label = 'Player battery' } = {}) {
  const v = Math.max(0, Math.min(100, level ?? 0));
  let svg = el.querySelector('svg.battery');
  if (!svg) {
    el.innerHTML = `<svg class="battery" viewBox="0 0 120 56" role="img">
      <defs><linearGradient id="bg-${el.id || 'b'}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="s1"/><stop offset="1" class="s2"/></linearGradient></defs>
      <rect x="2" y="2" width="106" height="52" rx="11" fill="rgba(14,26,36,.6)" stroke="#2a4558" stroke-width="3"/>
      <rect x="110" y="18" width="7" height="20" rx="3" fill="#2a4558"/>
      <rect class="fill" x="8" y="8" width="94" height="40" rx="6" fill="url(#bg-${el.id || 'b'})"/>
      <rect x="8" y="8" width="94" height="13" rx="6" fill="#fff" opacity=".12"/>
      <g stroke="rgba(14,26,36,.55)" stroke-width="2"><line x1="31.5" y1="8" x2="31.5" y2="48"/><line x1="55" y1="8" x2="55" y2="48"/><line x1="78.5" y1="8" x2="78.5" y2="48"/></g>
      <path class="bolt" d="M60 11 47 31h10l-4 14 14-21H57z" fill="#fff" stroke="rgba(14,26,36,.6)" stroke-width="1.5"/>
    </svg>`;
    svg = el.querySelector('svg.battery');
    svg.querySelector('.fill').style.transform = 'scaleX(0)';
  }
  const [c1, c2] = TONES[toneOf(v)];
  svg.querySelector('.s1').setAttribute('stop-color', c2);
  svg.querySelector('.s2').setAttribute('stop-color', c1);
  svg.querySelector('.bolt').style.opacity = charging ? 1 : 0;
  svg.setAttribute('aria-label', `${label}: ${Math.round(v)}%`);
  const fill = svg.querySelector('.fill');
  requestAnimationFrame(() => (fill.style.transform = `scaleX(${Math.max(0.02, v / 100)})`));
  el.classList.toggle('charging', charging);
}

// Counts a number up (or down) to its new value.
export function countUp(el, to, { from, duration = 900, decimals = 0, suffix = '' } = {}) {
  if (to == null || Number.isNaN(Number(to))) {
    el.textContent = '–';
    return;
  }
  const start = from ?? (Number.parseFloat(el.dataset.v ?? '') || 0);
  el.dataset.v = to;
  if (reduceMotion() || start === to) {
    el.textContent = `${Number(to).toFixed(decimals)}${suffix}`;
    return;
  }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / duration);
    const e = 1 - (1 - k) ** 3;
    el.textContent = `${(start + (to - start) * e).toFixed(decimals)}${suffix}`;
    if (k < 1 && el.dataset.v == String(to)) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// A short burst of confetti in the brand colours. Skipped when the player prefers less motion.
export function confetti({ count = 140, duration = 1800 } = {}) {
  if (reduceMotion()) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  document.body.appendChild(c);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = (c.width = innerWidth * dpr);
  const H = (c.height = innerHeight * dpr);
  const ctx = c.getContext('2d');
  const colors = ['#3ccfe0', '#ff7a50', '#ffc35a', '#eef3f5', '#8af0f8'];
  const parts = Array.from({ length: count }, () => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.35,
    vx: (Math.random() - 0.5) * 14 * dpr, vy: (-6 - Math.random() * 10) * dpr,
    s: (5 + Math.random() * 6) * dpr, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    c: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = performance.now();
  const frame = (t) => {
    const k = (t - t0) / duration;
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.32 * dpr;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      ctx.restore();
    }
    if (k < 1) requestAnimationFrame(frame);
    else c.remove();
  };
  requestAnimationFrame(frame);
}
