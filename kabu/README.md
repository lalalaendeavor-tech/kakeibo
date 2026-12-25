# 株価判定（ホーム画面版）

iPhoneのホーム画面から開けるWebアプリ（PWA）です。AIは使わず、株価と指標はYahoo Financeの公開データを
Supabaseのサーバー関数（kabu-data）経由で取ります。追加費用はかかりません（Supabase無料枠内）。

## ファイル
- index.html … アプリ本体（画面・採点・理論株価の計算）
- manifest.webmanifest / sw.js / icon-*.png … ホーム画面に追加するための設定・アイコン・オフライン用
- supabase/kabu-data/index.ts … Supabaseのサーバー関数（株価・指標・業績・候補探し・社名検索）

## 置き場所（予定）
- アプリ: GitHub Pages（kakeibo リポジトリの kabu フォルダ）→ https://lalalaendeavor-tech.github.io/kakeibo/kabu/
- 関数: Supabase の kakeibo プロジェクトに kabu-data として追加（家計簿の表やデータには触れません）

## ホーム画面への追加
Safariで上のURLを開く → 共有ボタン → 「ホーム画面に追加」。

## 仕組みと限界
- 株価: 日本株は約20分遅れ、米国株は数分以内。取引時間外は直近の終値。
- 指標・業績: Yahoo Financeの値。6時間ごとに取り直し（「更新」で即時）。
- 候補探し: Yahooのスクリーナーで市場の大型・中型株から条件に合う最大100銘柄を絞り、上位最大34銘柄の指標を取り直して採点。
- Yahoo Financeは非公式の公開データのため、仕様変更やアクセス制限で一時的に取れないことがあります。
- ウォッチリストや設定はiPhoneの中だけに保存されます（サーバーには送りません）。
