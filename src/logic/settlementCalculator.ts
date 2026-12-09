import {
  type ForeignCurrencyCode,
  getEffectiveExchangeRate,
  getForeignCurrencySpec,
  getTransferKey,
  isForeignCurrencyCode,
  isRepaymentExpense,
  resolveExpenseAmountYen,
  type Member,
  type MemberBalance,
  type RoundingUnit,
  roundingUnitLabel,
  type SettlementSummary,
  type SettlementTransfer,
  type SplitSession
} from '../model/types';

interface MutableParty {
  member: Member;
  amount: number;
}

const yenFormatter = new Intl.NumberFormat('ja-JP');
const foreignAmountFormatter = new Intl.NumberFormat('ja-JP', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
});
const rateFormatter = new Intl.NumberFormat('ja-JP', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 4
});

export function calculateSettlement(session: SplitSession): SettlementSummary {
  const memberMap = new Map<string, Member>();
  const paidMap = new Map<string, number>();
  const owedMap = new Map<string, number>();
  const repaidOutMap = new Map<string, number>();
  const repaidInMap = new Map<string, number>();

  for (const member of session.members) {
    memberMap.set(member.id, member);
    paidMap.set(member.id, 0);
    owedMap.set(member.id, 0);
    repaidOutMap.set(member.id, 0);
    repaidInMap.set(member.id, 0);
  }

  let totalExpense = 0;
  let totalRepayment = 0;

  for (const expense of session.expenses) {
    const amountYen = resolveExpenseAmountYen(expense, session);
    if (amountYen <= 0) continue;
    if (!memberMap.has(expense.payerId)) continue;

    if (isRepaymentExpense(expense)) {
      const recipientId = expense.participantIds.find(
        (id) => memberMap.has(id) && id !== expense.payerId
      );
      if (!recipientId) continue;

      totalRepayment += amountYen;
      repaidOutMap.set(
        expense.payerId,
        (repaidOutMap.get(expense.payerId) ?? 0) + amountYen
      );
      repaidInMap.set(recipientId, (repaidInMap.get(recipientId) ?? 0) + amountYen);
      continue;
    }

    const validParticipants = Array.from(new Set(expense.participantIds)).filter((id) =>
      memberMap.has(id)
    );
    if (validParticipants.length === 0) continue;

    totalExpense += amountYen;
    paidMap.set(expense.payerId, (paidMap.get(expense.payerId) ?? 0) + amountYen);

    const count = validParticipants.length;
    const baseShare = Math.trunc(amountYen / count);
    const remainder = amountYen % count;

    // 端数が出た場合、決定論的かつ偏りにくく配分（対象メンバーのID順で先頭remainder人に+1円）
    const orderedForRemainder = [...validParticipants].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    for (let index = 0; index < orderedForRemainder.length; index++) {
      const memberId = orderedForRemainder[index];
      const share = baseShare + (index < remainder ? 1 : 0);
      owedMap.set(memberId, (owedMap.get(memberId) ?? 0) + share);
    }
  }

  const balances: MemberBalance[] = session.members.map((member) => {
    const paidYen = paidMap.get(member.id) ?? 0;
    const owedYen = owedMap.get(member.id) ?? 0;
    const repaidOutYen = repaidOutMap.get(member.id) ?? 0;
    const repaidInYen = repaidInMap.get(member.id) ?? 0;
    return {
      member,
      paidYen,
      owedYen,
      repaidOutYen,
      repaidInYen,
      netYen: paidYen - owedYen + (repaidOutYen - repaidInYen)
    };
  });

  const debtors: MutableParty[] = balances
    .filter((b) => b.netYen < 0)
    .map((b) => ({ member: b.member, amount: -b.netYen }))
    .sort((a, b) => b.amount - a.amount);

  const creditors: MutableParty[] = balances
    .filter((b) => b.netYen > 0)
    .map((b) => ({ member: b.member, amount: b.netYen }))
    .sort((a, b) => b.amount - a.amount);

  const transfers: SettlementTransfer[] = [];
  let dIdx = 0;
  let cIdx = 0;

  while (dIdx < debtors.length && cIdx < creditors.length) {
    const debtor = debtors[dIdx];
    const creditor = creditors[cIdx];
    const transferAmount = Math.min(debtor.amount, creditor.amount);

    if (transferAmount > 0) {
      const rounded = roundAmount(transferAmount, session.roundingUnit);
      if (rounded > 0) {
        transfers.push({
          from: debtor.member,
          to: creditor.member,
          rawAmountYen: transferAmount,
          displayAmountYen: rounded,
          key: getTransferKey(debtor.member.id, creditor.member.id, rounded)
        });
      }
      debtor.amount -= transferAmount;
      creditor.amount -= transferAmount;
    }

    if (debtor.amount === 0) dIdx++;
    if (creditor.amount === 0) cIdx++;
  }

  return {
    balances,
    transfers,
    totalExpenseYen: totalExpense,
    totalRepaymentYen: totalRepayment,
    roundingUnit: session.roundingUnit
  };
}

export function roundAmount(amountYen: number, unit: RoundingUnit): number {
  const amount = Math.trunc(amountYen);
  if (amount <= 0) return 0;
  if (unit === 1) return amount;
  const rounded = Math.floor((amount + unit / 2) / unit) * unit;
  return rounded === 0 ? unit : rounded;
}

