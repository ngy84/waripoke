# ワリポケ（WariPoke）PWA プロジェクトルール・検証ガイド

このプロジェクト（`C:\Users\89evi\dev\agy\waripoke`）は、Android 版ワリポケの仕様・精算アルゴリズム・UI をベースに拡張した、オフライン完結・共同編集・外貨・事前部分精算対応の立て替え精算 PWA アプリです。

---

## 1. アプリ概要・基本情報

- **アプリ名**: ワリポケ（WariPoke）PWA
- **プロジェクトパス**: `C:\Users\89evi\dev\agy\waripoke`
- **技術スタック**: TypeScript + Vite + `vite-plugin-pwa` + Vitest（フレームワークレスの軽量構成）
- **永続化**: `localStorage`（キー: `waripoke_sessions_v1`、テーマ: `waripoke_theme`）＋ 任意の Firebase（Auth + Cloud Firestore `users/{uid}/sessions/{sessionId}` 自動同期 / `sharedSessions/{shareId}` 招待 URL 共同編集）
- **公開設定**:
  - `vite.config.ts` は `base: './'`（GitHub Pages のサブパスでも独自ドメインでもそのまま動作）
  - `.github/workflows/deploy.yml` に GitHub Pages 自動ビルド＆デプロイ設定あり
  - `public/_headers` に Cloudflare Pages / Netlify 向けキャッシュ制御設定あり

---

## 2. 主要ファイルの役割

