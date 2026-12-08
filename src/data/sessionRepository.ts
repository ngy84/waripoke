import {
  getEffectiveExchangeRate,
  getForeignCurrencySpec,
  isForeignCurrencyCode,
  isRepaymentExpense,
  normalizeExchangeRate,
  normalizeForeignAmount,
  type Expense,
  type ExpenseKind,
  type ForeignCurrencyCode,
  type Member,
  roundingUnitFromStep,
  type SplitSession
} from '../model/types';

const STORAGE_KEY = 'waripoke_sessions_v1';

interface PersistedRoot {
  version: number;
  sessions: PersistedSession[];
}

export interface PersistedSession {
  id: string;
  title: string;
  roundingStep?: number;
  isArchived?: boolean;
  createdAt?: number;
  updatedAt?: number;
  sharedId?: string;
  foreignCurrency?: ForeignCurrencyCode | null;
  exchangeRate?: number | null;
  members?: Array<{ id?: unknown; name?: unknown }>;
  expenses?: Array<{
    id?: unknown;
    kind?: unknown;
    title?: unknown;
    amountYen?: unknown;
    currency?: unknown;
    originalAmount?: unknown;
    payerId?: unknown;
    participantIds?: unknown;
    memo?: unknown;
    createdAt?: unknown;
  }>;
  settledTransferKeys?: unknown;
}

export type SessionMutationEvent =
  | { type: 'upsert'; session: SplitSession }
  | { type: 'delete'; sessionId: string };

export type SessionMutationListener = (event: SessionMutationEvent) => void;

export function serializeSession(s: SplitSession): PersistedSession {
  const persisted: PersistedSession = {
    id: s.id,
    title: s.title,
    roundingStep: s.roundingUnit,
    isArchived: s.isArchived,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    members: s.members.map((m) => ({ id: m.id, name: m.name })),
    expenses: s.expenses.map((e) => {
      const base: NonNullable<PersistedSession['expenses']>[number] = {
        id: e.id,
        title: e.title,
        amountYen: Math.trunc(e.amountYen),
        payerId: e.payerId,
        participantIds: [...e.participantIds],
        memo: e.memo,
        createdAt: e.createdAt
      };
      if (isRepaymentExpense(e)) {
        base.kind = 'repayment' satisfies ExpenseKind;
      }
      if (
        isForeignCurrencyCode(e.currency) &&
        typeof e.originalAmount === 'number' &&
        Number.isFinite(e.originalAmount) &&
        e.originalAmount > 0
      ) {
        base.currency = e.currency;
        base.originalAmount = normalizeForeignAmount(e.originalAmount);
      }
      return base;
    }),
    settledTransferKeys: [...s.settledTransferKeys]
  };
  if (typeof s.sharedId === 'string' && s.sharedId.length > 0) {
    persisted.sharedId = s.sharedId;
  }
  if (s.foreignCurrency) {
    const rate = getEffectiveExchangeRate(s);
    persisted.foreignCurrency = s.foreignCurrency;
    if (rate !== undefined) {
      persisted.exchangeRate = normalizeExchangeRate(rate);
    }
  }
  return persisted;
}

export function parseSession(raw: unknown): SplitSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as PersistedSession;
  if (typeof obj.id !== 'string' || typeof obj.title !== 'string') return null;

  const now = Date.now();
  const members: Member[] = Array.isArray(obj.members)
    ? obj.members
        .filter(
          (m): m is { id: string; name: string } =>
            Boolean(m) && typeof m.id === 'string' && typeof m.name === 'string'
        )
        .map((m) => ({ id: m.id, name: m.name }))
    : [];

  const expenses: Expense[] = Array.isArray(obj.expenses)
    ? obj.expenses
        .filter(
          (e): e is Required<Pick<Expense, 'id' | 'title' | 'amountYen' | 'payerId'>> &
            Partial<Expense> =>
            Boolean(e) &&
            typeof e.id === 'string' &&
            typeof e.title === 'string' &&
            typeof e.amountYen === 'number' &&
            Number.isFinite(e.amountYen) &&
            typeof e.payerId === 'string'
        )
        .map((e) => {
          const parsedExpense: Expense = {
            id: e.id,
            title: e.title,
            amountYen: Math.trunc(e.amountYen),
            payerId: e.payerId,
            participantIds: Array.isArray(e.participantIds)
              ? e.participantIds.filter((p): p is string => typeof p === 'string')
              : [],
            memo: typeof e.memo === 'string' ? e.memo : '',
            createdAt: typeof e.createdAt === 'number' ? e.createdAt : now
          };
          if (e.kind === 'repayment') {
            parsedExpense.kind = 'repayment';
          }
          if (
            isForeignCurrencyCode(e.currency) &&
            typeof e.originalAmount === 'number' &&
            Number.isFinite(e.originalAmount) &&
            e.originalAmount > 0
          ) {
            parsedExpense.currency = e.currency;
            parsedExpense.originalAmount = normalizeForeignAmount(e.originalAmount);
          }
          return parsedExpense;
        })
    : [];

  const settledTransferKeys = Array.isArray(obj.settledTransferKeys)
    ? obj.settledTransferKeys.filter((k): k is string => typeof k === 'string')
    : [];

  const result: SplitSession = {
    id: obj.id,
    title: obj.title,
    members,
    expenses,
    roundingUnit: roundingUnitFromStep(
      typeof obj.roundingStep === 'number' ? obj.roundingStep : 1
    ),
    settledTransferKeys,
    isArchived: Boolean(obj.isArchived),
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : now
  };
  if (typeof obj.sharedId === 'string' && obj.sharedId.length > 0) {
    result.sharedId = obj.sharedId;
  }
  if (isForeignCurrencyCode(obj.foreignCurrency)) {
    result.foreignCurrency = obj.foreignCurrency;
    const rawRate = obj.exchangeRate;
    result.exchangeRate =
      typeof rawRate === 'number' && Number.isFinite(rawRate) && rawRate > 0
        ? normalizeExchangeRate(rawRate)
        : getForeignCurrencySpec(obj.foreignCurrency).defaultRateToJpy;
  }
  return result;
}

