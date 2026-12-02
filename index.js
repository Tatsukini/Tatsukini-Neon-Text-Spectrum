// Copyright (C) 2026 Tatsukini
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tatsukini-Neon-Text-Spectrum — 文字环频谱。
//
// 一根中心文字，外圈环绕一圈频谱柱：柱长随能量伸缩，整体跟着模块大小缩放。
// 模块可以复制多份，每份独立文字、独立配色，互不影响。

const TAU = Math.PI * 2;

const MONO = '"Cascadia Code", "Consolas", "SFMono-Regular", monospace';

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** dB 频谱归一化成 0–1。频谱本身是 dB，用固定下限比动态归一稳。 */
function dbToNorm(db, floor = -92) {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - floor) / -floor, 0, 1);
}

/** 把 bar 索引映射成对数分布的频段索引，低频不至于挤在一起。 */
function barToBin(bar, bars, binCount) {
  if (binCount <= 1) return 0;
  const low = 1;
  const high = Math.max(low + 1, Math.floor(binCount * 0.62));
  const t = bars <= 1 ? 0 : bar / (bars - 1);
  const ratio = Math.pow(high / low, t);
  return clamp(Math.round(low * ratio), 0, binCount - 1);
}

function energyAt(frame, bar, bars, mirror) {
  const src = mirror ? Math.min(bar, bars - 1 - bar) : bar;
  const left = frame?.freqL || frame?.freq || null;
  const right = frame?.freqR || null;
  if (!left || !left.length) return 0;
  const bin = barToBin(src, mirror ? Math.ceil(bars / 2) : bars, left.length);
  const l = dbToNorm(left[bin]);
  const r = right && right.length ? dbToNorm(right[bin]) : l;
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

/** 中心文字：自动缩到环内能放下的字号。 */
function drawCenterText(ctx, body, opts) {
  const text = String(opts.text || '').trim();
  if (!text) return;
  const cx = body.x + body.w / 2;
  const cy = body.y + body.h / 2;
  const limit = Math.max(8, opts.innerRadius * 1.62);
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

/** 环绕一圈的频谱柱。 */
function drawRing(ctx, body, frame, st, opts) {
  const bars = opts.bars;
  const cx = body.x + body.w / 2;
  const cy = body.y + body.h / 2;
  if (!Array.isArray(st.values) || st.values.length !== bars) st.values = new Array(bars).fill(0);

  // 基线圆环：让人看清「环」的形状，能量低时也不至于空荡。
  if (opts.baseline) {
    ctx.beginPath();
    ctx.arc(cx, cy, opts.innerRadius, 0, TAU);
    ctx.strokeStyle = withAlpha(opts.color, 0.16);
    ctx.lineWidth = Math.max(0.7, opts.barWidth * 0.5);
    ctx.stroke();
  }

  ctx.lineCap = opts.roundCap ? 'round' : 'butt';
  ctx.lineWidth = opts.barWidth;
  const start = -Math.PI / 2 + opts.rotate;

  for (let bar = 0; bar < bars; bar += 1) {
    const target = energyAt(frame, bar, bars, opts.mirror);
    st.values[bar] += (target - st.values[bar]) * (1 - opts.smooth);
    const v = st.values[bar];
    const len = opts.floorLength + v * opts.maxLength;
    const angle = start + (bar / bars) * TAU;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const x1 = cx + cos * opts.innerRadius;
    const y1 = cy + sin * opts.innerRadius;
    const x2 = cx + cos * (opts.innerRadius + len);
    const y2 = cy + sin * (opts.innerRadius + len);
    const alpha = 0.32 + 0.68 * clamp(v * 1.25, 0, 1);
    ctx.strokeStyle = opts.gradient
      ? withAlpha(opts.colorEnd, alpha)
      : withAlpha(opts.color, alpha);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (opts.gradient) {
      // 内圈再叠一层主色，形成内冷外热的渐变观感。
      ctx.strokeStyle = withAlpha(opts.color, alpha * 0.85);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(cx + cos * (opts.innerRadius + len * 0.45), cy + sin * (opts.innerRadius + len * 0.45));
      ctx.stroke();
    }
  }
  ctx.lineCap = 'butt';
}

export async function activate(context) {
  context.registerModule({
    id: 'textSpectrum',
    name: '文字环频谱',
    code: 'TEXT RING SPECTRUM',
    glyph: '文',
    about: '一根中心文字，外圈环绕一圈频谱柱。柱长随能量伸缩，文字与整圈一起跟着模块尺寸缩放；模块可以复制多份，每份文字与配色独立。',
    w: 620,
    h: 620,
    category: 'PLUGIN',
    minW: 180,
    minH: 180,
    options: [
      { key: 'text', label: '中心文字', type: 'text', default: 'NEON', maxLength: 24 },
      { key: 'textSize', label: '文字字号（px）', type: 'range', min: 10, max: 220, step: 2, default: 96, unit: 'px' },
      { key: 'weight', label: '文字字重', type: 'select', options: [['300', '300 · 细'], ['400', '400 · 常规'], ['600', '600 · 半粗'], ['700', '700 · 粗'], ['900', '900 · 特粗']], default: '700' },
      { key: 'bars', label: '频谱柱数量', type: 'range', min: 12, max: 240, step: 1, default: 96, unit: '' },
      { key: 'ringRadius', label: '环半径（占半边长 %）', type: 'range', min: 30, max: 96, step: 1, default: 62, unit: '%' },
      { key: 'maxLength', label: '柱长上限（占半边长 %）', type: 'range', min: 2, max: 45, step: 1, default: 22, unit: '%' },
      { key: 'floorLength', label: '柱底长（占半边长 %）', type: 'range', min: 0, max: 12, step: 0.5, default: 2, unit: '%' },
      { key: 'barWidth', label: '柱宽（占半边长 %）', type: 'range', min: 0.2, max: 3, step: 0.1, default: 0.8, unit: '%' },
      { key: 'rotate', label: '起始角度（度）', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'smooth', label: '平滑', type: 'range', min: 0, max: 95, step: 1, default: 62, unit: '%' },
      { key: 'color', label: '主色', type: 'color', default: '#FF4F8B' },
      { key: 'colorEnd', label: '渐变外色', type: 'color', default: '#7FE7FF' },
      { key: 'gradient', label: '内冷外热渐变', type: 'toggle', default: true },
      { key: 'mirror', label: '左右对称', type: 'toggle', default: true },
      { key: 'baseline', label: '显示基线圆环', type: 'toggle', default: true },
      { key: 'roundCap', label: '柱端圆头', type: 'toggle', default: true },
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
        bars: clamp(Math.round(num('bars', 96)), 12, 240),
        innerRadius: half * clamp(num('ringRadius', 62), 30, 96) / 100,
        maxLength: half * clamp(num('maxLength', 22), 2, 45) / 100,
        floorLength: half * clamp(num('floorLength', 2), 0, 12) / 100,
        barWidth: Math.max(0.8, half * clamp(num('barWidth', 0.8), 0.2, 3) / 100),
        rotate: clamp(num('rotate', 0), -180, 180) * Math.PI / 180,
        smooth: clamp(num('smooth', 62), 0, 95) / 100,
        color: typeof o.color === 'string' && o.color ? o.color : '#FF4F8B',
        colorEnd: typeof o.colorEnd === 'string' && o.colorEnd ? o.colorEnd : '#7FE7FF',
        gradient: o.gradient !== false,
        mirror: o.mirror !== false,
        baseline: o.baseline !== false,
        roundCap: o.roundCap !== false,
        textColor: typeof o.textColor === 'string' && o.textColor ? o.textColor : '#FFFFFF',
        textGlow: o.textGlow !== false,
        textStroke: o.textStroke === true,
      };
      drawRing(ctx, body, frame, st, opts);
      drawCenterText(ctx, body, opts);
    },
  });
}

export async function deactivate() {}
