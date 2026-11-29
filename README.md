# ワリポケ（WariPoke）PWA

ポケット感覚で使える、オフライン完結の複数セッション対応・立て替え精算 PWA アプリです。  
Android 版ワリポケの仕様・精算アルゴリズム・UI を Web（TypeScript + Vite + PWA）へ移植しており、**Android / iPhone / PC** のブラウザやホーム画面からオフラインで利用できます。

---

## 主な機能

- **複数セッションの並行管理**
  - 旅行・飲み会・シェアハウスなど用途ごとにセッションを並行管理。
  - 進行中／完了済み（アーカイブ）フィルタ、メンバー追加（カンマ・スペース区切りで複数人まとめ追加可）・名前変更・使用中メンバーの誤削除防止に対応。
- **立て替え記録（均等割り＋対象メンバー選択）**
  - 金額・内容（クイック候補チップ付き）・立て替えた人・対象メンバー（全員／個別）・任意メモを素早く記録。
- **最小回数での自動精算**
  - 収支合計 `sum(paid - owed) === 0` を厳密に維持し、最小送金回数で自動計算。
  - 端数丸め（`1円` / `10円` / `100円` 単位）、精算済みチェック、メンバー別収支内訳、結果コピー＆Web Share API による LINE 等への共有に対応。
- **完全オフライン & PWA インストール対応**
  - `localStorage` に端末内保存（外部通信・アカウント不要）。
  - Service Worker によるオフラインキャッシュとライト／ダークテーマ切替に対応。

---

## ローカル開発・テスト（PowerShell）

```powershell
cd C:\Users\89evi\dev\pwa\waripoke
npm.cmd install
npm.cmd test
npm.cmd run dev
```

本番ビルドとローカルプレビュー：

```powershell
npm.cmd run build
npm.cmd run preview
```

> ※ PowerShell で `npm` の実行ポリシーエラーが出る場合は `npm.cmd` を使用してください。

---

## 公開手順（HTTPS ホスティング）

`vite.config.ts` で相対パス（`base: './'`）を設定しているため、サブパス・独自ドメインのどちらでもそのまま公開できます。

### 1. GitHub Pages（推奨・自動デプロイ設定済み）

`.github/workflows/deploy.yml` が含まれています。

1. GitHub で新規リポジトリ（例: `waripoke-pwa`）を作成し、このフォルダを `main` ブランチへ push します。
   ```powershell
   cd C:\Users\89evi\dev\pwa\waripoke
   git init -b main
   git add .
   git commit -m "Initial commit: WariPoke PWA"
   git remote add origin https://github.com/<あなたのユーザー名>/<リポジトリ名>.git
   git push -u origin main
   ```
2. GitHub リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** に変更します。
3. Actions タブのワークフローが完了すると、`https://<あなたのユーザー名>.github.io/<リポジトリ名>/` で PWA が公開されます。

### 2. Cloudflare Pages / Vercel / Netlify

Git リポジトリを連携して以下の設定を行うだけで公開できます。

- **Build command**: `npm run build`
- **Output directory**: `dist`

---

## スマホへのインストール方法

- **Android（Chrome）**: 公開 URL を開き、ヘッダーの **「アプリ追加」** またはメニューの **「ホーム画面に追加 / アプリをインストール」** をタップ。
- **iPhone（Safari）**: 公開 URL を開き、画面下の **共有ボタン →「ホーム画面に追加」** をタップ。
