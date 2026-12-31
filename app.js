/* 夫婦の家計簿：画面 */
{
'use strict';
const C = window.Core;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('ja-JP');
const yen = n => (n < 0 ? '−' : '') + '¥' + nf.format(Math.abs(Math.round(Number(n) || 0)));
const uid = () => (window.Core && window.Core.randomId) ? window.Core.randomId() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
function parseYen(v) {
  const s = String(v ?? '').normalize('NFKC').replace(/[−ー‐―]/g, '-').replace(/[¥,円\s]/g, '');
  if (s === '' || s === '-') return null;
  return /^-?\d+$/.test(s) ? parseInt(s, 10) : NaN;
}
const cap = name => (window.claude && typeof window.claude.use === 'function') ? Promise.resolve(window.claude.use(name)).catch(() => null) : Promise.resolve(null);
const inClaude = !!(window.claude && typeof window.claude.use === 'function');
let ls = null; try { ls = window.localStorage; ls.getItem('x'); } catch (e) { ls = null; }

/* ---------- 端末ごとの設定（同期しない） ---------- */
const LKEY = 'fufu-kakeibo.local';
const local = (() => { try { return { payer: 'common', aiMode: 'ai', ...(JSON.parse(ls?.getItem(LKEY) || '{}')) }; } catch (e) { return { payer: 'common', aiMode: 'ai' }; } })();
if (!local.device) local.device = uid();
const saveLocal = () => { try { ls?.setItem(LKEY, JSON.stringify(local)); } catch (e) {} };
saveLocal();

/* ---------- 文字の大きさ・ホーム画面に追加 ---------- */
const isPhone = /iPhone|iPod|Android.+Mobile/i.test(navigator.userAgent);
if (!local.size) { local.size = isPhone ? 'l' : 'm'; saveLocal(); }
document.documentElement.dataset.size = local.size;
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; if (location.hash.slice(1) === 'home' || !location.hash) renderHome(); });
function a2hsBanner() {
  if (inClaude || standalone() || location.protocol === 'file:' || (local.a2hsClosed && Date.now() - local.a2hsClosed < 30 * 86400000)) return '';
  if (isIOS) return `<div class="banner a2hs"><b>ホーム画面に追加すると、アイコンから1タップで開けます</b><div class="actions"><button class="primary" data-act="a2hs-how">やり方を見る</button><button data-act="a2hs-close">閉じる</button></div></div>`;
  if (deferredInstall) return `<div class="banner a2hs"><b>ホーム画面に追加すると、アイコンから1タップで開けます</b><div class="actions"><button class="primary" data-act="a2hs-add">ホーム画面に追加</button><button data-act="a2hs-close">閉じる</button></div></div>`;
  return '';
}
function a2hsHow() {
  const sh = $('#share'); $('#sh-body').innerHTML = `<h2 style="margin-top:0">ホーム画面に追加する（iPhone）</h2>
    <ol class="howto big"><li>画面の下（または上）にある<b>共有ボタン</b>（□に↑のマーク）を押す</li><li>メニューを下にスクロールして<b>「ホーム画面に追加」</b>を押す（見つからないときは「…」の中）</li><li>右上の<b>「追加」</b>を押す</li></ol>
    <p class="sub">次からは、ホーム画面の「家計簿」アイコンから開いてください。Safariで開いたときとアイコンから開いたときとで、記録が別々になることがあります（クラウドで自動共有していれば、どちらも同じになります）。</p>
    <div class="actions"><button class="primary" id="a2-ok">わかった</button></div>`;
  sh.hidden = false; $('#a2-ok').onclick = () => { sh.hidden = true; $('#sh-body').innerHTML = ''; };
}

const st = C.createStore(ls).load();
const today = () => C.todayStr();
const nowYm = () => C.ymOf(today());
// 初めて開いた端末の仮の設定は「いちばん古い版」として作る（ほかの端末の設定が届いたら、そちらを優先する）
if (!st.settings().startYm) st.put({ ...st.settings(), startYm: nowYm(), id: 'settings', kind: 'settings' }, { auto: true });
C.postFixed(st, nowYm());
C.dedupeImports(st);

let month = nowYm(), year = nowYm().slice(0, 4), listFilter = 'all', listPayer = 'all';
const catColor = c => { const b = c === 'ふるさと納税' ? 'special' : c === C.SAVING_CAT ? 'savings' : C.bucketOf(c); return b ? C.BUCKETS[b].color : 'var(--line)'; };
const pname = p => st.payerName(p);
const monthLabel = ym => `${ym.slice(0, 4)}年${+ym.slice(5)}月`;

/* ---------- トースト・確認 ---------- */
let toastTimer;
function toast(msg, action, ms) {
  const t = $('#toast'), b = $('#t-act');
  $('#t-msg').textContent = msg;
  b.hidden = !action; if (action) { b.textContent = action.label; b.onclick = () => { t.classList.remove('on'); action.run(); }; }
  t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms || (action ? 6000 : 2400));
}
// no：右側（何もしない側）のボタンの文字。okと同じ言葉になるときは、必ず別の言葉を渡す
function confirmBox(msg, ok = 'OK', alertOnly = false, danger = false, no = 'やめる') {
  return new Promise(res => {
    const box = $('#confirm'); $('#c-msg').textContent = msg; $('#c-ok').textContent = ok; $('#c-ok').className = danger ? 'danger' : 'primary'; $('#c-no').textContent = no; $('#c-no').hidden = alertOnly; box.hidden = false; (alertOnly ? $('#c-ok') : $('#c-no')).focus();
    const done = v => { box.hidden = true; res(v); };
    $('#c-ok').onclick = () => done(true); $('#c-no').onclick = () => done(false);
  });
}

/* ---------- 部品 ---------- */
// 金額欄（class="yen"）は打っている最中も 3,480 のように区切って見せる（桁の読み違いを防ぐ）
const fmtYen1 = el => { const v = parseYen(el.value); if (typeof v === 'number' && !Number.isNaN(v)) { const f = v.toLocaleString('ja-JP'); if (f !== el.value) el.value = f; } };
const fmtYenInputs = (root = document) => $$('input.yen', root).forEach(fmtYen1);
document.addEventListener('input', e => { const el = e.target; if (!el.matches || !el.matches('input.yen')) return; if (el.selectionStart !== el.value.length) return; fmtYen1(el); });
const seg = (name, value, opts) => `<div class="seg" data-seg="${name}" role="group">${opts.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${v === value}">${esc(l)}</button>`).join('')}</div>`;
const segVal = (root, name) => $(`[data-seg="${name}"] [aria-pressed=true]`, root)?.dataset.v;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-seg] button'); if (!b || b.disabled) return;
  $$('button', b.parentElement).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  b.parentElement.dispatchEvent(new Event('segchange', { bubbles: true }));
});
const payerOpts = () => [['common', '共通の口座'], ['a', pname('a')], ['b', pname('b')]];   // 並び順はここだけで決める（保存するのは順番ではなく a / b / common）
function catOptions(sel, { saving = false, uncat = true } = {}) {
  let h = uncat ? `<option value="${C.UNCAT}"${sel === C.UNCAT || !sel ? ' selected' : ''}>${C.UNCAT}（あとで選ぶ）</option>` : '';
  for (const b of ['needs', 'wants', 'special']) h += `<optgroup label="${C.BUCKETS[b].name}（${C.BUCKETS[b].jp}）">${C.catsOf(b).map(c => `<option${c === sel ? ' selected' : ''}>${c}</option>`).join('')}</optgroup>`;
  if (saving) h += `<optgroup label="SAVINGS"><option${sel === C.SAVING_CAT ? ' selected' : ''}>${C.SAVING_CAT}</option></optgroup>`;
  return h;
}
const monthNav = (label, id) => `<div class="nav"><button class="icon ghost" data-nav="${id}" data-d="-1" aria-label="前へ">‹</button><b class="num">${esc(label)}</b><button class="icon ghost" data-nav="${id}" data-d="1" aria-label="次へ">›</button></div>`;
document.addEventListener('click', e => {
  const n = e.target.closest('[data-nav]'); if (!n) return;
  const d = +n.dataset.d;
  if (n.dataset.nav === 'year') { year = String(+year + d); renderYear(); }
  else { month = C.addMonths(month, d); route(); }
});

/* ---------- 画面遷移 ---------- */
const TABS = ['home', 'list', 'input', 'year', 'settings', 'plan', 'custom'];   // plan（節約プラン）と custom（画面の表示を変える）は、下のタブには出さない
function show(view) {
  $$('.view').forEach(v => v.hidden = v.id !== 'v-' + view);
  $$('nav.tabs [data-tab]').forEach(a => a.dataset.tab === (view === 'plan' ? 'home' : view === 'custom' ? custTab : view) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  window.scrollTo(0, 0);
}
function route() {
  C.postFixed(st, nowYm());
  const h = location.hash.slice(1), v = TABS.includes(h) ? h : 'home';
  if (v !== hidOpen) hidOpen = '';
  ({ home: renderHome, list: renderList, input: renderInput, year: renderYear, settings: renderSettings, plan: renderPlan, custom: renderCustom })[v]();
  show(v);
}
window.addEventListener('hashchange', route);
const go = tab => { if (location.hash === '#' + tab) route(); else location.hash = tab; };

/* ======================= 画面の並びと表示（この端末だけ） =======================
   下のタブは長押しで並べ替え、タブの中の項目は「画面の表示を変える」で並べ替え・出す・隠すを選ぶ。
   保存先は local.view（この端末の中）。共有のデータには入れないので、相手の画面は変わらない。
   初めの形のままなら何も保存せず、画面も前と同じに出る。あとの版で項目が増えたら、初めの並びで隣にある項目のそばに入る。
   隠した項目は消さずに、画面の一番下の「隠している項目を見る」に入れる（使えなくなる機能を作らないため）。 */
const TAB_IDS = ['home', 'list', 'input', 'year', 'settings'];
const TAB_NAME = { home: 'ホーム', list: '一覧', input: '記録', year: '月間・年間', settings: '設定' };
const TAB_W = { home: 1, list: 1.25, input: 1.1, year: 1.25, settings: 1 };   // 列の幅（タブと一緒に動く）
// keep：いつも出す項目（隠せない）　sub：中で出す・隠すを選べるもの　all：sub を全部隠したら、項目ごと隠す
const SECTIONS = {
  home: [
    { id: 'sum', name: '今月まだ使える額', sub: [['bars', '収入と出たお金の棒'], ['use', '手取りの使い道の円'], ['cats', 'カテゴリ別の円'], ['who', '手取りの内訳']] },
    { id: 'quick', name: 'レシートを撮る・金額を入れる' },
    { id: 'plan', name: '節約プラン' },
    { id: 'envs', name: 'グループごとの「あと使える額」', sub: [['needs', 'NEEDS'], ['wants', 'WANTS'], ['savings', 'SAVINGS']], all: true },
    { id: 'special', name: '特別費' },
    { id: 'sync', name: 'データ共有', note: '共有がうまくいかないときは、隠していても一番上に出ます' },
    { id: 'recent', name: 'この月の記録' },
    { id: 'close', name: '月を締めるボタン' }],
  list: [
    { id: 'kind', name: '種類でしぼるボタン', note: 'しぼっている間は、隠していても出ます' },
    { id: 'payer', name: '支払い元でしぼるボタン', note: 'しぼっている間は、隠していても出ます' },
    { id: 'sum', name: '件数と支出の合計' },
    { id: 'settle', name: '清算' },
    { id: 'list', name: '記録の一覧', keep: true }],
  input: [
    { id: 'payer', name: '支払い元', keep: true },
    { id: 'shoot', name: 'レシートを撮影・画像から' },
    { id: 'kinds', name: '明細つき・収入・先取り貯蓄・ふるさと納税' },
    { id: 'quick', name: '手入力（金額とカテゴリ）', sub: [['tpl', 'よく使う店']] },
    { id: 'csv', name: '明細CSVの取り込み' }],
  year: [
    { id: 'cal', name: '収支カレンダー' },
    { id: 'ysum', name: '手取りの年計と貯蓄率' },
    { id: 'flow', name: '月ごとの収支' },
    { id: 'ratio', name: '手取りに対する割合（月別）', sub: [['needs', 'NEEDS'], ['wants', 'WANTS'], ['savings', 'SAVINGS']], all: true },
    { id: 'ycats', name: 'カテゴリ別の年間合計' },
    { id: 'report', name: 'レポートを書き出す' },
    { id: 'medical', name: '医療費控除の目安' },
    { id: 'furusato', name: 'ふるさと納税' },
    { id: 'special', name: '特別費' },
    { id: 'table', name: 'カテゴリ別・月別の表' }],
  settings: [
    { id: 'basic', name: '基本（呼び名・配分・予算）' },
    { id: 'fixed', name: '固定費' },
    { id: 'tpl', name: 'よく使う店・品目' },
    { id: 'device', name: 'この端末' },
    { id: 'look', name: '画面の表示', keep: true },
    { id: 'cloud', name: 'クラウドで自動共有' },
    { id: 'pair', name: '端末の追加・解除' },
    { id: 'backup', name: 'バックアップと復元' },
    { id: 'lock', name: 'アプリのロック' },
    { id: 'ai', name: 'レシートの読み取り' },
    { id: 'import', name: 'カード・銀行の明細を取り込む' },
    { id: 'report', name: 'レポートを書き出す' },
    { id: 'csv', name: 'CSVで書き出す' },
    { id: 'wipe', name: 'データの削除' }],
};
const arrOf = v => Array.isArray(v) ? v : [];
const viewOf = tab => { const v = local.view && typeof local.view === 'object' ? local.view[tab] : null; return v && typeof v === 'object' ? v : {}; };
function putView(tab, v) {   // v が null なら初めの形に戻す
  const all = { ...(local.view && typeof local.view === 'object' ? local.view : {}) };
  if (v) all[tab] = v; else delete all[tab];
  if (Object.keys(all).length) local.view = all; else delete local.view;
  saveLocal();
}
// 保存した並びに、知らない項目（あとの版で増えたもの）を足し、なくなった項目を外す
function mergeOrder(saved, base) {
  const out = [...new Set(arrOf(saved))].filter(id => base.includes(id));
  if (!out.length) return base.slice();
  base.forEach((id, i) => { if (!out.includes(id)) out.splice(i ? out.indexOf(base[i - 1]) + 1 : 0, 0, id); });
  return out;
}
function layoutOf(tab) {
  const S = SECTIONS[tab], v = viewOf(tab), base = S.map(x => x.id), order = mergeOrder(v.order, base);
  const off = new Set(arrOf(v.off).filter(k => S.some(x => (x.id === k && !x.keep) || (x.sub || []).some(([c]) => x.id + '.' + c === k))));
  return { order, off, custom: order.join() !== base.join() || off.size > 0, sub: (id, c) => off.has(id) || !off.has(id + '.' + c) };   // 項目ごと隠しているときは、中は全部そろえておく
}
function saveLayout(tab, order, off) {
  const base = SECTIONS[tab].map(x => x.id), v = {};
  if (order.join() !== base.join()) v.order = order;
  if (off.size) v.off = [...off];
  putView(tab, v.order || v.off ? v : null);
}
let hidOpen = '';   // 「隠している項目を見る」を開いているタブ
// 項目を、この端末の並びで組み立てる。force：隠していても出す　gap：初めの並びのとき、その項目のすぐ後ろに付けるもの　head：項目の前に付ける見出し
function laid(tab, html, { force = {}, gap = {}, head = () => '' } = {}) {
  const L = layoutOf(tab), S = SECTIONS[tab], one = (id, body) => L.custom ? `<div class="sec">${body}</div>` : body;
  const has = L.order.filter(id => html[id]), vis = has.filter(id => !L.off.has(id) || force[id]), hid = has.filter(id => !vis.includes(id));
  const draw = (ids, lead) => ids.map((id, i) => head(id, ids[i - 1], lead && !i) + one(id, html[id]) + (gap[id] || '')).join('\n    ');
  const names = hid.map(id => S.find(x => x.id === id).name);
  return `${draw(vis, true)}
    <div class="lay">${hid.length ? `<details class="hid" data-hid="${tab}"${hidOpen === tab ? ' open' : ''}><summary>隠している項目を見る（${esc(names.length > 2 ? `${names.slice(0, 2).join('・')} など${names.length}つ` : names.join('・'))}）</summary>${draw(hid, !vis.length)}</details>` : ''}
      <button type="button" class="ghost" data-lay="${tab}">この画面の表示を変える</button></div>`;
}
document.addEventListener('toggle', e => {
  const d = e.target; if (!d.matches || !d.matches('details.hid')) return;
  if (d.open) { hidOpen = d.dataset.hid; fitCal(); yearTableEnd(); } else if (hidOpen === d.dataset.hid && d.isConnected) hidOpen = '';
}, true);

/* ---------- 画面の表示を変える ---------- */
if (!$('#v-custom')) $('#v-edit').insertAdjacentHTML('beforebegin', '<section class="view" id="v-custom" hidden></section>');   // 更新の途中で前の版の index.html と組み合わさっても動くように
let custTab = 'home';
document.addEventListener('click', e => { const b = e.target.closest('[data-lay]'); if (b) { custTab = b.dataset.lay; go('custom'); } });
const lookSync = () => { const c = $('#s-look'); if (c) c.outerHTML = lookPanel(); if (!$('#v-custom').hidden) renderCustom(); };   // 設定の入力途中を消さないよう、この欄だけ描き直す
document.addEventListener('click', e => {
  if (!e.target.closest('[data-act=look-reset]')) return;
  const keep = local.view, put = v => { if (v) local.view = v; else delete local.view; saveLocal(); applyTabs(); if (location.hash === '#custom') renderCustom(); else rerender(); };
  put(null); toast('すべて初めの形に戻しました', { label: '元に戻す', run: () => put(keep) });
});
const tabOrder = () => mergeOrder(viewOf('tabs').order, TAB_IDS);
const lookPanel = () => `<div class="panel" id="s-look"><h2>画面の表示</h2>
    <p class="sub"><b>下のタブの順番：</b>タブを長押しすると持ち上がります。そのまま左右に動かして離すと決まります。</p>
    <p class="sub"><b>画面の中の項目：</b>順番を変えたり、使わない項目を隠したりできます。どちらも変わるのはこの端末だけで、相手の画面は変わりません。</p>
    <button type="button" class="wide" data-lay="home">画面の中の項目を変える</button>
    ${local.view ? '<button type="button" class="ghost wide" style="margin-top:8px" data-act="look-reset">すべて初めの形に戻す</button>' : ''}</div>`;
function renderCustom() {
  const L = layoutOf(custTab), S = SECTIONS[custTab], n = L.order.length;
  const row = (id, i) => {
    const x = S.find(v => v.id === id), on = !L.off.has(id);
    return `<li class="cu${on ? '' : ' off'}" data-key="${id}"><span class="cu-n"><i aria-hidden="true"></i><span><b>${esc(x.name)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ''}</span></span>
      <button type="button" class="cu-m" data-mv="-1" aria-label="${esc(x.name)}を上へ"${i ? '' : ' disabled'}>↑</button><button type="button" class="cu-m" data-mv="1" aria-label="${esc(x.name)}を下へ"${i < n - 1 ? '' : ' disabled'}>↓</button>
      ${x.keep ? '<span class="cu-k">いつも<br>出す</span>' : `<button type="button" class="cu-s" role="switch" aria-checked="${on}" data-on="${id}" aria-label="${esc(x.name)}を出す"><i></i></button>`}
      ${x.sub && on ? `<div class="cu-sub" role="group" aria-label="${esc(x.name)}の中">${x.sub.map(([c, l]) => { const o = L.sub(id, c); return `<button type="button" aria-pressed="${o}" data-on="${id}.${c}">${o ? '✓ ' : ''}${esc(l)}</button>`; }).join('')}</div>` : ''}</li>`;
  };
  $('#v-custom').innerHTML = `<div class="top"><h1>画面の表示を変える</h1><button type="button" class="primary" data-act="done">完了</button></div>
    ${seg('cu', custTab, tabOrder().map(t => [t, TAB_NAME[t]]))}
    <p class="sub" style="margin:10px 0">項目を長押しして上下に動かすと、順番が変わります。右のスイッチを切ると隠れます（画面の一番下から、いつでも見られます）。変わるのはこの端末だけです。</p>
    <ul class="cus" id="cu-list">${L.order.map(row).join('')}</ul>
    <div class="actions"><button type="button" data-act="reset"${L.custom ? '' : ' disabled'}>${esc(TAB_NAME[custTab])}を初めの形に戻す</button><button type="button" class="primary" data-act="done">完了</button></div>`;
}
function custSave(order, off, focus) {
  saveLayout(custTab, order, off); const y = window.scrollY; renderCustom(); window.scrollTo(0, y);
  if (focus) { const [id, sel] = focus, el = $(`#cu-list [data-key="${id}"] ${sel}`); (el && !el.disabled ? el : $(`#cu-list [data-key="${id}"] .cu-m:not(:disabled)`))?.focus({ preventScroll: true }); }
}
$('#v-custom').addEventListener('segchange', () => { custTab = segVal($('#v-custom'), 'cu'); renderCustom(); show('custom'); });
$('#v-custom').addEventListener('click', e => {
  const L = layoutOf(custTab), mv = e.target.closest('[data-mv]'), sw = e.target.closest('[data-on]'), a = e.target.closest('[data-act]')?.dataset.act;
  if (a === 'done') return go(custTab);
  if (a === 'reset') {
    const keep = viewOf(custTab), t = custTab; putView(t, null); renderCustom();
    return toast(`${TAB_NAME[t]}を初めの形に戻しました`, { label: '元に戻す', run: () => { putView(t, keep); if (location.hash === '#custom') renderCustom(); else route(); } });
  }
  if (mv) {
    const id = mv.closest('[data-key]').dataset.key, i = L.order.indexOf(id), j = i + +mv.dataset.mv; if (j < 0 || j >= L.order.length) return;
    L.order.splice(i, 1); L.order.splice(j, 0, id);
    return custSave(L.order, L.off, [id, `[data-mv="${mv.dataset.mv}"]`]);
  }
  if (sw) {
    const k = sw.dataset.on, [id, c] = k.split('.'), x = SECTIONS[custTab].find(v => v.id === id);
    if (L.off.has(k)) L.off.delete(k); else L.off.add(k);
    if (c && x.all && x.sub.every(([v]) => L.off.has(id + '.' + v))) { x.sub.forEach(([v]) => L.off.delete(id + '.' + v)); L.off.add(id); }   // 中を全部隠したら、項目ごと隠す
    custSave(L.order, L.off, [id, c && !L.off.has(id) ? `[data-on="${k}"]` : `[data-on="${id}"]`]);
  }
});

/* ---------- 長押しで並べ替え（下のタブ・項目の一覧） ----------
   0.5秒動かさずに押し続けると持ち上がる。その前に10pxより動いたら、ふつうのスクロールやタップとして扱う。
   持ち上げている間だけスクロールを止め、離すと決まる。離したあとのタップは無視する。
   動かすのは「まわりの項目」のほう（押している項目を付け外しすると、iPhoneで指の動きが届かなくなることがある）。 */
const LONG_MS = 500;
// 文字を大きくする設定（body の zoom）では、枠の位置と指の位置の単位がブラウザによって違うので、画面の幅いっぱいのタブでそろえる
const zoomK = () => { const w = $('nav.tabs').getBoundingClientRect().width; return w ? document.documentElement.clientWidth / w : 1; };
// host はずっと画面にある入れ物、sel はその中で描き直される一覧（なければ host の中を直接並べ替える）
function sortable(host, sel, axis, { lift = '', onMove = () => {}, onDrop }) {
  let press = null, drag = null, timer = 0, raf = 0;
  const box = () => sel ? $(sel, host) : host, items = () => [...box().children].filter(x => x.dataset.key), keys = () => items().map(x => x.dataset.key);
  const clear = () => { clearTimeout(timer); press = null; };
  const place = () => {
    const k = zoomK(), p = axis === 'x' ? drag.x : drag.y, at = (el, f) => { const r = el.getBoundingClientRect(); return k * (axis === 'x' ? r.left + r.width * f : r.top + r.height * f); };   // となりの枠に4割入ったら入れ替える
    let o, moved = false;
    while ((o = drag.it.previousElementSibling) && p < at(o, .6)) { drag.it.after(o); moved = true; }
    if (!moved) while ((o = drag.it.nextElementSibling) && p > at(o, .4)) { drag.it.before(o); moved = true; }
    if (moved) onMove();
  };
  const scroll = () => {   // 長い一覧は、画面の端へ持っていくと送られる
    if (!drag) return;
    const top = 90, bottom = innerHeight - $('nav.tabs').getBoundingClientRect().height * zoomK() - 60, d = drag.y < top && drag.y < drag.y0 - 8 ? drag.y - top : drag.y > bottom && drag.y > drag.y0 + 8 ? drag.y - bottom : 0;
    if (d) { window.scrollBy(0, Math.max(-14, Math.min(14, d / 5))); place(); }
    raf = requestAnimationFrame(scroll);
  };
  const end = cancel => {
    if (!drag) return clear();
    const d = drag, after = keys(); drag = null; clear(); cancelAnimationFrame(raf); d.it.classList.remove('lifted'); document.documentElement.classList.remove('sorting');
    const stop = ev => { ev.stopPropagation(); ev.preventDefault(); }; window.addEventListener('click', stop, true); setTimeout(() => window.removeEventListener('click', stop, true), 350);
    if (cancel) { d.before.forEach(k => box().append(items().find(x => x.dataset.key === k))); onMove(); }
    onDrop(cancel ? d.before : after, d.before);
  };
  host.addEventListener('pointerdown', e => {
    if (e.button > 0 || !e.isPrimary || drag) return;
    const it = e.target.closest('[data-key]'), inner = e.target.closest('button');
    if (!it || it.parentElement !== box() || (inner && inner !== it)) return;   // 項目の中のボタンは、ふつうに押せるように
    clear(); press = { x: e.clientX, y: e.clientY, id: e.pointerId };
    timer = setTimeout(() => {
      if (!press) return;
      drag = { it, x: press.x, y: press.y, y0: press.y, before: keys() };
      it.classList.add('lifted'); document.documentElement.classList.add('sorting');
      try { it.setPointerCapture(press.id); } catch (err) {}
      try { getSelection().removeAllRanges(); navigator.vibrate && navigator.vibrate(12); } catch (err) {}
      if (lift) toast(lift);
      if (axis === 'y') raf = requestAnimationFrame(scroll);
    }, LONG_MS);
  });
  window.addEventListener('pointermove', e => {
    if (!press || e.pointerId !== press.id) return;
    if (!drag) { if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) clear(); return; }
    drag.x = e.clientX; drag.y = e.clientY; place();
  });
  window.addEventListener('pointerup', e => { if (press && e.pointerId === press.id) end(false); });
  window.addEventListener('pointercancel', e => { if (press && e.pointerId === press.id) end(true); });
  window.addEventListener('blur', () => end(true));
  host.addEventListener('contextmenu', e => { const inner = e.target.closest('[data-key]'); if (inner) e.preventDefault(); });
  host.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
}
const tabCols = () => { const n = $('nav.tabs'); n.style.gridTemplateColumns = $$('[data-tab]', n).map(b => TAB_W[b.dataset.tab] + 'fr').join(' '); };
function applyTabs() { const n = $('nav.tabs'); tabOrder().forEach(t => n.append($(`[data-tab="${t}"]`, n))); tabCols(); }
function setTabs(order) { putView('tabs', order.join() === TAB_IDS.join() ? null : { order }); applyTabs(); lookSync(); }
// タブはリンクのままだと、iPhoneの長押しでリンクの下見やリンクのドラッグが始まるので、ボタンとして扱う（押したときの動きは「編集画面」の下にある）
$$('nav.tabs a').forEach(a => { a.dataset.key = a.dataset.tab; a.removeAttribute('href'); a.setAttribute('role', 'button'); a.tabIndex = 0; });
$('nav.tabs').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset.tab) { e.preventDefault(); e.target.click(); } });
sortable($('nav.tabs'), '', 'x', {
  lift: 'タブを持ち上げました。左右に動かして離すと決まります', onMove: tabCols,
  onDrop: (after, before) => {
    if (after.join() === before.join()) return toast('タブの並びは変わっていません', null, 1500);
    setTabs(after); toast('タブの並びを変えました', { label: '元に戻す', run: () => { setTabs(before); toast('元に戻しました', null, 1500); } }, 1500);
  },
});
sortable($('#v-custom'), '#cu-list', 'y', { onDrop: after => custSave(after, layoutOf(custTab).off) });

/* ======================= ホーム ======================= */
function envelope(b, s) {
  const B = C.BUCKETS[b], t = s.target[b], u = b === 'savings' ? s.saved : s.used[b], stt = s.status[b];
  const pct = t ? u / t : 0, w = Math.min(100, pct * 100);
  const cats = Object.entries(s.cats).filter(([c]) => C.bucketOf(c) === b).sort((x, y) => y[1] - x[1]);
  let msg = '', cls = '';
  if (!t) msg = '手取りを記録すると目標額が出ます';
  else if (b === 'savings') {
    msg = u >= t ? `目標を達成（${Math.round(pct * 100)}%）` : `あと ${yen(t - u)} を先取りすると目標どおり`;
    cls = u >= t ? '' : 'pace';
  } else if (stt.level === 'over') { msg = `使った額 ${yen(u)}（目標の${Math.round(pct * 100)}%）`; cls = 'over'; }
  else if (stt.level === 'pace') { msg = `使うペースが速め：このままだと月末に約 ${yen(stt.projected)}（目標の${Math.round(stt.projected / t * 100)}%）`; cls = 'pace'; }
  else msg = `使った額 ${yen(u)}` + (s.elapsed > 0 && s.elapsed < 1 ? `・月末まで あと${Math.round((1 - s.elapsed) * C.daysIn(s.ym))}日` : '');
  const left = b !== 'savings' && t;
  const pace = b !== 'savings' && s.elapsed > 0 && s.elapsed < 1 && t ? `<span class="pace" style="left:${(s.elapsed * 100).toFixed(1)}%" data-l="今日"></span>` : '';
  return `<div class="panel env" style="--c:${B.color}">
    <div class="head"><span><b>${B.name}</b><span class="label">${B.jp}・手取りの${st.settings().ratios[b]}%</span></span><span class="label">目標 <span class="num">${t ? yen(t) : '—'}</span></span></div>
    <div class="fig"><span class="label">${b === 'savings' ? '先取り済み' : left ? (u > t ? '目標を超えた額' : 'あと使える額') : '使った額'}</span><span class="amt${left && u > t ? ' neg' : ''}">${left ? yen(Math.abs(t - u)) : yen(u)}</span></div>
    <div class="meter" role="img" aria-label="${B.name} ${Math.round(pct * 100)}%"><i class="${pct > 1 ? 'over' : ''}" style="width:${w.toFixed(1)}%"></i>${pace}</div>
    <div class="msg ${cls}">${esc(msg)}</div>
    ${b === 'savings' && t && u < t && !st.isClosed(s.ym) ? `<button class="wide" style="margin-top:8px" data-act="presave" data-amt="${t - u}">先取り貯蓄を記録する</button>` : ''}
    ${cats.length ? `<div class="cats">${cats.map(([c, v]) => `<span>${esc(c)}</span><span class="amt">${yen(v)}</span>`).join('')}</div>` : ''}
  </div>`;
}
/* ---------- 月の収支を円グラフで（ホーム） ----------
   人間工学のねらい：切れ目は多くて7つ（残りは「その他」）、凡例は円グラフと同じ順・同じ色で金額と％を並べる、
   赤は「手取りを超えた」ときだけ。 */
