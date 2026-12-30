/* 夫婦の家計簿：データ層（画面に依存しない計算・保存・同期） */
(function (root) {
'use strict';

/* ---------- カテゴリ体系 ---------- */
const BUCKETS = {
  needs:   { key: 'needs',   name: 'NEEDS',   jp: '基本生活費', color: 'var(--needs)' },
  wants:   { key: 'wants',   name: 'WANTS',   jp: '予備費',     color: 'var(--wants)' },
  savings: { key: 'savings', name: 'SAVINGS', jp: '貯蓄',       color: 'var(--savings)' },
  special: { key: 'special', name: '特別費',   jp: '特別費',     color: 'var(--special)' },
};
const CATS = [
  ['食費', 'needs'], ['日用品', 'needs'], ['住居', 'needs'], ['電気', 'needs'], ['ガス', 'needs'], ['水道', 'needs'],
  ['携帯', 'needs'], ['ネット', 'needs'], ['医療費', 'needs'], ['保険', 'needs'], ['交通', 'needs'],
  ['外食', 'wants'], ['交際費', 'wants'], ['習い事', 'wants'], ['趣味', 'wants'], ['教育娯楽', 'wants'], ['お小遣い', 'wants'],
  ['旅行', 'special'], ['帰省', 'special'], ['冠婚葬祭', 'special'], ['家電家具', 'special'], ['その他大型出費', 'special'],
];
const UNCAT = '未分類';
const SAVING_CAT = '先取り貯蓄';
const CAT_BUCKET = Object.fromEntries(CATS);
const bucketOf = cat => CAT_BUCKET[cat] || (cat === SAVING_CAT ? 'savings' : null);
const catsOf = b => CATS.filter(c => c[1] === b).map(c => c[0]);
const INCOME_TYPES = { salary: '給与（手取り）', bonus: 'ボーナス', allowance: '扶養手当（子どもの口座へ）', other: 'その他の収入' };
const PAYERS = ['a', 'b', 'common'];

/* ---------- 日付 ---------- */
const pad = n => String(n).padStart(2, '0');
const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ymOf = date => String(date || '').slice(0, 7);
const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const monthsBetween = (a, b) => { const out = []; for (let x = a; x <= b && out.length < 120; x = addMonths(x, 1)) out.push(x); return out; };

/* ---------- 保存（端末内） ---------- */
const KEY = 'fufu-kakeibo.v1';
/* ---------- 版の管理 ----------
   rev：この版の識別子（端末ID＋時刻）。revs：この版に至るまでの版（新しい順、直近 MAX_REVS 件）。
   相手の版が自分の revs に含まれていれば「自分の方が新しい」、自分の版が相手の revs に含まれていれば「相手の方が新しい」。
   どちらでもなく内容も違えば、2人が別々に変更した「競合」として利用者に選んでもらう。 */
const MAX_REVS = 12, MAX_HIST = 6;
const META = ['updatedAt', 'ver', 'rev', 'revs', 'hist', 'createdAt', 'createdBy', 'updatedBy'];
function stamp(st, rec, prev, op, extraRevs) {
  const now = Math.max(Date.now(), (prev && Number(prev.updatedAt) || 0) + 1);
  const rev = String(st.device || 'x').slice(0, 6) + now.toString(36);
  const prevRevs = prev ? revsOf(prev) : [];
  rec.updatedAt = now;
  rec.ver = (prev && Number(prev.ver) || 0) + 1;
  rec.createdAt = (prev && prev.createdAt) || now;
  rec.createdBy = (prev && prev.createdBy) || st.who || '';
  rec.updatedBy = st.who || '';
  rec.rev = rev;
  rec.revs = [...new Set([rev, ...prevRevs, ...(extraRevs || [])])].slice(0, MAX_REVS);
  rec.hist = [[now, st.who || '', op], ...((prev && prev.hist) || [])].slice(0, MAX_HIST);
  return rec;
}
// 版を持たない古い記録は null（更新日時で新しい方を採る従来の方式で扱う）
const revOf = r => r && r.rev ? r.rev : null;
const revsOf = r => r && Array.isArray(r.revs) ? r.revs : r && r.rev ? [r.rev] : [];
function bodyOf(r) { const o = {}; for (const k of Object.keys(r || {}).sort()) if (!META.includes(k)) o[k] = r[k]; return JSON.stringify(o); }
const sameBody = (a, b) => bodyOf(a) === bodyOf(b) || (a.deleted && b.deleted);
// 設定や締めなど「明細でないもの」は、競合を出さず新しい方を採る
const LWW_KINDS = ['settings', 'month', 'rule', 'tpl'];

function createStore(storage) {
  const st = { recs: {}, storage, device: '', who: '' };
  st.load = () => { try { const raw = storage && storage.getItem(KEY); if (raw) st.recs = JSON.parse(raw).recs || {}; } catch (e) { st.recs = {}; } return st; };
  st.save = () => { try { storage && storage.setItem(KEY, JSON.stringify({ recs: st.recs })); return true; } catch (e) { return false; } };
  st.get = id => { const r = st.recs[id]; return r && !r.deleted ? r : null; };
  st.all = kind => Object.values(st.recs).filter(r => !r.deleted && (!kind || r.kind === kind));
  st.put = (rec, opts = {}) => {
    const prev = st.recs[rec.id];
    if (opts.auto) { rec.updatedAt = 0; rec.rev = '0'; rec.revs = ['0']; rec.ver = 0; }
    else stamp(st, rec, prev, prev && !prev.deleted ? 'edit' : 'add');
    st.recs[rec.id] = rec; st.save(); return rec;
  };
  st.tomb = (r, op) => stamp(st, { id: r.id, kind: r.kind, date: r.date, deleted: true }, r, op || 'delete');
  st.del = id => { const r = st.recs[id]; if (!r || r.deleted) return; st.recs[id] = st.tomb(r); st.save(); };
  st.settings = () => {
    const s = st.recs.settings && !st.recs.settings.deleted ? st.recs.settings : {};
    return {
      id: 'settings', kind: 'settings',
      names: { a: 'ひで', b: 'まいか', ...(s.names || {}) },
      ratios: { needs: 50, wants: 20, savings: 30, ...(s.ratios || {}) },
      specialBudget: { ...(s.specialBudget || {}) },
      startYm: s.startYm || '',
      updatedAt: s.updatedAt || 0,
    };
  };
  st.saveSettings = patch => st.put({ ...st.settings(), ...patch, id: 'settings', kind: 'settings' });
  st.isClosed = ym => { const m = st.get('m-' + ym); return !!(m && m.closed); };
  st.setClosed = (ym, closed) => st.put({ id: 'm-' + ym, kind: 'month', ym, closed, at: Date.now() });
  st.payerName = p => { const n = st.settings().names; return p === 'a' ? n.a : p === 'b' ? n.b : '共通'; };
  return st;
}

/* ---------- 固定費の自動計上 ---------- */
function isDue(f, ym) {
  if (!f.active || !(f.amount > 0)) return false;
  if (f.since && ym < f.since) return false;
  const m = +ym.slice(5);
  if (f.freq === 'odd') return m % 2 === 1;
  if (f.freq === 'even') return m % 2 === 0;
  return true;
}
// 開始月〜今月のうち締めていない月について、まだ無い固定費を計上する（IDは固定費×月で決まるので2台で重複しない）
function postFixed(st, nowYm) {
  const s = st.settings();
  if (!s.startYm) return 0;
  let n = 0;
  for (const ym of monthsBetween(s.startYm, nowYm)) {
    if (st.isClosed(ym)) continue;
    for (const f of st.all('fixed')) {
      if (!isDue(f, ym)) continue;
      const id = `fx-${f.id}-${ym}`;
      if (st.recs[id]) continue;   // 削除済みも含めて「その月はもう扱った」
      const day = Math.min(Math.max(1, f.day || 1), daysIn(ym));
      const date = `${ym}-${pad(day)}`;
      const rec = f.cat === SAVING_CAT
        ? { id, kind: 'saving', date, amount: f.amount, account: f.name, payer: f.payer || 'common', source: 'fixed', fixedId: f.id }
        : { id, kind: 'expense', date, store: f.name, payer: f.payer || 'common', total: f.amount, cat: f.cat, lines: [], source: 'fixed', fixedId: f.id };
      st.recs[id] = { ...rec, updatedAt: 0, rev: '0', revs: ['0'], ver: 0 };
      n++;
    }
  }
  if (n) st.save();
  return n;
}

/* ---------- 支出のカテゴリ別按分 ---------- */
// 明細の金額をカテゴリごとに合計し、支払合計額との差額（税・値引き・読み漏れ）を金額比で割り振る
function alloc(r) {
  const m = new Map();
  const total = Math.round(Number(r.total) || 0);
  const lines = (r.lines || []).filter(l => typeof l.amount === 'number' && Number.isFinite(l.amount));
  if (!lines.length) { m.set(r.cat || UNCAT, total); return m; }
  let sum = 0;
  for (const l of lines) { const c = l.cat || UNCAT; m.set(c, (m.get(c) || 0) + l.amount); sum += l.amount; }
  const diff = total - sum;
  if (diff) {
    const pos = [...m].filter(([, v]) => v > 0), base = pos.reduce((a, [, v]) => a + v, 0);
    if (base > 0) {
      const parts = pos.map(([c, v]) => { const x = diff * v / base; return { c, f: Math.trunc(x), r: Math.abs(x - Math.trunc(x)) }; });
      let rest = diff - parts.reduce((a, p) => a + p.f, 0);
      parts.sort((a, b) => b.r - a.r);
      for (const p of parts) { let add = p.f; if (rest !== 0) { add += Math.sign(rest); rest -= Math.sign(rest); } m.set(p.c, m.get(p.c) + add); }
    } else { const c = [...m.keys()][0]; m.set(c, m.get(c) + diff); }
  }
  return m;
}

/* ---------- 集計 ---------- */
function monthStats(st, ym, today = todayStr()) {
  const s = st.settings();
  const inM = r => ymOf(r.date) === ym;
  const inc = st.all('income').filter(inM);
  const sumBy = (arr, f) => arr.filter(f).reduce((a, r) => a + (Number(r.amount) || 0), 0);
  const takeHome = sumBy(inc, r => r.itype === 'salary' || r.itype === 'other');
  const byPerson = { a: sumBy(inc, r => (r.itype === 'salary' || r.itype === 'other') && r.person === 'a'), b: sumBy(inc, r => (r.itype === 'salary' || r.itype === 'other') && r.person === 'b') };
  const allowance = sumBy(inc, r => r.itype === 'allowance');
  const bonus = sumBy(inc, r => r.itype === 'bonus');
  const cats = {};
  const add = (c, v) => { cats[c] = (cats[c] || 0) + v; };
  let uncatCount = 0;
  for (const r of st.all('expense').filter(inM)) {
    const m = alloc(r);
    for (const [c, v] of m) add(c, v);
    if (m.has(UNCAT)) uncatCount++;
  }
  const furusato = st.all('furusato').filter(inM).reduce((a, r) => a + (Number(r.amount) || 0), 0);
  if (furusato) add('ふるさと納税', furusato);
  const saved = st.all('saving').filter(inM).reduce((a, r) => a + (Number(r.amount) || 0), 0);
  const used = { needs: 0, wants: 0, special: 0, savings: saved };
  for (const [c, v] of Object.entries(cats)) { const b = c === 'ふるさと納税' ? 'special' : bucketOf(c); if (b && b !== 'savings') used[b] += v; }
  const uncat = cats[UNCAT] || 0;
  const target = { needs: Math.round(takeHome * s.ratios.needs / 100), wants: Math.round(takeHome * s.ratios.wants / 100), savings: Math.round(takeHome * s.ratios.savings / 100) };
  const nowYm = ymOf(today);
  const elapsed = ym < nowYm ? 1 : ym > nowYm ? 0 : (+today.slice(8)) / daysIn(ym);
  const status = {};
  for (const b of ['needs', 'wants']) {
    const t = target[b], u = used[b], rate = t ? u / t : (u ? Infinity : 0);
    const projected = elapsed > 0 ? Math.round(u / elapsed) : u;
    let level = 'ok';
    if (t && u > t) level = 'over';
    else if (t && elapsed < 1 && rate > elapsed + 0.10) level = 'pace';
    status[b] = { rate, projected, level };
  }
  status.savings = { rate: target.savings ? saved / target.savings : 0, level: target.savings && saved < target.savings ? 'short' : 'ok' };
  const spend = used.needs + used.wants + uncat;
  return { ym, takeHome, byPerson, allowance, bonus, cats, used, uncat, uncatCount, target, elapsed, status,
    remaining: takeHome - saved - spend, spend, saved };
}

// 収支カレンダー：1か月の記録を日ごとにまとめる。
// 日ごとの金額は、その日の収入（手取り・ボーナス・扶養手当）と支出（特別費・ふるさと納税も）をすべて数える。
// 5:2:3の枠外の分（特別費・ボーナス・扶養手当）は monthStats と分けて、画面で説明する。清算は2人の間の移動なので数えない
function monthCalendar(st, ym) {
  const [y, m] = ym.split('-').map(Number), num = v => Number(v) || 0;
  const days = Array.from({ length: daysIn(ym) }, (_, i) => ({ date: `${ym}-${pad(i + 1)}`, d: i + 1, inc: 0, out: 0, saved: 0, recs: [] }));
  for (const r of st.all()) {
    if (!['expense', 'income', 'saving', 'furusato'].includes(r.kind) || ymOf(r.date) !== ym) continue;
    const x = days[+String(r.date).slice(8, 10) - 1]; if (!x) continue;
    if (r.kind === 'income') x.inc += num(r.amount);
    else if (r.kind === 'saving') x.saved += num(r.amount);
    else x.out += r.kind === 'expense' ? Math.round(num(r.total)) : num(r.amount);
    x.recs.push(r);
  }
  const sum = k => days.reduce((a, x) => a + x[k], 0);
  return { ym, lead: new Date(y, m - 1, 1).getDay(), days, inc: sum('inc'), out: sum('out'), saved: sum('saved') };
}

function yearStats(st, year, today = todayStr()) {
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`).map(ym => monthStats(st, ym, today));
  const sumK = k => months.reduce((a, m) => a + m[k], 0);
  const catTotals = {};
  months.forEach(m => { for (const [c, v] of Object.entries(m.cats)) catTotals[c] = (catTotals[c] || 0) + v; });
  const s = st.settings();
  const special = months.reduce((a, m) => a + m.used.special, 0);
  const bonusToSpecial = st.all('income').filter(r => r.itype === 'bonus' && String(r.date).startsWith(year)).reduce((a, r) => a + (Number(r.toSpecial ?? r.amount) || 0), 0);
  const furusato = st.all('furusato').filter(r => String(r.date).startsWith(year)).sort((a, b) => String(a.date).localeCompare(b.date));
  const takeHome = sumK('takeHome'), saved = sumK('saved');
  return { year, months, catTotals, takeHome, saved, savingRate: takeHome ? saved / takeHome : 0,
    medical: catTotals['医療費'] || 0,
    special: { budget: Number(s.specialBudget[year]) || 0, spent: special, bonus: bonusToSpecial },
    furusato, furusatoTotal: furusato.reduce((a, r) => a + (Number(r.amount) || 0), 0) };
}

/* ---------- 節約プラン ----------
   2人の記録だけから計算する（世間の平均などは使わない）。数えるもの・数えないもの：
   ・支出＝NEEDS＋WANTS＋未分類。先取り貯蓄・清算・収入は支出ではないので入らない（清算を足すと二重になる）
   ・特別費は年間予算で見るお金なので、総計には出すが、毎月の節約の対象にはしない
   ・日々の買い物（PLAN_CAP の項目）だけを減らす対象にし、固定費として計上した分は「決まって出るお金」に分ける
   ・医療費は減らす対象にしない
   もとにする月：今月より前の、買い物の記録がある月（最大6か月）。無ければ、今月が20日以降のときだけ今月を仮に使う */
const PLAN_CAP = { 外食: .2, 交際費: .2, 趣味: .2, 教育娯楽: .2, 食費: .1, 日用品: .1 };   // 1項目で減らす上限（WANTS 2割、NEEDS 1割）
const PLAN_MONTHS = 6, PLAN_GOALS = [5000, 10000, 20000, 30000], PLAN_MIN_DAY = 20;
const PLAN_KEEP = ['医療費'];
function planBase(st, today) {
  const now = ymOf(today), days = {};
  for (const r of st.all('expense')) {
    if (r.source === 'fixed' || !(Number(r.total) > 0)) continue;
    const ym = ymOf(r.date); if (ym > now) continue;
    const d = +String(r.date).slice(8, 10); days[ym] = Math.min(days[ym] || 99, d);
  }
  const all = Object.keys(days).sort(), first = all[0];
  let past = all.filter(ym => ym < now && ym >= addMonths(now, -12));
  // 使い始めの月が途中からの記録なら、ほかに月があるときは外す（少なく見えてしまうため）
  const partial = first && days[first] > 10 && past.includes(first);
  if (partial && past.length > 1) past = past.filter(ym => ym !== first);
  if (past.length) return { months: past.slice(-PLAN_MONTHS), state: partial && past.length === 1 && past[0] === first ? 'partial' : 'ok' };
  if (days[now]) return { months: [now], state: +today.slice(8, 10) >= PLAN_MIN_DAY ? 'current' : 'wait' };
  return { months: [], state: 'none' };
}
function savingPlan(st, today = todayStr(), goal) {
  const s = st.settings(), { months, state } = planBase(st, today), n = months.length, now = ymOf(today);
  if (!n) return { state, months, n: 0 };
  const h = v => Math.round(v / 100) * 100;
  // 1件ずつ、日々の買い物と決まって出るお金に分ける
  const day = {}, fix = {}, cur = {}, alt = {};
  // 隔月の固定費（水道など）は、たまたま請求のあった月だけを見ると2倍に見えるので、登録額の半分を1か月分とする
  const bi = new Map(st.all('fixed').filter(f => f.active && f.freq && f.freq !== 'monthly' && f.amount > 0 && ['needs', 'wants'].includes(bucketOf(f.cat))).map(f => [f.id, f]));
  for (const f of bi.values()) alt[f.cat] = (alt[f.cat] || 0) + f.amount / 2;
  for (const r of st.all('expense')) {
    const ym = ymOf(r.date), i = months.indexOf(ym);
    if (i < 0 && ym !== now) continue;
    for (const [c, v] of alloc(r)) {
      if (!v || !['needs', 'wants'].includes(bucketOf(c))) continue;
      const daily = PLAN_CAP[c] && r.source !== 'fixed';
      if (daily && ym === now) cur[c] = (cur[c] || 0) + v;
      if (i < 0) continue;
      if (!daily) { if (!(r.source === 'fixed' && bi.has(r.fixedId))) fix[c] = (fix[c] || 0) + v; continue; }
      const o = day[c] = day[c] || { by: Array(n).fill(0), cnt: 0, stores: {} };
      o.by[i] += v; if (v > 0) o.cnt++;
      if (r.store && v > 0) o.stores[r.store] = (o.stores[r.store] || 0) + v;
    }
  }
  const ms = months.map(ym => monthStats(st, ym, today)), sum = (a, f) => a.reduce((x, m) => x + f(m), 0);
  const spend = sum(ms, m => m.spend), special = sum(ms, m => m.used.special), uncat = sum(ms, m => m.uncat);
  // 5:2:3 とくらべる（手取りが記録されている月だけで）
  const im = ms.filter(m => m.takeHome > 0);
  let cmp = null;
  if (im.length) {
    const k = im.length, take = sum(im, m => m.takeHome) / k, sp = sum(im, m => m.spend) / k, wa = sum(im, m => m.used.wants) / k;
    const limit = take * (s.ratios.needs + s.ratios.wants) / 100, wl = take * s.ratios.wants / 100;
    cmp = { months: k, take, spend: sp, limit, over: sp - limit, wants: wa, wantsLimit: wl, wantsOver: wa - wl };
  }
  const up = v => Math.ceil(v / 1000) * 1000;
  const why = cmp && cmp.over > 0 ? 'over' : cmp && cmp.wantsOver > 0 ? 'wants' : '';
  const rec = why === 'over' ? up(cmp.over) : why === 'wants' ? up(cmp.wantsOver) : 0;
  const g = goal === 'rec' && rec ? rec : PLAN_GOALS.includes(goal) ? goal : rec || PLAN_GOALS[0];
  const items = Object.entries(day).map(([cat, o]) => {
    const avg = h(o.by.reduce((a, v) => a + v, 0) / n), min = Math.min(...o.by);
    const top = Object.entries(o.stores).sort((a, b) => b[1] - a[1])[0];
    return { cat, bucket: bucketOf(cat), avg, cap: Math.max(0, Math.floor(avg * PLAN_CAP[cat] / 100) * 100), cut: 0,
      min, minYm: months[o.by.indexOf(min)], zero: o.by.filter(v => v <= 0).length, cnt: o.cnt, per: o.cnt ? avg * n / o.cnt : 0,
      store: top ? { name: top[0], avg: top[1] / n } : null, now: cur[cat] || 0 };
  }).filter(x => x.avg > 0).sort((a, b) => b.avg - a.avg);
  // 楽しみのお金（WANTS）から先に、金額の大きさに応じて割りふる。足りない分だけ NEEDS へ
  let rest = g;
  for (const b of ['wants', 'needs']) {
    const xs = items.filter(x => x.bucket === b && x.cap > 0), cap = xs.reduce((a, x) => a + x.cap, 0), use = Math.min(rest, cap);
    if (!(use > 0)) continue;
    for (const x of xs) x.cut = Math.min(x.cap, Math.floor(use * x.cap / cap / 100) * 100);
    let left = use - xs.reduce((a, x) => a + x.cut, 0);
    for (const x of xs) { const add = Math.min(left, x.cap - x.cut); x.cut += add; left -= add; }
    rest -= use;
  }
  for (const x of items) x.target = x.avg - x.cut;
  items.sort((a, b) => b.cut - a.cut || b.avg - a.avg);
  const cut = items.reduce((a, x) => a + x.cut, 0);
  const fixed = [...new Set([...Object.keys(fix), ...Object.keys(alt)])].filter(c => !PLAN_KEEP.includes(c)).map(cat => ({ cat, avg: h((fix[cat] || 0) / n + (alt[cat] || 0)) })).filter(x => x.avg > 0).sort((a, b) => b.avg - a.avg);
  const dayOf = b => Object.entries(day).reduce((a, [c, o]) => a + (bucketOf(c) === b ? o.by.reduce((x, v) => x + v, 0) : 0), 0);
  const dayNeeds = dayOf('needs'), dayWants = dayOf('wants'), dayTotal = dayNeeds + dayWants;
  return { state, months, n, total: spend + special, spend, special, uncat, dayNeeds, dayWants, dayTotal, otherTotal: spend - uncat - dayTotal,
    keep: PLAN_KEEP.reduce((a, c) => a + (fix[c] || 0), 0), cmp, why, rec, goal: g, goals: PLAN_GOALS, items, cut, short: g - cut, max: items.reduce((a, x) => a + x.cap, 0), fixed,
    current: now, showNow: !months.includes(now) };
}

/* ---------- 同期（暗号化コード） ---------- */
const subtle = () => (root.crypto || globalThis.crypto).subtle;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
async function streamBytes(u8, Stream, fmt) {
  if (typeof Stream === 'undefined') return null;
  const s = new Blob([u8]).stream().pipeThrough(new Stream(fmt));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function keyFrom(pass, salt) {
  const base = await subtle().importKey('raw', enc.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// since 以降に変わった記録だけ（相手から受け取ったまま変わっていないものは除く）。since=0 なら全部
function changedSince(st, since, got) {
  since = Number(since) || 0; got = got || {};
  return Object.values(st.recs).filter(r => {
    const u = Number(r.updatedAt) || 0;
    if (since && u < since) return false;
    return !(got[r.id] !== undefined && got[r.id] === u);
  });
}
async function exportSync(st, pass, from, opt) {
  opt = opt || {};
  const recs = opt.recs || Object.values(st.recs);
  const body = enc.encode(JSON.stringify({ app: 'fufu-kakeibo', v: 1, from, at: opt.at || Date.now(), since: Number(opt.since) || 0, recs }));
  const gz = await streamBytes(body, root.CompressionStream, 'gzip');
  const plain = gz || body;
  const salt = (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(16)), iv = (root.crypto || globalThis.crypto).getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, await keyFrom(pass, salt), plain));
  const out = new Uint8Array(1 + 16 + 12 + ct.length); out[0] = gz ? 1 : 0; out.set(salt, 1); out.set(iv, 17); out.set(ct, 29);
  return 'KKB1.' + b64u(out);
}
async function decodeSync(code, pass) {
  const m = String(code || '').match(/KKB1\.([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('format');
  const u = unb64u(m[1]);
  const salt = u.slice(1, 17), iv = u.slice(17, 29), ct = u.slice(29);
  let plain;
  try { plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv }, await keyFrom(pass, salt), ct)); }
  catch (e) { throw new Error('pass'); }
  if (u[0] === 1) plain = await streamBytes(plain, root.DecompressionStream, 'gzip');
  const data = JSON.parse(dec.decode(plain));
  if (data.app !== 'fufu-kakeibo' || !Array.isArray(data.recs)) throw new Error('format');
  return data;
}
// 相手の記録を統合する。二重登録しない・削除を復活させない・同じものを何度統合しても結果が変わらない。
// 2人が同じ明細を別々に変更していたら、自分の版を残したまま conflicts に入れる（利用者が選ぶ）。
// 更新日時の新しい方（同時刻なら版の識別子で決める＝2台で同じ結果になる）
const newer = (r, cur) => { const a = Number(r.updatedAt) || 0, b = Number(cur.updatedAt) || 0; return a > b || (a === b && String(r.rev || '') > String(cur.rev || '')); };
function merge(st, recs) {
  const res = { added: 0, updated: 0, deleted: 0, kept: 0, conflicts: [], touched: [] };
  for (const r of recs) {
    if (!r || typeof r.id !== 'string' || typeof r.kind !== 'string') continue;
    const cur = st.recs[r.id];
    if (!cur) { st.recs[r.id] = r; if (!r.deleted) res.added++; else res.kept++; res.touched.push(r.id); continue; }
    const lr = revOf(cur), ir = revOf(r);
    let take;
    if (lr && ir) {
      if (lr === ir) take = false;
      else if (revsOf(r).includes(lr)) take = true;            // 相手の版は自分の版のあとに作られた
      else if (revsOf(cur).includes(ir)) take = false;         // 自分の版の方が新しい
      else if (sameBody(cur, r)) {                              // 別々に作ったが中身は同じ（同じCSVを2台で取り込んだ等）
        cur.revs = [...new Set([...revsOf(cur), ...revsOf(r)])].slice(0, MAX_REVS * 2);
        res.kept++; continue;
      } else if (LWW_KINDS.includes(r.kind)) take = newer(r, cur);
      else { res.conflicts.push({ id: r.id, mine: cur, theirs: r }); res.kept++; continue; }
    } else {
      // 版を持たない古い記録どうし：更新日時の新しい方
      take = newer(r, cur);
    }
    if (!take) { res.kept++; continue; }
    if (r.deleted && !cur.deleted) res.deleted++; else res.updated++;
    st.recs[r.id] = r; res.touched.push(r.id);
  }
  st.save();
  return res;
}
// 競合の解決：選んだ内容を「両方の版のあと」の新しい版として保存する（相手にもそのまま伝わる）
function resolveConflict(st, id, choice, theirs) {
  const mine = st.recs[id]; if (!mine || !theirs) return null;
  const pick = choice === 'theirs' ? theirs : mine;
  const body = {}; for (const k of Object.keys(pick)) if (!META.includes(k)) body[k] = pick[k];
  const rec = stamp(st, body, mine, 'resolve', revsOf(theirs));
  st.recs[id] = rec; st.save(); return rec;
}


/* ---------- ペアリング（2人の端末だけが読める同期メッセージ） ---------- */
const cryptoObj = () => root.crypto || globalThis.crypto;
const rnd = n => cryptoObj().getRandomValues(new Uint8Array(n));
function randomId() {
  if (cryptoObj().randomUUID) return cryptoObj().randomUUID();
  const b = rnd(16); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
async function pairKeyFrom(secret, pin) {
  const base = await subtle().importKey('raw', enc.encode(secret + ':' + pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', salt: enc.encode('fufu-kakeibo-pair-v1'), iterations: 210000, hash: 'SHA-256' }, base, 256);
  return b64u(new Uint8Array(bits));
}
async function pairTag(key) { return b64u(new Uint8Array(await subtle().digest('SHA-256', enc.encode('tag:' + key))).slice(0, 6)); }
// 招待する側：秘密の値（招待コード・QRで渡す）と6桁の確認番号（画面で見せるだけ。送らない）を作る
async function newPairing(device) {
  const secret = b64u(rnd(32));
  const n = new Uint32Array(rnd(4).buffer)[0] % 1000000;
  const pin = String(n).padStart(6, '0');
  const key = await pairKeyFrom(secret, pin);
  return { invite: `KKBP1.${secret}.${device}`, pin, key, tag: await pairTag(key) };
}
// 招待された側：招待コードと確認番号から同じ鍵を作る
async function acceptPairing(invite, pin) {
  const m = String(invite || '').match(/KKBP1\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{4,64})/);
  if (!m) throw new Error('format');
  pin = String(pin || '').normalize('NFKC').replace(/\D/g, '');
  if (pin.length !== 6) throw new Error('pin');
  const key = await pairKeyFrom(m[1], pin);
  return { key, partner: m[2], tag: await pairTag(key) };
}
const aesKey = keyB64 => subtle().importKey('raw', unb64u(keyB64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
// 世帯（ペアリングした端末の集まり）の鍵。どの端末からでも、確認番号つきの招待で新しい端末を加えられる
async function newHousehold() { const key = b64u(rnd(32)); return { key, tag: await pairTag(key) }; }
// 招待コード：秘密の値＋招待する端末＋（秘密の値と確認番号から作った鍵で暗号化した）世帯の鍵。確認番号は画面で見せるだけ
async function makeInvite(hh, device, cloud) {
  const secret = b64u(rnd(32));
  const pin = String(new Uint32Array(rnd(4).buffer)[0] % 1000000).padStart(6, '0');
  const k = await pairKeyFrom(secret, pin), iv = rnd(12);
  // クラウド共有を使っているときは、接続先も一緒に渡す（相手は何も入力しなくてよい）
  const plain = cloud && cloud.url ? enc.encode(JSON.stringify({ k: hh.key, u: cloud.url, a: cloud.anon })) : unb64u(hh.key);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('invite') }, await aesKey(k), plain));
  const box = new Uint8Array(12 + ct.length); box.set(iv); box.set(ct, 12);
  return { invite: `KKBP2.${secret}.${device}.${b64u(box)}`, pin };
}
async function acceptInvite(invite, pin) {
  const text = String(invite || '');
  if (/KKBP1\./.test(text) && !/KKBP2\./.test(text)) return acceptPairing(text, pin);
  const m = text.match(/KKBP2\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{4,64})\.([A-Za-z0-9_-]{60,})/);
  if (!m) throw new Error('format');
  pin = String(pin || '').normalize('NFKC').replace(/\D/g, '');
  if (pin.length !== 6) throw new Error('pin');
  const k = await pairKeyFrom(m[1], pin), box = unb64u(m[3]);
  let raw;
  try { raw = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: box.slice(0, 12), additionalData: enc.encode('invite') }, await aesKey(k), box.slice(12))); }
  catch (e) { throw new Error('pinwrong'); }
  let key = b64u(raw), cloud = null;
  if (raw.length !== 32) { const o = JSON.parse(dec.decode(raw)); key = o.k; if (o.u) cloud = { url: o.u, anon: o.a }; }
  return { key, partner: m[2], tag: await pairTag(key), cloud };
}
async function sealSync(pair, payload) {
  const body = enc.encode(JSON.stringify({ app: 'fufu-kakeibo', v: 2, ...payload }));
  const gz = await streamBytes(body, root.CompressionStream, 'gzip');
  const iv = rnd(12), tag = pair.tag;
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(tag) }, await aesKey(pair.key), gz || body));
  const out = new Uint8Array(1 + 12 + ct.length); out[0] = gz ? 1 : 0; out.set(iv, 1); out.set(ct, 13);
  return `KKB2.${tag}.${b64u(out)}`;
}
// 戻り値 { data, pair }。ペアリングしていない端末のもの・途中で切れたもの・改ざんされたものは例外
async function openSync(code, pairs) {
  const m = String(code || '').match(/KKB2\.([A-Za-z0-9_-]{8})\.([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('format');
  const pair = (pairs || []).find(p => p.tag === m[1]);
  if (!pair) throw new Error('unpaired');
  let u; try { u = unb64u(m[2]); } catch (e) { throw new Error('broken'); }
  if (u.length < 30) throw new Error('broken');
  let plain;
  try { plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: u.slice(1, 13), additionalData: enc.encode(pair.tag) }, await aesKey(pair.key), u.slice(13))); }
  catch (e) { throw new Error('broken'); }
  if (u[0] === 1) plain = await streamBytes(plain, root.DecompressionStream, 'gzip');
  const data = JSON.parse(dec.decode(plain));
  if (data.app !== 'fufu-kakeibo' || data.v !== 2) throw new Error('format');
  return { data, pair };
}


/* ---------- クラウド共有（記録を1件ずつ暗号化して置く） ----------
   room：世帯の鍵から作る合言葉。これを知らないとクラウドの記録を読み書きできない（サーバー側の行単位の制限で確認）。
   記録の中身は世帯の鍵で暗号化するので、クラウドの運営側にも読めない。 */
async function cloudRoom(hh) {
  const k = await subtle().importKey('raw', unb64u(hh.key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(new Uint8Array(await subtle().sign('HMAC', k, enc.encode('fufu-kakeibo-room-v1'))));
}
async function sealRec(hh, rec) {
  const iv = rnd(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('rec:' + rec.id) }, await aesKey(hh.key), enc.encode(JSON.stringify(rec))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64u(out);
}
async function openRec(hh, id, data) {
  const u = unb64u(data);
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: enc.encode('rec:' + id) }, await aesKey(hh.key), u.slice(12));
  const r = JSON.parse(dec.decode(new Uint8Array(plain)));
  if (!r || r.id !== id) throw new Error('mismatch');
  return r;
}
/* ---------- 参加コード（8桁の数字）で家族の端末を加える ----------
   招待する端末が、世帯の鍵と接続先を「参加コードから作った鍵」で暗号化してクラウドに置く。
   参加する端末は8桁を入れるだけで、それを取り出せる。置き場所も鍵も参加コードからしか作れない。30分で無効。 */
function newJoinCode() { return String(new Uint32Array(rnd(4).buffer)[0] % 100000000).padStart(8, '0'); }
async function joinKeys(code) {
  code = String(code || '').normalize('NFKC').replace(/\D/g, '');
  if (code.length !== 8) throw new Error('code');
  const room = 'join-' + Array.from(new Uint8Array(await subtle().digest('SHA-256', enc.encode('kk-join-room-v1:' + code))), b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
  const base = await subtle().importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits({ name: 'PBKDF2', salt: enc.encode('kk-join-key-v1'), iterations: 200000, hash: 'SHA-256' }, base, 256);
  return { room, key: b64u(new Uint8Array(bits)) };
}
async function sealJoin(key, obj) {
  const iv = rnd(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('join') }, await aesKey(key), enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64u(out);
}
async function openJoin(key, data) {
  const u = unb64u(data);
  const plain = await subtle().decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: enc.encode('join') }, await aesKey(key), u.slice(12));
  return JSON.parse(dec.decode(new Uint8Array(plain)));
}
const CLOUD_SQL = `-- 夫婦の家計簿：クラウド共有の準備（Supabase の SQL Editor に貼り付けて Run）
create table if not exists public.kakeibo (
  room text not null,
  id text not null,
  data text not null,
  updated_at bigint not null default 0,
  device text,
  seq bigint,
  primary key (room, id)
);
create sequence if not exists public.kakeibo_seq;
create index if not exists kakeibo_room_seq on public.kakeibo (room, seq);
create or replace function public.kakeibo_bump() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- 古い版で新しい版を上書きしない
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then return null; end if;
  new.seq := nextval('public.kakeibo_seq');
  return new;
end $$;
drop trigger if exists kakeibo_bump on public.kakeibo;
create trigger kakeibo_bump before insert or update on public.kakeibo for each row execute function public.kakeibo_bump();
alter table public.kakeibo enable row level security;
drop policy if exists kakeibo_select on public.kakeibo;
drop policy if exists kakeibo_insert on public.kakeibo;
drop policy if exists kakeibo_update on public.kakeibo;
-- 世帯の合言葉（x-room）を知っている端末だけが、その世帯の行を読み書きできる。削除は誰もできない
create policy kakeibo_select on public.kakeibo for select to anon using (room = coalesce(current_setting('request.headers', true)::json->>'x-room', '-'));
create policy kakeibo_insert on public.kakeibo for insert to anon with check (room = coalesce(current_setting('request.headers', true)::json->>'x-room', '-'));
create policy kakeibo_update on public.kakeibo for update to anon using (room = coalesce(current_setting('request.headers', true)::json->>'x-room', '-')) with check (room = coalesce(current_setting('request.headers', true)::json->>'x-room', '-'));
grant select, insert, update on public.kakeibo to anon;
`;

/* ---------- バックアップ（JSON。合言葉があれば中身を暗号化） ---------- */
async function makeBackup(st, pass, meta) {
  meta = meta || {};
  const recs = st.recs, count = Object.values(recs).filter(r => !r.deleted).length;
  const head = { app: 'fufu-kakeibo', type: 'backup', format: 1, at: Date.now(), count, by: meta.by || '', device: meta.device || '' };
  if (!pass) return JSON.stringify({ ...head, encrypted: false, recs }, null, 1);
  const body = enc.encode(JSON.stringify({ recs }));
  const gz = await streamBytes(body, root.CompressionStream, 'gzip');
  const salt = rnd(16), iv = rnd(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, await keyFrom(pass, salt), gz || body));
  return JSON.stringify({ ...head, encrypted: true, kdf: 'PBKDF2-SHA256-210000', cipher: 'AES-GCM-256', gzip: !!gz, salt: b64u(salt), iv: b64u(iv), data: b64u(ct) });
}
async function readBackup(text, pass) {
  let o; try { o = JSON.parse(String(text || '').replace(/^﻿/, '')); } catch (e) { throw new Error('format'); }
  if (!o || o.app !== 'fufu-kakeibo' || o.type !== 'backup') throw new Error('format');
  let recs;
  if (!o.encrypted) recs = o.recs;
  else {
    if (!pass) throw new Error('needpass');
    let plain;
    try { plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64u(o.iv) }, await keyFrom(pass, unb64u(o.salt)), unb64u(o.data))); }
    catch (e) { throw new Error('pass'); }
    if (o.gzip) plain = await streamBytes(plain, root.DecompressionStream, 'gzip');
    recs = JSON.parse(dec.decode(plain)).recs;
  }
  if (!recs || typeof recs !== 'object') throw new Error('format');
  const list = Object.values(recs).filter(r => r && typeof r.id === 'string' && typeof r.kind === 'string');
  return { at: o.at, count: list.filter(r => !r.deleted).length, by: o.by, encrypted: !!o.encrypted, recs: list };
}

/* ---------- CSV ---------- */
const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csv = rows => '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const KIND_JP = { expense: '支出', income: '収入', saving: '先取り貯蓄', furusato: 'ふるさと納税' };
function recordsCsv(st, year) {
  const rows = [['日付', '種類', '支払者・受取人', '店名・内容', '品名', '数量', '金額', 'カテゴリ', '区分', 'メモ', '入力元']];
  const bj = c => { const b = c === 'ふるさと納税' ? 'special' : bucketOf(c); return b ? BUCKETS[b].name : ''; };
  const list = st.all().filter(r => ['expense', 'income', 'saving', 'furusato'].includes(r.kind) && (!year || String(r.date).startsWith(year)))
    .sort((a, b) => String(a.date).localeCompare(b.date));
  for (const r of list) {
    if (r.kind === 'expense') {
      const lines = (r.lines || []).filter(l => typeof l.amount === 'number');
      if (!lines.length) rows.push([r.date, '支出', st.payerName(r.payer), r.store || '', '', '', r.total, r.cat || UNCAT, bj(r.cat || UNCAT), r.memo || '', r.source || '']);
      else {
        for (const l of lines) rows.push([r.date, '支出', st.payerName(r.payer), r.store || '', l.name || '', l.qty ?? '', l.amount, l.cat || UNCAT, bj(l.cat || UNCAT), r.memo || '', r.source || '']);
        const diff = (Number(r.total) || 0) - lines.reduce((a, l) => a + l.amount, 0);
        if (diff) rows.push([r.date, '支出', st.payerName(r.payer), r.store || '', '（税・値引き等の差額）', '', diff, '', '', '明細合計と支払合計額の差', r.source || '']);
      }
    } else if (r.kind === 'income') rows.push([r.date, '収入', st.payerName(r.person), INCOME_TYPES[r.itype] || '', '', '', r.amount, '', '', r.memo || '', '']);
    else if (r.kind === 'saving') rows.push([r.date, '先取り貯蓄', st.payerName(r.payer), r.account || '', '', '', r.amount, SAVING_CAT, 'SAVINGS', r.memo || '', r.source || '']);
    else rows.push([r.date, 'ふるさと納税', '', r.city || '', '', '', r.amount, 'ふるさと納税', '特別費', r.onestop ? 'ワンストップ特例' : '', '']);
  }
  return csv(rows);
}
// 年間集計（カテゴリ × 月）：Excelの年間集計シートと同じ並び
function yearCsv(st, year) {
  const y = yearStats(st, year);
  const head = ['区分', 'カテゴリ', ...y.months.map((_, i) => `${i + 1}月`), '年間合計'];
  const rows = [head];
  const row = (b, c, f) => { const v = y.months.map(f); rows.push([b, c, ...v, v.reduce((a, x) => a + x, 0)]); };
  row('収入', '手取り', m => m.takeHome);
  row('収入', '扶養手当（手取り外）', m => m.allowance);
  row('収入', 'ボーナス', m => m.bonus);
  for (const b of ['needs', 'wants', 'special']) {
    const cs = b === 'special' ? [...catsOf(b), 'ふるさと納税'] : catsOf(b);
    for (const c of cs) row(BUCKETS[b].name, c, m => m.cats[c] || 0);
    row(BUCKETS[b].name, '小計', m => m.used[b]);
  }
  row('未分類', UNCAT, m => m.uncat);
  row('SAVINGS', SAVING_CAT, m => m.saved);
  rows.push(['SAVINGS', '貯蓄率', ...y.months.map(m => m.takeHome ? (m.saved / m.takeHome * 100).toFixed(1) + '%' : ''), y.takeHome ? (y.savingRate * 100).toFixed(1) + '%' : '']);
  return csv(rows);
}

/* ---------- 品目のカテゴリ推定（端末内OCRのときの簡易版） ---------- */
const DAILY = /ティッシュ|トイレット|キッチンペーパー|ラップ|ホイル|ゴミ袋|ごみ袋|洗剤|柔軟剤|漂白|スポンジ|シャンプー|コンディショナー|リンス|ボディソープ|ハンドソープ|石け|石鹸|歯ブラシ|歯磨|マスク|綿棒|化粧|乳液|日焼け|生理|おむつ|オムツ|おしりふき|電池|ボールペン|ノート|レジ袋|袋|詰替|詰め替え|消臭|殺虫|ハンガー/;
const MEDIC = /薬|目薬|湿布|絆創膏|ばんそうこう|カットバン|体温計|ロキソ|バファリン|イブ|葛根|ビタミン剤/;
const DINING = /スターバックス|ドトール|タリーズ|マクドナルド|モスバーガー|すき家|吉野家|松屋|サイゼリヤ|ガスト|食堂|レストラン|カフェ|居酒屋|ラーメン屋|寿司|焼肉|定食/;
function guessCat(name, store) {
  const n = String(name || '');
  if (DINING.test(store || '')) return '外食';
  if (MEDIC.test(n)) return '医療費';
  if (DAILY.test(n)) return '日用品';
  return '食費';
}


/* ---------- 分析（年間・月間・気づき） ---------- */
// 月間収支 = 手取り − 先取り貯蓄 − 生活の支出（NEEDS＋WANTS＋未分類）。特別費は年間予算から出すので別に数える
function analyze(st, year, ym, today = todayStr()) {
  const s = st.settings(), y = yearStats(st, year, today);
  const rows = y.months.map((m, i) => ({ month: i + 1, ym: m.ym, takeHome: m.takeHome, allowance: m.allowance, bonus: m.bonus,
    needs: m.used.needs, wants: m.used.wants, special: m.used.special, uncat: m.uncat, saved: m.saved,
    spend: m.spend, balance: m.takeHome - m.saved - m.spend,
    savingRate: m.takeHome ? m.saved / m.takeHome : null, needsRate: m.takeHome ? m.used.needs / m.takeHome : null, wantsRate: m.takeHome ? m.used.wants / m.takeHome : null }));
  const active = rows.filter(r => r.takeHome > 0 || r.spend > 0 || r.saved > 0);
  const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const tot = { takeHome: sum('takeHome'), allowance: sum('allowance'), bonus: sum('bonus'), needs: sum('needs'), wants: sum('wants'), special: sum('special'), uncat: sum('uncat'), saved: sum('saved'), spend: sum('spend') };
  tot.balance = tot.takeHome - tot.saved - tot.spend;
  const rate = (a, b) => (b ? a / b : null);
  tot.savingRate = rate(tot.saved, tot.takeHome); tot.needsRate = rate(tot.needs, tot.takeHome); tot.wantsRate = rate(tot.wants, tot.takeHome);
  const R = { needs: s.ratios.needs / 100, wants: s.ratios.wants / 100, savings: s.ratios.savings / 100 };

  const ms = monthStats(st, ym, today), prevYm = addMonths(ym, -1), ps = monthStats(st, prevYm, today);
  const month = { ym, stats: ms, balance: ms.takeHome - ms.saved - ms.spend,
    buckets: ['needs', 'wants', 'savings'].map(b => {
      const t = ms.target[b], u = b === 'savings' ? ms.saved : ms.used[b];
      const st2 = ms.status[b]; let judge = '—';
      if (t) judge = b === 'savings' ? (u >= t ? '達成' : '未達') : st2.level === 'over' ? '超過' : st2.level === 'pace' ? 'ペース注意' : '範囲内';
      return { b, name: BUCKETS[b].name, jp: BUCKETS[b].jp, target: t, used: u, rate: t ? u / t : null, judge };
    }),
    cats: Object.entries(ms.cats).sort((a, b) => b[1] - a[1]),
    records: st.all().filter(r => ['expense', 'income', 'saving', 'furusato'].includes(r.kind) && ymOf(r.date) === ym).sort((a, b) => String(a.date).localeCompare(b.date)),
  };
  // 前月比（カテゴリ別の増減）
  const allCats = new Set([...Object.keys(ms.cats), ...Object.keys(ps.cats)]);
  month.changes = [...allCats].map(c => ({ cat: c, now: ms.cats[c] || 0, prev: ps.cats[c] || 0, diff: (ms.cats[c] || 0) - (ps.cats[c] || 0) }))
    .filter(x => x.diff !== 0).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, 5);

  // 気づき
  const ins = [], pct = v => (v * 100).toFixed(1) + '%', yen = v => '¥' + Math.round(v).toLocaleString('ja-JP');
  if (!active.length) ins.push({ level: 'info', text: `${year}年の記録はまだありません。` });
  else {
    if (tot.takeHome) {
      const gap = tot.saved - tot.takeHome * R.savings;
      ins.push(tot.savingRate >= R.savings
        ? { level: 'good', text: `年間の貯蓄率は${pct(tot.savingRate)}で、目標${s.ratios.savings}%を達成しています（目標より${yen(gap)}多く先取り）。` }
        : { level: 'warn', text: `年間の貯蓄率は${pct(tot.savingRate)}で、目標${s.ratios.savings}%に${yen(-gap)}足りません。月初の先取り額を見直すと改善します。` });
      const wantsOver = rows.filter(r => r.takeHome && r.wants > r.takeHome * R.wants);
      if (wantsOver.length) ins.push({ level: 'warn', text: `WANTS（予備費）が目標${s.ratios.wants}%を超えた月：${wantsOver.map(r => r.month + '月').join('・')}（年平均${pct(tot.wantsRate)}）。` });
      else ins.push({ level: 'good', text: `WANTS（予備費）はすべての月で目標${s.ratios.wants}%以内です（年平均${pct(tot.wantsRate)}）。` });
      const needsOver = rows.filter(r => r.takeHome && r.needs > r.takeHome * R.needs);
      if (needsOver.length) ins.push({ level: 'warn', text: `NEEDS（基本生活費）が目標${s.ratios.needs}%を超えた月：${needsOver.map(r => r.month + '月').join('・')}。固定費（家賃・通信・保険）の見直し候補です。` });
      const minus = rows.filter(r => r.takeHome && r.balance < 0);
      if (minus.length) ins.push({ level: 'warn', text: `月間収支がマイナスになった月：${minus.map(r => `${r.month}月（${yen(r.balance)}）`).join('・')}。` });
    } else ins.push({ level: 'info', text: '手取り（給与）が記録されていないため、5:2:3の割合は計算できません。' });
    const wantsCats = Object.entries(y.catTotals).filter(([c]) => bucketOf(c) === 'wants').sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (wantsCats.length) ins.push({ level: 'info', text: `WANTSの大きい順：${wantsCats.map(([c, v]) => `${c} ${yen(v)}${tot.takeHome ? `（手取りの${pct(v / tot.takeHome)}）` : ''}`).join('、')}。` });
    if (tot.uncat) { const n = st.all('expense').filter(r => String(r.date).startsWith(year) && alloc(r).has(UNCAT)).length; ins.push({ level: 'warn', text: `未分類の支出が${n}件（${yen(tot.uncat)}）あります。分類すると5:2:3の判定が正確になります。` }); }
    const sp = y.special;
    if (sp.budget) {
      const nowM = String(today).startsWith(year) ? +String(today).slice(5, 7) : 12;
      const proj = nowM ? Math.round(sp.spent / nowM * 12) : sp.spent;
      ins.push(sp.spent > sp.budget ? { level: 'warn', text: `特別費は年間予算${yen(sp.budget)}を${yen(sp.spent - sp.budget)}超えています。` }
        : { level: proj > sp.budget ? 'warn' : 'good', text: `特別費は予算${yen(sp.budget)}のうち${yen(sp.spent)}（${pct(sp.spent / sp.budget)}）を使用。このペースだと年末に約${yen(proj)}${proj > sp.budget ? 'で予算を超える見込み' : 'で予算内'}です。` });
    }
    if (y.medical) ins.push({ level: y.medical >= 100000 ? 'good' : 'info', text: y.medical >= 100000 ? `医療費は${yen(y.medical)}で10万円を超えています。医療費控除を検討してください（所得200万円未満の人は所得の5%が基準）。` : `医療費は${yen(y.medical)}（10万円まであと${yen(100000 - y.medical)}）。` });
    if (y.furusato.length) { const n = new Set(y.furusato.map(r => r.city)).size; ins.push({ level: n > 5 ? 'warn' : 'info', text: `ふるさと納税は${n}自治体・${yen(y.furusatoTotal)}。${n > 5 ? '6自治体以上なのでワンストップ特例は使えず、確定申告が必要です。' : 'ワンストップ特例は5自治体以内が条件です。'}` }); }
    if (month.changes.length) { const up = month.changes.filter(c => c.diff > 0).slice(0, 2); if (up.length) ins.push({ level: 'info', text: `${+ym.slice(5)}月は前月より ${up.map(c => `${c.cat}が${yen(c.diff)}`).join('、')} 増えました。` }); }
  }
  return { year, ym, settings: s, rows, tot, month, special: y.special, medical: y.medical, furusato: y.furusato, furusatoTotal: y.furusatoTotal, catTotals: y.catTotals, insights: ins, months: y.months };
}


/* ---------- 夫婦の清算 ---------- */
// 清算済みの記録ID（清算記録に含まれるもの）
function settledIds(st) {
  const m = new Map();
  for (const r of st.all('settle')) for (const id of r.ids || []) m.set(id, r);
  return m;
}
// 清算の候補：ひで／まいかが払った支出・先取り貯蓄、受け取った「その他の収入」（共通の財布から払ったものは対象外）
function settleCandidates(st, ym) {
  const done = settledIds(st);
  return st.all().filter(r => ymOf(r.date) === ym && (
      (r.kind === 'expense' && (r.payer === 'a' || r.payer === 'b')) ||
      (r.kind === 'saving' && (r.payer === 'a' || r.payer === 'b')) ||
      (r.kind === 'income' && r.itype === 'other' && (r.person === 'a' || r.person === 'b'))))
    .sort((x, y) => String(x.date).localeCompare(y.date))
    .map(r => {
      const who = r.kind === 'income' ? r.person : r.payer;
      const amount = r.kind === 'expense' ? Number(r.total) || 0 : Number(r.amount) || 0;
      const cats = r.kind === 'expense' ? [...alloc(r).keys()] : [];
      const personal = r.kind === 'expense' && cats.length === 1 && cats[0] === 'お小遣い';
      return { id: r.id, kind: r.kind, date: r.date, who, amount, sign: r.kind === 'income' ? -1 : 1,
        label: r.kind === 'income' ? (r.memo || 'その他の収入') : r.kind === 'saving' ? `先取り貯蓄${r.account ? '：' + r.account : ''}` : (r.store || r.memo || cats[0] || ''),
        cats, settled: done.get(r.id) || null, defaultOn: r.kind === 'expense' && !personal };
    });
}
// 清算額の計算：家計の支出を個人の口座から払った分は、共通の口座から本人に戻す。
// 家計の収入を個人の口座で受け取った分は、本人から共通の口座へ入れる（戻し額から差し引く）。
// manual = [{who:'a'|'b', dir:'in'|'out', amount, memo}]：in＝本人が立て替えた（共通→本人）、out＝本人が家計のお金を預かっている（本人→共通）
// 戻り値 per.a.net が正なら「共通 → ひで」、負なら「ひで → 共通」
function computeSettle(cands, ids, manual) {
  const per = { a: { paid: 0, received: 0, manual: 0, net: 0 }, b: { paid: 0, received: 0, manual: 0, net: 0 } };
  const sel = cands.filter(c => ids.includes(c.id) && !c.settled);
  for (const c of sel) { const p = per[c.who]; if (!p) continue; if (c.sign < 0) p.received += c.amount; else p.paid += c.amount; }
  for (const m of manual || []) { const v = Math.round(Number(m.amount) || 0); if (!(v > 0) || !per[m.who]) continue; per[m.who].manual += m.dir === 'out' ? -v : v; }
  for (const k of ['a', 'b']) per[k].net = per[k].paid - per[k].received + per[k].manual;
  return { count: sel.length, per, total: per.a.net + per.b.net };
}


/* ---------- カード・銀行の明細CSVの取り込み ---------- */
function decodeCsv(u8) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8).replace(/^﻿/, ''); }
  catch (e) { return new TextDecoder('shift_jis').decode(u8); }
}
function parseCsvText(t) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const NK = s => String(s || '').normalize('NFKC');
function parseDate(s) {
  const t = NK(s).trim(); let m;
  if ((m = t.match(/(\d{4})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})/))) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  if ((m = t.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = t.match(/^(\d{2})[/.](\d{1,2})[/.](\d{1,2})$/))) return `20${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  return '';
}
const parseAmt = s => { const t = NK(s).replace(/[¥,円\s]/g, '').replace(/[−‐ー―]/g, '-'); return /^-?\d+$/.test(t) ? parseInt(t, 10) : null; };
// 店名の整形：決済方法の印（QP/ AP/ ID/ /NFC など）を外す
function cleanStore(s) {
  return NK(s).replace(/^(QP|AP|ID|PAYPAY|楽天ペイ|D払い)\s*[\/／*]\s*/i, '').replace(/^SQ\s*\*\s*/i, '').replace(/\/(NFC|A|ID|QP)$/i, '').replace(/\((V・F|VF)\)$/, '').replace(/\/$/, '').replace(/\s+/g, ' ').trim();
}
// 照合用のキー：小さいカナを大きいカナにそろえ、記号と空白を除く（カード明細は「フアミリー」のように大きいカナで印字されるため）
const SMALL = { 'ァ': 'ア', 'ィ': 'イ', 'ゥ': 'ウ', 'ェ': 'エ', 'ォ': 'オ', 'ッ': 'ツ', 'ャ': 'ヤ', 'ュ': 'ユ', 'ョ': 'ヨ', 'ヮ': 'ワ', 'ヵ': 'カ', 'ヶ': 'ケ' };
const merchantKey = s => NK(cleanStore(s)).toUpperCase().replace(/[ァィゥェォッャュョヮヵヶ]/g, c => SMALL[c]).replace(/[ー\-－‐―]/g, '').replace(/[\s・.,()（）\/／*＊!！]/g, '');
const CARD_RULES_SRC = [
  [/ドコモリヨウキン|ドコモ|AU(リヨウ|ツウワ)|ソフトバンク|ワイモバイル|ラクテンモバイル|UQモバイル|アハモ|AHAMO/, '携帯'],
  [/トウキヨウトスイドウ|東京都水道|スイドウキヨク|水道局/, '水道'],
  [/レモンガス|トウキヨウガス|東京ガス|ガス(リヨウ|ダイ)/, 'ガス'],
  [/コスモデンキ|トウキヨウデンリヨク|東京電力|デンキダイ|ENEOSデンキ|エネオスデンキ|デンリヨク/, '電気'],
  [/NTTコミユニケ|ビツグローブ|BIGLOBE|ニフテイ|ソネツト|SONET|NURO|ヒカリ(リヨウ|ツウシン)|プロバイダ/, 'ネット'],
  [/ビヨウイン|病院|クリニツク|シカイイン|歯科|イイン|医院|ヤツキヨク|薬局|チヨウザイ|調剤/, '医療費'],
  [/ホケン|保険|セイメイ|生命|ソンポ|損保|カイジヨウ/, '保険'],
  [/セブンイレブン|フアミリーマート|ローソン|ミニストツプ|ニユーデイズ|デイリーヤマザキ/, '食費'],
  [/ウドン|ソバ|スシロ|クラズシ|スシ|マクドナルド|スターバツクス|ドトール|タリーズ|サイゼリヤ|ガスト|ロイヤルホスト|モスバーガー|^マツヤ|ナカウ|スキヤ|ヨシノヤ|イツプウドウ|ラーメン|シヨクドウ|ゴハンドコロ|ウナギ|シヤブシヤブ|バル|サケリア|スカイラーク|カフエ|コーヒー|ケンタツキー|ピザ|カレー|テイシヨク|イザカヤ|タチノミ|リヨウリ|ヨウメン|ハコネソバ|ヴエントレオーネ|スカナゴツソ|ブルプル|ハイチーズ|モンジヤ|アロミツク|ザエカ/, '外食'],
  [/オオゼキ|マイバスケツト|トウキユウストア|サミツト|イトーヨーカドー|オーケー|セイジヨウイシイ|イオン|ライフ|マルエツ|セイユウ|西友|ヤオコー|ベルク|イナゲヤ|スーパー|ヨークマート|ユーコープ|コープ|生協|ピーコツク|カルデイ|クラシノマーケツト|タイヨウシヨクヒン|ヒダカヤ|ザフアーム|イチゴエン|シヤトレーゼ|パテイスリー|ドーナツ|ベーカリー|パンヤ|デリフランス|コカコーラ|ジハンキ|ベンデイング|ジエイエイ/, '食費'],
  [/ココカラフアイン|マツモトキヨシ|サンドラツグ|トモズ|ウエルシア|ウエルパーク|スギヤツキヨク|ツルハ|クリエイト|ドラツグ|キヤンドウ|セリア|ダイソー|ホームセンター|シマチユウ|ニトリ|ケユカ|クリーニング|ユニクロ|^GU$|ジーユーストア|シマムラ|ニシマツヤ|ワツツ|無印|ムジルシ|ロケツトナウ|ROCKETNOW|ノジマ|ビツクカメラ|ヨドバシ|ドンキホーテ/, '日用品'],
  [/^ETC|コウソクドウロ|高速|エネオス|ENEOS|イデミツ|出光|コスモセキユ|ガソリン|タイムズ|TIMES|チユウシヤジヨウ|パーキング|タクシー|ゴー\(?タクシ|ニホンコウツウ|ミツヤエミタス|スイカ|SUICA|パスモ|PASMO|デンテツ|ジエイアール|^JR|メトロ|ジヨウシヤケン|リヨコウヨヤク/, '交通'],
  [/デイズニー|シネマ|映画|スイゾクカン|水族館|ドウブツエン|ユウエンチ|KIDSDOM|コドモノクニ|ボウリング|カラオケ|ブツクオフ|ツタヤ|ホンヤ|書店|ブツクス|トイザラス/, '教育娯楽'],
  [/ジム|フイツトネス|ヨガ|スポーツ/, '趣味'],
];
// 店名のキーと同じ整形（長音・ハイフンを除く）をルールにもかける
const CARD_RULES = CARD_RULES_SRC.map(([re, cat]) => [new RegExp(re.source.replace(/[ー\-]/g, '')), cat]);
// 店ごとのカテゴリ推定：学習したルール → 決まりの辞書 → 不明（未分類）
function guessCardCat(st, store) {
  const key = merchantKey(store);
  const learned = st.get('rule-' + key);
  if (learned && learned.cat) return { cat: learned.cat, how: 'learned' };
  if (/^AMAZON|^アマゾン|AMAZONCOJP|楽天|ラクテンイチバ|YAHOO|メルカリ/.test(key)) return { cat: '日用品', how: 'mixed' };
  if (/ライズシヨツピング|グランベリパク|ジヨイナス|ルミネ|マルイ|タカシマヤ|ララテラス|アウトレツト|パルコ|アトレ|エキナカ|エトモ/.test(key)) return { cat: C_UNCAT, how: 'mixed' };
  for (const [re, cat] of CARD_RULES) if (re.test(key)) return { cat, how: 'rule' };
  return { cat: C_UNCAT, how: 'unknown' };
}
const C_UNCAT = '未分類';
const CARD_NAMES = ['エポスカード', '楽天カード', '三井住友カード', 'JCB', 'イオンカード', 'セゾン', 'dカード', 'PayPayカード', 'au PAY カード', 'ビューカード', 'オリコ', 'アメリカン・エキスプレス', 'ゆうちょ銀行', '三菱UFJ銀行', '三井住友銀行', 'みずほ銀行', 'りそな銀行', '楽天銀行', '住信SBIネット銀行', 'PayPay銀行'];
// 明細CSV → 取り込み候補の行
function parseStatement(text) {
  const rows = parseCsvText(text);
  const head = rows.slice(0, 3).flat().join(' ');
  const source = CARD_NAMES.find(n => head.includes(n)) || 'カード・銀行の明細';
  let hi = -1, col = {};
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i].map(c => NK(c));
    const f = re => r.findIndex(c => re.test(c));
    const d = f(/利用日|ご利用年月日|利用年月日|取引日|日付|年月日|お取引日/), a = f(/利用金額|ご利用金額|金額|お支払金額|支払金額/), o = f(/出金|お引出し|お支払/), n = f(/入金|お預入れ/);
    const sname = f(/利用店名|ご利用場所|利用先|加盟店|店名|摘要|お取引内容|内容|明細/);
    if (d >= 0 && (a >= 0 || o >= 0) && sname >= 0) { hi = i; col = { d, a, o: a >= 0 ? -1 : o, n: a >= 0 ? -1 : n, s: sname, note: f(/備考|メモ/), kind: f(/種別/) }; break; }
  }
  if (hi < 0) throw new Error('format');
  const out = [], skipped = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i]; if (!r || r.every(c => !String(c).trim())) continue;
    const date = parseDate(r[col.d]);
    const note = col.note >= 0 ? NK(r[col.note] || '') : '';
    const kindCell = col.kind >= 0 ? NK(r[col.kind] || '') : '';
    if (!date) continue;   // 合計行・注記
    if (/取消|＊5|\*5|解約/.test(note + kindCell)) { skipped.push({ date, store: r[col.s], reason: '取消・解約' }); continue; }
    let amount = null, dir = 'out';
    if (col.a >= 0) amount = parseAmt(r[col.a]);
    else { const o = parseAmt(r[col.o]), n = col.n >= 0 ? parseAmt(r[col.n]) : null; if (o) amount = o; else if (n) { amount = n; dir = 'in'; } }
    if (amount == null || amount === 0) continue;
    const store = cleanStore(r[col.s]);
    out.push({ date, store, raw: String(r[col.s]).trim(), amount, dir });
  }
  // 同じ日・同じ店・同じ金額が複数ある場合も区別できるキー
  const seen = new Map();
  for (const x of out) { const k = `${source}|${x.date}|${x.amount}|${merchantKey(x.store)}|${x.dir}`; const n = (seen.get(k) || 0) + 1; seen.set(k, n); x.importKey = `${k}|${n}`; }
  return { source, rows: out, skipped };
}
// 取り込み候補を、既存の記録・取り込み済み・締めた月と突き合わせる
function planImport(st, parsed, opts = {}) {
  const days = opts.days ?? 3;
  const imported = new Set(st.all('expense').concat(st.all('income')).map(r => r.importKey).filter(Boolean));
  const used = new Set();
  const others = st.all('expense').filter(r => !r.importKey);
  const dayNum = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
  return parsed.rows.map(x => {
    const g = x.dir === 'in' ? { cat: '', how: 'income' } : guessCardCat(st, x.store);
    let status = 'new', match = null;
    const nth = +x.importKey.split('|').pop();
    if (imported.has(x.importKey)) status = 'imported';
    else if (nth > 1 && !opts.includeSame) status = 'same';   // 同じ日・同じ店・同じ金額の2件目以降
    else if (st.isClosed(ymOf(x.date))) status = 'closed';
    else if (x.dir === 'out') {
      match = others.find(r => !used.has(r.id) && Math.round(Number(r.total)) === x.amount && Math.abs(dayNum(r.date) - dayNum(x.date)) <= days);
      if (match) { status = 'dup'; used.add(match.id); }
    }
    return { ...x, key: merchantKey(x.store), cat: g.cat, how: g.how, status, match };
  });
}
function applyImport(st, plan, { payer, source, includeDup = false, includeSame = false, includeIncome = false, cats = {} }) {
  let n = 0, total = 0;
  for (const x of plan) {
    if (x.status === 'imported' || x.status === 'closed') continue;
    if (x.status === 'dup' && !includeDup) continue;
    if (x.status === 'same' && !includeSame) continue;
    if (x.dir === 'in' && !includeIncome) continue;
    const id = importId(x.importKey);
    if (st.recs[id] && !st.recs[id].deleted) continue;
    const prev = st.recs[id];
    if (x.dir === 'in') st.recs[id] = stamp(st, { id, kind: 'income', date: x.date, amount: x.amount, person: payer === 'b' ? 'b' : 'a', itype: 'other', memo: `${source}：${x.store}`, importKey: x.importKey, source: 'card' }, prev, 'import');
    else st.recs[id] = stamp(st, { id, kind: 'expense', date: x.date, store: x.store, payer, total: x.amount, cat: cats[x.key] || x.cat || C_UNCAT, lines: [], memo: source, source: 'card', importKey: x.importKey }, prev, 'import');
    n++; total += x.amount;
  }
  st.save();
  return { count: n, total };
}
// 店ごとに覚えたカテゴリ（同期される）
function fnv(str, seed) { let h = seed >>> 0; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }
const importId = key => 'im-' + fnv(key, 2166136261) + fnv(key, 3323198485);
// 同じ明細（importKey が同じ）の記録が複数あれば1件に整理する（以前のIDの付け方や、2台で別々に取り込んだ分）
function dedupeImports(st) {
  const by = new Map(); let n = 0;
  for (const r of st.all()) if (r.importKey) { const a = by.get(r.importKey) || []; a.push(r); by.set(r.importKey, a); }
  for (const [, arr] of by) {
    if (arr.length < 2) continue;
    arr.sort((x, y) => (x.updatedAt || 0) - (y.updatedAt || 0));
    const keep = arr.find(r => r.id === importId(r.importKey)) || arr[arr.length - 1];
    for (const r of arr) if (r !== keep) { st.recs[r.id] = st.tomb(r, 'dedupe'); n++; }
  }
  if (n) st.save();
  return n;
}
function saveRule(st, key, cat) { st.put({ id: 'rule-' + key, kind: 'rule', key, cat }); }

const api = { savingPlan, dedupeImports, importId, decodeCsv, parseCsvText, parseStatement, planImport, applyImport, saveRule, guessCardCat, merchantKey, cleanStore, settledIds, settleCandidates, computeSettle, analyze, BUCKETS, CATS, UNCAT, SAVING_CAT, bucketOf, catsOf, INCOME_TYPES, PAYERS, todayStr, ymOf, daysIn, addMonths,
  createStore, postFixed, isDue, alloc, monthStats, monthCalendar, yearStats, exportSync, changedSince, decodeSync, merge, resolveConflict, stamp, revsOf, bodyOf, META,
  newPairing, acceptPairing, cloudRoom, newJoinCode, joinKeys, sealJoin, openJoin, sealRec, openRec, CLOUD_SQL, newHousehold, makeInvite, acceptInvite, sealSync, openSync, pairTag, makeBackup, readBackup, randomId, recordsCsv, yearCsv, guessCat };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof self !== 'undefined' ? self : globalThis);
