import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type User
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
  writeBatch,
  type Firestore,
  type Unsubscribe
} from 'firebase/firestore';
import type { SplitSession } from '../model/types';
import { getFirebaseServices, isFirebaseConfigured } from './firebaseClient';
import {
  parseSession,
  serializeSession,
  type SessionRepository
} from './sessionRepository';
import { mergeLocalAndRemoteSessions } from './sessionSyncMerge';

export type CloudSyncStatus =
  | 'unconfigured'
  | 'signed-out'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'error';

export interface CloudAccountInfo {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
}

export interface CloudSyncState {
  configured: boolean;
  status: CloudSyncStatus;
  user: CloudAccountInfo | null;
  lastSyncedAt: number | null;
  errorMessage: string | null;
}

export type CloudSyncStateListener = (state: CloudSyncState) => void;
export type CloudDataChangeListener = () => void;

const FIRESTORE_BATCH_LIMIT = 450;

function toAccountInfo(user: User): CloudAccountInfo {
  return {
    uid: user.uid,
    displayName: user.displayName || user.email || 'Google ユーザー',
    email: user.email || '',
    photoURL: user.photoURL
  };
}

function formatFirebaseError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/unauthorized-domain':
      return 'このドメインは Firebase の承認済みドメインに未登録です';
    case 'auth/network-request-failed':
      return 'ネットワークに接続できませんでした';
    case 'auth/account-exists-with-different-credential':
      return '別のログイン方法で登録済みのアカウントです';
    case 'permission-denied':
    case 'firestore/permission-denied':
      return 'Firestore の権限エラーです（セキュリティルールを確認してください）';
    case 'unavailable':
    case 'firestore/unavailable':
      return 'オフラインのため待機中です（接続復帰時に自動同期されます）';
    default:
      return 'クラウド同期中にエラーが発生しました';
  }
}

export class CloudSyncManager {
  private readonly repository: SessionRepository;
  private readonly stateListeners = new Set<CloudSyncStateListener>();
  private readonly dataListeners = new Set<CloudDataChangeListener>();
  private unsubscribeSnapshot: Unsubscribe | null = null;
  private unsubscribeAuth: Unsubscribe | null = null;
  private unsubscribeMutation: (() => void) | null = null;
  private activeUid: string | null = null;
  private syncToken = 0;

  private state: CloudSyncState = {
    configured: isFirebaseConfigured(),
    status: isFirebaseConfigured() ? 'signed-out' : 'unconfigured',
    user: null,
    lastSyncedAt: null,
    errorMessage: null
  };

  constructor(repository: SessionRepository) {
    this.repository = repository;
  }

  getState(): CloudSyncState {
    return this.state;
  }

  subscribeState(listener: CloudSyncStateListener): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  subscribeDataChange(listener: CloudDataChangeListener): () => void {
    this.dataListeners.add(listener);
    return () => {
      this.dataListeners.delete(listener);
    };
  }

  init(): void {
    const services = getFirebaseServices();
    if (!services) {
      this.updateState({
        configured: false,
        status: 'unconfigured',
        user: null,
        lastSyncedAt: null,
        errorMessage: null
      });
      return;
    }

    // リダイレクトログインの復帰結果を確認（エラーがあれば通知）
    void getRedirectResult(services.auth).catch((err) => {
      this.updateState({
        status: 'error',
        errorMessage: formatFirebaseError(err)
      });
    });

    // ローカル変更をログイン中の Firestore へ即座に反映
    this.unsubscribeMutation = this.repository.onMutation((event) => {
      const uid = this.activeUid;
      if (!uid) return;
      if (event.type === 'upsert') {
        void this.pushUpsert(services.db, uid, event.session);
      } else {
        void this.pushDelete(services.db, uid, event.sessionId);
      }
    });

    // オンライン/オフライン切替の反映
    window.addEventListener('online', this.handleConnectivityChange);
    window.addEventListener('offline', this.handleConnectivityChange);

    // 認証状態の監視
    this.unsubscribeAuth = onAuthStateChanged(services.auth, (user) => {
      if (user) {
        void this.attachUser(services.db, user);
      } else {
        this.detachUser();
      }
    });
  }

