// Phone sensors: tilt from gravity, room light, haptics, screen wake lock and battery.

export class Sensors {
  constructor() {
    // Degrees the screen leans back from vertical: 0 upright, 90 flat and facing up. A screen that faces down
    // (held above the face, lying back) counts as 0: the neck is not bent forward to see it.
    this.tilt = null;
    this.lux = null;
    this.hasMotion = false;
    this.hasOrientation = false;
    this.running = false;
    this._lean = (t) => {
      this.tilt = this.tilt == null ? t : this.tilt + 0.15 * (t - this.tilt);
    };
    // Orientation tells a screen facing up from one facing down, the same way in every browser: the screen's
    // normal points up by cos(beta) * cos(gamma).
    this._onOrient = (e) => {
      if (e.beta == null || e.gamma == null) return;
      const r = Math.PI / 180;
      const up = Math.cos(e.beta * r) * Math.cos(e.gamma * r);
      this._lean((Math.asin(Math.max(0, Math.min(1, up))) * 180) / Math.PI);
      this.hasOrientation = true;
    };
    this._onMotion = (e) => {
      this.hasMotion = true;
      if (this.hasOrientation) return;
      const g = e.accelerationIncludingGravity;
      if (!g || g.z == null) return;
      // Without orientation, gravity along the screen's normal gives the lean but not which way the screen
      // faces (browsers disagree on the sign), so up and down read the same here.
      const z = Math.min(1, Math.abs(g.z) / 9.81);
      this._lean((Math.asin(z) * 180) / Math.PI);
    };
  }

  // iOS asks for motion permission from a tap; Android does not.
  async requestPermission() {
    const DME = window.DeviceMotionEvent;
    if (DME && typeof DME.requestPermission === 'function') {
      try {
        return (await DME.requestPermission()) === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }

  start() {
    if (this.running) return;
    this.running = true;
    window.addEventListener('devicemotion', this._onMotion);
    window.addEventListener('deviceorientation', this._onOrient);
    try {
      if ('AmbientLightSensor' in window) {
        this._als = new window.AmbientLightSensor({ frequency: 1 });
        this._als.addEventListener('reading', () => (this.lux = this._als.illuminance));
        this._als.addEventListener('error', () => {});
        this._als.start();
      }
    } catch {
      this._als = null;
    }
  }

  stop() {
    this.running = false;
    window.removeEventListener('devicemotion', this._onMotion);
    window.removeEventListener('deviceorientation', this._onOrient);
    try {
      this._als?.stop();
    } catch {
      /* ignore */
    }
  }
}

export const haptics = {
  on: true,
  buzz(pattern) {
    if (this.on && navigator.vibrate) {
      try {
        navigator.vibrate(pattern);
      } catch {
        /* ignore */
      }
    }
  },
};

// Browser APIs below are optional extras. Some browsers never settle their promises,
// so each one gets a time limit and can never hold up the app.
const settle = (promise, ms, fallback = null) =>
  Promise.race([Promise.resolve(promise).catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);

export async function keepAwake() {
  try {
    return (await settle(navigator.wakeLock?.request('screen'), 1500)) || null;
  } catch {
    return null;
  }
}

export async function batteryLevel() {
  try {
    const b = await settle(navigator.getBattery?.(), 1000);
    return b ? { level: Math.round(b.level * 100), charging: b.charging } : null;
  } catch {
    return null;
  }
}

// Fullscreen and landscape for the game. Call it straight from a tap: browsers allow fullscreen only then.
export async function enterGameMode() {
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await settle(document.documentElement.requestFullscreen({ navigationUI: 'hide' }), 1500);
    }
  } catch {
    /* fullscreen is optional */
  }
  try {
    await settle(screen.orientation?.lock?.('landscape'), 1500);
  } catch {
    /* orientation lock works only in fullscreen on some phones */
  }
}

export async function leaveGameMode() {
  try {
    screen.orientation?.unlock?.();
  } catch {
    /* ignore */
  }
  try {
    if (document.fullscreenElement) await settle(document.exitFullscreen(), 1500);
  } catch {
    /* ignore */
  }
}
