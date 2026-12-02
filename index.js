// Copyright (C) 2026 Tatsukini
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tatsukini-Neon-Text-Spectrum — 用文字与数字构成频谱形状。
// 每个字符是一根「频谱柱」：能量越高，字符越靠后（字母表越靠后的字符 / 越亮的字形）。

const TAU = Math.PI * 2;

const MONO = '"Cascadia Code", "Consolas", "SFMono-Regular", monospace';

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** dB 频谱归一化成 0–1。数组里本来就是 dB，用固定下限比动态归一更稳。 */
function dbToNorm(db, floor = -92) {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - floor) / -floor, 0, 1);
}

/** 把 bar 索引映射成对数分布的频段索引。 */
function barToBin(bar, bars, binCount) {
  if (binCount <= 1) return 0;
  const low = 1;
  const high = Math.max(low + 1, Math.floor(binCount * 0.62));
  const t = bars <= 1 ? 0 : bar / (bars - 1);
  const ratio = Math.pow(high / low, t);
  return clamp(Math.round(low * ratio), 0, binCount - 1);
}

function pickCharset(mod) {
  const raw = String(mod.options?.charset || '');
  const chars = Array.from(raw);
  return chars.length ? chars : ['0'];
}

function energyAt(mod, frame, bar, bars, fallback) {
  const left = frame?.freqL || frame?.freq || null;
  const right = frame?.freqR || null;
  if (!left || !left.length) return fallback;
  const bin = barToBin(bar, bars, left.length);
  const l = dbToNorm(left[bin]);
  const r = right && right.length ? dbToNorm(right[bin]) : l;
  return clamp((l + r) * 0.5, 0, 1);
}

function drawColumns(ctx, mod, body, frame, st, opts) {
  const bars = opts.bars;
  const chars = opts.chars;
  const gap = opts.gap;
  const fontSize = opts.fontSize;
  const slot = (body.w - gap * (bars - 1)) / bars;
  if (slot <= 0.5) return;
  const valueWidth = Math.max(1, slot * 0.78);
  const baseY = body.y + body.h;
  const smooth = opts.smooth;
  if (!Array.isArray(st.values) || st.values.length !== bars) st.values = new Array(bars).fill(0);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${fontSize}px ${MONO}`;
  for (let bar = 0; bar < bars; bar += 1) {
    const target = energyAt(mod, frame, bar, bars, 0);
    st.values[bar] = st.values[bar] + (target - st.values[bar]) * (1 - smooth);
    const v = st.values[bar];
    const height = Math.max(fontSize, v * body.h);
    const count = Math.max(1, Math.floor(height / (fontSize * 0.94)));
    const x = body.x + bar * (slot + gap) + slot / 2;
    for (let k = 0; k < count; k += 1) {
      const norm = count <= 1 ? 1 : k / (count - 1);
      const index = opts.invert ? Math.floor(norm * (chars.length - 1)) : Math.floor((1 - norm) * (chars.length - 1));
      let ch = chars[clamp(index, 0, chars.length - 1)];
      if (opts.shuffle) ch = chars[Math.floor(Math.random() * chars.length)];
      const y = baseY - k * fontSize * 0.94;
      const alpha = 0.35 + 0.65 * (1 - norm);
      ctx.fillStyle = opts.stroke ? null : withAlpha(opts.color, alpha);
      if (opts.stroke) {
        ctx.strokeStyle = withAlpha(opts.color, alpha);
        ctx.lineWidth = Math.max(0.6, fontSize * 0.07);
        ctx.strokeText(ch, x, y, valueWidth * 1.6);
      } else {
        ctx.fillText(ch, x, y, valueWidth * 1.6);
      }
    }
  }
}

function drawRing(ctx, mod, body, frame, st, opts) {
  const bars = opts.bars;
  const chars = opts.chars;
  const fontSize = opts.fontSize;
  const cx = body.x + body.w / 2;
  const cy = body.y + body.h / 2;
  const inner = Math.min(body.w, body.h) * 0.26;
  const outer = Math.min(body.w, body.h) * 0.48;
  const smooth = opts.smooth;
  if (!Array.isArray(st.values) || st.values.length !== bars) st.values = new Array(bars).fill(0);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${fontSize}px ${MONO}`;
  for (let bar = 0; bar < bars; bar += 1) {
    const target = energyAt(mod, frame, bar, bars, 0);
    st.values[bar] = st.values[bar] + (target - st.values[bar]) * (1 - smooth);
    const v = st.values[bar];
    const length = Math.max(fontSize, v * (outer - inner));
    const count = Math.max(1, Math.floor(length / (fontSize * 0.9)));
    const angle = (bar / bars) * TAU - Math.PI / 2;
    for (let k = 0; k < count; k += 1) {
      const radius = inner + k * fontSize * 0.9;
      const norm = count <= 1 ? 1 : k / (count - 1);
      const index = opts.invert ? Math.floor(norm * (chars.length - 1)) : Math.floor((1 - norm) * (chars.length - 1));
      let ch = chars[clamp(index, 0, chars.length - 1)];
      if (opts.shuffle) ch = chars[Math.floor(Math.random() * chars.length)];
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      const alpha = 0.35 + 0.65 * (1 - norm);
      if (opts.stroke) {
        ctx.strokeStyle = withAlpha(opts.color, alpha);
        ctx.lineWidth = Math.max(0.6, fontSize * 0.07);
        ctx.strokeText(ch, x, y, fontSize * 1.6);
      } else {
        ctx.fillStyle = withAlpha(opts.color, alpha);
        ctx.fillText(ch, x, y, fontSize * 1.6);
      }
    }
  }
}

