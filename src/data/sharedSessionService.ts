import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe
} from 'firebase/firestore';
import {
  generateId,
  getEffectiveExchangeRate,
  getForeignCurrencySpec,
  isForeignCurrencyCode,
  isRepaymentExpense,
  normalizeExchangeRate,
  normalizeForeignAmount,
  recalculateExpensesForRate,
  roundingUnitFromStep,
  type CurrencyCode,
  type Expense,
  type ExpenseKind,
  type ForeignCurrencyCode,
  type Member,
  type RoundingUnit,
  type SplitSession
} from '../model/types';
import { getFirebaseServices } from './firebaseClient';

const FIRESTORE_BATCH_LIMIT = 450;

export interface PersistedSharedMeta {
  id: string;
  title: string;
  roundingStep: number;
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
  members: Array<{ id: string; name: string }>;
  settledTransferKeys: string[];
  foreignCurrency: ForeignCurrencyCode | null;
  exchangeRate: number | null;
  shareVersion: number;
}

export interface PersistedSharedExpense {
  id: string;
  kind?: ExpenseKind;
  title: string;
  amountYen: number;
  currency?: CurrencyCode;
  originalAmount?: number;
  payerId: string;
  participantIds: string[];
  memo: string;
  createdAt: number;
}

export function generateShareId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return generateId().replace(/-/g, '');
}

export function buildShareUrl(shareId: string, baseHref?: string): string {
  const href =
    baseHref ??
    (typeof window !== 'undefined' ? window.location.href : 'https://example.com/');
  const url = new URL(href);
  url.search = '';
  url.hash = `#/shared/${encodeURIComponent(shareId)}`;
  return url.toString();
}

export function serializeSharedExpense(e: Expense): PersistedSharedExpense {
  const result: PersistedSharedExpense = {
    id: e.id,
    title: e.title,
    amountYen: Math.trunc(e.amountYen),
    payerId: e.payerId,
    participantIds: [...e.participantIds],
    memo: e.memo,
    createdAt: e.createdAt
  };
  if (isRepaymentExpense(e)) {
    result.kind = 'repayment';
  }
  if (
    isForeignCurrencyCode(e.currency) &&
    typeof e.originalAmount === 'number' &&
    Number.isFinite(e.originalAmount) &&
    e.originalAmount > 0
  ) {
    result.currency = e.currency;
    result.originalAmount = normalizeForeignAmount(e.originalAmount);
  }
  return result;
}

export function parseSharedExpense(id: string, raw: unknown): Expense | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.title !== 'string' ||
    typeof obj.amountYen !== 'number' ||
    !Number.isFinite(obj.amountYen) ||
    obj.amountYen <= 0 ||
    typeof obj.payerId !== 'string'
  ) {
    return null;
  }

  const parsed: Expense = {
    id: typeof obj.id === 'string' && obj.id.length > 0 ? obj.id : id,
    title: obj.title,
    amountYen: Math.trunc(obj.amountYen),
    payerId: obj.payerId,
    participantIds: Array.isArray(obj.participantIds)
      ? obj.participantIds.filter((p): p is string => typeof p === 'string')
      : [],
    memo: typeof obj.memo === 'string' ? obj.memo : '',
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now()
  };
  if (obj.kind === 'repayment') {
    parsed.kind = 'repayment';
  }
  if (
    isForeignCurrencyCode(obj.currency) &&
    typeof obj.originalAmount === 'number' &&
    Number.isFinite(obj.originalAmount) &&
    obj.originalAmount > 0
  ) {
    parsed.currency = obj.currency;
    parsed.originalAmount = normalizeForeignAmount(obj.originalAmount);
  }
  return parsed;
}

