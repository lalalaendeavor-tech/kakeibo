/* 端末内OCR：前処理（紙の切り抜き・傾き補正・文字の大きさ合わせ・照明ムラ補正）と tesseract.js */
(function () {
'use strict';
const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const TESS_WORKER = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js';
let workerP = null, progressCb = () => {};
function loadScript(src) { return new Promise((res, rej) => { if (window.Tesseract) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('script')); document.head.appendChild(s); }); }
const OCR = {
  async recognize(canvas, onProgress) {
    progressCb = onProgress || (() => {});
    if (!workerP) {
      workerP = (async () => {
        progressCb({ status: '読み取りプログラムを準備中', progress: 0 });
        await loadScript(TESS);
        // 日本語データはこのアプリ自身のファイル（Base64）から供給する
        // 1つのHTMLファイル版（PC用）では、ファイルの中に埋め込んだデータを使う
        const dataUrl = window.__JPN_B64 ? URL.createObjectURL(new Blob([window.__JPN_B64], { type: 'text/plain' })) : new URL('upload-e49d446eaa39df5c.txt', location.href).href;
        const src = `const D=${JSON.stringify(dataUrl)},F=self.fetch.bind(self);
self.fetch=(u,o)=>/\\/jpn\\.traineddata$/.test(String(u))?F(D).then(r=>{if(!r.ok)throw new Error('lang');return r.text()}).then(t=>{const b=atob(t.trim()),a=new Uint8Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return new Response(a)}):F(u,o);
importScripts(${JSON.stringify(TESS_WORKER)});`;
        const workerPath = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
        const w = await Tesseract.createWorker('jpn', 1, {
          workerPath, workerBlobURL: false, langPath: new URL('lang', location.href).href, gzip: false, cacheMethod: 'none',
          logger: m => progressCb(m), errorHandler: () => {}
        });
        await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
        return w;
      })();
      workerP.catch(() => { workerP = null; });
    }
    const w = await workerP;
    const { data } = await w.recognize(canvas);
    return { text: data.text || '', lines: (data.lines || []).map(l => ({ text: l.text, confidence: l.confidence })) };
  }
};

const dims = s => [s.naturalWidth || s.width, s.naturalHeight || s.height];
function toGray(g, w, h) {
  const p = g.getImageData(0, 0, w, h).data, y = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < y.length; i += 4, j++) y[j] = (p[i] * 299 + p[i+1] * 587 + p[i+2] * 114) / 1000;
  return y;
}
function otsu(y) {
  const hist = new Float64Array(256); for (const v of y) hist[v]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, th = 128; const n = y.length;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; th = t; } }
  return th;
}
// 積分画像（局所平均の計算用）
function integral(y, W, H) {
  const ii = new Float64Array((W + 1) * (H + 1));
  for (let yy = 0; yy < H; yy++) { let row = 0; for (let x = 0; x < W; x++) { row += y[yy*W+x]; ii[(yy+1)*(W+1)+x+1] = ii[yy*(W+1)+x+1] + row; } }
  return ii;
}
function boxMean(ii, W, H, x, yy, R) {
  const ya = Math.max(0, yy - R), yb = Math.min(H, yy + R + 1), xa = Math.max(0, x - R), xb = Math.min(W, x + R + 1);
  return (ii[yb*(W+1)+xb] - ii[ya*(W+1)+xb] - ii[yb*(W+1)+xa] + ii[ya*(W+1)+xa]) / ((yb - ya) * (xb - xa));
}
// レシート（白い紙）の領域を探す：明るく色の付いていない部分の連結成分。
// 影で紙が2つに分かれても取りこぼさないよう、上下に並ぶ大きな成分はまとめる。
function findPaper(img) {
  const [iw, ih] = dims(img);
  const S = 480, sc = S / Math.max(iw, ih);
  const w = Math.max(1, Math.round(iw * sc)), h = Math.max(1, Math.round(ih * sc));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  const y = toGray(g, w, h);
  const th = otsu(y), m = new Uint8Array(w * h), px = g.getImageData(0, 0, w, h).data;
  let bgSum = 0, bgN = 0; for (const v of y) if (v <= th) { bgSum += v; bgN++; }
  const low = Math.max(bgN ? bgSum / bgN + (th - bgSum / bgN) * 0.45 : th * 0.7, 40);
  for (let i = 0, k = 0; i < m.length; i++, k += 4) {
    const mx = Math.max(px[k], px[k+1], px[k+2]), mn = Math.min(px[k], px[k+1], px[k+2]);
    const sat = mx ? (mx - mn) / mx : 0;
    m[i] = y[i] > th || (y[i] > low && sat < 0.18) ? 1 : 0;
  }
  const lab = new Int32Array(w * h), comps = [{}]; let cur = 0; const st = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || lab[i]) continue; cur++; let n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0; st.push(i); lab[i] = cur;
    while (st.length) { const k = st.pop(); n++; const x = k % w, yy = (k / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy;
      if (x > 0 && m[k-1] && !lab[k-1]) { lab[k-1] = cur; st.push(k-1); }
      if (x < w-1 && m[k+1] && !lab[k+1]) { lab[k+1] = cur; st.push(k+1); }
      if (yy > 0 && m[k-w] && !lab[k-w]) { lab[k-w] = cur; st.push(k-w); }
      if (yy < h-1 && m[k+w] && !lab[k+w]) { lab[k+w] = cur; st.push(k+w); } }
    comps.push({ n, x0, x1, y0, y1 });
  }
  let best = 0; for (let i = 1; i < comps.length; i++) if (!best || comps[i].n > comps[best].n) best = i;
  if (!best || comps[best].n < m.length * 0.06) return null;
  const B = comps[best], keep = new Uint8Array(comps.length); keep[best] = 1;
  for (let i = 1; i < comps.length; i++) {
    const C = comps[i]; if (i === best || C.n < B.n * 0.12) continue;
    const ov = Math.min(C.x1, B.x1) - Math.max(C.x0, B.x0);
    if (ov > (C.x1 - C.x0) * 0.6) keep[i] = 1;   // 同じ紙の影の部分（横位置がほぼ同じ）
  }
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let i = 0; i < m.length; i++) if (keep[lab[i]]) { const x = i % w, yy = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  if (area > m.length * 0.97) return null;   // 画像全体が紙（スキャンや接写）
  // 紙の行ごとの左右端（背景を白で塗りつぶすため）。紙の判定が欠けた行で文字を消さないよう、前後の行で広げる
  const raw = []; for (let yy = 0; yy < h; yy++) { let a = -1, b = -1; for (let x = 0; x < w; x++) if (keep[lab[yy*w+x]]) { if (a < 0) a = x; b = x; } raw.push([a, b]); }
  const K = Math.max(2, Math.round(h * 0.03)), rows = [];
  for (let yy = 0; yy < h; yy++) {
    if (yy < y0 || yy > y1) { rows.push([-1, -1]); continue; }
    let a = Infinity, b = -1;
    for (let t = Math.max(y0, yy - K); t <= Math.min(y1, yy + K); t++) if (raw[t][0] >= 0) { a = Math.min(a, raw[t][0]); b = Math.max(b, raw[t][1]); }
    rows.push(b < 0 ? [x0, x1] : [a, b]);
  }
  const pad = Math.round(Math.max(w, h) * 0.01);
  return { x: Math.max(0, x0 - pad) / sc, y: Math.max(0, y0 - pad) / sc, w: (Math.min(w - 1, x1 + pad) - Math.max(0, x0 - pad) + 1) / sc,
           h: (Math.min(h - 1, y1 + pad) - Math.max(0, y0 - pad) + 1) / sc, rows, sc, lw: w, lh: h };
}
// 文字の行の傾きと行の間隔を調べる（横方向の投影がいちばん鋭くなる角度を探す）
function measureLines(img, r, paper) {
  const A = 640, sc = Math.min(1, A / r.w);
  const W = Math.max(1, Math.round(r.w * sc)), H = Math.max(1, Math.round(r.h * sc));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, W, H);
  const y = toGray(g, W, H), ii = integral(y, W, H), R = Math.max(6, Math.round(W / 28));
  const xs = [], ys = [];
  for (let yy = 0; yy < H; yy++) {
    let a = 0, b = W - 1;
    if (paper) {   // 紙の縁は文字ではないので除く
      const ly = Math.min(paper.lh - 1, Math.round((r.y + yy / sc) * paper.sc)), [pa, pb] = paper.rows[ly];
      if (pa < 0) continue;
      const m = (pb - pa) * 0.04;
      a = Math.max(0, Math.ceil(((pa + m) / paper.sc - r.x) * sc)); b = Math.min(W - 1, Math.floor(((pb - m) / paper.sc - r.x) * sc));
    }
    for (let x = a; x <= b; x++) if (y[yy*W+x] < boxMean(ii, W, H, x, yy, R) * 0.8) { xs.push(x - W / 2); ys.push(yy); }
  }
  const n = xs.length;
  if (n < 300) return { angle: 0, pitch: 0 };
  const step = Math.max(1, Math.floor(n / 120000));
  const prof = new Float64Array(H + W);
  const score = deg => {
    const t = Math.tan(deg * Math.PI / 180), off = W / 2; prof.fill(0);
    for (let i = 0; i < n; i += step) { const k = Math.round(ys[i] - xs[i] * t + off); if (k >= 0 && k < prof.length) prof[k]++; }
    let s = 0; for (const v of prof) s += v * v; return s;
  };
  let bestA = 0, bestS = -1;
  for (let a = -15; a <= 15.001; a += 0.5) { const s = score(a); if (s > bestS) { bestS = s; bestA = a; } }
  const c0 = bestA;
  for (let a = c0 - 0.5; a <= c0 + 0.501; a += 0.1) { const s = score(a); if (s > bestS) { bestS = s; bestA = a; } }
  // 行の間隔：最良の角度での投影の自己相関
  score(bestA);
  let mean = 0; for (const v of prof) mean += v; mean /= prof.length;
  let bestL = 0, bestC = 0; const ac = [];
  for (let L = 4; L <= Math.min(120, prof.length / 3); L++) {
    let s = 0; for (let k = 0; k + L < prof.length; k++) s += (prof[k] - mean) * (prof[k + L] - mean); ac[L] = s;
  }
  for (let L = 5; L < ac.length - 1; L++) if (ac[L] > ac[L-1] && ac[L] >= ac[L+1] && ac[L] > bestC) { bestC = ac[L]; bestL = L; break; }
  return { angle: Math.round(bestA * 10) / 10, pitch: bestL ? bestL / sc : 0 };
}
function rotated(img, deg) {
  const [iw, ih] = dims(img), t = deg * Math.PI / 180, cs = Math.abs(Math.cos(t)), sn = Math.abs(Math.sin(t));
  const W = Math.round(iw * cs + ih * sn), H = Math.round(iw * sn + ih * cs);
  // 回したときにできる隅の余白は、写真の縁の色（机など）で埋める（黒で埋めると紙の判定や文字の判定を乱すため）
  const e = document.createElement('canvas'); e.width = 64; e.height = 64;
  const eg = e.getContext('2d', { willReadFrequently: true }); eg.drawImage(img, 0, 0, 64, 64);
  const ep = eg.getImageData(0, 0, 64, 64).data, sum = [0, 0, 0]; let cnt = 0;
  for (let k = 0; k < 64; k++) for (const [x, yy] of [[k, 0], [k, 63], [0, k], [63, k]]) { const o4 = (yy * 64 + x) * 4; sum[0] += ep[o4]; sum[1] += ep[o4+1]; sum[2] += ep[o4+2]; cnt++; }
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.fillStyle = `rgb(${sum.map(v => Math.round(v / cnt)).join(',')})`; g.fillRect(0, 0, W, H);
  g.imageSmoothingQuality = 'high'; g.translate(W / 2, H / 2); g.rotate(t); g.drawImage(img, -iw / 2, -ih / 2);
  return c;
}
// 前処理：紙の切り抜き → 傾き補正 → 文字の行の間隔が一定になるよう拡大縮小 → 照明ムラ補正（背景除算＋濃さの自動調整）
const TARGET_PITCH = 56;   // 処理後の行の間隔（px）。試験画像で精度と速さの釣り合いがよかった値（文字の高さ約35px）
function prepCanvas(img, opt = {}) {
  const o = { crop: true, deskew: true, mode: 'div', ...opt };
  let src = img, paper = o.crop ? findPaper(src) : null, info = { angle: 0, pitch: 0 };
  const [iw, ih] = dims(img);
  if (o.deskew) {
    info = measureLines(src, paper || { x: 0, y: 0, w: iw, h: ih }, paper);
    if (Math.abs(info.angle) >= 0.3) { src = rotated(img, -info.angle); paper = o.crop ? findPaper(src) : null; }
  }
  const [sw, sh] = dims(src);
  const r = paper || { x: 0, y: 0, w: sw, h: sh };
  let sc = o.width ? o.width / r.w : 1500 / r.w;
  if (!o.width && info.pitch > 0) {
    const want = (o.pitch || TARGET_PITCH) / info.pitch;
    if (r.w * want >= 700 && r.w * want <= 3200) sc = want;   // 行間が測れなかったときなどは従来どおり幅1500px
  }
  if (r.w * sc * r.h * sc > 14e6) sc = Math.sqrt(14e6 / (r.w * r.h));
  const W = Math.max(1, Math.round(r.w * sc)), H = Math.max(1, Math.round(r.h * sc));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, W, H);
  const y = toGray(g, W, H);
  const R = Math.max(8, Math.round(Math.min(W, 1500) / 22)), ii = integral(y, W, H);
  const q = new Float32Array(W * H);
  for (let yy = 0; yy < H; yy++) for (let x = 0; x < W; x++) q[yy*W+x] = y[yy*W+x] / Math.max(1, boxMean(ii, W, H, x, yy, R));
  // 紙の外側（机など）は白で塗る
  const inside = new Uint8Array(W * H).fill(1);
  if (paper) {
    for (let yy = 0; yy < H; yy++) {
      const ly = Math.min(paper.lh - 1, Math.round((r.y + yy / sc) * paper.sc)); const [a, b] = paper.rows[ly];
      for (let x = 0; x < W; x++) { const lx = Math.round((r.x + x / sc) * paper.sc); if (a < 0 || lx <= a + 1 || lx >= b - 1) inside[yy*W+x] = 0; }
    }
  }
  // 文字の濃さに合わせて黒の基準を決める（薄い感熱紙でも文字がはっきり黒くなるように）
  const hist = new Uint32Array(101); let inkN = 0;
  for (let i = 0; i < q.length; i += 3) if (inside[i] && q[i] < 0.85) { hist[Math.max(0, Math.min(100, Math.round(q[i] * 100)))]++; inkN++; }
  let lo = 0.45;
  if (inkN > 200) { let acc = 0; for (let k = 0; k <= 100; k++) { acc += hist[k]; if (acc >= inkN * 0.3) { lo = k / 100; break; } } lo = Math.min(0.62, Math.max(0.25, lo)); }
  const hi = 0.95;
  const out = new Uint8ClampedArray(W * H);
  for (let i = 0; i < out.length; i++) {
    if (!inside[i]) { out[i] = 255; continue; }
    if (o.mode === 'bin') out[i] = q[i] < 0.82 ? 0 : 255;
    else out[i] = q[i] >= hi ? 255 : Math.max(0, (q[i] - lo) / (hi - lo) * 255);
  }
  const d = g.createImageData(W, H);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) { d.data[i] = d.data[i+1] = d.data[i+2] = out[j]; d.data[i+3] = 255; }
  g.putImageData(d, 0, 0);
  c.prepInfo = { angle: info.angle, pitch: Math.round(info.pitch * sc), scale: sc };
  return c;
}

window.KOCR = { OCR, prepCanvas, findPaper, measureLines };
})();
