export type RoundingUnit = 1 | 10 | 100;

export type ExpenseKind = 'expense' | 'repayment';

export type CurrencyCode = 'JPY' | 'TWD';
export type ForeignCurrencyCode = Exclude<CurrencyCode, 'JPY'>;

export interface ForeignCurrencySpec {
  readonly code: ForeignCurrencyCode;
  readonly name: string;
  readonly symbol: string;
  readonly defaultRateToJpy: number;
  readonly sampleAmount: string;
}

export const FOREIGN_CURRENCIES: readonly ForeignCurrencySpec[] = [
  {
    code: 'TWD',
    name: '台湾ドル',
    symbol: 'NT$',
    defaultRateToJpy: 4.8,
    sampleAmount: '600'
  }
] as const;

const FOREIGN_CURRENCY_MAP: Readonly<Record<ForeignCurrencyCode, ForeignCurrencySpec>> = {
  TWD: FOREIGN_CURRENCIES[0]
};

export function isForeignCurrencyCode(value: unknown): value is ForeignCurrencyCode {
  return typeof value === 'string' && value in FOREIGN_CURRENCY_MAP;
}

export function getForeignCurrencySpec(code: ForeignCurrencyCode): ForeignCurrencySpec {
  return FOREIGN_CURRENCY_MAP[code];
}

export const MAX_EXCHANGE_RATE_INT_DIGITS = 4;
export const MAX_EXCHANGE_RATE_DEC_DIGITS = 2;
export const MAX_EXCHANGE_RATE = 9999.99;

export const MAX_AMOUNT_INT_DIGITS = 15;
export const MAX_AMOUNT_DEC_DIGITS = 2;
export const MAX_AMOUNT_YEN = 999_999_999_999_999;

export type NumericInputParseResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

type DecimalValidationResult =
  | { ok: true; value: number }
  | { ok: false; reason: 'empty' | 'format' | 'int-digits' | 'dec-digits' | 'non-positive' };

function validatePositiveDecimalInput(
  raw: string,
  maxIntDigits: number,
  maxDecDigits: number
): DecimalValidationResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'empty' };
  }

  const pattern = maxDecDigits > 0 ? /^\d+(\.\d+)?$/ : /^\d+$/;
  if (!pattern.test(trimmed)) {
    return { ok: false, reason: 'format' };
  }

  const [rawInt, decPart = ''] = trimmed.split('.');
  const intPart = rawInt.replace(/^0+(?=\d)/, '');

  if (intPart.length > maxIntDigits) {
    return { ok: false, reason: 'int-digits' };
  }
  if (decPart.length > maxDecDigits) {
    return { ok: false, reason: 'dec-digits' };
  }

  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false, reason: 'non-positive' };
  }

  return { ok: true, value };
}

export function parseExchangeRateInput(raw: string): NumericInputParseResult {
  const checked = validatePositiveDecimalInput(
    raw,
    MAX_EXCHANGE_RATE_INT_DIGITS,
    MAX_EXCHANGE_RATE_DEC_DIGITS
  );
  if (!checked.ok) {
    if (checked.reason === 'int-digits' || checked.reason === 'dec-digits') {
      return {
        ok: false,
        error: `為替レートは整数部${MAX_EXCHANGE_RATE_INT_DIGITS}桁・小数部${MAX_EXCHANGE_RATE_DEC_DIGITS}桁以内で入力してください`
      };
    }
    return {
      ok: false,
      error: `0より大きい為替レートを入力してください（整数部${MAX_EXCHANGE_RATE_INT_DIGITS}桁・小数部${MAX_EXCHANGE_RATE_DEC_DIGITS}桁以内）`
    };
  }
  const normalized = normalizeExchangeRate(checked.value);
  if (normalized <= 0) {
    return {
      ok: false,
      error: `0より大きい為替レートを入力してください（整数部${MAX_EXCHANGE_RATE_INT_DIGITS}桁・小数部${MAX_EXCHANGE_RATE_DEC_DIGITS}桁以内）`
    };
  }
  return { ok: true, value: normalized };
}

export function parseYenAmountInput(raw: string): NumericInputParseResult {
  const checked = validatePositiveDecimalInput(raw, MAX_AMOUNT_INT_DIGITS, 0);
  if (!checked.ok) {
    if (checked.reason === 'int-digits') {
      return {
        ok: false,
        error: `金額は整数部${MAX_AMOUNT_INT_DIGITS}桁以内で入力してください`
      };
    }
    return {
      ok: false,
      error: `1円以上の整数を入力してください（整数部${MAX_AMOUNT_INT_DIGITS}桁以内）`
    };
  }
  const value = Math.trunc(checked.value);
  if (value <= 0 || value > MAX_AMOUNT_YEN) {
    return {
      ok: false,
      error: `金額は整数部${MAX_AMOUNT_INT_DIGITS}桁以内で入力してください`
    };
  }
  return { ok: true, value };
}

export function parseForeignAmountInput(
  raw: string,
  currencySymbol?: string
): NumericInputParseResult {
  const checked = validatePositiveDecimalInput(
    raw,
    MAX_AMOUNT_INT_DIGITS,
    MAX_AMOUNT_DEC_DIGITS
  );
  if (!checked.ok) {
    if (checked.reason === 'int-digits' || checked.reason === 'dec-digits') {
      return {
        ok: false,
        error: `金額は整数部${MAX_AMOUNT_INT_DIGITS}桁・小数部${MAX_AMOUNT_DEC_DIGITS}桁以内で入力してください`
      };
    }
    const label = currencySymbol ? `（${currencySymbol}）` : '';
    return {
      ok: false,
      error: `0より大きい金額${label}を入力してください（整数部${MAX_AMOUNT_INT_DIGITS}桁・小数部${MAX_AMOUNT_DEC_DIGITS}桁以内）`
    };
  }
  const normalized = normalizeForeignAmount(checked.value);
  if (normalized <= 0) {
    const label = currencySymbol ? `（${currencySymbol}）` : '';
    return {
      ok: false,
      error: `0より大きい金額${label}を入力してください`
    };
  }
  return { ok: true, value: Math.min(normalized, MAX_AMOUNT_YEN) };
}

