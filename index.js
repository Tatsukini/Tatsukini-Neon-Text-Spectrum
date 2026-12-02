// Copyright (C) 2026 Tatsukini
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tatsukini-Neon-Text-Spectrum — 文字轮廓频谱。
//
// 文字先被画成粗描边字形，然后沿着字形边缘取采样点，
// 每个点沿法线长出一根频谱刺：长度随频段能量伸缩。
// 结果就是「文字本身由频谱构成」，区块化、像素感的观感。
// 整体跟随模块尺寸缩放，可复制多份。

const TAU = Math.PI * 2;

const MONO = '"Cascadia Code", "Consolas", "SFMono-Regular", monospace';

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function dbToNorm(db, floor = -92) {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - floor) / -floor, 0, 1);
}

/** 按角度取频谱能量，bin 之间线性插值，刺与刺之间才不会跳变。 */
function energyAtAngle(frame, angle) {
  const left = frame?.freqL || frame?.freq || null;
  const right = frame?.freqR || null;
  if (!left || !left.length) return 0;
  const t = ((angle / TAU) + 0.5 + 2) % 1;
  const pos = clamp(t, 0, 1);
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

/**
 * 把文字画进离屏画布、抽边缘、用 Sobel 求法线。
 * 只在参数变化时重算，逐帧复用缓存。
 */
function buildOutline(cache, text, size, weight, strokeRatio, sampleStep) {
  const key = `${text}|${Math.round(size)}|${weight}|${strokeRatio}|${sampleStep}`;
  if (cache.key === key) return cache.data;

  const dim = Math.max(96, Math.min(1024, Math.round(size * 1.9)));
  const canvas = document.createElement('canvas');
  canvas.width = dim;
  canvas.height = dim;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, dim, dim);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${weight} ${size}px "Cascadia Code", ${MONO}`;
  g.lineJoin = 'miter';
  g.lineWidth = Math.max(1, size * strokeRatio);
  g.strokeStyle = '#fff';
  g.strokeText(text, dim / 2, dim / 2);
  g.fillStyle = '#fff';
  g.fillText(text, dim / 2, dim / 2);

  const img = g.getImageData(0, 0, dim, dim).data;
  const mask = new Uint8Array(dim * dim);
  for (let i = 0; i < dim * dim; i += 1) mask[i] = img[i * 4 + 3] > 120 ? 1 : 0;

  const at = (x, y) => (x < 0 || y < 0 || x >= dim || y >= dim ? 0 : mask[y * dim + x]);
  const points = [];
  const step = Math.max(1, Math.round(sampleStep));
  for (let y = 1; y < dim - 1; y += step) {
    for (let x = 1; x < dim - 1; x += step) {
      if (!at(x, y)) continue;
      if (at(x - 1, y) && at(x + 1, y) && at(x, y - 1) && at(x, y + 1)) continue;
      const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)
        + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
      const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)
        + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
      const len = Math.hypot(gx, gy);
      if (len < 1e-4) continue;
      // 梯度指向字形内部，取反得到朝外的法线
      const nx = -gx / len;
      const ny = -gy / len;
      const dx = (x - dim / 2) / (dim / 2);
      const dy = (y - dim / 2) / (dim / 2);
      points.push({
        x: x / dim - 0.5,
        y: y / dim - 0.5,
        nx,
        ny,
        angle: Math.atan2(dy, dx),
      });
    }
  }

  // 按字形实际外框归一化：文字要撑满模块，而不是按画布尺寸缩水
  let minX = 1, maxX = -1, minY = 1, maxY = -1;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const fit = Math.max(spanX, spanY);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const data = { points, dim, spanX, spanY, fit, centerX, centerY };
  cache.key = key;
  cache.data = data;
  return data;
}

export async function activate(context) {
  context.registerModule({
    id: 'textSpectrum',
    name: '文字轮廓频谱',
    code: 'TEXT OUTLINE SPECTRUM',
    glyph: '文',
    about: '文字被画成粗描边字形，边缘每隔几个像素长出一根频谱刺，刺长随频段能量伸缩 —— 整段文字由频谱构成。像素块化的观感，整体跟随模块尺寸缩放，可复制多份。',
    w: 620,
    h: 620,
    category: 'PLUGIN',
    minW: 160,
    minH: 160,
    options: [
      { key: 'text', label: '文字', type: 'text', default: '0', maxLength: 16 },
      { key: 'textSize', label: '字号（px）', type: 'range', min: 40, max: 420, step: 4, default: 300, unit: 'px' },
      { key: 'weight', label: '字重', type: 'select', options: [['400', '400 · 常规'], ['600', '600 · 半粗'], ['700', '700 · 粗'], ['900', '900 · 特粗']], default: '900' },
      { key: 'strokeRatio', label: '描边粗细（相对字号）', type: 'range', min: 0.01, max: 0.16, step: 0.005, default: 0.10, unit: '' },
      { key: 'sampleStep', label: '采样步长（px，越小越密）', type: 'range', min: 1, max: 12, step: 1, default: 2, unit: 'px' },
      { key: 'spikeMax', label: '刺长上限（占画布 %）', type: 'range', min: 1, max: 30, step: 1, default: 12, unit: '%' },
      { key: 'spikeFloor', label: '刺底长（占画布 %）', type: 'range', min: 0, max: 6, step: 0.25, default: 0.5, unit: '%' },
      { key: 'barWidth', label: '刺宽（占画布 %）', type: 'range', min: 0.4, max: 4, step: 0.1, default: 1.4, unit: '%' },
      { key: 'smooth', label: '平滑', type: 'range', min: 0, max: 95, step: 1, default: 55, unit: '%' },
      { key: 'rotate', label: '旋转（度）', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'alpha', label: '不透明度', type: 'range', min: 10, max: 100, step: 1, default: 96, unit: '%' },
      { key: 'color', label: '刺颜色', type: 'color', default: '#FFFFFF' },
      { key: 'fillGlyph', label: '同时填充字形', type: 'toggle', default: false },
      { key: 'pixelated', label: '像素块观感（阶梯状）', type: 'toggle', default: true },
    ],
    draw(ctx, mod, body, frame, st) {
      const o = mod.options || {};
      const num = (key, fallback) => (Number.isFinite(Number(o[key])) ? Number(o[key]) : fallback);
      const text = String(o.text ?? '0').slice(0, 16) || '0';
      const size = clamp(num('textSize', 300), 40, 420);
      const weight = ['400', '600', '700', '900'].includes(String(o.weight)) ? String(o.weight) : '900';
      const strokeRatio = clamp(num('strokeRatio', 0.10), 0.01, 0.16);
      const sampleStep = clamp(Math.round(num('sampleStep', 2)), 1, 12);
      const smooth = clamp(num('smooth', 55), 0, 95) / 100;
      const rotate = clamp(num('rotate', 0), -180, 180) * Math.PI / 180;
      const color = typeof o.color === 'string' && o.color ? o.color : '#FFFFFF';
      const alpha = clamp(num('alpha', 96), 10, 100) / 100;
      const pixelated = o.pixelated !== false;

      const short = Math.min(body.w, body.h);
      const spikeMax = short * clamp(num('spikeMax', 12), 1, 30) / 100;
      const spikeFloor = short * clamp(num('spikeFloor', 0.5), 0, 6) / 100;
      const barWidth = Math.max(2, short * clamp(num('barWidth', 1.4), 0.4, 4) / 100);

      if (!st.cache) st.cache = {};
      const outline = buildOutline(st.cache, text, size, weight, strokeRatio, sampleStep);
      if (!outline.points.length) return;

      const cx = body.x + body.w / 2;
      const cy = body.y + body.h / 2;
      const scale = short * 0.70;
      const cosR = Math.cos(rotate);
      const sinR = Math.sin(rotate);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;

      if (!st.values || st.values.length !== outline.points.length) {
        st.values = new Float32Array(outline.points.length);
      }
      const values = st.values;

      for (let i = 0; i < outline.points.length; i += 1) {
        const p = outline.points[i];
        const target = energyAtAngle(frame, p.angle);
        values[i] += (target - values[i]) * (1 - smooth);
        const v = values[i];
        const len = spikeFloor + v * spikeMax;

        // 文字局部坐标 → 舞台坐标（按字形外框撑满模块，含旋转）
        const px = ((p.x - outline.centerX) / outline.fit) * scale;
        const py = ((p.y - outline.centerY) / outline.fit) * scale;
        const rx = px * cosR - py * sinR;
        const ry = px * sinR + py * cosR;
        const nx = p.nx * cosR - p.ny * sinR;
        const ny = p.nx * sinR + p.ny * cosR;

        const startX = cx + rx;
        const startY = cy + ry;

        if (pixelated) {
          // 沿法线铺一串小方块，形成阶梯状的像素块
          const blocks = Math.max(1, Math.round(len / (barWidth * 1.15)));
          const stepLen = len / blocks;
          const w = Math.max(2, Math.round(barWidth));
          for (let k = 0; k < blocks; k += 1) {
            const t0 = k * stepLen;
            const bx = startX + nx * (t0 + stepLen / 2);
            const by = startY + ny * (t0 + stepLen / 2);
            ctx.fillRect(Math.round(bx - w / 2), Math.round(by - w / 2), w, w);
          }
        } else {
          ctx.lineWidth = barWidth;
          ctx.lineCap = 'butt';
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.moveTo(startX, startY);
          ctx.lineTo(startX + nx * len, startY + ny * len);
          ctx.stroke();
        }
      }

      if (o.fillGlyph === true) {
        ctx.globalAlpha = alpha * 0.18;
        ctx.font = `${weight} ${size * (scale / outline.dim)}px "Cascadia Code", ${MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, cx, cy);
      }

      ctx.restore();
    },
  });
}

export async function deactivate() {}
