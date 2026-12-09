import { describe, expect, it } from 'vitest';
import {
  buildShareText,
  calculateSettlement,
  formatForeignAmount,
  formatRateLabel,
  formatYen,
  roundAmount
} from './settlementCalculator';
import {
  convertForeignToYen,
  getSessionTotalAmountYen,
  normalizeExchangeRate,
  parseExchangeRateInput,
  parseForeignAmountInput,
  parseYenAmountInput,
  recalculateExpensesForRate,
  type Member,
  type SplitSession
} from '../model/types';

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

  it('foreignCurrencyMixAndRateChange: 台湾ドルと日本円の混在精算とレート変更時の一括再計算', () => {
    const a: Member = { id: 'a', name: '太郎' };
    const b: Member = { id: 'b', name: '花子' };

    const session = createBaseSession({
      title: '台湾旅行',
      members: [a, b],
      foreignCurrency: 'TWD',
      exchangeRate: 4.8,
      expenses: [
        {
          id: 'e1',
          title: '航空券',
          amountYen: 20000,
          payerId: a.id,
          participantIds: [a.id, b.id],
          memo: '',
          createdAt: 100
        },
        {
          id: 'e2',
          title: '小籠包',
          amountYen: 2880,
          currency: 'TWD',
          originalAmount: 600,
          payerId: b.id,
          participantIds: [a.id, b.id],
          memo: '',
          createdAt: 200
        }
      ]
    });

    // 1 NT$ = 4.8円 → 小籠包 = ¥2,880、合計 ¥22,880、A支払 ¥20,000 / B支払 ¥2,880 → B→A ¥8,560
    const summaryBefore = calculateSettlement(session);
    expect(summaryBefore.totalExpenseYen).toBe(22880);
    expect(getSessionTotalAmountYen(session)).toBe(22880);
    expect(summaryBefore.balances.reduce((acc, item) => acc + item.netYen, 0)).toBe(0);
    expect(summaryBefore.transfers).toHaveLength(1);
    expect(summaryBefore.transfers[0].from.id).toBe('b');
    expect(summaryBefore.transfers[0].to.id).toBe('a');
    expect(summaryBefore.transfers[0].displayAmountYen).toBe(8560);
    expect(summaryBefore.transfers[0].key).toBe('b->a:8560');

    // セッションのレートを 5.0円 に変更すると、既存の NT$ 記録も一括で再計算される（小籠包 = ¥3,000）
    const updatedRateSession: SplitSession = {
      ...session,
      exchangeRate: 5.0
    };
    const summaryAfter = calculateSettlement(updatedRateSession);
    expect(summaryAfter.totalExpenseYen).toBe(23000);
    expect(getSessionTotalAmountYen(updatedRateSession)).toBe(23000);
    expect(summaryAfter.balances.reduce((acc, item) => acc + item.netYen, 0)).toBe(0);
    expect(summaryAfter.transfers[0].displayAmountYen).toBe(8500);
    // 金額変化により精算済みキーも自動更新される
    expect(summaryAfter.transfers[0].key).toBe('b->a:8500');

    // recalculateExpensesForRate は外貨記録のみ更新し日本円記録は維持する
    const recalculated = recalculateExpensesForRate(session.expenses, 'TWD', 5.0);
    expect(recalculated[0].amountYen).toBe(20000);
    expect(recalculated[1].amountYen).toBe(3000);

    // 共有テキストにレートと外貨元金額＋円換算額が含まれる
    const shareText = buildShareText(updatedRateSession, summaryAfter);
    expect(shareText).toContain('為替レート: 1 NT$ = 5円');
    expect(shareText).toContain('・航空券: ¥20,000（太郎が立替 / 対象2人）');
    expect(shareText).toContain('・小籠包: NT$600（¥3,000 / 花子が立替 / 対象2人）');
  });

  it('convertForeignToYen & formatters: 端数丸め・最小1円保証・表示フォーマット', () => {
    expect(convertForeignToYen(100, 4.85)).toBe(485);
    expect(convertForeignToYen(10.5, 4.8)).toBe(50);
    expect(convertForeignToYen(0.01, 0.1)).toBe(1);
    expect(convertForeignToYen(0, 4.8)).toBe(0);
    expect(formatForeignAmount(1200, 'TWD')).toBe('NT$1,200');
    expect(formatForeignAmount(120.5, 'TWD')).toBe('NT$120.5');
    expect(formatRateLabel('TWD', 4.85)).toBe('1 NT$ = 4.85円');
  });

  it('partialRepayment: 事前部分精算は総費用に含めず残額から差し引き、外貨レート変更にも連動する', () => {
    const a: Member = { id: 'a', name: '太郎' };
    const b: Member = { id: 'b', name: '花子' };

    const session = createBaseSession({
      title: '台湾旅行',
      members: [a, b],
      foreignCurrency: 'TWD',
      exchangeRate: 4.8,
      expenses: [
        {
          id: 'e1',
          title: '航空券',
          amountYen: 20000,
          payerId: a.id,
          participantIds: [a.id, b.id],
          memo: '',
          createdAt: 100
        },
        {
          id: 'r1',
          kind: 'repayment',
          title: '航空券先払い',
          amountYen: 3000,
          payerId: b.id,
          participantIds: [a.id],
          memo: 'PayPay',
          createdAt: 200
        },
        {
          id: 'r2',
          kind: 'repayment',
          title: '事前精算',
          amountYen: 2400,
          currency: 'TWD',
          originalAmount: 500,
          payerId: b.id,
          participantIds: [a.id],
          memo: '',
          createdAt: 300
        },
        // 自分自身への不正送金は無視される
        {
          id: 'r-invalid',
          kind: 'repayment',
          title: '無効',
          amountYen: 9999,
          payerId: b.id,
          participantIds: [b.id],
          memo: '',
          createdAt: 400
        }
      ]
    });

    // 総費用は航空券の ¥20,000 のみ（事前精算は含めない）
    // 事前精算合計 = ¥3,000 + NT$500(¥2,400) = ¥5,400
    // B の残り精算額 = ¥10,000 - ¥5,400 = ¥4,600
    const summary = calculateSettlement(session);
    expect(summary.totalExpenseYen).toBe(20000);
    expect(getSessionTotalAmountYen(session)).toBe(20000);
    expect(summary.totalRepaymentYen).toBe(5400);
    expect(summary.balances.reduce((acc, item) => acc + item.netYen, 0)).toBe(0);

    const aBal = summary.balances.find((item) => item.member.id === 'a')!;
    const bBal = summary.balances.find((item) => item.member.id === 'b')!;
    expect(aBal.paidYen).toBe(20000);
    expect(aBal.owedYen).toBe(10000);
    expect(aBal.repaidInYen).toBe(5400);
    expect(aBal.netYen).toBe(4600);
    expect(bBal.repaidOutYen).toBe(5400);
    expect(bBal.netYen).toBe(-4600);

    expect(summary.transfers).toHaveLength(1);
    expect(summary.transfers[0].from.id).toBe('b');
    expect(summary.transfers[0].to.id).toBe('a');
    expect(summary.transfers[0].displayAmountYen).toBe(4600);

    // レートを 5.0円 に変更すると NT$500 = ¥2,500 になり、残額が ¥4,500 へ自動再計算される
    const updatedRate = calculateSettlement({ ...session, exchangeRate: 5.0 });
    expect(updatedRate.totalExpenseYen).toBe(20000);
    expect(updatedRate.totalRepaymentYen).toBe(5500);
    expect(updatedRate.transfers[0].displayAmountYen).toBe(4500);
    expect(updatedRate.balances.reduce((acc, item) => acc + item.netYen, 0)).toBe(0);

    // 共有テキストに事前精算のサマリと内訳が含まれる
    const shareText = buildShareText({ ...session, exchangeRate: 5.0 }, updatedRate);
    expect(shareText).toContain('立て替え合計: ¥20,000（1件）');
    expect(shareText).toContain('事前精算済み: ¥5,500（2件）');
    expect(shareText).toContain('▼ 事前精算');
    expect(shareText).toContain('・花子 → 太郎: ¥3,000（航空券先払い）');
    expect(shareText).toContain('・花子 → 太郎: NT$500（¥2,500）');

    // 過剰に事前精算した（¥12,000）場合は逆方向の返金ルートが計算される
    const overpaid = calculateSettlement(
      createBaseSession({
        members: [a, b],
        expenses: [
          {
            id: 'e1',
            title: '航空券',
            amountYen: 20000,
            payerId: a.id,
            participantIds: [a.id, b.id],
            memo: '',
            createdAt: 100
          },
          {
            id: 'r-over',
            kind: 'repayment',
            title: '事前精算',
            amountYen: 12000,
            payerId: b.id,
            participantIds: [a.id],
            memo: '',
            createdAt: 200
          }
        ]
      })
    );
    expect(overpaid.transfers).toHaveLength(1);
    expect(overpaid.transfers[0].from.id).toBe('a');
    expect(overpaid.transfers[0].to.id).toBe('b');
    expect(overpaid.transfers[0].displayAmountYen).toBe(2000);
    expect(overpaid.balances.reduce((acc, item) => acc + item.netYen, 0)).toBe(0);
  });

  it('buildShareText: 削除済み・重複メンバーを除いた有効対象人数を表示する', () => {
    const a: Member = { id: 'a', name: '太郎' };
    const b: Member = { id: 'b', name: '花子' };
    const session = createBaseSession({
      title: 'テスト旅行',
      members: [a, b],
      foreignCurrency: 'TWD',
      exchangeRate: 5,
      expenses: [
        {
          id: 'e1',
          title: '夕食',
          amountYen: 4000,
          payerId: a.id,
          participantIds: [a.id, b.id, b.id, 'removed-member'],
          memo: '',
          createdAt: 100
        },
        {
          id: 'e2',
          title: '夜市',
          amountYen: 1000,
          currency: 'TWD',
          originalAmount: 200,
          payerId: b.id,
          participantIds: [a.id, 'removed-member'],
          memo: '',
          createdAt: 200
        }
      ]
    });

    const summary = calculateSettlement(session);
    const text = buildShareText(session, summary);
    expect(text).toContain('・夕食: ¥4,000（太郎が立替 / 対象2人）');
    expect(text).toContain('・夜市: NT$200（¥1,000 / 花子が立替 / 対象1人）');
  });

  it('parseExchangeRateInput / parseYenAmountInput / parseForeignAmountInput: 桁数上限を厳密に検証する', () => {
    // 為替レート: 整数部4桁・小数部2桁上限
    expect(parseExchangeRateInput('4.8')).toEqual({ ok: true, value: 4.8 });
    expect(parseExchangeRateInput('0.01')).toEqual({ ok: true, value: 0.01 });
    expect(parseExchangeRateInput('9999')).toEqual({ ok: true, value: 9999 });
    expect(parseExchangeRateInput('9999.99')).toEqual({ ok: true, value: 9999.99 });
    expect(parseExchangeRateInput('0004.50')).toEqual({ ok: true, value: 4.5 });

    expect(parseExchangeRateInput('0').ok).toBe(false);
    expect(parseExchangeRateInput('-1').ok).toBe(false);
    expect(parseExchangeRateInput('0.001').ok).toBe(false);
    expect(parseExchangeRateInput('4.856').ok).toBe(false);
    expect(parseExchangeRateInput('10000').ok).toBe(false);
    expect(parseExchangeRateInput('10000.01').ok).toBe(false);
    expect(parseExchangeRateInput('1e3').ok).toBe(false);

    expect(normalizeExchangeRate(4.856)).toBe(4.86);
    expect(normalizeExchangeRate(10000)).toBe(9999.99);
    expect(normalizeExchangeRate(0.001)).toBe(0);

    // 日本円金額: 整数部15桁上限（小数不可）
    expect(parseYenAmountInput('1')).toEqual({ ok: true, value: 1 });
    expect(parseYenAmountInput('999999999999999')).toEqual({
      ok: true,
      value: 999_999_999_999_999
    });
    expect(parseYenAmountInput('0').ok).toBe(false);
    expect(parseYenAmountInput('-100').ok).toBe(false);
    expect(parseYenAmountInput('100.5').ok).toBe(false);
    expect(parseYenAmountInput('1000000000000000').ok).toBe(false);
    expect(parseYenAmountInput('1e5').ok).toBe(false);

    // 外貨金額: 整数部15桁・小数部2桁上限
    expect(parseForeignAmountInput('0.01', 'NT$')).toEqual({ ok: true, value: 0.01 });
    expect(parseForeignAmountInput('600.25', 'NT$')).toEqual({ ok: true, value: 600.25 });
    expect(parseForeignAmountInput('999999999999999', 'NT$')).toEqual({
      ok: true,
      value: 999_999_999_999_999
    });
    expect(parseForeignAmountInput('999999999999999.99', 'NT$').ok).toBe(true);
    expect(parseForeignAmountInput('0', 'NT$').ok).toBe(false);
    expect(parseForeignAmountInput('-10', 'NT$').ok).toBe(false);
    expect(parseForeignAmountInput('100.123', 'NT$').ok).toBe(false);
    expect(parseForeignAmountInput('1000000000000000', 'NT$').ok).toBe(false);
    expect(parseForeignAmountInput('1000000000000000.01', 'NT$').ok).toBe(false);
    expect(parseForeignAmountInput('1e10', 'NT$').ok).toBe(false);
  });
});