export function normalizeForeignAmount(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (amount * 100 <= Number.MAX_SAFE_INTEGER) {
    return Math.round(amount * 100) / 100;
  }
  return amount;
}

export function normalizeExchangeRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const rounded = Math.round(rate * 100) / 100;
  return Math.min(rounded, MAX_EXCHANGE_RATE);
}

export function convertForeignToYen(originalAmount: number, rateToJpy: number): number {
  if (!Number.isFinite(originalAmount) || originalAmount <= 0) return 0;
  if (!Number.isFinite(rateToJpy) || rateToJpy <= 0) return 0;
  const converted = Math.round(originalAmount * rateToJpy);
  if (!Number.isFinite(converted)) return Number.MAX_SAFE_INTEGER;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, converted));
}

export function isForeignExpense(expense: Pick<Expense, 'currency' | 'originalAmount'>): boolean {
  return (
    isForeignCurrencyCode(expense.currency) &&
    typeof expense.originalAmount === 'number' &&
    Number.isFinite(expense.originalAmount) &&
    expense.originalAmount > 0
  );
}

export function isRepaymentExpense(expense: Pick<Expense, 'kind'>): boolean {
  return expense.kind === 'repayment';
}

/**
 * セッションの最新為替レートを踏まえた立て替え記録の日本円換算額を返す。
 * 外貨記録はセッションに一致する外貨設定とレートがあれば動的再計算し、なければ保存済みの amountYen を返す。
 */
export function resolveExpenseAmountYen(
  expense: Expense,
  session?: Pick<SplitSession, 'foreignCurrency' | 'exchangeRate'>
): number {
  if (
    isForeignCurrencyCode(expense.currency) &&
    typeof expense.originalAmount === 'number' &&
    Number.isFinite(expense.originalAmount) &&
    expense.originalAmount > 0
  ) {
    if (
      session &&
      session.foreignCurrency === expense.currency &&
      typeof session.exchangeRate === 'number' &&
      Number.isFinite(session.exchangeRate) &&
      session.exchangeRate > 0
    ) {
      return convertForeignToYen(expense.originalAmount, session.exchangeRate);
    }
  }
  return Math.trunc(expense.amountYen);
}

/**
 * セッションの為替レート変更時に、外貨記録の amountYen も最新レートへ同期更新した配列を返す。
 */
export function recalculateExpensesForRate(
  expenses: readonly Expense[],
  foreignCurrency: ForeignCurrencyCode | undefined,
  exchangeRate: number | undefined
): Expense[] {
  if (!foreignCurrency || typeof exchangeRate !== 'number' || exchangeRate <= 0) {
    return [...expenses];
  }
  return expenses.map((expense) => {
    if (
      expense.currency === foreignCurrency &&
      typeof expense.originalAmount === 'number' &&
      Number.isFinite(expense.originalAmount) &&
      expense.originalAmount > 0
    ) {
      return {
        ...expense,
        amountYen: convertForeignToYen(expense.originalAmount, exchangeRate)
      };
    }
    return expense;
  });
}

export function getEffectiveExchangeRate(
  session: Pick<SplitSession, 'foreignCurrency' | 'exchangeRate'>
): number | undefined {
  if (!session.foreignCurrency) return undefined;
  if (
    typeof session.exchangeRate === 'number' &&
    Number.isFinite(session.exchangeRate) &&
    session.exchangeRate > 0
  ) {
    return session.exchangeRate;
  }
  return getForeignCurrencySpec(session.foreignCurrency).defaultRateToJpy;
}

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
  /** 記録種別（未指定または 'expense' は通常の立て替え、'repayment' は事前部分精算） */
  kind?: ExpenseKind;
  title: string;
  amountYen: number;
  /** 入力時の通貨コード（未指定または 'JPY' は日本円） */
  currency?: CurrencyCode;
  /** 外貨で入力した場合の元金額（currency が外貨のときに保持） */
  originalAmount?: number;
  /** 立て替えた人（repayment の場合は送金した人） */
  payerId: string;
  /** 対象メンバー（repayment の場合は受取人1名） */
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
  /** セッションで併用する外貨コード（未設定時は日本円のみ） */
  foreignCurrency?: ForeignCurrencyCode;
  /** 外貨 1 単位あたりの日本円換算レート（例: 4.8 なら 1 NT$ = 4.8 円） */
  exchangeRate?: number;
}

export interface MemberBalance {
  member: Member;
  paidYen: number;
  owedYen: number;
  /** 事前部分精算で送金した合計（円換算） */
  repaidOutYen: number;
  /** 事前部分精算で受け取った合計（円換算） */
  repaidInYen: number;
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
  /** 事前部分精算の合計（円換算） */
  totalRepaymentYen: number;
  roundingUnit: RoundingUnit;
}

export function getSessionTotalAmountYen(session: SplitSession): number {
  return session.expenses.reduce(
    (sum, expense) =>
      isRepaymentExpense(expense) ? sum : sum + resolveExpenseAmountYen(expense, session),
    0
  );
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
