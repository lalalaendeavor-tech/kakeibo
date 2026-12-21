/* 端末内OCR：前処理（紙の切り抜き・照明ムラ補正）と tesseract.js */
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
// レシート（白い紙）の領域を探す：明るい部分の最大連結成分
function findPaper(img) {
  const S = 480, sc = S / Math.max(img.naturalWidth, img.naturalHeight);
  const w = Math.max(1, Math.round(img.naturalWidth * sc)), h = Math.max(1, Math.round(img.naturalHeight * sc));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  const y = toGray(g, w, h);
  // 照明ムラに強くするため、明るさを大きな範囲の平均で割ってから判定
  // 影のかかった紙も含めるため、明るさの閾値を下げつつ「色の付いていない（白〜灰色）」画素に限定する
  const th = otsu(y), m = new Uint8Array(w * h), px = g.getImageData(0, 0, w, h).data;
  let bgSum = 0, bgN = 0; for (const v of y) if (v <= th) { bgSum += v; bgN++; }
  const low = Math.max(bgN ? bgSum / bgN + (th - bgSum / bgN) * 0.45 : th * 0.7, 40);
  for (let i = 0, k = 0; i < m.length; i++, k += 4) {
    const mx = Math.max(px[k], px[k+1], px[k+2]), mn = Math.min(px[k], px[k+1], px[k+2]);
    const sat = mx ? (mx - mn) / mx : 0;
    m[i] = y[i] > th || (y[i] > low && sat < 0.18) ? 1 : 0;
  }
  // 文字の穴を埋める（横方向・縦方向の閉処理を簡易に）
  const lab = new Int32Array(w * h); let best = 0, bestN = 0, cur = 0; const st = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || lab[i]) continue; cur++; let n = 0; st.push(i); lab[i] = cur;
    while (st.length) { const k = st.pop(); n++; const x = k % w, yy = (k / w) | 0;
      if (x > 0 && m[k-1] && !lab[k-1]) { lab[k-1] = cur; st.push(k-1); }
      if (x < w-1 && m[k+1] && !lab[k+1]) { lab[k+1] = cur; st.push(k+1); }
      if (yy > 0 && m[k-w] && !lab[k-w]) { lab[k-w] = cur; st.push(k-w); }
      if (yy < h-1 && m[k+w] && !lab[k+w]) { lab[k+w] = cur; st.push(k+w); } }
    if (n > bestN) { bestN = n; best = cur; }
  }
  if (bestN < m.length * 0.06) return null;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let i = 0; i < m.length; i++) if (lab[i] === best) { const x = i % w, yy = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  if (area > m.length * 0.97) return null;   // 画像全体が紙（スキャンや接写）
  // 紙の行ごとの左右端（背景を白で塗りつぶすため）
  const rows = []; for (let yy = 0; yy < h; yy++) { let a = -1, b = -1; for (let x = 0; x < w; x++) if (lab[yy*w+x] === best) { if (a < 0) a = x; b = x; } rows.push([a, b]); }
  const pad = Math.round(Math.max(w, h) * 0.01);
  return { x: Math.max(0, x0 - pad) / sc, y: Math.max(0, y0 - pad) / sc, w: (Math.min(w - 1, x1 + pad) - Math.max(0, x0 - pad) + 1) / sc,
           h: (Math.min(h - 1, y1 + pad) - Math.max(0, y0 - pad) + 1) / sc, rows, sc, lw: w, lh: h };
}
// 前処理：紙の切り抜き → 文字が読みやすい大きさへ拡大縮小 → 照明ムラ補正（背景除算）または適応二値化
function prepCanvas(img, opt = {}) {
  const o = { crop: true, width: 1500, mode: 'div', ...opt };
  const paper = o.crop ? findPaper(img) : null;
  const r = paper || { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  let sc = o.width / r.w; if (r.w * sc * r.h * sc > 14e6) sc = Math.sqrt(14e6 / (r.w * r.h));
  const W = Math.max(1, Math.round(r.w * sc)), H = Math.max(1, Math.round(r.h * sc));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, W, H);
  const y = toGray(g, W, H);
  // 積分画像で局所平均
  const R = Math.max(8, Math.round(W / 22)), ii = new Float64Array((W + 1) * (H + 1));
  for (let yy = 0; yy < H; yy++) { let row = 0; for (let x = 0; x < W; x++) { row += y[yy*W+x]; ii[(yy+1)*(W+1)+x+1] = ii[yy*(W+1)+x+1] + row; } }
  const out = new Uint8ClampedArray(W * H);
  for (let yy = 0; yy < H; yy++) {
    const ya = Math.max(0, yy - R), yb = Math.min(H, yy + R + 1);
    for (let x = 0; x < W; x++) {
      const xa = Math.max(0, x - R), xb = Math.min(W, x + R + 1);
      const mean = (ii[yb*(W+1)+xb] - ii[ya*(W+1)+xb] - ii[yb*(W+1)+xa] + ii[ya*(W+1)+xa]) / ((yb - ya) * (xb - xa));
      const v = y[yy*W+x];
      if (o.mode === 'bin') out[yy*W+x] = v < mean * 0.82 ? 0 : 255;
      else { const q = v / Math.max(1, mean); out[yy*W+x] = q >= 0.97 ? 255 : Math.max(0, (q - 0.45) / 0.52 * 255); }
    }
  }
  // 紙の外側（机など）は白で塗る
  if (paper) {
    for (let yy = 0; yy < H; yy++) {
      const ly = Math.min(paper.lh - 1, Math.round((r.y + yy / sc) * paper.sc)); const [a, b] = paper.rows[ly];
      for (let x = 0; x < W; x++) { const lx = Math.round((r.x + x / sc) * paper.sc); if (a < 0 || lx <= a + 1 || lx >= b - 1) out[yy*W+x] = 255; }
    }
  }
  const d = g.createImageData(W, H);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) { d.data[i] = d.data[i+1] = d.data[i+2] = out[j]; d.data[i+3] = 255; }
  g.putImageData(d, 0, 0);
  return c;
}

window.KOCR = { OCR, prepCanvas, findPaper };
})();