export function composeSharedSession(
  shareId: string,
  metaRaw: unknown,
  expenses: Expense[]
): SplitSession | null {
  if (!metaRaw || typeof metaRaw !== 'object') return null;
  const obj = metaRaw as Record<string, unknown>;
  if (typeof obj.title !== 'string') return null;

  const now = Date.now();
  const members: Member[] = Array.isArray(obj.members)
    ? obj.members
        .filter(
          (m): m is { id: string; name: string } =>
            Boolean(m) &&
            typeof (m as { id?: unknown }).id === 'string' &&
            typeof (m as { name?: unknown }).name === 'string'
        )
        .map((m) => ({ id: m.id, name: m.name }))
    : [];

  const settledTransferKeys = Array.isArray(obj.settledTransferKeys)
    ? obj.settledTransferKeys.filter((k): k is string => typeof k === 'string')
    : [];

  const composed: SplitSession = {
    id: `shared_${shareId}`,
    sharedId: shareId,
    title: obj.title,
    members,
    expenses: [...expenses].sort((a, b) => b.createdAt - a.createdAt),
    roundingUnit: roundingUnitFromStep(
      typeof obj.roundingStep === 'number' ? obj.roundingStep : 1
    ),
    settledTransferKeys,
    isArchived: Boolean(obj.isArchived),
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : now
  };
  if (isForeignCurrencyCode(obj.foreignCurrency)) {
    composed.foreignCurrency = obj.foreignCurrency;
    const rawRate = obj.exchangeRate;
    composed.exchangeRate =
      typeof rawRate === 'number' && Number.isFinite(rawRate) && rawRate > 0
        ? normalizeExchangeRate(rawRate)
        : getForeignCurrencySpec(obj.foreignCurrency).defaultRateToJpy;
  }
  return composed;
}

export function formatSharedError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  if (code === 'permission-denied' || code === 'firestore/permission-denied') {
    return '共有セッションへのアクセス権限がありません。Firebase コンソールで最新の firestore.rules を公開してください';
  }
  if (code === 'unavailable' || code === 'firestore/unavailable') {
    return 'オフラインのため共有セッションに接続できませんでした';
  }
  return '共有セッションの同期中にエラーが発生しました';
}

export async function publishSessionAsShared(session: SplitSession): Promise<string> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase 設定が未完了のため共有リンクを作成できません');
  }

  const shareId = session.sharedId || generateShareId();
  const now = Date.now();
  const metaRef = doc(services.db, 'sharedSessions', shareId);
  const effectiveRate = getEffectiveExchangeRate(session);
  const meta: PersistedSharedMeta = {
    id: shareId,
    title: session.title,
    roundingStep: session.roundingUnit,
    isArchived: session.isArchived,
    createdAt: session.createdAt,
    updatedAt: now,
    members: session.members.map((m) => ({ id: m.id, name: m.name })),
    settledTransferKeys: [...session.settledTransferKeys],
    foreignCurrency: session.foreignCurrency ?? null,
    exchangeRate:
      session.foreignCurrency && effectiveRate !== undefined
        ? normalizeExchangeRate(effectiveRate)
        : null,
    shareVersion: 1
  };

  // 親ドキュメントを先に作成（サブコレクションの書き込みも含めてチャンクで安全に実行）
  if (session.expenses.length === 0) {
    await setDoc(metaRef, meta);
    return shareId;
  }

  for (let i = 0; i < session.expenses.length; i += FIRESTORE_BATCH_LIMIT) {
    const chunk = session.expenses.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(services.db);
    if (i === 0) {
      batch.set(metaRef, meta);
    }
    for (const expense of chunk) {
      const expRef = doc(services.db, 'sharedSessions', shareId, 'expenses', expense.id);
      batch.set(expRef, serializeSharedExpense(expense));
    }
    await batch.commit();
  }

  return shareId;
}

export function subscribeSharedSession(
  shareId: string,
  callbacks: {
    onSession: (session: SplitSession) => void;
    onNotFound: () => void;
    onError: (message: string) => void;
  }
): Unsubscribe {
  const services = getFirebaseServices();
  if (!services) {
    callbacks.onError('Firebase 設定が未完了のため共有セッションを開けません');
    return () => {};
  }

  let metaLoaded = false;
  let expensesLoaded = false;
  let latestMeta: unknown = null;
  let latestExpenses: Expense[] = [];

  const emitIfReady = () => {
    if (!metaLoaded || !expensesLoaded) return;
    if (!latestMeta) {
      callbacks.onNotFound();
      return;
    }
    const composed = composeSharedSession(shareId, latestMeta, latestExpenses);
    if (!composed) {
      callbacks.onNotFound();
      return;
    }
    callbacks.onSession(composed);
  };

  const metaRef = doc(services.db, 'sharedSessions', shareId);
  const expensesRef = collection(services.db, 'sharedSessions', shareId, 'expenses');

  const unsubMeta = onSnapshot(
    metaRef,
    (snap) => {
      metaLoaded = true;
      if (!snap.exists()) {
        latestMeta = null;
        callbacks.onNotFound();
        return;
      }
      latestMeta = snap.data();
      emitIfReady();
    },
    (err) => {
      callbacks.onError(formatSharedError(err));
    }
  );

  const unsubExpenses = onSnapshot(
    expensesRef,
    (snap) => {
      expensesLoaded = true;
      const list: Expense[] = [];
      snap.forEach((docSnap) => {
        const parsed = parseSharedExpense(docSnap.id, docSnap.data());
        if (parsed) list.push(parsed);
      });
      latestExpenses = list;
      emitIfReady();
    },
    (err) => {
      callbacks.onError(formatSharedError(err));
    }
  );

  return () => {
    unsubMeta();
    unsubExpenses();
  };
}

