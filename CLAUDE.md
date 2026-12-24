# 推しマヤ（OshiMayaApp）

BTS等の推しとマヤ暦の相性診断サイト。診断カード生成＋Threads投稿の自動化ダッシュボード付き。
GitHub Pages（このリポジトリ）で公開。**pushすると本番サイトに即反映される。**

## 作業ルール
- このフォルダは **Claude Code だけ**で編集する（他のツールと同時に触ると未コミット変更が食い違う）。
- **push（公開）は、必ずユーザーの「pushしてええよ」を待ってから。** commitはローカルなので先にしてよい。
- コミットする前に `git diff --cached | grep AIza` で **APIキーが入っていない**ことを確認する。
- 日本語・関西弁寄りの口調で、専門用語を避けて説明する（ユーザーは非エンジニア）。
- 画面操作はユーザー自身が行う（Meta・Make・Buffer・GASエディタ・GitHubログインは私からは触れない）。
- ユーザーのシートを、公開URL経由で書き換える時は、消さずに状態を「ボツ」にする（戻せるように）。

## 自動投稿の流れ（2026-11〜 ThreadsのAPIへ直接投稿）
```
GAS 記事づくり(runAutonomousAgent, 1日4回) → シート(AI承認待ち)
ダッシュボードで承認(queue) → 投稿待ち → GAS autoPostNext(1日4回) → Threads API → 投稿済み
```
- 投稿アカウントは `chaplus_days`。トークン類は **GASのスクリプト プロパティ**だけに置く（コード・GitHub・チャットに書かない）。
- Make→Buffer は **予備ルート**（`POST_MODE='make'` で切替。旧ダッシュボードの「承認する」＝画像つき即時投稿も、今はMake経由）。
  Make は、エラーが出るとシナリオを自動でOFFにする。Bufferの Media は `Link to an image` と `Thumbnail` の両方に `imageUrl`。
- スプレッドシート列：A予約日時 B投稿文 C対象メンバー D状態 E SNS F題名 G関係性タイプ H関係性コピー
  I画像用場面 J画像用感情 K投稿日時 L結果(投稿ID/エラー) M画像URL。列を足すときは `appendRow`・`doGet`・`COL` を揃える。
- 状態(D列)：`AI承認待ち` → `投稿待ち` → `投稿中` → `投稿済み` / `投稿失敗` / `要確認`、不要なら `ボツ`。
  旧 `承認済み` は旧フロー(Make即時投稿)の名残で、**自動投稿の対象にしない**（二重投稿防止）。
- `要確認` は「公開されたか不明」（通信エラー・5xx）。二重投稿を避けるため**自動で再試行しない**。ユーザーがThreadsを見て手で直す。
- `autoPostNext` は1回に1件だけ投稿。通信の前に必ず `投稿中` にする（途中で落ちても再投稿しない）。
- Threads は **1投稿500文字まで、絵文字はUTF-8バイト数で数えられる**（`countThreadsLength_` が多めに見積もる）。
  GASは450字を目安に短縮、ダッシュボードは500字超で承認を止める。投稿文は**切らずに**警告する方針。
- ThreadsのAPIは「箱を作る→約30秒待つ（画像）→公開」。ホストは `graph.threads.com`（公式ドキュメント記載）。
  長期トークンは**60日で失効**。`refreshThreadsToken`（毎日）が30日たったら更新する。
- 失敗・要確認・投稿待ち切れ・投稿待ち残り少は **メール通知**（1日1回まで）。宛先は `ALERT_EMAIL` か持ち主。
- ダッシュボードは `gasPost()` で書き込み、**返事を読める**（GASのPOST応答はCORS許可ヘッダ付き＝2026-12に実測。以前の「読めない」は誤り）。
  古いGASは `action:"queue"` に `queued` を返さないので、それで未デプロイを見分ける。シートの文字は必ず `escapeHtml` して画面に出す（合言葉を localStorage に持つため）。
- 予約できない記事（500字超・KINがサイトの表と違う）は、サイトとGASの両方で弾く（`postBlockReason`／`postBlockReason_`）。

