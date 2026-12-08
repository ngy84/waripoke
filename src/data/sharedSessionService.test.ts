import { describe, expect, it } from 'vitest';
import {
  buildShareUrl,
  composeSharedSession,
  generateShareId,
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
});
