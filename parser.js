/* レシートOCRテキスト → { date, store, total, items[] } */
(function (root) {
  'use strict';

  // 全角英数・記号を半角へ、OCRの癖を補正
  function normalizeLine(s) {
    s = String(s || '').normalize('NFKC')   // 半角カナ→全角、全角英数→半角
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/[，、](?=\d{3})/g, ',')
      .replace(/[．。]/g, '.')
      .replace(/[￥]/g, '¥')
      .replace(/[－−―‐ｰ](?=\s*[¥\\]?\s*\d)/g, '-').replace(/ー(?=\s?[¥\\]\s*\d)/g, '-')
      .replace(/[＠]/g, '@').replace(/[＊]/g, '*').replace(/[：]/g, ':')
      .replace(/[／]/g, '/').replace(/[（]/g, '(').replace(/[）]/g, ')')
      .replace(/[×xX✕](?=\s*[単@¥\\]?\s*\d)/g, '×')
      .replace(/　/g, ' ');
    // 日本語文字の間の不要な空白を削除
    // 紙の端などが縦線として読まれたもの（| 」 [ ] など）を行頭・行末から除く
    s = s.replace(/^[\s|｜!Il\[\]「」『』_~^`'"]+(?=\S)/, '').replace(/[\s|｜\[\]「」『』_~^`'"]+$/, '');
    s = s.replace(/([^\x00-\x7F])\s+(?=[^\x00-\x7F])/g, '$1');
    // ¥ の誤認識（\ や Y）を補正
    s = s.replace(/(^|[\s(（-])[\\Y](?=\s*\d)/g, '$1¥').replace(/\\(?=\s*\d)/g, '¥');
    s = s.replace(/¥\s*Y\s*(?=\d)/g, '¥').replace(/¥\s*[\]|lI!](?=\s*\d)/g, '¥1').replace(/¥\s+(?=\d)/g, '¥');
    // 金額の中の文字の誤認識（O→0、l/I/|→1）
    s = s.replace(/(¥[\d,]*)[Oo](?=[\d,]|$)/g, '$10').replace(/(¥[\d,]*\d)[lI|](?=[\d,]|$)/g, '$11');
    // 桁区切りの誤認識（1.630 / 1, 000 / 1,.426 → 1,630 / 1,000 / 1,426）
    for (let i = 0; i < 3; i++) s = s.replace(/(\d)\s*[.,]+\s*[.,]*\s*(\d{3})(?!\d)/g, '$1,$2');
    // 漢字の間の ] は「丁」の誤認識が多い（三]目 → 三丁目）
    s = s.replace(/([\u4E00-\u9FFF])\](?=[\u4E00-\u9FFF])/g, '$1丁');
    return s.trim();
  }

  function toInt(str) {
    const n = parseInt(String(str).replace(/[,\s]/g, ''), 10);
    return Number.isFinite(n) ? n : null;
  }

  const AMOUNT_RE = /(?:(-|△|▲)\s?)?¥?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*円?\s*(?:[*※軽外内税非掛ﾋﾞ%A-Za-z]{0,3})\s*$/;

  // 行末の金額を取り出す
  function trailingAmount(line) {
    const m = line.match(AMOUNT_RE);
    if (!m) return null;
    const v = toInt(m[2]);
    if (v === null) return null;
    const before = line.slice(0, m.index);
    return { value: (m[1] ? -v : v), text: m[0], before: before.trim(), hasYen: /¥|円/.test(m[0]) };
  }

  function pad(n) { return String(n).padStart(2, '0'); }
  function validDate(y, m, d) {
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d);
    if (dt.getMonth() !== m - 1) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  // OCRで取り違えやすい数字（感熱紙の 0 が 9・6・8 に、1 が 7 に読まれるなど）
  const DIGIT_ALT = { '0': '968', '9': '0', '6': '05', '8': '036', '1': '7', '7': '1', '3': '8', '5': '6' };
  const WD = '日月火水木金土';
  function dateCands(ys, ms, ds) {
    // 月・日の各桁を取り違え候補に置き換えた組み合わせ（置き換えた数も数える）
    const out = [];
    const alts = str => { let res = [{ s: '', n: 0 }]; for (const ch of str) { const nx = []; for (const r of res) { nx.push({ s: r.s + ch, n: r.n }); for (const a of (DIGIT_ALT[ch] || '')) nx.push({ s: r.s + a, n: r.n + 1 }); } res = nx; } return res; };
    for (const m of alts(ms)) for (const d of alts(ds)) { const r = validDate(+ys, +m.s, +d.s); if (r) out.push({ r, n: m.n + d.n }); }
    return out;
  }
  function pickDate(ys, ms, ds, wdCh, today) {
    let y = +ys; if (y > 2100) y = +('20' + String(ys).slice(2));   // 2926 → 2026（0を9と誤認）
    const future = r => today && r > today;
    const wdOk = r => !wdCh || WD[new Date(r + 'T00:00:00').getDay()] === wdCh;
    const cands = dateCands(String(y), ms, ds).filter(c => !future(c.r));
    if (!cands.length) return '';
    const orig = cands.find(c => c.n === 0);
    if (orig && wdOk(orig.r)) return orig.r;
    const byWd = cands.filter(c => wdCh && wdOk(c.r)).sort((a, b) => a.n - b.n);
    if (byWd.length && (byWd.length === 1 || byWd[0].n < byWd[1].n)) return byWd[0].r;
    if (orig) return orig.r;
    // 曜日で決められないとき：先頭の 9・6・8 を 0 に戻すだけで正しい日付になるものを優先
    const lead = cands.filter(c => c.n === 1).sort((a, b) => a.n - b.n);
    return lead.length ? lead[0].r : '';
  }
  function findDate(lines, today) {
    if (today === undefined) { const t = new Date(); today = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate() + 1)}`; }
    for (const raw of lines) {
      const l = raw.replace(/[Zz<]\s*(?=0\d{2}\s*[年/.\-])/g, '2').replace(/(\d)[Oo](?=\d|\s*[月日/])/g, '$10').replace(/(^|[^\d])[Oo](?=\d\s*[月日])/g, '$10');
      let m;
      if ((m = l.match(/(2\d{3})\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})\s*日?\s*[(（]?\s*([日月火水木金土])?/))) {
        const r = pickDate(m[1], m[2], m[3], m[4], today); if (r) return r;
      }
      if ((m = l.match(/(?:令和|R)\s*(\d{1,2}|元)\s*[年/.\-]\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})\s*日?\s*[(（]?\s*([日月火水木金土])?/))) {
        const r = pickDate(String(2018 + (m[1] === '元' ? 1 : +m[1])), m[2], m[3], m[4], today); if (r) return r;
      }
      if ((m = l.match(/(?:^|[^\d])(\d{2})\s*[/.]\s*(\d{1,2})\s*[/.]\s*(\d{1,2})(?!\d)\s*[(（]?\s*([日月火水木金土])?/))) {
        const r = pickDate(String(2000 + +m[1]), m[2], m[3], m[4], today); if (r) return r;
      }
    }
    return '';
  }

  const NOT_STORE = /領収|レシート|receipt|TEL|電話|ＴＥＬ|〒|登録番号|https?:|www\.|\.com|\.jp|^\d|年.*月.*日|[都道府県].*[区市町村].*\d|ありがとう|お買上|いらっしゃい|責No|レジ|担当/i;
  function findStore(lines) {
    const top = lines.slice(0, 8);
    const strong = top.find(l => /(店|ストア|マート|スーパー|商店|薬局|ドラッグ|株式会社|\(株\)|コンビニ|食堂|書店)/.test(l) && !NOT_STORE.test(l) && l.length <= 30);
    if (strong) return strong.replace(/\s{2,}/g, ' ');
    const cand = top.find(l => {
      if (NOT_STORE.test(l)) return false;
      const jp = (l.match(/[^\x00-\x7F]/g) || []).length;
      const letters = (l.match(/[A-Za-z]/g) || []).length;
      return (jp >= 2 || letters >= 3) && !trailingAmount(l);
    });
    return cand ? cand.replace(/\s{2,}/g, ' ') : '';
  }

  const K_SUB = /小\s?(計|言十|訂|計)/;
  const K_TAX = /消費税|内税|外税|税額|税率|対象|\(税|税込|税抜|内消費/;
  const K_PAID = /預り|預リ|預かり|お預|頂り|予頁|現金.?預/;
  const K_CHANGE = /釣|おつり|お つり|金勺/;
  const K_GOKEI = /(^|[^小])(合|台|知|会|含|今|令|谷|吉|△)\s?(計|言十|訂)|総計|総合計|お買上計|お買い上げ計/;
  const K_TOTAL = /合計|合 計|お買上計|お買い上げ計|総計|総合計|ご請求|請求額|お支払|支払金額|お会計|(^|[^小])(台|知|含|谷)\s?計/;
  const K_PAYMENT = /クレジット|カード|電子マネー|交通系|PayPay|QUICPay|iD|nanaco|WAON|楽天Edy|Suica|PASMO|ポイント支払/;
  const K_SKIP = /点数|買上点数|点$|^\d+点|ポイント|残高|会員|No\.|伝票|取引|承認|有効期限|端末/;
  const K_DISC = /値引|割引|引き|クーポン|OFF|オフ|セール引|会員割|まとめ割|特価引|[言直値值]\s?[引弓]|割\s?弓|害引/i;
  const QTY_RE = /(\d+)\s*(?:個|コ|点|本|袋|パック|P|枚|缶)?\s*×\s*(?:単|@|¥)?\s*(\d[\d,]*)|(?:@|単)\s*¥?(\d[\d,]*)\s*×\s*(\d+)|(\d+)\s*(?:個|コ|点)\s*(?:@|単)\s*¥?(\d[\d,]*)/;

  function parseQty(line) {
    const m = line.match(QTY_RE);
    if (!m) return null;
    if (m[1]) return { qty: +m[1], unit: toInt(m[2]) };
    if (m[3]) return { qty: +m[4], unit: toInt(m[3]) };
    return { qty: +m[5], unit: toInt(m[6]) };
  }

  // 支払合計額：「合計」行・支払方法の行・お預り−お釣り・小計＋外税 を突き合わせ、最も多く一致する値を採用
  function findTotal(lines) {
    const votes = new Map(); let gokei = null, gokeiIdx = -1;
    const vote = (v, w, src) => { if (!(v > 0)) return; const e = votes.get(v) || { w: 0, src: [] }; e.w += w; e.src.push(src); votes.set(v, e); };
    let paid = null, change = null, sub = null, outTax = null;
    lines.forEach((l, i) => {
      let a = trailingAmount(l);
      if (K_SUB.test(l)) { if (a && sub === null) sub = a.value; return; }
      if (K_PAID.test(l)) { if (a && paid === null) paid = a.value; return; }
      if (K_CHANGE.test(l)) { if (a && change === null) change = a.value; return; }
      if (/外税|外消費税/.test(l) && !/対象/.test(l)) { if (a && outTax === null) outTax = a.value; return; }
      if (K_TAX.test(l)) return;
      let pri = 0;
      if (K_GOKEI.test(l)) pri = 3;
      else if (/ご請求|請求額|お支払|支払金額|お会計/.test(l)) pri = 2;
      else if (K_PAYMENT.test(l) && !/残高|ポイント/.test(l)) pri = 1.5;
      if (!pri) return;
      if ((!a || a.before === '' && !a.hasYen && a.value < 10) && lines[i + 1]) {
        const n = trailingAmount(lines[i + 1]);
        if (n && !/[^\x00-\x7F]{2,}/.test(n.before)) a = n;
      }
      if (a && a.value > 0) { vote(a.value, pri, 'line'); if (pri === 3 && gokei === null) { gokei = a.value; gokeiIdx = i; } else if (gokeiIdx < 0 && pri >= 2) gokeiIdx = i; }
    });
    if (paid !== null && change !== null && paid - change > 0) vote(paid - change, 2.5, 'change');
    if (sub !== null) vote(outTax !== null ? sub + outTax : sub, outTax !== null ? 2 : 1, 'sub');
    if (!votes.size) return { value: null, index: -1, sure: false };
    const ranked = [...votes.entries()].sort((x, y) => y[1].w - x[1].w || (y[0] === gokei) - (x[0] === gokei));
    const [value, e] = ranked[0];
    return { value, index: gokeiIdx, sure: e.src.length >= 2 || ranked.length === 1 };
  }

  function cleanName(s) {
    return s.replace(/^[*※・\-\s]+/, '').replace(/[\s.・…:\-^"”'`]+$/, '').replace(/[\^"”`]/g, '').replace(/\s{2,}/g, ' ').trim();
  }

  function parseItems(lines, totalIndex, storeLine) {
    // 明細の範囲：日付/ヘッダーの後 〜 最初の小計・合計の前
    let start = 0, end = lines.length;
    lines.forEach((l, i) => { if (i < 10 && (findDate([l]) || /\d{1,2}:\d{2}|領収|レジ|担当/.test(l) || (storeLine && l === storeLine))) start = Math.max(start, i + 1); });
    for (let i = start; i < lines.length; i++) {
      const l = lines[i];
      if (K_SUB.test(l) || (K_TOTAL.test(l) && !K_DISC.test(l)) || K_PAID.test(l) || K_CHANGE.test(l)) { end = i; break; }
    }
    if (totalIndex >= 0 && totalIndex < end && totalIndex > start) end = totalIndex;

    const items = [];
    let pendingName = '';
    for (let i = start; i < end; i++) {
      const l = lines[i];
      if (!l || K_TAX.test(l) || K_SKIP.test(l)) { continue; }
      const a = trailingAmount(l);
      const q = parseQty(l);
      const isDisc = K_DISC.test(l) || /△|▲/.test(l) || (a && a.value < 0);

      if (q && (!a || cleanName(l.replace(QTY_RE, '').replace(a ? a.text : '', '')).length < 2)) {
        // 「2個 × 単98  ¥196」のような数量行
        const amount = a && a.text.length && !QTY_RE.test(a.text) ? a.value : (q.unit != null ? q.unit * q.qty : null);
        if (pendingName) { items.push({ name: pendingName, qty: q.qty, amount }); pendingName = ''; }
        else if (items.length && items[items.length - 1].amount !== null && items[items.length - 1].qty === '' &&
                 (q.unit === items[items.length - 1].amount || amount === items[items.length - 1].amount)) {
          const last = items[items.length - 1];
          last.qty = q.qty;
          if (amount !== null) last.amount = amount;
        } else if (items.length && items[items.length - 1].amount === null) {
          const last = items[items.length - 1]; last.qty = q.qty; last.amount = amount;
        } else {
          items.push({ name: '', qty: q.qty, amount });
        }
        continue;
      }
      if (a && a.before !== '' ) {
        let name = cleanName(a.before);
        let qty = '';
        const inline = parseQty(name);
        if (inline) { qty = inline.qty; name = cleanName(name.replace(QTY_RE, '')); }
        if (name.length < 1) continue;
        let amount = a.value;
        if (isDisc && amount > 0) amount = -amount;
        if (pendingName && !isDisc) { items.push({ name: pendingName, qty: '', amount: null }); }
        pendingName = '';
        items.push({ name, qty, amount });
        continue;
      }
      if (a && a.before === '' && pendingName) {
        items.push({ name: pendingName, qty: '', amount: isDisc && a.value > 0 ? -a.value : a.value });
        pendingName = '';
        continue;
      }
      // 金額のない行 → 次の行の品名候補
      const jp = (l.match(/[^\x00-\x7F]/g) || []).length + (l.match(/[A-Za-z]/g) || []).length;
      if (jp >= 2) {
        if (pendingName) items.push({ name: pendingName, qty: '', amount: null });
        pendingName = cleanName(l);
      }
    }
    if (pendingName) items.push({ name: pendingName, qty: '', amount: null });
    return items.map(it => ({ name: it.name, qty: it.qty === '' || it.qty == null ? '' : it.qty, amount: it.amount == null ? '' : it.amount }));
  }


  /* ---------- 辞書による品名・店名の補正 ---------- */
  // OCRで取り違えやすい文字のグループ（同じグループ内の置換は「軽い誤り」とみなす）
  const CONFUSE = ['バパハばぱは八', 'ビピヒびぴひ', 'ブプフぶぷふ', 'ベペヘべぺへ', 'ボポホぼぽほ', 'シツジヅッ', 'ソンゾノ', 'ャヤゃや', 'ュユゅゆコ', 'ョヨょよ',
    'ァアぁあ', 'ィイぃい人', 'ゥウぅう', 'ェエぇえ工', 'ォオぉお', 'ー一-~', 'カガ力ヵかが', 'ロ口', 'タダ夕', 'ニ二', 'トド卜', 'クグケゲヶ', 'チテヂデ',
    'ルレ', 'リりソ', 'ナメ十', 'コゴヨユ', 'キギ', 'サザセゼ', 'スズヌ又', 'ミ三', 'モ毛', 'ラう', 'ワヮ', 'ネ礻', 'ムム', 'ゃャ'];
  CONFUSE.push('カク', 'ルレ儿', 'ンソリ', 'ユコヨ', 'ワウ', 'メナ', 'ネオ');
  const GSETS = CONFUSE.map(g => new Set(g));
  const subCost = (a, b) => a === b ? 0 : (GSETS.some(g => g.has(a) && g.has(b)) ? 0.35 : 1);
  const LIGHT = new Set(['ー', '゛', '゜', '・', ' ', 'ッ', 'ゃ', 'ゅ', 'ょ', 'ャ', 'ュ', 'ョ']);
  function wdist(a, b, limit) {
    const A = [...a], B = [...b];
    if (Math.abs(A.length - B.length) > limit + 1) return 99;
    let prev = Array.from({ length: B.length + 1 }, (_, j) => j), cur;
    for (let i = 1; i <= A.length; i++) {
      cur = [i]; let rowMin = i;
      for (let j = 1; j <= B.length; j++) {
        const v = Math.min(prev[j] + (LIGHT.has(A[i-1]) ? 0.5 : 1), cur[j-1] + (LIGHT.has(B[j-1]) ? 0.5 : 1), prev[j-1] + subCost(A[i-1], B[j-1]));
        cur.push(v); if (v < rowMin) rowMin = v;
      }
      if (rowMin > limit) return 99;
      prev = cur;
    }
    return prev[B.length];
  }
  const ITEM_WORDS = (
    'バナナ りんご リンゴ みかん ミカン いちご イチゴ ぶどう ブドウ キウイ レモン グレープフルーツ メロン すいか もも なし 柿 ' +
    'キャベツ レタス トマト ミニトマト きゅうり キュウリ なす ナス ピーマン パプリカ にんじん ニンジン 人参 たまねぎ タマネギ 玉ねぎ 玉葱 じゃがいも ジャガイモ ' +
    'さつまいも 大根 だいこん ダイコン 白菜 はくさい ほうれん草 ほうれんそう 小松菜 ブロッコリー カリフラワー ねぎ ネギ 長ねぎ 青ねぎ もやし モヤシ しめじ えのき エノキ まいたけ しいたけ ' +
    'エリンギ ごぼう れんこん かぼちゃ カボチャ アボカド にんにく しょうが 生姜 大葉 セロリ アスパラ オクラ ズッキーニ とうもろこし 枝豆 豆苗 水菜 ニラ ' +
    '牛乳 ギュウニュウ 低脂肪乳 豆乳 ヨーグルト チーズ スライスチーズ バター マーガリン 生クリーム たまご 卵 玉子 タマゴ ' +
    '食パン パン ロールパン クロワッサン ベーグル 菓子パン 米 お米 白米 うどん そば 蕎麦 ラーメン カップラーメン カップ麺 焼きそば パスタ スパゲッティ そうめん ' +
    '豚肉 牛肉 鶏肉 鶏むね肉 鶏もも肉 豚こま切れ 豚バラ ひき肉 合挽肉 合いびき肉 ベーコン ハム ウインナー ソーセージ ささみ 手羽先 手羽元 ' +
    '鮭 さけ サケ しゃけ まぐろ マグロ さば サバ あじ いわし さんま ぶり えび エビ いか タコ しらす ちくわ かまぼこ はんぺん 刺身 寿司 ' +
    '豆腐 とうふ 絹豆腐 木綿豆腐 納豆 油揚げ 厚揚げ こんにゃく キムチ 漬物 梅干し のり 海苔 わかめ 昆布 ' +
    '醤油 しょうゆ 味噌 みそ 砂糖 塩 酢 みりん 料理酒 サラダ油 ごま油 オリーブオイル マヨネーズ ケチャップ ソース ドレッシング カレールー カレー シチュー だし 顆粒だし コンソメ ポン酢 めんつゆ 小麦粉 片栗粉 パン粉 ' +
    'お茶 緑茶 麦茶 ウーロン茶 紅茶 コーヒー 缶コーヒー カフェラテ 水 ミネラルウォーター 炭酸水 ジュース オレンジジュース 野菜ジュース コーラ サイダー スポーツドリンク 牛乳 ビール 発泡酒 ワイン 日本酒 焼酎 チューハイ ハイボール ' +
    'チョコレート チョコ クッキー ビスケット ポテトチップス スナック せんべい ガム キャンディ アイス アイスクリーム プリン ゼリー ケーキ ドーナツ 和菓子 大福 ' +
    'おにぎり 弁当 お弁当 サンドイッチ サラダ サラダチキン 惣菜 唐揚げ からあげ コロッケ 餃子 ぎょうざ 冷凍食品 冷凍餃子 ピザ ' +
    'ティッシュ ティッシュペーパー トイレットペーパー キッチンペーパー ラップ アルミホイル ゴミ袋 洗剤 食器用洗剤 洗濯洗剤 柔軟剤 漂白剤 スポンジ ' +
    'シャンプー コンディショナー リンス ボディソープ ハンドソープ 石けん 歯ブラシ 歯磨き粉 マスク 綿棒 絆創膏 目薬 風邪薬 化粧水 乳液 日焼け止め 生理用品 ' +
    'おむつ オムツ おしりふき 粉ミルク ベビーフード 電池 乾電池 ボールペン ノート レジ袋 袋 割引 値引 クーポン ポイント 詰替 詰め替え'
  ).split(/\s+/);
  const STORE_WORDS = ('セブン-イレブン ファミリーマート ローソン ミニストップ デイリーヤマザキ ナチュラルローソン イオン イオンスタイル まいばすけっと 西友 ライフ マルエツ サミット オーケー OKストア イトーヨーカドー ヨークマート ' +
    'いなげや 東急ストア 成城石井 ピーコック マミーマート ベルク ヤオコー 業務スーパー コープ 生協 ダイエー 文化堂 オオゼキ ' +
    'マツモトキヨシ ウエルシア スギ薬局 ツルハドラッグ サンドラッグ ココカラファイン クリエイトSD トモズ ダイソー セリア キャンドゥ ニトリ 無印良品 ユニクロ ' +
    'ドン・キホーテ ビックカメラ ヨドバシカメラ スターバックス ドトール タリーズ マクドナルド モスバーガー すき家 吉野家 松屋 サイゼリヤ ガスト').split(/\s+/);

  function bestWord(tok, words) {
    if ([...tok].length < 2 || /^[\x00-\x7F]+$/.test(tok)) return null;
    const len = [...tok].length, limit = len <= 2 ? 0.35 : len <= 3 ? 0.8 : len <= 4 ? 1.4 : len <= 6 ? 1.75 : 2.2;
    let best = null, second = 99;
    for (const w of words) {
      if (w === tok) return null;               // そのまま正しい
      const d = wdist(tok, w, limit);
      if (d > limit) continue;
      if (!best || d < best.d) { if (best) second = best.d; best = { w, d }; } else if (d < second) second = d;
    }
    return best && best.d < second ? best.w : null;
  }
  // 品名の補正：数量・容量などの英数字部分は残し、日本語部分を辞書と照合
  function fixName(name) {
    if (!name) return name;
    name = name.replace(/^[言直值]\s?[引弓]/, '値引').replace(/^割\s?弓/, '割引');
    const parts = name.split(/(\s+|\d+(?:\.\d+)?\s*(?:ml|mL|L|g|kg|個|枚|本|箱|袋|P|コ|入|切|%)?)/);
    let changed = false;
    const out = parts.map(p => {
      if (!p || /^\s+$/.test(p) || /^\d/.test(p)) return p;
      // 単語全体 → 末尾の「値引」等を分けて照合
      const w = bestWord(p, ITEM_WORDS);
      if (w) { changed = true; return w; }
      const m = p.match(/^(.+?)(値引|割引|引)$/);
      if (m) { const w2 = bestWord(m[1], ITEM_WORDS); if (w2) { changed = true; return w2 + m[2]; } }
      return p;
    });
    return changed ? out.join('') : name;
  }
  function fixStore(store) {
    if (!store) return store;
    const [head, ...rest] = store.split(' ');
    const w = bestWord(head, STORE_WORDS);
    return w ? [w, ...rest].join(' ') : store;
  }

  function parseReceipt(text, opt = {}) {
    const lines = String(text || '').split(/\r?\n/).map(normalizeLine).filter(l => l.length);
    const date = findDate(lines, opt.today);
    const store = findStore(lines);
    const total = findTotal(lines);
    const items = parseItems(lines, total.index, lines.find(l => l.replace(/\s{2,}/g, ' ') === store))
      .map(it => ({ ...it, name: fixName(it.name), raw: it.name }));
    return { date, store: fixStore(store), total: total.value == null ? '' : total.value, totalSure: !!total.sure, items, lines };
  }

  const api = { parseReceipt, normalizeLine, trailingAmount, fixName, fixStore, findDate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReceiptParser = api;
})(typeof self !== 'undefined' ? self : this);
