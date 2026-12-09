import { describe, expect, it } from 'vitest';
import type { SplitSession } from '../model/types';
import {
  buildExportFile,
  buildExportJson,
  parseImportText,
  prepareImportSessions
} from './sessionTransfer';

function createSession(overrides: Partial<SplitSession> = {}): SplitSession {
  return {
    id: 's1',
    title: '台湾旅行',
    members: [
      { id: 'm1', name: '太郎' },
      { id: 'm2', name: '花子' }
    ],
    expenses: [
      {
        id: 'e1',
        title: '夜市',
        amountYen: 4800,
        currency: 'TWD',
        originalAmount: 1000,
        payerId: 'm1',
        participantIds: ['m1', 'm2'],
        memo: '',
        createdAt: 1000
      }
    ],
    roundingUnit: 10,
    settledTransferKeys: [],
    isArchived: false,
    createdAt: 1000,
    updatedAt: 2000,
    foreignCurrency: 'TWD',
    exchangeRate: 4.8,
    ...overrides
  };
}

describe('sessionTransfer', () => {
  it('エクスポート→インポートでセッションが往復一致する', () => {
    const session = createSession();
    const json = buildExportJson([session], new Date('2026-12-09T00:00:00.000Z'));
    const file = JSON.parse(json) as ReturnType<typeof buildExportFile>;
    expect(file.app).toBe('waripoke');
    expect(file.version).toBe(1);

    const result = parseImportText(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skippedCount).toBe(0);
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0].title).toBe('台湾旅行');
    expect(result.sessions[0].expenses[0].originalAmount).toBe(1000);
    expect(result.sessions[0].foreignCurrency).toBe('TWD');
  });

  it('壊れたJSON・他アプリのファイル・空データをはじく', () => {
    expect(parseImportText('{not json').ok).toBe(false);
    expect(parseImportText(JSON.stringify({ app: 'other', sessions: [] })).ok).toBe(false);
    expect(parseImportText(JSON.stringify({ app: 'waripoke', sessions: [] })).ok).toBe(false);
    expect(parseImportText(JSON.stringify({ hello: 'world' })).ok).toBe(false);
  });

  it('壊れたエントリだけを読み飛ばして件数を返す', () => {
    const good = buildExportFile([createSession()]).sessions[0];
    const text = JSON.stringify({ app: 'waripoke', sessions: [good, { id: 123 }, null] });
    const result = parseImportText(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sessions).toHaveLength(1);
    expect(result.skippedCount).toBe(2);
  });

  it('localStorage形式と単一セッション形式も受け付ける', () => {
    const persisted = buildExportFile([createSession()]).sessions[0];
    const rootResult = parseImportText(
      JSON.stringify({ version: 1, sessions: [persisted] })
    );
    expect(rootResult.ok).toBe(true);

    const singleResult = parseImportText(JSON.stringify(persisted));
    expect(singleResult.ok).toBe(true);
    if (singleResult.ok) expect(singleResult.sessions).toHaveLength(1);
  });

  it('IDが重なるセッションは新しいIDのコピーになり sharedId が外れる', () => {
    const imported = createSession({ sharedId: 'share1234567890abcdef' });
    let counter = 0;
    const prepared = prepareImportSessions([imported], new Set(['s1']), () => `new-${++counter}`);
    expect(prepared).toHaveLength(1);
    expect(prepared[0].id).toBe('new-1');
    expect(prepared[0].title).toBe('台湾旅行（インポート）');
    expect(prepared[0].sharedId).toBeUndefined();
  });

  it('IDが重ならなければそのまま取り込む', () => {
    const imported = createSession({ sharedId: 'share1234567890abcdef' });
    const prepared = prepareImportSessions([imported], new Set(['other']));
    expect(prepared[0].id).toBe('s1');
    expect(prepared[0].title).toBe('台湾旅行');
    expect(prepared[0].sharedId).toBe('share1234567890abcdef');
  });

  it('ファイル内でのID重複も2件目以降がコピーになる', () => {
    const a = createSession();
    const b = createSession({ title: '飲み会' });
    let counter = 0;
    const prepared = prepareImportSessions([a, b], new Set(), () => `dup-${++counter}`);
    expect(prepared[0].id).toBe('s1');
    expect(prepared[1].id).toBe('dup-1');
    expect(prepared[1].title).toBe('飲み会（インポート）');
  });
});