export interface SharedMetaPatch {
  title?: string;
  members?: Member[];
  roundingUnit?: RoundingUnit;
  settledTransferKeys?: string[];
  isArchived?: boolean;
  /** 明示的に null を渡すと外貨設定を解除する */
  foreignCurrency?: ForeignCurrencyCode | null;
  /** 明示的に null を渡すと為替レートを解除する */
  exchangeRate?: number | null;
}

/**
 * 編集中に他メンバーが行った変更（メンバー追加・名前変更・使用中メンバー追加）を失わないよう
 * 開いた時点・編集結果・最新の 3 つをマージする純粋ヘルパー。
 */
export function mergeEditedMembers(
  initialMembers: readonly Member[],
  editedMembers: readonly Member[],
  latestMembers: readonly Member[],
  latestExpenses: readonly Expense[] = []
): Member[] {
  const initialMap = new Map(initialMembers.map((m) => [m.id, m]));
  const latestMap = new Map(latestMembers.map((m) => [m.id, m]));
  const editedIds = new Set(editedMembers.map((m) => m.id));

  // 自分が編集している間に他の人が名前変更したメンバーについて、自分が名前を触っていなければ最新名を採用
  const merged: Member[] = editedMembers.map((member) => {
    const initial = initialMap.get(member.id);
    const latest = latestMap.get(member.id);
    if (
      initial &&
      latest &&
      member.name === initial.name &&
      latest.name !== initial.name
    ) {
      return { id: member.id, name: latest.name };
    }
    return { id: member.id, name: member.name };
  });

  // 最新の記録で使われているメンバー ID を収集（編集中に他人が記録追加したメンバーの誤削除を防ぐ）
  const usedInLatestExpenses = new Set<string>();
  for (const exp of latestExpenses) {
    usedInLatestExpenses.add(exp.payerId);
    for (const pid of exp.participantIds) {
      usedInLatestExpenses.add(pid);
    }
  }

  // 編集中に他人が新しく追加したメンバー、または最新記録で参照されるようになったメンバーを保持
  for (const latest of latestMembers) {
    if (editedIds.has(latest.id)) continue;
    if (!initialMap.has(latest.id) || usedInLatestExpenses.has(latest.id)) {
      merged.push({ id: latest.id, name: latest.name });
    }
  }

  return merged;
}

/**
 * Firestore の updateDoc 向け部分更新ペイロードを構築する（undefined を一切含めない）。
 */
export function buildSharedMetaPatch(
  patch: SharedMetaPatch,
  now = Date.now()
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    updatedAt: now
  };
  if (patch.title !== undefined) {
    payload.title = patch.title;
  }
  if (patch.members !== undefined) {
    payload.members = patch.members.map((m) => ({ id: m.id, name: m.name }));
  }
  if (patch.roundingUnit !== undefined) {
    payload.roundingStep = patch.roundingUnit;
  }
  if (patch.settledTransferKeys !== undefined) {
    payload.settledTransferKeys = [...patch.settledTransferKeys];
  }
  if (patch.isArchived !== undefined) {
    payload.isArchived = patch.isArchived;
  }
  if (patch.foreignCurrency !== undefined) {
    if (patch.foreignCurrency === null) {
      payload.foreignCurrency = null;
      payload.exchangeRate = null;
    } else {
      payload.foreignCurrency = patch.foreignCurrency;
      if (
        typeof patch.exchangeRate === 'number' &&
        Number.isFinite(patch.exchangeRate) &&
        patch.exchangeRate > 0
      ) {
        payload.exchangeRate = normalizeExchangeRate(patch.exchangeRate);
      } else if (patch.exchangeRate === null) {
        payload.exchangeRate = null;
      }
    }
  } else if (patch.exchangeRate !== undefined) {
    if (
      typeof patch.exchangeRate === 'number' &&
      Number.isFinite(patch.exchangeRate) &&
      patch.exchangeRate > 0
    ) {
      payload.exchangeRate = normalizeExchangeRate(patch.exchangeRate);
    } else if (patch.exchangeRate === null) {
      payload.exchangeRate = null;
    }
  }
  return payload;
}

