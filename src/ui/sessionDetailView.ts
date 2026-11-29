import type { SessionRepository } from '../data/sessionRepository';
import {
  buildShareText,
  calculateSettlement,
  formatYen
} from '../logic/settlementCalculator';
import {
  generateId,
  roundingUnitLabel,
  type Expense,
  type SplitSession
} from '../model/types';
import {
  openConfirmDialog,
  openExpenseEditorDialog,
  openHelpDialog,
  openRoundingPickerDialog,
  openSessionEditorDialog
} from './dialogs';
import { el, openPopupMenu, showToast } from './dom';
import { createIcon } from './icons';

export interface SessionDetailViewOptions {
  root: HTMLElement;
  repository: SessionRepository;
  sessionId: string;
  onBack: () => void;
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

export function renderSessionDetailView(options: SessionDetailViewOptions): {
  refresh: () => void;
} {
  const { root, repository, sessionId, onBack } = options;

  const loaded = repository.getSession(sessionId);
  if (!loaded) {
    showToast('セッションが見つかりませんでした');
    onBack();
    return { refresh: () => {} };
  }

  let session: SplitSession = loaded;
  let activeTab: 'expenses' | 'settlement' = 'expenses';
  let lastUsedPayerId: string | undefined;

  const saveAndRender = (updated: SplitSession) => {
    session = repository.upsertSession(updated);
    render();
  };

  const openSessionEditor = () => {
    openSessionEditorDialog({
      existing: session,
      onSave: (title, members, roundingUnit) => {
        saveAndRender({ ...session, title, members, roundingUnit });
      }
    });
  };

  const render = () => {
    const summary = calculateSettlement(session);
    const settledSet = new Set(session.settledTransferKeys);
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
              label: 'セッション名・メンバー編集',
              onSelect: openSessionEditor
            },
            {
              label: session.isArchived ? '進行中に戻す' : '完了（アーカイブ）にする',
              onSelect: () => {
                const next = !session.isArchived;
                saveAndRender({ ...session, isArchived: next });
                showToast(next ? '完了（アーカイブ）にしました' : '進行中に戻しました');
              }
            },
            {
              label: 'このセッションを削除',
              danger: true,
              onSelect: () => {
                openConfirmDialog({
                  title: 'セッションを削除しますか？',
                  message: `「${session.title}」と中の記録（${session.expenses.length}件）をすべて削除します。`,
                  confirmLabel: '削除',
                  danger: true,
                  onConfirm: () => {
                    repository.deleteSession(session.id);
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
          el('h1', { className: 'detail-title', text: session.title }),
          session.isArchived
            ? el('span', { className: 'status-badge done', text: '完了' })
            : null
        ]),
        el(
          'button',
          {
            className: 'btn btn-outlined btn-sm',
            attrs: { type: 'button' },
            onClick: openSessionEditor
          },
          [createIcon('users', 14), 'メンバー']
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
        ? `記録 ${session.expenses.length}件`
        : unsettledCount === 0
          ? 'すべて精算済'
          : `精算 ${settledCount}/${summary.transfers.length}`;

    const heroSection = el('section', { className: 'detail-hero-wrap' }, [
      el('div', { className: 'detail-hero-card' }, [
        el('div', { className: 'detail-hero-amount-block' }, [
          el('div', { className: 'detail-hero-label', text: 'TOTAL EXPENSES' }),
          el('div', {
            className: 'detail-hero-amount',
            text: formatYen(summary.totalExpenseYen)
          })
        ]),
        el(
          'button',
          {
            className: 'hero-pill-btn detail-hero-rounding',
            attrs: { type: 'button' },
            onClick: () => {
              openRoundingPickerDialog({
                current: session.roundingUnit,
                onSelect: (unit) => {
                  saveAndRender({ ...session, roundingUnit: unit });
                }
              });
            }
          },
          [createIcon('sliders', 13), `端数 ${roundingUnitLabel(session.roundingUnit)}`]
        ),
        el('div', { className: 'detail-hero-meta' }, [
          el('div', { className: 'detail-hero-members' }, [
            createIcon('users', 14),
            el('span', {
              className: 'detail-hero-members-text',
              text: `${session.members.length}人 · ${session.members.map((m) => m.name).join('、')}`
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
            el('span', { className: 'segment-count', text: String(session.expenses.length) })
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
    renderExpensesTab(expensesPane);

    const settlementPane = el('section', {
      className:
        activeTab === 'settlement'
          ? 'detail-pane detail-pane-settlement is-active'
          : 'detail-pane detail-pane-settlement'
    });
    renderSettlementTab(settlementPane, summary, settledSet, unsettledCount);

    const body = el('main', { className: 'detail-body' }, [expensesPane, settlementPane]);
    const content = el('div', { className: 'detail-content' }, [
      heroSection,
      tabsWrap,
      body
    ]);

    const shell = el('div', { className: 'app-shell' }, [stickyHeader, content]);
    root.replaceChildren(shell);
  };

  const openAddExpenseDialog = () => {
    openExpenseEditorDialog({
      members: session.members,
      defaultPayerId: lastUsedPayerId,
      onSave: (title, amountYen, payerId, participantIds, memo) => {
        const newExpense: Expense = {
          id: generateId(),
          title,
          amountYen,
          payerId,
          participantIds,
          memo,
          createdAt: Date.now()
        };
        lastUsedPayerId = payerId;
        saveAndRender({
          ...session,
          expenses: [...session.expenses, newExpense]
        });
      }
    });
  };

  const renderExpensesTab = (container: HTMLElement) => {
    const memberMap = new Map(session.members.map((m) => [m.id, m]));
    const sortedExpenses = [...session.expenses].sort(
      (a, b) => b.createdAt - a.createdAt
    );

    container.appendChild(
      el('div', { className: 'pane-header' }, [
        el('div', { className: 'pane-header-title-wrap' }, [
          el('h2', { className: 'pane-title', text: '立て替え記録' }),
          el('span', {
            className: 'pane-count tabular-nums',
            text: `${session.expenses.length}件`
          })
        ]),
        el(
          'button',
          {
            className: 'btn btn-primary btn-sm',
            attrs: { type: 'button' },
            onClick: openAddExpenseDialog
          },
          [createIcon('plus', 15), '立て替えを記録']
        )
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
        const payerName = memberMap.get(expense.payerId)?.name ?? '不明';
        const validIds = Array.from(new Set(expense.participantIds)).filter((id) =>
          memberMap.has(id)
        );
        const targetLabel =
          validIds.length === session.members.length
            ? `全員 (${session.members.length}人)`
            : validIds.map((id) => memberMap.get(id)?.name ?? '').join('、');
        const perPerson =
          validIds.length > 0 ? Math.trunc(expense.amountYen / validIds.length) : 0;

        const card = el(
          'article',
          {
            className: 'card expense-card',
            onClick: () => {
              openExpenseEditorDialog({
                members: session.members,
                existing: expense,
                onSave: (title, amountYen, payerId, participantIds, memo) => {
                  const updatedList = session.expenses.map((item) =>
                    item.id === expense.id
                      ? { ...item, title, amountYen, payerId, participantIds, memo }
                      : item
                  );
                  lastUsedPayerId = payerId;
                  saveAndRender({ ...session, expenses: updatedList });
                },
                onDelete: (target) => {
                  const updatedList = session.expenses.filter(
                    (item) => item.id !== target.id
                  );
                  saveAndRender({ ...session, expenses: updatedList });
                }
              });
            }
          },
          [
            el('div', { className: 'expense-card-top' }, [
              el('span', { className: 'expense-title', text: expense.title }),
              el('span', {
                className: 'expense-amount',
                text: formatYen(expense.amountYen)
              })
            ]),
            el('div', { className: 'expense-meta' }, [
              el('span', { className: 'meta-pill', text: `${payerName} 立替` }),
              el('span', { text: `対象: ${targetLabel}` }),
              el('span', {
                className: 'expense-per-person',
                text: `1人 ${formatYen(perPerson)}`
              })
            ]),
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
          className: 'btn btn-primary btn-lg',
          attrs: { type: 'button' },
          onClick: openAddExpenseDialog
        },
        [createIcon('plus', 18), '立て替えを記録']
      )
    ]);
    container.appendChild(ctaBar);
  };

  const renderSettlementTab = (
    container: HTMLElement,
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
      if (!session.isArchived) {
        banner.appendChild(
          el('button', {
            className: 'btn btn-primary btn-md',
            text: 'このセッションを完了（アーカイブ）にする',
            attrs: { type: 'button' },
            onClick: () => {
              saveAndRender({ ...session, isArchived: true });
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
        el('span', { className: 'eyebrow', text: 'SETTLEMENT' })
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
          const next = new Set(session.settledTransferKeys);
          if (next.has(transfer.key)) {
            next.delete(transfer.key);
          } else {
            next.add(transfer.key);
          }
          saveAndRender({ ...session, settledTransferKeys: Array.from(next) });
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

        const card = el(
          'div',
          {
            className: isDone ? 'card transfer-card done' : 'card transfer-card',
            onClick: toggleSettled
          },
          [
            checkBox,
            el('div', { className: 'transfer-info' }, [
              el('div', { className: 'transfer-parties' }, [
                el('span', { text: transfer.from.name }),
                createIcon('arrowRight', 14, 'transfer-arrow'),
                el('span', { text: transfer.to.name })
              ]),
              el('div', { className: 'transfer-sub', text: subText })
            ]),
            el('div', {
              className: 'transfer-amount',
              text: formatYen(transfer.displayAmountYen)
            })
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
            const text = buildShareText(session, calculateSettlement(session));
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
            const text = buildShareText(session, calculateSettlement(session));
            if (typeof navigator.share === 'function') {
              try {
                await navigator.share({
                  title: `【ワリポケ】${session.title} の精算`,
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

      balancesCard.appendChild(
        el('div', { className: 'balance-row' }, [
          el('div', {}, [
            el('div', { className: 'balance-name', text: balance.member.name }),
            el('div', {
              className: 'balance-detail',
              text: `支払 ${formatYen(balance.paidYen)} / 負担 ${formatYen(balance.owedYen)}`
            })
          ]),
          el('div', { className: netClass, text: netText })
        ])
      );
    }

    wrap.appendChild(balancesCard);
    container.appendChild(wrap);
  };

  render();

  return {
    refresh: () => {
      const latest = repository.getSession(sessionId);
      if (!latest) {
        showToast('このセッションは削除されました');
        onBack();
        return;
      }
      session = latest;
      render();
    }
  };
}
