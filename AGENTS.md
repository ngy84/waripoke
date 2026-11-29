# ワリポケ（WariPoke）PWA プロジェクトルール・検証ガイド

このプロジェクト（`C:\Users\89evi\dev\pwa\waripoke`）は、Android 版ワリポケ（`C:\Users\89evi\dev\adb\waripoke`）の仕様・精算アルゴリズム・UI を移植した、オフライン完結の立て替え精算 PWA アプリです。

---

## 1. アプリ概要・基本情報

- **アプリ名**: ワリポケ（WariPoke）PWA
- **プロジェクトパス**: `C:\Users\89evi\dev\pwa\waripoke`
- **技術スタック**: TypeScript + Vite + `vite-plugin-pwa` + Vitest（フレームワークレスの軽量構成）
- **永続化**: `localStorage`（キー: `waripoke_sessions_v1`、テーマ: `waripoke_theme`）＋ 任意の Firebase（Auth + Cloud Firestore `users/{uid}/sessions/{sessionId}`）自動同期
- **公開設定**:
  - `vite.config.ts` は `base: './'`（GitHub Pages のサブパスでも独自ドメインでもそのまま動作）
  - `.github/workflows/deploy.yml` に GitHub Pages 自動ビルド＆デプロイ設定あり
  - `public/_headers` に Cloudflare Pages / Netlify 向けキャッシュ制御設定あり

---

## 2. 主要ファイルの役割

- `src/model/types.ts` — `SplitSession`, `Member`, `Expense`, `RoundingUnit`, `SettlementSummary` 等の型定義と UUID 生成
- `src/logic/settlementCalculator.ts` — 精算計算、端数丸め（`1円` / `10円` / `100円`）、円フォーマット、LINE 等への共有テキスト生成
- `src/logic/settlementCalculator.test.ts` — 精算ロジックの単体テスト（Vitest）
- `src/data/sessionRepository.ts` — `localStorage` への JSON 永続化（Android 版 JSON スキーマ互換）と変更通知フック
- `src/data/sessionRepository.test.ts` — 永続化レイヤーの単体テスト（Vitest）
- `src/data/sessionSyncMerge.ts` — 初回ログイン時のローカル＆クラウド統合マージ純粋ロジック
- `src/data/sessionSyncMerge.test.ts` — 同期マージロジックの単体テスト（Vitest）
- `src/data/firebaseClient.ts` — Firebase（Auth / Firestore 永続キャッシュ）の遅延初期化（未設定時は安全に無効化）
- `src/data/cloudSyncManager.ts` — Google ログイン・ログアウト、Firestore リアルタイム同期、オフライン待機制御
- `FIREBASE_SETUP.md` / `firestore.rules` / `.env.example` — Firebase 連携セットアップ手順・セキュリティルール・環境変数テンプレート
- `src/data/themePreference.ts` — ライト／ダークテーマ切替（システム追従＋手動保存、`theme-color` メタ更新）
- `src/ui/sessionListView.ts` — トップ画面（進行中／完了済みフィルタ、ステータスバッジ、メニュー、PWA インストールボタン、FAB）
- `src/ui/sessionDetailView.ts` — セッション詳細画面（記録タブ・精算タブ・端数切替・精算済みチェック・収支内訳・コピー＆共有）
- `src/ui/dialogs.ts` — モーダル群（セッション作成/編集、立て替え記録/編集、端数ピッカー、名前変更、確認ダイアログ）
- `src/ui/dom.ts` — 安全な DOM 生成（`textContent` ベース）、トースト、ポップアップメニュー
- `src/styles/main.css` — ライト／ダーク CSS 変数、320px〜PC レスポンシブ、`safe-area-inset` 対応
- `src/main.ts` — エントリポイント、ハッシュルーター（`#/` ⇔ `#/session/<id>`）、`beforeinstallprompt` 捕捉、Service Worker 登録
- `vite.config.ts` — Vite・Vitest・PWA マニフェスト／Workbox 設定
- `public/icons/` — PWA アイコン（`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `icon.svg`）

---

## 3. 守るべき設計ルール

1. **精算ロジックの純粋性とテスト必須**
   - 計算処理は DOM / ブラウザ API に依存しない `src/logic/settlementCalculator.ts` に集約する。
   - 割り切れない端数を含め、全メンバーの収支合計 `sum(paidYen - owedYen)` は常に厳密に `0` を保つ。
   - `settlementCalculator.ts` または `types.ts` を変更した場合は、必ず `settlementCalculator.test.ts` を更新・追加して `npm.cmd test` を通すこと。
2. **メンバーの ID 管理と削除安全性**
   - メンバーは表示名ではなく UUID（`Member.id`）で参照し、名前変更が過去記録へ自動反映される設計を維持する。
   - 既存記録の `payerId` または `participantIds` に使われているメンバーは削除不可とし、最小メンバー数は 2 人を維持する。
3. **精算済みチェックの整合性**
   - 精算済みキー（`SettlementTransfer.key = "${from.id}->${to.id}:${displayAmountYen}"`）を維持し、記録編集や端数変更で金額が変わった際に古いチェックが残らないようにする。
4. **オフラインファースト・後方互換**
   - 未ログイン時や Firebase 環境変数未設定時でも、ローカルのみでオフライン完結動作する設計を維持する（Google 連携は任意オプトイン）。
   - `localStorage` および Firestore の JSON スキーマ拡張時は既存保存データとの後方互換を維持し、破損データでもクラッシュせず復旧できるようにする。
5. **PWA・公開パス互換性**
   - `vite.config.ts` の `base: './'` とマニフェストの `start_url: './'`, `scope: './'` を維持し、サブパス配信（GitHub Pages 等）を壊さないこと。

---

## 4. 検証コマンド（PowerShell）

> ※ この環境の PowerShell では `npm.ps1` の実行ポリシー制限がかかる場合があるため、`npm.cmd` を使用すること。

```powershell
cd C:\Users\89evi\dev\pwa\waripoke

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
- [ ] **立て替え記録**: 追加（クイック候補チップ、立替者記憶、対象メンバーの全員選択／個別選択、任意メモ）、カードタップでの編集・削除
- [ ] **精算計算・端数丸め**: `1円` / `10円` / `100円` 切替時の金額更新と調整前表示、送金カードのタップで精算済みトグル＆全精算完了バナー表示、メンバー別収支内訳の合計が 0 になること
- [ ] **コピー・共有・テーマ**: 「結果をコピー」「LINE等で共有」（非対応ブラウザではコピーへフォールバック）、ライト／ダーク切替とリロード後の保持
- [ ] **PWA / オフライン**: `npm.cmd run preview` を開き、DevTools の Application タブで Manifest・Service Worker がエラーなく登録され、Offline モードにしても再読み込み・操作・`localStorage` 保存が機能すること
- [ ] **レスポンシブ**: モバイル小型幅（320px〜375px）およびデスクトップ幅でボタンやモーダルが崩れないこと