function donut(slices, center, sub, label) {
  const tot = slices.reduce((a, x) => a + x.v, 0);
  let acc = 0;
  const arcs = tot > 0 ? slices.map(x => {
    const p = x.v / tot * 100, gap = slices.length > 1 && p > 1.2 ? 0.6 : 0;
    const el = `<circle r="15.915" cx="21" cy="21" fill="none" stroke-width="6.4" style="stroke:${x.c}" stroke-dasharray="${(p - gap).toFixed(2)} ${(100 - p + gap).toFixed(2)}" stroke-dashoffset="${(25 - acc).toFixed(2)}"${x.empty ? ' class="dn-empty"' : ''}></circle>`;
    acc += p; return el;
  }).join('') : '';
  return `<svg class="donut" viewBox="0 0 42 42" role="img" aria-label="${esc(label)}"><circle r="15.915" cx="21" cy="21" fill="none" stroke-width="6.4" style="stroke:var(--soft)"></circle>${arcs}
    <text x="21" y="20" class="dn-c">${esc(center)}</text><text x="21" y="25.2" class="dn-s">${esc(sub)}</text></svg>`;
}
function legend(slices, base) {
  return `<ul class="lg">${slices.map(x => `<li><i style="background:${x.c}"${x.empty ? ' class="dn-empty"' : ''}></i><span class="lg-n">${esc(x.n)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</span><span class="lg-v"><b class="amt">${yen(x.v)}</b><small class="num">${base > 0 ? Math.round(x.v / base * 100) + '%' : ''}</small></span></li>`).join('')}</ul>`;
}
function monthCharts(s, embedded = false, on = () => true) {
  const r = st.settings().ratios, B = C.BUCKETS;
  const out = s.spend + s.saved, inc = s.takeHome, special = s.used.special;
  if (!inc && !out && !special) return embedded ? '' : `<div class="panel"><h2>${monthLabel(s.ym)}の収支</h2><p class="empty" style="padding:12px 0">収入や支出を記録すると、ここに円グラフが出ます</p></div>`;
  // 1) 収入と支出をくらべる横棒（同じものさし）
  const scale = Math.max(inc, out, 1), w = v => (v / scale * 100).toFixed(1);
  const segs = [['needs', s.used.needs], ['wants', s.used.wants], ['uncat', s.uncat], ['savings', s.saved]].filter(x => x[1] > 0);
  const segColor = k => k === 'uncat' ? 'var(--uncat)' : B[k].color;
  const segName = k => k === 'uncat' ? '未分類' : k === 'savings' ? '先取り貯蓄' : B[k].name;
  const over = out - inc;
  const bars = `<div class="cmp">
    <div class="cmp-row"><span class="cmp-l">収入<small>手取り${embedded ? '（2人）' : ''}</small></span><span class="cmp-bar"><i style="width:${w(inc)}%;background:var(--inc)"></i></span><b class="amt">${yen(inc)}</b></div>
    <div class="cmp-row"><span class="cmp-l">出たお金<small>支出＋貯蓄</small></span><span class="cmp-bar">${segs.map(([k, v]) => `<i style="width:${w(v)}%;background:${segColor(k)}" title="${segName(k)}"></i>`).join('')}</span><b class="amt">${yen(out)}</b></div>
    ${embedded ? '' : `<p class="cmp-res ${over > 0 ? 'neg' : ''}">${inc ? (over > 0 ? `手取りを <b class="amt">${yen(over)}</b> 超えています` : `手元に残る額 <b class="amt">${yen(-over)}</b>`) : '手取りがまだ記録されていません'}</p>`}
    ${special ? `<p class="sub">特別費 ${yen(special)} は5:2:3の枠外（年間予算から）なので、ここには入れていません</p>` : ''}</div>`;
  // 2) 手取りの使い道（5:2:3）
  const use = [
    { n: 'NEEDS 基本生活費', note: `目標${r.needs}%`, v: s.used.needs, c: B.needs.color },
    { n: 'WANTS 予備費', note: `目標${r.wants}%`, v: s.used.wants, c: B.wants.color },
    { n: '先取り貯蓄', note: `目標${r.savings}%`, v: s.saved, c: B.savings.color },
    { n: '未分類', v: s.uncat, c: 'var(--uncat)' },
  ].filter(x => x.v > 0);
  if (inc > out) use.push({ n: 'まだ使っていない', v: inc - out, c: 'var(--soft)', empty: true });
  const useBase = Math.max(inc, out);
  const chart1 = `<div class="chart"><h3>手取りの使い道</h3><div class="chart-b">${donut(use, inc ? yen(inc) : '—', '手取り', `手取りの使い道：${use.map(x => `${x.n} ${yen(x.v)}`).join('、')}`)}${legend(use, useBase)}</div>
    <p class="sub">％は手取りに対する割合です${over > 0 ? '（手取りを超えた分も含めて100%）' : ''}</p></div>`;
  // 3) 支出のカテゴリ別（多い順、7つまで）
  const shade = {};
  const cats = Object.entries(s.cats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([c, v]) => {
    const b = c === 'ふるさと納税' ? 'special' : c === C.UNCAT ? null : C.bucketOf(c);
    const k = shade[b] = (shade[b] ?? -1) + 1;
    const col = b ? (k ? `color-mix(in srgb, ${B[b].color} ${Math.max(40, 100 - k * 20)}%, var(--panel))` : B[b].color) : 'var(--uncat)';
    return { n: c, v, c: col, note: b ? B[b].name : '' };
  });
  let top = cats.slice(0, 6);
  if (cats.length > 7) { const rest = cats.slice(6); top.push({ n: `その他（${rest.length}項目）`, v: rest.reduce((a, x) => a + x.v, 0), c: 'var(--line)' }); } else top = cats;
  const catTot = cats.reduce((a, x) => a + x.v, 0);
  const chart2 = catTot ? `<div class="chart"><h3>支出のカテゴリ別</h3><div class="chart-b">${donut(top, yen(catTot), '支出の合計', `支出のカテゴリ別：${top.map(x => `${x.n} ${yen(x.v)}`).join('、')}`)}${legend(top, catTot)}</div>
    <p class="sub">％は支出の合計（特別費を含む）に対する割合です</p></div>` : '';
  if (embedded) {   // ホームでは、図ごとに出す・隠すを選べる
    const g = (on('use') ? chart1 : '') + (on('cats') ? chart2 : '');
    return on('bars') || g ? `<div class="charts emb">${on('bars') ? bars : ''}${g ? `<div class="charts-g">${g}</div>` : ''}</div>` : '';
  }
  return `<div class="panel charts"><h2>${monthLabel(s.ym)}の収支</h2>${bars}<div class="charts-g">${chart1}${chart2}</div></div>`;
}
const syncNeedsYou = () => !cloudOn() || ['fail', 'offline'].includes((local.cloudState || {}).state) || conflictCount() > 0;
function renderHome() {
  settledCache = C.settledIds(st);
  const s = C.monthStats(st, month, today()), closed = st.isClosed(month), set = st.settings();
  const y = C.yearStats(st, month.slice(0, 4), today());
  const sp = y.special, spRemain = sp.budget - sp.spent;
  const recent = sortTx(st.all().filter(r => ['expense', 'income', 'saving', 'furusato'].includes(r.kind) && C.ymOf(r.date) === month)).slice(0, 5);
  const L = layoutOf('home'), need = syncNeedsYou();
  const uncat = s.uncatCount ? `<div class="banner red">未分類の支出が ${s.uncatCount} 件（${yen(s.uncat)}）あります。分類しないと5:2:3の判定がずれます。<br><button data-act="uncat">分類する</button></div>` : '';
  const uncatTop = L.order.filter(id => !L.off.has(id))[0] !== 'sum';   // 金額の欄が一番上にないときは、お知らせを上に出す
  const envs = ['needs', 'wants', 'savings'].filter(b => L.sub('envs', b));
  $('#v-home').innerHTML = `
    <div class="top"><h1>${closed ? '🔒 ' : ''}2人の家計簿</h1>${monthNav(monthLabel(month), 'month')}</div>
    ${closed ? `<div class="lock">この月は締め済みです。記録は見るだけで、変更できません。</div>` : ''}
    ${a2hsBanner()}
    ${need ? syncCard() : ''}
    ${uncatTop ? uncat : ''}
    ${laid('home', {
      sum: `<div class="panel summary">
      ${s.takeHome ? `<div class="row"><span class="label">今月まだ使える額（手取り − 先取り貯蓄 − 支出）</span>${!closed ? `<button class="ghost" style="min-height:36px;font-size:14px" data-act="income">＋収入</button>` : ''}</div>
      <div class="big num${s.remaining < 0 ? ' neg' : ''}">${yen(s.remaining)}</div>
`
      : `<div class="row"><span class="label">手取り（${esc(set.names.a)}＋${esc(set.names.b)}）</span>${!closed ? `<button class="ghost" style="min-height:36px;font-size:14px" data-act="income">＋収入</button>` : ''}</div>
      <div class="big num">${yen(s.takeHome)}</div>`}
      ${monthCharts(s, true, id => L.sub('sum', id))}
      ${L.sub('sum', 'who') ? `<div class="sub num" style="margin-top:6px">手取りの内訳：${esc(set.names.a)} ${yen(s.byPerson.a)} ／ ${esc(set.names.b)} ${yen(s.byPerson.b)}${s.allowance ? ` ／ 扶養手当 ${yen(s.allowance)} は手取り外（子どもの口座へ）` : ''}${s.bonus ? ` ／ ボーナス ${yen(s.bonus)} は特別費の財源` : ''}</div>` : ''}
    </div>`,
      quick: `<div class="quick slim">
      <label class="qbtn cam" for="h-cam"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg><span>レシートを撮る</span><input type="file" id="h-cam" accept="image/*" capture="environment"></label>
      <a class="qbtn" href="#input"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/></svg><span>金額を入れる</span></a>
    </div>`,
      plan: planLink(),
      envs: `<div class="envs"${envs.length < 3 ? ` style="--n:${envs.length}"` : ''}>${envs.map(b => envelope(b, s)).join('')}</div>`,
      special: `<div class="panel env" style="--c:var(--special)">
      <div class="head"><span><b>特別費</b><span class="label">${month.slice(0, 4)}年・5:2:3の枠外</span></span><span class="label">年間予算 <span class="num">${sp.budget ? yen(sp.budget) : '未設定'}</span></span></div>
      <div class="fig"><span class="label">今年使った額（今月 ${yen(s.used.special)}）</span><span class="amt">${yen(sp.spent)}</span></div>
      ${sp.budget ? `<div class="meter"><i class="${sp.spent > sp.budget ? 'over' : ''}" style="width:${Math.min(100, sp.spent / sp.budget * 100).toFixed(1)}%"></i></div>
      <div class="msg ${spRemain < 0 ? 'over' : ''}">${spRemain >= 0 ? `残り ${yen(spRemain)}` : `予算を ${yen(-spRemain)} 超えています`}${sp.bonus ? `／ボーナスから ${yen(sp.bonus)} を財源に` : ''}</div>` : `<div class="msg">設定画面で年間予算を入れると、残りが表示されます</div>`}
    </div>`,
      sync: need ? '' : syncCard(),
      recent: `<div class="panel" style="padding:0;overflow:hidden"><div class="row" style="padding:12px 16px 4px"><h2>この月の記録</h2><a class="btn ghost" style="min-height:36px;font-size:14px;border:0" href="#list">すべて見る</a></div>
      ${recent.length ? recent.map(txRow).join('') : '<div class="empty">「記録」からレシートを撮るか、金額を入れてください</div>'}</div>`,
      close: `<div class="actions">${closed ? `<button class="wide" data-act="reopen">締めを解除する</button>` : `<button class="wide" data-act="close">${monthLabel(month)}を締める（編集をロック）</button>`}</div>`,
    }, { gap: { sum: uncatTop ? '' : uncat } })}`;
}
$('#v-home').addEventListener('change', e => { if (e.target.id === 'h-cam') { const f = e.target.files[0]; e.target.value = ''; if (f) startReceipt(f); } });
$('#v-home').addEventListener('click', async e => {
  if (e.target.closest('[data-act=a2hs-how]')) return a2hsHow();
  if (e.target.closest('[data-act=a2hs-add]')) { if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; } return; }
  if (e.target.closest('[data-act=a2hs-close]')) { local.a2hsClosed = Date.now(); saveLocal(); renderHome(); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'income') openIncome(null, { date: month === nowYm() ? today() : month + '-25' });
  if (a === 'presave') openSaving(null, { amount: +b.dataset.amt, date: month + '-01' });
  if (a === 'uncat') { listFilter = 'uncat'; go('list'); }
  if (a === 'close') {
    const s = C.monthStats(st, month, today());
    const warn = s.uncatCount ? `未分類が${s.uncatCount}件残っています。` : '';
    if (await confirmBox(`${monthLabel(month)}を締めます。${warn}締めた月の記録は変更できなくなります（あとで解除はできます）。`, '締める')) { st.setClosed(month, true); toast('締めました'); renderHome(); }
  }
  if (a === 'reopen' && await confirmBox(`${monthLabel(month)}の締めを解除して、編集できるようにします。`, '解除する')) { st.setClosed(month, false); renderHome(); }
});

/* ======================= 一覧 ======================= */
// 新しい日付から。同じ日の中は記録した順（直した記録が上へ動くと、続けて選ぶときに見失うので、更新した順にはしない）
const madeAt = r => r.createdAt || r.updatedAt || 0;
function sortTx(arr) { return arr.slice().sort((a, b) => String(b.date).localeCompare(a.date) || madeAt(b) - madeAt(a)); }
let settledCache = new Map();
function txRow(r) {
  const locked = st.isClosed(C.ymOf(r.date));
  const settledChip = settledCache.has(r.id) ? '<span class="chip" style="--c:var(--savings)">清算済</span>' : '';
  let title = '', meta = '', amt = '', cls = '';
  if (r.kind === 'expense') {
    const m = C.alloc(r), cs = [...m.keys()];
    title = r.store || r.memo || cs[0];
    meta = cs.slice(0, 2).map(c => `<span class="chip" style="--c:${catColor(c)}">${esc(c)}</span>`).join('') + (cs.length > 2 ? `+${cs.length - 2} ` : '');
    amt = '−' + yen(r.total).replace('−', '');
  } else if (r.kind === 'income') {
    title = `${C.INCOME_TYPES[r.itype] || '収入'}`; meta = `<span class="chip">${esc(pname(r.person))}</span>`; amt = '+' + yen(r.amount); cls = 'in';
  } else if (r.kind === 'saving') {
    title = '先取り貯蓄' + (r.account ? `：${r.account}` : ''); meta = `<span class="chip" style="--c:var(--savings)">SAVINGS</span>`; amt = '→' + yen(r.amount); cls = 'sv';
  } else if (r.kind === 'furusato') {
    title = `ふるさと納税：${r.city || ''}`; meta = `<span class="chip" style="--c:var(--special)">特別費</span>`; amt = '−' + yen(r.amount);
  }
  const src = r.source === 'fixed' ? '固定費' : r.source === 'receipt' ? 'レシート' : '';
  const who = r.kind === 'expense' || r.kind === 'saving' ? pname(r.payer) : '';
  return `<button class="tx${locked ? ' locked' : ''}" data-id="${esc(r.id)}"><span class="t">${locked ? '🔒 ' : ''}${esc(title)}</span>
    <span class="m">${meta}${settledChip}${esc([`${+String(r.date).slice(5, 7)}/${+String(r.date).slice(8, 10)}`, who, src].filter(Boolean).join('・'))}</span>
    <span class="amt ${cls}">${esc(amt)}</span></button>`;
}
document.addEventListener('click', e => {
  const r = e.target.closest('.tx[data-id]'); if (!r) return;
  const rec = st.get(r.dataset.id); if (!rec) return;
  const from = r.closest('#v-list, #v-year') ? { y: window.scrollY, date: rec.date, tab: r.closest('#v-list') ? 'list' : 'year' } : null;
  ({ expense: openExpense, income: openIncome, saving: openSaving, furusato: openFurusato, fixed: openFixed })[rec.kind]?.(rec);
  editFrom = from;
});
function renderList() {
  settledCache = C.settledIds(st);
  const F = [['all', 'すべて'], ['expense', '支出'], ['income', '収入'], ['saving', '貯蓄'], ['special', '特別費'], ['uncat', '未分類']];
  let arr = st.all().filter(r => ['expense', 'income', 'saving', 'furusato'].includes(r.kind) && C.ymOf(r.date) === month);
  if (listFilter === 'expense') arr = arr.filter(r => r.kind === 'expense');
  if (listFilter === 'income') arr = arr.filter(r => r.kind === 'income');
  if (listFilter === 'saving') arr = arr.filter(r => r.kind === 'saving');
  if (listFilter === 'special') arr = arr.filter(r => r.kind === 'furusato' || (r.kind === 'expense' && [...C.alloc(r).keys()].some(c => C.bucketOf(c) === 'special')));
  if (listFilter === 'uncat') arr = arr.filter(r => r.kind === 'expense' && C.alloc(r).has(C.UNCAT));
  if (listPayer !== 'all') arr = arr.filter(r => (r.payer || r.person) === listPayer);
  arr = sortTx(arr);
  let html = '', last = '';
  for (const r of arr) {
    if (r.date !== last) { last = r.date; const d = new Date(r.date + 'T00:00'); html += `<div class="day num">${esc(String(r.date).replace(/-/g, '/'))}（${'日月火水木金土'[d.getDay()] || ''}）</div>`; }
    html += txRow(r);
  }
  const sumOut = arr.filter(r => r.kind === 'expense' || r.kind === 'furusato').reduce((a, r) => a + (Number(r.total ?? r.amount) || 0), 0);
  $('#v-list').innerHTML = `<div class="top"><h1>${st.isClosed(month) ? '🔒 ' : ''}記録の一覧</h1>${monthNav(monthLabel(month), 'month')}</div>
    ${laid('list', {
      kind: seg('lf', listFilter, F),
      payer: seg('lp', listPayer, [['all', '全員'], ...payerOpts()]),
      sum: `<p class="sub num">${arr.length}件・支出の合計 ${yen(sumOut)}</p>`,
      settle: settleSummary(month),
      list: `<div class="listwrap" id="l-list">${html || '<div class="empty">記録はありません</div>'}</div>`,
    }, { force: { kind: listFilter !== 'all', payer: listPayer !== 'all' }, gap: layoutOf('list').custom ? {} : { kind: '<div style="height:8px"></div>' } })}`;
}
function settleSummary(ym) {
  const done = st.all('settle').filter(r => r.ym === ym).sort((a, b) => String(a.date).localeCompare(b.date));
  return `<div class="panel" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
    <div><b>${monthLabel(ym)}の清算</b><div class="sub">${done.length ? done.map(r => `${esc(settleLine(r))}（${fmtD(r.date)}）`).join('／') : '個人の口座で払った分は、まだ清算していません'}</div></div>
    <button class="primary" data-act="settle">清算する</button></div>`;
}
$('#v-list').addEventListener('click', e => { if (e.target.closest('[data-act=settle]')) openSettle(month); });
$('#v-list').addEventListener('segchange', e => { listFilter = segVal($('#v-list'), 'lf'); listPayer = segVal($('#v-list'), 'lp'); renderList(); });

/* ======================= 記録（入力） ======================= */
let quick = { cat: '', store: '' };
function suggestions() {
  const since = C.addMonths(nowYm(), -4), cnt = new Map();
  for (const r of st.all('expense')) {
    if (r.source === 'fixed' || C.ymOf(r.date) < since || !r.store) continue;
    const cat = r.cat && r.cat !== C.UNCAT ? r.cat : [...C.alloc(r)].sort((a, b) => b[1] - a[1])[0][0];
    if (cat === C.UNCAT) continue;
    const k = r.store + '\u0000' + cat; cnt.set(k, (cnt.get(k) || 0) + 1);
  }
  const pinned = new Set(st.all('tpl').map(t => t.store + '\u0000' + t.cat));
  return [...cnt].filter(([k, n]) => n >= 2 && !pinned.has(k)).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => { const [store, cat] = k.split('\u0000'); return { id: '', store, cat }; });
}
function renderInput() {
  const tpls = [...st.all('tpl').sort((a, b) => (a.order || 0) - (b.order || 0)), ...suggestions()];
  const tiles = b => `<h3 style="margin-top:6px"><span class="chip" style="--c:${C.BUCKETS[b].color}">${C.BUCKETS[b].name}</span>${C.BUCKETS[b].jp}</h3>
    <div class="tiles">${C.catsOf(b).map(c => `<button class="tile${quick.cat === c ? ' sel' : ''}" style="--c:${C.BUCKETS[b].color}" data-cat="${c}">${c}</button>`).join('')}</div>`;
  const L = layoutOf('input'), top = L.order[0] === 'payer', payWord = '支払い元（個人の口座なら本人）';
  $('#v-input').innerHTML = `<div class="top"><h1>記録する</h1>${top ? `<div class="sub">${payWord}</div>` : ''}</div>
    ${laid('input', {
      payer: (top ? '' : `<div class="label" style="margin-bottom:4px">${payWord}</div>`) + seg('payer', local.payer, payerOpts()),
      shoot: `<div class="shoot">
      <label class="btn primary" for="f-cam">レシートを撮影<input type="file" id="f-cam" accept="image/*" capture="environment"></label>
      <label class="btn" for="f-pick">画像から<input type="file" id="f-pick" accept="image/*"></label>
    </div>`,
      kinds: `<div class="more top4">
      <button data-act="detail">明細つきで手入力</button><button data-act="income">収入</button>
      <button data-act="saving">先取り貯蓄</button><button data-act="furusato">ふるさと納税</button>
    </div>`,
      quick: `<div class="panel">
      <h2 style="margin-bottom:8px">手入力（金額 → カテゴリで保存）</h2>
      ${tpls.length && L.sub('quick', 'tpl') ? `<div class="chips" aria-label="よく使う店・品目">${tpls.map((t, i) => `<button class="${t.id ? 'pin' : ''}" data-tpl="${i}">${t.id ? '★ ' : ''}${esc(t.label || t.store)}・${esc(t.cat)}${t.amount ? ` ${yen(t.amount)}` : ''}</button>`).join('')}</div>` : ''}
      <div class="amountbox"><input class="n amtin yen" id="q-amt" inputmode="numeric" placeholder="¥0" autocomplete="off" aria-label="金額"><input type="date" id="q-date" value="${today()}" aria-label="日付" style="width:9.5em"></div>
      <input id="q-store" placeholder="店名・メモ（任意）" autocomplete="off" style="margin-top:8px" value="${esc(quick.store)}">
      <p class="err" id="q-err"></p>
      ${tiles('needs')}${tiles('wants')}${tiles('special')}
    </div>`,
      csv: `<div class="more">
      <button data-act="import" style="grid-column:1/-1">カード・銀行の明細CSVを取り込む</button>
    </div>`,
    })}`;
  renderInput.tpls = tpls;
}
function quickSave(amount, cat, store, date) {
  if (st.isClosed(C.ymOf(date))) { $('#q-err').textContent = `${monthLabel(C.ymOf(date))}は締め済みです`; return; }
  const rec = st.put({ id: uid(), kind: 'expense', date, store, payer: local.payer, total: amount, cat, lines: [], source: 'manual' });
  quick = { cat: '', store: '' };
  renderInput();
  const who = local.payer === 'common' ? '共通の口座' : pname(local.payer);
  toast(`${cat} ${yen(amount)}（${who}）を記録しました`, { label: '取り消す', run: () => { st.del(rec.id); toast('取り消しました'); } });
}
$('#v-input').addEventListener('segchange', () => { local.payer = segVal($('#v-input'), 'payer'); saveLocal(); });
$('#v-input').addEventListener('click', e => {
  const t = e.target.closest('[data-tpl]'), tile = e.target.closest('[data-cat]'), act = e.target.closest('[data-act]');
  const date = $('#q-date').value || today();
  if (t) {
    const tp = renderInput.tpls[+t.dataset.tpl];
    if (tp.payer) { local.payer = tp.payer; saveLocal(); }
    if (tp.amount > 0) return quickSave(tp.amount, tp.cat, tp.store, date);
    quick = { cat: tp.cat, store: tp.store }; const amt = $('#q-amt').value; renderInput(); $('#q-amt').value = amt; $('#q-amt').focus();
    $('#q-err').textContent = `金額を入れて「${tp.cat}」をタップすると保存します`;
    return;
  }
  if (tile) {
    const v = parseYen($('#q-amt').value);
    if (!(v > 0)) { $('#q-err').textContent = '先に金額を入れてください'; $('#q-amt').focus(); return; }
    return quickSave(v, tile.dataset.cat, $('#q-store').value.trim(), date);
  }
  if (act) {
    const a = act.dataset.act;
    if (a === 'detail') openExpense(null, { date, total: parseYen($('#q-amt').value) || '', store: $('#q-store').value.trim() });
    if (a === 'income') openIncome(null, { date });
    if (a === 'saving') openSaving(null, { date });
    if (a === 'furusato') openFurusato(null, { date });
    if (a === 'import') openImport();
  }
});
$('#v-input').addEventListener('change', e => { if (e.target.type === 'file') { const f = e.target.files[0]; e.target.value = ''; if (f) startReceipt(f); } });

/* ======================= 月間・年間 ======================= */
/* ---------- 収支カレンダー ----------
   マスの中は「緑の帯＝収入」「その下＝支出」の2段だけ。細かい額と記録は、日付を押すと下に出す。
   スマホのマスは7等分で狭いので、10万円以上は「12.5万」と短く書く（広い画面では全部の桁）。 */
