import type { SessionRepository } from '../data/sessionRepository';
import {
  collectRecalculatedForeignExpenses,
  deleteSharedExpense,
  formatSharedError,
  mergeEditedMembers,
  subscribeSharedSession,
  toggleSharedTransferSettled,
  updateSharedSessionMeta,
  upsertSharedExpense,
  type SharedMetaPatch
} from '../data/sharedSessionService';
import {
  buildShareText,
  calculateSettlement,
  formatForeignAmount,
  formatRateLabel,
  formatYen
} from '../logic/settlementCalculator';
import {
  generateId,
  getEffectiveExchangeRate,
  isForeignCurrencyCode,
  isForeignExpense,
  isRepaymentExpense,
  normalizeForeignAmount,
  recalculateExpensesForRate,
  resolveExpenseAmountYen,
  roundingUnitLabel,
  type CurrencyCode,
  type Expense,
  type ExpenseKind,
  type SplitSession
} from '../model/types';
import {
  openConfirmDialog,
  openExchangeRateDialog,
  openExpenseEditorDialog,
  openHelpDialog,
  openRoundingPickerDialog,
  openSessionEditorDialog,
  openShareSessionDialog,
  type RepaymentPrefill
} from './dialogs';
import { amountSizeClass, el, openPopupMenu, showToast } from './dom';
import { createIcon } from './icons';
import { exportSessionsToFile, openImportFilePicker } from './transferActions';

export interface SessionDetailViewOptions {
  root: HTMLElement;
  repository: SessionRepository;
  sessionId?: string;
  sharedId?: string;
  onBack: () => void;
  onNavigateShared: (shareId: string) => void;
}