  dispose(): void {
    this.detachUser();
    this.unsubscribeAuth?.();
    this.unsubscribeAuth = null;
    this.unsubscribeMutation?.();
    this.unsubscribeMutation = null;
    window.removeEventListener('online', this.handleConnectivityChange);
    window.removeEventListener('offline', this.handleConnectivityChange);
  }

  async signInWithGoogle(): Promise<{ ok: boolean; cancelled?: boolean; message?: string }> {
    const services = getFirebaseServices();
    if (!services) {
      return { ok: false, message: 'Firebase 設定が未完了です' };
    }

    try {
      await signInWithPopup(services.auth, services.googleProvider);
      return { ok: true };
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';

      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request'
      ) {
        return { ok: false, cancelled: true };
      }

      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        try {
          await signInWithRedirect(services.auth, services.googleProvider);
          return { ok: true };
        } catch (redirectErr) {
          const msg = formatFirebaseError(redirectErr);
          this.updateState({ status: 'error', errorMessage: msg });
          return { ok: false, message: msg };
        }
      }

      const msg = formatFirebaseError(err);
      this.updateState({ status: 'error', errorMessage: msg });
      return { ok: false, message: msg };
    }
  }

  async signOut(options: { clearLocalData?: boolean } = {}): Promise<void> {
    const services = getFirebaseServices();
    // クラウド削除を発火させないよう、先に購読と activeUid を切り離す
    this.detachUser();
    if (options.clearLocalData) {
      this.repository.clearLocalSessions();
      this.emitDataChange();
    }
    if (services) {
      await firebaseSignOut(services.auth);
    }
  }

  async syncNow(): Promise<boolean> {
    const services = getFirebaseServices();
    const uid = this.activeUid;
    if (!services || !uid) return false;

    const token = ++this.syncToken;
    this.updateState({ status: 'syncing', errorMessage: null });

    try {
      await this.mergeAndUploadInitial(services.db, uid, token);
      if (token !== this.syncToken || this.activeUid !== uid) return false;
      this.stopSnapshot();
      this.startSnapshot(services.db, uid, token);
      return true;
    } catch (err) {
      if (token !== this.syncToken) return false;
      this.updateState({
        status: navigator.onLine ? 'error' : 'offline',
        errorMessage: formatFirebaseError(err)
      });
      return false;
    }
  }

  private handleConnectivityChange = (): void => {
    if (!this.activeUid) return;
    if (!navigator.onLine) {
      this.updateState({ status: 'offline' });
    } else if (!this.unsubscribeSnapshot) {
      void this.syncNow();
    } else if (this.state.status === 'offline') {
      this.updateState({ status: 'synced', errorMessage: null });
    }
  };

  private async attachUser(db: Firestore, user: User): Promise<void> {
    this.stopSnapshot();
    const token = ++this.syncToken;
    this.activeUid = user.uid;

    this.updateState({
      configured: true,
      user: toAccountInfo(user),
      status: 'syncing',
      errorMessage: null
    });

    try {
      await this.mergeAndUploadInitial(db, user.uid, token);
    } catch (err) {
      if (token !== this.syncToken || this.activeUid !== user.uid) return;
      this.updateState({
        status: navigator.onLine ? 'error' : 'offline',
        errorMessage: formatFirebaseError(err)
      });
      // 初回マージ未完了のまま空スナップショットでローカルを上書きしないよう、購読は開始しない
      return;
    }

    if (token !== this.syncToken || this.activeUid !== user.uid) return;
    this.startSnapshot(db, user.uid, token);
  }

  private detachUser(): void {
    this.syncToken++;
    this.stopSnapshot();
    this.activeUid = null;
    this.updateState({
      configured: isFirebaseConfigured(),
      user: null,
      status: isFirebaseConfigured() ? 'signed-out' : 'unconfigured',
      lastSyncedAt: null,
      errorMessage: null
    });
  }

  private stopSnapshot(): void {
    this.unsubscribeSnapshot?.();
    this.unsubscribeSnapshot = null;
  }

  private async mergeAndUploadInitial(
    db: Firestore,
    uid: string,
    token: number
  ): Promise<void> {
    const colRef = collection(db, 'users', uid, 'sessions');
    const snapshot = await getDocs(colRef);
    if (token !== this.syncToken || this.activeUid !== uid) return;

    const remoteSessions: SplitSession[] = [];
    snapshot.forEach((docSnap) => {
      const parsed = parseSession({ ...docSnap.data(), id: docSnap.id });
      if (parsed) remoteSessions.push(parsed);
    });

    const localSessions = this.repository.loadSessions();
    const { merged, toUpload } = mergeLocalAndRemoteSessions(
      localSessions,
      remoteSessions
    );

    if (toUpload.length > 0) {
      for (let i = 0; i < toUpload.length; i += FIRESTORE_BATCH_LIMIT) {
        const chunk = toUpload.slice(i, i + FIRESTORE_BATCH_LIMIT);
        const batch = writeBatch(db);
        for (const session of chunk) {
          const ref = doc(db, 'users', uid, 'sessions', session.id);
          batch.set(ref, serializeSession(session));
        }
        await batch.commit();
      }
    }

    if (token !== this.syncToken || this.activeUid !== uid) return;

    this.repository.replaceAllSessions(merged);
    this.emitDataChange();
    this.updateState({
      status: navigator.onLine ? 'synced' : 'offline',
      lastSyncedAt: Date.now(),
      errorMessage: null
    });
  }

  private startSnapshot(db: Firestore, uid: string, token: number): void {
    const colRef = collection(db, 'users', uid, 'sessions');
    this.unsubscribeSnapshot = onSnapshot(
      colRef,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (token !== this.syncToken || this.activeUid !== uid) return;

        const sessions: SplitSession[] = [];
        snapshot.forEach((docSnap) => {
          const parsed = parseSession({ ...docSnap.data(), id: docSnap.id });
          if (parsed) sessions.push(parsed);
        });

        this.repository.replaceAllSessions(sessions);
        this.emitDataChange();

        const isOfflineCache = snapshot.metadata.fromCache && !navigator.onLine;
        this.updateState({
          status: isOfflineCache
            ? 'offline'
            : snapshot.metadata.hasPendingWrites
              ? 'syncing'
              : 'synced',
          lastSyncedAt: isOfflineCache ? this.state.lastSyncedAt : Date.now(),
          errorMessage: null
        });
      },
      (err) => {
        if (token !== this.syncToken || this.activeUid !== uid) return;
        this.updateState({
          status: navigator.onLine ? 'error' : 'offline',
          errorMessage: formatFirebaseError(err)
        });
      }
    );
  }

  private async pushUpsert(
    db: Firestore,
    uid: string,
    session: SplitSession
  ): Promise<void> {
    this.updateState({
      status: navigator.onLine ? 'syncing' : 'offline',
      errorMessage: null
    });
    try {
      const ref = doc(db, 'users', uid, 'sessions', session.id);
      await setDoc(ref, serializeSession(session));
      if (this.activeUid === uid) {
        this.updateState({
          status: navigator.onLine ? 'synced' : 'offline',
          lastSyncedAt: Date.now(),
          errorMessage: null
        });
      }
    } catch (err) {
      if (this.activeUid === uid) {
        this.updateState({
          status: navigator.onLine ? 'error' : 'offline',
          errorMessage: formatFirebaseError(err)
        });
      }
    }
  }

  private async pushDelete(
    db: Firestore,
    uid: string,
    sessionId: string
  ): Promise<void> {
    this.updateState({
      status: navigator.onLine ? 'syncing' : 'offline',
      errorMessage: null
    });
    try {
      const ref = doc(db, 'users', uid, 'sessions', sessionId);
      await deleteDoc(ref);
      if (this.activeUid === uid) {
        this.updateState({
          status: navigator.onLine ? 'synced' : 'offline',
          lastSyncedAt: Date.now(),
          errorMessage: null
        });
      }
    } catch (err) {
      if (this.activeUid === uid) {
        this.updateState({
          status: navigator.onLine ? 'error' : 'offline',
          errorMessage: formatFirebaseError(err)
        });
      }
    }
  }

  private updateState(patch: Partial<CloudSyncState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.stateListeners) {
      listener(this.state);
    }
  }

  private emitDataChange(): void {
    for (const listener of this.dataListeners) {
      listener();
    }
  }
}