let calSel = '';   // 選んでいる日（YYYY-MM-DD）。見ている月の外なら、今月は今日・ほかの月は選択なし
const calNum = n => { const a = Math.abs(n), f = nf.format(Math.round(n)); return a < 10000 ? f : `<span class="cl-s${a < 100000 ? ' m' : ''}">${nf.format(Math.round(n / 1000) / 10)}万</span><span class="cl-f${a < 100000 ? ' m' : ''}">${f}</span>`; };
const calDate = date => { const d = new Date(date + 'T00:00'); return `${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）`; };
// マスの金額がどの画面の幅・文字の大きさでも切れないように、入りきるいちばん大きい文字にそろえる（ふつうは9.5〜13）。
// それでも入らないほど狭いときは、1万円以上も「1.8万」と短くする（tight）。上の合計も、横に入らなければ2段にする
function fitCal() {
  const g = $('#y-cal .cl-g'); if (!g || !g.clientWidth) return;
  const over = xs => xs.some(x => x.scrollWidth > x.clientWidth), xs = $$('.cl-in,.cl-out', g), sum = $('#y-cal .cl-sum');
  const fit = tight => { g.classList.toggle('tight', tight); for (let f = 13; f >= (tight ? 8.5 : 9.5); f -= .5) { g.style.setProperty('--cl', f + 'px'); if (!over(xs)) return true; } return false; };
  fit(false) || fit(true);
  sum.classList.remove('stack'); sum.classList.toggle('stack', over($$('div', sum)));
}
window.addEventListener('resize', fitCal);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitCal);
function calendarHtml() {
  const c = C.monthCalendar(st, month), s = C.monthStats(st, month, today()), now = today();
  if (C.ymOf(calSel) !== month) calSel = month === nowYm() ? now : '';
  const any = c.days.some(x => x.recs.length);
  const cell = (x, i) => {
    const w = (c.lead + i) % 7;
    const say = [calDate(x.date), x.date === now ? '今日' : '', x.inc ? `収入 ${yen(x.inc)}` : '', x.out ? `支出 ${yen(x.out)}` : '', x.saved ? `先取り貯蓄 ${yen(x.saved)}` : '', x.recs.length ? '' : '記録なし'].filter(Boolean).join('、');
    return `<button type="button" class="cl-d${w === 0 ? ' sun' : w === 6 ? ' sat' : ''}${x.date === now ? ' now' : ''}${x.date > now ? ' next' : ''}" data-day="${x.date}" aria-pressed="${x.date === calSel}" aria-label="${esc(say)}">
      <span class="cl-h"><b class="num">${x.d}</b>${x.saved ? '<i>貯</i>' : ''}</span>${x.inc ? `<span class="cl-in num">${calNum(x.inc)}</span>` : ''}${x.out ? `<span class="cl-out num">${calNum(x.out)}</span>` : ''}</button>`;
  };
  const tail = (7 - (c.lead + c.days.length) % 7) % 7, blank = n => '<span class="cl-x"></span>'.repeat(n);
  // 選んだ日の記録
  const sel = c.days.find(x => x.date === calSel);
  const day = !sel ? (any ? '<p class="sub cl-tip">日付を押すと、その日の記録がここに出ます</p>' : '<p class="sub cl-tip">この月の記録はまだありません</p>')
    : `<div class="cl-day"><div class="cl-dh"><h3>${calDate(sel.date)}</h3>${sel.recs.length ? `<span class="cl-dt num">${[['収入', sel.inc], ['支出', sel.out], ['貯蓄', sel.saved]].filter(v => v[1]).map(([n, v]) => `<span>${n} <b>${yen(v)}</b></span>`).join('')}</span>` : ''}</div>
      ${sel.recs.length ? `<div class="listwrap">${sortTx(sel.recs).map(txRow).join('')}</div>` : '<p class="sub" style="margin:4px 0 0">この日の記録はありません</p>'}</div>`;
  // 合計は、マスの金額をそのまま足したもの。「残る額」だけはホームと同じ計算（手取り − 先取り貯蓄 − 生活の支出）なので、ずれる理由を書く
  const sp = s.used.special, left = month < nowYm() ? '残った額' : '残る額', extra = [s.bonus ? `ボーナス ${yen(s.bonus)}` : '', s.allowance ? `扶養手当 ${yen(s.allowance)}` : ''].filter(Boolean).join('・');
  const notes = [
    !s.takeHome && (c.out || c.saved) ? `手取り（給与）がまだ記録されていないので、「${left}」は出していません。` : '',
    s.takeHome && (sp || extra) ? `「${left}」はホームと同じ計算です。${sp ? `年間予算から出す特別費 ${yen(sp)} は${extra ? '引かず、' : '引いていません。'}` : ''}${extra ? `${extra} は足していません。` : ''}` : '',
    c.days.some(x => x.date > now && x.recs.length) && month === nowYm() ? '今日より先の日の金額は、前もって入っている固定費などです。合計にも入っています。' : '',
  ].filter(Boolean);
  return `<div class="cl-sum"><div><span>収入</span><b class="amt in">${yen(c.inc)}</b></div><div><span>支出</span><b class="amt">${yen(c.out)}</b></div>
      <div><span>貯蓄</span><b class="amt">${yen(c.saved)}</b></div><div><span>${left}</span><b class="amt${s.takeHome && s.remaining < 0 ? ' neg' : ''}">${s.takeHome ? yen(s.remaining) : '—'}</b></div></div>
    <div class="cl-g" role="group" aria-label="${monthLabel(month)}の収支カレンダー">${[...'日月火水木金土'].map((w, i) => `<span class="cl-w${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}" aria-hidden="true">${w}</span>`).join('')}${blank(c.lead)}${c.days.map(cell).join('')}${blank(tail)}</div>
    <p class="sub cl-lg"><span><i class="cl-in">緑の帯</i>収入</span><span>帯なし　支出</span><span><i class="cl-sv">貯</i>先取り貯蓄をした日</span></p>
    ${day}${notes.length ? `<ul class="cl-n">${notes.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}`;
}
/* ---------- 年間の図 ---------- */
// 年間の5:2:3：手取りを100%とした帯。目標の区切り（50%・70%）に線を引く
function yearSplit(y, set) {
  if (!y.takeHome) return '';
  const r = set.ratios, B = C.BUCKETS, u = { needs: 0, wants: 0, uncat: 0 };
  y.months.forEach(m => { u.needs += m.used.needs; u.wants += m.used.wants; u.uncat += m.uncat; });
  const parts = [['NEEDS', u.needs, B.needs.color], ['WANTS', u.wants, B.wants.color], ['未分類', u.uncat, 'var(--uncat)'], ['先取り貯蓄', y.saved, B.savings.color]].filter(x => x[1] > 0);
  const out = parts.reduce((a, x) => a + x[1], 0), base = Math.max(y.takeHome, out), pc = v => v / base * 100;
  const rest = y.takeHome - out;
  return `<div class="ysplit"><span class="label">手取りの年計に対する使い道（線は目標の区切り：NEEDS ${r.needs}%／WANTS ${r.wants}%／SAVINGS ${r.savings}%）</span>
    <div class="ys-bar">${parts.map(([n, v, c]) => `<i style="width:${pc(v).toFixed(2)}%;background:${c}" title="${n}"></i>`).join('')}
      <b class="ys-t" style="left:${(r.needs * y.takeHome / base).toFixed(2)}%"></b><b class="ys-t" style="left:${((r.needs + r.wants) * y.takeHome / base).toFixed(2)}%"></b></div>
    <ul class="lg lg-row">${parts.map(([n, v, c]) => `<li><i style="background:${c}"></i><span class="lg-n">${n}</span><span class="lg-v num">${Math.round(v / y.takeHome * 100)}%</span></li>`).join('')}${rest > 0 ? `<li><i class="dn-empty" style="background:var(--soft)"></i><span class="lg-n">まだ使っていない</span><span class="lg-v num">${Math.round(rest / y.takeHome * 100)}%</span></li>` : ''}</ul></div>`;
}
// 月ごとの収支：1か月1行の横棒（支出＋貯蓄の内訳）と手取りの位置の線、右に残った額
function yearFlow(y) {
  const B = C.BUCKETS, ms = y.months.filter(m => m.takeHome || m.spend || m.saved);
  if (!ms.length) return '';
  const max = Math.max(1, ...ms.map(m => Math.max(m.takeHome, m.spend + m.saved)));
  const pc = v => (v / max * 100).toFixed(2);
  return `<div class="panel"><h2>月ごとの収支</h2>
    <p class="sub" style="margin:2px 0 8px">棒は出たお金（支出＋先取り貯蓄）、縦の線は手取り。右は手元に残った額です。</p>
    <div class="flow">${ms.map(m => { const rest = m.takeHome - m.spend - m.saved; return `<div class="fl-row"><span class="fl-m num">${+m.ym.slice(5)}月</span>
      <span class="fl-bar">${[[m.used.needs, B.needs.color], [m.used.wants, B.wants.color], [m.uncat, 'var(--uncat)'], [m.saved, B.savings.color]].filter(x => x[0] > 0).map(([v, c]) => `<i style="width:${pc(v)}%;background:${c}"></i>`).join('')}
        ${m.takeHome ? `<b class="fl-inc" style="left:${pc(m.takeHome)}%"></b>` : ''}</span>
      <span class="fl-v amt ${m.takeHome && rest < 0 ? 'neg' : ''}">${m.takeHome ? yen(rest) : '手取りなし'}</span></div>`; }).join('')}</div>
    <ul class="lg lg-row" style="margin-top:8px"><li><i style="background:${B.needs.color}"></i><span class="lg-n">NEEDS</span></li><li><i style="background:${B.wants.color}"></i><span class="lg-n">WANTS</span></li><li><i style="background:var(--uncat)"></i><span class="lg-n">未分類</span></li><li><i style="background:${B.savings.color}"></i><span class="lg-n">先取り貯蓄</span></li><li><i class="lg-line"></i><span class="lg-n">手取り</span></li></ul></div>`;
}
// カテゴリ別の年間合計：多い順の横棒（上位10と、その他）
function yearCats(y) {
  const B = C.BUCKETS;
  const all = Object.entries(y.catTotals).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!all.length) return '';
  const tot = all.reduce((a, x) => a + x[1], 0);
  let rows = all.slice(0, 10);
  if (all.length > 11) rows.push([`その他（${all.length - 10}項目）`, all.slice(10).reduce((a, x) => a + x[1], 0), true]); else rows = all;
  const max = rows.reduce((a, x) => Math.max(a, x[1]), 1);
  const col = (c, other) => { if (other) return 'var(--line)'; const b = c === 'ふるさと納税' ? 'special' : c === C.UNCAT ? null : C.bucketOf(c); return b ? B[b].color : 'var(--uncat)'; };
  return `<div class="panel"><h2>カテゴリ別の年間合計</h2>
    <p class="sub" style="margin:2px 0 8px">多い順。％は年間の支出合計（特別費を含む）${yen(tot)}に対する割合です。</p>
    <div class="rank">${rows.map(([c, v, other]) => `<div class="rk-row"><span class="rk-n">${esc(c)}</span><span class="rk-bar"><i style="width:${(v / max * 100).toFixed(1)}%;background:${col(c, other)}"></i></span><span class="rk-v"><b class="amt">${yen(v)}</b><small class="num">${Math.round(v / tot * 100)}%</small></span></div>`).join('')}</div></div>`;
}
function renderYear() {
  settledCache = C.settledIds(st);
  const y = C.yearStats(st, year, today()), set = st.settings();
  const mini = b => {
    const vals = y.months.map(m => m.takeHome ? (b === 'savings' ? m.saved : m.used[b]) / m.takeHome * 100 : null);
    const tgt = set.ratios[b], max = Math.max(tgt * 1.6, ...vals.filter(v => v != null), 1);
    return `<div class="panel env" style="--c:${C.BUCKETS[b].color}"><div class="head"><span><b>${C.BUCKETS[b].name}</b><span class="label">手取りに対する割合（月別）</span></span><span class="label">目標 ${tgt}%</span></div>
      <div class="mini">${vals.map((v, i) => `<div class="b${v != null && (b === 'savings' ? v < tgt : v > tgt) ? ' over' : ''}" style="height:${v == null ? 0 : Math.min(100, v / max * 100).toFixed(1)}%" title="${i + 1}月 ${v == null ? '手取りなし' : v.toFixed(1) + '%'}"></div>`).join('')}
      <div class="tgt" style="bottom:${(tgt / max * 100).toFixed(1)}%"><span>${tgt}%</span></div></div>
      <div class="mlabels">${y.months.map((_, i) => `<span>${i + 1}</span>`).join('')}</div>
      <p class="sub">${b === 'savings' ? '目標に届かなかった月' : '目標を超えた月'}は斜線。年間：${y.takeHome ? ((b === 'savings' ? y.saved : y.months.reduce((a, m) => a + m.used[b], 0)) / y.takeHome * 100).toFixed(1) + '%' : '—'}</p></div>`;
  };
  const rows = [];
  for (const b of ['needs', 'wants', 'special']) {
    const cs = b === 'special' ? [...C.catsOf(b), 'ふるさと納税'] : C.catsOf(b);
    for (const c of cs) { const v = y.months.map(m => m.cats[c] || 0); if (v.some(Boolean)) rows.push(`<tr><td>${esc(c)}</td>${v.map(x => `<td>${x ? nf.format(x) : ''}</td>`).join('')}<td><b>${nf.format(v.reduce((a, x) => a + x, 0))}</b></td></tr>`); }
    const sv = y.months.map(m => m.used[b]);
    rows.push(`<tr class="sub"><td>${C.BUCKETS[b].name} 計</td>${sv.map(x => `<td>${x ? nf.format(x) : ''}</td>`).join('')}<td>${nf.format(sv.reduce((a, x) => a + x, 0))}</td></tr>`);
  }
  const svv = y.months.map(m => m.saved);
  rows.push(`<tr class="sub"><td>先取り貯蓄</td>${svv.map(x => `<td>${x ? nf.format(x) : ''}</td>`).join('')}<td>${nf.format(y.saved)}</td></tr>`);
  const th = y.months.map(m => m.takeHome);
  const med = y.medical, onestop = y.furusato.filter(r => r.onestop).length;
  const cities = new Set(y.furusato.map(r => r.city)).size;
  // 見出しと月・年の切り替えは、カレンダーと年間の項目のかたまりごとに出す（並べ替えても、どの月・年を見ているか分かるように）
  const L = layoutOf('year');
  const heads = { cal: first => first ? `<div class="top"><h1>${st.isClosed(month) ? '🔒 ' : ''}収支カレンダー</h1>${monthNav(monthLabel(month), 'month')}</div>` : `<div class="top" style="margin-top:20px"><h2 style="font-size:21px">${st.isClosed(month) ? '🔒 ' : ''}収支カレンダー</h2>${monthNav(monthLabel(month), 'month')}</div>`,
    year: first => first ? `<div class="top"><h1>年間の推移</h1>${monthNav(year + '年', 'year')}</div>` : `<div class="top" style="margin-top:20px"><h2 style="font-size:21px">年間の推移</h2>${monthNav(year + '年', 'year')}</div>` };
  $('#v-year').innerHTML = laid('year', {
    cal: `<div class="panel cal" id="y-cal">${calendarHtml()}</div>`,
    ysum: `<div class="panel"><div class="grid2"><div><span class="label">手取りの年計</span><div class="amt" style="font-size:22px;font-weight:700">${yen(y.takeHome)}</div></div>
      <div><span class="label">貯蓄率（目標 ${set.ratios.savings}%）</span><div class="amt ${y.takeHome && y.savingRate * 100 < set.ratios.savings ? 'neg' : ''}" style="font-size:22px;font-weight:700">${y.takeHome ? (y.savingRate * 100).toFixed(1) + '%' : '—'}</div></div></div>${yearSplit(y, set)}</div>
    ${(() => { const miss = y.months.filter(m => !m.takeHome && m.spend > 0).map(m => +m.ym.slice(5)); return miss.length ? `<p class="note warn">手取り（給与）が未入力の月があります（${miss.map(n => n + '月').join('・')}）。割合のグラフは手取りをもとに計算するので、収入を記録すると表示されます。</p>` : ''; })()}`,
    flow: yearFlow(y),
    ratio: ['needs', 'wants', 'savings'].filter(b => L.sub('ratio', b)).map(mini).join(''),
    ycats: yearCats(y),
    report: reportPanel(year, year === nowYm().slice(0, 4) ? nowYm() : year + '-12'),
    medical: `<div class="panel"><h2>医療費控除の目安</h2>
      <div class="row" style="margin-top:6px"><span>${year}年の医療費</span><b class="amt" style="font-size:22px">${yen(med)}</b></div>
      <div class="meter" style="--c:var(--needs)"><i style="width:${Math.min(100, med / 1000).toFixed(1)}%;background:var(--needs)"></i></div>
      <p class="msg">${med >= 100000 ? `10万円を ${yen(med - 100000)} 超えています。医療費控除の対象になる可能性があります。` : `10万円まで あと ${yen(100000 - med)}`}</p>
      <p class="sub">総所得が200万円未満の人は「所得の5%」が基準です。保険金などで補てんされた額は差し引きます。最終判断は確定申告の手引きで確認してください。</p></div>`,
    furusato: `<div class="panel"><h2>ふるさと納税</h2>
      <div class="row" style="margin-top:6px"><span>${year}年の寄付 ${y.furusato.length}件・${cities}自治体</span><b class="amt" style="font-size:22px">${yen(y.furusatoTotal)}</b></div>
      ${y.furusato.length ? `<div class="listwrap" style="margin-top:8px">${y.furusato.map(txRow).join('')}</div>` : ''}
      <div class="dots" role="img" aria-label="寄付先 ${cities}自治体（ワンストップ特例は5自治体まで）">${Array.from({ length: Math.max(5, cities) }, (_, i) => `<i class="${i < cities ? (cities > 5 ? 'on over' : 'on') : ''}"></i>`).join('')}<span class="sub">寄付先 ${cities}／5自治体（ワンストップ特例の上限）</span></div>
      <p class="sub">ワンストップ特例の申請：${onestop}件。${cities > 5 ? '寄付先が6自治体以上なので、ワンストップ特例は使えず確定申告が必要です。' : 'ワンストップ特例は寄付先5自治体以内が条件です。'}</p>
      <button data-act="furusato" class="wide">＋ ふるさと納税を記録</button></div>`,
    special: `<div class="panel"><h2>特別費</h2><p class="num">年間予算 ${y.special.budget ? yen(y.special.budget) : '未設定'} ／ 使った額 ${yen(y.special.spent)} ／ ボーナスからの財源 ${yen(y.special.bonus)}</p></div>`,
    table: `<div class="panel"><h2 style="margin-bottom:8px">カテゴリ別・月別（円）</h2>
      <div class="scroll"><table><thead><tr><th>カテゴリ</th>${y.months.map((_, i) => `<th>${i + 1}月</th>`).join('')}<th>年計</th></tr></thead>
      <tbody><tr><td>手取り</td>${th.map(x => `<td>${x ? nf.format(x) : ''}</td>`).join('')}<td><b>${nf.format(y.takeHome)}</b></td></tr>${rows.join('')}</tbody></table></div></div>`,
  }, { head: (id, prev, first) => { const g = id === 'cal' ? 'cal' : 'year'; return prev && (prev === 'cal' ? 'cal' : 'year') === g ? '' : heads[g](first); } });
  requestAnimationFrame(fitCal);
  requestAnimationFrame(yearTableEnd);
}
const yearTableEnd = () => { const sc = $('#v-year .scroll'); if (sc) sc.scrollLeft = sc.scrollWidth; };
$('#v-year').addEventListener('click', e => {
  if (e.target.closest('[data-act=furusato]')) return openFurusato(null, { date: today() });
  const d = e.target.closest('[data-day]'); if (!d) return;
  calSel = d.dataset.day; $('#y-cal').innerHTML = calendarHtml(); fitCal();
  $(`#y-cal [data-day="${calSel}"]`)?.focus({ preventScroll: true });
  // 記録が下のタブに隠れるときだけ、はじめの1〜2件が見える所まで送る
  const tx = $$('#y-cal .cl-day .tx'); (tx[1] || tx[0] || $('#y-cal .cl-day'))?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

/* ======================= 節約プラン ======================= */
const ymShort = ym => (ym.slice(0, 4) === nowYm().slice(0, 4) ? '' : ym.slice(0, 4) + '年') + `${+ym.slice(5)}月`;
// 数字以外の「どう見直すか」の一言。金額の見込みは、契約の中身を見ないと分からないので書かない
const REVIEW = { 住居: '更新や借り換えのときに見直せます', 携帯: '使っているデータ量と料金プランが合っているか', ネット: '携帯とのセット割引や、使っていない有料の追加がないか',
  保険: '保障が重なっていないか、今の暮らしに合っているか', 電気: '季節で変わります。契約の種類が合っているか', ガス: '季節で変わります。契約の種類が合っているか', 水道: '季節や使い方で変わります',
  交通: '定期券や回数の割引が使えるか', 習い事: '続けたいものかどうか、2人で確かめる', お小遣い: '2人で決めた額です。変えるときは2人で相談を' };
function planLink() {
  const p = C.savingPlan(st, today(), local.planGoal);
  const t = !p.n || p.state === 'wait' ? '1か月分の記録がたまると出せます'
    : p.why === 'over' ? `目標（5:2:3）に収めるには、月 ${yen(p.rec)} の節約`
    : p.why === 'wants' ? `WANTSを目標に収めるには、月 ${yen(p.rec)} の節約`
    : p.cmp ? '支出は目標の範囲内です。減らせる所を見る' : 'どこを、いくら減らせそうか';
  return `<a class="planlink" href="#plan"><span><b>節約プラン</b><small>${esc(t)}</small></span><i aria-hidden="true">›</i></a>`;
}
function planItem(x, p) {
  const w = x.avg ? x.target / x.avg * 100 : 0, B = C.BUCKETS[x.bucket], hints = [];
  const often = x.cnt / p.n;
  if (x.cut && x.cnt) hints.push(`${often >= 1 ? `月に約${Math.round(often)}回` : `${p.n}か月で${x.cnt}回`}・1回 約${yen(Math.round(x.per / 100) * 100)} → 約${yen(Math.round(x.per * x.target / x.avg / 100) * 100)} にすると届きます`);
  if (x.cut && p.n > 1) hints.push(x.zero ? `${x.zero}か月は、この項目の支出がありませんでした` : x.min <= x.target ? `${ymShort(x.minYm)}は ${yen(x.min)} でした（できたことのある額です）` : `いちばん少ない${ymShort(x.minYm)}でも ${yen(x.min)}。これまでより低い目安です`);
  if (x.cut && x.store && x.store.avg >= x.avg * .3) hints.push(often >= 1 ? `多いお店：${x.store.name}（月 約${yen(Math.round(x.store.avg / 100) * 100)}）` : `おもな支出：${x.store.name}`);
  const left = x.target - x.now;
  return `<li class="pl-item" style="--c:${B.color}">
    <div class="pl-head"><span><b>${esc(x.cat)}</b><span class="chip" style="--c:${B.color}">${B.name}</span></span><b class="amt pl-cut">${x.cut ? `月 −${yen(x.cut)}` : '今のまま'}</b></div>
    <div class="pl-now num">いま 月 約${yen(x.avg)}${x.cut ? ` → <b>目安 ${yen(x.target)}</b>` : ''}</div>
    ${x.cut ? `<div class="pl-bar" role="img" aria-label="${esc(x.cat)}：${yen(x.avg)}から${yen(x.target)}へ"><i style="width:${w.toFixed(1)}%"></i><i class="cut" style="width:${(100 - w).toFixed(1)}%"></i></div>` : ''}
    ${hints.length ? `<ul class="pl-hint">${hints.map(h => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
    ${x.cut && p.showNow ? `<p class="pl-this num">${+p.current.slice(5)}月はここまで ${yen(x.now)}（${left >= 0 ? `目安まで あと${yen(left)}` : `目安を ${yen(-left)} 超えています`}）</p>` : ''}</li>`;
}
function renderPlan() {
  const p = C.savingPlan(st, today(), local.planGoal), set = st.settings();
  const top = `<div class="top"><h1>節約プラン</h1><a class="btn ghost" href="#home">ホームに戻る</a></div>`;
  if (!p.n || p.state === 'wait') {
    $('#v-plan').innerHTML = `${top}<div class="panel"><h2>もう少し記録がたまると出せます</h2>
      <p>${p.n ? `${monthLabel(p.current)}の途中までの記録しかないため、1か月の支出がまだ分かりません。今月の20日を過ぎると仮のプランを、来月からは1か月分をもとにしたプランを出します。` : '買い物を記録すると、支出の合計をもとに、どこをいくら減らせそうかをここに出します。'}</p>
      <div class="actions"><a class="btn primary" href="#input">記録する</a></div></div>`;
    return;
  }
  const run = p.months.every((ym, i) => !i || ym === C.addMonths(p.months[i - 1], 1));   // 続いた月なら「6月〜11月」
  const span = p.n > 2 && run ? `${ymShort(p.months[0])}〜${ymShort(p.months[p.n - 1])}` : p.months.map(ymShort).join('・');
  const parts = [['食費・日用品', p.dayNeeds, 'var(--needs)'], ['外食・趣味など', p.dayWants, 'var(--wants)'], ['決まって出るお金など', p.otherTotal, 'color-mix(in srgb, var(--needs) 72%, var(--panel))'], ['未分類', p.uncat, 'var(--uncat)'], ['特別費', p.special, 'var(--special)']].filter(x => x[1] > 0);
  const base = parts.reduce((a, x) => a + x[1], 0);
  const warn = p.state === 'current' ? `${ymShort(p.current)}${+today().slice(8)}日までの記録だけで出した、仮のプランです。来月になると、1か月分をもとに計算し直します。`
    : p.state === 'partial' ? `${span}の途中から始まった記録だけで計算しています。月がたつほど、実際に近いプランになります。`
    : p.n < 3 ? `まだ${p.n}か月分の記録です。月がたつほど、実際に近いプランになります。` : '';
  const c = p.cmp, lim = set.ratios.needs + set.ratios.wants;
  const avgOut = `${p.special ? '特別費を除いた' : ''}${p.n === 1 ? `${ymShort(p.months[0])}の支出は` : c && c.months < p.n ? '手取りを記録した月の支出は 平均' : '毎月の支出は 平均'} ${c ? yen(c.spend) : ''}`;
  const judge = !c ? '手取りが記録されていないので、5:2:3の目標とはくらべていません。収入を記録すると、目標に合わせた金額も出ます。'
    : p.why === 'over' ? `${avgOut}。目標（手取りの${lim}%）の ${yen(c.limit)} を、<b>月 ${yen(c.over)} 超えています</b>。`
    : p.why === 'wants' ? `支出の合計は目標（手取りの${lim}%）の範囲内です。ただしWANTSは、目標を<b>月 ${yen(c.wantsOver)} 超えています</b>。`
    : `${avgOut}。目標（手取りの${lim}%）の ${yen(c.limit)} の<b>範囲内です</b>。`;
  const opts = [...(p.rec ? [['rec', `目標に合わせる ${yen(p.rec)}`]] : []), ...p.goals.filter(g => g !== p.rec).map(g => [String(g), yen(g)])];
  const sel = p.goal === p.rec ? 'rec' : String(p.goal);
  const on = p.items.filter(x => x.cut), off = p.items.filter(x => !x.cut);
  $('#v-plan').innerHTML = `${top}
    ${warn ? `<p class="note warn" style="margin:0 0 12px">${esc(warn)}</p>` : ''}
    <div class="panel"><span class="label">支出の総計（${esc(span)}${p.n > 1 ? `の${p.n}か月` : ''}）</span>
      <div class="big num">${yen(p.total)}</div>
      ${p.n > 1 ? `<p class="sub num" style="margin:4px 0 0">1か月あたり ${yen(p.total / p.n)}</p>` : ''}
      <div class="ys-bar" role="img" aria-label="${parts.map(([n, v]) => `${n} ${yen(v)}`).join('、')}">${parts.map(([, v, col]) => `<i style="width:${(v / base * 100).toFixed(2)}%;background:${col}"></i>`).join('')}</div>
      ${legend(parts.map(([n, v, col]) => ({ n, v, c: col })), base)}
      <p class="pl-judge">${judge}</p></div>
    <div class="panel"><h2>月にいくら減らしますか</h2>
      <div style="margin-top:10px">${seg('goal', sel, opts)}</div>
      ${p.cut ? `<div class="pl-res"><span class="label">このプランどおりなら</span><div><span class="num">月</span> <b class="amt">${yen(p.cut)}</b></div><div><span class="num">1年で</span> <b class="amt">${yen(p.cut * 12)}</b></div></div>` : ''}
      ${p.short > 0 ? `<p class="note warn">日々の買い物から減らすのは、月 ${yen(p.max)} までにしています。残りの ${yen(p.short)} は、${p.fixed.length ? '下の「決まって出るお金」' : '家賃や保険など、決まって出るお金'}の見直しで考えてください。</p>` : ''}</div>
    ${on.length ? `<div class="panel"><h2>どこを、いくら減らすか</h2><ul class="pl">${on.map(x => planItem(x, p)).join('')}</ul></div>` : ''}
    ${off.length ? `<p class="sub" style="margin:0 4px 12px">今のままでよい項目：${off.map(x => `${esc(x.cat)}（月 約${yen(x.avg)}）`).join('、')}</p>` : ''}
    ${p.fixed.length ? `<div class="panel"><h2>決まって出るお金</h2><p class="sub" style="margin:4px 0 6px">一度見直すと、下がった分が毎月続きます。いくら下がるかは契約しだいなので、上のプランには入れていません。</p>
      <ul class="pl-fix">${p.fixed.map(x => `<li><span><b>${esc(x.cat)}</b><small>${esc(REVIEW[x.cat] || '毎月の契約なら、いまも使っているか')}</small></span><span class="amt"><b>月 約${yen(x.avg)}</b><small>1年で 約${yen(x.avg * 12)}</small></span></li>`).join('')}</ul></div>` : ''}
    <div class="panel"><h2>計算のしかた</h2><ul class="pl-how">
      <li>2人の記録だけをもとにした目安です。${p.n > 1 ? `${esc(span)}の平均から出しています。` : ''}</li>
      <li>楽しみのお金（WANTS）から先に減らします。1つの項目で減らすのは、WANTSは2割、食費と日用品は1割までです。</li>
      <li>先取り貯蓄と清算は、支出に数えていません。</li>
      ${p.special ? '<li>特別費は年間予算で見るお金なので、毎月の節約には入れていません。</li>' : ''}
      ${p.keep > 0 ? '<li>医療費は、減らす対象にしていません。</li>' : ''}
      ${p.uncat > 0 ? `<li>未分類の ${yen(p.uncat)} は、分類するとプランに入ります。</li>` : ''}</ul></div>`;
}
$('#v-plan').addEventListener('segchange', () => {
  const v = segVal($('#v-plan'), 'goal'), y = window.scrollY;
  local.planGoal = v === 'rec' ? 'rec' : Number(v); saveLocal(); renderPlan(); window.scrollTo(0, y);
});

/* ======================= 設定 ======================= */
const FREQ = { monthly: '毎月', odd: '隔月（奇数月）', even: '隔月（偶数月）' };
function renderSettings() {
  const s = st.settings(), y = nowYm().slice(0, 4);
  const fixed = st.all('fixed').sort((a, b) => (a.day || 0) - (b.day || 0));
  const tpls = st.all('tpl');
  $('#v-settings').innerHTML = `<div class="top"><h1>設定</h1></div>
  ${laid('settings', {
    basic: `<form class="panel" id="s-basic" novalidate><h2 style="margin-bottom:10px">基本</h2>
    <div class="grid2"><label class="field"><span class="label">夫の呼び名</span><input id="s-na" value="${esc(s.names.a)}"></label><label class="field"><span class="label">妻の呼び名</span><input id="s-nb" value="${esc(s.names.b)}"></label></div>
    <span class="label">手取りの配分（合計100%）</span>
    <div class="grid3"><label class="field"><span class="label">NEEDS %</span><input class="n" id="s-rn" inputmode="numeric" value="${s.ratios.needs}"></label>
      <label class="field"><span class="label">WANTS %</span><input class="n" id="s-rw" inputmode="numeric" value="${s.ratios.wants}"></label>
      <label class="field"><span class="label">SAVINGS %</span><input class="n" id="s-rs" inputmode="numeric" value="${s.ratios.savings}"></label></div>
    <label class="field"><span class="label">${y}年の特別費 年間予算（円）</span><input class="n" id="s-sp" inputmode="numeric" value="${s.specialBudget[y] || ''}" placeholder="例：300000"></label>
    <p class="err" id="s-err"></p><button class="primary wide" type="submit">保存</button></form>`,
    fixed: `<div class="panel"><div class="row"><h2>固定費（毎月自動で計上）</h2><button data-act="addfixed">＋ 追加</button></div>
    <p class="sub">金額を変えると、まだ計上していない月から反映されます。計上済みの月は一覧から直接直せます。</p>
    <div class="flist">${fixed.length ? fixed.map(f => `<button class="tx" data-fixed="${esc(f.id)}"><span class="t">${f.active ? '' : '（停止中）'}${esc(f.name)}</span><span class="m"><span class="chip" style="--c:${catColor(f.cat)}">${esc(f.cat)}</span>${esc(FREQ[f.freq] || '毎月')}・${f.day || 1}日・${esc(pname(f.payer))}</span><span class="amt">${f.amount ? yen(f.amount) : '未設定'}</span></button>`).join('') : '<div class="empty">家賃・保険・ネット・携帯・お小遣いなどを登録してください</div>'}</div></div>`,
    tpl: `<div class="panel"><h2>よく使う店・品目（テンプレート）</h2>
    <p class="sub">支出の詳細画面の「テンプレートに登録」で追加できます。よく使う組み合わせは自動でも候補に出ます。</p>
    ${tpls.length ? tpls.map(t => `<div class="row" style="border-bottom:1px solid var(--line);padding:6px 0"><span>★ ${esc(t.label || t.store)}・${esc(t.cat)}${t.amount ? ` ${yen(t.amount)}` : ''}</span><button class="danger" style="min-height:36px" data-deltpl="${esc(t.id)}">削除</button></div>`).join('') : '<p class="sub">まだありません</p>'}</div>`,
    ...syncPanels(),
    ai: `<div class="panel"><h2>レシートの読み取り</h2>
    ${seg('ai', local.aiMode, [['ai', 'AIで読み取る（おすすめ）'], ['ocr', '端末内OCRのみ']])}
    <p class="sub">${inClaude ? 'AI：画像をClaudeに送って読み取ります。品目ごとのカテゴリも推定します。使えないときは自動で端末内OCRに切り替えます。' : `AI：このスマホの持ち主のAPIキーで、画像を ${PROVIDERS[provider()].name} に送って読み取ります。品目ごとのカテゴリも推定します。失敗したときは自動で端末内OCRに切り替えます。`}<br>端末内OCR：画像を外部に送りません。精度は下がり、カテゴリは簡易推定です。</p>
    ${inClaude ? '' : (() => { const pv = provider(), P = PROVIDERS[pv], k = keyOf(pv), own = local.owner || (local.payer === 'b' ? 'b' : 'a'); return `<div style="border-top:1px solid var(--line);margin-top:10px;padding-top:10px">
      <p class="sub" style="margin:0 0 6px">AIの読み取りは、このスマホを使う人（${esc(pname(own))}）のアカウントで行います。使う人は上の「このスマホ」で変えられます。</p>
      <span class="label" style="display:block;margin-top:8px">読み取りに使うAI</span>${seg('prov', pv, Object.entries(PROVIDERS).map(([k2, v]) => [k2, v.name]))}
      <p class="sub" style="margin:6px 0 10px">${Object.entries(PROVIDERS).map(([k2, v]) => `${v.name.replace(/（.*/, '')}：${keyOf(k2) ? '設定済み' : '未設定'}`).join(' ／ ')}</p>
      <label class="field"><span class="label">${esc(pname(own))}の ${esc(P.name)} APIキー（このスマホにだけ保存。同期ファイルには入りません）</span>
        <input id="k-key" type="password" autocomplete="off" placeholder="${k ? '保存済み：…' + esc(k.slice(-4)) : P.keyHint}"></label>
      <label class="field"><span class="label">読み取りの精度</span><select id="k-model">${Object.entries(P.models).map(([m, v]) => `<option value="${m}"${m === modelOf(pv) ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <div class="actions"><button type="button" data-act="key-save" class="primary">保存して接続テスト</button>${k ? '<button type="button" class="danger" data-act="key-del">このキーを消す</button>' : ''}</div>
      <p class="note" id="k-msg">${k ? `${esc(P.name)}のキーは保存済みです。` : 'キーがないときは、端末内OCRで読み取ります。'}</p>
      ${pv === 'gemini' ? `<p class="sub"><b>無料で使うには：</b>Googleアカウントで <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio のAPIキーのページ</a> を開き「APIキーを作成」→ キーの詳細で「キーをコピー」を押し（一覧に見える短い表示ではなく）、出てきたキー（AQ.…）を上に貼り付け、「保存して接続テスト」を押します。支払いの登録は要りません。<br>無料枠の注意：1日に読める枚数に上限があり（Gemini 3.8 Flashで20枚ほど）、送ったレシートの画像はGoogleのサービス改善に使われることがあります。気になる場合や上限を増やしたい場合は、AI Studioで課金を有効にしてください。</p>` : `<p class="sub">Claudeは、claude.aiのサブスク（Pro・Max）とは別に、Claude Consoleで前払いのクレジットとAPIキーが必要です（1枚あたり数円）。費用をかけたくないときは、上で「Gemini」を選ぶと無料のキーで使えます。</p>`}</div>`; })()}</div>`,
    import: `<div class="panel"><h2>カード・銀行の明細を取り込む</h2><p class="sub">カード会社や銀行のサイトからダウンロードした明細CSVを読み込み、支出として自動で計上します。</p><button class="wide" data-act="import">明細CSVを取り込む</button></div>`,
    report: reportPanel(y, nowYm()),
    csv: `<div class="panel"><h2>CSVで書き出す（データの受け渡し用）</h2>
    <label class="field"><span class="label">対象の年</span><input class="n" id="x-year" inputmode="numeric" value="${y}"></label>
    <div class="actions"><button data-act="csv-rec">記録の一覧</button><button data-act="csv-year">年間集計（カテゴリ×月）</button></div>
    <textarea id="x-out" rows="4" hidden readonly></textarea></div>`,
    wipe: `<div class="panel"><h2>データ</h2><p class="sub">このスマホの記録と設定をすべて削除します。ペアリングとロックはそのまま残ります。</p>
    <button class="danger" data-act="wipe">この端末のデータをすべて削除</button></div>`,
    look: lookPanel(),
  })}`;
}
$('#v-settings').addEventListener('segchange', e => {
  const name = e.target.dataset.seg, v = segVal($('#v-settings'), name);
  if (name === 'ai' && v) { local.aiMode = v; saveLocal(); }
  if (name === 'owner' && v) { local.owner = v; local.payer = v; st.who = v; saveLocal(); renderSettings(); }
  if (name === 'kind' && v) { local.kind = v; saveLocal(); renderSettings(); }
  if (name === 'size' && v) { local.size = v; document.documentElement.dataset.size = v; saveLocal(); }
  if (name === 'prov' && v) { local.provider = v; saveLocal(); renderSettings(); }
});
$('#v-settings').addEventListener('change', e => { if (e.target.id === 'k-model') { local[PROVIDERS[provider()].modelName] = e.target.value; saveLocal(); } });
$('#v-settings').addEventListener('submit', e => {
  e.preventDefault();
  const rn = +$('#s-rn').value, rw = +$('#s-rw').value, rs = +$('#s-rs').value, sp = parseYen($('#s-sp').value);
  if ([rn, rw, rs].some(v => !Number.isFinite(v) || v < 0) || rn + rw + rs !== 100) return $('#s-err').textContent = '配分は合計100%になるように入れてください';
  if (Number.isNaN(sp)) return $('#s-err').textContent = '年間予算は数字で入れてください';
  const s = st.settings(), y = nowYm().slice(0, 4);
  st.saveSettings({ names: { a: $('#s-na').value.trim() || 'ひで', b: $('#s-nb').value.trim() || 'まいか' }, ratios: { needs: rn, wants: rw, savings: rs }, specialBudget: { ...s.specialBudget, [y]: sp || 0 } });
  toast('保存しました'); renderSettings();
});
async function download(filename, text, mime) {
  const blob = text instanceof Blob ? text : new Blob([text], { type: mime });
  const d = await cap('downloads');
  if (d) { try { await d.save({ filename, data: blob }); return true; } catch (e) { /* 拒否されたら下で表示 */ } }
  if (inClaude) return false;
  // 自分たちで置いた版：iPhoneの共有シート（AirDrop・LINE・ファイルに保存）
  try {
    const file = new File([blob], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return true; }
  } catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
  try {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); return true;
  } catch (e) { return false; }
}
async function exportReport(fmt, y, ym, btn) {
  if (!window.Report) return toast('書き出し機能を読み込めませんでした');
  const old = btn ? btn.textContent : ''; if (btn) { btn.disabled = true; btn.textContent = '作成中…'; }
  try {
    const isX = fmt === 'xlsx';
    const blob = isX ? window.Report.buildXlsx(st, y, ym, today()) : await window.Report.buildPdf(st, y, ym, today());
    const name = `家計簿レポート_${y}年_${+ym.slice(5)}月.${isX ? 'xlsx' : 'pdf'}`;
    const r = await download(name, blob, blob.type);
    if (r === 'cancel') return;
    if (r) toast(`${name} を書き出しました`);
    else toast('このブラウザでは保存できませんでした');
  } catch (e) { console.error(e); toast('レポートを作れませんでした'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
}
const reportPanel = (y, ym) => `<div class="panel" id="rp"><h2>レポートを書き出す</h2>
  <p class="sub" style="margin:4px 0 8px">年間収支・月間収支・分析結果をまとめて出力します。Excelは5枚のシート（年間収支／月間収支／分析／カテゴリ×月／記録一覧）、PDFは3ページ（グラフつき）です。</p>
  <div class="grid2"><label class="field"><span class="label">年</span><input class="n" id="rp-y" inputmode="numeric" value="${esc(y)}"></label>
    <label class="field"><span class="label">月間収支の月</span><select id="rp-m">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}"${i + 1 === +ym.slice(5) ? ' selected' : ''}>${i + 1}月</option>`).join('')}</select></label></div>
  <div class="export"><button data-act="rp-xlsx">Excelで書き出す</button><button data-act="rp-pdf">PDFで書き出す</button></div></div>`;
async function onReport(e) {
  const b = e.target.closest('[data-act^="rp-"]'); if (!b) return;
  const root = b.closest('#rp'), y = String($('#rp-y', root).value).trim(), m = +$('#rp-m', root).value;
  if (!/^\d{4}$/.test(y)) return toast('年を4桁で入れてください');
  exportReport(b.dataset.act === 'rp-xlsx' ? 'xlsx' : 'pdf', y, `${y}-${String(m).padStart(2, '0')}`, b);
}
document.addEventListener('click', onReport);
$('#v-settings').addEventListener('click', async e => {
  const f = e.target.closest('[data-fixed]'); if (f) return openFixed(st.get(f.dataset.fixed));
  const dt = e.target.closest('[data-deltpl]'); if (dt) { st.del(dt.dataset.deltpl); renderSettings(); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'addfixed') openFixed(null);
  if (a === 'import') openImport();
  if (a === 'key-save') {
    const pv = provider(), P = PROVIDERS[pv];
    const k = $('#k-key').value.replace(/\s+/g, ''); local[P.modelName] = $('#k-model').value;
    if (k && !P.keyRe.test(k)) { $('#k-msg').textContent = `キーの形が違います。${P.keyHint}を貼り付けてください。`; return; }
    const old = local[P.keyName]; if (k) local[P.keyName] = k;
    if (!local[P.keyName]) { saveLocal(); $('#k-msg').textContent = 'キーを貼り付けてください。'; return; }
    $('#k-msg').textContent = '接続を確認しています…';
    try { await callAI(pv, [], 'OKとだけ返してください。', 10); saveLocal(); $('#k-key').value = ''; $('#k-msg').textContent = `接続できました。レシートは ${P.models[modelOf(pv)]} で読み取ります。`; }
    catch (err) {
      const why = { bad_key: 'キーが正しくありません', no_credit: '残高や利用枠が足りません（課金の設定を確認してください）', offline: '通信できませんでした', busy: 'AIが混み合っています（キーは保存しました）', rate_limited: '回数の上限に達しています（キーは保存しました）' }[err?.code] || 'エラーが起きました';
      if (err?.code === 'busy' || err?.code === 'rate_limited') saveLocal(); else local[P.keyName] = old;
      $('#k-msg').textContent = why + (err?.message ? `（詳細：${err.message}${navigator.onLine === false ? '／この端末はオフライン' : ''}）` : '') + '。';
    }
  }
  if (a === 'key-del' && await confirmBox(`このスマホから ${PROVIDERS[provider()].name} のAPIキーを消します。`, '消す')) { local[PROVIDERS[provider()].keyName] = ''; saveLocal(); renderSettings(); }
  if (a === 'csv-rec' || a === 'csv-year') {
    const y = String($('#x-year').value).trim();
    if (!/^\d{4}$/.test(y)) return toast('年を4桁で入れてください');
    const text = a === 'csv-rec' ? C.recordsCsv(st, y) : C.yearCsv(st, y);
    const name = a === 'csv-rec' ? `家計簿_記録_${y}.csv` : `家計簿_年間集計_${y}.csv`;
    const r = await download(name, text, 'text/csv');
    if (r === 'cancel') return;
    if (r) toast(`${name} を書き出しました`);
    else { const o = $('#x-out'); o.hidden = false; o.value = text.replace(/^﻿/, ''); o.select(); toast('保存できなかったので、下の欄に表示しました'); }
  }
  if (a === 'wipe' && await confirmBox('この端末の記録・設定をすべて削除します。相手の端末のデータは消えません。元に戻せません。', 'すべて削除', false, true)) {
    st.recs = {}; st.save(); IDB.clear(); local.conflicts = {}; local.sync = null; resetPeers(); if (local.cloudSync) { local.cloudSync.lastSeq = 0; saveLocal(); }
    st.put({ ...st.settings(), startYm: nowYm(), id: 'settings', kind: 'settings' }, { auto: true }); toast(cloudOn() ? 'この端末の記録を削除しました。クラウドの家計簿はそのままなので、同期すると戻ります' : '削除しました'); renderSettings();
  }
});

/* ======================= データ同期（世帯＝ペアリングした端末どうし） =======================
   ブラウザ（PWA）は、同じWi-Fiの相手を自動で見つけたり、直接つないだりできない。
   そのため、世帯の鍵で暗号化した「同期メッセージ」を LINE・AirDrop・ファイルで運び、受け取った側で自動統合する。
   端末は何台でも（例：ひでのスマホ・まいかのスマホ・ひでのPC）。どの端末に何を送ったかは、相手ごとに覚える。 */
const SHARE_MAX = 9000;   // LINEの1メッセージは10,000文字まで。超えるときはファイルで送る
if (!local.conflicts || typeof local.conflicts !== 'object') local.conflicts = {};
const ownerOf = () => local.owner || (local.payer === 'b' ? 'b' : 'a');
const ownerName = () => pname(ownerOf());
st.device = local.device; st.who = ownerOf();
const isDesktop = !/iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
if (!local.kind) local.kind = isDesktop ? 'PC' : 'スマホ';
const myName = () => `${ownerName()}の${local.kind}`;
const md = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
const dt = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

// 以前の「2台だけのペアリング」から、世帯の形に引き継ぐ
(function migrate() {
  if (local.pair && !local.hh) {
    const p = local.pair;
    local.hh = { key: p.key, tag: p.tag, at: p.at || Date.now(), members: {} };
    local.peers = {};
    if (p.partner) {
      local.hh.members[p.partner] = { name: p.partnerName ? `${p.partnerName}のスマホ` : '相手の端末', at: p.at || Date.now() };
      local.peers[p.partner] = { sentUpto: local.sentUpto || 0, got: local.got || {}, recvAt: (local.recvFrom || {})[p.partner] || 0, lastSync: local.lastSync || 0 };
    }
    if (p.invite && p.pin && !p.partner) local.legacyInvite = { invite: p.invite, pin: p.pin };
    delete local.pair; delete local.sentUpto; delete local.got; delete local.recvFrom;
  }
  if (!local.peers || typeof local.peers !== 'object') local.peers = {};
  if (!local.blocked || typeof local.blocked !== 'object') local.blocked = {};
  saveLocal();
})();
const hh = () => local.hh || null;
const members = () => Object.entries((hh() && hh().members) || {}).filter(([id]) => !local.blocked[id]).map(([id, m]) => ({ id, ...m }));
const peer = id => (local.peers[id] = local.peers[id] || { sentUpto: 0, got: {}, recvAt: 0, lastSync: 0 });
const unsyncedFor = id => C.changedSince(st, peer(id).sentUpto || 0, peer(id).got).length;
const lastSyncAll = () => Math.max(0, ...members().map(m => peer(m.id).lastSync || 0));
const conflictCount = () => Object.keys(local.conflicts).length;
function resetPeers() { for (const id of Object.keys(local.peers)) local.peers[id] = { ...local.peers[id], sentUpto: 0, got: {} }; if (local.cloudSync) local.cloudSync = { ...local.cloudSync, sentUpto: 0, got: {} }; saveLocal(); }

// 同期の状態（ホームと設定に表示）
function setSync(state, msg, fix, n) {
  local.sync = { state, msg: msg || '', fix: fix || '', n: n ?? null, at: Date.now() };
  saveLocal();
  const c = $('#sync-card'); if (c) c.outerHTML = syncCard();
}
const STATE_JP = { sending: '送信中…', waiting: '相手の受け取り待ち', receiving: '取り込み中…', ok: 'そろっています', fail: 'うまくいきませんでした' };
const ICO = {
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6"/></svg>',
  recv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6"/></svg>',
};
// ホームの「データ共有」：何をすればいいかが一目でわかるように、状態を文章で出し、ボタンは「送る」「受け取る」の2つだけ
function syncCard() {
  const ms = members(), s = local.sync || {}, cf = conflictCount();
  if (cloudOn()) {
    const k = local.cloudState || {}, pend = cloudPending(), last = cs().lastOk;
    const badge = k.state === 'fail' ? ['fail', 'うまくいきませんでした'] : k.state === 'offline' ? ['waiting', 'オフライン'] : k.state === 'syncing' ? ['todo', '同期中…'] : ['ok', '自動で共有中'];
    const devs = st.all('device').filter(d => d.device !== local.device).map(d => d.name);
    return `<div class="panel sync-card" id="sync-card">
      <div class="sc-head"><b>データ共有</b><span class="sync-st ${badge[0]}">${esc(badge[1])}</span></div>
      <p class="sc-line">${devs.length ? `${esc(devs.join('・'))}と自動で共有しています。` : 'クラウドで自動共有しています。'}<br><span class="label">最終同期：${last ? dt(last) : 'まだ'}${pend ? `・未送信 ${pend}件` : ''}</span></p>
      ${keepLine()}
      ${k.state === 'fail' || k.state === 'offline' ? `<p class="sc-msg ${k.state === 'fail' ? 'fail' : 'waiting'}">${esc(k.msg || '')}${k.fix ? `<br><b>対処：</b>${esc(k.fix)}` : ''}</p>` : ''}
      <button class="wide" style="margin-top:8px" data-act="cloud-now">今すぐ同期</button>
      ${cf ? `<div class="banner red" style="margin:8px 0 0">2人が別々に直した記録が ${cf} 件あります。どちらを残すか選んでください。<br><button data-act="conflicts">選ぶ</button></div>` : ''}</div>`;
  }
  if (!hh() || (!ms.length && !local.invite)) return `<div class="panel sync-card" id="sync-card">
    <div class="sc-head"><b>データ共有</b></div>
    <p class="sc-line">ひでとまいかのスマホやPCで、同じ家計簿を見られるようにします。家族がもう使っているなら、<b>8桁の参加コード</b>を入れるだけです。</p>
    <div class="sc-btns"><button class="primary" data-act="join-code">家族の家計簿に参加する</button><button data-act="pair-open">自分から招待する</button></div></div>`;
  if (!ms.length) return `<div class="panel sync-card" id="sync-card"><div class="sc-head"><b>データ共有</b><span class="sync-st waiting">参加待ち</span></div>
    <p class="sc-line">招待した端末が加わるのを待っています。加わった端末からデータが届いたら「受け取る」を押してください。</p>
    <div class="sc-btns"><button data-act="pair-open">招待画面を出す</button><button class="primary" data-act="sync-recv">${ICO.recv}受け取る</button></div></div>`;
  const tgt = savedTargets(), pending = changesFor(tgt, false).length, last = lastSyncAll();
  const st0 = s.state === 'fail' ? 'fail' : s.state === 'waiting' ? 'waiting' : pending ? 'todo' : 'ok';
  const badge = { fail: ['fail', 'うまくいきませんでした'], waiting: ['waiting', '相手の受け取り待ち'], todo: ['todo', `まだ送っていない記録 ${pending}件`], ok: ['ok', 'そろっています'] }[st0];
  const guide = st0 === 'fail' ? `<p class="sc-msg fail">${esc(s.msg)}${s.fix ? `<br><b>対処：</b>${esc(s.fix)}` : ''}</p>`
    : st0 === 'waiting' ? `<p class="sc-msg waiting"><b>次にすること：</b>受け取る端末でLINEのメッセージをコピーし、家計簿の「受け取る」を押してもらいます。相手の記録が返ってきたら、こちらで「受け取る」を押します。</p>`
    : s.msg ? `<p class="sc-msg">${esc(s.msg)}</p>` : '';
  return `<div class="panel sync-card" id="sync-card">
    <div class="sc-head"><b>データ共有</b><span class="sync-st ${badge[0]}">${esc(badge[1])}</span></div>
    <p class="sc-line">共有先：${esc(namesOf(tgt))}${ms.length > 1 ? ' <button class="linkish" data-act="sync-pick">変える</button>' : ''}<br><span class="label">最後にそろえた日時：${last ? dt(last) : 'まだ'}</span></p>
    <div class="sc-btns"><button class="primary" data-act="sync-now">${ICO.send}<span>送る<small>相手へ渡す</small></span></button><button data-act="sync-recv">${ICO.recv}<span>受け取る<small>届いた分を入れる</small></span></button></div>
    ${guide}
    ${cf ? `<div class="banner red" style="margin:8px 0 0">2人が別々に直した記録が ${cf} 件あります。どちらを残すか選んでください。<br><button data-act="conflicts">選ぶ</button></div>` : ''}</div>`;
}

/* ---------- 下から出る画面 ---------- */
function sheetOpen(html) { $('#sh-body').innerHTML = html; $('#sh-body').onclick = null; $('#share').hidden = false; }
function sheetClose() { $('#share').hidden = true; $('#sh-body').innerHTML = ''; $('#sh-body').onclick = null; }
function sheetAsk(html, bind) {
  return new Promise(res => { sheetOpen(html); bind(v => { sheetClose(); res(v); }); });
}
function askText(title, sub, ph) {
  return sheetAsk(`<h2 style="margin-top:0">${esc(title)}</h2><p class="sub">${esc(sub)}</p>
    <textarea id="sh-code" rows="4" placeholder="${esc(ph || 'ここに貼り付け')}"></textarea>
    <label class="btn" style="margin-top:8px">ファイルを選ぶ<input type="file" id="sh-file" accept=".txt,.json,text/plain,application/json" style="position:absolute;width:1px;height:1px;opacity:0"></label>
    <p class="note" id="sh-err"></p>
    <div class="actions"><button class="primary" id="sh-ok">取り込む</button><button id="sh-no">やめる</button></div>`, done => {
    $('#sh-file').onchange = async e => { const f = e.target.files[0]; if (f) { $('#sh-code').value = (await f.text()).trim(); done($('#sh-code').value); } };
    $('#sh-ok').onclick = () => { const v = $('#sh-code').value.trim(); if (!v) { $('#sh-err').textContent = '貼り付けるか、ファイルを選んでください'; return; } done(v); };
    $('#sh-no').onclick = () => done(null);
  });
}
function askPass(title, sub, { twice = false, min = 8 } = {}) {
  return sheetAsk(`<h2 style="margin-top:0">${esc(title)}</h2><p class="sub">${esc(sub)}</p>
    <label class="field"><span class="label">合言葉（${min}文字以上）</span><input id="sh-p1" type="password" autocomplete="off"></label>
    ${twice ? '<label class="field"><span class="label">もう一度</span><input id="sh-p2" type="password" autocomplete="off"></label>' : ''}
    <p class="note" id="sh-err"></p><div class="actions"><button class="primary" id="sh-ok">決定</button><button id="sh-no">やめる</button></div>`, done => {
    $('#sh-p1').focus();
    $('#sh-ok').onclick = () => {
      const p = $('#sh-p1').value;
      if (p.length < min) return $('#sh-err').textContent = `${min}文字以上にしてください`;
      if (twice && p !== $('#sh-p2').value) return $('#sh-err').textContent = '2回の入力が一致しません';
      done(p);
    };
    $('#sh-no').onclick = () => done(null);
  });
}
/* ---------- ペアリング（世帯に端末を加える） ---------- */
async function openPairing() {
  const joined = members().length > 0;
  sheetOpen(`<h2 style="margin-top:0">${joined ? '端末を追加する' : 'ほかの端末とペアリング'}</h2>
    <p class="sub">ペアリングした端末どうし（例：ひでのスマホ・まいかのスマホ・PC）だけでデータをやり取りします。ほかの端末から届いたデータは取り込みません。${joined ? 'すでにペアリングしている端末なら、どの端末からでも新しい端末を招待できます。' : ''}<br>招待する側の画面に出る<b>確認番号</b>を、招待される側で入れます。</p>
    <div class="actions" style="flex-direction:column;align-items:stretch">
      <button class="primary" data-pa="invite">${cloudOn() ? '家族の端末を追加する（参加コード）' : local.invite ? '招待画面をもう一度表示する' : 'この端末から招待する'}</button>
      ${joined || cloudOn() ? '' : '<button data-pa="join">参加コードで参加する</button><button data-pa="accept">長い招待コードで参加する</button>'}
      <button data-pa="close">閉じる</button></div>`);
  $('#sh-body').onclick = e => {
    const b = e.target.closest('[data-pa]'); if (!b) return;
    if (b.dataset.pa === 'close') return sheetClose();
    if (b.dataset.pa === 'invite') return cloudOn() ? showJoinCode() : showInvite();
    if (b.dataset.pa === 'join') return joinWithCode();
    if (b.dataset.pa === 'accept') return acceptInviteUI();
  };
}
async function showInvite() {
  if (!local.hh) { const h = await C.newHousehold(); local.hh = { ...h, at: Date.now(), members: {} }; }
  const cloudKey = cloudOn() ? local.cloud.url + '|' + local.cloud.anon : '';
  if (!local.invite || Date.now() - local.invite.at > 86400000 || (local.invite.cloud || '') !== cloudKey) { const inv = await C.makeInvite(local.hh, local.device, cloudOn() ? local.cloud : null); local.invite = { ...inv, at: Date.now(), cloud: cloudKey }; }
  saveLocal();
  const v = local.invite;
  sheetOpen(`<h2 style="margin-top:0">招待する（${esc(myName())}）</h2>
    <p class="sub">① 加える端末で「設定 → データ同期 → ペアリング → ほかの端末から招待を受ける」を開きます。<br>② 招待コードを渡します。スマホならカメラでこのQRコードを写して「コピー」。PCなら「招待コードを送る／コピー」でLINEやメールに貼って送ります。<br>③ 下の<b>確認番号</b>を、加える端末に入力してもらいます。確認番号は画面で見せるだけにし、送らないでください。</p>
    <div class="qr">${window.QR ? QR.svg(v.invite, 'M') : ''}</div>
    <div class="pin">確認番号 <b class="num">${v.pin.slice(0, 3)} ${v.pin.slice(3)}</b></div>
    <div class="actions"><button data-pi="share">招待コードを送る</button><button data-pi="copy">コピー</button></div>
    <p class="sub">④ 加わった端末から最初の同期メッセージが届きます。この端末で「受け取る」を押すと完了です。招待コードは24時間有効で、何台でも招待できます。</p>
    <div class="actions"><button class="primary" data-pi="recv">受け取る</button><button data-pi="close">閉じる</button></div>`);
  $('#sh-body').onclick = async e => {
    const b = e.target.closest('[data-pi]'); if (!b) return;
    const a = b.dataset.pi;
    if (a === 'close') { sheetClose(); route(); }
    if (a === 'copy') { try { await navigator.clipboard.writeText(v.invite); toast('招待コードをコピーしました'); } catch (err) { toast('コピーできませんでした'); } }
    if (a === 'share') {
      if (!inClaude && !isDesktop && navigator.share) { try { await navigator.share({ text: v.invite }); } catch (err) {} }
      else { try { await navigator.clipboard.writeText(v.invite); toast('招待コードをコピーしました。LINEなどに貼り付けて送ってください'); } catch (err) {} }
    }
    if (a === 'recv') { sheetClose(); syncRecv(); }
  };
}
async function acceptInviteUI() {
  sheetOpen(`<h2 style="margin-top:0">招待を受ける（${esc(myName())}）</h2>
    <p class="sub">招待する端末に出ているQRコードをiPhoneのカメラで写し、出てきた文字を「コピー」して下に貼り付けます。LINE・メール・AirDropで届いた招待コードでもかまいません。</p>
    <textarea id="pa-inv" rows="3" placeholder="KKBP2.…"></textarea>
    <label class="field"><span class="label">招待する端末の画面に出ている確認番号（6桁）</span><input id="pa-pin" class="n" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></label>
    <p class="note" id="pa-err"></p>
    <div class="actions"><button class="primary" id="pa-ok">ペアリングする</button><button id="pa-no">やめる</button></div>`);
  $('#pa-no').onclick = () => sheetClose();
  $('#pa-ok').onclick = async () => {
    const btn = $('#pa-ok'); btn.disabled = true; $('#pa-err').textContent = '確認しています…';
    try {
      const r = await C.acceptInvite($('#pa-inv').value, $('#pa-pin').value);
      if (r.partner === local.device) throw new Error('self');
      local.hh = { key: r.key, tag: r.tag, at: Date.now(), members: { [r.partner]: { name: '招待した端末', at: Date.now() } } };
      local.peers = {}; delete local.invite; delete local.blocked[r.partner]; saveLocal();
      sheetClose();
      if (r.cloud) {
        local.cloud = r.cloud; local.cloudSync = { lastSeq: 0, sentUpto: 0, got: {}, lastOk: 0 }; saveLocal();
        toast('ペアリングしました。クラウドから家計簿を読み込みます'); route();
        await cloudSync({ manual: true }); route(); return;
      }
      await confirmBox('ペアリングしました。続けて、この端末の記録を招待した端末に送ります。招待した端末で「受け取る」を押してもらうと完了です。', '送る', true);
      syncSend({ to: r.partner, reply: true, first: true });
    } catch (err) {
      btn.disabled = false;
      $('#pa-err').textContent = { format: '招待コードが見つかりません。表示された文字をすべてコピーして貼り付けてください。', pin: '確認番号は6桁の数字です。', pinwrong: '確認番号が違います。招待する端末の画面に出ている6桁を入れてください。', self: 'これはこの端末の招待コードです。' }[err.message] || 'ペアリングできませんでした。';
    }
  };
}
async function removeMember(id) {
  const m = (hh() && hh().members[id]) || {};
  if (!await confirmBox(`「${m.name || id}」を世帯から外します。この先、その端末から届いたデータは取り込みません。記録は消えません。`, '外す')) return;
  local.blocked[id] = Date.now(); delete local.hh.members[id]; delete local.peers[id]; saveLocal(); toast('外しました'); route();
}
async function leaveHousehold() {
  if (!hh()) return;
  if (!await confirmBox('この端末のペアリングを解除します。ほかの端末とデータをやり取りできなくなります。記録は消えません。', '解除する')) return;
  local.hh = null; local.peers = {}; local.invite = null; local.sync = null; saveLocal();
  toast('ペアリングを解除しました'); route();
}

/* ---------- 送る（選んだ端末へ、1通でまとめて） ----------
   送り先は複数選べて、選んだ組み合わせを「いつもの送り先」として覚える。
   家族のLINEグループに1通送れば、選んだ端末すべてが同じメッセージで受け取れる。 */
const targetsOk = ids => (ids || []).filter(id => members().some(m => m.id === id));
const savedTargets = () => targetsOk(local.sendTo).length ? targetsOk(local.sendTo) : members().map(m => m.id);
const namesOf = ids => ids.map(id => (hh().members[id] || {}).name || '相手').join('・');
// 送る記録：選んだ端末のうち、どれか1台でもまだ持っていない（と思われる）もの
function changesFor(ids, full) {
  if (full) return Object.values(st.recs);
  const out = new Map();
  for (const id of ids) for (const r of C.changedSince(st, peer(id).sentUpto || 0, peer(id).got)) out.set(r.id, r);
  return [...out.values()];
}
function pickTargets(title, { full = false } = {}) {
  const ms = members(), cur = new Set(savedTargets());
  return sheetAsk(`<h2 style="margin-top:0">${esc(title)}</h2>
    <p class="sub">選んだ端末に1通でまとめて送ります。家族のLINEグループに送れば、選んだ端末すべてで受け取れます。</p>
    <div class="pick">${ms.map(m => `<label class="check pick-row"><input type="checkbox" value="${esc(m.id)}" ${cur.has(m.id) ? 'checked' : ''}><span>${esc(m.name)}<br><span class="label">${full ? '全部の記録' : `未同期 ${unsyncedFor(m.id)}件`}・前回 ${peer(m.id).lastSync ? dt(peer(m.id).lastSync) : 'まだ'}</span></span></label>`).join('')}</div>
    <label class="check" style="margin-top:8px"><input type="checkbox" id="pk-save" checked> 次からもこの送り先にする（「送る」を押すだけで送れます）</label>
    <p class="note" id="pk-err"></p>
    <div class="actions"><button class="primary" id="pk-ok">送る</button><button id="pk-no">やめる</button></div>`, d => {
    $('#pk-ok').onclick = () => {
      const ids = $$('#sh-body .pick input:checked').map(x => x.value);
      if (!ids.length) return $('#pk-err').textContent = '送る端末を1つ以上選んでください';
      if ($('#pk-save').checked) { local.sendTo = ids; saveLocal(); }
      d(ids);
    };
    $('#pk-no').onclick = () => d(null);
  });
}
// 「データ同期」：いつもの送り先が決まっていれば、選ぶ画面を出さずにすぐ送る
async function syncNow() {
  if (!hh() || !members().length) return openPairing();
  if (members().length === 1 || targetsOk(local.sendTo).length) return syncSend({ to: savedTargets(), reply: true });
  return syncSend({ reply: true });
}
async function syncSend({ to = null, reply = true, full = false, first = false } = {}) {
  if (!hh() || !members().length) return openPairing();
  if (typeof to === 'string') to = [to];
  if (!to || !to.length) { to = await pickTargets(full ? '全部を送る端末' : '送る端末を選ぶ', { full }); if (!to) return; }
  to = targetsOk(to); if (!to.length) return toast('送る端末が見つかりません');
  const name = namesOf(to);
  const at = Date.now();
  const since = full || first ? 0 : Math.min(...to.map(id => peer(id).sentUpto || 0));
  const recs = first ? Object.values(st.recs) : changesFor(to, full);
  if (!recs.length && !first) {
    if (reply) return toast(`${name}に送る変更はありません`, { label: '全部送る', run: () => syncSend({ to, full: true }) });
    for (const id of to) peer(id).lastSync = Date.now();
    saveLocal(); setSync('ok', `${name}に送る変更はありませんでした`, '', 0); route(); return;
  }
  const prevSync = local.sync;
  setSync('sending');
  const ms = Object.fromEntries(members().map(m => [m.id, m.name]));
  let code;
  try { code = await C.sealSync(hh(), { type: 'sync', from: local.device, fromName: myName(), to, at, since, reply, members: ms, recs, ...(cloudOn() ? { cloud: local.cloud } : {}) }); }
  catch (e) { return setSync('fail', 'メッセージを作れませんでした', 'アプリを開き直して、もう一度試してください'); }
  const head = `【夫婦の家計簿】${myName()}から ${name} へ（${since ? '変更' : '記録'}${recs.length}件）`;
  const msg = `${head}\nコピーして家計簿アプリの「受け取る」を押してください。\n${code}`;
  let done = false;
  if (msg.length <= SHARE_MAX) {
    if (!inClaude && !isDesktop && navigator.share) {
      try { await navigator.share({ text: msg }); done = true; }
      catch (e) { if (e && e.name === 'AbortError') { local.sync = prevSync; saveLocal(); route(); return toast('送るのをやめました'); } }
    }
    if (!done) { try { await navigator.clipboard.writeText(msg); done = true; toast(isDesktop ? 'コピーしました。LINEのPC版やメールに貼り付けて送ってください' : 'コピーしました。LINEのトークに貼り付けて送ってください'); } catch (e) {} }
    if (!done) {
      done = await sheetAsk(`<h2 style="margin-top:0">手動でコピーしてください</h2><p class="sub">下の文字をすべてコピーし、LINEなどに貼り付けて送ってください。</p>
        <textarea id="sh-code" rows="6" readonly></textarea><div class="actions"><button class="primary" id="sh-ok">送った</button><button id="sh-no">やめる</button></div>`,
        d => { $('#sh-code').value = msg; $('#sh-code').select(); $('#sh-ok').onclick = () => d(true); $('#sh-no').onclick = () => d(false); });
    }
  } else {
    const fname = `kakeibo-sync-${today().replace(/-/g, '')}-${myName()}.txt`;
    const r = await download(fname, msg, 'text/plain');
    done = r === true;
    if (done) await confirmBox(`記録が多い（${recs.length}件）ので、ファイルにしました${inClaude || isDesktop ? '（保存したファイルを、LINE・メール・AirDropなどで送ってください）' : ''}。受け取る側は「受け取る」→「ファイルを選ぶ」で取り込みます。次からは変更分だけなので、メッセージで送れます。`, 'わかった', true);
  }
  if (!done) { setSync('fail', '送れませんでした', '「データ同期」をもう一度押してください。データは消えていません。'); return; }
  for (const id of to) peer(id).sentUpto = at;
  saveLocal();
  if (reply) setSync('waiting', `${name}に${recs.length}件を送りました。受け取った端末から、その端末の変更が返ってきます。`, '', recs.length);
  else { for (const id of to) peer(id).lastSync = Date.now(); saveLocal(); setSync('ok', `${name}に送りました（${recs.length}件）`, '', recs.length); }
  route();
}

/* ---------- 受け取る ---------- */
const ERR = {
  unpaired: ['ペアリングしていない端末からのデータなので、取り込みませんでした。', '世帯の端末から招待してもらい、ペアリングし直してください（設定 → データ同期）。'],
  blocked: ['世帯から外した端末からのデータなので、取り込みませんでした。', 'その端末をまた使うなら、もう一度招待してください。'],
  broken: ['データが途中で切れているか、書き換えられています。記録は変更していません。', 'メッセージ全体をコピーし直すか、相手にもう一度送ってもらってください。'],
  format: ['家計簿の同期データが見つかりません。', '届いたメッセージ全体をコピーしてから「受け取る」を押してください。'],
  self: ['この端末が送ったデータでした。', '相手から届いたメッセージをコピーしてください。'],
  storage: ['端末の保存容量が足りず、取り込めませんでした。記録は元のままです。', '空き容量を増やしてから、もう一度取り込んでください。'],
  nopair: ['まだペアリングしていません。', '先にほかの端末とペアリングしてください。'],
};
function fail(code) { const [m, f] = ERR[code] || ['取り込めませんでした。', 'もう一度試してください。']; setSync('fail', m, f); toast(m); }
// 1通分を取り込む。戻り値：{ ok, code, d, r, gap, isNew }
async function importOne(code) {
  let o;
  try { o = await C.openSync(code, [hh()]); }
  catch (e) { return { ok: false, code: ['unpaired', 'broken', 'format'].includes(e.message) ? e.message : 'format' }; }
  const d = o.data;
  if (d.from === local.device) return { ok: false, code: 'self', skip: true };
  if (local.blocked[d.from]) return { ok: false, code: 'blocked' };
  const isNew = !hh().members[d.from];
  // 世帯の鍵で読めた＝世帯の端末。名前と、相手が知っている端末を覚える
  hh().members[d.from] = { ...(hh().members[d.from] || { at: Date.now() }), name: d.fromName || (hh().members[d.from] || {}).name || '相手の端末' };
  for (const [id, n] of Object.entries(d.members || {})) if (id !== local.device && !local.blocked[id] && !hh().members[id]) hh().members[id] = { name: n, at: Date.now() };
  const to = Array.isArray(d.to) ? d.to : d.to ? [d.to] : [];
  const pr = peer(d.from), forMe = !to.length || to.includes(local.device);
  const gap = forMe && Number(d.since) > 0 && Number(d.since) > (pr.recvAt || 0);
  const snap = JSON.stringify(st.recs);
  let r;
  try {
    r = C.merge(st, Array.isArray(d.recs) ? d.recs : []);
    C.postFixed(st, nowYm()); C.dedupeImports(st);
    if (!st.save()) throw new Error('storage');
  } catch (e) { st.recs = JSON.parse(snap); st.save(); return { ok: false, code: 'storage' }; }
  for (const id of r.touched) delete local.conflicts[id];
  for (const c of r.conflicts) local.conflicts[c.id] = c.theirs;
  for (const x of d.recs || []) if (x && typeof x.id === 'string') pr.got[x.id] = Number(x.updatedAt) || 0;
  for (const id of Object.keys(pr.got)) { const c = st.recs[id]; if (!c || (Number(c.updatedAt) || 0) !== pr.got[id]) delete pr.got[id]; }
  if (forMe) pr.recvAt = Math.max(pr.recvAt || 0, Number(d.at) || 0);
  pr.lastSync = Date.now();
  if (isNew && local.invite) delete local.invite;   // 招待した端末が加わった
  // 相手がクラウド共有を使っていれば、この端末も同じクラウドにつなぐ
  if (d.cloud && d.cloud.url && !cloudOn()) { local.cloud = { url: d.cloud.url, anon: d.cloud.anon }; local.cloudSync = { lastSeq: 0, sentUpto: 0, got: {}, lastOk: 0 }; toast('クラウドでの自動共有を始めます'); scheduleCloud(500); }
  saveLocal();
  return { ok: true, d, r, gap, isNew, forMe };
}
async function syncRecv(given) {
  let text = given || '';
  if (!text && !inClaude && navigator.clipboard && navigator.clipboard.readText) { try { text = await navigator.clipboard.readText(); } catch (e) {} }
  if (!/KKB[12]\./.test(text || '')) {
    text = await recvSheet();
    if (!text) return;
  }
  if (/KKB1\./.test(text) && !/KKB2\./.test(text)) return legacyImport(text);
  if (!hh()) return fail('nopair');
  setSync('receiving');
  // 何通分かまとめて貼られても、古い順に1通ずつ取り込む
  const codes = [...new Set(String(text).match(/KKB2\.[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]+/g) || [])];
  const done = [];
  let lastFail = null;
  for (const code of codes) { const x = await importOne(code); if (x.ok) done.push(x); else if (!x.skip) lastFail = x.code; else if (codes.length === 1) lastFail = 'self'; }
  if (!done.length) return fail(lastFail || 'format');
  done.sort((a, b) => (a.d.at || 0) - (b.d.at || 0));
  const tot = { added: 0, updated: 0, deleted: 0, conflicts: 0 };
  for (const x of done) { tot.added += x.r.added; tot.updated += x.r.updated; tot.deleted += x.r.deleted; tot.conflicts += x.r.conflicts.length; }
  const senders = [...new Set(done.map(x => hh().members[x.d.from].name))].join('・');
  const n = tot.added + tot.updated + tot.deleted;
  const sum = (done.length > 1 ? `${done.length}通分：` : '') + `追加${tot.added}件・更新${tot.updated}件・削除${tot.deleted}件` + (tot.conflicts ? `・食い違い${tot.conflicts}件` : '');
  const gaps = done.filter(x => x.gap).map(x => hh().members[x.d.from].name);
  const gapMsg = gaps.length ? 'この前に送られた分を取り込んでいない可能性があります。' : '';
  const gapFix = gaps.length ? `${[...new Set(gaps)].join('・')}で「設定 → データ同期 → 全部を送る」をしてもらってください。` : '';
  if (lastFail && codes.length > 1) toast(`${codes.length - done.length}通は取り込めませんでした`);
  for (const x of done) if (x.isNew) toast(`${hh().members[x.d.from].name}がペアリングに加わりました`);
  // 返送：返事を求める通があれば、その送り主と、いつもの送り先へまとめて送る
  const askers = [...new Set(done.filter(x => x.d.reply && x.forMe).map(x => x.d.from))];
  if (askers.length && tot.conflicts) {
    setSync('waiting', `${senders}から受け取りました（${sum}）。食い違いを選んだあと「データ同期」で返送してください。${gapMsg}`, gapFix, n);
    route(); return openConflicts();
  }
  if (askers.length) {
    const back = [...new Set([...askers, ...savedTargets()])];
    const mine = changesFor(back, false).length;
    setSync('ok', `${senders}から受け取りました（${sum}）。${gapMsg}`, gapFix, n);
    route();
    if (mine && await confirmBox(`${senders}から受け取りました（${sum}）。\n続けて、この端末からまだ送っていない記録 ${mine}件を ${namesOf(back)} に送ります（送ると、どの端末も同じ内容になります）。`, '送る')) return syncSend({ to: back, reply: false });
    if (!mine) { for (const id of askers) peer(id).lastSync = Date.now(); saveLocal(); setSync('ok', `${senders}から受け取りました（${sum}）。送り返す変更はありません。${gapMsg}`, gapFix, n); }
  } else {
    setSync('ok', `${senders}から受け取りました（${sum}）。${gapMsg}`, gapFix, n);
    route();
  }
  if (tot.conflicts) openConflicts();
}
// 「受け取る」の画面：やることを2つに絞って見せる
function recvSheet() {
  return sheetAsk(`<h2 style="margin-top:0">受け取る</h2>
    <ol class="howto"><li><b>LINE（PCならLINEのPC版やメール）</b>で、届いた【夫婦の家計簿】のメッセージを<b>長押し（PCは右クリック）→「コピー」</b></li>
      <li>ここに戻って、下の<b>「貼り付けて取り込む」</b>を押す</li></ol>
    <button class="primary wide big" id="rv-paste">貼り付けて取り込む</button>
    <label class="btn wide" style="margin-top:8px">ファイルで届いたとき：ファイルを選ぶ<input type="file" id="sh-file" accept=".txt,text/plain" style="position:absolute;width:1px;height:1px;opacity:0"></label>
    <p class="note" id="sh-err"></p>
    <details id="rv-more"${inClaude ? ' open' : ''}><summary>うまくいかないとき（手で貼り付ける）</summary>
      <p class="sub">下の欄を長押し（PCは右クリック）して「ペースト」し、「この内容で取り込む」を押します。何通分かまとめて貼っても大丈夫です。</p>
      <textarea id="sh-code" rows="4" placeholder="ここに貼り付け"></textarea>
      <button id="sh-ok" style="margin-top:6px">この内容で取り込む</button></details>
    <div class="actions"><button id="sh-no">やめる</button></div>`, d => {
    const bad = () => { $('#sh-err').textContent = 'コピーされた家計簿のデータが見つかりません。メッセージ全体をコピーしてから押してください。'; $('#rv-more').open = true; };
    $('#rv-paste').onclick = async () => {
      let t = ''; try { t = await navigator.clipboard.readText(); } catch (e) {}
      if (/KKB[12]\./.test(t)) d(t); else bad();
    };
    $('#sh-file').onchange = async e => { const f = e.target.files[0]; if (f) { const t = (await f.text()).trim(); if (/KKB[12]\./.test(t)) d(t); else bad(); } };
    $('#sh-ok').onclick = () => { const t = $('#sh-code').value; if (/KKB[12]\./.test(t)) d(t); else bad(); };
    $('#sh-no').onclick = () => d(null);
  });
}
// PC：一度クリップボードの読み取りを許可していれば、アプリに戻ったときに同期データを見つけて知らせる
let lastSeenClip = '';
async function peekClipboard() {
  if (!isDesktop || inClaude || !hh() || !navigator.clipboard || !navigator.permissions) return;
  try {
    const p = await navigator.permissions.query({ name: 'clipboard-read' });
    if (p.state !== 'granted') return;
    const t = await navigator.clipboard.readText();
    if (!/KKB2\./.test(t) || t === lastSeenClip) return;
    lastSeenClip = t;
    const from = (t.match(/【夫婦の家計簿】(.+?)から/) || [])[1] || '';
    if (from && from === myName()) return;
    toast(`${from || 'ほかの端末'}からの同期データがコピーされています`, { label: '取り込む', run: () => syncRecv(t) });
  } catch (e) {}
}
window.addEventListener('focus', () => setTimeout(peekClipboard, 300));
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(peekClipboard, 300); });

// 以前の「合言葉の同期コード」（KKB1）も読める
async function legacyImport(text) {
  const pass = local.pass || await askPass('以前の同期コード', '以前の合言葉で暗号化されたコードです。そのときの合言葉を入れてください。');
  if (!pass) return;
  try {
    const d = await C.decodeSync(text, pass);
    if (d.from === local.device) return fail('self');
    const r = C.merge(st, d.recs); C.postFixed(st, nowYm()); C.dedupeImports(st);
    for (const c of r.conflicts) local.conflicts[c.id] = c.theirs;
    saveLocal(); route(); toast(`以前の同期コードを取り込みました（追加${r.added}件・更新${r.updated}件）`);
  } catch (e) { toast(e.message === 'pass' ? '合言葉が違うか、コードが壊れています' : '同期コードを読み取れませんでした'); }
}


/* ======================= クラウドで自動共有（Supabase・暗号化） =======================
   どの端末・どのブラウザでも1つの家計簿になるよう、記録を1件ずつ世帯の鍵で暗号化してクラウドに置く。
   開いたとき・戻ったとき・記録を変えたとき・開いている間は1分ごとに、自動で「取ってくる → 送る」を行う。
   ネットがないときは端末内に保存しておき、つながったときに送る。 */
const cloudOn = () => !!(local.cloud && local.cloud.url && local.cloud.anon && hh());
const cs = () => (local.cloudSync = local.cloudSync || { lastSeq: 0, sentUpto: 0, got: {}, lastOk: 0 });
let cloudBusy = null, cloudTimer = null, roomCache = null;
async function cloudRoomOf() { if (!roomCache || roomCache.k !== hh().key) roomCache = { k: hh().key, r: await C.cloudRoom(hh()) }; return roomCache.r; }
const cloudBase = () => String(local.cloud.url).replace(/\/+$/, '') + '/rest/v1/kakeibo';
// 新しい形式のキー（sb_publishable_…）は apikey ヘッダーだけで送る。古い anon キー（eyJ…）は Authorization にも入れる
const cloudHeaders = (r, extra) => ({ apikey: local.cloud.anon, ...(/^eyJ/.test(local.cloud.anon) ? { Authorization: 'Bearer ' + local.cloud.anon } : {}), 'x-room': r, 'Content-Type': 'application/json', ...(extra || {}) });
async function cloudFetch(url, opt) {
  let res;
  try { res = await fetch(url, opt); } catch (e) { throw new Error('offline'); }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    const code = res.status === 401 || res.status === 403 ? (/row-level security|42501/i.test(t) ? 'policy' : 'auth') : (/PGRST205|does not exist|Could not find the table/i.test(t) ? 'table' : res.status === 404 ? 'url' : 'server');
    const err = new Error(code); err.status = res.status; err.body = t; throw err;
  }
  return res;
}
const CLOUD_ERR = {
  offline: ['インターネットにつながっていません。記録はこの端末に保存してあります。', 'つながると自動で送ります。'],
  auth: ['クラウドのキー（Publishable key）が正しくありません。', '「設定 → クラウドで自動共有」で、SupabaseのPublishable key（または anon public キー）を貼り直してください。'],
  url: ['クラウドの住所（Project URL）が見つかりません。', '「設定 → クラウドで自動共有」で、Project URL（https://〜.supabase.co）を確認してください。止まっていたら、Supabaseの管理画面でプロジェクト「kakeibo」を開き「Resume project」を押すと、記録はそのまま戻ります（止まってから1年以内）。'],
  table: ['クラウドの準備（SQL）がまだ済んでいません。', '「設定 → クラウドで自動共有 → 準備用SQLをコピー」で、SupabaseのSQL Editorに貼り付けて実行してください。'],
  policy: ['クラウドの読み書きの設定（SQL）が正しくありません。', '準備用SQLを、SupabaseのSQL Editorでもう一度実行してください。'],
  server: ['クラウドが一時的に応答しませんでした。', 'しばらくすると自動でやり直します。続くときはクラウドが休止しているかもしれません。止まっていたら、Supabaseの管理画面でプロジェクト「kakeibo」を開き「Resume project」を押すと、記録はそのまま戻ります（止まってから1年以内）。'],
};
function setCloud(state, extra) {
  local.cloudState = { state, at: Date.now(), ...(extra || {}) }; saveLocal();
  const c = $('#sync-card'); if (!c) return;
  if (c.closest('.hid') && !$('#v-home').hidden && syncNeedsYou()) return rerender();   // 「データ共有」を隠していても、困っているときは一番上に出し直す
  c.outerHTML = syncCard();
}
const cloudPending = () => cloudOn() ? C.changedSince(st, cs().sentUpto || 0, cs().got).length : 0;
// 画面をそのまま描き直す（スクロール位置はそのまま。編集中は描き直さない）
function rerender() {
  if (!$('#v-edit').hidden || !$('#share').hidden) { const c = $('#sync-card'); if (c) c.outerHTML = syncCard(); return; }
  const h = location.hash.slice(1), v = TABS.includes(h) ? h : 'home';
  if (v === 'custom') return;   // 並べ替えの途中を消さない
  if (v === 'input') { const c = $('#sync-card'); if (c) c.outerHTML = syncCard(); return; }   // 入力の途中を消さない
  const y = window.scrollY;
  ({ home: renderHome, list: renderList, year: renderYear, settings: renderSettings, plan: renderPlan })[v]();
  window.scrollTo(0, y);
}
// この端末を、世帯の端末一覧（クラウドで共有）に載せる
function registerDevice() {
  const id = 'dev-' + local.device, cur = st.recs[id];
  if (!cur || cur.deleted || cur.name !== myName() || Date.now() - (cur.seen || 0) > 6 * 3600000) st.put({ id, kind: 'device', name: myName(), device: local.device, seen: Date.now() });
}
async function cloudSync({ manual = false } = {}) {
  if (!cloudOn()) return;
  if (cloudBusy) return cloudBusy;
  cloudBusy = (async () => {
    const s = cs();
    setCloud('syncing');
    let pulled = 0, changed = 0, conflicts = 0, pushed = 0;
    try {
      const r = await cloudRoomOf();
      registerDevice();
      // 1) クラウドの新しい記録を取ってくる
      for (let guard = 0; guard < 200; guard++) {
        const res = await cloudFetch(`${cloudBase()}?select=id,data,seq&room=eq.${encodeURIComponent(r)}&seq=gt.${Number(s.lastSeq) || 0}&order=seq.asc&limit=500`, { headers: cloudHeaders(r) });
        const rows = await res.json();
        if (!Array.isArray(rows) || !rows.length) break;
        const recs = [];
        for (const row of rows) { try { recs.push(await C.openRec(hh(), row.id, row.data)); } catch (e) { /* 世帯の鍵で読めない行は使わない */ } }
        const snap = JSON.stringify(st.recs);
        const m = C.merge(st, recs);
        if (!st.save()) { st.recs = JSON.parse(snap); st.save(); throw Object.assign(new Error('storage'), {}); }
        for (const id of m.touched) delete local.conflicts[id];
        for (const c of m.conflicts) local.conflicts[c.id] = c.theirs;
        for (const x of recs) s.got[x.id] = Number(x.updatedAt) || 0;
        changed += m.added + m.updated + m.deleted; conflicts += m.conflicts.length; pulled += rows.length;
        s.lastSeq = Math.max(Number(s.lastSeq) || 0, ...rows.map(x => Number(x.seq) || 0));
        saveLocal();
        if (rows.length < 500) break;
      }
      if (changed) { C.postFixed(st, nowYm()); C.dedupeImports(st); }
      for (const id of Object.keys(s.got)) { const c = st.recs[id]; if (!c || (Number(c.updatedAt) || 0) !== s.got[id]) delete s.got[id]; }
      // 2) この端末の変更を送る
      const start = Date.now();
      const out = C.changedSince(st, s.sentUpto || 0, s.got);
      for (let i = 0; i < out.length; i += 200) {
        const chunk = out.slice(i, i + 200);
        const body = await Promise.all(chunk.map(async x => ({ room: r, id: x.id, data: await C.sealRec(hh(), x), updated_at: Number(x.updatedAt) || 0, device: local.device })));
        await cloudFetch(`${cloudBase()}?on_conflict=room,id`, { method: 'POST', headers: cloudHeaders(r, { Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify(body) });
        pushed += chunk.length;
      }
      s.sentUpto = start; s.lastOk = Date.now(); saveLocal();
      keepaliveCheck();
      setCloud('ok', { pulled: changed, pushed });
      if (changed) { rerender(); if (!manual) toast(`ほかの端末の変更を${changed}件反映しました`); }
      if (manual) toast(changed || pushed ? `同期しました（受け取り${changed}件・送信${pushed}件）` : '最新の状態です');
      if (conflicts) openConflicts();
    } catch (e) {
      const code = e.message in CLOUD_ERR ? e.message : e.message === 'storage' ? 'storage' : 'server';
      const [msg, fix] = code === 'storage' ? ['端末の保存容量が足りません。', '空き容量を増やしてください。'] : CLOUD_ERR[code];
      setCloud(code === 'offline' ? 'offline' : 'fail', { code, msg, fix });
      if (manual) toast(msg);
    } finally { cloudBusy = null; }
  })();
  return cloudBusy;
}
/* ---------- クラウドの休止の見張り ----------
   Supabase無料プランは、7日間ほとんど使われないとプロジェクトを休止する。
   GitHubの定期実行（.github/workflows/keep-cloud-awake.yml）が1日3回、別の場所（keepalive-ping）に小さな記録を書く。
   ここではその記録の時刻を読み、「自動の見張り」が動いているか、休止の目安がいつかを表示する。 */
const KA_ROOM = 'keepalive-ping', DAY = 86400000;
let kaBusy = false;
async function keepaliveCheck(force = false) {
  if (!cloudOn() || kaBusy) return;
  const k = local.keepalive || {};
  if (!force && k.checked && Date.now() - k.checked < 30 * 60000) return;
  kaBusy = true;
  try {
    const res = await cloudFetch(`${cloudBase()}?select=updated_at&room=eq.${KA_ROOM}&id=eq.ping`, { headers: cloudHeaders(KA_ROOM) });
    const rows = await res.json();
    local.keepalive = { at: Number(rows && rows[0] && rows[0].updated_at) || 0, checked: Date.now() }; saveLocal();
    const c = $('#sync-card'); if (c) c.outerHTML = syncCard();
  } catch (e) { /* 見張りの確認に失敗しても家計簿の同期には影響させない */ }
  finally { kaBusy = false; }
}
function keepLine() {
  if (!cloudOn()) return '';
  const ka = (local.keepalive || {}).at || 0, now = Date.now();
  if (ka && now - ka < 2 * DAY) return `<p class="label" style="margin:6px 0 0">自動の見張り：${dt(ka)} ✓　クラウドが休止する心配はありません</p>`;
  const lastAct = Math.max(ka, cs().lastOk || 0);
  const stop = lastAct ? `休止の目安は <b>${md(lastAct + 7 * DAY)}ごろ</b>（最後の利用から7日）です。家計簿を開いて同期すると延びます。` : '';
  if (ka) return `<p class="sc-msg waiting" style="margin:6px 0 0">自動の見張りが${Math.floor((now - ka) / DAY)}日動いていません（最後：${dt(ka)}）。${stop}<br><b>対処：</b>GitHubのリポジトリの「Actions」で「家計簿クラウドを起こしておく」を開き、止まっていれば有効にして「Run workflow」を押してください。</p>`;
  return `<p class="label" style="margin:6px 0 0">自動の見張り：まだ動いていません。${stop}</p>`;
}
function scheduleCloud(ms = 2000) { if (!cloudOn()) return; clearTimeout(cloudTimer); cloudTimer = setTimeout(() => cloudSync(), ms); }
// 記録を保存したら、少し待ってから自動で送る
{ const save0 = st.save; st.save = () => { const ok = save0(); if (!cloudBusy) scheduleCloud(); return ok; }; }
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleCloud(300); });
window.addEventListener('online', () => scheduleCloud(300));
setInterval(() => { if (!document.hidden) scheduleCloud(0); }, 60000);
setTimeout(() => scheduleCloud(0), 400);

// 接続テスト（設定画面）
async function cloudTest(url, anon) {
  const keep = local.cloud;
  local.cloud = { url, anon };
  try {
    if (!local.hh) { const h = await C.newHousehold(); local.hh = { ...h, at: Date.now(), members: {} }; }
    const r = await cloudRoomOf();
    await cloudFetch(`${cloudBase()}?select=id&room=eq.${encodeURIComponent(r)}&limit=1`, { headers: cloudHeaders(r) });
    return null;
  } catch (e) { return e.message in CLOUD_ERR ? e.message : 'server'; }
  finally { local.cloud = keep; }
}
async function cloudEnable(url, anon) {
  local.cloud = { url, anon }; local.cloudOff = false; local.cloudSync = { lastSeq: 0, sentUpto: 0, got: {}, lastOk: 0 }; local.cloudState = null; saveLocal();
  await cloudSync({ manual: true });
}
async function cloudDisable() {
  if (!await confirmBox('クラウドでの自動共有をやめます。記録はこの端末に残ります。ほかの端末とは、「送る」「受け取る」でそろえる方式に戻ります。', '共有をやめる', false, true, '共有を続ける')) return;
  local.cloud = null; local.cloudOff = true; local.cloudSync = null; local.cloudState = null; saveLocal(); toast('クラウド共有をやめました'); route();
}
function cloudPanel() {
  const on = cloudOn(), s = local.cloudState || {}, c = local.cloud || {};
  const devs = st.all('device').map(d => esc(d.name) + (d.device === local.device ? '（この端末）' : '')).join('・');
  return `<div class="panel" id="s-cloud"><h2>クラウドで自動共有</h2>
    ${on ? `<p>状態：<b>${esc(CLOUD_JP[s.state] || '—')}</b><br>最終同期：${cs().lastOk ? dt(cs().lastOk) : 'まだ'}・未送信 ${cloudPending()}件<br><span class="label">共有している端末：${devs || 'この端末'}</span></p>
      ${keepLine()}
      ${s.msg ? `<p class="note">${esc(s.msg)}${s.fix ? `<br><b>対処：</b>${esc(s.fix)}` : ''}</p>` : ''}
      <p class="sub">ほかの端末（奥さまのスマホ・PCなど）を加えるときは、下の「端末を追加する」から招待します。招待コードに接続先も入るので、相手は確認番号を入れるだけで済みます。</p>
      <div class="actions"><button class="primary" data-act="cloud-now">今すぐ同期</button><button data-act="share-check">共有のチェック</button></div>
      <p class="sub" style="margin-top:10px">公開ページの接続先（config.js）：${bakedCloud() && bakedCloud().url === local.cloud.url ? '<b>入っています ✓</b>（家族の端末は参加コードだけで参加できます）' : '<b>まだ入っていません</b>。「設定ファイルを作る」で書き出し、GitHubに置いてください。家族の端末が参加コードだけで参加できるようになります。'}</p>
      <div class="actions"><button data-act="cfg-export">設定ファイル（config.js）を作る</button><button data-act="cloud-edit">接続先を変える</button><button class="danger" data-act="cloud-off">やめる</button></div>`
    : `<p class="sub">記録を暗号化してクラウド（Supabase・無料枠）に置き、どの端末・どのブラウザでも1つの家計簿にします。「送る」「受け取る」の操作は要らなくなります。中身は世帯の鍵で暗号化するので、クラウドの運営側にも読めません。</p>
      <ol class="howto"><li>supabase.com で無料のプロジェクトを作る</li><li>「準備用SQLをコピー」→ Supabaseの<b>SQL Editor</b>に貼り付けて「Run」</li><li>Supabaseの「Project Settings」→「Data API」の<b>Project URL</b>と、「API Keys」の<b>Publishable key</b>（sb_publishable_…。古いプロジェクトなら anon public キー）を下に貼る</li><li>「接続して保存」を押す</li></ol>
      <button data-act="cloud-sql">準備用SQLをコピー</button>`}
    <div id="cl-form" ${on ? 'hidden' : ''}>
      <label class="field"><span class="label">Project URL</span><input id="cl-url" inputmode="url" autocomplete="off" placeholder="https://xxxx.supabase.co" value="${esc(c.url || '')}"></label>
      <label class="field"><span class="label">Publishable key（または anon public キー）</span><input id="cl-key" autocomplete="off" placeholder="eyJhbGciOi… または sb_publishable_…" value="${esc(c.anon || '')}"></label>
      <p class="note" id="cl-msg"></p>
      <button class="primary wide" data-act="cloud-save">接続して保存</button></div></div>`;
}

/* ======================= 参加コードで家族の端末を加える =======================
   招待する端末に8桁の「参加コード」が出る。参加する端末でそれを入れるだけで、同じ家計簿になる。
   参加する端末が最初からクラウドの接続先を知っているよう、公開ページに config.js（接続先）を置いておく。 */
const bakedCloud = () => { const c = window.KAKEIBO_CLOUD; return c && c.url && c.anon ? { url: String(c.url), anon: String(c.anon) } : null; };
const cloudCfgAny = () => (local.cloud && local.cloud.url ? local.cloud : bakedCloud());
const appUrl = () => location.protocol === 'file:' ? '' : location.origin + location.pathname.replace(/index\.html$/, '');
// 公開ページに接続先が入っていれば、ペアリング済みの端末は自動でクラウド共有を始める
if (bakedCloud() && local.hh && !local.cloud && !local.cloudOff) { local.cloud = bakedCloud(); local.cloudSync = { lastSeq: 0, sentUpto: 0, got: {}, lastOk: 0 }; saveLocal(); }
const cfgHeaders = (cfg, room, extra) => ({ apikey: cfg.anon, ...(/^eyJ/.test(cfg.anon) ? { Authorization: 'Bearer ' + cfg.anon } : {}), 'x-room': room, 'Content-Type': 'application/json', ...(extra || {}) });
const cfgBase = cfg => String(cfg.url).replace(/\/+$/, '') + '/rest/v1/kakeibo';
async function joinGet(cfg, room) {
  const res = await cloudFetch(`${cfgBase(cfg)}?select=data,updated_at&room=eq.${encodeURIComponent(room)}&id=eq.invite`, { headers: cfgHeaders(cfg, room) });
  const rows = await res.json(); return Array.isArray(rows) && rows[0] ? rows[0] : null;
}
async function joinPut(cfg, room, data) {
  await cloudFetch(`${cfgBase(cfg)}?on_conflict=room,id`, { method: 'POST', headers: cfgHeaders(cfg, room, { Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify([{ room, id: 'invite', data, updated_at: Date.now(), device: local.device }]) });
}

// 招待する側：参加コードを出す
let joinPoll = null;
async function showJoinCode() {
  if (!cloudOn()) return showInvite();
  const other = ownerOf() === 'a' ? 'b' : 'a';
  const pick = await sheetAsk(`<h2 style="margin-top:0">家族の端末を追加</h2>
    <p class="sub">追加する端末を使う人と、端末の種類を選んでください。</p>
    <span class="label">使う人</span>${seg('jn-who', other, [['b', pname('b')], ['a', pname('a')]])}
    <span class="label" style="display:block;margin-top:10px">端末</span>${seg('jn-kind', 'スマホ', [['スマホ', 'スマホ'], ['PC', 'PC'], ['タブレット', 'タブレット']])}
    <div class="actions" style="margin-top:14px"><button class="primary" id="jn-ok">参加コードを出す</button><button id="jn-no">やめる</button></div>`, d => {
    $('#jn-ok').onclick = () => d({ owner: segVal($('#sh-body'), 'jn-who'), kind: segVal($('#sh-body'), 'jn-kind') });
    $('#jn-no').onclick = () => d(null);
  });
  if (!pick) return;
  sheetOpen('<p>参加コードを作っています…</p>');
  const code = C.newJoinCode(), k = await C.joinKeys(code), exp = Date.now() + 30 * 60000;
  try {
    await joinPut(local.cloud, k.room, await C.sealJoin(k.key, { k: hh().key, u: local.cloud.url, a: local.cloud.anon, owner: pick.owner, kind: pick.kind, from: pname(ownerOf()), exp }));
  } catch (e) { sheetClose(); const [m, f] = CLOUD_ERR[e.message] || CLOUD_ERR.server; return confirmBox(`参加コードを作れませんでした。${m}\n${f}`, 'わかった', true); }
  const who = `${pname(pick.owner)}の${pick.kind}`, url = appUrl(), baked = !!bakedCloud();
  sheetOpen(`<h2 style="margin-top:0">${esc(who)}を追加</h2>
    <div class="join-step"><b>参加コード</b>　${esc(who)}の家計簿で「<b>家族の家計簿に参加する</b>」を押して、この番号を入れてもらいます。
      <div class="join-code num">${code.slice(0, 4)} ${code.slice(4)}</div>
      <p class="sub" id="jn-left">30分間有効です。1回使うと無効になります。</p></div>
    ${url ? `<div class="join-step"><b>まだ家計簿を入れていなければ</b>　${esc(who)}で、このQRコードかLINEで送ったURLから開いてもらいます。
      <div class="qr small">${window.QR ? QR.svg(url, 'M') : ''}</div>
      <div class="actions"><button data-j="share">LINEでURLを送る</button><button data-j="copy">URLをコピー</button></div>
      ${pick.kind === 'スマホ' ? '<p class="sub">iPhoneは、開いたら共有ボタン（□に↑）→「ホーム画面に追加」をして、<b>アイコンから</b>開いてもらいます。</p>' : ''}</div>` : ''}
    ${baked ? '' : '<p class="note">この公開ページには、まだクラウドの接続先（config.js）が入っていません。先に「設定 → クラウドで自動共有 → 設定ファイルを作る」でGitHubに置いてください。置くまでは、参加する端末で番号を入れても「接続先がない」と出ます。</p>'}
    <div class="actions"><button data-j="close">閉じる</button></div>
    <p style="margin-top:6px"><button class="linkish" data-j="long">長い招待コード（QR）で招待する</button></p>`);
  $('#sh-body').onclick = async e => {
    const b = e.target.closest('[data-j]'); if (!b) return;
    if (b.dataset.j === 'close') { clearInterval(joinPoll); sheetClose(); return; }
    if (b.dataset.j === 'long') { clearInterval(joinPoll); return showInvite(); }
    const text = `夫婦の家計簿：${url}\n開いたら、共有ボタン（□に↑）→「ホーム画面に追加」をして、ホーム画面のアイコンから開いてください。`;
    if (b.dataset.j === 'share' && !inClaude && !isDesktop && navigator.share) { try { await navigator.share({ text }); } catch (err) {} return; }
    try { await navigator.clipboard.writeText(b.dataset.j === 'copy' ? url : text); toast('コピーしました'); } catch (err) { toast('コピーできませんでした'); }
  };
  clearInterval(joinPoll);
  joinPoll = setInterval(async () => {
    if ($('#share').hidden) return clearInterval(joinPoll);
    const left = Math.max(0, Math.ceil((exp - Date.now()) / 60000));
    if ($('#jn-left')) $('#jn-left').textContent = left ? `あと${left}分有効です。1回使うと無効になります。` : '期限が切れました。もう一度「端末を追加する」を押してください。';
    try {
      const row = await joinGet(local.cloud, k.room);
      if (row && row.data === 'used') {
        clearInterval(joinPoll); sheetClose();
        toast(`${who}が参加しました`); cloudSync({ manual: false }).then(() => route());
      }
    } catch (err) {}
    if (!left) clearInterval(joinPoll);
  }, 4000);
}

// 参加する側：参加コードを入れる
async function joinWithCode() {
  const cfg = cloudCfgAny();
  sheetOpen(`<h2 style="margin-top:0">家族の家計簿に参加する</h2>
    <p class="sub">家族の家計簿の「設定 → 端末を追加する」に出ている<b>8桁の参加コード</b>を入れてください。</p>
    <input id="jn-code" class="join-input num" inputmode="numeric" autocomplete="one-time-code" maxlength="9" placeholder="0000 0000">
    <p class="note" id="jn-err">${cfg ? '' : 'この家計簿には、まだクラウドの接続先が入っていません。招待する側で「設定ファイル（config.js）」をGitHubに置いてもらうか、下の「招待コードで参加」を使ってください。'}</p>
    <div class="actions"><button class="primary big" id="jn-go">参加する</button><button id="jn-no">やめる</button></div>
    <p style="margin-top:12px"><button class="linkish" id="jn-long">長い招待コード（KKBP…）で参加する</button></p>`);
  $('#jn-code').focus();
  $('#jn-code').oninput = e => { const v = e.target.value.replace(/\D/g, '').slice(0, 8); e.target.value = v.length > 4 ? v.slice(0, 4) + ' ' + v.slice(4) : v; };
  $('#jn-no').onclick = () => sheetClose();
  $('#jn-long').onclick = () => acceptInviteUI();
  $('#jn-go').onclick = async () => {
    const err = t => { $('#jn-err').textContent = t; $('#jn-go').disabled = false; };
    const c = cloudCfgAny(); if (!c) return err('クラウドの接続先がありません。招待する側で設定ファイル（config.js）を置いてもらってください。');
    $('#jn-go').disabled = true; $('#jn-err').textContent = '確認しています…';
    let k; try { k = await C.joinKeys($('#jn-code').value); } catch (e) { return err('8桁の数字を入れてください。'); }
    let row; try { row = await joinGet(c, k.room); } catch (e) { const [m, f] = CLOUD_ERR[e.message] || CLOUD_ERR.server; return err(`${m}${f}`); }
    if (!row) return err('参加コードが違います。家族の画面に出ている8桁を、もう一度確かめてください。');
    if (row.data === 'used') return err('この参加コードは使用済みです。家族の端末で、もう一度「端末を追加する」を押してもらってください。');
    let o; try { o = await C.openJoin(k.key, row.data); } catch (e) { return err('参加コードを読み取れませんでした。もう一度作ってもらってください。'); }
    if (!o.exp || o.exp < Date.now()) return err('参加コードの期限（30分）が切れています。もう一度作ってもらってください。');
    const keepRecs = st.all().filter(r => ['expense', 'income', 'saving', 'furusato'].includes(r.kind)).length;
    local.hh = { key: o.k, tag: await C.pairTag(o.k), at: Date.now(), members: {} };
    local.cloud = { url: o.u, anon: o.a }; local.cloudOff = false; local.cloudSync = { lastSeq: 0, sentUpto: 0, got: {}, lastOk: 0 }; local.cloudState = null;
    if (o.owner) { local.owner = o.owner; local.payer = o.owner; st.who = o.owner; }
    if (o.kind) local.kind = o.kind;
    local.welcomed = true; delete local.invite; saveLocal(); roomCache = null;
    try { await joinPut(c.url === o.u ? c : { url: o.u, anon: o.a }, k.room, 'used'); } catch (e) {}
    sheetClose();
    await cloudSync({ manual: false });
    route();
    confirmBox(`${o.from || '家族'}の家計簿に参加しました。これからは記録が自動で共有されます。${keepRecs ? `\nこの端末にあった記録（${keepRecs}件）も、家族の家計簿に入りました。` : ''}`, 'はじめる', true);
  };
}

// 初めて開いたときの案内（家族がもう使っているなら「参加する」だけ）
function welcome() {
  if (inClaude || local.welcomed || hh()) return;
  const used = st.all().some(r => ['expense', 'income', 'saving'].includes(r.kind));
  if (used) { local.welcomed = true; saveLocal(); return; }
  const iosSafari = isIOS && !standalone();
  sheetOpen(`<h2 style="margin-top:0">夫婦の家計簿へようこそ</h2>
    ${iosSafari ? `<div class="join-step"><b>①</b> まず<b>ホーム画面に追加</b>します。共有ボタン（□に↑）→「ホーム画面に追加」→「追加」。<br><button class="linkish" data-w="how">くわしいやり方</button></div>
      <div class="join-step"><b>②</b> ホーム画面の<b>「家計簿」アイコン</b>から開き直して、下の「参加する」を押します。</div>` : ''}
    <div class="actions" style="flex-direction:column;align-items:stretch">
      <button class="primary big wcol" data-w="join">家族の家計簿に参加する<small>家族に8桁の参加コードを聞きます</small></button>
      <button data-w="new">ひとりで始める（はじめて使う）</button></div>`);
  $('#sh-body').onclick = e => {
    const b = e.target.closest('[data-w]'); if (!b) return;
    if (b.dataset.w === 'how') return a2hsHow();
    if (b.dataset.w === 'join') return joinWithCode();
    if (b.dataset.w === 'new') { local.welcomed = true; saveLocal(); sheetClose(); }
  };
}

// 共有のチェック：どこで止まっているかを、ことばで見せる
async function checkShare() {
  sheetOpen('<h2 style="margin-top:0">共有のチェック</h2><p>確認しています…</p>');
  const rows = [], ok = (good, label, fix) => rows.push(`<li class="${good ? 'ok' : 'ng'}"><b>${good ? '✓' : '✗'} ${esc(label)}</b>${!good && fix ? `<br><span class="sub">${esc(fix)}</span>` : ''}</li>`);
  ok(!!hh(), 'ペアリング（家族の家計簿への参加）', '「設定 → 端末を追加する」で家族の端末に参加コードを出してもらい、この端末で「参加する」を押してください。');
  ok(!!(local.cloud && local.cloud.url), 'クラウドの接続先', bakedCloud() ? '' : 'ひでの端末の「設定 → クラウドで自動共有」で接続してから、参加コードで参加し直してください。');
  ok(navigator.onLine !== false, 'インターネット接続', '電波のある場所で、もう一度押してください。記録はこの端末に保存されています。');
  if (cloudOn()) {
    const err = await cloudTest(local.cloud.url, local.cloud.anon);
    ok(!err, 'クラウドとの通信', err ? CLOUD_ERR[err].join(' ') : '');
    if (!err) { await cloudSync({ manual: false }); ok(!cloudPending(), 'この端末の記録の送信', `まだ送れていない記録が${cloudPending()}件あります。しばらくしてもう一度押してください。`); }
  }
  const devs = st.all('device').sort((a, b) => (b.seen || b.updatedAt || 0) - (a.seen || a.updatedAt || 0));
  const list = devs.map(d => `<li>${esc(d.name)}${d.device === local.device ? '（この端末）' : ''}：最後の同期 ${d.seen || d.updatedAt ? dt(d.seen || d.updatedAt) : '—'}</li>`).join('');
  sheetOpen(`<h2 style="margin-top:0">共有のチェック</h2><ul class="checks">${rows.join('')}</ul>
    ${devs.length ? `<p class="label" style="margin-top:10px">共有している端末</p><ul class="devs">${list}</ul><p class="sub">家族の端末の「最後の同期」が古いときは、その端末で家計簿を開いてもらうと送られます（ホーム画面のアイコンから開いているかも確認してください）。</p>` : ''}
    <div class="actions"><button class="primary" id="ck-ok">閉じる</button></div>`);
  $('#ck-ok').onclick = () => { sheetClose(); route(); };
}

// 公開ページ用の設定ファイル（接続先）を作る
async function exportConfig() {
  if (!local.cloud) return;
  const text = `// 夫婦の家計簿：クラウドの接続先（この公開ページを開いた端末が、最初から家族の家計簿に参加できるようにするため）\n// Publishable key は公開しても問題ない種類のキーです。secret キーは絶対に書かないでください。\nwindow.KAKEIBO_CLOUD = ${JSON.stringify({ url: local.cloud.url, anon: local.cloud.anon })};\n`;
  const r = await download('config.js', text, 'text/javascript');
  if (r === true) confirmBox('config.js を書き出しました。GitHubのリポジトリ（index.html と同じ場所）にアップロードしてください。数分で、公開ページを開いた端末が参加コードだけで参加できるようになります。', 'わかった', true);
}
setTimeout(welcome, 600);
const CLOUD_JP = { syncing: '同期中…', ok: '自動で共有中', offline: 'オフライン（つながると自動で送ります）', fail: 'うまくいきませんでした' };
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act^="cloud-"]'); if (!b || b.closest('#sh-body')) return;
  const a = b.dataset.act;
  if (a === 'cloud-now') cloudSync({ manual: true });
  if (a === 'cloud-off') cloudDisable();
  if (a === 'cloud-edit') { $('#cl-form').hidden = false; $('#cl-url').focus(); }
  if (a === 'cloud-sql') { try { await navigator.clipboard.writeText(C.CLOUD_SQL); toast('準備用SQLをコピーしました。SupabaseのSQL Editorに貼り付けて「Run」を押してください'); } catch (err) { await download('kakeibo_setup.sql', C.CLOUD_SQL, 'text/plain'); } }
  if (a === 'cloud-save') {
    const url = $('#cl-url').value.trim().replace(/\/+$/, ''), anon = $('#cl-key').value.trim();
    if (!/^https:\/\/[^\s/]+$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) return $('#cl-msg').textContent = 'Project URL は https:// から始まる住所を貼ってください（例：https://abcd.supabase.co）';
    if (anon.length < 20) return $('#cl-msg').textContent = 'Publishable key（または anon public キー）を貼ってください';
    b.disabled = true; $('#cl-msg').textContent = '接続を確認しています…';
    const err = await cloudTest(url, anon);
    b.disabled = false;
    if (err) { const [m, f] = CLOUD_ERR[err]; return $('#cl-msg').innerHTML = `${esc(m)}<br><b>対処：</b>${esc(f)}`; }
    await cloudEnable(url, anon); route();
  }
});

