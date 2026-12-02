// Copyright (C) 2026 Tatsukini
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tatsukini-Neon-Text-Spectrum — 文字环波形频谱。
//
// 一根中心文字，外面绕一条闭合的波形曲线：曲线半径随频段能量起伏，
// 是一整条连续的波，不是一根根柱子。整体跟着模块大小缩放，可复制多份。

const TAU = Math.PI * 2;

const MONO = '"Cascadia Code", "Consolas", "SFMono-Regular", monospace';

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function dbToNorm(db, floor = -92) {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - floor) / -floor, 0, 1);
}

/**
 * 按对数频段取能量，bin 之间做线性插值 —— 直接取整会让波形出现台阶，
 * 连续插值才是「一条波」而不是「一串柱」。
 */
function energyAt(frame, t, mirror) {
  const left = frame?.freqL || frame?.freq || null;
  const right = frame?.freqR || null;
  if (!left || !left.length) return 0;
  const pos = clamp(mirror ? (t > 0.5 ? (1 - t) * 2 : t * 2) : t, 0, 1);
  const low = 1;
  const high = Math.max(low + 1, Math.floor(left.length * 0.62));
  const at = low * Math.pow(high / low, pos);
  const i0 = Math.floor(at);
  const i1 = Math.min(left.length - 1, i0 + 1);
  const frac = at - i0;
  const mix = (arr) => {
    const a = dbToNorm(arr[clamp(i0, 0, arr.length - 1)]);
    const b = dbToNorm(arr[clamp(i1, 0, arr.length - 1)]);
    return a + (b - a) * frac;
  };
  const l = mix(left);
  const r = right && right.length ? mix(right) : l;
  return clamp((l + r) * 0.5, 0, 1);
}

