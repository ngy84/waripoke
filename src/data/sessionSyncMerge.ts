import type { SplitSession } from '../model/types';

export interface SessionMergeResult {
  /** ローカルとリモートを統合した最新のセッション一覧（updatedAt 降順） */
  merged: SplitSession[];
  /** Firestore 側へアップロードが必要なセッション一覧 */
  toUpload: SplitSession[];
}

/**
 * 初回ログイン時など、端末ローカルのセッション一覧とクラウド（Firestore）のセッション一覧を
 * セッション ID と updatedAt（最終更新時刻）に基づいて統合する。
 *
 * - リモートにのみ存在するセッション → そのままローカルへ取り込む
 * - ローカルにのみ存在するセッション → クラウドへアップロード対象として統合
 * - 両方に存在するセッション → updatedAt が新しい方を採用（同値ならリモート優先）
 */
export function mergeLocalAndRemoteSessions(
  localSessions: readonly SplitSession[],
  remoteSessions: readonly SplitSession[]
): SessionMergeResult {
  const remoteMap = new Map<string, SplitSession>();
  for (const session of remoteSessions) {
    remoteMap.set(session.id, session);
  }

  const mergedMap = new Map<string, SplitSession>(remoteMap);
  const toUpload: SplitSession[] = [];

  for (const local of localSessions) {
    const remote = remoteMap.get(local.id);
    if (!remote) {
      mergedMap.set(local.id, local);
      toUpload.push(local);
    } else if (local.updatedAt > remote.updatedAt) {
      mergedMap.set(local.id, local);
      toUpload.push(local);
    }
  }

  const merged = Array.from(mergedMap.values()).sort(
    (a, b) => b.updatedAt - a.updatedAt
  );

  return { merged, toUpload };
}