export interface SessionDetailViewHandle {
  refresh: () => void;
  dispose: () => void;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function renderSessionDetailView(
  options: SessionDetailViewOptions
): SessionDetailViewHandle {
  const { root, repository, sessionId, sharedId, onBack, onNavigateShared } = options;

  const isSharedMode = Boolean(sharedId);
  let disposed = false;
  let unsubscribeShared: (() => void) | null = null;
  let activeTab: 'expenses' | 'settlement' = 'expenses';
  let lastUsedPayerId: string | undefined;
  let lastUsedCurrency: CurrencyCode | undefined;

  let session: SplitSession | null = null;
  let loadState: 'ready' | 'loading' | 'not-found' | 'error' = 'ready';
  let loadErrorMessage = '';

  if (sharedId) {
    const cached = repository.getSessionBySharedId(sharedId);
    if (cached) {
      session = cached;
      loadState = 'ready';
    } else {
      loadState = 'loading';
    }
  } else if (sessionId) {
    const loaded = repository.getSession(sessionId);
    if (!loaded) {
      showToast('セッションが見つかりませんでした');
      onBack();
      return { refresh: () => {}, dispose: () => {} };
    }
    session = loaded;
    loadState = 'ready';
  } else {
    onBack();
    return { refresh: () => {}, dispose: () => {} };
  }

  const renderPlaceholder = (title: string, desc: string, iconName: 'cloud' | 'cloudOff') => {
    const stickyHeader = el('div', { className: 'detail-header-sticky' }, [
      el('header', { className: 'detail-toolbar' }, [
        el(
          'button',
          {
            className: 'btn btn-icon-bordered',
            attrs: { type: 'button', 'aria-label': '一覧へ戻る' },
            onClick: onBack
          },
          [createIcon('arrowLeft', 17)]
        ),
        el('div', { className: 'detail-title-wrap' }, [
          el('h1', { className: 'detail-title', text: '共有セッション' })
        ])
      ])
    ]);

    const main = el('main', { className: 'empty-state empty-state-page' }, [
      el('div', { className: 'empty-icon-box' }, [createIcon(iconName, 24)]),
      el('h2', { className: 'empty-title', text: title }),
      el('p', { className: 'empty-sub', text: desc }),
      loadState !== 'loading'
        ? el('button', {
            className: 'btn btn-primary btn-md shared-state-back-btn',
            text: '一覧へ戻る',
            attrs: { type: 'button' },
            onClick: onBack
          })
        : null
    ]);

    root.replaceChildren(el('div', { className: 'app-shell' }, [stickyHeader, main]));
  };

  const getLatestSession = (): SplitSession | null => {
    if (sharedId) return session;
    if (sessionId) {
      const latest = repository.getSession(sessionId);
      if (latest) {
        session = latest;
      }
    }
    return session;
  };

  const persistMeta = (
    next: SplitSession,
    sharedPatch: SharedMetaPatch,
    expensesToSync: readonly Expense[] = []
  ) => {
    if (sharedId) {
      const optimistic: SplitSession = {
        ...next,
        sharedId,
        updatedAt: Date.now()
      };
      session = optimistic;
      repository.syncSharedBookmark(optimistic);
      render();
      void updateSharedSessionMeta(sharedId, sharedPatch, expensesToSync).catch((err) => {
        showToast(formatSharedError(err));
      });
    } else {
      session = repository.upsertSession(next);
      render();
    }
  };

  const persistToggleSettled = (transferKey: string) => {
    const latest = getLatestSession();
    if (!latest) return;
    const nextSet = new Set(latest.settledTransferKeys);
    const settled = !nextSet.has(transferKey);
    if (settled) {
      nextSet.add(transferKey);
    } else {
      nextSet.delete(transferKey);
    }
    const next: SplitSession = {
      ...latest,
      settledTransferKeys: Array.from(nextSet),
      updatedAt: Date.now()
    };

    if (sharedId) {
      session = { ...next, sharedId };
      repository.syncSharedBookmark(session);
      render();
      void toggleSharedTransferSettled(sharedId, transferKey, settled).catch((err) => {
        showToast(formatSharedError(err));
      });
    } else {
      session = repository.upsertSession(next);
      render();
    }
  };

  const persistUpsertExpense = (expense: Expense, isEdit: boolean) => {
    const latest = getLatestSession();
    if (!latest) return;
    const updatedExpenses = isEdit
      ? latest.expenses.map((item) => (item.id === expense.id ? expense : item))
      : [...latest.expenses, expense];
    const next: SplitSession = {
      ...latest,
      expenses: updatedExpenses,
      updatedAt: Date.now()
    };

    if (sharedId) {
      session = { ...next, sharedId };
      repository.syncSharedBookmark(session);
      render();
      void upsertSharedExpense(sharedId, expense).catch((err) => {
        showToast(formatSharedError(err));
      });
    } else {
      session = repository.upsertSession(next);
      render();
    }
  };

  const persistDeleteExpense = (target: Expense) => {
    const latest = getLatestSession();
    if (!latest) return;
    const next: SplitSession = {
      ...latest,
      expenses: latest.expenses.filter((item) => item.id !== target.id),
      updatedAt: Date.now()
    };

    if (sharedId) {
      session = { ...next, sharedId };
      repository.syncSharedBookmark(session);
      render();
      void deleteSharedExpense(sharedId, target.id).catch((err) => {
        showToast(formatSharedError(err));
      });
    } else {
      session = repository.upsertSession(next);
      render();
    }
  };

  const openSessionEditor = () => {
    const current = getLatestSession();
    if (!current) return;
    const initialMembers = current.members.map((m) => ({ ...m }));
    openSessionEditorDialog({
      existing: current,
      onSave: ({ title, members, roundingUnit, foreignCurrency, exchangeRate }) => {
        const latest = getLatestSession();
        if (!latest) return;

        const mergedMembers = mergeEditedMembers(
          initialMembers,
          members,
          latest.members,
          latest.expenses
        );

        const latestForeignCurrencies = new Set(
          latest.expenses
            .filter((e) => isForeignExpense(e) && e.currency)
            .map((e) => e.currency!)
        );
        let nextForeignCurrency = foreignCurrency;
        let nextExchangeRate = exchangeRate;
        if (
          latestForeignCurrencies.size > 0 &&
          (!nextForeignCurrency || !latestForeignCurrencies.has(nextForeignCurrency))
        ) {
          nextForeignCurrency = latest.foreignCurrency;
          nextExchangeRate = getEffectiveExchangeRate(latest);
          showToast('外貨記録が追加されたため通貨設定を維持しました');
        }

        const expensesToSync = collectRecalculatedForeignExpenses(
          latest.expenses,
          nextForeignCurrency,
          nextExchangeRate
        );
        const next: SplitSession = {
          ...latest,
          title,
          members: mergedMembers,
          roundingUnit,
          expenses: recalculateExpensesForRate(
            latest.expenses,
            nextForeignCurrency,
            nextExchangeRate
          )
        };
        if (nextForeignCurrency && nextExchangeRate !== undefined) {
          next.foreignCurrency = nextForeignCurrency;
          next.exchangeRate = nextExchangeRate;
        } else {
          delete next.foreignCurrency;
          delete next.exchangeRate;
          lastUsedCurrency = undefined;
        }
        persistMeta(
          next,
          {
            title,
            members: mergedMembers,
            roundingUnit,
            foreignCurrency: nextForeignCurrency ?? null,
            exchangeRate:
              nextForeignCurrency && nextExchangeRate !== undefined
                ? nextExchangeRate
                : null
          },
          expensesToSync
        );
      }
    });
  };

  const openRateEditor = () => {
    const current = getLatestSession();
    if (!current || !current.foreignCurrency) return;
    const foreignCurrency = current.foreignCurrency;
    const currentRate = getEffectiveExchangeRate(current);
    if (!foreignCurrency || currentRate === undefined) return;

    const foreignExpenseCount = current.expenses.filter(
      (e) => isForeignExpense(e) && e.currency === foreignCurrency
    ).length;

    openExchangeRateDialog({
      foreignCurrency,
      currentRate,
      foreignExpenseCount,
      onSave: (newRate) => {
        const latest = getLatestSession();
        if (!latest || !latest.foreignCurrency) return;
        const activeForeignCurrency = latest.foreignCurrency;
        const expensesToSync = collectRecalculatedForeignExpenses(
          latest.expenses,
          activeForeignCurrency,
          newRate
        );
        persistMeta(
          {
            ...latest,
            exchangeRate: newRate,
            expenses: recalculateExpensesForRate(
              latest.expenses,
              activeForeignCurrency,
              newRate
            )
          },
          { exchangeRate: newRate },
          expensesToSync
        );
        showToast(
          `為替レートを ${formatRateLabel(activeForeignCurrency, newRate)} に更新しました`
        );
      }
    });
  };

  const openShareDialog = () => {
    const current = getLatestSession();
    if (!current) return;
    openShareSessionDialog({
      session: current,
      onPublished: (newShareId) => {
        const latest = getLatestSession() ?? current;
        const updated = repository.upsertSession({ ...latest, sharedId: newShareId });
        session = updated;
        onNavigateShared(newShareId);
      }
    });
  };

  const openAddExpenseDialog = (
    initialKind: ExpenseKind = 'expense',
    prefillRepayment?: RepaymentPrefill
  ) => {
    if (!session) return;
    const current = session;
    const effectiveRate = getEffectiveExchangeRate(current);
    openExpenseEditorDialog({
      members: current.members,
      defaultPayerId: lastUsedPayerId,
      foreignCurrency: current.foreignCurrency,
      exchangeRate: effectiveRate,
      defaultCurrency:
        lastUsedCurrency &&
        (lastUsedCurrency === 'JPY' || lastUsedCurrency === current.foreignCurrency)
          ? lastUsedCurrency
          : current.foreignCurrency ?? 'JPY',
      initialKind,
      prefillRepayment,
      onSave: (payload) => {
        const newExpense: Expense = {
          id: generateId(),
          ...(payload.kind === 'repayment' ? { kind: 'repayment' as const } : {}),
          title: payload.title,
          amountYen: payload.amountYen,
          payerId: payload.payerId,
          participantIds: payload.participantIds,
          memo: payload.memo,
          createdAt: Date.now(),
          ...(payload.currency &&
          payload.currency !== 'JPY' &&
          typeof payload.originalAmount === 'number'
            ? {
                currency: payload.currency,
                originalAmount: payload.originalAmount
              }
            : {})
        };
        if (payload.kind !== 'repayment') {
          lastUsedPayerId = payload.payerId;
          lastUsedCurrency = payload.currency ?? 'JPY';
        }
        persistUpsertExpense(newExpense, false);
        if (payload.kind === 'repayment') {
          showToast('事前精算を記録しました');
        }
      }
    });
  };

  const render = () => {
    if (disposed) return;

    if (loadState === 'loading') {
      renderPlaceholder(
        '共有セッションを読み込み中...',
        '最新の立て替え記録を取得しています',
        'cloud'
      );
      return;
    }

    if (loadState === 'not-found') {
      renderPlaceholder(
        '共有セッションが見つかりませんでした',
        '招待 URL が正しいか確認してください',
        'cloudOff'
      );
      return;
    }

    if (loadState === 'error' || !session) {
      renderPlaceholder(
        '共有セッションを開けませんでした',
        loadErrorMessage || '通信環境を確認して再度お試しください',
        'cloudOff'
      );
      return;
    }

    const current = session;
    const summary = calculateSettlement(current);
    const settledSet = new Set(current.settledTransferKeys);
    const settledCount = summary.transfers.filter((t) => settledSet.has(t.key)).length;
    const unsettledCount = summary.transfers.length - settledCount;

    const menuBtn = el(
      'button',
      {
        className: 'btn btn-text btn-icon',
        attrs: { type: 'button', 'aria-label': 'メニュー' },
        onClick: () => {
          openPopupMenu(menuBtn, [
            {
              label: isSharedMode ? '招待 URL を表示' : '共同編集・招待 URL を作成',
              onSelect: openShareDialog
            },
            {
              label: 'このセッションをエクスポート',
              onSelect: () => exportSessionsToFile([current], 'waripoke-session')
            },
            ...(!isSharedMode
              ? [
                  {
                    label: 'セッションをインポート',
                    onSelect: () =>
                      openImportFilePicker({ repository, onImported: () => onBack() })
                  }
                ]
              : []),
            {
              label: 'セッション名・メンバー編集',
              onSelect: openSessionEditor
            },
            ...(current.foreignCurrency
              ? [
                  {
                    label: '為替レートを変更',
                    onSelect: openRateEditor
                  }
                ]
              : []),
            {
              label: current.isArchived ? '進行中に戻す' : '完了（アーカイブ）にする',
              onSelect: () => {
                const latest = getLatestSession();
                if (!latest) return;
                const next = !latest.isArchived;
                persistMeta({ ...latest, isArchived: next }, { isArchived: next });
                showToast(next ? '完了（アーカイブ）にしました' : '進行中に戻しました');
              }
            },
            {
              label: isSharedMode ? '一覧から外す' : 'このセッションを削除',
              danger: true,
              onSelect: () => {
                openConfirmDialog({
                  title: isSharedMode
                    ? '一覧から外しますか？'
                    : 'セッションを削除しますか？',
                  message: isSharedMode
                    ? `「${current.title}」をこの一覧から外します。共有先のデータ自体は削除されないため、招待 URL から再度開くことができます。`
                    : `「${current.title}」と中の記録（${current.expenses.length}件）をすべて削除します。`,
                  confirmLabel: isSharedMode ? '一覧から外す' : '削除',
                  danger: true,
                  onConfirm: () => {
                    if (sharedId) {
                      const bookmark = repository.getSessionBySharedId(sharedId);
                      if (bookmark) {
                        repository.deleteSession(bookmark.id);
                      }
                    } else {
                      repository.deleteSession(current.id);
                    }
                    onBack();
                  }
                });
              }
            }
          ]);
        }
      },
      [createIcon('moreVertical', 18)]
    );

    const stickyHeader = el('div', { className: 'detail-header-sticky' }, [
      el('header', { className: 'detail-toolbar' }, [
        el(
          'button',
          {
            className: 'btn btn-icon-bordered',
            attrs: { type: 'button', 'aria-label': '一覧へ戻る' },
            onClick: onBack
          },
          [createIcon('arrowLeft', 17)]
        ),
        el('div', { className: 'detail-title-wrap' }, [
          el('h1', {
            className: 'detail-title',
            text: current.title,
            attrs: { title: current.title }
          })
        ]),
        el(
          'button',
          {
            className: isSharedMode
              ? 'btn btn-tonal btn-sm detail-toolbar-action'
              : 'btn btn-outlined btn-sm detail-toolbar-action',
            attrs: {
              type: 'button',
              'aria-label': isSharedMode ? '招待 URL を表示' : '共同編集リンクを作成',
              title: isSharedMode ? '招待 URL を表示' : '共同編集リンクを作成'
            },
            onClick: openShareDialog
          },
          [
            createIcon('link', 14),
            el('span', {
              className: 'detail-toolbar-action-label',
              text: isSharedMode ? '招待URL' : '共有'
            })
          ]
        ),
        el(
          'button',
          {
            className: 'btn btn-outlined btn-sm detail-toolbar-action',
            attrs: {
              type: 'button',
              'aria-label': 'メンバー編集',
              title: 'メンバー編集'
            },
            onClick: openSessionEditor
          },
          [
            createIcon('users', 14),
            el('span', { className: 'detail-toolbar-action-label', text: 'メンバー' })
          ]
        ),
        el(
          'button',
          {
            className: 'btn btn-text btn-icon',
            attrs: {
              type: 'button',
              'aria-label': '使い方を見る',
              title: '使い方を見る'
            },
            onClick: openHelpDialog
          },
          [createIcon('helpCircle', 18)]
        ),
        menuBtn
      ])
    ]);

    const progressLabel =
      summary.transfers.length === 0
        ? `記録 ${current.expenses.length}件`
        : unsettledCount === 0
          ? 'すべて精算済'
          : `精算 ${settledCount}/${summary.transfers.length}`;

    const effectiveRate = getEffectiveExchangeRate(current);
    let foreignSumOriginal = 0;
    let foreignSumYen = 0;
    const repaymentCount = current.expenses.filter((e) => isRepaymentExpense(e)).length;
    if (current.foreignCurrency) {
      for (const exp of current.expenses) {
        if (
          !isRepaymentExpense(exp) &&
          isForeignExpense(exp) &&
          exp.currency === current.foreignCurrency
        ) {
          foreignSumOriginal += exp.originalAmount ?? 0;
          foreignSumYen += resolveExpenseAmountYen(exp, current);
        }
      }
      foreignSumOriginal = normalizeForeignAmount(foreignSumOriginal);
    }

    const heroSubParts: string[] = [];
    if (current.foreignCurrency && foreignSumOriginal > 0) {
      heroSubParts.push(
        `うち ${formatForeignAmount(foreignSumOriginal, current.foreignCurrency)}（換算 ${formatYen(foreignSumYen)}）`
      );
    }
    if (repaymentCount > 0 && summary.totalRepaymentYen > 0) {
      heroSubParts.push(
        `事前精算 ${formatYen(summary.totalRepaymentYen)}（${repaymentCount}件）`
      );
    }

    const heroAmountText = formatYen(summary.totalExpenseYen);

    const heroSection = el('section', { className: 'detail-hero-wrap' }, [
      el('div', { className: 'detail-hero-card' }, [
        el('div', { className: 'detail-hero-amount-block' }, [
          el('div', { className: 'detail-hero-label-row' }, [
            el('span', {
              className: 'detail-hero-label',
              text: '立て替え合計'
            }),
            isSharedMode
              ? el(
                  'span',
                  {
                    className: 'hero-status-badge',
                    attrs: { title: 'リアルタイム共同編集中' }
                  },
                  [createIcon('link', 11), '共同編集']
                )
              : null,
            current.isArchived
              ? el('span', { className: 'hero-status-badge done', text: '完了' })
              : null
          ]),
          el('div', {
            className: amountSizeClass('detail-hero-amount', heroAmountText),
            text: heroAmountText
          }),
          heroSubParts.length > 0
            ? el('div', {
                className: 'detail-hero-sub tabular-nums',
                text: heroSubParts.join(' · ')
              })
            : null
        ]),
        el('div', { className: 'detail-hero-pills detail-hero-rounding' }, [
          current.foreignCurrency && effectiveRate !== undefined
            ? el(
                'button',
                {
                  className: 'hero-pill-btn',
                  attrs: { type: 'button', title: '為替レートを変更' },
                  onClick: openRateEditor
                },
                [
                  createIcon('globe', 13),
                  formatRateLabel(current.foreignCurrency, effectiveRate)
                ]
              )
            : null,
          el(
            'button',
            {
              className: 'hero-pill-btn',
              attrs: { type: 'button' },
              onClick: () => {
                const currentForPicker = getLatestSession();
                if (!currentForPicker) return;
                openRoundingPickerDialog({
                  current: currentForPicker.roundingUnit,
                  onSelect: (unit) => {
                    const latest = getLatestSession();
                    if (!latest) return;
                    persistMeta({ ...latest, roundingUnit: unit }, { roundingUnit: unit });
                  }
                });
              }
            },
            [createIcon('sliders', 13), `端数 ${roundingUnitLabel(current.roundingUnit)}`]
          )
        ]),
        el('div', { className: 'detail-hero-meta' }, [
          el('div', { className: 'detail-hero-members' }, [
            createIcon('users', 14),
            el('span', {
              className: 'detail-hero-members-text',
              text: `${current.members.length}人 · ${current.members.map((m) => m.name).join('、')}`
            })
          ]),
          el('span', { className: 'detail-hero-progress', text: progressLabel })
        ])
      ])
    ]);

    const tabsWrap = el('div', { className: 'detail-tabs-wrap' }, [
      el('nav', { className: 'segmented-control', attrs: { role: 'tablist' } }, [
        el(
          'button',
          {
            className: activeTab === 'expenses' ? 'segment-btn active' : 'segment-btn',
            attrs: {
              type: 'button',
              role: 'tab',
              'aria-selected': String(activeTab === 'expenses')
            },
            onClick: () => {
              activeTab = 'expenses';
              render();
            }
          },
          [
            '記録',
            el('span', { className: 'segment-count', text: String(current.expenses.length) })
          ]
        ),
        el(
          'button',
          {
            className: activeTab === 'settlement' ? 'segment-btn active' : 'segment-btn',
            attrs: {
              type: 'button',
              role: 'tab',
              'aria-selected': String(activeTab === 'settlement')
            },
            onClick: () => {
              activeTab = 'settlement';
              render();
            }
          },
          [
            '精算',
            unsettledCount > 0
              ? el('span', {
                  className: activeTab === 'settlement' ? 'segment-count' : 'segment-count alert',
                  text: `残${unsettledCount}`
                })
              : null
          ]
        )
      ])
    ]);

    const expensesPane = el('section', {
      className:
        activeTab === 'expenses'
          ? 'detail-pane detail-pane-expenses is-active'
          : 'detail-pane detail-pane-expenses'
    });
    renderExpensesTab(expensesPane, current);

    const settlementPane = el('section', {
      className:
        activeTab === 'settlement'
          ? 'detail-pane detail-pane-settlement is-active'
          : 'detail-pane detail-pane-settlement'
    });
    renderSettlementTab(settlementPane, current, summary, settledSet, unsettledCount);

    const body = el('main', { className: 'detail-body' }, [expensesPane, settlementPane]);
    const content = el('div', { className: 'detail-content' }, [
      heroSection,
      tabsWrap,
      body
    ]);

    const shell = el('div', { className: 'app-shell' }, [stickyHeader, content]);
    root.replaceChildren(shell);
  };

  const renderExpensesTab = (container: HTMLElement, current: SplitSession) => {
    const memberMap = new Map(current.members.map((m) => [m.id, m]));
    const sortedExpenses = [...current.expenses].sort(
      (a, b) => b.createdAt - a.createdAt
    );

    container.appendChild(
      el('div', { className: 'pane-header' }, [
        el('div', { className: 'pane-header-title-wrap' }, [
          el('h2', { className: 'pane-title', text: '立て替え・事前精算' }),
          el('span', {
            className: 'pane-count tabular-nums',
            text: `${current.expenses.length}件`
          })
        ]),
        el('div', { className: 'pane-header-actions' }, [
          el(
            'button',
            {
              className: 'btn btn-outlined btn-sm',
              attrs: { type: 'button' },
              onClick: () => openAddExpenseDialog('repayment')
            },
            [createIcon('arrowRight', 14), '事前精算']
          ),
          el(
            'button',
            {
              className: 'btn btn-primary btn-sm',
              attrs: { type: 'button' },
              onClick: () => openAddExpenseDialog('expense')
            },
            [createIcon('plus', 15), '立て替えを記録']
          )
        ])
      ])
    );

    if (sortedExpenses.length === 0) {
      container.appendChild(
        el('div', { className: 'empty-state empty-state-pane' }, [
          el('div', { className: 'empty-icon-box' }, [createIcon('receipt', 24)]),
          el('h2', { className: 'empty-title', text: 'まだ立て替え記録がありません' }),
          el('p', {
            className: 'empty-sub',
            text: '「立て替えを記録」ボタンから\n支払った金額と対象メンバーを追加しましょう'
          })
        ])
      );
    } else {
      const list = el('div', { className: 'expense-list' });
      for (const expense of sortedExpenses) {
        const isRepayment = isRepaymentExpense(expense);
        const payerName = memberMap.get(expense.payerId)?.name ?? '不明';
        const resolvedYen = resolveExpenseAmountYen(expense, current);
        const isForeign =
          isForeignCurrencyCode(expense.currency) &&
          typeof expense.originalAmount === 'number' &&
          expense.originalAmount > 0;

        const primaryAmountText = isForeign
          ? formatForeignAmount(
              expense.originalAmount!,
              expense.currency as Exclude<CurrencyCode, 'JPY'>
            )
          : formatYen(resolvedYen);

        const amountNode = isForeign
          ? el('div', { className: 'expense-amount-wrap' }, [
              el('span', {
                className: amountSizeClass('expense-amount', primaryAmountText),
                text: primaryAmountText
              }),
              el('span', {
                className: 'expense-amount-sub tabular-nums',
                text: `≈ ${formatYen(resolvedYen)}`
              })
            ])
          : el('span', {
              className: amountSizeClass('expense-amount', primaryAmountText),
              text: primaryAmountText
            });

        let metaNode: HTMLElement;
        if (isRepayment) {
          const recipientId = expense.participantIds.find(
            (id) => memberMap.has(id) && id !== expense.payerId
          );
          const recipientName =
            (recipientId ? memberMap.get(recipientId)?.name : undefined) ?? '不明';
          metaNode = el('div', { className: 'expense-meta' }, [
            el('span', { className: 'meta-pill repayment', text: '事前精算' }),
            el('span', { className: 'repayment-parties' }, [
              el('span', { text: payerName }),
              createIcon('arrowRight', 12, 'transfer-arrow'),
              el('span', { text: recipientName })
            ])
          ]);
        } else {
          const validIds = Array.from(new Set(expense.participantIds)).filter((id) =>
            memberMap.has(id)
          );
          const targetLabel =
            validIds.length === current.members.length
              ? `全員 (${current.members.length}人)`
              : validIds.map((id) => memberMap.get(id)?.name ?? '').join('、');
          const perPerson =
            validIds.length > 0 ? Math.trunc(resolvedYen / validIds.length) : 0;
          metaNode = el('div', { className: 'expense-meta' }, [
            el('span', { className: 'meta-pill', text: `${payerName} 立替` }),
            el('span', { text: `対象: ${targetLabel}` }),
            el('span', {
              className: 'expense-per-person',
              text: `1人 ${formatYen(perPerson)}`
            })
          ]);
        }

        const card = el(
          'article',
          {
            className: isRepayment ? 'card expense-card is-repayment' : 'card expense-card',
            onClick: () => {
              openExpenseEditorDialog({
                members: current.members,
                existing: expense,
                foreignCurrency: current.foreignCurrency,
                exchangeRate: getEffectiveExchangeRate(current),
                onSave: (payload) => {
                  if (payload.kind !== 'repayment') {
                    lastUsedPayerId = payload.payerId;
                    lastUsedCurrency = payload.currency ?? 'JPY';
                  }
                  const updatedExpense: Expense = {
                    id: expense.id,
                    ...(payload.kind === 'repayment' ? { kind: 'repayment' as const } : {}),
                    title: payload.title,
                    amountYen: payload.amountYen,
                    payerId: payload.payerId,
                    participantIds: payload.participantIds,
                    memo: payload.memo,
                    createdAt: expense.createdAt,
                    ...(payload.currency &&
                    payload.currency !== 'JPY' &&
                    typeof payload.originalAmount === 'number'
                      ? {
                          currency: payload.currency,
                          originalAmount: payload.originalAmount
                        }
                      : {})
                  };
                  persistUpsertExpense(updatedExpense, true);
                },
                onDelete: (target) => {
                  persistDeleteExpense(target);
                }
              });
            }
          },
          [
            el('div', { className: 'expense-card-top' }, [
              el('span', { className: 'expense-title', text: expense.title }),
              amountNode
            ]),
            metaNode,
            expense.memo.trim().length > 0
              ? el('div', {
                  className: 'expense-memo',
                  text: expense.memo
                })
              : null
          ]
        );
        list.appendChild(card);
      }
      container.appendChild(list);
    }

    const ctaBar = el('div', { className: 'bottom-cta-bar' }, [
      el(
        'button',
        {
          className: 'btn btn-outlined btn-lg bottom-cta-sub',
          attrs: { type: 'button' },
          onClick: () => openAddExpenseDialog('repayment')
        },
        [createIcon('arrowRight', 16), '事前精算']
      ),
      el(
        'button',
        {
          className: 'btn btn-primary btn-lg bottom-cta-main',
          attrs: { type: 'button' },
          onClick: () => openAddExpenseDialog('expense')
        },
        [createIcon('plus', 18), '立て替えを記録']
      )
    ]);
    container.appendChild(ctaBar);
  };

  const renderSettlementTab = (
    container: HTMLElement,
    current: SplitSession,
    summary: ReturnType<typeof calculateSettlement>,
    settledSet: Set<string>,
    unsettledCount: number
  ) => {
    const settlementBadge =
      summary.transfers.length === 0
        ? el('span', { className: 'status-badge neutral', text: '精算なし' })
        : unsettledCount === 0
          ? el('span', { className: 'status-badge done', text: 'すべて精算済' })
          : el('span', { className: 'status-badge pending', text: `残り ${unsettledCount}件` });

    container.appendChild(
      el('div', { className: 'pane-header' }, [
        el('div', { className: 'pane-header-title-wrap' }, [
          el('h2', { className: 'pane-title', text: '精算・収支' }),
          settlementBadge
        ])
      ])
    );

    const wrap = el('div', { className: 'settlement-container' });

    if (summary.transfers.length > 0 && unsettledCount === 0) {
      const banner = el('div', { className: 'all-settled-banner' }, [
        el('div', { className: 'all-settled-head' }, [
          createIcon('checkCircle', 18),
          el('div', {
            className: 'all-settled-title',
            text: 'すべての精算が完了しました'
          })
        ])
      ]);
      if (!current.isArchived) {
        banner.appendChild(
          el('button', {
            className: 'btn btn-primary btn-md',
            text: 'このセッションを完了（アーカイブ）にする',
            attrs: { type: 'button' },
            onClick: () => {
              const latest = getLatestSession();
              if (!latest) return;
              persistMeta({ ...latest, isArchived: true }, { isArchived: true });
              showToast('セッションを完了（アーカイブ）にしました');
            }
          })
        );
      }
      wrap.appendChild(banner);
    }

    wrap.appendChild(
      el('div', { className: 'section-heading' }, [
        el('p', {
          className: 'section-caption',
          text: '精算方法（タップで精算済みを切替）'
        }),
        el(
          'button',
          {
            className: 'btn btn-outlined btn-xs',
            attrs: { type: 'button' },
            onClick: () => openAddExpenseDialog('repayment')
          },
          [createIcon('plus', 13), '事前精算']
        )
      ])
    );

    if (summary.transfers.length === 0) {
      wrap.appendChild(
        el('div', { className: 'no-transfers', text: '精算の必要はありません' })
      );
    } else {
      const transfersList = el('div', { className: 'transfers-list' });
      for (const transfer of summary.transfers) {
        const isDone = settledSet.has(transfer.key);
        const rawNote =
          transfer.rawAmountYen !== transfer.displayAmountYen
            ? `調整前 ${formatYen(transfer.rawAmountYen)}`
            : '';
        const subText = isDone
          ? rawNote
            ? `精算済み（${rawNote}）`
            : '精算済み'
          : rawNote
            ? `未精算（${rawNote}）`
            : '未精算';

        const toggleSettled = () => {
          persistToggleSettled(transfer.key);
        };

        const checkBox = el(
          'span',
          {
            className: 'transfer-check-box',
            attrs: {
              role: 'checkbox',
              'aria-checked': String(isDone),
              'aria-label': '精算済みチェック'
            }
          },
          [createIcon('check', 14)]
        );

        const transferAmountText = formatYen(transfer.displayAmountYen);
        const card = el(
          'div',
          {
            className: isDone ? 'card transfer-card done' : 'card transfer-card',
            onClick: toggleSettled
          },
          [
            checkBox,
            el('div', { className: 'transfer-body' }, [
              el('div', { className: 'transfer-main' }, [
                el('div', { className: 'transfer-parties' }, [
                  el('span', { text: transfer.from.name }),
                  createIcon('arrowRight', 14, 'transfer-arrow'),
                  el('span', { text: transfer.to.name })
                ]),
                el('div', {
                  className: amountSizeClass('transfer-amount', transferAmountText),
                  text: transferAmountText
                })
              ]),
              el('div', { className: 'transfer-footer' }, [
                el('div', { className: 'transfer-sub', text: subText }),
                !isDone
                  ? el('button', {
                      className: 'transfer-partial-btn',
                      text: '一部精算',
                      attrs: {
                        type: 'button',
                        title: `${transfer.from.name}から${transfer.to.name}への一部精算を記録`
                      },
                      onClick: (e) => {
                        e.stopPropagation();
                        openAddExpenseDialog('repayment', {
                          fromId: transfer.from.id,
                          toId: transfer.to.id,
                          remainingAmountYen: transfer.rawAmountYen
                        });
                      }
                    })
                  : null
              ])
            ])
          ]
        );
        transfersList.appendChild(card);
      }
      wrap.appendChild(transfersList);
    }

    // コピー & 共有ボタン
    const shareActions = el('div', { className: 'share-actions' }, [
      el(
        'button',
        {
          className: 'btn btn-outlined btn-lg',
          attrs: { type: 'button' },
          onClick: async () => {
            const text = buildShareText(current, calculateSettlement(current));
            const ok = await copyTextToClipboard(text);
            showToast(ok ? '精算結果をコピーしました' : 'コピーに失敗しました');
          }
        },
        [createIcon('copy', 16), '結果をコピー']
      ),
      el(
        'button',
        {
          className: 'btn btn-primary btn-lg',
          attrs: { type: 'button' },
          onClick: async () => {
            const text = buildShareText(current, calculateSettlement(current));
            if (typeof navigator.share === 'function') {
              try {
                await navigator.share({
                  title: `【ワリポケ】${current.title} の精算`,
                  text
                });
                return;
              } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') {
                  return;
                }
              }
            }
            const ok = await copyTextToClipboard(text);
            showToast(
              ok ? '共有未対応のため結果をコピーしました' : '共有できませんでした'
            );
          }
        },
        [createIcon('share', 16), 'LINE等で共有']
      )
    ]);
    wrap.appendChild(shareActions);