## セキュリティ（重要）
- GASのURLは公開された `script.js` に書いてあり、**誰でも書き込める**。自動投稿では「書き換え＝勝手に投稿」になる。
- 対策：スクリプト プロパティ `API_PASSPHRASE` を設定すると、`doPost` の全操作に `pass` が必須になる（未設定なら無効＝今のサイトは動く）。
- **順番**：サイト側に合言葉の入力を実装してpush → `API_PASSPHRASE` を設定 → `setupTriggers()` で自動投稿を有効化。
  合言葉の前にトリガーを有効にしない。
- リポジトリ内に本物のキー・トークンを置かない。`gas_agent_complete.js` は丸ごと貼り替えても安全（秘密はプロパティ側）。

## GAS（gas_agent_complete.js）
- **gitではデプロイされない。** ユーザーが Apps Script に貼り、「デプロイを管理 → 新バージョン」で反映する（URLは変わらない）。
- 必要なスクリプト プロパティ：`GEMINI_API_KEY`（必須）、`THREADS_NEW_TOKEN`（初回のみ）、`THREADS_APP_SECRET`（短期→長期の交換時のみ）、
  `API_PASSPHRASE`（任意）、`ALERT_EMAIL`（任意）。`THREADS_ACCESS_TOKEN`・`THREADS_USER_ID`・`THREADS_TOKEN_UPDATED` は自動で入る。
- 初回：`forceAuth`（許可）→ `threadsStoreToken` → `threadsConnectTest` → 手動で `autoPostNext` → OKなら `setupTriggers`。
- 記事づくりは、サイトの `oshiData` と同じKIN表（`MEMBER_KIN`）をAIに渡し、表にないKIN番号は検証で弾いて作り直す（3回まで）。
  過去の題名も渡して、同じエピソードを避ける。サイトのKINを変えたら `MEMBER_KIN` も合わせる。

## 画像プロンプト（script.js の renderDashboardCards 内）
- 文字は「OSHI × MAYA」「KIN番号」「太陽の紋章名」だけ許可、サイズは画像高さの割合で指定（小さすぎて読めなかった実績）。
- 顔立ちは「あらかじめ共有した基本キャラ画像」に合わせ、髪型・髪色はカードの入力欄（人物A/B）で上書きする。
- 実在人物への似せ方の指示を工夫して制限を回避するような書き方はしない。

## 保存（PDF・画像）と印刷
- 「PDFで保存」「画像で保存」は `export.js`。html2canvas で画面のカードを写し、1カード＝A4 1枚に収める
  （印刷設定や端末に左右されない）。写し取りが対応していないCSS（`object-fit`、グラデーション文字）は `onclone` で置き換える。
- Ctrl+P の印刷は予備。`print_fix.css` は style.css / style_v8.css の**後**に読み込む。
  `.canvas-wrapper` に `zoom:0.8` が掛かったまま印刷されるので、ページ高さは `min-height:370mm`（紙面296mm）。
- 画面の大きさ合わせは `mobile.css` と `export.js` の `fitPreview`（`--preview-zoom`）。

## サイト・キャッシュ
- `sw.js`（Service Worker）はネット優先。CSS/JSを変えたら `index.html` の `?v=` と `sw.js` の `CACHE_NAME` も上げる。
- `image_assets.js`（約30MB）は画像のBase64。画像を足したら作り直しが必要。中身は読み込まない。

## テスト方法（nodeが無い環境）
- **GAS**：`powershell -NoProfile -ExecutionPolicy Bypass -File tests\run_gas_tests.ps1`（97件。偽のスプレッドシート・通信・メールで動かす）。
  GASを変えたら必ず実行し、新しい振る舞いにはテストを足す。安全装置を外すと失敗することも確認する（変異テスト）。
- **サイト**：画面なしのEdge（`--headless=new --dump-dom` や `--remote-debugging-port`）で index.html を開いて確認する。
  GASの返事は `window.fetch` を差し替えたダミーデータで代用できる。
- 一時ファイルはスクラッチパッドに置く。リポジトリには残さない（`tests/` は残す）。
- 同じEdgeプロファイルを使い回すと、出力ファイルが掴まれて失敗する。実行ごとに別の `--user-data-dir` を使う。

## 公開まわり
- 公開先：GitHub Pages（リポジトリ CHAPLUS-0u0/oshimaya-app）。
- このPCは別アカウントのGitHub資格情報を持っているので、`origin` のURLにはユーザー名を入れて固定してある。
  push が 403 になったら、まず `git remote -v` を確認する。
