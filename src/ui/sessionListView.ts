import type { CloudSyncManager } from '../data/cloudSyncManager';
import type { SessionRepository } from '../data/sessionRepository';
import {
  collectRecalculatedForeignExpenses,
  formatSharedError,
  mergeEditedMembers,
  updateSharedSessionMeta
} from '../data/sharedSessionService';
import { getEffectiveTheme, toggleTheme } from '../data/themePreference';
import { calculateSettlement, formatRateLabel, formatYen } from '../logic/settlementCalculator';
import {
  generateId,
  getEffectiveExchangeRate,
  getForeignCurrencySpec,
  getSessionTotalAmountYen,
  isForeignExpense,
  isRepaymentExpense,
  recalculateExpensesForRate,
  type SplitSession
} from '../model/types';
import {
  openAccountDialog,
  openConfirmDialog,
  openHelpDialog,
  openSessionEditorDialog,
  openShareSessionDialog
} from './dialogs';
import { amountSizeClass, el, openPopupMenu, showToast } from './dom';
import { createIcon } from './icons';
import { exportSessionsToFile, openImportFilePicker } from './transferActions';

export interface SessionListViewOptions {
  root: HTMLElement;
  repository: SessionRepository;
  cloudSync: CloudSyncManager;
  onOpenSession: (sessionId: string) => void;
  onOpenSharedSession: (shareId: string) => void;
  canInstallPwa: () => boolean;
  onRequestInstallPwa: () => void;
}

export interface ViewHandle {
  refresh: () => void;
  dispose?: () => void;
}

