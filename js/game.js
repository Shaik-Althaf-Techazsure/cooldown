// The built-in aim trainer. Targets appear one at a time; tap them as fast as you can.
// Each hit gives a reaction time. Frame times are recorded to prove Cooldown doesn't slow the game.
import { mean, percentile } from './engine.js';

const rand = (a, b) => a + Math.random() * (b - a);
const LIFETIME = 1600;

export class AimTrainer {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.running = false;
    this.phase = 'idle';
    this.frameTimes = [];
    this.refresh = 60;
    this.hits = 0;
    this.misses = 0;
    this.timeouts = 0;
    this.rts = [];
    this.topInset = 64;
    this._loop = this._loop.bind(this);
    canvas.addEventListener('pointerdown', (e) => this._tap(e));
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = this.c.getBoundingClientRect();
    this.W = r.width || window.innerWidth;
    this.H = r.height || window.innerHeight;
    this.c.width = Math.round(this.W * dpr);
    this.c.height = Math.round(this.H * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.R = Math.max(22, Math.min(this.W, this.H) * 0.07);
    this._bg = null;
  }

  start(seconds, { onStart, onHit, onEnd, autoplay = false, countdown = 3 } = {}) {
    this.resize();
    this.onStart = onStart;
    this.onHit = onHit;
    this.onEnd = onEnd;
    this.autoplay = autoplay;
    this.seconds = seconds;
    this.hits = 0;
    this.misses = 0;
    this.timeouts = 0;
    this.rts = [];
    this.target = null;
    this.fx = [];
    this.frameTimes = [];
    this._cdTimes = [];
    this.phase = 'countdown';
    this.cdEnd = performance.now() + countdown * 1000;
    this.lastFrame = null;
    if (!this.running) {
      this.running = true;
      requestAnimationFrame(this._loop);
    }
  }

  stop() {
    this.running = false;
    this.phase = 'idle';
    this.target = null;
  }

  timeLeft(now = performance.now()) {
    if (this.phase === 'countdown') return this.seconds * 1000;
    if (this.phase !== 'play') return 0;
    return Math.max(0, this.endAt - now);
  }

  currentFps() {
    const ft = this.frameTimes.slice(-60);
    const m = mean(ft);
    return m ? 1000 / m : 0;
  }

  stats() {
    const ft = this.frameTimes;
    const m = mean(ft);
    return { fps: m ? 1000 / m : null, p95: percentile(ft, 95), frames: ft.length };
  }

  _loop(now) {
    if (!this.running) return;
    if (this.lastFrame != null) {
      const dt = now - this.lastFrame;
      if (dt < 250) {
        if (this.phase === 'play') {
          this.frameTimes.push(dt);
          if (this.frameTimes.length > 4000) this.frameTimes.shift();
        } else if (this.phase === 'countdown') this._cdTimes.push(dt);
      }
    }
    this.lastFrame = now;
    this._update(now);
    if (this.running) {
      this._draw(now);
      requestAnimationFrame(this._loop);
    }
  }

  _update(now) {
    if (this.phase === 'countdown') {
      if (now >= this.cdEnd) {
        const med = percentile(this._cdTimes, 50);
        if (med) this.refresh = Math.round(1000 / med);
        this.phase = 'play';
        this.t0 = now;
        this.endAt = now + this.seconds * 1000;
        this.nextSpawn = now + 350;
        this.frameTimes = [];
        this.onStart?.(now);
      }
      return;
    }
    if (this.phase !== 'play') return;
    if (now >= this.endAt) return this._finish();
    if (!this.target && now >= this.nextSpawn) this._spawn(now);
    if (this.target && now - this.target.t > LIFETIME) {
      this.timeouts++;
      this.fx.push({ x: this.target.x, y: this.target.y, t: now, kind: 'timeout' });
      this.target = null;
      this.nextSpawn = now + rand(250, 700);
    }
    if (this.autoplay && this.target && now >= this.target.autoAt) this._hit(now);
  }

