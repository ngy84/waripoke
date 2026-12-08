# Firebase（Google アカウント連携）セットアップガイド

ワリポケ PWA で **Google アカウントへのデータ紐づけ・複数端末間の自動同期** を有効にする手順です。  
Firebase の無料プラン（Spark プラン）の枠内で十分に動作します。

> ※ Firebase を設定しなくても、ワリポケは従来どおりオフライン（ブラウザ内ローカル保存）のみで動作します。

---

## 1. Firebase プロジェクトを作成

1. [Firebase コンソール](https://console.firebase.google.com/) に Google アカウントでログインします。
2. **「プロジェクトを作成」** をクリックし、任意の名前（例: `waripoke`）で作成します。
   - Google アナリティクスはオフのままで問題ありません。

---

## 2. Google ログインを有効化（Authentication）

1. 左メニューの **「構築」→「Authentication」** を開き、**「始める」** をクリックします。
2. **「Sign-in method」** タブで **「Google」** を選択し、**有効** に切り替えます。
3. プロジェクトのサポートメールを選択して **「保存」** をクリックします。
4. 同じ Authentication 画面の **「設定」→「承認済みドメイン」** を確認します。
   - ローカル開発用の `localhost` は最初から登録されています。
   - GitHub Pages 等に公開する場合は、公開ドメイン（例: `<username>.github.io`）を **「ドメインを追加」** から追加してください。

---

## 3. Cloud Firestore を作成してセキュリティルールを設定

1. 左メニューの **「構築」→「Firestore Database」** を開き、**「データベースを作成」** をクリックします。
2. ロケーションは **`asia-northeast1`（東京）** などを選択します。
3. セキュリティルールは **「本番環境モードで開始」** を選んで作成します。
4. 作成後、上部の **「ルール」** タブを開き、このリポジトリ同梱の [`firestore.rules`](./firestore.rules) の内容を貼り付けて **「公開」** をクリックします。

```txt
rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {
    // 個人セッション: ログイン中のユーザー本人のみ読み書き可能
    match /users/{userId}/sessions/{sessionId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }

    // 招待 URL による共有セッション（URL を知る人がログイン不要で共同編集可能）
    match /sharedSessions/{shareId} {
      allow get: if true;
      allow list: if false;
      allow create, update: if shareId.size() >= 20
        && request.resource.data.title is string
        && request.resource.data.title.size() > 0
        && request.resource.data.title.size() <= 100
        && request.resource.data.members is list
        && request.resource.data.members.size() >= 2
        && request.resource.data.members.size() <= 50;
      allow delete: if false;

      match /expenses/{expenseId} {
        allow read: if true;
        allow create, update: if request.resource.data.title is string
          && request.resource.data.title.size() > 0
          && request.resource.data.title.size() <= 100
          && request.resource.data.amountYen is int
          && request.resource.data.amountYen > 0
          && request.resource.data.payerId is string
          && request.resource.data.participantIds is list;
        allow delete: if true;
      }
    }
  }
}
```

> このルールにより、個人データは本人のみアクセス可能となり、招待 URL による共有セッションは全件一覧取得（`list`）を禁止したうえで、推測不能な共有 ID を知るメンバーのみ共同編集可能になります。

---

## 4. ウェブアプリを登録して設定値を取得

1. Firebase コンソール左上の歯車アイコン → **「プロジェクトの設定」** を開きます。
2. 「マイアプリ」セクションの **`</>`（ウェブ）** アイコンをクリックします。
3. アプリのニックネーム（例: `waripoke-pwa`）を入力して **「アプリを登録」** をクリックします（Firebase Hosting のチェックは不要）。
4. 表示された `firebaseConfig` の各値を控えます。

---

## 5. ローカル環境（`.env.local`）へ設定

1. プロジェクト直下の `.env.example` をコピーして `.env.local` を作成します。
2. 先ほど取得した `firebaseConfig` の値を貼り付けます。

```env
VITE_FIREBASE_API_KEY=AIzaSy...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project
VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=123456789012
VITE_FIREBASE_APP_ID=1:123456789012:web:abcdef123456
```

3. 開発サーバー（`npm.cmd run dev`）を再起動すると、ヘッダーの **「ログイン」** ボタンから Google ログイン＆自動同期が使えるようになります。

> `.env.local` は `.gitignore` で除外されているため、Git に誤コミットされることはありません。

---

## 6. GitHub Pages 公開時に有効にする場合

GitHub リポジトリの **Settings → Secrets and variables → Actions → Repository secrets** に、上記 6 つの環境変数（`VITE_FIREBASE_API_KEY` 〜 `VITE_FIREBASE_APP_ID`）を登録すると、`.github/workflows/deploy.yml` のビルド時に自動で組み込まれます。

---

## データの同期仕様

- **未ログイン時**: `localStorage` のみでオフライン完結動作します。
- **初回ログイン時**: ブラウザ内の既存ローカルセッションと Firestore 上のセッションを自動で統合（マージ）します。同一セッション ID がある場合は `updatedAt`（最終更新日時）が新しい方を採用します。
- **ログイン中**: 立て替え・事前部分精算・外貨設定（為替レート含む）・精算済みチェック・削除がリアルタイムに Firestore へ同期されます。オフライン中に編集しても Firestore の永続キャッシュに保持され、接続復帰時に自動反映されます。
- **招待 URL 共同編集**: `sharedSessions/{shareId}` と配下の `expenses` サブコレクションに保存され、外貨記録や事前部分精算もログイン不要でリアルタイム同期されます。
- **将来の Android 版連携**: `users/{uid}/sessions/{sessionId}` に Android 版ワリポケ互換スキーマ（`roundingStep` 等）で保存されるため、同じ Firebase プロジェクトを使えば Android 版ともデータを共有できます。
