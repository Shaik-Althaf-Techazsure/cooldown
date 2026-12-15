// The "what the AI sees" layer on camera previews: corner brackets that lock onto the face,
// live tags for distance and head angle, a blink flash and a scan line.
// Shared by the real camera and the simulator, so both previews look the same.

const COOL = '#3ccfe0';
const HOT = '#ff7a50';

function tag(ctx, x, y, text, { color = COOL, size = 12, align = 'left' } = {}) {
  ctx.font = `600 ${size}px Rubik, system-ui, sans-serif`;
  const w = ctx.measureText(text).width + size * 0.9;
  const h = size * 1.6;
  const bx = align === 'right' ? x - w : x;
  ctx.fillStyle = 'rgba(14,26,36,.78)';
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, size / 12);
  ctx.beginPath();
  ctx.roundRect(bx, y - h / 2, w, h, h / 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + size * 0.45, y + 0.5);
}

function brackets(ctx, { x, y, w, h }, color, lw) {
  const k = Math.min(w, h) * 0.22;
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    ctx.moveTo(px, py + dy * k);
    ctx.lineTo(px, py);
    ctx.lineTo(px + dx * k, py);
  }
  ctx.stroke();
}

// box: the face's bounding box in canvas pixels (already mirrored like a selfie). s: the latest sample.
export function drawVisionHud(ctx, W, H, box, s, { warnNear = 30, blinkHi = 0.5, scan = true, distTag = true, footer = 'On-device · nothing recorded', footerColor = 'rgba(238,243,245,.7)' } = {}) {
  const small = W < 420;
  const lw = Math.max(1.5, W / 200);
  const now = performance.now();
  if (!box) {
    // At the top, so it never covers the screen's own status chip at the bottom left.
    if (!small) {
      const size = Math.round(W / 34);
      ctx.font = `600 ${size}px Rubik, system-ui, sans-serif`;
      const w = ctx.measureText('Looking for a face…').width + size * 0.9;
      tag(ctx, (W - w) / 2, size * 1.6, 'Looking for a face…', { color: HOT, size });
    }
    return;
  }
  const pad = box.w * 0.12;
  const b = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
  const near = s?.distanceCm != null && s.distanceCm < warnNear;
  const color = near ? HOT : COOL;
  brackets(ctx, b, color, lw * 1.6);

  // A scan line sweeping down the face every 2.4 seconds.
  if (scan) {
    const k = (now % 2400) / 2400;
    const y = b.y + b.h * k;
    const g = ctx.createLinearGradient(0, y - 14, 0, y + 2);
    g.addColorStop(0, 'rgba(60,207,224,0)');
    g.addColorStop(1, 'rgba(60,207,224,.35)');
    ctx.fillStyle = g;
    ctx.fillRect(b.x + lw, y - 14, b.w - 2 * lw, 16);
  }

  const size = Math.max(10, Math.round(small ? H / 9 : W / 36));
  if (small) {
    // Tiny previews (the in-game corner) only get the distance, centred at the bottom.
    if (distTag && s?.distanceCm != null) {
      ctx.font = `600 ${size}px Rubik, system-ui, sans-serif`;
      const w = ctx.measureText(`${Math.round(s.distanceCm)} cm`).width + size * 0.9;
      tag(ctx, (W - w) / 2, H - size * 1.1, `${Math.round(s.distanceCm)} cm`, { color, size });
    }
    return;
  }
  const side = b.x + b.w + 6 + size * 6 < W;
  const tx = side ? b.x + b.w + 6 : b.x - 6;
  const align = side ? 'left' : 'right';
  if (s?.distanceCm != null) tag(ctx, tx, b.y + size, `${Math.round(s.distanceCm)} cm`, { color, size, align });
  if (s?.pitch != null) tag(ctx, tx, b.y + size * 3, `head ${Math.round(s.pitch)}°`, { size, align });
  if (s?.blink != null && s.blink >= blinkHi) tag(ctx, b.x + b.w / 2 - size * 2, b.y - size * 1.4, 'BLINK', { color: '#ffc35a', size });
  else tag(ctx, b.x, b.y - size * 1.4, 'Face locked', { size });
  ctx.font = `600 ${Math.round(size * 0.9)}px Rubik, system-ui, sans-serif`;
  ctx.fillStyle = footerColor;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(footer, W - size * 0.6, H - size * 0.5);
}

// A soft lattice of dots inside an ellipse, for the simulator's stand-in face mesh.
export function ellipseMesh(ctx, cx, cy, rx, ry, color = 'rgba(60,207,224,.45)') {
  const step = Math.max(6, rx / 6);
  ctx.fillStyle = color;
  const r = Math.max(1, rx / 70);
  for (let y = cy - ry; y <= cy + ry; y += step) {
    for (let x = cx - rx; x <= cx + rx; x += step) {
      const off = (Math.round((y - cy) / step) % 2) * (step / 2);
      const px = x + off;
      if (((px - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 0.82) continue;
      ctx.beginPath();
      ctx.arc(px, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
