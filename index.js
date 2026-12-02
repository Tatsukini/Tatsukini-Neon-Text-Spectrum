// Copyright (C) 2026 Tatsukini
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tatsukini-Neon-Text-Spectrum — 文字轮廓频谱。
//
// 文字先被画成粗描边字形，然后从字形中心向四周发射线，
// 求出射线与字形边缘的每个交点（外圈 + 内圈），
// 每个交点沿该处的轮廓法线长出一根频谱刺，刺长随频段能量伸缩。
// 观感是「文字由频谱构成」，内圈外圈都有，像素块化。
// 整体跟随模块尺寸缩放，可复制多份。

const TAU = Math.PI * 2;

const MONO = '"Cascadia Code", "Consolas", "SFMono-Regular", monospace';

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function dbToNorm(db, floor = -92) {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - floor) / -floor, 0, 1);
}

/** 按位置比例取频谱能量，bin 之间线性插值。 */
function energyAt(frame, t) {
  const left = frame?.freqL || frame?.freq || null;
  const right = frame?.freqR || null;
  if (!left || !left.length) return 0;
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
 * 把文字画进离屏画布，取 alpha 掩膜。
 * 只在文字 / 字号 / 字重 / 描边变化时重算。
 */
function buildMask(cache, text, size, weight, strokeRatio) {
  const key = `${text}|${Math.round(size)}|${weight}|${strokeRatio}`;
  if (cache.key === key) return cache.data;

  const dim = Math.max(128, Math.min(1024, Math.round(size * 2.2)));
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
  g.fillStyle = '#fff';
  // 只描边不填充：字形是空心的粗环，中间那圈留出来才是参考图的样子
  g.strokeText(text, dim / 2, dim / 2);

  const img = g.getImageData(0, 0, dim, dim).data;
  const mask = new Uint8Array(dim * dim);
  let minX = dim;
  let maxX = 0;
  let minY = dim;
  let maxY = 0;
  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      const on = img[(y * dim + x) * 4 + 3] > 120 ? 1 : 0;
      mask[y * dim + x] = on;
      if (on) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const data = { mask, dim, minX, maxX, minY, maxY, canvas };
  cache.key = key;
  cache.data = data;
  return data;
}

/**
 * 从字形中心向外发射线，求与字形边缘的交点。
 * 每条射线最多保留 maxHits 个交点（外圈、内圈各一个），
 * 每个交点附带该处的法线方向。
 */
function buildContour(cache, maskData, rays, maxHits) {
  const key = `${rays}|${maxHits}|${cache.key}`;
  if (cache.contourKey === key) return cache.contour;

  const { mask, dim, minX, maxX, minY, maxY } = maskData;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const maxR = Math.hypot(dim, dim) / 2;
  const at = (x, y) => {
    if (x < 0 || y < 0 || x >= dim || y >= dim) return 0;
    return mask[(y | 0) * dim + (x | 0)];
  };
  const points = [];

  for (let r = 0; r < rays; r += 1) {
    const angle = (r / rays) * TAU - Math.PI / 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let prev = at(cx, cy);
    let hits = 0;
    for (let rad = 1; rad < maxR && hits < maxHits; rad += 1) {
      const x = cx + dx * rad;
      const y = cy + dy * rad;
      const cur = at(x, y);
      if (cur !== prev) {
        const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)
          + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
        const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)
          + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
        const len = Math.hypot(gx, gy);
        let nx = len > 1e-4 ? -gx / len : dx;
        let ny = len > 1e-4 ? -gy / len : dy;
        // 法线必须指向字形外：沿法线走 2px 若还在字内，就翻转
        if (at(x + nx * 2, y + ny * 2)) {
          nx = -nx;
          ny = -ny;
        }
        points.push({ x: x - cx, y: y - cy, nx, ny, t: r / rays, ring: hits, outer: false });
        hits += 1;
      }
      prev = cur;
    }
    // 每条射线的最后一个交点才是字的真实外轮廓
    for (let k = points.length - 1; k >= 0; k -= 1) {
      if (points[k].t === r / rays) { points[k].outer = true; break; }
    }
  }

  const contour = { points, span: Math.max(maxX - minX, maxY - minY) / 2, dim };
  cache.contourKey = key;
  cache.contour = contour;
  return contour;
}

