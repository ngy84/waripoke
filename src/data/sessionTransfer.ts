import { generateId, type SplitSession } from '../model/types';
import { parseSession, serializeSession, type PersistedSession } from './sessionRepository';

/**
 * エクスポート / インポート用ファイル形式。
 * sessions は localStorage 保存形式（serializeSession）そのもので、
 * インポート時は parseSession で検証・正規化してから取り込む。
 */
export interface WariPokeExportFile {
  app: 'waripoke';
  kind: 'session-backup';
  version: 1;
  exportedAt: string;
  sessions: PersistedSession[];
}

export function buildExportFile(
  sessions: SplitSession[],
  exportedAt: Date = new Date()
): WariPokeExportFile {
  return {
    app: 'waripoke',
    kind: 'session-backup',
    version: 1,
    exportedAt: exportedAt.toISOString(),
    sessions: sessions.map((s) => serializeSession(s))
  };
}

export function buildExportJson(
  sessions: SplitSession[],
  exportedAt: Date = new Date()
): string {
  return JSON.stringify(buildExportFile(sessions, exportedAt), null, 2);
}

export type ImportParseResult =
  | { ok: true; sessions: SplitSession[]; skippedCount: number }
  | { ok: false; error: string };

/**
 * インポートファイルのテキストを検証してセッション一覧へ変換する。
 * 正式なエクスポート形式のほか、セッション配列そのもの・
 * localStorage 形式（{ version, sessions }）・単一セッションも受け付ける。
 * 壊れたエントリはクラッシュさせずに読み飛ばし、skippedCount で返す。
 */
export function parseImportText(text: string): ImportParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSONファイルとして読み込めませんでした' };
  }

  let rawSessions: unknown[];
  if (Array.isArray(parsed)) {
    rawSessions = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if ('app' in obj && obj.app !== 'waripoke') {
      return { ok: false, error: 'ワリポケのエクスポートファイルではありません' };
    }
    if (Array.isArray(obj.sessions)) {
      rawSessions = obj.sessions;
    } else if (typeof obj.id === 'string' && typeof obj.title === 'string') {
      rawSessions = [obj];
    } else {
      return { ok: false, error: 'セッション情報が見つかりませんでした' };
    }
  } else {
    return { ok: false, error: 'セッション情報が見つかりませんでした' };
  }

  const sessions: SplitSession[] = [];
  let skippedCount = 0;
  for (const raw of rawSessions) {
    const session = parseSession(raw);
    if (session) {
      sessions.push(session);
    } else {
      skippedCount += 1;
    }
  }

  if (sessions.length === 0) {
    return { ok: false, error: '取り込めるセッションがありませんでした' };
  }
  return { ok: true, sessions, skippedCount };
}

/**
 * 取り込み先と ID が重なるセッションを、上書きせずコピーとして取り込むための整形。
 * - 既存 ID と重なる場合は新しい ID を振り、タイトル末尾に「（インポート）」を付ける
 * - コピー側は共有ブックマークと紐づけないよう sharedId を外す
 *   （元データ側の sharedId はそのまま保持される）
 * - ファイル内での ID 重複も同様にコピー扱いにする
 */
export function prepareImportSessions(
  imported: SplitSession[],
  existingIds: ReadonlySet<string>,
  createId: () => string = generateId
): SplitSession[] {
  const seen = new Set<string>(existingIds);
  return imported.map((session) => {
    if (!seen.has(session.id)) {
      seen.add(session.id);
      return session;
    }
    const copy: SplitSession = {
      ...session,
      id: createId(),
      title: `${session.title}（インポート）`
    };
    delete copy.sharedId;
    seen.add(copy.id);
    return copy;
  });
}

export function buildExportFilename(
  base: string,
  date: Date = new Date()
): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `${base}-${stamp}.json`;
}