/* ---------- 食い違い（2人が同じ明細を別々に変更） ---------- */
function recSummary(r) {
  if (!r) return '（なし）';
  if (r.deleted) return '<b>削除</b>';
  const amt = r.total ?? r.amount;
  const parts = [r.date, r.store || r.name || r.account || r.city || r.memo || '', amt != null ? yen(amt) : '', r.cat || '', r.payer ? pname(r.payer) : r.person ? pname(r.person) : ''];
  const lines = (r.lines || []).filter(l => typeof l.amount === 'number').length;
  return parts.filter(Boolean).map(esc).join('・') + (lines ? `（品目${lines}件）` : '') + (r.memo && r.store ? `<br><span class="label">メモ：${esc(r.memo)}</span>` : '');
}
const byWho = r => r && r.updatedAt ? `${esc(pname(r.updatedBy) || '')} ${dt(r.updatedAt)}` : '';
function openConflicts() {
  const ids = Object.keys(local.conflicts);
  if (!ids.length) { sheetClose(); return; }
  sheetOpen(`<h2 style="margin-top:0">どちらを残しますか（${ids.length}件）</h2>
    <p class="sub">同じ明細を2人が別々に変更しました。残す方を選ぶと、次の同期で相手のスマホにも反映されます。</p>
    ${ids.map(id => { const mine = st.recs[id], th = local.conflicts[id]; return `<div class="cf" data-id="${esc(id)}">
      <div class="cf-side"><span class="label">このスマホ（${byWho(mine)}）</span><div>${recSummary(mine)}</div><button data-cf="mine">こちらを残す</button></div>
      <div class="cf-side"><span class="label">相手（${byWho(th)}）</span><div>${recSummary(th)}</div><button data-cf="theirs">相手のを採用</button></div></div>`; }).join('')}
    <div class="actions"><button id="cf-close">あとで選ぶ</button></div>`);
  $('#cf-close').onclick = () => { sheetClose(); route(); };
  $('#sh-body').onclick = e => {
    const b = e.target.closest('[data-cf]'); if (!b) return;
    const id = b.closest('.cf').dataset.id;
    C.resolveConflict(st, id, b.dataset.cf, local.conflicts[id]);
    delete local.conflicts[id]; saveLocal();
    toast(b.dataset.cf === 'mine' ? 'このスマホの内容を残しました' : '相手の内容を採用しました');
    if (Object.keys(local.conflicts).length) openConflicts(); else { sheetClose(); route(); toast('選び終わりました。「データ同期」で相手にも反映されます'); }
  };
}

