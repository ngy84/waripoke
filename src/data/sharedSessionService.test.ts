import { describe, expect, it } from 'vitest';
import {
  buildSharedMetaPatch,
  buildShareUrl,
  collectRecalculatedForeignExpenses,
  composeSharedSession,
  generateShareId,
  mergeEditedMembers,
  parseSharedExpense,
  serializeSharedExpense
} from './sharedSessionService';

describe('sharedSessionService helpers', () => {
  it('generateShareId は推測困難な20文字以上の英数字 ID を生成する', () => {
    const id1 = generateShareId();
    const id2 = generateShareId();
    expect(id1.length).toBeGreaterThanOrEqual(20);
    expect(id1).toMatch(/^[a-f0-9]+$/i);
    expect(id1).not.toBe(id2);
  });

  it('buildShareUrl はルート配信・サブパス配信の両方で正しい共有 URL を生成する', () => {
    expect(
      buildShareUrl('abc123def456', 'https://naganaga9800.github.io/waripoke/#/session/s1')
    ).toBe('https://naganaga9800.github.io/waripoke/#/shared/abc123def456');

    expect(buildShareUrl('abc123def456', 'http://localhost:5173/?foo=1#/')).toBe(
      'http://localhost:5173/#/shared/abc123def456'
    );
  });

  it('parseSharedExpense と composeSharedSession は親メタとサブコレクションから SplitSession を合成する', () => {
    const e1 = parseSharedExpense('e1', {
      title: '夕食',
      amountYen: 6000,
      payerId: 'm1',
      participantIds: ['m1', 'm2'],
      memo: '割り勘',
      createdAt: 1000
    });
    const e2 = parseSharedExpense('e2', {
      title: 'タクシー',
      amountYen: 2000,
      payerId: 'm2',
      participantIds: ['m1', 'm2'],
      createdAt: 2000
    });
    const invalid = parseSharedExpense('bad', { title: '不正', amountYen: -100 });

    expect(e1).not.toBeNull();
    expect(e2).not.toBeNull();
    expect(invalid).toBeNull();

    const session = composeSharedSession(
      'share_0123456789abcdef',
      {
        title: '京都旅行',
        roundingStep: 100,
        isArchived: false,
        createdAt: 500,
        updatedAt: 2500,
        members: [
          { id: 'm1', name: '太郎' },
          { id: 'm2', name: '花子' }
        ],
        settledTransferKeys: ['m2->m1:2000']
      },
      [e1!, e2!]
    );

    expect(session).not.toBeNull();
    expect(session?.sharedId).toBe('share_0123456789abcdef');
    expect(session?.title).toBe('京都旅行');
    expect(session?.roundingUnit).toBe(100);
    expect(session?.expenses.map((e) => e.id)).toEqual(['e2', 'e1']);
    expect(session?.settledTransferKeys).toEqual(['m2->m1:2000']);
  });

  it('共有セッションでも台湾ドル設定と外貨記録のシリアライズ・復元ができる', () => {
    const serializedForeign = serializeSharedExpense({
      id: 'e-twd',
      title: '魯肉飯',
      amountYen: 480,
      currency: 'TWD',
      originalAmount: 100,
      payerId: 'm1',
      participantIds: ['m1', 'm2'],
      memo: '',
      createdAt: 1000
    });
    expect(serializedForeign.currency).toBe('TWD');
    expect(serializedForeign.originalAmount).toBe(100);
    expect(serializedForeign.amountYen).toBe(480);

    const parsedForeign = parseSharedExpense('e-twd', serializedForeign);
    expect(parsedForeign?.currency).toBe('TWD');
    expect(parsedForeign?.originalAmount).toBe(100);

    const session = composeSharedSession(
      'share_twd_0123456789abcdef',
      {
        title: '台湾旅行',
        roundingStep: 10,
        isArchived: false,
        createdAt: 100,
        updatedAt: 200,
        foreignCurrency: 'TWD',
        exchangeRate: 4.9,
        members: [
          { id: 'm1', name: '太郎' },
          { id: 'm2', name: '花子' }
        ],
        settledTransferKeys: []
      },
      [parsedForeign!]
    );
    expect(session?.foreignCurrency).toBe('TWD');
    expect(session?.exchangeRate).toBe(4.9);
    expect(session?.expenses[0].currency).toBe('TWD');
    expect(session?.expenses[0].originalAmount).toBe(100);
  });

  it('共有セッションで事前部分精算（kind: repayment）のシリアライズ・復元ができる', () => {
    const serialized = serializeSharedExpense({
      id: 'r1',
      kind: 'repayment',
      title: '事前精算',
      amountYen: 3000,
      payerId: 'm2',
      participantIds: ['m1'],
      memo: 'PayPay',
      createdAt: 1500
    });
    expect(serialized.kind).toBe('repayment');
    expect(serialized.amountYen).toBe(3000);

    const parsed = parseSharedExpense('r1', serialized);
    expect(parsed?.kind).toBe('repayment');
    expect(parsed?.payerId).toBe('m2');
    expect(parsed?.participantIds).toEqual(['m1']);
  });

  it('mergeEditedMembers は編集中に他メンバーが行った追加・改名・参照中メンバーを保護する', () => {
    const initial = [
      { id: 'm1', name: '太郎' },
      { id: 'm2', name: '花子' },
      { id: 'm3', name: '健' }
    ];
    // 編集中に他人が m2 を「花子(改)」へ変更し、新メンバー m4 を追加。さらに m3 を含む記録も追加された
    const latest = [
      { id: 'm1', name: '太郎' },
      { id: 'm2', name: '花子(改)' },
      { id: 'm3', name: '健' },
      { id: 'm4', name: '美咲' }
    ];
    const latestExpenses = [
      {
        id: 'e1',
        title: 'ランチ',
        amountYen: 3000,
        payerId: 'm1',
        participantIds: ['m1', 'm3'],
        memo: '',
        createdAt: 100
      }
    ];
    // 自分は m1 を「太郎(編)」へ改名し、m3 を削除、新メンバー m5 を追加した
    const edited = [
      { id: 'm1', name: '太郎(編)' },
      { id: 'm2', name: '花子' },
      { id: 'm5', name: '翔' }
    ];

    const merged = mergeEditedMembers(initial, edited, latest, latestExpenses);
    expect(merged).toEqual([
      { id: 'm1', name: '太郎(編)' },
      { id: 'm2', name: '花子(改)' },
      { id: 'm5', name: '翔' },
      { id: 'm3', name: '健' },
      { id: 'm4', name: '美咲' }
    ]);

    // 記録に使われていないメンバーの明示的削除は反映される
    const mergedWithoutExpense = mergeEditedMembers(initial, edited, latest, []);
    expect(mergedWithoutExpense.map((m) => m.id)).toEqual(['m1', 'm2', 'm5', 'm4']);
  });

  it('buildSharedMetaPatch は変更フィールドのみを含み undefined を含めない', () => {
    const roundingOnly = buildSharedMetaPatch({ roundingUnit: 10 }, 12345);
    expect(roundingOnly).toEqual({
      roundingStep: 10,
      updatedAt: 12345
    });
    expect('settledTransferKeys' in roundingOnly).toBe(false);
    expect('members' in roundingOnly).toBe(false);

    const rateOnly = buildSharedMetaPatch({ exchangeRate: 4.85678 }, 20000);
    expect(rateOnly).toEqual({
      exchangeRate: 4.86,
      updatedAt: 20000
    });

    const cappedRate = buildSharedMetaPatch({ exchangeRate: 12345.67 }, 25000);
    expect(cappedRate).toEqual({
      exchangeRate: 9999.99,
      updatedAt: 25000
    });

    const clearCurrency = buildSharedMetaPatch({ foreignCurrency: null }, 30000);
    expect(clearCurrency).toEqual({
      foreignCurrency: null,
      exchangeRate: null,
      updatedAt: 30000
    });
  });

  it('collectRecalculatedForeignExpenses はレート変更で円換算額が変わる外貨記録だけを抽出する', () => {
    const expenses = [
      {
        id: 'e-jpy',
        title: '航空券',
        amountYen: 20000,
        payerId: 'm1',
        participantIds: ['m1', 'm2'],
        memo: '',
        createdAt: 100
      },
      {
        id: 'e-twd-changed',
        title: '小籠包',
        amountYen: 2880,
        currency: 'TWD' as const,
        originalAmount: 600,
        payerId: 'm2',
        participantIds: ['m1', 'm2'],
        memo: '',
        createdAt: 200
      },
      {
        id: 'e-twd-same',
        title: 'お茶',
        amountYen: 500,
        currency: 'TWD' as const,
        originalAmount: 100,
        payerId: 'm1',
        participantIds: ['m1', 'm2'],
        memo: '',
        createdAt: 300
      }
    ];

    const changed = collectRecalculatedForeignExpenses(expenses, 'TWD', 5.0);
    expect(changed).toHaveLength(1);
    expect(changed[0].id).toBe('e-twd-changed');
    expect(changed[0].amountYen).toBe(3000);
  });
});
