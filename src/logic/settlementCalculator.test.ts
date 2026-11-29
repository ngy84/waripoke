import { describe, expect, it } from 'vitest';
import {
  buildShareText,
  calculateSettlement,
  formatYen,
  roundAmount
} from './settlementCalculator';
import type { Member, SplitSession } from '../model/types';

function createBaseSession(overrides: Partial<SplitSession> = {}): SplitSession {
  const now = 1700000000000;
  return {
    id: 'session-1',
    title: 'テスト',
    members: [],
    expenses: [],
    roundingUnit: 1,
    settledTransferKeys: [],
    isArchived: false,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

describe('SettlementCalculator', () => {
  it('equalSplitThreeMembers: 3人均等割り', () => {
    const a: Member = { id: 'a', name: '太郎' };
    const b: Member = { id: 'b', name: '花子' };
    const c: Member = { id: 'c', name: '健' };

    const session = createBaseSession({
      title: 'ランチ',
      members: [a, b, c],
      expenses: [
        {
          id: 'e1',
          title: 'パスタ',
          amountYen: 3000,
          payerId: a.id,
          participantIds: [a.id, b.id, c.id],
          memo: '',
          createdAt: 100
        }
      ]
    });

    const summary = calculateSettlement(session);
    expect(summary.totalExpenseYen).toBe(3000);
    expect(summary.transfers).toHaveLength(2);
    expect(
      summary.transfers.every((t) => t.to.id === a.id && t.displayAmountYen === 1000)
    ).toBe(true);
    expect(summary.balances.reduce((acc, item) => acc + item.netYen, 0)).toBe(0);
  });

  it('partialParticipantsAndMultiplePayers: 複数立替者と一部参加者', () => {
    const a: Member = { id: 'a', name: 'A' };
    const b: Member = { id: 'b', name: 'B' };
    const c: Member = { id: 'c', name: 'C' };

    const session = createBaseSession({
      title: '旅行',
      members: [a, b, c],
      expenses: [
        {
          id: 'e1',
          title: '宿',
          amountYen: 6000,
          payerId: a.id,
          participantIds: [a.id, b.id, c.id],
          memo: '',
          createdAt: 100
        },
        {
          id: 'e2',
          title: 'コーヒー',
          amountYen: 2000,
          payerId: b.id,
          participantIds: [b.id, c.id],
          memo: '',
          createdAt: 200
        }
      ]
    });

    // 収支: A=+4000, B=-1000, C=-3000
    const summary = calculateSettlement(session);
    expect(summary.totalExpenseYen).toBe(8000);
    expect(summary.transfers).toHaveLength(2);
    expect(summary.transfers[0].from.id).toBe('c');
    expect(summary.transfers[0].to.id).toBe('a');
    expect(summary.transfers[0].displayAmountYen).toBe(3000);
    expect(summary.transfers[1].from.id).toBe('b');
    expect(summary.transfers[1].to.id).toBe('a');
    expect(summary.transfers[1].displayAmountYen).toBe(1000);
  });

  it('remainderAndRounding: 割り切れない端数と10円丸め', () => {
    const a: Member = { id: 'a', name: 'A' };
    const b: Member = { id: 'b', name: 'B' };
    const c: Member = { id: 'c', name: 'C' };

    const session = createBaseSession({
      title: '端数テスト',
      members: [a, b, c],
      roundingUnit: 10,
      expenses: [
        {
          id: 'e1',
          title: 'お菓子',
          amountYen: 1000,
          payerId: a.id,
          participantIds: [a.id, b.id, c.id],
          memo: '',
          createdAt: 100
        }
      ]
    });

    const summary = calculateSettlement(session);
    expect(summary.balances.reduce((acc, item) => acc + item.netYen, 0)).toBe(0);
    expect(summary.transfers.every((t) => t.displayAmountYen === 330)).toBe(true);
    expect(summary.transfers.every((t) => t.rawAmountYen === 333)).toBe(true);
  });

  it('roundAmount: 最小単位未満でも0円にならず単位額を返す', () => {
    expect(roundAmount(0, 100)).toBe(0);
    expect(roundAmount(40, 100)).toBe(100);
    expect(roundAmount(149, 100)).toBe(100);
    expect(roundAmount(150, 100)).toBe(200);
    expect(roundAmount(4, 10)).toBe(10);
    expect(roundAmount(15, 10)).toBe(20);
  });

  it('formatYen & buildShareText: 共有テキストのフォーマット互換性', () => {
    expect(formatYen(123456)).toBe('¥123,456');

    const a: Member = { id: 'a', name: '太郎' };
    const b: Member = { id: 'b', name: '花子' };
    const session = createBaseSession({
      title: '京都旅行',
      members: [a, b],
      roundingUnit: 100,
      settledTransferKeys: ['b->a:500'],
      expenses: [
        {
          id: 'e1',
          title: 'ランチ',
          amountYen: 1050,
          payerId: a.id,
          participantIds: [a.id, b.id],
          memo: '',
          createdAt: 100
        }
      ]
    });

    const summary = calculateSettlement(session);
    const text = buildShareText(session, summary);
    expect(text).toContain('【ワリポケ 精算まとめ】');
    expect(text).toContain('■ 京都旅行');
    expect(text).toContain('端数丸め: 100円単位');
    expect(text).toContain('[済] 花子 → 太郎 : ¥500（調整前 ¥525）');
    expect(text).toContain('・ランチ: ¥1,050（太郎が立替 / 対象2人）');
  });
});