/* ---------- バックアップ・復元 ---------- */
const PRE = 'fufu-kakeibo.before-restore';
async function makeBackupFile() {
  const plain = $('#bk-plain') && $('#bk-plain').checked;
  let pass = null;
  if (!plain) { pass = await askPass('バックアップの合言葉', '復元するときに必要です。忘れると復元できません。スマホをなくしても困らないよう、紙などに控えておいてください。', { twice: true }); if (!pass) return; }
  else if (!await confirmBox('暗号化しないバックアップは、ファイルを開けば誰でも中身を読めます。作りますか？', '作る')) return;
  const text = await C.makeBackup(st, pass, { by: ownerName(), device: local.device });
  const d = new Date(), stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const name = `家計簿バックアップ_${stamp}${pass ? '' : '_暗号化なし'}.json`;
  const r = await download(name, text, 'application/json');
  if (r === 'cancel') return toast('やめました');
  if (!r) return toast('保存できませんでした');
  local.lastBackup = Date.now(); saveLocal(); toast(`${name} を書き出しました`); route();
}
async function restoreBackup() {
  const text = await askText('バックアップから復元', '「家計簿バックアップ_…json」ファイルを選んでください。', 'またはファイルの中身を貼り付け');
  if (!text) return;
  let b;
  try { b = await C.readBackup(text, null); }
  catch (e) {
    if (e.message === 'needpass') {
      for (let i = 0; i < 3 && !b; i++) {
        const pass = await askPass('バックアップの合言葉', i ? '合言葉が違います。もう一度入れてください。' : 'このバックアップを作ったときの合言葉を入れてください。');
        if (!pass) return;
        try { b = await C.readBackup(text, pass); } catch (err) { if (err.message !== 'pass') return toast('バックアップを読めませんでした'); }
      }
      if (!b) return;
    } else return toast('家計簿のバックアップファイルではありません');
  }
  const cur = st.all().length;
  const mode = await sheetAsk(`<h2 style="margin-top:0">復元の確認</h2>
    <p>バックアップ：${new Date(b.at).toLocaleString('ja-JP')} 作成${b.by ? `（${esc(b.by)}）` : ''}・記録 ${b.count}件<br>このスマホの今の記録：${cur}件</p>
    <p class="sub">復元の直前に、今のデータをこのスマホ内に控えておきます。うまくいかなければ「復元を取り消す」で元に戻せます。</p>
    <div class="actions" style="flex-direction:column;align-items:stretch">
      <button class="primary" data-m="merge">今のデータと統合する（おすすめ）</button>
      <button class="danger" data-m="replace">バックアップの内容で置き換える</button>
      <button data-m="">やめる</button></div>`, d => { $('#sh-body').onclick = e => { const x = e.target.closest('[data-m]'); if (x) d(x.dataset.m); }; });
  if (!mode) return;
  if (mode === 'replace' && !await confirmBox('このスマホの今の記録を、バックアップの内容に置き換えます。バックアップより後に入れた記録は、このスマホから消えます（控えから戻せます）。', '置き換える')) return;
  const snap = JSON.stringify({ at: Date.now(), recs: st.recs });
  try { ls.setItem(PRE, snap); } catch (e) { if (!await confirmBox('容量が足りず、復元前の控えを作れませんでした。控えなしで続けますか？（先にバックアップを書き出しておくのが安全です）', '続ける')) return; }
  const old = st.recs;
  try {
    if (mode === 'replace') { st.recs = {}; for (const r of b.recs) st.recs[r.id] = r; if (!st.save()) throw new Error('storage'); toast(`復元しました（${b.count}件）`); }
    else { const r = C.merge(st, b.recs); for (const c of r.conflicts) local.conflicts[c.id] = c.theirs; saveLocal(); if (!st.save()) throw new Error('storage'); toast(`統合しました：追加${r.added}件・更新${r.updated}件・削除${r.deleted}件`); }
  } catch (e) { st.recs = old; st.save(); return toast('保存容量が足りず、復元できませんでした。記録は元のままです'); }
  resetPeers();   // 次の同期では全件を送り、相手とそろえる
  C.postFixed(st, nowYm()); route();
}
function undoRestore() {
  let o; try { o = JSON.parse(ls.getItem(PRE) || 'null'); } catch (e) {}
  if (!o) return toast('取り消せる復元はありません');
  confirmBox(`${new Date(o.at).toLocaleString('ja-JP')} の復元を取り消し、その直前の状態に戻します。`, '元に戻す').then(ok => {
    if (!ok) return;
    st.recs = o.recs; st.save(); ls.removeItem(PRE); resetPeers(); toast('復元の前の状態に戻しました'); route();
  });
}