export function renderSessionListView(options: SessionListViewOptions): ViewHandle {
  const {
    root,
    repository,
    cloudSync,
    onOpenSession,
    onOpenSharedSession,
    canInstallPwa,
    onRequestInstallPwa
  } = options;

  let showArchived = false;

  const createAccountButton = (): HTMLElement => {
    const syncState = cloudSync.getState();

    if (syncState.user) {
      const { displayName, photoURL } = syncState.user;
      const initial = (displayName.trim()[0] || 'G').toUpperCase();
      const avatar = el('span', { className: 'account-avatar sm' });
      if (photoURL) {
        const img = el('img', {
          className: 'account-avatar-img',
          attrs: {
            src: photoURL,
            alt: displayName,
            referrerpolicy: 'no-referrer'
          }
        });
        img.addEventListener('error', () => {
          avatar.replaceChildren(document.createTextNode(initial));
        });
        avatar.appendChild(img);
      } else {
        avatar.textContent = initial;
      }

      const statusDotClass =
        syncState.status === 'synced'
          ? 'sync-dot synced'
          : syncState.status === 'syncing'
            ? 'sync-dot syncing'
            : syncState.status === 'error'
              ? 'sync-dot error'
              : 'sync-dot offline';

      const statusTitle =
        syncState.status === 'synced'
          ? `${displayName}（同期済み）`
          : syncState.status === 'syncing'
            ? `${displayName}（同期中...）`
            : syncState.status === 'error'
              ? `${displayName}（同期エラー）`
              : `${displayName}（オフライン）`;

      return el(
        'button',
        {
          className: 'btn btn-outlined account-trigger-btn signed-in',
          attrs: {
            type: 'button',
            'aria-label': `Googleアカウント: ${statusTitle}`,
            title: statusTitle
          },
          onClick: () => openAccountDialog(cloudSync)
        },
        [avatar, el('span', { className: statusDotClass })]
      );
    }

    const label = syncState.configured ? 'ログイン' : 'クラウド同期';
    return el(
      'button',
      {
        className: 'btn btn-outlined btn-sm account-trigger-btn',
        attrs: {
          type: 'button',
          'aria-label': 'Googleアカウント連携',
          title: syncState.configured
            ? 'Googleアカウントでログインして同期'
            : 'Googleアカウント連携（未設定）'
        },
        onClick: () => openAccountDialog(cloudSync)
      },
      [
        createIcon(syncState.configured ? 'cloud' : 'cloudOff', 15),
        el('span', { className: 'account-trigger-label', text: label })
      ]
    );
  };

  const render = () => {
    const all = repository.loadSessions();
    const activeList = all.filter((s) => !s.isArchived);
    const archivedList = all.filter((s) => s.isArchived);
    const shown = showArchived ? archivedList : activeList;

    const currentTheme = getEffectiveTheme();

    const openCreateSession = () => {
      openSessionEditorDialog({
        onSave: ({ title, members, roundingUnit, foreignCurrency, exchangeRate }) => {
          const now = Date.now();
          const newSession: SplitSession = {
            id: generateId(),
            title,
            members,
            expenses: [],
            roundingUnit,
            settledTransferKeys: [],
            isArchived: false,
            createdAt: now,
            updatedAt: now,
            ...(foreignCurrency && exchangeRate !== undefined
              ? { foreignCurrency, exchangeRate }
              : {})
          };
          repository.upsertSession(newSession);
          showArchived = false;
          onOpenSession(newSession.id);
        }
      });
    };

    const headerActions = el('div', { className: 'header-actions' });
    headerActions.appendChild(
      el(
        'button',
        {
          className: 'btn btn-primary btn-sm desktop-new-session-btn',
          attrs: { type: 'button' },
          onClick: openCreateSession
        },
        [createIcon('plus', 15), '新しい立て替え']
      )
    );
    if (canInstallPwa()) {
      headerActions.appendChild(
        el(
          'button',
          {
            className: 'btn btn-outlined btn-sm',
            attrs: { type: 'button' },
            onClick: onRequestInstallPwa
          },
          [createIcon('download', 15), 'アプリ追加']
        )
      );
    }

    headerActions.appendChild(createAccountButton());

    headerActions.appendChild(
      el(
        'button',
        {
          className: 'btn btn-icon-bordered',
          attrs: {
            type: 'button',
            'aria-label': '使い方を見る',
            title: '使い方を見る'
          },
          onClick: openHelpDialog
        },
        [createIcon('helpCircle', 17)]
      )
    );

    headerActions.appendChild(
      el(
        'button',
        {
          className: 'btn btn-icon-bordered',
          attrs: {
            type: 'button',
            'aria-label':
              currentTheme === 'dark' ? 'ライトモードへ切替' : 'ダークモードへ切替',
            title: currentTheme === 'dark' ? 'ライトモードへ切替' : 'ダークモードへ切替'
          },
          onClick: () => {
            toggleTheme();
            render();
          }
        },
        [createIcon(currentTheme === 'dark' ? 'sun' : 'moon', 17)]
      )
    );

    const appMenuBtn = el(
      'button',
      {
        className: 'btn btn-icon-bordered',
        attrs: { type: 'button', 'aria-label': 'メニュー', title: 'メニュー' },
        onClick: () => {
          openPopupMenu(appMenuBtn, [
            {
              label: '全セッションをエクスポート',
              onSelect: () =>
                exportSessionsToFile(repository.loadSessions(), 'waripoke-backup')
            },
            {
              label: 'セッションをインポート',
              onSelect: () =>
                openImportFilePicker({
                  repository,
                  onImported: () => {
                    showArchived = false;
                    render();
                  }
                })
            }
          ]);
        }
      },
      [createIcon('moreVertical', 17)]
    );
    headerActions.appendChild(appMenuBtn);

    const filterTabs = el(
      'div',
      { className: 'segmented-control header-tabs', attrs: { role: 'tablist' } },
      [
        el(
          'button',
          {
            className: !showArchived ? 'segment-btn active' : 'segment-btn',
            attrs: { type: 'button', role: 'tab', 'aria-selected': String(!showArchived) },
            onClick: () => {
              showArchived = false;
              render();
            }
          },
          [
            '進行中',
            el('span', { className: 'segment-count', text: String(activeList.length) })
          ]
        ),
        el(
          'button',
          {
            className: showArchived ? 'segment-btn active' : 'segment-btn',
            attrs: { type: 'button', role: 'tab', 'aria-selected': String(showArchived) },
            onClick: () => {
              showArchived = true;
              render();
            }
          },
          [
            '完了済み',
            el('span', { className: 'segment-count', text: String(archivedList.length) })
          ]
        )
      ]
    );

    const header = el('header', { className: 'main-header' }, [
      el('div', { className: 'main-header-inner' }, [
        el('div', { className: 'brand-lockup' }, [
          el('div', { className: 'brand-mark' }, [createIcon('brand', 20)]),
          el('div', { className: 'brand-text' }, [
            el('h1', { className: 'brand-title', text: 'ワリポケ' }),
            el('p', { className: 'brand-sub', text: 'POCKET SPLIT LEDGER' })
          ])
        ]),
        filterTabs,
        headerActions
      ])
    ]);

    const shell = el('div', { className: 'app-shell' }, [header]);

    if (shown.length === 0) {
      shell.appendChild(
        el('main', { className: 'empty-state empty-state-page' }, [
          el('div', { className: 'empty-icon-box' }, [
            createIcon(showArchived ? 'checkCircle' : 'receipt', 24)
          ]),
          el('h2', {
            className: 'empty-title',
            text: showArchived
              ? '完了済みのセッションはありません'
              : '立て替えセッションがありません'
          }),
          el('p', {
            className: 'empty-sub',
            text: showArchived
              ? '精算が終わったセッションを完了にすると\nここにアーカイブされます'
              : '「新しい立て替え」ボタンから\n旅行や飲み会ごとの精算を始めましょう'
          })
        ])
      );
    } else {
      const grid = el('div', { className: 'session-grid' });
      for (const session of shown) {
        grid.appendChild(createSessionCard(session));
      }
      const list = el('main', { className: 'list-scroll' }, [
        el('div', { className: 'list-section-header' }, [
          el('span', {
            className: 'eyebrow',
            text: showArchived ? 'ARCHIVED SESSIONS' : 'ACTIVE SESSIONS'
          }),
          el('span', {
            className: 'eyebrow tabular-nums',
            text: `${shown.length} ITEMS`
          })
        ]),
        grid
      ]);
      shell.appendChild(list);
    }

    const fab = el('div', { className: 'fab-container' }, [
      el(
        'button',
        {
          className: 'btn btn-primary fab-btn',
          attrs: { type: 'button' },
          onClick: openCreateSession
        },
        [createIcon('plus', 17), '新しい立て替え']
      )
    ]);

    shell.appendChild(fab);
    root.replaceChildren(shell);
  };

  const createSessionCard = (session: SplitSession): HTMLElement => {
    const summary = calculateSettlement(session);
    const settledSet = new Set(session.settledTransferKeys);
    const unsettledCount = summary.transfers.filter((t) => !settledSet.has(t.key)).length;

    let badgeText: string;
    let badgeKind: 'done' | 'pending' | 'neutral';
    if (session.isArchived) {
      badgeText = '完了';
      badgeKind = 'done';
    } else if (summary.transfers.length === 0) {
      badgeText = '精算なし';
      badgeKind = 'neutral';
    } else if (unsettledCount === 0) {
      badgeText = '精算済';
      badgeKind = 'done';
    } else {
      badgeText = `残り ${unsettledCount}件`;
      badgeKind = 'pending';
    }

    const isShared = Boolean(session.sharedId);
    const menuBtn = el(
      'button',
      {
        className: 'btn btn-text btn-icon',
        attrs: { type: 'button', 'aria-label': 'セッションメニュー' },
        onClick: (e) => {
          e.stopPropagation();
          openPopupMenu(menuBtn, [
            {
              label: isShared ? '招待 URL を表示' : '共同編集・招待 URL を作成',
              onSelect: () => {
                openShareSessionDialog({
                  session,
                  onPublished: (shareId) => {
                    repository.upsertSession({ ...session, sharedId: shareId });
                    render();
                  }
                });
              }
            },
            {
              label: '設定・メンバー編集',
              onSelect: () => {
                const initialMembers = session.members.map((m) => ({ ...m }));
                openSessionEditorDialog({
                  existing: session,
                  onSave: ({ title, members, roundingUnit, foreignCurrency, exchangeRate }) => {
                    const latest = repository.getSession(session.id) ?? session;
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
                    const nextBase: SplitSession = {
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
                      nextBase.foreignCurrency = nextForeignCurrency;
                      nextBase.exchangeRate = nextExchangeRate;
                    } else {
                      delete nextBase.foreignCurrency;
                      delete nextBase.exchangeRate;
                    }
                    const updated = repository.upsertSession(nextBase);
                    if (updated.sharedId) {
                      void updateSharedSessionMeta(
                        updated.sharedId,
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
                      ).catch((err) => {
                        showToast(formatSharedError(err));
                      });
                    }
                    render();
                  }
                });
              }
            },
            {
              label: session.isArchived ? '進行中に戻す' : '完了（アーカイブ）にする',
              onSelect: () => {
                const latest = repository.getSession(session.id) ?? session;
                const nextArchived = !latest.isArchived;
                const updated = repository.upsertSession({
                  ...latest,
                  isArchived: nextArchived
                });
                if (updated.sharedId) {
                  void updateSharedSessionMeta(updated.sharedId, {
                    isArchived: nextArchived
                  }).catch((err) => {
                    showToast(formatSharedError(err));
                  });
                }
                render();
              }
            },
            {
              label: isShared ? '一覧から外す' : '削除',
              danger: true,
              onSelect: () => {
                openConfirmDialog({
                  title: isShared
                    ? '一覧から外しますか？'
                    : 'セッションを削除しますか？',
                  message: isShared
                    ? `「${session.title}」をこの一覧から外します。共有先のデータ自体は削除されないため、招待 URL から再度開くことができます。`
                    : `「${session.title}」と中の記録（${session.expenses.length}件）をすべて削除します。`,
                  confirmLabel: isShared ? '一覧から外す' : '削除',
                  danger: true,
                  onConfirm: () => {
                    repository.deleteSession(session.id);
                    render();
                  }
                });
              }
            }
          ]);
        }
      },
      [createIcon('moreVertical', 17)]
    );

    const foreignSpec = session.foreignCurrency
      ? getForeignCurrencySpec(session.foreignCurrency)
      : null;
    const effectiveRate = getEffectiveExchangeRate(session);

    const repaymentCount = session.expenses.filter((e) => isRepaymentExpense(e)).length;
    const normalExpenseCount = session.expenses.length - repaymentCount;
    const countLabel =
      repaymentCount > 0
        ? `立て替え ${normalExpenseCount}件 · 事前精算 ${repaymentCount}件`
        : `記録 ${session.expenses.length}件`;

    const totalAmountText = formatYen(getSessionTotalAmountYen(session));

    const card = el(
      'article',
      {
        className: 'card session-card',
        onClick: () => {
          if (session.sharedId) {
            onOpenSharedSession(session.sharedId);
          } else {
            onOpenSession(session.id);
          }
        }
      },
      [
        el('div', { className: 'session-card-top' }, [
          el('h2', { className: 'session-card-title', text: session.title }),
          menuBtn
        ]),
        el('div', { className: 'session-card-badges' }, [
          el('span', { className: `status-badge ${badgeKind}`, text: badgeText }),
          foreignSpec && effectiveRate !== undefined
            ? el(
                'span',
                {
                  className: 'currency-badge',
                  attrs: {
                    title: `${foreignSpec.name}対応（${formatRateLabel(foreignSpec.code, effectiveRate)}）`
                  }
                },
                [createIcon('globe', 11), foreignSpec.symbol]
              )
            : null,
          isShared
            ? el('span', { className: 'shared-badge', attrs: { title: '共同編集リンク共有中' } }, [
                createIcon('link', 11),
                '共有中'
              ])
            : null
        ]),
        el('div', { className: 'session-card-members' }, [
          createIcon('users', 14),
          el('span', {
            className: 'session-card-members-text',
            text: `${session.members.length}人 · ${session.members.map((m) => m.name).join('、')}`
          })
        ]),
        el('div', { className: 'session-card-bottom' }, [
          el('span', {
            className: 'session-card-count',
            text: countLabel
          }),
          el('div', { className: 'session-card-total-wrap' }, [
            el('span', {
              className: amountSizeClass('session-card-total', totalAmountText),
              text: totalAmountText
            }),
            createIcon('chevronRight', 16)
          ])
        ])
      ]
    );

    return card;
  };

  render();
  return { refresh: render };
}
