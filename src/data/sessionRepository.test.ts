import { beforeEach, describe, expect, it } from 'vitest';
import { SessionRepository } from './sessionRepository';
import type { SplitSession } from '../model/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
}

describe('SessionRepository', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
  });

  it('セッションの保存・取得・更新・削除ができる', () => {
    const repo = new SessionRepository(storage);
    expect(repo.loadSessions()).toEqual([]);

    const s1: SplitSession = {
      id: 's1',
      title: '飲み会',
      members: [
        { id: 'm1', name: '太郎' },
        { id: 'm2', name: '花子' }
      ],
      expenses: [
        {
          id: 'e1',
          title: '居酒屋',
          amountYen: 8000,
          payerId: 'm1',
          participantIds: ['m1', 'm2'],
          memo: '一次会',
          createdAt: 1000
        }
      ],
      roundingUnit: 100,
      settledTransferKeys: ['m2->m1:4000'],
      isArchived: false,
      createdAt: 1000,
      updatedAt: 1000
    };

    repo.upsertSession(s1);
    const loaded = repo.getSession('s1');
    expect(loaded).toBeDefined();
    expect(loaded?.title).toBe('飲み会');
    expect(loaded?.roundingUnit).toBe(100);
    expect(loaded?.expenses[0].memo).toBe('一次会');
    expect(loaded?.settledTransferKeys).toEqual(['m2->m1:4000']);

    repo.upsertSession({ ...s1, title: '忘年会', isArchived: true });
    expect(repo.getSession('s1')?.title).toBe('忘年会');
    expect(repo.getSession('s1')?.isArchived).toBe(true);

    repo.deleteSession('s1');
    expect(repo.loadSessions()).toEqual([]);
  });

  it('壊れたJSONが保存されていてもクラッシュせず空配列を返す', () => {
    storage.setItem('waripoke_sessions_v1', '{invalid json');
    const repo = new SessionRepository(storage);
    expect(repo.loadSessions()).toEqual([]);
  });

  it('onMutation はローカルの upsert/delete のみ通知し、replaceAllSessions/clearLocalSessions では発火しない', () => {
    const repo = new SessionRepository(storage);
    const events: string[] = [];
    const unsubscribe = repo.onMutation((e) => {
      events.push(e.type === 'upsert' ? `upsert:${e.session.id}` : `delete:${e.sessionId}`);
    });

    const base: SplitSession = {
      id: 's1',
      title: 'テスト',
      members: [
        { id: 'm1', name: 'A' },
        { id: 'm2', name: 'B' }
      ],
      expenses: [],
      roundingUnit: 1,
      settledTransferKeys: [],
      isArchived: false,
      createdAt: 1000,
      updatedAt: 1000
    };

    repo.upsertSession(base);
    repo.deleteSession('s1');
    repo.replaceAllSessions([base]);
    repo.clearLocalSessions();

    expect(events).toEqual(['upsert:s1', 'delete:s1']);
    expect(repo.loadSessions()).toEqual([]);

    unsubscribe();
    repo.upsertSession(base);
    expect(events).toEqual(['upsert:s1', 'delete:s1']);
  });
});