    // メンバー別収支カード
    const balancesCard = el('section', { className: 'card balances-card' }, [
      el('div', { className: 'balances-header' }, [
        el('h2', { className: 'balances-title', text: 'メンバー別 収支内訳' }),
        el('span', { className: 'eyebrow', text: 'BALANCES' })
      ])
    ]);

    for (const balance of summary.balances) {
      const net = balance.netYen;
      const netText =
        net > 0 ? `+${formatYen(net)}` : net < 0 ? `-${formatYen(-net)}` : '±¥0';
      const netClass =
        net > 0
          ? 'balance-net positive'
          : net < 0
            ? 'balance-net negative'
            : 'balance-net zero';

      const detailParts = [
        `支払 ${formatYen(balance.paidYen)}`,
        `負担 ${formatYen(balance.owedYen)}`
      ];
      if (balance.repaidOutYen > 0) {
        detailParts.push(`事前送金 ${formatYen(balance.repaidOutYen)}`);
      }
      if (balance.repaidInYen > 0) {
        detailParts.push(`事前受取 ${formatYen(balance.repaidInYen)}`);
      }

      balancesCard.appendChild(
        el('div', { className: 'balance-row' }, [
          el('div', { className: 'balance-info' }, [
            el('div', { className: 'balance-name', text: balance.member.name }),
            el('div', {
              className: 'balance-detail',
              text: detailParts.join(' / ')
            })
          ]),
          el('div', { className: amountSizeClass(netClass, netText), text: netText })
        ])
      );
    }

