export type RoundingUnit = 1 | 10 | 100;

export interface RoundingOption {
  readonly step: RoundingUnit;
  readonly label: string;
}

export const ROUNDING_OPTIONS: readonly RoundingOption[] = [
  { step: 1, label: '1円' },
  { step: 10, label: '10円' },
  { step: 100, label: '100円' }
] as const;

export function roundingUnitFromStep(step: number): RoundingUnit {
  if (step === 10) return 10;
  if (step === 100) return 100;
  return 1;
}

export function roundingUnitLabel(unit: RoundingUnit): string {
  switch (unit) {
    case 10:
      return '10円';
    case 100:
      return '100円';
    default:
      return '1円';
  }
}

export interface Member {
  id: string;
  name: string;
}

export interface Expense {
  id: string;
  title: string;
  amountYen: number;
  payerId: string;
  participantIds: string[];
  memo: string;
  createdAt: number;
}

export interface SplitSession {
  id: string;
  title: string;
  members: Member[];
  expenses: Expense[];
  roundingUnit: RoundingUnit;
  settledTransferKeys: string[];
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
  /** 招待 URL による共有セッション ID（未共有の個人セッションでは未定義） */
  sharedId?: string;
}

export interface MemberBalance {
  member: Member;
  paidYen: number;
  owedYen: number;
  netYen: number;
}

export interface SettlementTransfer {
  from: Member;
  to: Member;
  rawAmountYen: number;
  displayAmountYen: number;
  key: string;
}

export interface SettlementSummary {
  balances: MemberBalance[];
  transfers: SettlementTransfer[];
  totalExpenseYen: number;
  roundingUnit: RoundingUnit;
}

export function getSessionTotalAmountYen(session: SplitSession): number {
  return session.expenses.reduce((sum, expense) => sum + expense.amountYen, 0);
}

export function getTransferKey(
  fromId: string,
  toId: string,
  displayAmountYen: number
): string {
  return `${fromId}->${toId}:${displayAmountYen}`;
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // 非 HTTPS のローカルネットワーク検証等でのフォールバック UUID v4
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