export class SessionRepository {
  private readonly storage: Storage;
  private readonly mutationListeners = new Set<SessionMutationListener>();

  constructor(storage: Storage = window.localStorage) {
    this.storage = storage;
  }

  onMutation(listener: SessionMutationListener): () => void {
    this.mutationListeners.add(listener);
    return () => {
      this.mutationListeners.delete(listener);
    };
  }

  loadSessions(): SplitSession[] {
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw || raw.trim().length === 0) return [];
      const parsed = JSON.parse(raw) as Partial<PersistedRoot>;
      const list = Array.isArray(parsed.sessions) ? parsed.sessions : [];
      const result: SplitSession[] = [];
      for (const item of list) {
        const session = parseSession(item);
        if (session) result.push(session);
      }
      return result.sort((a, b) => b.updatedAt - a.updatedAt);
    } catch {
      return [];
    }
  }

  getSession(sessionId: string): SplitSession | undefined {
    return this.loadSessions().find((s) => s.id === sessionId);
  }

  getSessionBySharedId(sharedId: string): SplitSession | undefined {
    return this.loadSessions().find((s) => s.sharedId === sharedId);
  }

  /**
   * 共有セッションの最新スナップショットをローカル一覧へブックマーク保存／更新する。
   * 既存エントリがあればそのローカル ID を維持し、内容に変化がなければ無駄な同期通知を抑止する。
   */
  syncSharedBookmark(sharedSession: SplitSession): SplitSession {
    const shareId = sharedSession.sharedId;
    if (!shareId) return sharedSession;

    const current = this.loadSessions();
    const idx = current.findIndex((s) => s.sharedId === shareId);
    const localId = idx >= 0 ? current[idx].id : `shared_${shareId}`;
    const next: SplitSession = {
      ...sharedSession,
      id: localId,
      sharedId: shareId
    };

    if (idx >= 0) {
      const prevSerialized = JSON.stringify(serializeSession(current[idx]));
      const nextSerialized = JSON.stringify(serializeSession(next));
      if (prevSerialized === nextSerialized) {
        return current[idx];
      }
      current[idx] = next;
    } else {
      current.unshift(next);
    }

    this.saveAll(current);
    this.emitMutation({ type: 'upsert', session: next });
    return next;
  }

  upsertSession(session: SplitSession): SplitSession {
    const current = this.loadSessions();
    const updated: SplitSession = {
      ...session,
      updatedAt: Date.now()
    };
    const idx = current.findIndex((s) => s.id === updated.id);
    if (idx >= 0) {
      current[idx] = updated;
    } else {
      current.unshift(updated);
    }
    this.saveAll(current);
    this.emitMutation({ type: 'upsert', session: updated });
    return updated;
  }

  deleteSession(sessionId: string): void {
    const current = this.loadSessions().filter((s) => s.id !== sessionId);
    this.saveAll(current);
    this.emitMutation({ type: 'delete', sessionId });
  }

  /**
   * クラウド同期結果などをローカルキャッシュへ一括反映する（onMutation は発火しない）
   */
  replaceAllSessions(sessions: SplitSession[]): void {
    const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
    this.saveAll(sorted);
  }

  /**
   * 端末ローカルのセッション一覧を消去する（共有端末でのログアウト時等に使用）
   */
  clearLocalSessions(): void {
    this.saveAll([]);
  }

  private emitMutation(event: SessionMutationEvent): void {
    for (const listener of this.mutationListeners) {
      listener(event);
    }
  }

  private saveAll(sessions: SplitSession[]): void {
    const root: PersistedRoot = {
      version: 1,
      sessions: sessions.map((s) => serializeSession(s))
    };
    this.storage.setItem(STORAGE_KEY, JSON.stringify(root));
  }
}