    wrap.appendChild(balancesCard);
    container.appendChild(wrap);
  };

  render();

  let pendingRemoteRender = false;
  const handleModalClosed = () => {
    if (disposed || !pendingRemoteRender) return;
    if (!document.querySelector('.modal-backdrop')) {
      pendingRemoteRender = false;
      render();
    }
  };

  if (sharedId) {
    window.addEventListener('waripoke:modal-closed', handleModalClosed);
    unsubscribeShared = subscribeSharedSession(sharedId, {
      onSession: (remoteSession) => {
        if (disposed) return;
        session = remoteSession;
        loadState = 'ready';
        loadErrorMessage = '';
        repository.syncSharedBookmark(remoteSession);
        if (document.querySelector('.modal-backdrop')) {
          pendingRemoteRender = true;
        } else {
          pendingRemoteRender = false;
          render();
        }
      },
      onNotFound: () => {
        if (disposed) return;
        loadState = 'not-found';
        render();
      },
      onError: (msg) => {
        if (disposed) return;
        if (!session) {
          loadState = 'error';
          loadErrorMessage = msg;
          render();
        } else {
          showToast(msg);
        }
      }
    });
  }

  return {
    refresh: () => {
      if (disposed) return;
      if (sharedId) {
        pendingRemoteRender = false;
        render();
        return;
      }
      if (!sessionId) return;
      const latest = repository.getSession(sessionId);
      if (!latest) {
        showToast('このセッションは削除されました');
        onBack();
        return;
      }
      session = latest;
      render();
    },
    dispose: () => {
      disposed = true;
      window.removeEventListener('waripoke:modal-closed', handleModalClosed);
      unsubscribeShared?.();
      unsubscribeShared = null;
    }
  };
}