- `src/model/types.ts` — `SplitSession`, `Member`, `Expense`（`kind: 'expense' | 'repayment'`, 外貨フィールド含む）, `CurrencyCode`, `ForeignCurrencyCode`, `FOREIGN_CURRENCIES`, `RoundingUnit`, `SettlementSummary` 等の型定義、為替換算・再計算・レート／金額上限バリデーションヘルパー、UUID 生成
- `src/logic/settlementCalculator.ts` — 精算計算（外貨の動的レート再計算・事前部分精算の残額差し引き含む）、端数丸め（`1円` / `10円` / `100円`）、金額・為替レートフォーマット、LINE 等への共有テキスト生成
- `src/logic/settlementCalculator.test.ts` — 精算・外貨換算・事前部分精算ロジックの単体テスト（Vitest）
- `src/data/sessionRepository.ts` — `localStorage` への JSON 永続化（後方互換・外貨・事前精算・共有ブックマーク対応）と変更通知フック
- `src/data/sessionRepository.test.ts` — 永続化レイヤーの単体テスト（Vitest）
- `src/data/sessionSyncMerge.ts` — 初回ログイン時のローカル＆クラウド統合マージ純粋ロジック
- `src/data/sessionSyncMerge.test.ts` — 同期マージロジックの単体テスト（Vitest）
- `src/data/sharedSessionService.ts` — 招待 URL による共有セッション（`sharedSessions/{shareId}` + `expenses` サブコレクション）の公開・リアルタイム購読・部分更新・3-way メンバーマージ・外貨換算同期
- `src/data/sharedSessionService.test.ts` — 共有セッションシリアライズ・合成の単体テスト（Vitest）
- `src/data/firebaseClient.ts` — Firebase（Auth / Firestore 永続キャッシュ）の遅延初期化（未設定時は安全に無効化）
- `src/data/cloudSyncManager.ts` — Google ログイン・ログアウト、Firestore リアルタイム同期、オフライン待機制御
- `FIREBASE_SETUP.md` / `firestore.rules` / `.env.example` — Firebase 連携セットアップ手順・セキュリティルール・環境変数テンプレート
- `src/data/themePreference.ts` — ライト／ダークテーマ切替（システム追従＋手動保存、`theme-color` メタ更新）
- `src/ui/sessionListView.ts` — トップ画面（進行中／完了済みフィルタ、外貨・共有・ステータスバッジ、メニュー、PWA インストールボタン、FAB）
- `src/ui/sessionDetailView.ts` — セッション詳細画面（ヒーロー合計・為替レート切替・端数切替、記録タブ、精算タブ、「一部精算」ボタン、精算済みチェック、収支内訳、コピー＆共有）
- `src/ui/dialogs.ts` — モーダル群（セッション作成/編集・通貨設定、為替レート設定、立て替え・事前精算の記録/編集、端数ピッカー、名前変更、Google 連携、招待 URL 共有、使い方ガイド、確認ダイアログ）
- `src/ui/icons.ts` — インライン SVG アイコン定義
- `src/ui/dom.ts` — 安全な DOM 生成（`textContent` ベース）、金額桁数に応じたサイズクラス判定（`amountSizeClass`）、トースト、ポップアップメニュー
- `src/styles/main.css` — ライト／ダーク CSS 変数、320px〜PC レスポンシブ、`safe-area-inset`・モバイルズーム抑止対応
- `src/main.ts` — エントリポイント、ハッシュルーター（`#/` ⇔ `#/session/<id>` ⇔ `#/shared/<shareId>`）、`beforeinstallprompt` 捕捉、iOS ピンチズーム抑止、Service Worker 登録
- `vite.config.ts` — Vite・Vitest・PWA マニフェスト／Workbox 設定
- `public/icons/` — PWA アイコン（`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `icon.svg`）

---

## 3. 守るべき設計ルール

1. **精算ロジックの純粋性とテスト必須**
   - 計算処理は DOM / ブラウザ API に依存しない `src/logic/settlementCalculator.ts`（および純粋換算ヘルパーを `src/model/types.ts`）に集約する。
   - 割り切れない端数・外貨換算・事前部分精算を含め、全メンバーの収支合計 `sum((paidYen - owedYen) + (repaidOutYen - repaidInYen))` は常に厳密に `0` を保つ。
   - 事前部分精算（`kind: 'repayment'`）は総費用（`totalExpenseYen` / `getSessionTotalAmountYen`）には含めず、収支バランスと送金残額からのみ差し引く。
   - 外貨記録はセッションの最新為替レート（`exchangeRate`）で動的に日本円換算し、レート変更時に既存外貨記録が一括再計算される設計を維持する。
   - 入力上限として、為替レートは整数部4桁・小数部2桁（最大 `9999.99`）、金額は整数部15桁・小数部2桁（日本円は整数部15桁）を維持すること。
   - `settlementCalculator.ts` または `types.ts` を変更した場合は、必ず `settlementCalculator.test.ts` を更新・追加して `npm.cmd test` を通すこと。
2. **メンバーの ID 管理と削除安全性**
   - メンバーは表示名ではなく UUID（`Member.id`）で参照し、名前変更が過去記録へ自動反映される設計を維持する。
   - 既存記録（立て替え・事前精算）の `payerId` または `participantIds` に使われているメンバーは削除不可とし、最小メンバー数は 2 人を維持する。
   - 外貨記録が存在するセッションでは、誤って日本円のみや別通貨へ変更できないよう保護する。
3. **精算済みチェックの整合性**
   - 精算済みキー（`SettlementTransfer.key = "${from.id}->${to.id}:${displayAmountYen}"`）を維持し、記録編集・為替レート変更・事前精算追加・端数変更で金額が変わった際に古いチェックが残らないようにする。
4. **オフラインファースト・後方互換・Firestore ルール整合**
   - 未ログイン時や Firebase 環境変数未設定時でも、ローカルのみでオフライン完結動作する設計を維持する（Google 連携・招待 URL 共同編集は任意オプトイン）。
   - `localStorage` および Firestore の JSON スキーマ拡張時は既存保存データ・`firestore.rules`（`amountYen` は正の整数、`title` は非空等）との後方互換を維持し、破損・不正データでもクラッシュせず復旧できるようにする。
   - Firestore へ書き込むオブジェクトに `undefined` 値を含めないこと。
   - 共有セッションのメタ更新は変更フィールドのみの部分更新（`buildSharedMetaPatch` / `updateDoc`）とし、精算済みチェックは `arrayUnion` / `arrayRemove`、メンバー編集は 3-way マージ（`mergeEditedMembers`）で他の人の同時変更を上書きしないこと。また為替レート変更時は外貨 `expenses` サブコレクションの `amountYen` も同時にバッチ更新すること。
5. **PWA・公開パス・モバイル UX 互換性**
   - `vite.config.ts` の `base: './'` とマニフェストの `start_url: './'`, `scope: './'` を維持し、サブパス配信（GitHub Pages 等）を壊さないこと。
   - スマホ操作時の不要なズームを防ぐため、モバイル幅での入力要素は `font-size: 16px` 以上、`touch-action: manipulation`、`index.html` の `viewport` 設定を維持すること。
   - モバイル幅で横はみ出しを起こさないため、グリッド列は `minmax(0, 1fr)`、カード・タイトルには `min-width: 0`、複数バッジは専用行で `flex-wrap: wrap` を維持すること。詳細画面ツールバーにはバッジを詰め込まず（共同編集・完了バッジはヒーローカード側へ配置）、セッション名の視認性を確保すること。
   - 大桁数の金額（十数桁以上）でも重なり・潰れ・横はみ出しを起こさないよう、ヒーローカードはモバイル幅で金額を全幅表示＋ピルボタンを独立行に分離し、送金カード・立て替えカード・収支内訳・一覧カードで `flex-wrap: wrap`・`overflow-wrap: anywhere` と桁数に応じた段階縮小（`amountSizeClass`）を維持すること。

---

## 4. 検証コマンド（PowerShell）

> ※ この環境の PowerShell では `npm.ps1` の実行ポリシー制限がかかる場合があるため、`npm.cmd` を使用すること。

```powershell
cd C:\Users\89evi\dev\agy\waripoke

