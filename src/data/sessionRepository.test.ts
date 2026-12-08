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

  it('sharedId の保存・復元および syncSharedBookmark の重複防止と不要通知抑止ができる', () => {
    const repo = new SessionRepository(storage);
    const events: string[] = [];
    repo.onMutation((e) => {
      events.push(e.type === 'upsert' ? `upsert:${e.session.id}` : `delete:${e.sessionId}`);
    });

    const shared: SplitSession = {
      id: 'shared_abc12345678901234567890',
      sharedId: 'abc12345678901234567890',
      title: '共有旅行',
      members: [
        { id: 'm1', name: '太郎' },
        { id: 'm2', name: '花子' }
      ],
      expenses: [],
      roundingUnit: 10,
      settledTransferKeys: [],
      isArchived: false,
      createdAt: 1000,
      updatedAt: 2000
    };

    const first = repo.syncSharedBookmark(shared);
    expect(first.sharedId).toBe('abc12345678901234567890');
    expect(repo.getSessionBySharedId('abc12345678901234567890')?.title).toBe('共有旅行');
    expect(events).toHaveLength(1);

    // 同一内容で再度呼んでも無駄な mutation イベントは発火しない
    repo.syncSharedBookmark(shared);
    expect(events).toHaveLength(1);

    // タイトル変更があれば既存ローカル ID を維持したまま更新される
    const updated = repo.syncSharedBookmark({ ...shared, title: '共有旅行（更新）', updatedAt: 3000 });
    expect(updated.id).toBe(first.id);
    expect(repo.loadSessions()).toHaveLength(1);
    expect(repo.getSessionBySharedId('abc12345678901234567890')?.title).toBe('共有旅行（更新）');
    expect(events).toHaveLength(2);
  });

  it('外貨設定（台湾ドル）と外貨・日本円混在記録の保存・復元および不正値の安全フォールバックができる', () => {
    const repo = new SessionRepository(storage);
    const twSession: SplitSession = {
      id: 'tw1',
      title: '台北旅行',
      members: [
        { id: 'm1', name: '太郎' },
        { id: 'm2', name: '花子' }
      ],
      foreignCurrency: 'TWD',
      exchangeRate: 4.85,
      expenses: [
        {
          id: 'e1',
          title: '夜市',
          amountYen: 1455,
          currency: 'TWD',
          originalAmount: 300,
          payerId: 'm1',
          participantIds: ['m1', 'm2'],
          memo: '',
          createdAt: 1000
        },
        {
          id: 'e2',
          title: '空港バス',
          amountYen: 2600,
          payerId: 'm2',
          participantIds: ['m1', 'm2'],
          memo: '',
          createdAt: 2000
        }
      ],
      roundingUnit: 10,
      settledTransferKeys: [],
      isArchived: false,
      createdAt: 1000,
      updatedAt: 1000
    };

    repo.upsertSession(twSession);
    const loaded = repo.getSession('tw1');
    expect(loaded?.foreignCurrency).toBe('TWD');
    expect(loaded?.exchangeRate).toBe(4.85);
    expect(loaded?.expenses[0].currency).toBe('TWD');
    expect(loaded?.expenses[0].originalAmount).toBe(300);
    expect(loaded?.expenses[1].currency).toBeUndefined();
    expect(loaded?.expenses[1].originalAmount).toBeUndefined();

    // 不正なレート・未知通貨が入っていてもクラッシュせず安全にフォールバックする
    storage.setItem(
      'waripoke_sessions_v1',
      JSON.stringify({
        version: 1,
        sessions: [
          {
            id: 'broken-rate',
            title: '不正レート',
            foreignCurrency: 'TWD',
            exchangeRate: -5,
            members: [
              { id: 'm1', name: 'A' },
              { id: 'm2', name: 'B' }
            ],
            expenses: [
              {
                id: 'e-bad',
                title: 'テスト',
                amountYen: 500,
                currency: 'UNKNOWN',
                originalAmount: -10,
                payerId: 'm1',
                participantIds: ['m1', 'm2']
              }
            ]
          }
        ]
      })
    );
    const recovered = repo.getSession('broken-rate');
    expect(recovered?.foreignCurrency).toBe('TWD');
    expect(recovered?.exchangeRate).toBe(4.8);
    expect(recovered?.expenses[0].currency).toBeUndefined();
    expect(recovered?.expenses[0].originalAmount).toBeUndefined();
  });

  it('事前部分精算（kind: repayment）の保存・復元ができる', () => {
    const repo = new SessionRepository(storage);
    const session: SplitSession = {
      id: 'repay-1',
      title: '温泉旅行',
      members: [
        { id: 'm1', name: '太郎' },
        { id: 'm2', name: '花子' }
      ],
      expenses: [
        {
          id: 'e1',
          title: '宿',
          amountYen: 20000,
          payerId: 'm1',
          participantIds: ['m1', 'm2'],
          memo: '',
          createdAt: 1000
        },
        {
          id: 'r1',
          kind: 'repayment',
          title: '一部先払い',
          amountYen: 5000,
          payerId: 'm2',
          participantIds: ['m1'],
          memo: '現金',
          createdAt: 2000
        }
      ],
      roundingUnit: 1,
      settledTransferKeys: [],
      isArchived: false,
      createdAt: 1000,
      updatedAt: 1000
    };

    repo.upsertSession(session);
    const loaded = repo.getSession('repay-1');
    expect(loaded?.expenses[0].kind).toBeUndefined();
    expect(loaded?.expenses[1].kind).toBe('repayment');
    expect(loaded?.expenses[1].payerId).toBe('m2');
    expect(loaded?.expenses[1].participantIds).toEqual(['m1']);
  });
});