export async function activate(context) {
  context.registerModule({
    id: 'textSpectrum',
    name: '文字轮廓频谱',
    code: 'TEXT OUTLINE SPECTRUM',
    glyph: '文',
    about: '文字画成粗描边字形，从字形中心向外发射线，取到外圈与内圈的边缘交点，每个交点沿法线长出一根频谱刺 —— 整段文字由频谱构成，内圈外圈都有。整体跟随模块尺寸缩放，可复制多份。',
    w: 620,
    h: 620,
    category: 'PLUGIN',
    minW: 160,
    minH: 160,
    options: [
      { key: 'text', label: '文字', type: 'text', default: '0', maxLength: 16 },
      { key: 'textSize', label: '字号（px）', type: 'range', min: 40, max: 420, step: 4, default: 300, unit: 'px' },
      { key: 'weight', label: '字重', type: 'select', options: [['400', '400 · 常规'], ['600', '600 · 半粗'], ['700', '700 · 粗'], ['900', '900 · 特粗']], default: '900' },
      { key: 'strokeRatio', label: '描边粗细（相对字号）', type: 'range', min: 0.02, max: 0.2, step: 0.005, default: 0.06, unit: '' },
      { key: 'rays', label: '射线数量（刺的密度）', type: 'range', min: 60, max: 720, step: 10, default: 300, unit: '' },
      { key: 'maxHits', label: '每条射线最多取几个圈', type: 'range', min: 1, max: 4, step: 1, default: 4, unit: '' },
      { key: 'spikeMax', label: '刺长上限（占画布 %）', type: 'range', min: 1, max: 30, step: 1, default: 14, unit: '%' },
      { key: 'spikeFloor', label: '刺底长（占画布 %）', type: 'range', min: 0, max: 6, step: 0.25, default: 1, unit: '%' },
      { key: 'barWidth', label: '刺宽（占画布 %）', type: 'range', min: 0.4, max: 4, step: 0.1, default: 1.4, unit: '%' },
      { key: 'smooth', label: '平滑', type: 'range', min: 0, max: 95, step: 1, default: 45, unit: '%' },
      { key: 'rotate', label: '旋转（度）', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'alpha', label: '不透明度', type: 'range', min: 10, max: 100, step: 1, default: 96, unit: '%' },
      { key: 'color', label: '刺颜色', type: 'color', default: '#FFFFFF' },
      { key: 'showGlyph', label: '显示字形本体（实心轮廓）', type: 'toggle', default: true },
      { key: 'innerSpikes', label: '内圈也长刺', type: 'toggle', default: true },
      { key: 'pixelated', label: '像素块观感（阶梯状）', type: 'toggle', default: true },
    ],
    draw(ctx, mod, body, frame, st) {
      const o = mod.options || {};
      const num = (key, fallback) => (Number.isFinite(Number(o[key])) ? Number(o[key]) : fallback);
      const text = String(o.text ?? '0').slice(0, 16) || '0';
      const size = clamp(num('textSize', 300), 40, 420);
      const weight = ['400', '600', '700', '900'].includes(String(o.weight)) ? String(o.weight) : '900';
      const strokeRatio = clamp(num('strokeRatio', 0.06), 0.02, 0.2);
      const rays = clamp(Math.round(num('rays', 300)), 60, 720);
      const maxHits = clamp(Math.round(num('maxHits', 4)), 1, 4);
      const smooth = clamp(num('smooth', 45), 0, 95) / 100;
      const rotate = clamp(num('rotate', 0), -180, 180) * Math.PI / 180;
      const color = typeof o.color === 'string' && o.color ? o.color : '#FFFFFF';
      const alpha = clamp(num('alpha', 96), 10, 100) / 100;
      const pixelated = o.pixelated !== false;

      const short = Math.min(body.w, body.h);
      const spikeMax = short * clamp(num('spikeMax', 14), 1, 30) / 100;
      const spikeFloor = short * clamp(num('spikeFloor', 1), 0, 6) / 100;
      const barWidth = Math.max(2, short * clamp(num('barWidth', 1.4), 0.4, 4) / 100);

      if (!st.cache) st.cache = {};
      const maskData = buildMask(st.cache, text, size, weight, strokeRatio);
      const contour = buildContour(st.cache, maskData, rays, maxHits);
      const points = contour.points;
      if (!points.length) return;

      const cx = body.x + body.w / 2;
      const cy = body.y + body.h / 2;
      const scale = (short * 0.35) / Math.max(1, contour.span);
      const cosR = Math.cos(rotate);
      const sinR = Math.sin(rotate);

      if (!st.values || st.values.length !== points.length) st.values = new Float32Array(points.length);
      const values = st.values;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;

      // 先铺字形本体：直接用离屏掩膜等比贴回来，和刺的坐标系严格一致
      if (o.showGlyph !== false) {
        const drawW = contour.dim * scale;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rotate);
        ctx.drawImage(maskData.canvas, -drawW / 2, -drawW / 2, drawW, drawW);
        ctx.restore();
      }
      const outerRing = maxHits - 1;
      const innerSpikes = o.innerSpikes === true;
      for (let i = 0; i < points.length; i += 1) {
        const p = points[i];
        if (!innerSpikes && !p.outer) continue;
        // 非外轮廓（字腔边缘）的刺压短，避免糊成第二个字
        const ringScale = p.outer ? 1 : 0.28;
        const target = energyAt(frame, p.t);
        values[i] += (target - values[i]) * (1 - smooth);
        const v = values[i];
        // 内圈的刺短一些，否则会挤在字腔里糊成一团
        const len = (spikeFloor + v * spikeMax) * ringScale;

        const px = p.x * scale;
        const py = p.y * scale;
        const rx = px * cosR - py * sinR;
        const ry = px * sinR + py * cosR;
        const nx = p.nx * cosR - p.ny * sinR;
        const ny = p.nx * sinR + p.ny * cosR;
        const startX = cx + rx;
        const startY = cy + ry;

        if (pixelated) {
          const blocks = Math.max(1, Math.round(len / (barWidth * 1.02)));
          const stepLen = len / blocks;
          const w = Math.max(2, Math.round(barWidth));
          for (let k = 0; k < blocks; k += 1) {
            const t0 = k * stepLen + stepLen / 2;
            ctx.fillRect(
              Math.round(startX + nx * t0 - w / 2),
              Math.round(startY + ny * t0 - w / 2),
              w, w,
            );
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
      ctx.restore();
    },
  });
}

export async function deactivate() {}