export function formatYen(amountYen: number): string {
  return `¥${yenFormatter.format(Math.trunc(amountYen))}`;
}

export function formatForeignAmount(
  amount: number,
  currencyCode: ForeignCurrencyCode
): string {
  const spec = getForeignCurrencySpec(currencyCode);
  return `${spec.symbol}${foreignAmountFormatter.format(amount)}`;
}

export function formatExchangeRate(rate: number): string {
  return rateFormatter.format(rate);
}

export function formatRateLabel(
  currencyCode: ForeignCurrencyCode,
  rate: number
): string {
  const spec = getForeignCurrencySpec(currencyCode);
  return `1 ${spec.symbol} = ${formatExchangeRate(rate)}円`;
}

export function buildShareText(
  session: SplitSession,
  summary: SettlementSummary
): string {
  const memberMap = new Map(session.members.map((m) => [m.id, m]));
  const normalExpenses = session.expenses.filter((e) => !isRepaymentExpense(e));
  const repayments = session.expenses.filter((e) => {
    if (!isRepaymentExpense(e)) return false;
    if (!memberMap.has(e.payerId)) return false;
    if (resolveExpenseAmountYen(e, session) <= 0) return false;
    return e.participantIds.some((id) => memberMap.has(id) && id !== e.payerId);
  });

  const lines: string[] = [];
  lines.push('【ワリポケ 精算まとめ】');
  lines.push(`■ ${session.title}`);
  lines.push(
    `メンバー(${session.members.length}人): ${session.members.map((m) => m.name).join('・')}`
  );
  lines.push(
    `立て替え合計: ${formatYen(summary.totalExpenseYen)}（${normalExpenses.length}件）`
  );
  if (repayments.length > 0 && summary.totalRepaymentYen > 0) {
    lines.push(
      `事前精算済み: ${formatYen(summary.totalRepaymentYen)}（${repayments.length}件）`
    );
  }
  const effectiveRate = getEffectiveExchangeRate(session);
  if (session.foreignCurrency && effectiveRate !== undefined) {
    lines.push(`為替レート: ${formatRateLabel(session.foreignCurrency, effectiveRate)}`);
  }
  if (summary.roundingUnit !== 1) {
    lines.push(`端数丸め: ${roundingUnitLabel(summary.roundingUnit)}単位`);
  }
  lines.push('');

  const settledSet = new Set(session.settledTransferKeys);

  if (summary.transfers.length === 0) {
    lines.push('精算の必要はありません！');
  } else {
    lines.push('▼ 精算方法');
    for (const t of summary.transfers) {
      const doneMark = settledSet.has(t.key) ? '[済] ' : '';
      const rawNote =
        t.rawAmountYen !== t.displayAmountYen
          ? `（調整前 ${formatYen(t.rawAmountYen)}）`
          : '';
      lines.push(
        `${doneMark}${t.from.name} → ${t.to.name} : ${formatYen(t.displayAmountYen)}${rawNote}`
      );
    }
  }

  if (normalExpenses.length > 0) {
    lines.push('');
    lines.push('▼ 内訳');
    const sortedExpenses = [...normalExpenses].sort(
      (a, b) => a.createdAt - b.createdAt
    );
    for (const e of sortedExpenses) {
      const payer = memberMap.get(e.payerId)?.name ?? '不明';
      const resolvedYen = resolveExpenseAmountYen(e, session);
      const validParticipantCount = Array.from(new Set(e.participantIds)).filter((id) =>
        memberMap.has(id)
      ).length;
      if (
        isForeignCurrencyCode(e.currency) &&
        typeof e.originalAmount === 'number' &&
        e.originalAmount > 0
      ) {
        lines.push(
          `・${e.title}: ${formatForeignAmount(e.originalAmount, e.currency)}（${formatYen(resolvedYen)} / ${payer}が立替 / 対象${validParticipantCount}人）`
        );
      } else {
        lines.push(
          `・${e.title}: ${formatYen(resolvedYen)}（${payer}が立替 / 対象${validParticipantCount}人）`
        );
      }
    }
  }

  if (repayments.length > 0) {
    lines.push('');
    lines.push('▼ 事前精算');
    const sortedRepayments = [...repayments].sort(
      (a, b) => a.createdAt - b.createdAt
    );
    for (const r of sortedRepayments) {
      const fromName = memberMap.get(r.payerId)?.name ?? '不明';
      const toId = r.participantIds.find((id) => memberMap.has(id) && id !== r.payerId);
      const toName = (toId ? memberMap.get(toId)?.name : undefined) ?? '不明';
      const resolvedYen = resolveExpenseAmountYen(r, session);
      const customLabel =
        r.title.trim().length > 0 && r.title.trim() !== '事前精算'
          ? r.title.trim()
          : '';
      if (
        isForeignCurrencyCode(r.currency) &&
        typeof r.originalAmount === 'number' &&
        r.originalAmount > 0
      ) {
        const note = customLabel
          ? `（${formatYen(resolvedYen)} / ${customLabel}）`
          : `（${formatYen(resolvedYen)}）`;
        lines.push(
          `・${fromName} → ${toName}: ${formatForeignAmount(r.originalAmount, r.currency)}${note}`
        );
      } else {
        const note = customLabel ? `（${customLabel}）` : '';
        lines.push(`・${fromName} → ${toName}: ${formatYen(resolvedYen)}${note}`);
      }
    }
  }

  return lines.join('\n').trimEnd();
}