# 単体テスト（Vitest）
npm.cmd test

# 型チェック + 本番 PWA ビルド（dist/ に sw.js, manifest.webmanifest 等を生成）
npm.cmd run build

# 開発サーバー起動（HMR 確認用）
npm.cmd run dev

# 本番ビルドのローカルプレビュー（Service Worker / PWA 動作確認用）
npm.cmd run preview
```

---

## 5. 動作確認チェックリスト（別プロセス検証用）

- [ ] **自動テスト & ビルド**: `npm.cmd test`（全テスト通過）と `npm.cmd run build`（型エラーなし、`dist/sw.js`・`dist/manifest.webmanifest` 生成）が通ること
- [ ] **セッション管理**: 新規作成（2 人未満バリデーション、スペース／カンマ区切りまとめ追加）、メンバー名変更、使用中メンバー削除ブロック、完了（アーカイブ）切替、削除
- [ ] **外貨対応（台湾ドル）**: セッション設定で「台湾ドル併用 (`NT$` / `¥`)」を選択し、`NT$` と `¥` を混在記録・日本円換算プレビュー確認、詳細画面ヒーローのレートボタンから為替レート変更時に既存 `NT$` 記録・精算額・共有テキストが一括再計算されること
- [ ] **立て替え記録 & 事前部分精算**: 立て替え追加（クイック候補チップ、立替者記憶、対象メンバーの全員／個別選択、任意メモ）、記録タブおよび精算タブの「一部精算」からの事前精算登録（総費用に含めず残額から自動差し引き、収支内訳の事前送金・事前受取表示）、カードタップでの編集・削除
- [ ] **精算計算・端数丸め**: `1円` / `10円` / `100円` 切替時の金額更新と調整前表示、送金カードのタップで精算済みトグル＆全精算完了バナー表示、メンバー別収支内訳の合計が 0 になること
- [ ] **コピー・共有・テーマ・ヘルプ**: 「結果をコピー」「LINE等で共有」（非対応ブラウザではコピーへフォールバック）、ライト／ダーク切替とリロード後の保持、使い方ガイド表示
- [ ] **PWA / オフライン**: `npm.cmd run preview` を開き、DevTools の Application タブで Manifest・Service Worker がエラーなく登録され、Offline モードにしても再読み込み・操作・`localStorage` 保存が機能すること
- [ ] **レスポンシブ & モバイル操作**: モバイル小型幅（320px〜375px）およびデスクトップ幅でボタンやモーダルが崩れず、長いセッション名＋複数バッジ（`NT$`・`共有中`・`残り x件`）同時表示や大桁数の金額表示（ヒーロー合計・立て替えカード・精算送金カード・収支内訳・一覧カード）でも重なりや横はみ出しが起きず、スマホで入力欄タップ・チップ連打時に不要なズームが発生しないこと