/* ---------- アプリのロック（パスコード・Face ID） ---------- */
async function pinHash(pin, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 150000, hash: 'SHA-256' }, base, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}
const b64 = u8 => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function bioAvailable() {
  try { return !inClaude && window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (e) { return false; }
}
async function bioRegister() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: '夫婦の家計簿' },
    user: { id: new TextEncoder().encode(local.device.slice(0, 32)), name: ownerName(), displayName: ownerName() },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000 } });
  return b64(cred.rawId);
}
async function bioCheck() {
  await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id: unb64(local.lock.bio) }], userVerification: 'required', timeout: 60000 } });
  return true;
}
let locked = false, hiddenAt = 0;
function showLock() {
  if (!local.lock || locked) return;
  locked = true;
  const el = $('#lock'); el.hidden = false;
  el.innerHTML = `<div class="lock-box"><h2>夫婦の家計簿</h2><p class="sub">パスコードを入れてください</p>
    <input id="lk-pin" class="n" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
    <p class="note" id="lk-err"></p>
    <div class="actions" style="flex-direction:column;align-items:stretch"><button class="primary" id="lk-ok">開く</button>${local.lock.bio ? '<button id="lk-bio">Face ID・Touch IDで開く</button>' : ''}<button class="ghost" id="lk-forgot" style="border:0">パスコードを忘れたとき</button></div></div>`;
  const ok = async () => {
    const until = local.lock.waitUntil || 0;
    if (Date.now() < until) return $('#lk-err').textContent = `${Math.ceil((until - Date.now()) / 1000)}秒待ってから入れてください`;
    const h = await pinHash($('#lk-pin').value, local.lock.salt);
    if (h === local.lock.hash) return unlock();
    local.lock.fails = (local.lock.fails || 0) + 1;
    if (local.lock.fails >= 5) { local.lock.waitUntil = Date.now() + 30000; local.lock.fails = 0; }
    saveLocal(); $('#lk-pin').value = ''; $('#lk-err').textContent = 'パスコードが違います';
  };
  $('#lk-ok').onclick = ok; $('#lk-pin').onkeydown = e => { if (e.key === 'Enter') ok(); };
  if ($('#lk-bio')) $('#lk-bio').onclick = async () => { try { await bioCheck(); unlock(); } catch (e) { $('#lk-err').textContent = '認証できませんでした。パスコードを入れてください'; } };
  $('#lk-forgot').onclick = () => {
    $('#lk-err').innerHTML = 'パスコードはこのスマホの中にしかなく、取り出せません。このスマホの家計簿データをすべて消せば、最初から使い直せます。記録は、相手のスマホとのペアリングと「データ同期」、またはバックアップの復元で戻せます。<br><input id="lk-del" placeholder="消す場合は「削除」と入力"><button class="danger" id="lk-reset" style="margin-top:6px">このスマホのデータを消す</button>';
    $('#lk-reset').onclick = () => { if ($('#lk-del').value.trim() !== '削除') return; try { for (const k of Object.keys(localStorage)) if (k.startsWith('fufu-kakeibo')) localStorage.removeItem(k); } catch (e) {} try { IDB.clear(); } catch (e) {} location.reload(); };
  };
  setTimeout(() => { if (local.lock.bio && $('#lk-bio')) $('#lk-bio').click(); else $('#lk-pin').focus(); }, 300);
}
function unlock() { local.lock.fails = 0; saveLocal(); locked = false; $('#lock').hidden = true; $('#lock').innerHTML = ''; }
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (local.lock && hiddenAt && Date.now() - hiddenAt > 60000) showLock();
});
async function setLock() {
  const pin = await sheetAsk(`<h2 style="margin-top:0">パスコードを設定</h2><p class="sub">アプリを開いたときと、1分以上ほかのアプリを使って戻ったときに求めます。4〜8桁の数字です。</p>
    <label class="field"><span class="label">パスコード</span><input id="lp1" class="n" type="password" inputmode="numeric" maxlength="8"></label>
    <label class="field"><span class="label">もう一度</span><input id="lp2" class="n" type="password" inputmode="numeric" maxlength="8"></label>
    <p class="note" id="lp-err"></p><div class="actions"><button class="primary" id="lp-ok">設定する</button><button id="lp-no">やめる</button></div>`, d => {
    $('#lp1').focus();
    $('#lp-ok').onclick = () => { const a = $('#lp1').value; if (!/^\d{4,8}$/.test(a)) return $('#lp-err').textContent = '4〜8桁の数字にしてください'; if (a !== $('#lp2').value) return $('#lp-err').textContent = '2回の入力が一致しません'; d(a); };
    $('#lp-no').onclick = () => d(null);
  });
  if (!pin) return;
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  local.lock = { salt, hash: await pinHash(pin, salt), bio: '' }; saveLocal();
  if (await bioAvailable() && await confirmBox('Face ID・Touch IDでも開けるようにしますか？', '使う')) {
    try { local.lock.bio = await bioRegister(); saveLocal(); toast('Face ID・Touch IDを登録しました'); } catch (e) { toast('登録できませんでした。パスコードで開けます'); }
  } else toast('パスコードを設定しました');
  route();
}
async function clearLock() {
  if (!local.lock) return;
  const pin = await sheetAsk(`<h2 style="margin-top:0">ロックを解除</h2><label class="field"><span class="label">今のパスコード</span><input id="lp1" class="n" type="password" inputmode="numeric" maxlength="8"></label><p class="note" id="lp-err"></p><div class="actions"><button class="primary" id="lp-ok">解除する</button><button id="lp-no">やめる</button></div>`,
    d => { $('#lp1').focus(); $('#lp-ok').onclick = () => d($('#lp1').value); $('#lp-no').onclick = () => d(null); });
  if (pin == null) return;
  if (await pinHash(pin, local.lock.salt) !== local.lock.hash) return toast('パスコードが違います');
  local.lock = null; saveLocal(); toast('ロックを解除しました'); route();
}

/* ---------- 設定画面の「データ同期」「バックアップ」「ロック」 ---------- */
function syncPanels() {
  const h = hh(), ms = members(), s = local.sync || {};
  let pre = null; try { pre = JSON.parse(ls.getItem(PRE) || 'null'); } catch (e) {}
  const persisted = local.persisted === true ? '保護されています（ブラウザが自動で消しません）' : local.persisted === false ? '通常（ホーム画面に追加して使うと消えにくくなります）' : '確認中';
  return {
    device: `<div class="panel" id="s-sync"><h2>この端末</h2>
    <span class="label">この端末を使う人（同期・AIの読み取り・記録の登録者に使います）</span>${seg('owner', ownerOf(), [['a', pname('a')], ['b', pname('b')]])}
    <span class="label" style="display:block;margin-top:10px">文字とボタンの大きさ</span>${seg('size', local.size, [['m', '標準'], ['l', '大きい'], ['xl', 'とても大きい']])}
    <span class="label" style="display:block;margin-top:10px">端末の種類（同期の相手に表示する名前：${esc(myName())}）</span>${seg('kind', local.kind, [['スマホ', 'スマホ'], ['PC', 'PC'], ['タブレット', 'タブレット']])}
    <p class="sub" style="margin-top:8px">データの保存場所：この端末の中（インターネットにつながっていなくても、記録・編集・集計ができます）<br>保存の状態：${persisted}</p></div>`,
    cloud: cloudPanel(),
    pair: cloudOn() ? `<div class="panel"><h2>端末の追加・解除</h2>
    <p class="sub">家族の端末（奥さまのスマホ・PCなど）を加えるときは「端末を追加する」で招待します。「端末を追加する」を押すと8桁の参加コードが出ます。相手の端末で「参加する」を押してその番号を入れるだけで、同じ家計簿になります。</p>
    <div class="actions"><button class="primary" data-act="join-show">端末を追加する（参加コード）</button>${conflictCount() ? `<button data-act="conflicts">食い違いを選ぶ（${conflictCount()}件）</button>` : ''}</div>
    <button class="danger wide" style="margin-top:8px" data-act="unpair">この端末のペアリングを解除</button></div>` : `<div class="panel"><h2>データ共有（ペアリングした端末）</h2>
    ${h && (ms.length || local.invite) ? `<p class="label" style="margin-bottom:4px">ペアリングしている端末</p>
      ${ms.length ? ms.map(m => `<div class="row" style="border-bottom:1px solid var(--line);padding:6px 0;gap:8px"><span style="min-width:0">${esc(m.name)}<br><span class="label">未同期 ${unsyncedFor(m.id)}件・前回 ${peer(m.id).lastSync ? dt(peer(m.id).lastSync) : 'まだ'}</span></span>
        <span style="display:flex;gap:6px;flex:none"><button style="min-height:36px;font-size:14px" data-full="${esc(m.id)}">全部を送る</button><button class="danger" style="min-height:36px;font-size:14px" data-rm="${esc(m.id)}">外す</button></span></div>`).join('') : '<p class="sub">招待した端末の参加待ちです。</p>'}
      <p style="margin-top:8px">状態：${STATE_JP[s.state] || '—'}${s.n != null ? `（${s.n}件）` : ''}</p>
      ${s.msg ? `<p class="note">${esc(s.msg)}${s.fix ? `<br><b>対処：</b>${esc(s.fix)}` : ''}</p>` : ''}
      ${cloudOn() ? '<p class="sub">クラウドで自動共有しているので、「送る」「受け取る」の操作は要りません。</p>' : '<div class="actions"><button class="primary" data-act="sync-now">送る</button><button data-act="sync-recv">受け取る</button><button data-act="sync-pick">共有先を選んで送る</button></div>'}
      <div class="actions"><button data-act="pair-open">端末を追加する</button>${conflictCount() ? `<button data-act="conflicts">食い違いを選ぶ（${conflictCount()}件）</button>` : ''}</div>
      <button class="danger wide" style="margin-top:8px" data-act="unpair">この端末のペアリングを解除</button>`
    : `<p class="sub">スマホやPCをペアリングすると、記録を同じにできます（2人のスマホとPCなど、何台でも）。インターネット上のサーバーは使いません。同期のデータはペアリングした端末だけが読める鍵で暗号化し、LINE・AirDrop・メール・ファイルで運びます。</p><button class="primary wide" data-act="pair-open">ペアリングする</button>`}
    <p class="sub" style="margin-top:10px">しくみ：「送る」で共有先にLINEなどでデータを送る → 相手が「受け取る」→ 相手の記録が送り返される → こちらで「受け取る」。家族のLINEグループに送れば、1通で全員に届きます。2人が同じ明細を別々に変えたときは、どちらを残すか選べます。</p></div>`,
    backup: `<div class="panel"><h2>バックアップと復元</h2>
    <p>最終バックアップ：${local.lastBackup ? new Date(local.lastBackup).toLocaleString('ja-JP') : 'まだありません'}</p>
    <p class="sub">全データをJSONファイルに書き出します（合言葉で暗号化）。共有画面からAirDrop・「ファイルに保存」・LINEで保管できます。機種変更や故障のときは「復元」で戻せます。</p>
    <label class="check"><input type="checkbox" id="bk-plain"> 暗号化しない（おすすめしません）</label>
    <div class="actions"><button class="primary" data-act="bk-make">バックアップを書き出す</button><button data-act="bk-restore">バックアップから復元</button></div>
    ${pre ? `<div class="actions"><button data-act="bk-undo">復元を取り消す（${dt(pre.at)}の復元前に戻す）</button></div>` : ''}</div>`,
    lock: `<div class="panel"><h2>アプリのロック</h2>
    <p class="sub">パスコード（Face ID・Touch ID）で、ほかの人がアプリを開けないようにします。記録そのものの暗号化ではありません。</p>
    ${local.lock ? `<p>設定済み${local.lock.bio ? '（Face ID・Touch IDも使用）' : ''}</p><button class="danger wide" data-act="lock-off">ロックを解除</button>` : '<button class="wide" data-act="lock-on">パスコードを設定する</button>'}</div>`,
  };
}
document.addEventListener('click', e => {
  if (e.target.closest('#sh-body')) return;
  const fb = e.target.closest('[data-full]'); if (fb) return syncSend({ to: fb.dataset.full, full: true });
  const rb = e.target.closest('[data-rm]'); if (rb) return removeMember(rb.dataset.rm);
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act;
  if (a === 'pair-open') openPairing();
  else if (a === 'join-code') joinWithCode();
  else if (a === 'join-show') showJoinCode();
  else if (a === 'share-check') checkShare();
  else if (a === 'cfg-export') exportConfig();
  else if (a === 'sync-now') syncNow();
  else if (a === 'sync-pick') pickTargets('共有先を選ぶ').then(ids => ids && syncSend({ to: ids, reply: true }));
  else if (a === 'sync-recv') syncRecv();
  else if (a === 'conflicts') openConflicts();
  else if (a === 'unpair') leaveHousehold();
  else if (a === 'bk-make') makeBackupFile();
  else if (a === 'bk-restore') restoreBackup();
  else if (a === 'bk-undo') undoRestore();
  else if (a === 'lock-on') setLock();
  else if (a === 'lock-off') clearLock();
});
// ブラウザに「消さないで」と頼む（ホーム画面に追加したアプリでは通ることが多い）
(async () => { try { if (navigator.storage && navigator.storage.persist) { local.persisted = await navigator.storage.persisted() || await navigator.storage.persist(); saveLocal(); } } catch (e) {} })();
showLock();

/* ======================= 編集画面（共通） ======================= */
let ed = null;
let editFrom = null;   // 一覧か「月間・年間」から開いた編集なら { tab, date: もとの日付, y: 開いたときのスクロール位置 }。ほかから開いたら null
const backTo = () => {
  const h = location.hash.slice(1), from = editFrom; editFrom = null; route(); if (!TABS.includes(h)) show('home');
  if (from && h === from.tab) window.scrollTo(0, from.y);
};
// 保存したあとの行き先。一覧や「月間・年間」から開いた記録は、見ていた月・絞り込み・日付・位置のまま戻す（続けて次の記録を選べる）
function afterSave(date, msg, tab) {
  const ym = C.ymOf(date);
  if (editFrom) {
    const moved = editFrom.tab === 'list' ? (ym === month ? '' : `（${monthLabel(ym)}の一覧に移りました）`) : (date === editFrom.date ? '' : `（${calDate(date)}に移りました）`);
    toast(msg + moved); return backTo();
  }
  if (tab === 'home') month = ym;
  toast(msg); go(tab);
}
function lockedNote(date) { return st.isClosed(C.ymOf(date)) ? `<div class="lock">🔒 ${monthLabel(C.ymOf(date))}は締め済みのため、変更できません。変更するにはホームで締めを解除してください。</div>` : ''; }
let editDirty = false;
const editUnsaved = () => !$('#v-edit').hidden && !(ed && ed.locked) && (editDirty || !!(ed && ed.kind === 'expense' && ed.imageBlob && $('#e-edit')));
async function okToLeave() { return !editUnsaved() || await confirmBox('入力した内容はまだ保存していません。保存せずに閉じますか？', '保存せずに閉じる', false, true); }
function editShell(title, body) {
  editDirty = false; editFrom = null;
  $('#v-edit').onclick = null;
  $('#v-edit').innerHTML = `<div class="top"><h1>${esc(title)}</h1><button class="ghost" data-act="close">閉じる</button></div>${body}`;
  show('edit');
  if (ed && ed.locked) $$('#v-edit input, #v-edit select, #v-edit textarea, #v-edit [data-seg] button, #v-edit .item button, #v-edit [data-act=additem]').forEach(x => x.disabled = true);
}
$('#v-edit').addEventListener('click', async e => { if (e.target.closest('[data-act=close]')) { if (!(await okToLeave())) return; editDirty = false; abortAI(); backTo(); } });
['input', 'change'].forEach(t => $('#v-edit').addEventListener(t, e => { if (e.target.matches('input, select, textarea')) editDirty = true; }));
$('#v-edit').addEventListener('submit', () => { setTimeout(() => { if ($('#v-edit').hidden) editDirty = false; }, 0); });
// 編集中に下のタブを押したときも、保存していなければ確かめる
$('nav.tabs').addEventListener('click', async e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  if (editUnsaved()) { if (!(await okToLeave())) return; editDirty = false; abortAI(); }
  else if (location.hash === '#' + b.dataset.tab && !$('#v-' + b.dataset.tab).hidden) return;   // いま見ているタブなら何もしない（入力の途中を消さない）
  go(b.dataset.tab);
});
async function delRec(id, label) {
  if (!(await confirmBox(`この${label}を削除します。`, '削除する', false, true))) return;
  const keep = JSON.parse(JSON.stringify(st.get(id) || null));
  const blob = keep && keep.hasImage ? await IDB.get(id).catch(() => null) : null;
  st.del(id); IDB.del(id); editDirty = false; backTo();
  if (!keep) return toast('削除しました');
  toast('削除しました', { label: '元に戻す', run: async () => { delete keep.deleted; st.put(keep); if (blob) await IDB.put(id, blob); toast('元に戻しました'); rerender(); } });
}
function blockClosed(date, errEl) {
  if (st.isClosed(C.ymOf(date))) { errEl.textContent = `${monthLabel(C.ymOf(date))}は締め済みのため保存できません`; return true; }
  return false;
}

/* ---------- 清算：個人の口座で払った家計の支出を、共通の口座から本人に戻す ---------- */
let sx = null;
const fmtD = d => `${+String(d).slice(5, 7)}/${+String(d).slice(8, 10)}`;
// 清算の記録を1行の文に（以前の形式の記録にも対応）
function settleLine(r) {
  if (r.per) {
    const parts = ['a', 'b'].filter(k => r.per[k]).map(k => r.per[k] > 0 ? `共通 → ${pname(k)} ${yen(r.per[k])}` : `${pname(k)} → 共通 ${yen(-r.per[k])}`);
    return parts.length ? parts.join('・') : '差額なし';
  }
  return r.amount ? `${pname(r.from)} → ${pname(r.to)} ${yen(r.amount)}` : '差額なし';
}
function openSettle(ym) {
  const cands = C.settleCandidates(st, ym);
  sx = { ym, cands, ids: new Set(cands.filter(c => c.defaultOn && !c.settled).map(c => c.id)), manual: [] };
  ed = { kind: 'settle', locked: false };
  const done = st.all('settle').filter(r => r.ym === ym).sort((a, b) => String(a.date).localeCompare(b.date));
  editShell(`${monthLabel(ym)}の清算`, `<div id="sx-wrap">
    <p class="sub" style="margin-top:0">家計の支出として記録したもののうち、<b>個人の口座から払ったもの</b>を選びます。その分を共通の口座から本人に戻します。</p>
    <div class="panel"><div class="row"><h2>個人の口座で払った記録</h2><span><button type="button" data-act="sx-all" style="min-height:36px;font-size:14px">すべて選ぶ</button> <button type="button" data-act="sx-none" style="min-height:36px;font-size:14px">外す</button></span></div>
      <div id="sx-list" style="margin-top:6px">${cands.length ? cands.map(c => `<label class="check" style="border-bottom:1px solid var(--line);padding:6px 0;${c.settled ? 'opacity:.55' : ''}">
        <input type="checkbox" data-id="${esc(c.id)}" ${sx.ids.has(c.id) ? 'checked' : ''} ${c.settled ? 'disabled' : ''}>
        <span style="flex:1;min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.label)}</b>
          <span class="sub">${fmtD(c.date)}・${esc(pname(c.who))}が${c.kind === 'income' ? '個人で受け取り' : '個人で支払い'}${c.cats.length ? '・' + esc(c.cats.join('・')) : ''}${c.settled ? '・清算済' : ''}</span></span>
        <span class="amt">${c.sign < 0 ? '−' : ''}${yen(c.amount)}</span></label>`).join('') : '<div class="empty">この月に、個人の口座で払った記録はありません（支払い元が「共通」の記録は対象外）</div>'}</div>
      <p class="sub">お小遣いは最初は外してあります。家計の収入（メルカリの売上など）を個人の口座で受け取った場合は、選ぶと戻す額から差し引きます。</p></div>
    <div class="panel"><div class="row"><h2>手入力</h2><button type="button" data-act="sx-add" style="min-height:36px;font-size:14px">＋ 追加</button></div>
      <p class="sub">記録にない立替や、家計のお金を個人で預かっている分を入れます。</p>
      <div id="sx-man"></div></div>
    <div class="panel env" style="--c:var(--savings)" id="sx-res"></div>
    <p class="err" id="ed-err"></p>
    <div class="actions"><button class="primary" type="button" data-act="sx-save">清算を記録する</button><button type="button" data-act="sx-copy">結果をコピー（LINE用）</button></div>
    ${done.length ? `<div class="panel" style="margin-top:12px"><h2>この月の清算の記録</h2>${done.map(r => `<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0">
      <span>${fmtD(r.date)}　<b class="num">${esc(settleLine(r))}</b><br><span class="sub">記録${(r.ids || []).length}件${(r.manual || []).length ? `・手入力${r.manual.length}件` : ''}</span></span>
      <button type="button" class="danger" style="min-height:36px" data-undo="${esc(r.id)}">取り消す</button></div>`).join('')}</div>` : ''}</div>`);
  renderManual(); updateSettle();
  const v = $('#sx-wrap');
  v.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.undo) {
      if (!(await confirmBox('この清算の記録を取り消します。含まれていた記録は「未清算」に戻ります。', '取り消す'))) return;
      st.del(b.dataset.undo); toast('清算を取り消しました'); return openSettle(ym);
    }
    const a = b.dataset.act;
    if (a === 'sx-all' || a === 'sx-none') { sx.cands.forEach(c => { if (!c.settled) a === 'sx-all' ? sx.ids.add(c.id) : sx.ids.delete(c.id); }); $$('#sx-list input').forEach(i => { if (!i.disabled) i.checked = a === 'sx-all'; }); updateSettle(); }
    if (a === 'sx-add') { readManual(); sx.manual.push({ who: local.owner || (local.payer === 'b' ? 'b' : 'a'), dir: 'in', amount: '', memo: '' }); renderManual(); $$('#sx-man input[data-k=amount]').at(-1).focus(); }
    if (b.dataset.del != null) { readManual(); sx.manual.splice(+b.dataset.del, 1); renderManual(); updateSettle(); }
    if (a === 'sx-copy') { readManual(); const t = settleText(); try { await navigator.clipboard.writeText(t); toast('コピーしました。LINEに貼り付けて送れます'); } catch (err) { $('#ed-err').textContent = 'コピーできませんでした。内容：' + t; } }
    if (a === 'sx-save') {
      readManual(); const r = calcSettle();
      const man = sx.manual.filter(m => Number(m.amount) > 0);
      if (!r.count && !man.length) { $('#ed-err').textContent = '記録を選ぶか、手入力で金額を入れてください'; return; }
      const date = ym === nowYm() ? today() : `${ym}-${String(C.daysIn(ym)).padStart(2, '0')}`;
      const rec = { id: uid(), kind: 'settle', ym, date, ids: sx.cands.filter(c => sx.ids.has(c.id) && !c.settled).map(c => c.id),
        manual: man.map(m => ({ who: m.who, dir: m.dir, amount: Math.round(Number(m.amount)), memo: m.memo })),
        per: { a: r.per.a.net, b: r.per.b.net } };
      st.put(rec);
      toast(`清算を記録しました：${settleLine(rec)}`);
      month = ym; go('list');
    }
  });
  v.addEventListener('change', e => { if (e.target.dataset.id) { e.target.checked ? sx.ids.add(e.target.dataset.id) : sx.ids.delete(e.target.dataset.id); updateSettle(); } });
  v.addEventListener('input', e => { if (e.target.closest('#sx-man')) { readManual(); updateSettle(); } });
  v.addEventListener('segchange', e => { if (e.target.closest('#sx-man')) { readManual(); updateSettle(); } });
}
function renderManual() {
  $('#sx-man').innerHTML = sx.manual.map((m, i) => `<div style="border-top:1px solid var(--line);padding:8px 0" data-i="${i}">
    ${seg('who' + i, m.who, [['a', pname('a')], ['b', pname('b')]])}
    <div style="height:6px"></div>${seg('dir' + i, m.dir, [['in', '立て替えた（共通→本人）'], ['out', '家計のお金を預かっている（本人→共通）']])}
    <div class="grid2" style="margin-top:8px;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr) 44px"><input class="n" data-k="amount" inputmode="numeric" placeholder="金額" value="${esc(m.amount)}" aria-label="金額">
      <input data-k="memo" placeholder="メモ（例：子どもの靴）" value="${esc(m.memo)}" aria-label="メモ"><button type="button" class="icon" data-del="${i}" aria-label="この行を消す">×</button></div></div>`).join('') || '<p class="sub" style="margin:4px 0 0">なし</p>';
}
function readManual() {
  $$('#sx-man [data-i]').forEach(row => { const m = sx.manual[+row.dataset.i]; if (!m) return; const i = row.dataset.i;
    m.who = segVal(row, 'who' + i) || 'a'; m.dir = segVal(row, 'dir' + i) || 'in';
    const v = parseYen($('[data-k=amount]', row).value); m.amount = v > 0 ? v : ''; m.memo = $('[data-k=memo]', row).value.trim(); });
}
const calcSettle = () => C.computeSettle(sx.cands, [...sx.ids], sx.manual);
const flowText = (k, net) => net > 0 ? `共通の口座 → ${pname(k)}　${yen(net)}` : net < 0 ? `${pname(k)} → 共通の口座　${yen(-net)}` : `${pname(k)}：清算なし`;
function updateSettle() {
  const r = calcSettle();
  const block = k => { const p = r.per[k]; return `<div style="padding:8px 0;border-top:1px solid var(--line)">
    <div class="num" style="font-size:clamp(20px,6vw,26px);font-weight:700;${p.net < 0 ? 'color:var(--acc)' : ''}">${esc(flowText(k, p.net))}</div>
    <div class="cats" style="margin-top:4px"><span>個人の口座で払った家計の支出</span><span class="amt">${yen(p.paid)}</span>
      ${p.received ? `<span>個人の口座で受け取った家計の収入</span><span class="amt">−${yen(p.received)}</span>` : ''}
      ${p.manual ? `<span>手入力（立替・預かり）</span><span class="amt">${p.manual > 0 ? '+' : '−'}${yen(Math.abs(p.manual))}</span>` : ''}</div></div>`; };
  $('#sx-res').innerHTML = `<div class="sub">清算の結果（選んだ記録 ${r.count}件）</div>${block('a')}${block('b')}
    <p class="sub" style="margin:8px 0 0">共通の口座から出ていく合計：<b class="num">${yen(Math.max(0, r.per.a.net) + Math.max(0, r.per.b.net))}</b></p>`;
}
function settleText() {
  const r = calcSettle(), lines = [`【${monthLabel(sx.ym)}の清算】個人の口座で払った家計の支出`];
  for (const k of ['a', 'b']) {
    const p = r.per[k]; if (!p.paid && !p.received && !p.manual) continue;
    lines.push(`${pname(k)}：支払い ${yen(p.paid)}${p.received ? `／受け取り −${yen(p.received)}` : ''}${p.manual ? `／手入力 ${p.manual > 0 ? '+' : '−'}${yen(Math.abs(p.manual))}` : ''}`);
  }
  for (const m of sx.manual.filter(x => Number(x.amount) > 0)) lines.push(`　・${pname(m.who)} ${m.dir === 'out' ? '預かり' : '立替'} ${yen(m.amount)}${m.memo ? `（${m.memo}）` : ''}`);
  for (const k of ['a', 'b']) if (r.per[k].net) lines.push('→ ' + flowText(k, r.per[k].net).replace('　', ' '));
  if (!r.per.a.net && !r.per.b.net) lines.push('→ 清算の必要はありません');
  return lines.join('\n');
}