  // Picks a spot clear of the HUD, the live panel and the camera preview (getAvoid returns their rectangles).
  _spawn(now) {
    const pad = this.R * 1.5;
    const top = Math.min(this.H / 3, this.topInset + this.R);
    const rects = this.getAvoid?.() || [];
    const m = this.R + 8;
    let x;
    let y;
    for (let i = 0; i < 30; i++) {
      x = rand(pad, this.W - pad);
      y = rand(top, this.H - pad);
      if (!rects.some((r) => x + m > r.left && x - m < r.right && y + m > r.top && y - m < r.bottom)) break;
    }
    this.target = { x, y, t: now, autoAt: now + rand(240, 420) };
  }

  _tap(e) {
    if (this.phase !== 'play' || this.autoplay) return;
    e.preventDefault();
    const r = this.c.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const now = e.timeStamp && e.timeStamp > 1 ? e.timeStamp : performance.now();
    if (this.target && Math.hypot(x - this.target.x, y - this.target.y) <= this.R * 1.25) this._hit(now);
    else {
      this.misses++;
      this.fx.push({ x, y, t: performance.now(), kind: 'miss' });
    }
  }

  _hit(now) {
    const rt = Math.max(0, now - this.target.t);
    this.rts.push(rt);
    this.hits++;
    this.fx.push({ x: this.target.x, y: this.target.y, t: performance.now(), kind: 'hit' });
    this.target = null;
    this.nextSpawn = performance.now() + rand(250, 700);
    this.onHit?.(rt);
  }

  _finish() {
    this.phase = 'done';
    this.running = false;
    this.target = null;
    const st = this.stats();
    const total = this.hits + this.misses + this.timeouts;
    this.onEnd?.({
      hits: this.hits,
      misses: this.misses,
      timeouts: this.timeouts,
      accuracy: total ? this.hits / total : 0,
      rts: this.rts,
      fpsAvg: st.fps,
      frameP95: st.p95,
      refresh: this.refresh,
      durationS: this.seconds,
    });
  }

  _background() {
    if (this._bg) return this._bg;
    const g = this.ctx.createRadialGradient(this.W * 0.35, this.H * 0.4, 10, this.W * 0.5, this.H * 0.5, Math.max(this.W, this.H) * 0.75);
    g.addColorStop(0, '#24465c');
    g.addColorStop(1, '#0b151d');
    this._bg = g;
    return g;
  }

  _draw(now) {
    const { ctx, W, H, R } = this;
    ctx.fillStyle = this._background();
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(60,207,224,.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < W; x += 48) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = 0; y < H; y += 48) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();

    if (this.target) {
      const age = now - this.target.t;
      const k = Math.min(1, age / 110);
      const fade = age > LIFETIME - 300 ? Math.max(0.25, (LIFETIME - age) / 300) : 1;
      ctx.globalAlpha = fade;
      const colors = ['#ff7a50', '#eef3f5', '#ff7a50', '#eef3f5', '#ff7a50'];
      colors.forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(this.target.x, this.target.y, R * k * (1 - i * 0.19), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
    }

    this.fx = this.fx.filter((f) => now - f.t < 380);
    for (const f of this.fx) {
      const p = (now - f.t) / 380;
      ctx.globalAlpha = 1 - p;
      if (f.kind === 'hit') {
        ctx.strokeStyle = '#3ccfe0';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(f.x, f.y, R * (1 + p * 0.9), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.strokeStyle = '#ff7a50';
        ctx.lineWidth = 3;
        const s = R * 0.35;
        ctx.beginPath();
        ctx.moveTo(f.x - s, f.y - s);
        ctx.lineTo(f.x + s, f.y + s);
        ctx.moveTo(f.x + s, f.y - s);
        ctx.lineTo(f.x - s, f.y + s);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    if (this.phase === 'countdown') {
      const n = Math.max(1, Math.ceil((this.cdEnd - now) / 1000));
      const s = Math.min(W, H);
      ctx.fillStyle = 'rgba(14,26,36,.55)';
      ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `500 ${Math.max(15, Math.round(s * 0.045))}px Rubik, system-ui, sans-serif`;
      ctx.fillStyle = '#b7c8d0';
      ctx.fillText(this.autoplay ? 'Performance test' : 'Tap the targets as fast as you can', W / 2, H * 0.27);
      ctx.fillStyle = '#eef3f5';
      ctx.font = `600 ${Math.round(s * 0.3)}px Oswald, "Arial Narrow", sans-serif`;
      ctx.fillText(String(n), W / 2, H * 0.27 + s * 0.24);
    }
  }
}
