import { describe, expect, it } from 'vitest';
import type { SplitSession } from '../model/types';
import { mergeLocalAndRemoteSessions } from './sessionSyncMerge';

function makeSession(
  id: string,
  title: string,
  updatedAt: number
): SplitSession {
  return {
    id,
    title,
    members: [
      { id: 'm1', name: '太郎' },
      { id: 'm2', name: '花子' }
    ],
    expenses: [],
    roundingUnit: 1,
    settledTransferKeys: [],
    isArchived: false,
    createdAt: 1000,
    updatedAt
  };
}

describe('mergeLocalAndRemoteSessions', () => {
  it('ローカルのみのセッションはアップロード対象となり、リモートのみのセッションは統合される', () => {
    const local = [makeSession('local-1', 'ローカル旅行', 2000)];
    const remote = [makeSession('remote-1', 'クラウド飲み会', 3000)];

    const result = mergeLocalAndRemoteSessions(local, remote);

    expect(result.merged.map((s) => s.id)).toEqual(['remote-1', 'local-1']);
    expect(result.toUpload.map((s) => s.id)).toEqual(['local-1']);
  });

  it('同一IDがある場合は updatedAt が新しい方を採用する', () => {
    const localNewer = makeSession('s1', 'ローカル更新版', 5000);
    const remoteOlder = makeSession('s1', 'クラウド旧版', 4000);

    const localOlder = makeSession('s2', 'ローカル旧版', 1000);
    const remoteNewer = makeSession('s2', 'クラウド最新版', 6000);

    const localSame = makeSession('s3', 'ローカル同時刻', 3000);
    const remoteSame = makeSession('s3', 'クラウド同時刻', 3000);

    const result = mergeLocalAndRemoteSessions(
      [localNewer, localOlder, localSame],
      [remoteOlder, remoteNewer, remoteSame]
    );

    expect(result.merged.map((s) => ({ id: s.id, title: s.title }))).toEqual([
      { id: 's2', title: 'クラウド最新版' },
      { id: 's1', title: 'ローカル更新版' },
      { id: 's3', title: 'クラウド同時刻' }
    ]);
    expect(result.toUpload.map((s) => s.id)).toEqual(['s1']);
  });

  it('両方空の場合は空配列を返す', () => {
    const result = mergeLocalAndRemoteSessions([], []);
    expect(result.merged).toEqual([]);
    expect(result.toUpload).toEqual([]);
  });
});