/* ---------- カード・銀行の明細CSVの取り込み ---------- */
let im = null;
function openImport() {
  im = null; ed = { kind: 'import', locked: false };
  editShell('明細CSVを取り込む', `<div id="im-wrap">
    <div class="panel"><p style="margin-top:0">カード会社・銀行のサイトでダウンロードした<b>明細CSV</b>を選んでください（エポスカードの「ご利用明細」などに対応）。</p>
      <label class="btn primary wide" style="min-height:56px">CSVファイルを選ぶ<input type="file" id="im-file" accept=".csv,text/csv,text/plain" style="position:absolute;width:1px;height:1px;opacity:0"></label>
      <p class="sub">読み込んだ明細は、利用日の月の支出として計上します。取消・解約の行と合計行は除きます。同じCSVをもう一度読み込んでも、二重には計上しません。</p></div>
    <div id="im-body"></div></div>`);
  const w = $('#im-wrap');
  w.addEventListener('change', async e => {
    if (e.target.id === 'im-file') {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try {
        const text = C.decodeCsv(new Uint8Array(await f.arrayBuffer()));
        const parsed = C.parseStatement(text);
        if (!parsed.rows.length) throw new Error('empty');
        const payer = (local.importPayer || {})[parsed.source] || 'common';
        im = { file: f.name, parsed, plan: C.planImport(st, parsed), payer, includeDup: false, includeSame: false, includeIncome: false, filter: 'check', cats: {} };
        renderImport();
      } catch (err) { $('#im-body').innerHTML = `<p class="err">${err.message === 'format' ? 'このCSVの形式を読み取れませんでした。利用日・利用先（店名）・金額の列がある明細CSVを選んでください。' : 'CSVを読み込めませんでした。'}</p>`; }
    }
    if (e.target.dataset.k === 'cat') { im.cats[e.target.dataset.key] = e.target.value; renderImportFoot(); }
    if (e.target.id === 'im-dup') { im.includeDup = e.target.checked; renderImport(); }
    if (e.target.id === 'im-inc') { im.includeIncome = e.target.checked; renderImport(); }
    if (e.target.id === 'im-same') { im.includeSame = e.target.checked; renderImport(); }
  });
  w.addEventListener('segchange', e => {
    const n = e.target.dataset.seg;
    if (n === 'im-payer') { im.payer = segVal(w, 'im-payer'); }
    if (n === 'im-filter') { im.filter = segVal(w, 'im-filter'); renderImport(); }
  });
  w.addEventListener('click', async e => {
    if (!e.target.closest('[data-act=im-go]')) return;
    const res = C.applyImport(st, im.plan, { payer: im.payer, source: im.parsed.source, includeDup: im.includeDup, includeSame: im.includeSame, includeIncome: im.includeIncome, cats: im.cats });
    C.dedupeImports(st);
    // 選び直したカテゴリは店ごとに覚える（次からその店は自動で同じカテゴリ）
    let learned = 0;
    for (const [key, cat] of Object.entries(im.cats)) { const x = im.plan.find(p => p.key === key); if (x && cat !== x.cat) { C.saveRule(st, key, cat); learned++; } }
    local.importPayer = { ...(local.importPayer || {}), [im.parsed.source]: im.payer }; saveLocal();
    C.postFixed(st, nowYm());
    toast(`${res.count}件（${yen(res.total)}）を計上しました${learned ? `。${learned}店のカテゴリを覚えました` : ''}`);
    const last = im.plan.map(x => x.date).sort().at(-1); if (last) month = C.ymOf(last);
    go('list');
  });
}
function importTargets() { return im.plan.filter(x => (x.status === 'new' || (x.status === 'dup' && im.includeDup) || (x.status === 'same' && im.includeSame)) && (x.dir === 'out' || im.includeIncome)); }
function renderImport() {
  const P = im.plan, by = s => P.filter(x => x.status === s), sum = a => a.reduce((t, x) => t + x.amount, 0);
  const dates = P.map(x => x.date).sort(), outs = P.filter(x => x.dir === 'out'), ins = P.filter(x => x.dir === 'in' && x.status === 'new');
  const dup = by('dup'), done = by('imported'), closed = by('closed'), same = by('same');
  const groups = new Map();
  for (const x of importTargets().filter(x => x.dir === 'out')) {
    const g = groups.get(x.key) || { key: x.key, store: x.store, n: 0, sum: 0, cat: x.cat, how: x.how }; g.n++; g.sum += x.amount; groups.set(x.key, g);
  }
  const need = g => g.how === 'mixed' || g.how === 'unknown' || (im.cats[g.key] || g.cat) === C.UNCAT;
  let list = [...groups.values()].sort((a, b) => (need(b) - need(a)) || b.n - a.n);
  const needN = list.filter(need).length;
  if (im.filter === 'check') list = list.filter(need);
  $('#im-body').innerHTML = `
    <div class="panel"><h2>${esc(im.parsed.source)}</h2>
      <p class="sub" style="margin:4px 0 8px">${esc(im.file)}・${esc(dates[0].replace(/-/g, '/'))}〜${esc(dates.at(-1).replace(/-/g, '/'))}・${P.length}件（${yen(sum(outs))}）</p>
      <div class="cats">
        <span><b>新しく計上する</b></span><span class="amt"><b>${by('new').filter(x => x.dir === 'out').length}件 ${yen(sum(by('new').filter(x => x.dir === 'out')))}</b></span>
        <span>記録済みと思われる（同じ金額で前後3日以内の記録あり）</span><span class="amt">${dup.length}件 ${yen(sum(dup))}</span>
        <span>全く同じ明細の2件目以降（同じ日・同じ店・同じ金額）</span><span class="amt">${same.length}件 ${yen(sum(same))}</span>
        <span>前に取り込み済み</span><span class="amt">${done.length}件</span>
        ${closed.length ? `<span>締め済みの月（取り込めません）</span><span class="amt">${closed.length}件</span>` : ''}
        ${im.parsed.skipped.length ? `<span>取消・解約で除外</span><span class="amt">${im.parsed.skipped.length}件</span>` : ''}
      </div>
      ${dup.length ? `<label class="check" style="margin-top:8px"><input type="checkbox" id="im-dup" ${im.includeDup ? 'checked' : ''}> 記録済みと思われる ${dup.length}件も取り込む（ふつうは外したまま）</label>
        <details><summary>記録済みと思われる明細を見る</summary>${dup.map(x => `<div class="row" style="border-bottom:1px solid var(--line);padding:4px 0;font-size:14px"><span>${esc(x.date.slice(5).replace('-', '/'))} ${esc(x.store)}</span><span class="num">${yen(x.amount)} ↔ 記録「${esc(x.match.store || x.match.cat || '')}」${esc(String(x.match.date).slice(5).replace('-', '/'))}</span></div>`).join('')}</details>` : ''}
      ${same.length ? `<label class="check" style="margin-top:8px"><input type="checkbox" id="im-same" ${im.includeSame ? 'checked' : ''}> 全く同じ明細の2件目以降も取り込む（同じ物を本当に2回買ったときだけ）</label>
        <details><summary>全く同じ明細を見る</summary>${same.map(x => `<div class="row" style="border-bottom:1px solid var(--line);padding:4px 0;font-size:14px"><span>${esc(x.date.slice(5).replace('-', '/'))} ${esc(x.store)}</span><span class="num">${yen(x.amount)}</span></div>`).join('')}</details>` : ''}
      ${ins.length ? `<label class="check"><input type="checkbox" id="im-inc" ${im.includeIncome ? 'checked' : ''}> 入金 ${ins.length}件（${yen(sum(ins))}）を「その他の収入」として取り込む</label>` : ''}
    </div>
    <div class="panel"><span class="label">このカード・口座の引き落とし元（個人の口座なら月末に清算できます）</span>${seg('im-payer', im.payer, payerOpts())}</div>
    <div class="panel"><div class="row"><h2>店ごとのカテゴリ</h2><span class="sub">${groups.size}店</span></div>
      <p class="sub" style="margin:4px 0 8px">店の名前からカテゴリを自動で決めています。直すと、その店の明細すべてに反映し、次からも覚えます。</p>
      ${seg('im-filter', im.filter, [['check', `要確認だけ（${needN}店）`], ['all', 'すべての店']])}
      <div style="margin-top:8px">${list.map(g => `<div class="row" style="border-bottom:1px solid var(--line);padding:8px 0;align-items:center;flex-wrap:nowrap">
        <span style="flex:1;min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(g.store)}</b><span class="sub">${g.n}件・${yen(g.sum)}${g.how === 'mixed' ? '・いろいろ買える店' : g.how === 'unknown' ? '・自動で決められない店' : g.how === 'learned' ? '・前に覚えた' : ''}</span></span>
        <select data-k="cat" data-key="${esc(g.key)}" style="width:9.5em;${need(g) && !im.cats[g.key] ? 'border-color:var(--acc);background:var(--warn)' : ''}">${catOptions(im.cats[g.key] || g.cat)}</select></div>`).join('') || '<p class="sub">要確認の店はありません</p>'}</div></div>
    <div id="im-foot"></div>`;
  renderImportFoot();
}
function renderImportFoot() {
  const t = importTargets(), sum = t.reduce((a, x) => a + x.amount, 0);
  const unc = t.filter(x => x.dir === 'out' && (im.cats[x.key] || x.cat) === C.UNCAT).length;
  $('#im-foot').innerHTML = `${unc ? `<p class="note warn">未分類のまま取り込む明細が ${unc}件あります。あとで一覧の「未分類」から直せます。</p>` : ''}
    <div class="actions"><button class="primary" data-act="im-go" ${t.length ? '' : 'disabled'}>${t.length}件（${yen(sum)}）を計上する</button></div>`;
}

