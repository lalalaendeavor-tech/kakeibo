/* 夫婦の家計簿：年間収支・月間収支・分析を Excel（.xlsx）または PDF にする（外部ライブラリなし） */
(function (root) {
'use strict';
const C = root.Core;
const enc = new TextEncoder();
const yenS = v => (v < 0 ? '−' : '') + '¥' + Math.abs(Math.round(v || 0)).toLocaleString('ja-JP');
const pctS = v => (v == null ? '—' : (v * 100).toFixed(1) + '%');

/* ======================= ZIP（無圧縮） ======================= */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const parts = [], central = []; let off = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  return concat([...parts, ...central, new Uint8Array(e.buffer)]);
}
function concat(arr) { const n = arr.reduce((a, p) => a + p.length, 0), out = new Uint8Array(n); let o = 0; for (const p of arr) { out.set(p, o); o += p.length; } return out; }

/* ======================= Excel（.xlsx） ======================= */
// セル：数値・文字列、または {v, s}（s = 'h' 見出し, 'n' 金額, 'p' 割合, 'b' 太字, 'bn' 太字金額, 'bp' 太字割合, 't' 表題, 'note' 注記, 'good'/'warn' 判定）
const XF = { '': 0, h: 1, n: 2, p: 3, b: 4, bn: 5, bp: 6, t: 7, note: 8, good: 9, warn: 10, d: 11 };
const xesc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
function sheetXml(sh) {
  const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((cell, ci) => {
    if (cell == null || cell === '') return '';
    const o = typeof cell === 'object' ? cell : { v: cell }, ref = colName(ci) + (ri + 1);
    let s = XF[o.s || ''] || 0;
    if (typeof o.v === 'number' && Number.isFinite(o.v)) { if (!o.s) s = XF.n; return `<c r="${ref}" s="${s}"><v>${o.v}</v></c>`; }
    if (o.v == null || o.v === '') return s ? `<c r="${ref}" s="${s}"/>` : '';
    return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xesc(o.v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = (sh.widths || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const pane = sh.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '';
  const merges = (sh.merges || []).length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${pane}<sheetFormatPr defaultRowHeight="18"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${rows}</sheetData>${merges}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${sh.portrait ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0;[Red]&quot;-¥&quot;#,##0"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="yyyy/mm/dd"/></numFmts>
<fonts count="6"><font><sz val="11"/><name val="游ゴシック"/><family val="3"/><charset val="128"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="游ゴシック"/><family val="3"/><charset val="128"/></font><font><b/><sz val="11"/><name val="游ゴシック"/><family val="3"/><charset val="128"/></font><font><b/><sz val="16"/><name val="游ゴシック"/><family val="3"/><charset val="128"/></font><font><sz val="10"/><color rgb="FF5F5A54"/><name val="游ゴシック"/><family val="3"/><charset val="128"/></font><font><b/><sz val="11"/><color rgb="FFC8371E"/><name val="游ゴシック"/><family val="3"/><charset val="128"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2B2723"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4F2EE"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE5F4E4"/></patternFill></fill></fills>
<borders count="2"><border/><border><bottom style="thin"><color rgb="FFD2CDC6"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="2" fillId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fontId="2" fillId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf numFmtId="0" fontId="2" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf numFmtId="166" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"/>
</cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
function workbook(sheets) {
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xesc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return zip(files);
}
const H = v => ({ v, s: 'h' }), B = v => ({ v, s: 'b' }), BN = v => ({ v, s: 'bn' }), BP = v => ({ v, s: v == null ? 'b' : 'bp' }), P = v => (v == null ? { v: '—' } : { v, s: 'p' }), T = v => ({ v, s: 't' }), NOTE = v => ({ v, s: 'note' });

function buildXlsx(st, year, ym, today) {
  const a = C.analyze(st, year, ym, today), s = a.settings, names = s.names;
  const gen = `作成：${String(today).replace(/-/g, '/')}`;
  // 1 年間収支
  const yr = [[T(`${year}年 年間収支`)], [NOTE(`${gen}　月間収支＝手取り−先取り貯蓄−生活の支出（NEEDS＋WANTS＋未分類）。特別費は年間予算から出すため別に表示。`)], [],
    ['月', '手取り', '扶養手当（手取り外）', 'ボーナス', 'NEEDS', 'WANTS', '未分類', '生活の支出 計', '先取り貯蓄', '月間収支', '特別費', '貯蓄率', 'NEEDS率', 'WANTS率'].map(H)];
  for (const r of a.rows) yr.push([`${r.month}月`, r.takeHome, r.allowance, r.bonus, r.needs, r.wants, r.uncat, r.spend, r.saved, r.balance, r.special, P(r.savingRate), P(r.needsRate), P(r.wantsRate)]);
  const t = a.tot;
  yr.push([B('年間合計'), BN(t.takeHome), BN(t.allowance), BN(t.bonus), BN(t.needs), BN(t.wants), BN(t.uncat), BN(t.spend), BN(t.saved), BN(t.balance), BN(t.special), BP(t.savingRate), BP(t.needsRate), BP(t.wantsRate)]);
  yr.push([], [B('目標'), '', '', '', `${s.ratios.needs}%`, `${s.ratios.wants}%`, '', '', `${s.ratios.savings}%`]);
  // 2 月間収支
  const m = a.month, ms = m.stats;
  const mo = [[T(`${+ym.slice(0, 4)}年${+ym.slice(5)}月 月間収支`)], [NOTE(gen)], [],
    [H('項目'), H('金額')], ['手取り', ms.takeHome], ['生活の支出（NEEDS＋WANTS＋未分類）', ms.spend], ['先取り貯蓄', ms.saved], [B('月間収支'), BN(m.balance)], ['特別費（年間予算から）', ms.used.special], [],
    ['区分', '目標', '実績', '達成率・消化率', '判定'].map(H)];
  for (const b of m.buckets) mo.push([`${b.name}（${b.jp}）`, b.target || '—', b.used, P(b.rate), b.judge === '超過' || b.judge === '未達' || b.judge === 'ペース注意' ? { v: b.judge, s: 'warn' } : b.judge]);
  mo.push([], ['カテゴリ', '金額', '手取りに対する割合'].map(H));
  for (const [c, v] of m.cats) mo.push([c, v, P(ms.takeHome ? v / ms.takeHome : null)]);
  mo.push([], ['日付', '種類', '支払者・受取人', '店名・内容', 'カテゴリ', '金額'].map(H));
  for (const r of m.records) {
    const kind = { expense: '支出', income: '収入', saving: '先取り貯蓄', furusato: 'ふるさと納税' }[r.kind];
    const cat = r.kind === 'expense' ? [...C.alloc(r).keys()].join('・') : r.kind === 'income' ? C.INCOME_TYPES[r.itype] : r.kind === 'saving' ? C.SAVING_CAT : 'ふるさと納税';
    const who = r.kind === 'income' ? st.payerName(r.person) : r.kind === 'furusato' ? '' : st.payerName(r.payer);
    const amt = r.kind === 'expense' ? r.total : r.amount;
    mo.push([String(r.date).replace(/-/g, '/'), kind, who, r.store || r.account || r.city || r.memo || '', cat, r.kind === 'income' ? amt : -amt]);
  }
  // 3 分析
  const an = [[T(`${year}年 分析結果`)], [NOTE(gen)], [], [H('判定'), H('内容')]];
  for (const i of a.insights) an.push([{ v: { good: '良好', warn: '要注意', info: '参考' }[i.level], s: i.level === 'good' ? 'good' : i.level === 'warn' ? 'warn' : 'b' }, { v: i.text, s: 'note' }]);
  an.push([], ['指標', '実績', '目標'].map(H), ['年間貯蓄率', P(t.savingRate), P(s.ratios.savings / 100)], ['NEEDS率（年平均）', P(t.needsRate), P(s.ratios.needs / 100)], ['WANTS率（年平均）', P(t.wantsRate), P(s.ratios.wants / 100)],
    ['特別費（使用／予算）', a.special.spent, a.special.budget || '未設定'], ['医療費（年間）', a.medical, 100000], ['ふるさと納税（年間）', a.furusatoTotal, '']);
  if (m.changes.length) { an.push([], [H(`${+ym.slice(5)}月の前月比（増減の大きい順）`), H('今月'), H('前月'), H('増減')]); for (const c of m.changes) an.push([c.cat, c.now, c.prev, c.diff]); }
  // 4 カテゴリ×月
  const cm = [[T(`${year}年 カテゴリ別・月別`)], [], ['区分', 'カテゴリ', ...a.rows.map(r => `${r.month}月`), '年間合計'].map(H)];
  for (const b of ['needs', 'wants', 'special']) {
    const cs = b === 'special' ? [...C.catsOf(b), 'ふるさと納税'] : C.catsOf(b);
    for (const c of cs) { const v = a.months.map(x => x.cats[c] || 0); cm.push([C.BUCKETS[b].name, c, ...v, v.reduce((p, q) => p + q, 0)]); }
    const v = a.months.map(x => x.used[b]); cm.push([B(C.BUCKETS[b].name), B('小計'), ...v.map(BN), BN(v.reduce((p, q) => p + q, 0))]);
  }
  { const v = a.months.map(x => x.uncat); cm.push(['未分類', C.UNCAT, ...v, v.reduce((p, q) => p + q, 0)]); }
  { const v = a.months.map(x => x.saved); cm.push([B('SAVINGS'), B(C.SAVING_CAT), ...v.map(BN), BN(v.reduce((p, q) => p + q, 0))]); }
  // 5 記録一覧（年）
  const rec = [[T(`${year}年 記録一覧`)], [], ['日付', '種類', '支払者・受取人', '店名・内容', '品名', '数量', '金額', 'カテゴリ', '区分', 'メモ'].map(H)];
  const list = st.all().filter(r => ['expense', 'income', 'saving', 'furusato'].includes(r.kind) && String(r.date).startsWith(year)).sort((x, y) => String(x.date).localeCompare(y.date));
  const bj = c => { const b = c === 'ふるさと納税' ? 'special' : C.bucketOf(c); return b ? C.BUCKETS[b].name : ''; };
  for (const r of list) {
    const d = String(r.date).replace(/-/g, '/');
    if (r.kind === 'expense') {
      const lines = (r.lines || []).filter(l => typeof l.amount === 'number');
      if (!lines.length) rec.push([d, '支出', st.payerName(r.payer), r.store || '', '', '', r.total, r.cat || C.UNCAT, bj(r.cat || C.UNCAT), r.memo || '']);
      else {
        for (const l of lines) rec.push([d, '支出', st.payerName(r.payer), r.store || '', l.name || '', l.qty === '' ? '' : l.qty, l.amount, l.cat || C.UNCAT, bj(l.cat || C.UNCAT), r.memo || '']);
        const diff = (Number(r.total) || 0) - lines.reduce((p, l) => p + l.amount, 0);
        if (diff) rec.push([d, '支出', st.payerName(r.payer), r.store || '', '（税・値引き等の差額）', '', diff, '', '', '明細合計と支払合計額の差']);
      }
    } else if (r.kind === 'income') rec.push([d, '収入', st.payerName(r.person), C.INCOME_TYPES[r.itype] || '', '', '', r.amount, '', '', r.memo || '']);
    else if (r.kind === 'saving') rec.push([d, '先取り貯蓄', st.payerName(r.payer), r.account || '', '', '', r.amount, C.SAVING_CAT, 'SAVINGS', r.memo || '']);
    else rec.push([d, 'ふるさと納税', '', r.city || '', '', '', r.amount, 'ふるさと納税', '特別費', r.onestop ? 'ワンストップ特例' : '']);
  }
  const bytes = workbook([
    { name: '年間収支', rows: yr, widths: [10, 13, 13, 12, 13, 13, 11, 14, 13, 13, 12, 9, 9, 9], freeze: 4, merges: ['A1:N1', 'A2:N2'] },
    { name: '月間収支', rows: mo, widths: [34, 15, 14, 26, 16, 14], merges: ['A1:F1', 'A2:F2'], portrait: true },
    { name: '分析', rows: an, widths: [30, 90, 14, 14], merges: ['A1:D1', 'A2:D2'], portrait: true },
    { name: 'カテゴリ×月', rows: cm, widths: [10, 16, ...Array(12).fill(11), 13], freeze: 3 },
    { name: '記録一覧', rows: rec, widths: [12, 12, 12, 22, 22, 6, 12, 12, 10, 24], freeze: 3 },
  ]);
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/* ======================= PDF（キャンバスに描いてJPEGで埋め込む） ======================= */
const PW = 1240, PH = 1754, MG = 80;
const COL = { ink: '#141210', sub: '#5f5a54', line: '#d2cdc6', soft: '#f4f2ee', bg: '#ffffff', needs: '#2b2723', wants: '#c8371e', savings: '#1f5f4a', special: '#a8741a', good: '#1f5f4a', warn: '#c8371e', info: '#5f5a54' };
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans CJK JP","Noto Sans JP","BIZ UDPGothic","Yu Gothic",sans-serif';
function newPage(title, sub, pageNo) {
  const c = document.createElement('canvas'); c.width = PW; c.height = PH;
  const g = c.getContext('2d'); g.fillStyle = COL.bg; g.fillRect(0, 0, PW, PH);
  g.fillStyle = COL.wants; g.fillRect(MG, 60, 120, 30);
  txt(g, '夫婦の家計簿', MG + 60, 75, 18, '#fff', 'center', 700);
  txt(g, title, MG, 140, 44, COL.ink, 'left', 800);
  txt(g, sub, MG, 185, 20, COL.sub);
  g.fillStyle = COL.ink; g.fillRect(MG, 210, PW - 2 * MG, 4);
  txt(g, `${pageNo}`, PW - MG, PH - 50, 18, COL.sub, 'right');
  txt(g, '夫婦の家計簿 レポート', MG, PH - 50, 18, COL.sub);
  g.fillStyle = COL.line; g.fillRect(MG, PH - 80, PW - 2 * MG, 1);
  return { c, g, y: 250 };
}
function txt(g, s, x, y, size, color = COL.ink, align = 'left', weight = 400, maxW) {
  g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle';
  if (maxW && g.measureText(s).width > maxW) { while (s.length > 1 && g.measureText(s + '…').width > maxW) s = s.slice(0, -1); s += '…'; }
  g.fillText(s, x, y);
}
function wrap(g, s, x, y, w, size, color, lh = 1.6, weight = 400) {
  g.font = `${weight} ${size}px ${FONT}`; let line = '', yy = y;
  for (const ch of String(s)) { if (g.measureText(line + ch).width > w && line) { txt(g, line, x, yy, size, color, 'left', weight); line = ch; yy += size * lh; } else line += ch; }
  if (line) { txt(g, line, x, yy, size, color, 'left', weight); yy += size * lh; }
  return yy;
}
function kpis(P, items) {
  const g = P.g, n = items.length, gap = 20, w = (PW - 2 * MG - gap * (n - 1)) / n, y = P.y;
  items.forEach((it, i) => {
    const x = MG + i * (w + gap);
    g.fillStyle = COL.soft; g.fillRect(x, y, w, 130); g.fillStyle = it.color || COL.ink; g.fillRect(x, y, w, 6);
    txt(g, it.label, x + 20, y + 40, 20, COL.sub);
    txt(g, it.value, x + 20, y + 85, 34, it.vcolor || COL.ink, 'left', 800, w - 40);
    if (it.note) txt(g, it.note, x + 20, y + 115, 14, COL.sub, 'left', 400, w - 34);
  });
  P.y += 160;
}
function table(P, head, rows, widths, opt = {}) {
  const g = P.g, rh = opt.rh || 40, x0 = MG; let y = P.y;
  const W = widths.map(w => w * (PW - 2 * MG));
  g.fillStyle = COL.needs; g.fillRect(x0, y, PW - 2 * MG, rh);
  let x = x0; head.forEach((h, i) => { txt(g, h, i ? x + W[i] - 10 : x + 10, y + rh / 2, 17, '#fff', i ? 'right' : 'left', 700, W[i] - 16); x += W[i]; });
  y += rh;
  rows.forEach((r, ri) => {
    const bold = r.bold;
    if (bold) { g.fillStyle = COL.soft; g.fillRect(x0, y, PW - 2 * MG, rh); }
    x = x0;
    r.cells.forEach((v, i) => {
      const s = typeof v === 'object' && v ? v.t : v, color = typeof v === 'object' && v && v.c ? v.c : COL.ink;
      txt(g, String(s ?? ''), i ? x + W[i] - 10 : x + 10, y + rh / 2, 17, color, i ? 'right' : 'left', bold ? 700 : 400, W[i] - 16); x += W[i];
    });
    g.fillStyle = COL.line; g.fillRect(x0, y + rh - 1, PW - 2 * MG, 1);
    y += rh;
  });
  P.y = y + 30;
}
function heading(P, s) { txt(P.g, s, MG, P.y + 15, 26, COL.ink, 'left', 800); P.y += 50; }
// 月別：手取りに対する NEEDS／WANTS／SAVINGS の割合（目標線つき）
function monthChart(P, a) {
  const g = P.g, x0 = MG + 60, x1 = PW - MG, y0 = P.y + 20, h = 330, y1 = y0 + h;
  const keys = [['needs', 'needsRate', a.settings.ratios.needs], ['wants', 'wantsRate', a.settings.ratios.wants], ['savings', 'savingRate', a.settings.ratios.savings]];
  const max = Math.max(0.6, ...a.rows.flatMap(r => keys.map(k => r[k[1]] || 0))) * 1.05;
  const yv = v => y1 - v / max * h;
  g.strokeStyle = COL.line; g.lineWidth = 1;
  for (let t = 0; t <= max; t += 0.1) { g.beginPath(); g.moveTo(x0, yv(t)); g.lineTo(x1, yv(t)); g.stroke(); if (Math.round(t * 100) % 20 === 0) txt(g, `${Math.round(t * 100)}%`, x0 - 10, yv(t), 15, COL.sub, 'right'); }
  const gw = (x1 - x0) / 12, bw = gw * 0.22;
  a.rows.forEach((r, i) => {
    keys.forEach(([b, k], j) => {
      const v = r[k]; if (v == null) return;
      const x = x0 + i * gw + gw * 0.17 + j * bw, top = yv(v);
      const over = b === 'savings' ? v < keys[j][2] / 100 : v > keys[j][2] / 100;
      g.fillStyle = COL[b]; g.globalAlpha = over ? 1 : 0.75; g.fillRect(x, top, bw - 3, y1 - top); g.globalAlpha = 1;
    });
    txt(g, `${r.month}月`, x0 + i * gw + gw / 2, y1 + 20, 15, COL.sub, 'center');
  });
  keys.forEach(([b, , t]) => { g.setLineDash([10, 7]); g.strokeStyle = COL[b]; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x0, yv(t / 100)); g.lineTo(x1, yv(t / 100)); g.stroke(); g.setLineDash([]); });
  // 凡例
  let lx = x0; const ly = y1 + 55;
  keys.forEach(([b, , t]) => { g.fillStyle = COL[b]; g.fillRect(lx, ly - 9, 22, 18); const label = `${C.BUCKETS[b].name}（目標${t}%・点線）`; txt(g, label, lx + 30, ly, 16, COL.ink); g.font = `400 16px ${FONT}`; lx += 40 + g.measureText(label).width + 30; });
  P.y = ly + 40;
}
function hbars(P, items, total, maxRows = 10) {
  const g = P.g, list = items.slice(0, maxRows), max = Math.max(1, ...list.map(i => i[1])), lw = 230, bw = PW - 2 * MG - lw - 220;
  list.forEach(([c, v], i) => {
    const y = P.y + i * 40, b = c === 'ふるさと納税' ? 'special' : C.bucketOf(c);
    txt(g, c, MG, y + 15, 18, COL.ink, 'left', 400, lw - 10);
    g.fillStyle = COL.soft; g.fillRect(MG + lw, y + 4, bw, 22);
    g.fillStyle = b ? COL[b] : COL.sub; g.fillRect(MG + lw, y + 4, Math.max(2, v / max * bw), 22);
    txt(g, yenS(v) + (total ? `（${pctS(v / total)}）` : ''), PW - MG, y + 15, 17, COL.ink, 'right');
  });
  P.y += list.length * 40 + 30;
}
async function jpeg(c) { const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9)); return new Uint8Array(await b.arrayBuffer()); }
function pdfFromJpegs(imgs) {
  const out = [], offs = []; let len = 0;
  const push = s => { const u = typeof s === 'string' ? enc.encode(s) : s; out.push(u); len += u.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); for (const p of [].concat(body)) push(p); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = imgs.length, pageIds = imgs.map((_, i) => 3 + i * 3);
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(' ')}] /Count ${n} >>`);
  imgs.forEach((im, i) => {
    const p = pageIds[i], img = p + 1, cs = p + 2, W = 595.28, Hh = 841.89;
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${Hh}] /Resources << /XObject << /Im${i} ${img} 0 R >> >> /Contents ${cs} 0 R >>`);
    obj(img, [`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n`, im.data, '\nendstream']);
    const content = `q ${W} 0 0 ${Hh} 0 0 cm /Im${i} Do Q`;
    obj(cs, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  const total = 3 + n * 3, xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info << /Title (Kakeibo report) /Producer (fufu-kakeibo) >> >>\nstartxref\n${xref}\n%%EOF\n`);
  return concat(out);
}
async function buildPdf(st, year, ym, today) {
  const a = C.analyze(st, year, ym, today), t = a.tot, s = a.settings, gen = `作成 ${String(today).replace(/-/g, '/')}`;
  const pages = [];
  // 1 年間収支
  let P = newPage(`${year}年 年間収支`, `${gen}　手取りに対する5:2:3（NEEDS ${s.ratios.needs}%・WANTS ${s.ratios.wants}%・SAVINGS ${s.ratios.savings}%）`, 1);
  kpis(P, [{ label: '手取り 年計', value: yenS(t.takeHome), color: COL.needs },
    { label: '先取り貯蓄 年計', value: yenS(t.saved), note: `貯蓄率 ${pctS(t.savingRate)}（目標${s.ratios.savings}%）`, color: COL.savings, vcolor: t.savingRate != null && t.savingRate < s.ratios.savings / 100 ? COL.warn : COL.ink },
    { label: '生活の支出 年計', value: yenS(t.spend), note: `NEEDS ${pctS(t.needsRate)} / WANTS ${pctS(t.wantsRate)}`, color: COL.wants },
    { label: '年間収支', value: yenS(t.balance), note: `特別費 ${yenS(t.special)} は別`, color: COL.special, vcolor: t.balance < 0 ? COL.warn : COL.ink }]);
  heading(P, '月別の割合（手取りに対して）'); monthChart(P, a);
  heading(P, '月別の収支');
  table(P, ['月', '手取り', 'NEEDS', 'WANTS', '未分類', '先取り貯蓄', '月間収支', '特別費', '貯蓄率'],
    [...a.rows.map(r => ({ cells: [`${r.month}月`, yenS(r.takeHome), yenS(r.needs), yenS(r.wants), yenS(r.uncat), yenS(r.saved), { t: yenS(r.balance), c: r.balance < 0 ? COL.warn : COL.ink }, yenS(r.special), pctS(r.savingRate)] })),
      { bold: true, cells: ['年計', yenS(t.takeHome), yenS(t.needs), yenS(t.wants), yenS(t.uncat), yenS(t.saved), yenS(t.balance), yenS(t.special), pctS(t.savingRate)] }],
    [0.07, 0.13, 0.11, 0.11, 0.09, 0.13, 0.13, 0.12, 0.11], { rh: 36 });
  wrap(P.g, '月間収支＝手取り−先取り貯蓄−生活の支出（NEEDS＋WANTS＋未分類）。特別費は年間予算から出すため別に表示しています。', MG, P.y, PW - 2 * MG, 16, COL.sub);
  pages.push(P.c);
  // 2 月間収支
  const m = a.month, ms = m.stats;
  P = newPage(`${+ym.slice(0, 4)}年${+ym.slice(5)}月 月間収支`, gen, 2);
  kpis(P, [{ label: '手取り', value: yenS(ms.takeHome), color: COL.needs }, { label: '生活の支出', value: yenS(ms.spend), color: COL.wants },
    { label: '先取り貯蓄', value: yenS(ms.saved), color: COL.savings }, { label: '月間収支', value: yenS(m.balance), color: COL.special, vcolor: m.balance < 0 ? COL.warn : COL.ink, note: ms.used.special ? `特別費 ${yenS(ms.used.special)} は別` : '' }]);
  heading(P, '5:2:3 の達成状況');
  table(P, ['区分', '目標', '実績', '達成率・消化率', '判定'], m.buckets.map(b => ({ cells: [`${b.name}（${b.jp}）`, b.target ? yenS(b.target) : '—', yenS(b.used), pctS(b.rate), { t: b.judge, c: ['超過', '未達', 'ペース注意'].includes(b.judge) ? COL.warn : COL.good }] })), [0.34, 0.17, 0.17, 0.17, 0.15]);
  heading(P, 'カテゴリ別の支出'); hbars(P, m.cats, ms.takeHome, 12);
  if (m.changes.length) { heading(P, '前月からの増減'); table(P, ['カテゴリ', '今月', '前月', '増減'], m.changes.map(c => ({ cells: [c.cat, yenS(c.now), yenS(c.prev), { t: (c.diff > 0 ? '+' : '') + yenS(c.diff), c: c.diff > 0 ? COL.warn : COL.good }] })), [0.4, 0.2, 0.2, 0.2], { rh: 36 }); }
  pages.push(P.c);
  // 3 分析
  P = newPage(`${year}年 分析結果`, gen, 3);
  heading(P, '気づき');
  for (const i of a.insights) {
    const color = COL[i.level]; P.g.fillStyle = color; P.g.fillRect(MG, P.y, 8, 34);
    txt(P.g, { good: '良好', warn: '要注意', info: '参考' }[i.level], MG + 22, P.y + 17, 18, color, 'left', 800);
    P.y = wrap(P.g, i.text, MG + 110, P.y + 17, PW - 2 * MG - 110, 19, COL.ink, 1.55) + 14;
    if (P.y > PH - 520) break;
  }
  P.y += 10;
  heading(P, '目標との比較');
  table(P, ['指標', '実績', '目標'], [
    { cells: ['年間貯蓄率', { t: pctS(t.savingRate), c: t.savingRate != null && t.savingRate < s.ratios.savings / 100 ? COL.warn : COL.good }, `${s.ratios.savings}%`] },
    { cells: ['NEEDS率（年平均）', { t: pctS(t.needsRate), c: t.needsRate > s.ratios.needs / 100 ? COL.warn : COL.good }, `${s.ratios.needs}%`] },
    { cells: ['WANTS率（年平均）', { t: pctS(t.wantsRate), c: t.wantsRate > s.ratios.wants / 100 ? COL.warn : COL.good }, `${s.ratios.wants}%`] },
    { cells: ['特別費（使用／年間予算）', yenS(a.special.spent), a.special.budget ? yenS(a.special.budget) : '未設定'] },
    { cells: ['医療費（年間）', yenS(a.medical), '¥100,000'] }], [0.5, 0.25, 0.25]);
  const wantsCats = Object.entries(a.catTotals).filter(([c]) => C.bucketOf(c) === 'wants').sort((x, y) => y[1] - x[1]);
  if (wantsCats.length && P.y < PH - 300) { heading(P, 'WANTS（予備費）の内訳（年間）'); hbars(P, wantsCats, t.takeHome, Math.min(6, Math.floor((PH - 140 - P.y) / 40))); }
  pages.push(P.c);
  const imgs = [];
  for (const c of pages) imgs.push({ data: await jpeg(c), w: c.width, h: c.height });
  return new Blob([pdfFromJpegs(imgs)], { type: 'application/pdf' });
}

root.Report = { buildXlsx, buildPdf, _zip: zip };
})(typeof self !== 'undefined' ? self : globalThis);