/**
 * 為替レート更新時に Firestore 側の amountYen を更新する必要がある外貨記録だけを抽出する。
 */
export function collectRecalculatedForeignExpenses(
  expenses: readonly Expense[],
  foreignCurrency: ForeignCurrencyCode | undefined,
  exchangeRate: number | undefined
): Expense[] {
  if (!foreignCurrency || typeof exchangeRate !== 'number' || exchangeRate <= 0) {
    return [];
  }
  const recalculated = recalculateExpensesForRate(
    expenses,
    foreignCurrency,
    exchangeRate
  );
  const changed: Expense[] = [];
  for (let i = 0; i < expenses.length; i++) {
    const prev = expenses[i];
    const next = recalculated[i];
    if (
      prev.currency === foreignCurrency &&
      Math.trunc(prev.amountYen) !== Math.trunc(next.amountYen)
    ) {
      changed.push(next);
    }
  }
  return changed;
}

export async function updateSharedSessionMeta(
  shareId: string,
  patch: SharedMetaPatch,
  expensesToSync: readonly Expense[] = []
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase 設定が未完了です');
  }

  const metaRef = doc(services.db, 'sharedSessions', shareId);
  const metaPatch = buildSharedMetaPatch(patch);

  if (expensesToSync.length === 0) {
    await updateDoc(metaRef, metaPatch);
    return;
  }

  // 親メタの更新と外貨記録の円換算額更新をチャンクバッチで反映（1チャンク最大450件）
  const chunkSize = FIRESTORE_BATCH_LIMIT - 1;
  for (let i = 0; i < expensesToSync.length; i += chunkSize) {
    const chunk = expensesToSync.slice(i, i + chunkSize);
    const batch = writeBatch(services.db);
    if (i === 0) {
      batch.update(metaRef, metaPatch);
    }
    for (const expense of chunk) {
      const expRef = doc(services.db, 'sharedSessions', shareId, 'expenses', expense.id);
      batch.update(expRef, { amountYen: Math.trunc(expense.amountYen) });
    }
    await batch.commit();
  }
}

export async function toggleSharedTransferSettled(
  shareId: string,
  transferKey: string,
  settled: boolean
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase 設定が未完了です');
  }

  const metaRef = doc(services.db, 'sharedSessions', shareId);
  await updateDoc(metaRef, {
    settledTransferKeys: settled
      ? arrayUnion(transferKey)
      : arrayRemove(transferKey),
    updatedAt: Date.now()
  });
}

export async function upsertSharedExpense(
  shareId: string,
  expense: Expense
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase 設定が未完了です');
  }

  const batch = writeBatch(services.db);
  const expRef = doc(services.db, 'sharedSessions', shareId, 'expenses', expense.id);
  const metaRef = doc(services.db, 'sharedSessions', shareId);
  batch.set(expRef, serializeSharedExpense(expense));
  batch.update(metaRef, { updatedAt: Date.now() });
  await batch.commit();
}

export async function deleteSharedExpense(
  shareId: string,
  expenseId: string
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase 設定が未完了です');
  }

  const batch = writeBatch(services.db);
  const expRef = doc(services.db, 'sharedSessions', shareId, 'expenses', expenseId);
  const metaRef = doc(services.db, 'sharedSessions', shareId);
  batch.delete(expRef);
  batch.update(metaRef, { updatedAt: Date.now() });
  await batch.commit();
}

export async function touchSharedSession(shareId: string): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;
  await updateDoc(doc(services.db, 'sharedSessions', shareId), {
    updatedAt: Date.now()
  });
}