/* ---------- 収入 ---------- */
function openIncome(rec, init = {}) {
  const r = rec || { date: init.date || today(), amount: '', person: ownerOf(), itype: 'salary', memo: '' };
  ed = { kind: 'income', id: rec?.id, locked: rec && st.isClosed(C.ymOf(rec.date)) };
  editShell(rec ? '収入の編集' : '収入を記録', `${rec ? lockedNote(rec.date) : ''}<form class="panel" id="ed-form" novalidate>
    ${seg('person', r.person, [['a', pname('a')], ['b', pname('b')], ['common', '共通']])}
    <div class="grid2" style="margin-top:12px"><label class="field"><span class="label">日付</span><input type="date" id="i-date" value="${esc(r.date)}"></label>
      <label class="field"><span class="label">金額（円）</span><input class="n yen" id="i-amt" inputmode="numeric" value="${esc(r.amount)}"></label></div>
    <label class="field"><span class="label">種類</span><select id="i-type">${Object.entries(C.INCOME_TYPES).map(([k, v]) => `<option value="${k}"${k === r.itype ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="field" id="i-spbox" ${r.itype === 'bonus' ? '' : 'hidden'}><span class="label">ボーナスのうち特別費の財源にする額（残りは貯蓄扱い）</span><input class="n" id="i-sp" inputmode="numeric" value="${esc(r.toSpecial ?? '')}" placeholder="空欄なら全額"></label>
    <label class="field"><span class="label">メモ</span><input id="i-memo" value="${esc(r.memo)}"></label>
    <p class="sub">手取りに入るのは「給与（手取り）」と「その他の収入」です。扶養手当とボーナスは月の手取りに含めません。</p>
    <p class="err" id="ed-err"></p>
    ${ed.locked ? '' : `<div class="actions savebar"><button type="button" data-act="close">閉じる</button><button class="primary" type="submit">保存</button></div>${rec ? '<div class="actions delrow"><button type="button" class="danger" data-act="del">この記録を削除</button></div>' : ''}`}</form>`);
  $('#i-type').onchange = () => { $('#i-spbox').hidden = $('#i-type').value !== 'bonus'; };
  $('#ed-form').onsubmit = ev => {
    ev.preventDefault();
    const amount = parseYen($('#i-amt').value), date = $('#i-date').value, err = $('#ed-err');
    if (!date) return err.textContent = '日付を入れてください';
    if (!(amount > 0)) return err.textContent = '金額を1以上の数字で入れてください';
    if (blockClosed(date, err)) return;
    const sp = parseYen($('#i-sp').value);
    const out = { id: ed.id || uid(), kind: 'income', date, amount, person: segVal($('#v-edit'), 'person'), itype: $('#i-type').value, memo: $('#i-memo').value.trim() };
    if (out.itype === 'bonus' && sp !== null && !Number.isNaN(sp)) out.toSpecial = Math.min(sp, amount);
    st.put(out); afterSave(date, '保存しました', 'home');
  };
  $('[data-act=del]', $('#v-edit'))?.addEventListener('click', () => delRec(ed.id, '収入'));
}

/* ---------- 先取り貯蓄 ---------- */
function openSaving(rec, init = {}) {
  const r = rec || { date: init.date || today(), amount: init.amount || '', account: '', payer: local.payer, memo: '' };
  ed = { kind: 'saving', id: rec?.id, locked: rec && st.isClosed(C.ymOf(rec.date)) };
  editShell(rec ? '先取り貯蓄の編集' : '先取り貯蓄を記録', `${rec ? lockedNote(rec.date) : ''}<form class="panel" id="ed-form" novalidate>
    <p class="sub" style="margin-top:0">月の初めに、貯蓄口座へ移す額を先に記録します。残りで生活する考え方です。</p>
    <div class="grid2"><label class="field"><span class="label">日付</span><input type="date" id="v-date" value="${esc(r.date)}"></label>
      <label class="field"><span class="label">金額（円）</span><input class="n yen" id="v-amt" inputmode="numeric" value="${esc(r.amount)}"></label></div>
    <label class="field"><span class="label">口座・積立先</span><input id="v-acc" value="${esc(r.account)}" placeholder="例：定期預金、NISA"></label>
    ${seg('payer', r.payer || 'common', payerOpts())}
    <label class="field" style="margin-top:12px"><span class="label">メモ</span><input id="v-memo" value="${esc(r.memo || '')}"></label>
    <p class="err" id="ed-err"></p>
    ${ed.locked ? '' : `<div class="actions savebar"><button type="button" data-act="close">閉じる</button><button class="primary" type="submit">保存</button></div>${rec ? '<div class="actions delrow"><button type="button" class="danger" data-act="del">この記録を削除</button></div>' : ''}`}</form>`);
  $('#ed-form').onsubmit = ev => {
    ev.preventDefault();
    const amount = parseYen($('#v-amt').value), date = $('#v-date').value, err = $('#ed-err');
    if (!date) return err.textContent = '日付を入れてください';
    if (!(amount > 0)) return err.textContent = '金額を1以上の数字で入れてください';
    if (blockClosed(date, err)) return;
    st.put({ ...(rec || {}), id: ed.id || uid(), kind: 'saving', date, amount, account: $('#v-acc').value.trim(), payer: segVal($('#v-edit'), 'payer'), memo: $('#v-memo').value.trim() });
    afterSave(date, '保存しました', 'home');
  };
  $('[data-act=del]', $('#v-edit'))?.addEventListener('click', () => delRec(ed.id, '貯蓄の記録'));
}

/* ---------- ふるさと納税 ---------- */
function openFurusato(rec, init = {}) {
  const r = rec || { date: init.date || today(), city: '', amount: '', onestop: true, memo: '' };
  ed = { kind: 'furusato', id: rec?.id, locked: rec && st.isClosed(C.ymOf(rec.date)) };
  editShell(rec ? 'ふるさと納税の編集' : 'ふるさと納税を記録', `${rec ? lockedNote(rec.date) : ''}<form class="panel" id="ed-form" novalidate>
    <div class="grid2"><label class="field"><span class="label">寄付した日</span><input type="date" id="z-date" value="${esc(r.date)}"></label>
      <label class="field"><span class="label">寄付額（円）</span><input class="n yen" id="z-amt" inputmode="numeric" value="${esc(r.amount)}"></label></div>
    <label class="field"><span class="label">自治体</span><input id="z-city" value="${esc(r.city)}" placeholder="例：〇〇県△△市"></label>
    <label class="check"><input type="checkbox" id="z-one" ${r.onestop ? 'checked' : ''}> ワンストップ特例を申請する（した）</label>
    <label class="field"><span class="label">返礼品・メモ</span><input id="z-memo" value="${esc(r.memo || '')}"></label>
    <p class="sub">特別費として集計します。</p><p class="err" id="ed-err"></p>
    ${ed.locked ? '' : `<div class="actions savebar"><button type="button" data-act="close">閉じる</button><button class="primary" type="submit">保存</button></div>${rec ? '<div class="actions delrow"><button type="button" class="danger" data-act="del">この記録を削除</button></div>' : ''}`}</form>`);
  $('#ed-form').onsubmit = ev => {
    ev.preventDefault();
    const amount = parseYen($('#z-amt').value), date = $('#z-date').value, err = $('#ed-err');
    if (!date) return err.textContent = '日付を入れてください';
    if (!(amount > 0)) return err.textContent = '寄付額を入れてください';
    if (!$('#z-city').value.trim()) return err.textContent = '自治体名を入れてください';
    if (blockClosed(date, err)) return;
    st.put({ id: ed.id || uid(), kind: 'furusato', date, amount, city: $('#z-city').value.trim(), onestop: $('#z-one').checked, memo: $('#z-memo').value.trim() });
    afterSave(date, '保存しました', 'year');
  };
  $('[data-act=del]', $('#v-edit'))?.addEventListener('click', () => delRec(ed.id, 'ふるさと納税の記録'));
}

/* ---------- 固定費 ---------- */
function openFixed(rec) {
  const r = rec || { name: '', amount: '', cat: '住居', payer: 'common', day: 27, freq: 'monthly', active: true };
  ed = { kind: 'fixed', id: rec?.id, locked: false };
  editShell(rec ? '固定費の編集' : '固定費を追加', `<form class="panel" id="ed-form" novalidate>
    <label class="field"><span class="label">名前</span><input id="x-name" value="${esc(r.name)}" placeholder="例：家賃、生命保険、お小遣い（ひで）"></label>
    <div class="grid2"><label class="field"><span class="label">金額（円）</span><input class="n yen" id="x-amt" inputmode="numeric" value="${esc(r.amount)}"></label>
      <label class="field"><span class="label">計上する日</span><input class="n" id="x-day" inputmode="numeric" value="${esc(r.day)}"></label></div>
    <label class="field"><span class="label">カテゴリ</span><select id="x-cat">${catOptions(r.cat, { saving: true, uncat: false })}</select></label>
    <label class="field"><span class="label">頻度</span><select id="x-freq">${Object.entries(FREQ).map(([k, v]) => `<option value="${k}"${k === r.freq ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <span class="label">支払う人</span>${seg('payer', r.payer, payerOpts())}
    <label class="check" style="margin-top:8px"><input type="checkbox" id="x-act" ${r.active ? 'checked' : ''}> 自動で計上する</label>
    <p class="sub">水道のように2か月に1回の請求は「隔月」を選びます。カテゴリを「先取り貯蓄」にすると、毎月の先取り貯蓄として計上します。</p>
    <p class="err" id="ed-err"></p>
    <div class="actions savebar"><button type="button" data-act="close">閉じる</button><button class="primary" type="submit">保存</button></div>${rec ? '<div class="actions delrow"><button type="button" class="danger" data-act="del">この記録を削除</button></div>' : ''}</form>`);
  $('#ed-form').onsubmit = ev => {
    ev.preventDefault();
    const amount = parseYen($('#x-amt').value), day = parseInt($('#x-day').value, 10), err = $('#ed-err');
    if (!$('#x-name').value.trim()) return err.textContent = '名前を入れてください';
    if (!(amount > 0)) return err.textContent = '金額を入れてください';
    if (!(day >= 1 && day <= 31)) return err.textContent = '計上する日は1〜31で入れてください';
    st.put({ ...(rec || { since: nowYm() }), id: ed.id || uid(), kind: 'fixed', name: $('#x-name').value.trim(), amount, day, cat: $('#x-cat').value, freq: $('#x-freq').value, payer: segVal($('#v-edit'), 'payer'), active: $('#x-act').checked });
    const n = C.postFixed(st, nowYm());
    toast(n ? `保存し、今月分を計上しました` : '保存しました（来月以降に反映）'); go('settings');
  };
  $('[data-act=del]', $('#v-edit'))?.addEventListener('click', async () => {
    if (!(await confirmBox('この固定費を一覧から削除します。すでに計上した月の記録は残ります。', '削除する'))) return;
    st.del(ed.id); go('settings');
  });
}

/* ---------- 支出（レシート・明細つき手入力） ---------- */
function openExpense(rec, init = {}) {
  const r = rec || { date: init.date || today(), store: init.store || '', total: init.total ?? '', payer: local.payer, cat: C.UNCAT, lines: [], memo: '', tax: '' };
  ed = { kind: 'expense', id: rec?.id, rec, items: (r.lines || []).map(l => ({ ...l })), imageBlob: null, imageUrl: null, hadImage: !!rec?.hasImage,
    locked: rec && st.isClosed(C.ymOf(rec.date)), source: rec?.source || init.source || 'manual', conf: {} };
  editShell(rec ? '支出の詳細' : init.receipt ? 'レシートの確認' : '支出を記録', `${rec ? lockedNote(rec.date) : ''}
    <div class="status" id="e-status" hidden><span id="e-stat"></span><div class="progress" id="e-prog"><i></i></div><div class="actions" id="e-statact"></div></div>
    <div class="edit" id="e-edit">
      <div class="imgbox" id="e-imgbox" hidden><img id="e-img" alt="レシート画像"><span class="hint">画像をタップで拡大・縮小</span></div>
      <form id="ed-form" novalidate>
        <div class="panel">
          <div class="grid2">
            <label class="field"><span class="label">日付</span><input type="date" id="e-date" value="${esc(r.date)}"><span class="fhint" id="h-date"></span></label>
            <label class="field"><span class="label">支払合計額（円）</span><input class="n yen" id="e-total" inputmode="numeric" value="${esc(r.total)}"><span class="fhint" id="h-total"></span></label>
          </div>
          <label class="field"><span class="label">店名</span><input id="e-store" value="${esc(r.store)}"><span class="fhint" id="h-store"></span></label>
          <span class="label">支払い元（個人の口座で払ったら本人。月末に清算できます）</span>${seg('payer', r.payer || local.payer, payerOpts())}
          <div class="grid2" style="margin-top:12px">
            <label class="field" id="e-catbox"><span class="label">カテゴリ（明細がないとき）</span><select id="e-cat">${catOptions(r.cat)}</select></label>
            <label class="field"><span class="label">うち消費税（読み取り値・参考）</span><input class="n" id="e-tax" inputmode="numeric" value="${esc(r.tax ?? '')}"></label>
          </div>
          <label class="field"><span class="label">メモ</span><input id="e-memo" value="${esc(r.memo || '')}"></label>
        </div>
        <div class="panel">
          <div class="row"><h2>品目</h2><span class="sub">品目ごとにカテゴリを選べます</span></div>
          <p class="note warn" id="e-chk" hidden></p>
          <div class="item ihead"><span>品名</span><span>数量</span><span style="text-align:right">金額</span><span>カテゴリ</span><span></span><span></span></div>
          <div id="e-items"></div>
          <div class="actions"><button type="button" data-act="additem">＋ 行を追加</button><button type="button" data-act="allcat" ${ed.locked ? 'hidden' : ''}>全行を同じカテゴリに</button></div>
          <div class="compare"><div><span class="label">品目の合計</span><span class="amt" id="e-sum"></span></div><div><span class="label">支払合計額</span><span class="amt" id="e-tot"></span></div><div id="e-diffbox"><span class="label">差額</span><span class="amt" id="e-diff"></span></div></div>
          <p class="note" id="e-diffnote"></p>
          <div class="alloc" id="e-alloc"></div>
          <details id="e-rawbox" hidden><summary>読み取ったテキストを見る</summary><pre id="e-raw"></pre></details>
        </div>
        <p class="err" id="ed-err" role="alert"></p>
        ${ed.locked ? '' : `<div class="actions savebar"><button type="button" data-act="close">閉じる</button><button class="primary" type="submit">保存</button></div>${rec ? '<div class="actions delrow"><button type="button" class="danger" data-act="del">この記録を削除</button></div>' : ''}`}
        ${rec ? `<div class="actions"><button type="button" data-act="tpl">テンプレートに登録</button></div>` : ''}
        <p class="note">集計には支払合計額を使います。品目の合計との差額（税・値引き・読み漏れ）は、品目のカテゴリの金額の比率で割り振ります。差額があっても保存できます。</p>
      </form>
    </div>`);
  renderItems();
  if (rec?.hasImage) IDB.get(rec.id).then(b => { if (b && ed && ed.id === rec.id) setImage(URL.createObjectURL(b)); });
  bindExpense();
}
function itemRow(it, i) {
  const neg = typeof it.amount === 'number' && it.amount < 0;
  return `<div class="item${it.flag ? ' chk' : ''}" data-i="${i}">
    <input class="nm" data-k="name" value="${esc(it.name)}" placeholder="品名" aria-label="品名${i + 1}">
    <input class="qt n" data-k="qty" value="${esc(it.qty ?? '')}" inputmode="numeric" placeholder="数量" aria-label="数量${i + 1}">
    <input class="am n yen${neg ? ' neg' : ''}" data-k="amount" value="${esc(it.amount ?? '')}" inputmode="numeric" placeholder="金額" aria-label="金額${i + 1}">
    <select class="ct" data-k="cat" aria-label="カテゴリ${i + 1}">${catOptions(it.cat)}</select>
    <button type="button" class="sign" data-act="sign" aria-label="プラスとマイナスを切り替え">±</button>
    <button type="button" class="del" data-act="delitem" aria-label="この行を削除">×</button>
    ${it.flag ? `<span class="flag">${esc(it.flag)}</span>` : ''}</div>`;
}
function readItems() {
  $$('#e-items .item').forEach(row => {
    const it = ed.items[+row.dataset.i]; if (!it) return;
    it.name = $('[data-k=name]', row).value; it.qty = $('[data-k=qty]', row).value; it.cat = $('[data-k=cat]', row).value;
    const raw = $('[data-k=amount]', row).value, a = parseYen(raw);
    it.amount = a === null ? '' : Number.isNaN(a) ? raw : a;
  });
}
function renderItems() {
  $('#e-items').innerHTML = ed.items.map(itemRow).join('') || '<div class="empty" style="padding:10px">品目はありません（任意）。明細がないときは上のカテゴリが使われます。</div>';
  const n = ed.items.filter(x => x.flag).length;
  $('#e-chk').hidden = !n; $('#e-chk').textContent = n ? `色の付いた ${n} 行は、読み取りに自信がないかカテゴリが未選択です。画像と見比べて確認してください（直すと色が消えます）。` : '';
  if (ed.locked) $$('#e-items input, #e-items select, #e-items button').forEach(x => x.disabled = true);
  fmtYenInputs($('#v-edit'));
  updateCompare();
}
function updateCompare() {
  readItems();
  const has = ed.items.some(it => typeof it.amount === 'number');
  $('#e-catbox').style.visibility = has ? 'hidden' : 'visible';
  const sum = ed.items.reduce((a, it) => a + (typeof it.amount === 'number' ? it.amount : 0), 0);
  const t = parseYen($('#e-total').value), tot = typeof t === 'number' && !Number.isNaN(t) ? t : null;
  $('#e-sum').textContent = yen(sum); $('#e-tot').textContent = tot === null ? '—' : yen(tot);
  const box = $('#e-diffbox'), note = $('#e-diffnote');
  if (tot === null || !has) { $('#e-diff').textContent = '—'; box.classList.remove('diff'); note.className = 'note'; note.textContent = ''; }
  else {
    const d = tot - sum;
    $('#e-diff').textContent = d === 0 ? '¥0' : (d > 0 ? '+' : '') + yen(d);
    box.classList.toggle('diff', d !== 0); note.className = d ? 'note warn' : 'note';
    note.textContent = d ? `差額 ${yen(Math.abs(d))}：外税、値引き・クーポン、読み漏れがないか画像と見比べてください。このまま保存すると、差額はカテゴリの比率で割り振ります。` : '品目の合計と支払合計額が一致しています。';
  }
  if (tot !== null) {
    const m = C.alloc({ total: tot, cat: $('#e-cat').value, lines: ed.items.filter(it => typeof it.amount === 'number') });
    $('#e-alloc').innerHTML = [...m].map(([c, v]) => `<span class="chip" style="--c:${catColor(c)};font-size:13px;padding:2px 8px">${esc(c)} ${esc(yen(v))}</span>`).join('');
  } else $('#e-alloc').innerHTML = '';
}
function setImage(url) { if (ed.imageUrl && ed.imageUrl !== url) URL.revokeObjectURL(ed.imageUrl); ed.imageUrl = url; $('#e-img').src = url; $('#e-imgbox').hidden = false; $('#e-edit').classList.add('has-img'); }
function bindExpense() {
  const v = $('#v-edit');
  $('#e-imgbox').onclick = () => $('#e-imgbox').classList.toggle('zoom');
  $('#e-items').addEventListener('input', clearFlag);
  $('#e-items').addEventListener('change', clearFlag);
  function clearFlag(e) {
    const row = e.target.closest('.item');
    if (e.target.dataset.k === 'amount') { const x = parseYen(e.target.value); e.target.classList.toggle('neg', typeof x === 'number' && x < 0); }
    if (row && row.classList.contains('chk')) { const it = ed.items[+row.dataset.i]; if (it) it.flag = ''; row.classList.remove('chk'); $('.flag', row)?.remove(); const n = ed.items.filter(x => x.flag).length; $('#e-chk').hidden = !n; $('#e-chk').textContent = n ? `色の付いた ${n} 行は、読み取りに自信がないかカテゴリが未選択です。画像と見比べて確認してください（直すと色が消えます）。` : ''; }
    updateCompare();
  }
  $('#e-total').oninput = () => { $('#h-total').textContent = ''; updateCompare(); };
  $('#e-cat').onchange = updateCompare;
  $('#e-date').oninput = () => { $('#h-date').textContent = ''; };
  $('#e-store').oninput = () => { $('#h-store').textContent = ''; };
  v.onclick = async e => {
    const b = e.target.closest('button[data-act]'); if (!b || b.disabled) return;
    const a = b.dataset.act;
    if (a === 'close') return;
    if (a === 'delitem' || a === 'sign') {
      readItems(); const i = +b.closest('.item').dataset.i;
      if (a === 'delitem') ed.items.splice(i, 1); else if (typeof ed.items[i].amount === 'number') ed.items[i].amount = -ed.items[i].amount;
      renderItems();
    }
    if (a === 'additem') { readItems(); ed.items.push({ name: '', qty: '', amount: '', cat: ed.items.at(-1)?.cat || C.UNCAT }); renderItems(); $$('#e-items .item').at(-1).querySelector('input').focus(); }
    if (a === 'allcat') {
      readItems(); const c = ed.items.find(it => it.cat && it.cat !== C.UNCAT)?.cat || '食費';
      ed.items.forEach(it => { it.cat = c; if (/カテゴリ/.test(it.flag || '')) it.flag = ''; }); renderItems(); toast(`全行を「${c}」にしました。違う行だけ直してください`);
    }
    if (a === 'del') delRec(ed.id, '支出');
    if (a === 'tpl') {
      const r = st.get(ed.id); const cat = r.cat && r.cat !== C.UNCAT ? r.cat : [...C.alloc(r)].sort((x, y) => y[1] - x[1])[0][0];
      const withAmt = await confirmBox(`「${r.store || cat}・${cat}」をテンプレートに登録します。金額 ${yen(r.total)} も固定しますか？（固定すると1タップで記録できます）`, '金額も固定する', false, false, '金額は固定しない');
      st.put({ id: uid(), kind: 'tpl', store: r.store || '', label: r.store || cat, cat, amount: withAmt ? r.total : 0, payer: r.payer, order: Date.now() });
      toast('テンプレートに登録しました');
    }
    if (a === 'retry-ai') readReceipt('ai');
    if (a === 'retry-ocr') readReceipt('ocr');
    if (a === 'stop') abortAI();
  };
  $('#ed-form').onsubmit = async ev => {
    ev.preventDefault(); readItems();
    const err = $('#ed-err'); err.textContent = '';
    const date = $('#e-date').value, total = parseYen($('#e-total').value);
    if (!date) return err.textContent = '日付を入れてください';
    if (total === null || Number.isNaN(total) || total < 0) return err.textContent = '支払合計額を0以上の数字で入れてください';
    const bad = ed.items.findIndex(it => it.amount !== '' && typeof it.amount !== 'number');
    if (bad >= 0) return err.textContent = `${bad + 1}行目の金額は数字で入れてください`;
    if (blockClosed(date, err)) return;
    const lines = ed.items.filter(it => String(it.name).trim() || typeof it.amount === 'number')
      .map(it => ({ name: String(it.name).trim(), qty: /^\d+$/.test(String(it.qty).trim()) ? +it.qty : String(it.qty || '').trim(), amount: typeof it.amount === 'number' ? it.amount : '', cat: it.cat || C.UNCAT }));
    const hasAmt = lines.some(l => typeof l.amount === 'number');
    let cat = $('#e-cat').value;
    if (hasAmt) cat = [...C.alloc({ total, lines: lines.filter(l => typeof l.amount === 'number') })].sort((x, y) => y[1] - x[1])[0][0];
    const old = ed.id ? st.get(ed.id) : null;
    const rec = { ...(old || {}), id: ed.id || uid(), kind: 'expense', date, total, store: $('#e-store').value.trim(), payer: segVal($('#v-edit'), 'payer'),
      cat, lines, tax: parseYen($('#e-tax').value) ?? '', memo: $('#e-memo').value.trim(), source: old?.source || ed.source, hasImage: !!(ed.imageBlob || ed.hadImage) };
    if (Number.isNaN(rec.tax)) rec.tax = '';
    st.put(rec);
    if (ed.imageBlob) { const ok = await IDB.put(rec.id, ed.imageBlob); if (ok === null && !ed.hadImage) { rec.hasImage = false; st.put(rec); } }
    local.payer = rec.payer; saveLocal();
    const unc = lines.filter(l => l.cat === C.UNCAT && typeof l.amount === 'number').length + (!hasAmt && cat === C.UNCAT ? 1 : 0);
    afterSave(date, unc ? `保存しました（未分類が${unc}件あります）` : (old ? '更新しました' : '支出を記録しました'), 'home');
  };
}

/* ---------- レシート読み取り ---------- */
let aiCtl = null, curImg = null;
const abortAI = () => { try { aiCtl?.abort(); } catch (e) {} aiCtl = null; };
function setStatus(text, { busy = false, acts = [] } = {}) {
  const box = $('#e-status'); if (!box) return;
  box.hidden = !text; $('#e-stat').textContent = text; $('#e-prog').hidden = !busy;
  $('#e-statact').innerHTML = acts.map(([a, l]) => `<button type="button" data-act="${a}" style="min-height:38px;font-size:14px">${l}</button>`).join('');
}
async function loadImage(file) { const url = URL.createObjectURL(file); const img = new Image(); img.src = url; await img.decode(); return { img, url }; }
function canvasBlob(c, q = 0.9) { return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', q)); }
async function thumbBlob(img) {
  const s = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return canvasBlob(c, 0.72);
}
// AIに送る画像：紙の部分だけ切り抜き、縦長なら重なりを持たせて上下に分割（送信時に約1.2MPへ縮小されるため）
async function receiptImages(img, maxCount, maxEdge = 2200, perPart = 1.7, quality = 0.9) {
  const p = window.KOCR.findPaper(img);
  const r = p ? { x: p.x, y: p.y, w: p.w, h: p.h } : { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  const ratio = r.h / r.w, parts = Math.max(1, Math.min(maxCount || 1, 3, Math.ceil(ratio / perPart)));
  const out = [], ov = parts > 1 ? 0.06 : 0, ph = r.h / parts;
  for (let i = 0; i < parts; i++) {
    const y0 = Math.max(r.y, r.y + i * ph - ph * ov), y1 = Math.min(r.y + r.h, r.y + (i + 1) * ph + ph * ov);
    const sc = Math.min(1, maxEdge / Math.max(r.w, y1 - y0));
    const c = document.createElement('canvas'); c.width = Math.round(r.w * sc); c.height = Math.round((y1 - y0) * sc);
    c.getContext('2d').drawImage(img, r.x, y0, r.w, y1 - y0, 0, 0, c.width, c.height);
    out.push(await canvasBlob(c, quality));
  }
  return out;
}
const CAT_LIST = C.CATS.map(c => c[0]);
function aiPrompt(n) {
  return `あなたは日本のレシートを読み取る家計簿アシスタントです。${n > 1 ? `画像は1枚のレシートを上から順に${n}分割したもので、境目の行は重なっています。重複した行は1回だけ数えてください。` : '画像は1枚のレシートです。'}
次の形のJSONだけを返してください（説明文は不要）。
{"date":"YYYY-MM-DD または null","store":"店名 または null","total":支払合計額の整数 または null,"tax":消費税額の整数 または null,
 "items":[{"name":"品名","qty":数量の整数 または null,"amount":その行の合計金額の整数,"category":"カテゴリ","confidence":0〜1}],
 "confidence":{"date":0〜1,"store":0〜1,"total":0〜1}}
ルール：
- total は実際に支払った合計（「合計」「お支払」）。小計・お預り・お釣り・ポイント残高は使わない。
- 小計・消費税・合計・お預り・お釣り・支払方法の行は items に入れない。
- amount はその行の合計額（単価×数量）。数量の行が品名の次の行にあっても1つの品目にまとめる。
- 値引き・割引・クーポンはマイナス金額の行にし、category は値引きの対象の品目と同じにする。
- 半角カタカナは全角にし、略された品名は一般的な名前に直す（例：ｷﾞｭｳﾆｭｳ→牛乳）。確信がなければ印字どおりにする。
- 読めない数量は null。推測で埋めない。読み取りに自信がない項目は confidence を低く（0.6未満）する。
- category は次のどれか1つ：${CAT_LIST.join('、')}、${C.UNCAT}。スーパーの食品は食費、洗剤・ティッシュ等は日用品、薬は医療費、飲食店での飲食は外食。迷ったら${C.UNCAT}。
- 和暦は西暦に直す（令和7年＝2025年）。
- 最後に確かめる：items の amount の合計（値引き込み）が total と合うか（外税の店は合計＋消費税＝total）。合わないときは画像を読み直す。それでも合わなければ total の confidence を下げる。日付は印字された曜日と矛盾しないか確かめる。`;
}
function cleanAI(o) {
  const int = v => { const n = typeof v === 'number' ? v : parseYen(v); return Number.isFinite(n) ? Math.round(n) : null; };
  const conf = v => (typeof v === 'number' && v >= 0 && v <= 1 ? v : 1);
  const date = typeof o?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : '';
  const items = Array.isArray(o?.items) ? o.items.slice(0, 80).map(it => ({
    name: String(it?.name ?? '').slice(0, 60), qty: Number.isInteger(it?.qty) && it.qty > 0 ? it.qty : '',
    amount: int(it?.amount) ?? '', cat: CAT_LIST.includes(it?.category) ? it.category : C.UNCAT, c: conf(it?.confidence) })) : [];
  return { date, store: typeof o?.store === 'string' ? o.store.slice(0, 60) : '', total: int(o?.total), tax: int(o?.tax), items,
    cf: { date: conf(o?.confidence?.date), store: conf(o?.confidence?.store), total: conf(o?.confidence?.total) } };
}
function applyResult(r, how) {
  if (r.date) $('#e-date').value = r.date;
  if (r.store) $('#e-store').value = r.store;
  $('#e-total').value = r.total == null ? '' : String(r.total);
  $('#e-tax').value = r.tax == null ? '' : String(r.tax);
  ed.items = r.items.map(it => {
    let flag = it.flag || '';
    if (!flag && it.c != null && it.c < 0.7) flag = `読み取りに自信がありません（${Math.round(it.c * 100)}%）`;
    if (it.amount === '' || it.amount == null) flag = flag || '金額を読み取れませんでした';
    if (it.cat === C.UNCAT) flag = (flag ? flag + '／' : '') + 'カテゴリを選んでください';
    return { name: it.name, qty: it.qty, amount: it.amount, cat: it.cat, flag };
  });
  const low = (k, ok, msg) => { $('#h-' + k).textContent = ok ? '' : msg; };
  low('date', r.date && r.cf.date >= 0.7, r.date ? '読み取りに自信がありません。確認してください' : '読み取れませんでした。入力してください');
  low('store', r.store && r.cf.store >= 0.7, r.store ? '読み取りに自信がありません' : '読み取れませんでした');
  // 品目の合計（値引き込み）と支払合計が合わないときは、合計欄に確認の印を出す（外税なら品目の合計＋消費税＝合計）
  const amts = r.items.map(it => it.amount), allNum = amts.length > 0 && amts.every(a => typeof a === 'number');
  const sumAmt = allNum ? amts.reduce((a, b) => a + b, 0) : 0;
  const sumOk = r.total == null || !allNum || Math.abs(sumAmt - r.total) <= 1 || (r.tax != null && Math.abs(sumAmt + r.tax - r.total) <= 1);
  low('total', r.total != null && r.cf.total >= 0.7 && sumOk, r.total == null ? '読み取れませんでした。入力してください' : '読み取りに自信がないか、他の行と一致しません。確認してください');
  renderItems();
  const flagged = ed.items.filter(x => x.flag).length;
  const pre = how !== 'AI' && fallbackWhy ? `${fallbackWhy}ため、` : ''; fallbackWhy = '';
  const noKey = how !== 'AI' && !aiAvailable() && local.aiMode !== 'ocr' ? '　※AIのキーが未登録のため、精度の低い端末内OCRで読みました。「設定 → レシートの読み取り」でGeminiを選ぶと、無料のキーでAIの読み取りが使えます。' : '';
  let timing = '';
  if (readTimes && readTimes.calls.length) {
    const T = readTimes, ok = T.calls.find(c => c.ok), waited = T.calls.filter(c => !c.ok).reduce((a, c) => a + c.ms, 0);
    const total = performance.now() - T.start;
    timing = `　〔かかった時間：合計${sec(total)}秒（画像の読み込み${sec(T.load)}・準備${sec(T.prep)}・AI${ok ? sec(ok.ms) : '-'}秒${waited || T.calls.length > 1 ? `・混雑の待ちと読み直し${sec(total - T.load - T.prep - (ok ? ok.ms : 0))}秒` : ''}）、${ok ? (GEMINI_NAMES[ok.model] || ok.model) : ''}、画像${T.parts}枚・${T.kb}KB〕`;
  }
  readTimes = null;
  setStatus(`${pre}${how}で読み取りました。${flagged ? `色の付いた${flagged}行を確認して` : '内容を確認して'}「保存」を押してください。${noKey}${timing}`, { acts: how === 'AI' ? [['retry-ocr', '端末内OCRで読み直す']] : aiAvailable() ? [['retry-ai', 'AIで読み直す']] : [] });
}
async function readViaAI(img) {
  const sample = await cap('sample');
  if (!sample) throw { code: 'unavailable' };
  const lim = await sample.limits().catch(() => null);
  if (!lim?.images) throw { code: 'images_unavailable' };
  const imgs = await receiptImages(img, lim.images.maxCount);
  aiCtl = new AbortController();
  setStatus('AIで読み取り中…（10〜60秒ほどかかります）', { busy: true, acts: [['stop', '中止']] });
  const o = await sample.json(aiPrompt(imgs.length), { images: imgs, modelTier: 'default', signal: aiCtl.signal });
  aiCtl = null;
  return cleanAI(o);
}
// 自分たちで置いた版：読み取りに使うAI（Claude／Gemini）を選び、そのスマホの持ち主のAPIキーで呼ぶ
const PROVIDERS = {
  claude: { name: 'Claude（Anthropic）', keyName: 'apiKey', modelName: 'model', keyRe: /^sk-ant-[A-Za-z0-9_-]{20,}$/, keyHint: 'sk-ant- で始まるキー',
    models: { 'claude-sonnet-5-5': '高精度（Sonnet 5.5・1枚あたり約2〜3円）', 'claude-haiku-5-5': '節約（Haiku 5.5・1枚あたり1円未満）' } },
  gemini: { name: 'Gemini（Google）', keyName: 'geminiKey', modelName: 'gmodel', keyRe: /^(AQ\.[A-Za-z0-9_.-]{20,}|AIza[A-Za-z0-9_-]{30,})$/, keyHint: 'AQ. で始まるキー（古いキーは AIza…）',
    models: { 'gemini-3.8-flash': '無料で使える（Gemini 3.8 Flash・無料枠は1日20枚ほどまで）', 'gemini-3.5-flash-lite': '速さ優先（Gemini 3.5 Flash-Lite・無料・精度はやや下がる）', 'gemini-4-argon': '高精度（Gemini 4 Argon・有料のキーのみ・1枚あたり約3〜4円）' } },
};
// まだ選んでいなければ、Claudeのキーがある人はClaude、ない人は無料のキーで使えるGeminiを初めに表示する
const provider = () => PROVIDERS[local.provider] ? local.provider : (local.apiKey ? 'claude' : 'gemini');
const keyOf = pv => local[PROVIDERS[pv].keyName] || '';
const modelOf = pv => { const P = PROVIDERS[pv], m = local[P.modelName]; return P.models[m] ? m : Object.keys(P.models)[0]; };
const API_MODELS = PROVIDERS.claude.models;
const blobB64 = b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(b); });
async function postJSON(url, headers, body, signal) {
  let r;
  try { r = await fetch(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); }
  catch (e) { throw { code: e?.name === 'AbortError' ? 'cancelled' : 'offline', message: String(e?.message || e || '').slice(0, 80) }; }
  const j = await r.json().catch(() => ({}));
  return { r, j };
}
// Gemini：ヘッダーでキーを渡すと事前の確認通信（CORSのプリフライト）が起きる。端末やブラウザの設定でそれが通らないときに備え、
// 事前の確認が要らない形（キーはURL、本文は text/plain）でもう一度送る
async function postGemini(url, key, body, signal) {
  try { return await postJSON(url, { 'x-goog-api-key': key }, body, signal); }
  catch (e) {
    if (e?.code !== 'offline') throw e;
    let r;
    try { r = await fetch(`${url}?key=${encodeURIComponent(key)}`, { method: 'POST', signal, headers: { 'content-type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) }); }
    catch (e2) { throw { code: e2?.name === 'AbortError' ? 'cancelled' : 'offline', message: `${e.message || ''} / ${String(e2?.message || e2 || '').slice(0, 60)}` }; }
    const j = await r.json().catch(() => ({}));
    return { r, j };
  }
}
// AIに返させるJSONの形（Claudeでは output_config.format で形を固定する）
const RECEIPT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['date', 'store', 'total', 'tax', 'items', 'confidence'],
  properties: {
    date: { type: ['string', 'null'] }, store: { type: ['string', 'null'] }, total: { type: ['integer', 'null'] }, tax: { type: ['integer', 'null'] },
    items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'qty', 'amount', 'category', 'confidence'],
      properties: { name: { type: 'string' }, qty: { type: ['integer', 'null'] }, amount: { type: 'integer' }, category: { type: 'string' }, confidence: { type: 'number' } } } },
    confidence: { type: 'object', additionalProperties: false, required: ['date', 'store', 'total'],
      properties: { date: { type: 'number' }, store: { type: 'number' }, total: { type: 'number' } } },
  },
};
// images: Blob[]（空なら文字だけの接続テスト）
async function callAI(pv, images, text, maxTokens, signal, modelOverride) {
  const key = keyOf(pv), model = modelOverride || modelOf(pv);
  if (pv === 'gemini') {
    const parts = [];
    for (const b of images) parts.push({ inline_data: { mime_type: 'image/jpeg', data: await blobB64(b) } });
    parts.push({ text });
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const gen = { maxOutputTokens: images.length ? Math.max(maxTokens, 16000) : maxTokens, ...(images.length ? { responseMimeType: 'application/json' } : {}) };
    // 速さのため、レシートの読み取りでは考える深さを「low」にする（読み取りは文字を書き写す作業なので精度への影響は小さい）
    if (images.length) gen.thinkingConfig = { thinkingLevel: 'low' };
    let { r, j } = await postGemini(url, key, { contents: [{ role: 'user', parts }], generationConfig: gen }, signal);
    // 考える深さの指定に対応していないモデルでは、指定を外して送り直す
    if (!r.ok && r.status === 400 && gen.thinkingConfig && /thinking/i.test(String(j?.error?.message || ''))) {
      delete gen.thinkingConfig;
      ({ r, j } = await postGemini(url, key, { contents: [{ role: 'user', parts }], generationConfig: gen }, signal));
    }
    if (!r.ok) {
      const st = String(j?.error?.status || ''), msg = String(j?.error?.message || '');
      throw { code: r.status === 400 && /API_KEY|api key/i.test(msg + st) || r.status === 401 || r.status === 403 ? 'bad_key' : r.status === 429 ? 'rate_limited' : r.status >= 500 ? 'busy' : /billing|quota/i.test(msg) ? 'no_credit' : 'api_error', message: `${r.status} ${msg}`.trim() };
    }
    const c = j?.candidates?.[0];
    if (!c && j?.promptFeedback?.blockReason) throw { code: 'api_error', message: 'blocked' };
    // 考える分も出力の上限に数えられるため、上限で切れたときは答えが途中で終わっている
    if (images.length && c?.finishReason === 'MAX_TOKENS') throw { code: 'truncated', message: 'MAX_TOKENS' };
    return (c?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  }
  const content = [];
  for (const b of images) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobB64(b) } });
  content.push({ type: 'text', text });
  // 画像の読み取りでは：答えの形をJSONに固定し、考える分を含めて出力の上限に十分な余裕を持たせる。
  // （Sonnet 5.5・Haiku 5.5 は自動で考えてから答えるため、上限4000では答えが途中で切れることがあった）
  const body = { model, max_tokens: images.length ? Math.max(maxTokens, 16000) : maxTokens, messages: [{ role: 'user', content }] };
  if (images.length) body.output_config = { effort: 'medium', format: { type: 'json_schema', schema: RECEIPT_SCHEMA } };
  const { r, j } = await postJSON('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }, body, signal);
  if (!r.ok) {
    const msg = String(j?.error?.message || '');
    throw { code: r.status === 401 ? 'bad_key' : r.status === 429 ? 'rate_limited' : r.status === 529 || r.status >= 500 ? 'busy' : /credit|balance|billing/i.test(msg) ? 'no_credit' : 'api_error', message: `${r.status} ${msg}`.trim() };
  }
  if (images.length && j.stop_reason === 'max_tokens') throw { code: 'truncated', message: 'max_tokens' };
  if (j.stop_reason === 'refusal') throw { code: 'api_error', message: 'refusal' };
  if (j.stop_reason === 'schema_enforcement_failed') throw { code: 'invalid_json', message: 'schema' };
  const texts = (j.content || []).filter(c => c.type === 'text').map(c => c.text);
  return images.length ? (texts[texts.length - 1] || '') : texts.join('');
}
function parseJSONText(t) {
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw { code: 'invalid_json' };
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw { code: 'invalid_json' }; }
}
async function readViaAPI(img) {
  const pv = provider();
  const tp = performance.now();
  const imgs = await receiptImages(img, 3, pv === 'gemini' ? 2048 : 2576, 3, 0.85);
  if (readTimes) { readTimes.prep = performance.now() - tp; readTimes.calls = []; readTimes.parts = imgs.length; readTimes.kb = Math.round(imgs.reduce((a, b) => a + (b?.size || 0), 0) / 1024); }
  aiCtl = new AbortController();
  const timer = setTimeout(() => aiCtl?.abort(), 180000);
  const label = PROVIDERS[pv].name.replace(/（.*/, '');
  setStatus(`AI（${label}）で読み取り中…（10〜60秒ほど）`, { busy: true, acts: [['stop', '中止']] });
  // Geminiの読み方：
  // - 速く正確なモデル（既定はGemini 3.8 Flash）から読み始める。
  // - 6秒たっても答えがなければ、回数の枠が大きく混みにくい別のモデルにも同時に送り、先に届いた正しい答えを使う（もう片方は止める）。
  //   並行して送るのは遅いときだけなので、無料枠の回数の減りは少ない。
  // - 混み合い・回数の上限・答えの途中切れ・JSONの崩れ・モデル名の誤り・1回45秒の時間切れなど、キーや残高以外の失敗では、待たずにすぐ次のモデルへ。
  // - 直前に混んでいたモデルはしばらく後回しにして、次のレシートで同じ待ちをくり返さない。
  const now = Date.now(), busy = local.gBusy || {};
  let models = pv === 'gemini' ? [...new Set([modelOf(pv), ...GEMINI_FALLBACK])] : [modelOf(pv)];
  if (pv === 'gemini') models = [...models.filter(m => !(busy[m] > now)), ...models.filter(m => busy[m] > now)];
  const prompt = aiPrompt(imgs.length) + '\nJSONだけを返してください。';
  const ctl = aiCtl;
  let lastErr = null;
  const markBusy = (m, code) => { if (pv !== 'gemini') return; local.gBusy = { ...(local.gBusy || {}), [m]: Date.now() + (code === 'rate_limited' ? 3600000 : code === 'busy' ? 600000 : 1800000) }; saveLocal(); };
  if (pv === 'gemini') {
    try { return await readGeminiRace(pv, imgs, prompt, ctl, models, markBusy); }
    finally { clearTimeout(timer); aiCtl = null; }
  }
  try {
    // 1周目は各モデル1回ずつ待たずに。全部混んでいたら、2秒おいて最初のモデルだけもう一度
    const plan = [...models.map(m => ({ m, wait: 0 })), { m: models[0], wait: 2000 }];
    for (let i = 0; i < plan.length; i++) {
      const { m, wait } = plan[i];
      if (ctl.signal.aborted) throw { code: 'cancelled' };
      if (wait) {
        setStatus(`AIがどれも混み合っているため、少し待って読み直しています…`, { busy: true, acts: [['stop', '中止']] });
        await new Promise(res => setTimeout(res, wait));
      } else if (i > 0) setStatus(`混み合っているため、別のモデル（${GEMINI_NAMES[m] || m}）で読み直しています…`, { busy: true, acts: [['stop', '中止']] });
      const tc = performance.now();
      try {
        const text = await callAI(pv, imgs, prompt, 4000, ctl.signal, m);
        readTimes?.calls.push({ model: m, ms: performance.now() - tc, ok: true });
        if (local.gBusy && local.gBusy[m]) { delete local.gBusy[m]; saveLocal(); }
        return cleanAI(parseJSONText(text));
      } catch (e) {
        readTimes?.calls.push({ model: m, ms: performance.now() - tc, ok: false });
        lastErr = e;
        if (!['busy', 'rate_limited'].includes(e?.code)) throw e;
        markBusy(m, e.code);
        if (pv !== 'gemini' && !wait) { plan.splice(i + 1, plan.length, { m, wait: 3000 }); }
      }
    }
    throw lastErr;
  } finally { clearTimeout(timer); aiCtl = null; }
}
const HEDGE_MS = 6000, CALL_TIMEOUT_MS = 45000;
function readGeminiRace(pv, imgs, prompt, ctl, models, markBusy) {
  return new Promise((resolve, reject) => {
    let idx = 0, running = 0, done = false, lastErr = null, hedge = null;
    const ctrls = [];
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(hedge); ctrls.forEach(c => { try { c.abort(); } catch (e) {} }); fn(v); };
    ctl.signal.addEventListener('abort', () => finish(reject, { code: 'cancelled' }));
    const launch = fromHedge => {
      if (done) return;
      if (fromHedge && running >= 2) return;   // 同時に送るのは2つまで
      if (idx >= models.length) { if (!running) finish(reject, lastErr || { code: 'busy' }); return; }
      const m = models[idx++]; running++;
      const c = new AbortController(); ctrls.push(c);
      let timedOut = false;
      const perCall = setTimeout(() => { timedOut = true; c.abort(); }, CALL_TIMEOUT_MS);
      if (idx > 1) setStatus(fromHedge ? `時間がかかっているため、別のモデル（${GEMINI_NAMES[m] || m}）でも同時に読んでいます…` : `別のモデル（${GEMINI_NAMES[m] || m}）で読み直しています…`, { busy: true, acts: [['stop', '中止']] });
      clearTimeout(hedge); hedge = setTimeout(() => launch(true), HEDGE_MS);
      const tc = performance.now();
      callAI(pv, imgs, prompt, 4000, c.signal, m).then(text => {
        const r = cleanAI(parseJSONText(text));
        if (done) return;
        readTimes?.calls.push({ model: m, ms: performance.now() - tc, ok: true });
        if (local.gBusy && local.gBusy[m]) { delete local.gBusy[m]; saveLocal(); }
        finish(resolve, r);
      }).catch(e => {
        running--;
        if (done) return;
        if (timedOut) e = { code: 'timeout', message: `${Math.round(CALL_TIMEOUT_MS / 1000)}秒で答えがありませんでした` };
        readTimes?.calls.push({ model: m, ms: performance.now() - tc, ok: false });
        lastErr = e;
        if (e?.code === 'bad_key' || e?.code === 'no_credit') return finish(reject, e);   // キーや残高の問題はどのモデルでも同じ
        if (e?.code === 'busy' || e?.code === 'rate_limited' || /^404/.test(String(e?.message || ''))) markBusy(m, e.code);
        launch(false);   // 待たずに次のモデルへ
      }).finally(() => clearTimeout(perCall));
    };
    launch(false);
  });
}
// Geminiが混み合っているときに切り替える、無料枠で使えるモデル（上から順に試す）
const GEMINI_FALLBACK = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.1-flash-lite'];
const GEMINI_NAMES = { 'gemini-3.8-flash': 'Gemini 3.8 Flash', 'gemini-3.6-flash': 'Gemini 3.6 Flash', 'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite', 'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite', 'gemini-4-argon': 'Gemini 4 Argon' };

async function readViaOCR(img) {
  setStatus('端末内OCRで読み取り中…（初回は準備に少し時間がかかります）', { busy: true });
  const res = await window.KOCR.OCR.recognize(window.KOCR.prepCanvas(img), () => {});
  const text = typeof res === 'string' ? res : res.text, lines = typeof res === 'string' ? [] : (res.lines || []);
  const p = window.ReceiptParser.parseReceipt(text, { today: today() });
  $('#e-raw').textContent = text; $('#e-rawbox').hidden = false;
  const norm = t => window.ReceiptParser.normalizeLine(t).replace(/\s/g, '');
  const conf = lines.map(l => ({ t: norm(l.text || ''), c: l.confidence }));
  const items = p.items.map(it => {
    const name = String(it.name || ''), raw = String(it.raw || name), key = raw.replace(/\s/g, '');
    const hit = key ? conf.find(l => l.t.includes(key)) : null;
    const junk = (name.match(/[^぀-ヿ一-鿿A-Za-z0-9\s.%()・ー\-]/g) || []).length;
    let flag = '';
    if (!name.trim()) flag = '品名を読み取れませんでした';
    else if (junk || /^[ぁぃぅぇぉゃゅょっァィゥェォャュョッー]/.test(name)) flag = '品名が崩れている可能性があります';
    else if (hit && hit.c < 72) flag = `読み取りの確度が低い行です（${Math.round(hit.c)}%）`;
    if (raw !== name) flag = (flag ? flag + '／' : '') + `「${raw}」を「${name}」に補正しました`;
    return { name, qty: it.qty, amount: it.amount, cat: C.guessCat(name, p.store), flag };
  });
  return { date: p.date, store: p.store, total: p.total === '' ? null : p.total, tax: null, items, cf: { date: 1, store: 1, total: p.totalSure ? 1 : 0.5 } };
}
let fallbackWhy = '';
const aiAvailable = () => inClaude || !!keyOf(provider());
const aiMode = () => (inClaude ? 'ai' : 'api');
async function readReceipt(mode) {
  if (!curImg) return;
  if (mode === 'ai' && !inClaude) mode = 'api';
  const how = mode === 'ocr' ? '端末内OCR' : 'AI';
  try {
    applyResult(mode === 'ai' ? await readViaAI(curImg) : mode === 'api' ? await readViaAPI(curImg) : await readViaOCR(curImg), how);
  } catch (e) {
    aiCtl = null;
    if (mode !== 'ocr') {
      if (e?.code === 'cancelled') { setStatus('中止しました。手入力するか、読み直してください。', { acts: [['retry-ai', 'AIで読み直す'], ['retry-ocr', '端末内OCRで読む']] }); return; }
      if (e?.code === 'busy' || e?.code === 'rate_limited') {
        setStatus(e.code === 'busy' ? 'AIが混み合っていて、別のモデルでも読めませんでした。少し時間をおいて「AIで読み直す」を押してください。' : 'AIの無料枠の回数の上限に達しました。時間をおくか明日、「AIで読み直す」を押してください。', { acts: [['retry-ai', 'AIで読み直す'], ['retry-ocr', '端末内OCRで読む']] });
        return;
      }
      const why = { rate_limited: 'AIの利用回数の上限に達しました', not_granted: 'AIの利用が許可されませんでした', image_rejected: '画像をAIに送れませんでした', invalid_json: 'AIの答えを読み取れませんでした', truncated: 'AIの答えが途中で切れました', timeout: 'AIから答えが届きませんでした',
        bad_key: 'APIキーが正しくありません（設定で確認してください）', no_credit: 'APIの残高や利用枠が足りません', busy: 'AIが混み合っています', offline: '通信できませんでした', api_error: 'AIでエラーが起きました' }[e?.code] || 'AIが使えませんでした';
      setStatus(`${why}。端末内OCRに切り替えます…`, { busy: true });
      // 原因を後から確かめられるよう、エラーの中身（キーは含まない）を短く添える
      fallbackWhy = e?.message ? `${why}（${String(e.message).slice(0, 80)}）` : why;
      return readReceipt('ocr');
    }
    setStatus('文字を読み取れませんでした。画像を見ながら手入力で保存できます。', { acts: aiAvailable() ? [['retry-ai', 'AIで読み直す']] : [['retry-ocr', 'もう一度読む']] });
  }
}
// 読み取りにかかった時間（どこで時間がかかっているかを、結果の表示に添える）
let readTimes = null;
const sec = ms => (ms / 1000).toFixed(1);
async function startReceipt(file) {
  fallbackWhy = '';
  readTimes = { start: performance.now(), load: 0, prep: 0, calls: [] };
  openExpense(null, { receipt: true, source: 'receipt' });
  setStatus('画像を読み込み中…', { busy: true });
  try { const r = await loadImage(file); curImg = r.img; setImage(r.url); ed.imageBlob = await thumbBlob(r.img); readTimes.load = performance.now() - readTimes.start; }
  catch (e) { setStatus('画像を開けませんでした。別の画像を選ぶか、手入力してください。'); return; }
  readReceipt(local.aiMode === 'ocr' || !aiAvailable() ? 'ocr' : aiMode());
}

/* ---------- 画像の保存（端末内のみ） ---------- */
const IDB = {
  open() { return this.p ||= new Promise((res, rej) => { try { const r = indexedDB.open('fufu-kakeibo-img', 1); r.onupgradeneeded = () => r.result.createObjectStore('img'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } }); },
  async run(mode, fn) { const d = await this.open(); return new Promise((res, rej) => { const t = d.transaction('img', mode); const q = fn(t.objectStore('img')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); },
  put(id, b) { return this.run('readwrite', s => s.put(b, id)).then(() => true).catch(() => null); },
  get(id) { return this.run('readonly', s => s.get(id)).catch(() => null); },
  del(id) { return this.run('readwrite', s => s.delete(id)).catch(() => null); },
  clear() { return this.run('readwrite', s => s.clear()).catch(() => null); },
};

window.App = { st, C, local, readReceipt, cleanAI };
applyTabs();
route();
}