function withAlpha(hex, alpha) {
  const a = clamp(Number(alpha), 0, 1);
  const s = String(hex || '#ffffff').replace('#', '').trim();
  const rgb = s.length === 3 ? s.split('').map((c) => c + c).join('') : s.slice(0, 6);
  if (a >= 0.999) return `#${rgb.toUpperCase()}`;
  const n = parseInt(rgb.padEnd(6, '0'), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export async function activate(context) {
  context.registerModule({
    id: 'textSpectrum',
    name: '文字频谱',
    code: 'TEXT SPECTRUM',
    glyph: '文',
    about: '用文字与数字构成频谱形状：每个字符是一根频谱柱，可竖排或环形排列。字符集、字号、字重、间距、排列方式、颜色、描边、反相与乱序都能调。',
    w: 640,
    h: 260,
    category: 'PLUGIN',
    minW: 220,
    minH: 120,
    options: [
      {
        key: 'charset',
        label: '字符集',
        type: 'text',
        default: '0123456789#@%&$*+=/\\|<>',
        maxLength: 64,
      },
      { key: 'layout', label: '排列方式', type: 'select', options: [['columns', '竖排柱状'], ['ring', '环形']], default: 'columns' },
      { key: 'bars', label: '频谱柱数量', type: 'range', min: 8, max: 160, step: 1, default: 56, unit: '' },
      { key: 'fontSize', label: '字号', type: 'range', min: 6, max: 72, step: 1, default: 14, unit: 'px' },
      { key: 'weight', label: '字重', type: 'select', options: [['300', '300 · 细'], ['400', '400 · 常规'], ['600', '600 · 半粗'], ['700', '700 · 粗'], ['900', '900 · 特粗']], default: '700' },
      { key: 'gap', label: '柱间距', type: 'range', min: 0, max: 12, step: 0.5, default: 1.5, unit: 'px' },
      { key: 'smooth', label: '平滑', type: 'range', min: 0, max: 95, step: 1, default: 55, unit: '%' },
      { key: 'color', label: '字符颜色', type: 'color', default: '#FFFFFF' },
      { key: 'stroke', label: '描边（不填充）', type: 'toggle', default: false },
      { key: 'invert', label: '反相字符', type: 'toggle', default: false },
      { key: 'shuffle', label: '乱序字符', type: 'toggle', default: false },
    ],
    draw(ctx, mod, body, frame, st) {
      const bars = clamp(Math.round(Number(mod.options?.bars ?? 56)), 8, 160);
      const opts = {
        bars,
        chars: pickCharset(mod),
        layout: mod.options?.layout === 'ring' ? 'ring' : 'columns',
        fontSize: clamp(Number(mod.options?.fontSize ?? 14), 6, 72),
        gap: clamp(Number(mod.options?.gap ?? 1.5), 0, 12),
        smooth: clamp(Number(mod.options?.smooth ?? 55), 0, 95) / 100,
        color: typeof mod.options?.color === 'string' && mod.options.color ? mod.options.color : '#FFFFFF',
        stroke: mod.options?.stroke === true,
        invert: mod.options?.invert === true,
        shuffle: mod.options?.shuffle === true,
      };
      const weight = ['300', '400', '600', '700', '900'].includes(String(mod.options?.weight)) ? String(mod.options.weight) : '700';
      // 字重通过临时覆盖 ctx.font 生效，画之前存一份完整字体串。
      const applyWeight = () => { ctx.font = `${weight} ${opts.fontSize}px ${MONO}`; };
      const originalFillText = ctx.fillText;
      const originalStrokeText = ctx.strokeText;
      ctx.fillText = function (text, x, y, maxWidth) { applyWeight(); return originalFillText.call(ctx, text, x, y, maxWidth); };
      ctx.strokeText = function (text, x, y, maxWidth) { applyWeight(); return originalStrokeText.call(ctx, text, x, y, maxWidth); };
      try {
        if (opts.layout === 'ring') drawRing(ctx, mod, body, frame, st, opts);
        else drawColumns(ctx, mod, body, frame, st, opts);
      } finally {
        ctx.fillText = originalFillText;
        ctx.strokeText = originalStrokeText;
      }
    },
  });
}

export async function deactivate() {}
