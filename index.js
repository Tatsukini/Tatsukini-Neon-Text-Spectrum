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

/**
 * 自适应归一化：不同版本的频谱数组可能是 dB（负值，-100~-10），
 * 也可能是线性幅度（0~1）。写死 dB 的话线性数组会全判成 0，
 * 结果就是「刺不动」——这里按数组实际量程自适应。
 */
function makeNormalizer(arr) {
  let min = Infinity;
  let max = -Infinity;
  const step = Math.max(1, Math.floor(arr.length / 256));
  for (let i = 1; i < arr.length; i += step) {
    const v = Number(arr[i]);
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return () => 0;
  // dB 模式：量程通常是 -100 ~ -10；线性模式：0 ~ 1
  const isDb = min < -1;
  const lo = isDb ? min : 0;
  const hi = isDb ? Math.max(max, min + 6) : Math.max(max, 1e-4);
  const span = Math.max(1e-4, hi - lo);
  return (v) => {
    if (!Number.isFinite(v)) return 0;
    return clamp((v - lo) / span, 0, 1);
  };
}

/** 按位置比例取频谱能量，bin 之间线性插值。 */
function energyAt(frame, t, norm) {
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
  const normL = norm || makeNormalizer(left);
  const normR = right && right.length ? makeNormalizer(right) : normL;
  const a = normL(left[clamp(i0, 0, left.length - 1)]);
  const b = normL(left[clamp(i1, 0, left.length - 1)]);
  const l = a + (b - a) * frac;
  if (!right || !right.length) return clamp(l, 0, 1);
  const c = normR(right[clamp(i0, 0, right.length - 1)]);
  const d = normR(right[clamp(i1, 0, right.length - 1)]);
  const r = c + (d - c) * frac;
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
  // 先填实字形，再用细描边加粗一点点 —— 这样掩膜就是『实心字母 + 孔洞』，
  // 轮廓正好是字母的外形，不会像纯描边那样出现内外两条平行边。
  g.fillText(text, dim / 2, dim / 2);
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
/**
 * Marching squares：把二值掩膜矢量化成一条条有序闭合轮廓。
 * 每个格子按 4 个角点的 0/1 情况生成 0–2 条线段，再按端点拼接成环。
 * 这样拿到的是顺时针/逆时针有序点列，外圈与字腔各成一条独立环。
 */
function traceLoops(mask, dim) {
  const at = (x, y) => (x < 0 || y < 0 || x >= dim || y >= dim ? 0 : mask[y * dim + x]);
  const segs = [];
  const mid = (x, y) => [x, y];
  for (let y = 0; y < dim - 1; y += 1) {
    for (let x = 0; x < dim - 1; x += 1) {
      const tl = at(x, y);
      const tr = at(x + 1, y);
      const br = at(x + 1, y + 1);
      const bl = at(x, y + 1);
      const code = tl | (tr << 1) | (br << 2) | (bl << 3);
      if (code === 0 || code === 15) continue;
      const top = mid(x + 0.5, y);
      const right = mid(x + 1, y + 0.5);
      const bottom = mid(x + 0.5, y + 1);
      const left = mid(x, y + 0.5);
      const push = (a, b) => segs.push([a, b]);
      switch (code) {
        case 1: case 14: push(left, top); break;
        case 2: case 13: push(top, right); break;
        case 3: case 12: push(left, right); break;
        case 4: case 11: push(right, bottom); break;
        case 6: case 9: push(top, bottom); break;
        case 7: case 8: push(left, bottom); break;
        case 5: push(left, top); push(right, bottom); break;
        case 10: push(top, right); push(left, bottom); break;
        default: break;
      }
    }
  }

  // 按端点拼环
  const keyOf = (p) => `${p[0]},${p[1]}`;
  const map = new Map();
  segs.forEach((seg, i) => {
    for (const p of seg) {
      const k = keyOf(p);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(i);
    }
  });
  const used = new Uint8Array(segs.length);
  const loops = [];
  for (let i = 0; i < segs.length; i += 1) {
    if (used[i]) continue;
    const loop = [];
    let current = i;
    let point = segs[i][0];
    for (let guard = 0; guard < segs.length * 2; guard += 1) {
      used[current] = 1;
      loop.push(point);
      const seg = segs[current];
      const next = keyOf(seg[0]) === keyOf(point) ? seg[1] : seg[0];
      point = next;
      const candidates = map.get(keyOf(point)) || [];
      const follow = candidates.find((idx) => !used[idx]);
      if (follow === undefined) break;
      current = follow;
    }
    if (loop.length > 12) loops.push(loop);
  }
  return loops;
}

/** 按弧长把闭合环重采样成均匀分布的 n 个点。 */
function resampleLoop(loop, n) {
  const pts = loop.concat([loop[0]]);
  const lengths = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    lengths.push(total);
  }
  if (total < 1e-3) return [];
  const out = [];
  let cursor = 0;
  for (let k = 0; k < n; k += 1) {
    const target = (k / n) * total;
    while (cursor < lengths.length - 2 && lengths[cursor + 1] < target) cursor += 1;
    const span = Math.max(1e-6, lengths[cursor + 1] - lengths[cursor]);
    const f = (target - lengths[cursor]) / span;
    const a = pts[cursor];
    const b = pts[cursor + 1];
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

function buildContour(cache, maskData, rays, maxHits) {
  const key = `${rays}|${maxHits}|${cache.key}`;
  if (cache.contourKey === key) return cache.contour;

  const { mask, dim, minX, maxX, minY, maxY } = maskData;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const loops = traceLoops(mask, dim);
  const at = (x, y) => {
    if (x < 0 || y < 0 || x >= dim || y >= dim) return 0;
    return mask[(y | 0) * dim + (x | 0)];
  };

  // 按面积排序：第一个是外轮廓，第二个是字腔；其余都是碎片，丢掉
  const areas = loops.map((loop) => {
    let area = 0;
    for (let k = 0; k < loop.length; k += 1) {
      const a = loop[k];
      const b = loop[(k + 1) % loop.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(area) / 2;
  });
  const order = areas
    .map((area, index) => ({ area, index }))
    .sort((a, b) => b.area - a.area);
  const maxArea = order.length ? order[0].area : 0;
  // 只保留足够大的环：默认最多两圈（外轮廓 + 字腔），太小的一律当噪点
  const keep = order
    .filter((item) => item.area >= Math.max(1, maxArea * 0.08))
    .slice(0, 6)
    .map((item) => item.index);
  const outerIndex = keep.length ? keep[0] : -1;

  const points = [];
  const perLoop = Math.max(48, Math.round(rays / Math.max(1, keep.length)));
  keep.forEach((loopIndex) => {
    const sampled = resampleLoop(loops[loopIndex], perLoop);
    if (!sampled.length) return;
    const isOuter = loopIndex === outerIndex;
    const loopRadius = Math.sqrt(Math.max(1, areas[loopIndex]) / Math.PI);
    for (let k = 0; k < sampled.length; k += 1) {
      const prev = sampled[(k - 1 + sampled.length) % sampled.length];
      const next = sampled[(k + 1) % sampled.length];
      const tx = next[0] - prev[0];
      const ty = next[1] - prev[1];
      const tl = Math.hypot(tx, ty) || 1;
      let nx = ty / tl;
      let ny = -tx / tl;
      // 法线必须指向字形外：两侧各探 3px，只有外侧是空才是有效法线；
      // 两侧都在字内说明这里笔画太薄，方向不可靠，跳过不画。
      const outPos = at(sampled[k][0] + nx * 3, sampled[k][1] + ny * 3);
      const outNeg = at(sampled[k][0] - nx * 3, sampled[k][1] - ny * 3);
      if (outPos && outNeg) continue;
      if (outPos) {
        nx = -nx;
        ny = -ny;
      }
      points.push({
        x: sampled[k][0] - cx,
        y: sampled[k][1] - cy,
        nx,
        ny,
        t: k / sampled.length,
        outer: isOuter,
        // 该环的等效半径，用来限制内圈柱子别把孔洞填死
        loopRadius,
      });
    }
  });

  const contour = {
    points,
    span: Math.max(maxX - minX, maxY - minY) / 2,
    dim,
  };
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
      { key: 'weight', label: '字重', type: 'select', options: [['400', '400 · 常规'], ['600', '600 · 半粗'], ['700', '700 · 粗'], ['900', '900 · 特粗']], default: '400' },
      { key: 'strokeRatio', label: '描边粗细（相对字号）', type: 'range', min: 0.005, max: 0.12, step: 0.005, default: 0.02, unit: '' },
      { key: 'rays', label: '射线数量（刺的密度）', type: 'range', min: 120, max: 1600, step: 20, default: 700, unit: '' },
      { key: 'maxHits', label: '每条射线最多取几个圈', type: 'range', min: 1, max: 4, step: 1, default: 4, unit: '' },
      { key: 'spikeMax', label: '刺长上限（占画布 %）', type: 'range', min: 1, max: 30, step: 1, default: 10, unit: '%' },
      { key: 'spikeFloor', label: '刺底长（占画布 %）', type: 'range', min: 0, max: 6, step: 0.25, default: 1, unit: '%' },
      { key: 'barWidth', label: '刺宽（占画布 %）', type: 'range', min: 0.1, max: 2, step: 0.05, default: 0.22, unit: '%' },
      { key: 'smooth', label: '平滑', type: 'range', min: 0, max: 95, step: 1, default: 45, unit: '%' },
      { key: 'rotate', label: '旋转（度）', type: 'range', min: -180, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'alpha', label: '不透明度', type: 'range', min: 10, max: 100, step: 1, default: 96, unit: '%' },
      { key: 'color', label: '刺颜色', type: 'color', default: '#FFFFFF' },
      { key: 'showGlyph', label: '填充字形本体（默认关：只留频谱柱）', type: 'toggle', default: false },
      { key: 'innerSpikes', label: '内圈（字腔）也长刺', type: 'toggle', default: true },
      { key: 'innerLengthScale', label: '内圈柱长（外圈的 %）', type: 'range', min: 0, max: 150, step: 5, default: 70, unit: '%' },
      { key: 'innerWidthScale', label: '内圈柱粗（外圈的 %）', type: 'range', min: 0, max: 200, step: 5, default: 80, unit: '%' },
      { key: 'innerColor', label: '内圈颜色（空 = 跟随主色）', type: 'color', default: '#FF9FCF' },
      { key: 'repeat', label: '频谱重复段数（围着字形铺几遍）', type: 'range', min: 1, max: 24, step: 1, default: 6, unit: '' },
      { key: 'beatChroma', label: '随节奏的色差震动', type: 'toggle', default: false },
      { key: 'chromaAmount', label: '色差偏移（占画布 %）', type: 'range', min: 0, max: 8, step: 0.5, default: 2, unit: '%' },
      { key: 'chromaGate', label: '触发阈值（低频低于此值不触发）', type: 'range', min: 0, max: 90, step: 1, default: 22, unit: '%' },
      { key: 'chromaRotate', label: '随节奏转动幅度（度）', type: 'range', min: 0, max: 30, step: 1, default: 8, unit: '°' },
    ],
    draw(ctx, mod, body, frame, st) {
      const o = mod.options || {};
      const num = (key, fallback) => (Number.isFinite(Number(o[key])) ? Number(o[key]) : fallback);
      const text = String(o.text ?? '0').slice(0, 16) || '0';
      const size = clamp(num('textSize', 300), 40, 420);
      const weight = ['400', '600', '700', '900'].includes(String(o.weight)) ? String(o.weight) : '400';
      const strokeRatio = clamp(num('strokeRatio', 0.02), 0.005, 0.12);
      const rays = clamp(Math.round(num('rays', 700)), 120, 1600);
      const maxHits = clamp(Math.round(num('maxHits', 4)), 1, 4);
      const smooth = clamp(num('smooth', 45), 0, 95) / 100;
      const rotate = clamp(num('rotate', 0), -180, 180) * Math.PI / 180;
      const color = typeof o.color === 'string' && o.color ? o.color : '#FFFFFF';
      const alpha = clamp(num('alpha', 96), 10, 100) / 100;

      const short = Math.min(body.w, body.h);
      const spikeMax = short * clamp(num('spikeMax', 10), 1, 30) / 100;
      const spikeFloor = short * clamp(num('spikeFloor', 1), 0, 6) / 100;
      const barWidth = Math.max(0.8, short * clamp(num('barWidth', 0.22), 0.1, 2) / 100);

      if (!st.cache) st.cache = {};
      const maskData = buildMask(st.cache, text, size, weight, strokeRatio);
      const contour = buildContour(st.cache, maskData, rays, maxHits);
      const points = contour.points;
      if (!points.length) return;

      const cx = body.x + body.w / 2;
      const cy = body.y + body.h / 2;
      const scale = (short * 0.35) / Math.max(1, contour.span);

      const norm = makeNormalizer(frame?.freqL || frame?.freq || []);
      if (!st.values || st.values.length !== points.length) st.values = new Float32Array(points.length);
      const values = st.values;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.strokeStyle = color;

      // 先铺字形本体：直接用离屏掩膜等比贴回来，和刺的坐标系严格一致
      if (o.showGlyph === true) {
        const drawW = contour.dim * scale;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rotate);
        ctx.drawImage(maskData.canvas, -drawW / 2, -drawW / 2, drawW, drawW);
        ctx.restore();
      }
      const outerRing = maxHits - 1;
      const innerSpikes = o.innerSpikes !== false;
      // 内圈（字腔）单独的参数：长度倍率、粗细倍率、颜色，都能独立调
      const innerLengthScale = clamp(num('innerLengthScale', 70), 0, 150) / 100;
      const innerWidthScale = clamp(num('innerWidthScale', 80), 0, 200) / 100;
      const innerColor = typeof o.innerColor === 'string' && o.innerColor ? o.innerColor : '';
      // 把一段频谱重复铺满整条轮廓：repeat 段一模一样的频谱围着字形转
      const repeat = Math.max(1, Math.round(num('repeat', 6)));
      const barWidthPx = Math.max(1, barWidth);

      // 随节奏的色差震动：低频 + 响度 + 节拍脉冲 合成一个 0–1 的强度
      const beatChroma = o.beatChroma === true;
      // 只吃低频（鼓点）。响度先减阈值再拉满，没有鼓点时归零。
      const bass = clamp(Number(frame?.low) || 0, 0, 1);
      const gate = clamp(num('chromaGate', 22), 0, 90) / 100;
      const raw = clamp((bass - gate) / Math.max(0.05, 1 - gate), 0, 1);
      // 0.45 次幂做软膝：轻轻一下就出效果，重鼓更猛，安静时严格为 0
      const drive = raw <= 0 ? 0 : Math.pow(raw, 0.45);
      const chromaOffset = beatChroma
        ? short * clamp(num('chromaAmount', 2), 0, 8) / 100 * drive
        : 0;
      const chromaWobble = beatChroma
        ? clamp(num('chromaRotate', 8), 0, 30) * drive * Math.PI / 180
        : 0;

      // 整帧额外旋转（随节奏摆动），并把坐标整体转一次
      const totalRot = rotate + chromaWobble;
      const cosT = Math.cos(totalRot);
      const sinT = Math.sin(totalRot);

      const strokeBars = (dx, dy, colorOverride, widthScale) => {
        for (let i = 0; i < points.length; i += 1) {
          const p = points[i];
          if (!innerSpikes && !p.outer) continue;
          const tRepeat = ((p.t * repeat) % 1 + 1) % 1;
          const target = energyAt(frame, tRepeat, norm);
          values[i] += (target - values[i]) * (1 - smooth);
          const v = values[i];
          const cap = p.outer ? spikeMax : Math.min(spikeMax, p.loopRadius * 1.1);
          const len = spikeFloor + ((v * cap * (p.outer ? 1 : innerLengthScale)) || 0);

          const px = p.x * scale;
          const py = p.y * scale;
          const rx = px * cosT - py * sinT;
          const ry = px * sinT + py * cosT;
          const nx = p.nx * cosT - p.ny * sinT;
          const ny = p.nx * sinT + p.ny * cosT;
          const startX = cx + rx + dx;
          const startY = cy + ry + dy;

          ctx.lineWidth = (p.outer ? barWidthPx : Math.max(0.8, barWidthPx * innerWidthScale)) * widthScale;
          if (colorOverride) ctx.strokeStyle = colorOverride;
          else if (!p.outer && innerColor) ctx.strokeStyle = innerColor;
          else ctx.strokeStyle = color;
          ctx.lineCap = 'butt';
          ctx.beginPath();
          ctx.moveTo(startX, startY);
          ctx.lineTo(startX + nx * len, startY + ny * len);
          ctx.stroke();
        }
      };

      if (chromaOffset > 0.4) {
        // 先画两个错位的色通道，再叠主色 —— 就是色差震动的观感
        ctx.globalCompositeOperation = 'lighter';
        strokeBars(-chromaOffset, -chromaOffset * 0.6, '#00E5FF', 0.9);
        strokeBars(chromaOffset, chromaOffset * 0.6, '#FF2D95', 0.9);
        ctx.globalCompositeOperation = 'source-over';
      }
      strokeBars(0, 0, null, 1);
      ctx.restore();
    },
  });
}

export async function deactivate() {}