function withAlpha(hex, alpha) {
  const a = clamp(Number(alpha), 0, 1);
  const s = String(hex || '#ffffff').replace('#', '').trim();
  const rgb = s.length === 3 ? s.split('').map((c) => c + c).join('') : s.slice(0, 6);
  if (a >= 0.999) return `#${rgb.toUpperCase()}`;
  const n = parseInt(rgb.padEnd(6, '0'), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function drawCenterText(ctx, body, opts) {
  const text = String(opts.text || '').trim();
  if (!text) return;
  const cx = body.x + body.w / 2;
  const cy = body.y + body.h / 2;
  const limit = Math.max(8, opts.innerRadius * 1.6);
  let size = opts.textSize;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${opts.weight} ${size}px ${opts.fontFamily}`;
  const measured = ctx.measureText(text).width;
  if (measured > limit) size = Math.max(8, size * (limit / measured));
  ctx.font = `${opts.weight} ${size}px ${opts.fontFamily}`;
  if (opts.textGlow) {
    ctx.shadowColor = withAlpha(opts.textColor, 0.55);
    ctx.shadowBlur = Math.max(3, size * 0.22);
  }
  if (opts.textStroke) {
    ctx.strokeStyle = opts.textColor;
    ctx.lineWidth = Math.max(1, size * 0.06);
    ctx.strokeText(text, cx, cy);
  } else {
    ctx.fillStyle = opts.textColor;
    ctx.fillText(text, cx, cy);
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
}

/** 闭合波形环：围绕中心文字画一条半径随能量起伏的连续曲线。 */
function drawWaveRing(ctx, body, frame, st, opts) {
  const cx = body.x + body.w / 2;
  const cy = body.y + body.h / 2;
  const n = opts.resolution;
  if (!Array.isArray(st.wave) || st.wave.length !== n) st.wave = new Array(n).fill(0);

  for (let i = 0; i < n; i += 1) {
    const target = energyAt(frame, i / n, opts.mirror);
    st.wave[i] += (target - st.wave[i]) * (1 - opts.smooth);
  }

  // 空间低通：相邻采样点抹匀，波形才顺滑
  const radius = new Array(n);
  const spread = opts.softness;
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let weight = 0;
    for (let k = -spread; k <= spread; k += 1) {
      const w = 1 - Math.abs(k) / (spread + 1);
      sum += st.wave[(i + k + n * 2) % n] * w;
      weight += w;
    }
    const v = clamp(sum / weight, 0, 1);
    radius[i] = opts.innerRadius + opts.floorLength + v * opts.amplitude;
  }

  const points = radius.map((r, i) => {
    const angle = -Math.PI / 2 + opts.rotate + (i / n) * TAU;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  });

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const cur = points[i];
      ctx.quadraticCurveTo(prev[0], prev[1], (prev[0] + cur[0]) / 2, (prev[1] + cur[1]) / 2);
    }
    const last = points[points.length - 1];
    ctx.quadraticCurveTo(last[0], last[1], (last[0] + points[0][0]) / 2, (last[1] + points[0][1]) / 2);
    ctx.closePath();
  };

  if (opts.fill) {
    // 只填「基线圆 → 波形」之间那圈带状区域，不是整块实心圆
    const outer = opts.innerRadius + opts.floorLength + opts.amplitude;
    const grad = ctx.createRadialGradient(cx, cy, Math.max(1, opts.innerRadius), cx, cy, outer);
    grad.addColorStop(0, withAlpha(opts.color, opts.fillAlpha * 0.35));
    grad.addColorStop(1, withAlpha(opts.colorEnd, opts.fillAlpha));
    ctx.save();
    tracePath();
    ctx.arc(cx, cy, opts.innerRadius, 0, TAU, true);
    ctx.fillStyle = grad;
    ctx.fill('evenodd');
    ctx.restore();
  }

  tracePath();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = opts.lineWidth;
  if (opts.glow) {
    ctx.shadowColor = withAlpha(opts.color, 0.7);
    ctx.shadowBlur = Math.max(4, opts.lineWidth * 3.2);
  }
  ctx.strokeStyle = withAlpha(opts.colorEnd, 0.95);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  if (opts.baseline) {
    ctx.beginPath();
    ctx.arc(cx, cy, opts.innerRadius, 0, TAU);
    ctx.strokeStyle = withAlpha(opts.color, 0.16);
    ctx.lineWidth = Math.max(0.7, opts.lineWidth * 0.5);
    ctx.stroke();
  }
}

export async function activate(context) {
  context.registerModule({
    id: 'textSpectrum',
    name: '文字环波形频谱',
    code: 'TEXT RING WAVE',
    glyph: '文',
    about: '一根中心文字，外面绕一条闭合的波形频谱：曲线半径随频段能量起伏，是一条连续的波而不是柱状条。整体跟随模块尺寸缩放，可复制多份。',
    w: 620,
    h: 620,
    category: 'PLUGIN',
    minW: 180,
    minH: 180,
    options: [
      { key: 'text', label: '中心文字', type: 'text', default: 'NEON', maxLength: 24 },
      { key: 'textSize', label: '文字字号（px）', type: 'range', min: 10, max: 220, step: 2, default: 96, unit: 'px' },
      { key: 'weight', label: '文字字重', type: 'select', options: [['300', '300 · 细'], ['400', '400 · 常规'], ['600', '600 · 半粗'], ['700', '700 · 粗'], ['900', '900 · 特粗']], default: '700' },
      { key: 'ringRadius', label: '环半径（占半边长 %）', type: 'range', min: 20, max: 95, step: 1, default: 58, unit: '%' },
      { key: 'amplitude', label: '波幅（占半边长 %）', type: 'range', min: 2, max: 40, step: 1, default: 18, unit: '%' },
      { key: 'floorLength', label: '波底（占半边长 %）', type: 'range', min: 0, max: 10, step: 0.5, default: 1, unit: '%' },
      { key: 'resolution', label: '采样点数', type: 'range', min: 60, max: 720, step: 20, default: 260, unit: '' },
      { key: 'softness', label: '柔化（相邻点抹匀）', type: 'range', min: 0, max: 12, step: 1, default: 4, unit: '' },
      { key: 'smooth', label: '平滑（时间方向）', type: 'range', min: 0, max: 95, step: 1, default: 55, unit: '%' },
      { key: 'lineWidth', label: '线宽（占半边长 %）', type: 'range', min: 0.2, max: 4, step: 0.1, default: 0.9, unit: '%' },
      { key: 'rotate', label: '起始角度（度）', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'color', label: '主色', type: 'color', default: '#7FE7FF' },
      { key: 'colorEnd', label: '外沿色', type: 'color', default: '#FF4F8B' },
      { key: 'glow', label: '外发光', type: 'toggle', default: true },
      { key: 'fill', label: '填充到基线', type: 'toggle', default: true },
      { key: 'fillAlpha', label: '填充浓度', type: 'range', min: 0, max: 60, step: 1, default: 18, unit: '%' },
      { key: 'mirror', label: '左右对称', type: 'toggle', default: true },
      { key: 'baseline', label: '显示基线圆环', type: 'toggle', default: true },
      { key: 'textColor', label: '文字颜色', type: 'color', default: '#FFFFFF' },
      { key: 'textGlow', label: '文字发光', type: 'toggle', default: true },
      { key: 'textStroke', label: '文字描边（不填充）', type: 'toggle', default: false },
    ],
    draw(ctx, mod, body, frame, st) {
      const half = Math.min(body.w, body.h) / 2;
      const o = mod.options || {};
      const num = (key, fallback) => (Number.isFinite(Number(o[key])) ? Number(o[key]) : fallback);
      const opts = {
        text: String(o.text ?? 'NEON'),
        textSize: clamp(num('textSize', 96), 10, 220),
        weight: ['300', '400', '600', '700', '900'].includes(String(o.weight)) ? String(o.weight) : '700',
        fontFamily: `"Cascadia Code", ${MONO}`,
        innerRadius: half * clamp(num('ringRadius', 58), 20, 95) / 100,
        amplitude: half * clamp(num('amplitude', 18), 2, 40) / 100,
        floorLength: half * clamp(num('floorLength', 1), 0, 10) / 100,
        resolution: clamp(Math.round(num('resolution', 260)), 60, 720),
        softness: clamp(Math.round(num('softness', 4)), 0, 12),
        smooth: clamp(num('smooth', 55), 0, 95) / 100,
        lineWidth: Math.max(0.8, half * clamp(num('lineWidth', 0.9), 0.2, 4) / 100),
        rotate: clamp(num('rotate', 0), -180, 180) * Math.PI / 180,
        color: typeof o.color === 'string' && o.color ? o.color : '#7FE7FF',
        colorEnd: typeof o.colorEnd === 'string' && o.colorEnd ? o.colorEnd : '#FF4F8B',
        glow: o.glow !== false,
        fill: o.fill !== false,
        fillAlpha: clamp(num('fillAlpha', 18), 0, 60) / 100,
        mirror: o.mirror !== false,
        baseline: o.baseline !== false,
        textColor: typeof o.textColor === 'string' && o.textColor ? o.textColor : '#FFFFFF',
        textGlow: o.textGlow !== false,
        textStroke: o.textStroke === true,
      };
      drawWaveRing(ctx, body, frame, st, opts);
      drawCenterText(ctx, body, opts);
    },
  });
}

export async function deactivate() {}
