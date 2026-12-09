import type { SessionRepository } from '../data/sessionRepository';
import {
  buildExportFilename,
  buildExportJson,
  parseImportText,
  prepareImportSessions
} from '../data/sessionTransfer';
import type { SplitSession } from '../model/types';
import { openConfirmDialog } from './dialogs';
import { showToast } from './dom';

/** セッション一覧（または単一セッション）を JSON ファイルとしてダウンロードする */
export function exportSessionsToFile(sessions: SplitSession[], filenameBase: string): void {
  if (sessions.length === 0) {
    showToast('エクスポートできるセッションがありません');
    return;
  }
  const json = buildExportJson(sessions);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = buildExportFilename(filenameBase);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(
    sessions.length === 1
      ? 'セッションをエクスポートしました'
      : `${sessions.length}件のセッションをエクスポートしました`
  );
}

/**
 * ファイル選択 → 検証 → 確認ダイアログ → 取り込みまでを行う。
 * 既存セッションと ID が重なるものは上書きせず、コピーとして追加する。
 * 取り込み後に onImported（再描画・画面遷移など）を呼ぶ。
 */
export function openImportFilePicker(options: {
  repository: SessionRepository;
  onImported?: (addedCount: number) => void;
}): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;

    let text: string;
    try {
      text = await file.text();
    } catch {
      showToast('ファイルを読み込めませんでした');
      return;
    }

    const result = parseImportText(text);
    if (!result.ok) {
      showToast(result.error);
      return;
    }

    const existingIds = new Set(options.repository.loadSessions().map((s) => s.id));
    const prepared = prepareImportSessions(result.sessions, existingIds);
    const copyCount = prepared.filter((s, i) => s.id !== result.sessions[i].id).length;
    const titles = prepared.slice(0, 3).map((s) => `「${s.title}」`).join('');
    const skippedNote =
      result.skippedCount > 0 ? `（読み込めない${result.skippedCount}件は除外します）` : '';
    const copyNote =
      copyCount > 0 ? `うち${copyCount}件は既存と重なるためコピーとして追加します。` : '';

    openConfirmDialog({
      title: 'セッションを取り込みますか？',
      message:
        `${prepared.length}件のセッション${titles}${prepared.length > 3 ? ' ほか' : ''}` +
        `を取り込みます。${copyNote}${skippedNote}`,
      confirmLabel: '取り込む',
      onConfirm: () => {
        for (const session of prepared) {
          options.repository.upsertSession(session);
        }
        showToast(`${prepared.length}件のセッションを取り込みました`);
        options.onImported?.(prepared.length);
      }
    });
  });
  document.body.appendChild(input);
  input.click();
}
