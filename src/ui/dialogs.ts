import type { CloudSyncManager, CloudSyncState } from '../data/cloudSyncManager';
import { isFirebaseConfigured } from '../data/firebaseClient';
import {
  buildShareUrl,
  formatSharedError,
  publishSessionAsShared
} from '../data/sharedSessionService';
import {
  formatExchangeRate,
  formatForeignAmount,
  formatRateLabel,
  formatYen
} from '../logic/settlementCalculator';
import {
  convertForeignToYen,
  FOREIGN_CURRENCIES,
  generateId,
  getEffectiveExchangeRate,
  getForeignCurrencySpec,
  isForeignExpense,
  isRepaymentExpense,
  MAX_AMOUNT_INT_DIGITS,
  MAX_EXCHANGE_RATE_INT_DIGITS,
  parseExchangeRateInput,
  parseForeignAmountInput,
  parseYenAmountInput,
  type CurrencyCode,
  type Expense,
  type ExpenseKind,
  type ForeignCurrencyCode,
  type Member,
  ROUNDING_OPTIONS,
  type RoundingUnit,
  type SplitSession
} from '../model/types';
import { el, showToast } from './dom';
import { createIcon } from './icons';

const QUICK_TITLES = ['食事', '飲み会', '交通', '宿', '買い物', 'チケット'];
const QUICK_REPAYMENT_TITLES = ['事前精算', '一部精算', '現金手渡し', 'PayPay', '振込'];

function isPartialDecimalInput(raw: string, maxIntDigits: number): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return true;
  if (!/^\d+\.$/.test(trimmed)) return false;
  const intPart = trimmed.slice(0, -1).replace(/^0+(?=\d)/, '');
  return intPart.length <= maxIntDigits;
}

interface ModalHandle {
  close: () => void;
  setTitle: (title: string) => void;
  body: HTMLDivElement;
  footer: HTMLDivElement;
}

function createModal(title: string, onClose?: () => void): ModalHandle {
  const backdrop = el('div', {
    className: 'modal-backdrop',
    attrs: { role: 'dialog', 'aria-modal': 'true' }
  });
  const sheet = el('div', { className: 'modal-sheet' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    window.removeEventListener('keydown', onKeyDown);
    onClose?.();
    window.dispatchEvent(new CustomEvent('waripoke:modal-closed'));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };

  const titleEl = el('h2', { className: 'modal-title', text: title });
  const header = el('div', { className: 'modal-header' }, [
    titleEl,
    el(
      'button',
      {
        className: 'btn btn-text btn-icon',
        attrs: { type: 'button', 'aria-label': '閉じる' },
        onClick: close
      },
      [createIcon('close', 18)]
    )
  ]);
  const body = el('div', { className: 'modal-body' });
  const footer = el('div', { className: 'modal-footer' });

  sheet.append(header, body, footer);
  backdrop.appendChild(sheet);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener('keydown', onKeyDown);
  document.body.appendChild(backdrop);

  return {
    close,
    setTitle: (nextTitle: string) => {
      titleEl.textContent = nextTitle;
    },
    body,
    footer
  };
}

export function openConfirmDialog(options: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}): void {
  const modal = createModal(options.title);
  modal.body.appendChild(
    el('p', {
      text: options.message,
      attrs: { style: 'margin:0; font-size:14px; color:var(--wp-text-secondary);' }
    })
  );

  modal.footer.append(
    el('button', {
      className: 'btn btn-text btn-md',
      text: 'キャンセル',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    }),
    el('button', {
      className: options.danger ? 'btn btn-danger btn-md' : 'btn btn-primary btn-md',
      text: options.confirmLabel,
      attrs: { type: 'button' },
      onClick: () => {
        modal.close();
        options.onConfirm();
      }
    })
  );
}

function openRenameMemberDialog(options: {
  currentName: string;
  existingNames: Set<string>;
  onRenamed: (newName: string) => void;
}): void {
  const modal = createModal('メンバー名を変更');
  const input = el('input', {
    className: 'input',
    attrs: { type: 'text', value: options.currentName, maxlength: '30' }
  });
  const errorEl = el('div', { className: 'field-error' });

  modal.body.appendChild(
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: '新しい名前' }),
      input,
      errorEl
    ])
  );

  const submit = () => {
    const trimmed = input.value.trim();
    if (!trimmed) {
      errorEl.textContent = '名前を入力してください';
      input.focus();
      return;
    }
    if (trimmed !== options.currentName && options.existingNames.has(trimmed)) {
      errorEl.textContent = `「${trimmed}」は既に追加されています`;
      input.focus();
      return;
    }
    modal.close();
    options.onRenamed(trimmed);
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  });

  modal.footer.append(
    el('button', {
      className: 'btn btn-text btn-md',
      text: 'キャンセル',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    }),
    el('button', {
      className: 'btn btn-primary btn-md',
      text: '変更',
      attrs: { type: 'button' },
      onClick: submit
    })
  );

  window.setTimeout(() => {
    input.focus();
    input.select();
  }, 0);
}

export function openRoundingPickerDialog(options: {
  current: RoundingUnit;
  onSelect: (unit: RoundingUnit) => void;
}): void {
  const modal = createModal('端数の丸め単位');
  const list = el('div', { className: 'radio-list' });

  for (const opt of ROUNDING_OPTIONS) {
    const active = opt.step === options.current;
    list.appendChild(
      el(
        'button',
        {
          className: active ? 'radio-option active' : 'radio-option',
          attrs: { type: 'button' },
          onClick: () => {
            modal.close();
            options.onSelect(opt.step);
          }
        },
        [
          el('span', { text: `${opt.label}単位` }),
          active ? createIcon('check', 16) : null
        ]
      )
    );
  }

  modal.body.appendChild(list);
  modal.footer.appendChild(
    el('button', {
      className: 'btn btn-text btn-md',
      text: 'キャンセル',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    })
  );
}

export interface SessionEditorResult {
  title: string;
  members: Member[];
  roundingUnit: RoundingUnit;
  foreignCurrency?: ForeignCurrencyCode;
  exchangeRate?: number;
}

export interface ExpenseSavePayload {
  kind?: ExpenseKind;
  title: string;
  amountYen: number;
  currency?: CurrencyCode;
  originalAmount?: number;
  payerId: string;
  participantIds: string[];
  memo: string;
}

export interface RepaymentPrefill {
  fromId: string;
  toId: string;
  remainingAmountYen?: number;
}

export function openExchangeRateDialog(options: {
  foreignCurrency: ForeignCurrencyCode;
  currentRate: number;
  foreignExpenseCount: number;
  onSave: (newRate: number) => void;
}): void {
  const { foreignCurrency, currentRate, foreignExpenseCount, onSave } = options;
  const spec = getForeignCurrencySpec(foreignCurrency);
  const modal = createModal(`為替レート設定（${spec.name}）`);

  const rateInput = el('input', {
    className: 'input rate-input tabular-nums',
    attrs: {
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      placeholder: String(spec.defaultRateToJpy),
      value: String(currentRate)
    }
  });
  const rateError = el('div', { className: 'field-error' });
  const ratePreview = el('div', { className: 'rate-preview tabular-nums' });

  const updatePreview = (showError: boolean) => {
    const raw = rateInput.value;
    if (isPartialDecimalInput(raw, MAX_EXCHANGE_RATE_INT_DIGITS)) {
      if (showError) rateError.textContent = '';
      ratePreview.textContent = `目安: 1 ${spec.symbol} = ${formatExchangeRate(spec.defaultRateToJpy)}円`;
      return;
    }
    const parsed = parseExchangeRateInput(raw);
    if (!parsed.ok) {
      if (showError) rateError.textContent = parsed.error;
      ratePreview.textContent = `目安: 1 ${spec.symbol} = ${formatExchangeRate(spec.defaultRateToJpy)}円`;
      return;
    }
    if (showError) rateError.textContent = '';
    const sample100 = convertForeignToYen(100, parsed.value);
    const sample1000 = convertForeignToYen(1000, parsed.value);
    ratePreview.textContent = `換算例: ${formatForeignAmount(100, foreignCurrency)} = ${formatYen(sample100)} / ${formatForeignAmount(1000, foreignCurrency)} = ${formatYen(sample1000)}`;
  };

  rateInput.addEventListener('input', () => {
    updatePreview(true);
  });
  updatePreview(false);

  const submit = () => {
    const parsed = parseExchangeRateInput(rateInput.value);
    if (!parsed.ok) {
      rateError.textContent = parsed.error;
      rateInput.focus();
      return;
    }
    modal.close();
    onSave(parsed.value);
  };

  rateInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  });

  modal.body.append(
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: `${spec.name}（${spec.symbol}）の換算レート` }),
      el('div', { className: 'rate-input-row' }, [
        el('span', { className: 'rate-unit-text', text: `1 ${spec.symbol} =` }),
        rateInput,
        el('span', { className: 'rate-unit-text', text: '円' })
      ]),
      ratePreview,
      rateError
    ]),
    el('p', {
      className: 'field-hint',
      attrs: { style: 'margin:0;' },
      text:
        foreignExpenseCount > 0
          ? `保存すると、記録済みの${spec.name}（${foreignExpenseCount}件）も新しいレートで一括再計算されます。`
          : '外貨で記録した金額はこのレートで日本円に換算して精算されます。'
    })
  );

  modal.footer.append(
    el('button', {
      className: 'btn btn-text btn-md',
      text: 'キャンセル',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    }),
    el('button', {
      className: 'btn btn-primary btn-md',
      text: '保存',
      attrs: { type: 'button' },
      onClick: submit
    })
  );

  window.setTimeout(() => {
    rateInput.focus();
    rateInput.select();
  }, 0);
}

export function openSessionEditorDialog(options: {
  existing?: SplitSession;
  onSave: (result: SessionEditorResult) => void;
}): void {
  const { existing, onSave } = options;
  const modal = createModal(
    existing ? 'セッション設定・メンバー編集' : '新しい立て替えセッション'
  );

  const members: Member[] = existing ? existing.members.map((m) => ({ ...m })) : [];
  const usedMemberIds = new Set<string>(
    existing
      ? existing.expenses.flatMap((e) => [e.payerId, ...e.participantIds])
      : []
  );
  const existingForeignExpenseCurrencies = new Set<ForeignCurrencyCode>(
    existing
      ? existing.expenses
          .filter((e) => isForeignExpense(e))
          .map((e) => e.currency as ForeignCurrencyCode)
      : []
  );
  let roundingUnit: RoundingUnit = existing ? existing.roundingUnit : 1;
  let selectedForeignCurrency: ForeignCurrencyCode | undefined = existing?.foreignCurrency;
  const initialRate = existing?.foreignCurrency
    ? getEffectiveExchangeRate(existing) ??
      getForeignCurrencySpec(existing.foreignCurrency).defaultRateToJpy
    : FOREIGN_CURRENCIES[0].defaultRateToJpy;

  // セッション名
  const titleInput = el('input', {
    className: 'input',
    attrs: {
      type: 'text',
      placeholder: '例: 台湾旅行、京都旅行、金曜の飲み会',
      value: existing?.title ?? '',
      maxlength: '50'
    }
  });
  const titleError = el('div', { className: 'field-error' });

  // メンバー追加
  const newMemberInput = el('input', {
    className: 'input',
    attrs: {
      type: 'text',
      placeholder: '名前（スペース・カンマ区切りで複数可）',
      maxlength: '80'
    }
  });
  const membersChipGroup = el('div', { className: 'chip-group' });
  const membersError = el('div', { className: 'field-error' });

  const renderMemberChips = () => {
    membersChipGroup.replaceChildren();
    members.forEach((member, index) => {
      const chip = el('div', { className: 'chip chip-member' });
      const nameBtn = el('button', {
        text: member.name,
        attrs: {
          type: 'button',
          title: 'タップして名前を変更',
          style: 'font-weight:600; padding:0 2px;'
        },
        onClick: () => {
          openRenameMemberDialog({
            currentName: member.name,
            existingNames: new Set(members.map((m) => m.name)),
            onRenamed: (newName) => {
              members[index] = { ...member, name: newName };
              renderMemberChips();
            }
          });
        }
      });
      const closeBtn = el(
        'button',
        {
          className: 'chip-close',
          attrs: { type: 'button', 'aria-label': `${member.name}を削除` },
          onClick: () => {
            if (usedMemberIds.has(member.id)) {
              showToast(`「${member.name}」は立て替え記録で使用中のため削除できません`);
              return;
            }
            members.splice(index, 1);
            renderMemberChips();
          }
        },
        [createIcon('close', 13)]
      );
      chip.append(nameBtn, closeBtn);
      membersChipGroup.appendChild(chip);
    });
  };

  const addPendingMembersFromInput = () => {
    const raw = newMemberInput.value.trim();
    if (!raw) return;
    const names = raw
      .split(/[、,，\s　]+/)
      .map((n) => n.trim())
      .filter((n) => n.length > 0);
    for (const name of names) {
      if (members.some((m) => m.name === name)) {
        showToast(`「${name}」は既に追加されています`);
      } else {
        members.push({ id: generateId(), name });
      }
    }
    newMemberInput.value = '';
    membersError.textContent = '';
    renderMemberChips();
  };

  newMemberInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addPendingMembersFromInput();
    }
  });

  const addMemberBtn = el('button', {
    className: 'btn btn-tonal btn-md',
    text: '追加',
    attrs: { type: 'button' },
    onClick: addPendingMembersFromInput
  });

  // 通貨・為替レート設定
  const currencyChipGroup = el('div', { className: 'chip-group' });
  const rateSection = el('div', { className: 'rate-config-box' });
  const rateUnitPrefix = el('span', { className: 'rate-unit-text' });
  const rateInput = el('input', {
    className: 'input rate-input tabular-nums',
    attrs: {
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      value: String(initialRate)
    }
  });
  const ratePreview = el('div', { className: 'rate-preview tabular-nums' });
  const rateHint = el('div', { className: 'field-hint' });
  const rateError = el('div', { className: 'field-error' });

  const updateRatePreview = (showError = false) => {
    if (!selectedForeignCurrency) return;
    const spec = getForeignCurrencySpec(selectedForeignCurrency);
    rateUnitPrefix.textContent = `1 ${spec.symbol} =`;
    rateInput.placeholder = String(spec.defaultRateToJpy);
    const raw = rateInput.value;
    if (isPartialDecimalInput(raw, MAX_EXCHANGE_RATE_INT_DIGITS)) {
      if (showError) rateError.textContent = '';
      ratePreview.textContent = `目安: ${formatRateLabel(selectedForeignCurrency, spec.defaultRateToJpy)}`;
    } else {
      const parsed = parseExchangeRateInput(raw);
      if (parsed.ok) {
        if (showError) rateError.textContent = '';
        const sample100 = convertForeignToYen(100, parsed.value);
        ratePreview.textContent = `換算例: ${formatForeignAmount(100, selectedForeignCurrency)} = ${formatYen(sample100)}`;
      } else {
        if (showError) rateError.textContent = parsed.error;
        ratePreview.textContent = `目安: ${formatRateLabel(selectedForeignCurrency, spec.defaultRateToJpy)}`;
      }
    }
    rateHint.textContent =
      existingForeignExpenseCurrencies.size > 0
        ? `レートを変更すると、記録済みの${spec.name}も新しいレートで再計算されます`
        : `${spec.symbol}と¥を混在して入力でき、精算は日本円に換算します`;
  };

  rateInput.addEventListener('input', () => {
    updateRatePreview(true);
  });

  rateSection.append(
    el('label', { className: 'field-label', text: '為替レート（日本円換算）' }),
    el('div', { className: 'rate-input-row' }, [
      rateUnitPrefix,
      rateInput,
      el('span', { className: 'rate-unit-text', text: '円' })
    ]),
    ratePreview,
    rateHint,
    rateError
  );

  const renderCurrencyControls = () => {
    currencyChipGroup.replaceChildren();
    currencyChipGroup.appendChild(
      el('button', {
        className: !selectedForeignCurrency ? 'chip active' : 'chip',
        text: '日本円のみ (¥)',
        attrs: { type: 'button' },
        onClick: () => {
          if (existingForeignExpenseCurrencies.size > 0) {
            showToast('外貨の立て替え記録があるため、日本円のみには変更できません');
            return;
          }
          selectedForeignCurrency = undefined;
          rateError.textContent = '';
          renderCurrencyControls();
        }
      })
    );

    for (const spec of FOREIGN_CURRENCIES) {
      currencyChipGroup.appendChild(
        el('button', {
          className: selectedForeignCurrency === spec.code ? 'chip active' : 'chip',
          text: `${spec.name}併用 (${spec.symbol} / ¥)`,
          attrs: { type: 'button' },
          onClick: () => {
            if (
              existingForeignExpenseCurrencies.size > 0 &&
              !existingForeignExpenseCurrencies.has(spec.code)
            ) {
              showToast('既存の外貨記録と異なる通貨には変更できません');
              return;
            }
            const changed = selectedForeignCurrency !== spec.code;
            selectedForeignCurrency = spec.code;
            if (changed && (!existing || existing.foreignCurrency !== spec.code)) {
              rateInput.value = String(spec.defaultRateToJpy);
            }
            rateError.textContent = '';
            renderCurrencyControls();
          }
        })
      );
    }

    if (selectedForeignCurrency) {
      rateSection.style.display = 'flex';
      updateRatePreview();
    } else {
      rateSection.style.display = 'none';
    }
  };

  // 端数丸めチップ
  const roundingChipGroup = el('div', { className: 'chip-group' });
  const renderRoundingChips = () => {
    roundingChipGroup.replaceChildren();
    for (const opt of ROUNDING_OPTIONS) {
      roundingChipGroup.appendChild(
        el('button', {
          className: opt.step === roundingUnit ? 'chip active' : 'chip',
          text: `${opt.label}単位`,
          attrs: { type: 'button' },
          onClick: () => {
            roundingUnit = opt.step;
            renderRoundingChips();
          }
        })
      );
    }
  };

  renderMemberChips();
  renderCurrencyControls();
  renderRoundingChips();

  modal.body.append(
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: 'セッション名' }),
      titleInput,
      titleError
    ]),
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: 'メンバー（2人以上）' }),
      el('div', { className: 'input-row' }, [newMemberInput, addMemberBtn]),
      el('div', {
        className: 'field-hint',
        text: '追加済みチップをタップすると名前変更できます'
      }),
      membersChipGroup,
      membersError
    ]),
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: '通貨設定' }),
      currencyChipGroup,
      rateSection
    ]),
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: '端数の丸め単位（日本円）' }),
      roundingChipGroup
    ])
  );

  modal.footer.append(
    el('button', {
      className: 'btn btn-text btn-md',
      text: 'キャンセル',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    }),
    el('button', {
      className: 'btn btn-primary btn-md',
      text: existing ? '保存' : '作成',
      attrs: { type: 'button' },
      onClick: () => {
        addPendingMembersFromInput();

        const title = titleInput.value.trim();
        if (!title) {
          titleError.textContent = 'セッション名を入力してください';
          titleInput.focus();
          return;
        }
        titleError.textContent = '';

        if (members.length < 2) {
          membersError.textContent = 'メンバーを2人以上追加してください';
          showToast('メンバーを2人以上追加してください');
          newMemberInput.focus();
          return;
        }

        let exchangeRate: number | undefined;
        if (selectedForeignCurrency) {
          const parsedRate = parseExchangeRateInput(rateInput.value);
          if (!parsedRate.ok) {
            rateError.textContent = parsedRate.error;
            rateInput.focus();
            return;
          }
          exchangeRate = parsedRate.value;
        }

        modal.close();
        onSave({
          title,
          members,
          roundingUnit,
          foreignCurrency: selectedForeignCurrency,
          exchangeRate
        });
      }
    })
  );

  window.setTimeout(() => {
    if (!existing) titleInput.focus();
  }, 0);
}

export function openExpenseEditorDialog(options: {
  members: Member[];
  existing?: Expense;
  defaultPayerId?: string;
  foreignCurrency?: ForeignCurrencyCode;
  exchangeRate?: number;
  defaultCurrency?: CurrencyCode;
  initialKind?: ExpenseKind;
  prefillRepayment?: RepaymentPrefill;
  onSave: (payload: ExpenseSavePayload) => void;
  onDelete?: (expense: Expense) => void;
}): void {
  const {
    members,
    existing,
    defaultPayerId,
    foreignCurrency,
    exchangeRate,
    defaultCurrency,
    initialKind,
    prefillRepayment,
    onSave,
    onDelete
  } = options;
  if (members.length === 0) return;

  let selectedKind: ExpenseKind = existing
    ? isRepaymentExpense(existing)
      ? 'repayment'
      : 'expense'
    : prefillRepayment
      ? 'repayment'
      : initialKind ?? 'expense';

  const getModalTitle = () => {
    if (selectedKind === 'repayment') {
      return existing ? '事前精算を編集' : '事前精算を記録';
    }
    return existing ? '記録を編集' : '立て替えを記録';
  };

  const modal = createModal(getModalTitle());

  const foreignSpec = foreignCurrency ? getForeignCurrencySpec(foreignCurrency) : null;
  const effectiveRate =
    foreignSpec !== null
      ? typeof exchangeRate === 'number' && Number.isFinite(exchangeRate) && exchangeRate > 0
        ? exchangeRate
        : foreignSpec.defaultRateToJpy
      : undefined;

  let selectedCurrency: CurrencyCode = 'JPY';
  if (
    foreignCurrency &&
    existing &&
    isForeignExpense(existing) &&
    existing.currency === foreignCurrency
  ) {
    selectedCurrency = foreignCurrency;
  } else if (!existing && foreignCurrency) {
    // 精算タブの日本円残額から「一部精算」を開いたときは既定を日本円にしつつ NT$ へ切替可能
    if (prefillRepayment) {
      selectedCurrency = 'JPY';
    } else {
      selectedCurrency = defaultCurrency === 'JPY' ? 'JPY' : foreignCurrency;
    }
  }

  const initialAmountValue = existing
    ? selectedCurrency !== 'JPY' && typeof existing.originalAmount === 'number'
      ? String(existing.originalAmount)
      : String(existing.amountYen)
    : '';

  const remainingHintBanner =
    prefillRepayment &&
    typeof prefillRepayment.remainingAmountYen === 'number' &&
    prefillRepayment.remainingAmountYen > 0
      ? el('div', {
          className: 'repayment-hint-banner tabular-nums',
          text: `現在の精算残額: ${formatYen(prefillRepayment.remainingAmountYen)}（一部金額でも入力できます）`
        })
      : null;

  const amountLabel = el('label', { className: 'field-label' });
  const amountPrefix = el('span', { className: 'amount-prefix' });
  const amountInput = el('input', {
    className: 'input input-amount',
    attrs: {
      type: 'text',
      autocomplete: 'off',
      value: initialAmountValue
    }
  });
  const amountWrap = el('div', { className: 'amount-input-wrap' }, [
    amountPrefix,
    amountInput
  ]);
  const conversionPreview = el('div', { className: 'amount-conversion-preview tabular-nums' });
  const amountError = el('div', { className: 'field-error' });

  const updateAmountFieldUI = (showError = false) => {
    const raw = amountInput.value;
    if (foreignSpec && selectedCurrency === foreignSpec.code && effectiveRate !== undefined) {
      amountLabel.textContent =
        selectedKind === 'repayment'
          ? `送金額（${foreignSpec.name}）`
          : `金額（${foreignSpec.name}）`;
      amountPrefix.textContent = foreignSpec.symbol;
      amountWrap.classList.add('has-wide-prefix');
      amountInput.setAttribute('inputmode', 'decimal');
      amountInput.setAttribute('placeholder', foreignSpec.sampleAmount);

      if (isPartialDecimalInput(raw, MAX_AMOUNT_INT_DIGITS)) {
        if (showError) amountError.textContent = '';
        conversionPreview.textContent = `適用レート: ${formatRateLabel(foreignSpec.code, effectiveRate)}`;
      } else {
        const parsed = parseForeignAmountInput(raw, foreignSpec.symbol);
        if (parsed.ok) {
          if (showError) amountError.textContent = '';
          const yen = convertForeignToYen(parsed.value, effectiveRate);
          conversionPreview.textContent = `日本円換算: 約 ${formatYen(yen)}（${formatRateLabel(foreignSpec.code, effectiveRate)}）`;
        } else {
          if (showError) amountError.textContent = parsed.error;
          conversionPreview.textContent = `適用レート: ${formatRateLabel(foreignSpec.code, effectiveRate)}`;
        }
      }
      conversionPreview.style.display = 'block';
    } else {
      amountLabel.textContent = selectedKind === 'repayment' ? '送金額（円）' : '金額（円）';
      amountPrefix.textContent = '¥';
      amountWrap.classList.remove('has-wide-prefix');
      amountInput.setAttribute('inputmode', 'numeric');
      amountInput.setAttribute('placeholder', '3000');
      conversionPreview.style.display = 'none';

      if (showError) {
        if (raw.trim().length === 0) {
          amountError.textContent = '';
        } else {
          const parsed = parseYenAmountInput(raw);
          amountError.textContent = parsed.ok ? '' : parsed.error;
        }
      }
    }
  };

  amountInput.addEventListener('input', () => {
    updateAmountFieldUI(true);
  });

  const currencyToggleWrap = el('div', {
    className: 'segmented-control expense-currency-toggle',
    attrs: { role: 'radiogroup', 'aria-label': '入力通貨' }
  });

  const renderCurrencyToggle = () => {
    if (!foreignSpec) return;
    currencyToggleWrap.replaceChildren(
      el('button', {
        className:
          selectedCurrency === foreignSpec.code ? 'segment-btn active' : 'segment-btn',
        text: `${foreignSpec.name} (${foreignSpec.symbol})`,
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(selectedCurrency === foreignSpec.code)
        },
        onClick: () => {
          selectedCurrency = foreignSpec.code;
          amountError.textContent = '';
          renderCurrencyToggle();
          updateAmountFieldUI();
          amountInput.focus();
        }
      }),
      el('button', {
        className: selectedCurrency === 'JPY' ? 'segment-btn active' : 'segment-btn',
        text: '日本円 (¥)',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(selectedCurrency === 'JPY')
        },
        onClick: () => {
          selectedCurrency = 'JPY';
          amountError.textContent = '';
          renderCurrencyToggle();
          updateAmountFieldUI();
          amountInput.focus();
        }
      })
    );
  };

  const titleLabel = el('label', { className: 'field-label', text: '内容' });
  const titleInput = el('input', {
    className: 'input',
    attrs: {
      type: 'text',
      value: existing?.title ?? '',
      maxlength: '50'
    }
  });
  const quickChipGroup = el('div', { className: 'chip-group' });

  const renderQuickTitleChips = () => {
    const labels = selectedKind === 'repayment' ? QUICK_REPAYMENT_TITLES : QUICK_TITLES;
    titleLabel.textContent = selectedKind === 'repayment' ? '内容（任意）' : '内容';
    titleInput.placeholder =
      selectedKind === 'repayment'
        ? '例: 航空券先払い、PayPay送金（未入力で「事前精算」）'
        : '例: 夕食、タクシー代（未入力で「立て替え」）';

    quickChipGroup.replaceChildren();
    for (const label of labels) {
      quickChipGroup.appendChild(
        el('button', {
          className: 'chip',
          text: label,
          attrs: { type: 'button' },
          onClick: () => {
            titleInput.value = label;
          }
        })
      );
    }
  };

  // 通常立て替え用状態
  let selectedPayerId =
    existing && !isRepaymentExpense(existing)
      ? existing.payerId
      : defaultPayerId && members.some((m) => m.id === defaultPayerId)
        ? defaultPayerId
        : members[0].id;

  const selectedParticipantIds = new Set<string>(
    existing && !isRepaymentExpense(existing)
      ? existing.participantIds
      : members.map((m) => m.id)
  );

  // 事前精算用状態（送金した人 → 受け取った人）
  let selectedFromId =
    existing && isRepaymentExpense(existing) && members.some((m) => m.id === existing.payerId)
      ? existing.payerId
      : prefillRepayment && members.some((m) => m.id === prefillRepayment.fromId)
        ? prefillRepayment.fromId
        : selectedPayerId;

  const existingRecipientId =
    existing && isRepaymentExpense(existing)
      ? existing.participantIds.find(
          (id) => members.some((m) => m.id === id) && id !== selectedFromId
        )
      : undefined;

  let selectedToId =
    existingRecipientId ??
    (prefillRepayment &&
    members.some((m) => m.id === prefillRepayment.toId) &&
    prefillRepayment.toId !== selectedFromId
      ? prefillRepayment.toId
      : members.find((m) => m.id !== selectedFromId)?.id ?? members[0].id);

  // 通常立て替え UI
  const payerChipGroup = el('div', { className: 'chip-group' });
  const renderPayerChips = () => {
    payerChipGroup.replaceChildren();
    for (const member of members) {
      payerChipGroup.appendChild(
        el('button', {
          className: member.id === selectedPayerId ? 'chip active' : 'chip',
          text: member.name,
          attrs: { type: 'button' },
          onClick: () => {
            selectedPayerId = member.id;
            renderPayerChips();
          }
        })
      );
    }
  };

  const selectAllBtn = el('button', {
    className: 'btn btn-tonal btn-sm',
    attrs: { type: 'button' }
  });
  const participantChipGroup = el('div', { className: 'chip-group' });
  const participantError = el('div', { className: 'field-error' });

  const renderParticipantChips = () => {
    const allChecked = members.every((m) => selectedParticipantIds.has(m.id));
    selectAllBtn.textContent = allChecked ? '全員解除' : '全員選択';

    participantChipGroup.replaceChildren();
    for (const member of members) {
      const checked = selectedParticipantIds.has(member.id);
      participantChipGroup.appendChild(
        el('button', {
          className: checked ? 'chip active' : 'chip',
          text: member.name,
          attrs: { type: 'button' },
          onClick: () => {
            if (selectedParticipantIds.has(member.id)) {
              selectedParticipantIds.delete(member.id);
            } else {
              selectedParticipantIds.add(member.id);
            }
            participantError.textContent = '';
            renderParticipantChips();
          }
        })
      );
    }
  };

  selectAllBtn.addEventListener('click', () => {
    const allChecked = members.every((m) => selectedParticipantIds.has(m.id));
    selectedParticipantIds.clear();
    if (!allChecked) {
      for (const m of members) selectedParticipantIds.add(m.id);
    }
    participantError.textContent = '';
    renderParticipantChips();
  });

  // 事前精算 UI（送金元・受取先）
  const fromChipGroup = el('div', { className: 'chip-group' });
  const toChipGroup = el('div', { className: 'chip-group' });
  const repaymentPartyError = el('div', { className: 'field-error' });

  const renderRepaymentPartyChips = () => {
    fromChipGroup.replaceChildren();
    toChipGroup.replaceChildren();

    for (const member of members) {
      fromChipGroup.appendChild(
        el('button', {
          className: member.id === selectedFromId ? 'chip active' : 'chip',
          text: member.name,
          attrs: { type: 'button' },
          onClick: () => {
            if (member.id === selectedToId) {
              // 同じ人を選んだ場合は送金元と受取先を自然に入れ替える
              selectedToId = selectedFromId;
            }
            selectedFromId = member.id;
            repaymentPartyError.textContent = '';
            renderRepaymentPartyChips();
          }
        })
      );

      toChipGroup.appendChild(
        el('button', {
          className: member.id === selectedToId ? 'chip active' : 'chip',
          text: member.name,
          attrs: { type: 'button' },
          onClick: () => {
            if (member.id === selectedFromId) {
              selectedFromId = selectedToId;
            }
            selectedToId = member.id;
            repaymentPartyError.textContent = '';
            renderRepaymentPartyChips();
          }
        })
      );
    }
  };

  const expensePartiesSection = el('div', { className: 'field-group-stack' }, [
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: '立て替えた人' }),
      payerChipGroup
    ]),
    el('div', { className: 'field' }, [
      el('div', { className: 'field-label-row' }, [
        el('label', { className: 'field-label', text: '対象メンバー' }),
        selectAllBtn
      ]),
      participantChipGroup,
      participantError
    ])
  ]);

  const repaymentPartiesSection = el('div', { className: 'field-group-stack' }, [
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: '送金した人（支払）' }),
      fromChipGroup
    ]),
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: '受け取った人（受取）' }),
      toChipGroup,
      repaymentPartyError
    ]),
    el('div', {
      className: 'field-hint',
      text: '※ 事前精算は総費用（立て替え合計）には含めず、精算残額から差し引かれます'
    })
  ]);

  // 種別トグル（立て替え / 事前精算）
  const kindToggleWrap = el('div', {
    className: 'segmented-control',
    attrs: { role: 'radiogroup', 'aria-label': '記録の種別' }
  });

  const syncKindUI = () => {
    modal.setTitle(getModalTitle());
    kindToggleWrap.replaceChildren(
      el('button', {
        className: selectedKind === 'expense' ? 'segment-btn active' : 'segment-btn',
        text: '立て替え',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(selectedKind === 'expense')
        },
        onClick: () => {
          if (selectedKind === 'expense') return;
          selectedKind = 'expense';
          syncKindUI();
        }
      }),
      el('button', {
        className: selectedKind === 'repayment' ? 'segment-btn active' : 'segment-btn',
        text: '事前精算（送金）',
        attrs: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(selectedKind === 'repayment')
        },
        onClick: () => {
          if (selectedKind === 'repayment') return;
          selectedKind = 'repayment';
          syncKindUI();
        }
      })
    );

    if (remainingHintBanner) {
      remainingHintBanner.style.display = selectedKind === 'repayment' ? 'block' : 'none';
    }
    expensePartiesSection.style.display = selectedKind === 'expense' ? 'flex' : 'none';
    repaymentPartiesSection.style.display = selectedKind === 'repayment' ? 'flex' : 'none';
    updateAmountFieldUI();
    renderQuickTitleChips();
  };

  const memoInput = el('input', {
    className: 'input',
    attrs: {
      type: 'text',
      placeholder: '任意メモ（例: 割り勘対象外あり）',
      value: existing?.memo ?? '',
      maxlength: '100'
    }
  });

  if (foreignSpec) {
    renderCurrencyToggle();
  }
  renderPayerChips();
  renderParticipantChips();
  renderRepaymentPartyChips();
  syncKindUI();

  if (members.length >= 2) {
    modal.body.appendChild(kindToggleWrap);
  }
  if (remainingHintBanner) {
    modal.body.appendChild(remainingHintBanner);
  }
  modal.body.append(
    el('div', { className: 'field' }, [
      amountLabel,
      foreignSpec ? currencyToggleWrap : null,
      amountWrap,
      conversionPreview,
      amountError
    ]),
    expensePartiesSection,
    repaymentPartiesSection,
    el('div', { className: 'field' }, [
      titleLabel,
      titleInput,
      quickChipGroup
    ]),
    el('div', { className: 'field' }, [
      el('label', { className: 'field-label', text: 'メモ（任意）' }),
      memoInput
    ])
  );

  if (existing && onDelete) {
    modal.footer.appendChild(
      el('button', {
        className: 'btn btn-danger-text btn-md modal-footer-spacer',
        text: '削除',
        attrs: { type: 'button' },
        onClick: () => {
          openConfirmDialog({
            title: isRepaymentExpense(existing)
              ? '事前精算を削除しますか？'
              : '記録を削除しますか？',
            message: `「${existing.title}」を削除します。`,
            confirmLabel: '削除',
            danger: true,
            onConfirm: () => {
              modal.close();
              onDelete(existing);
            }
          });
        }
      })
    );
  }

  modal.footer.append(
    el('button', {
      className: 'btn btn-text btn-md',
      text: 'キャンセル',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    }),
    el('button', {
      className: 'btn btn-primary btn-md',
      text: existing ? '更新' : '記録する',
      attrs: { type: 'button' },
      onClick: () => {
        let amountYen = 0;
        let currency: CurrencyCode | undefined;
        let originalAmount: number | undefined;

        if (foreignSpec && selectedCurrency === foreignSpec.code && effectiveRate !== undefined) {
          const parsedForeign = parseForeignAmountInput(amountInput.value, foreignSpec.symbol);
          if (!parsedForeign.ok) {
            amountError.textContent = parsedForeign.error;
            amountInput.focus();
            return;
          }
          currency = foreignSpec.code;
          originalAmount = parsedForeign.value;
          amountYen = convertForeignToYen(parsedForeign.value, effectiveRate);
        } else {
          const parsedYen = parseYenAmountInput(amountInput.value);
          if (!parsedYen.ok) {
            amountError.textContent = parsedYen.error;
            amountInput.focus();
            return;
          }
          amountYen = parsedYen.value;
        }
        amountError.textContent = '';

        const memo = memoInput.value.trim();

        if (selectedKind === 'repayment') {
          if (!selectedFromId || !selectedToId || selectedFromId === selectedToId) {
            repaymentPartyError.textContent = '送金した人と受け取った人は別のメンバーを選んでください';
            showToast('送金元と受取先は別のメンバーを選んでください');
            return;
          }
          const title = titleInput.value.trim() || '事前精算';
          modal.close();
          onSave({
            kind: 'repayment',
            title,
            amountYen,
            currency,
            originalAmount,
            payerId: selectedFromId,
            participantIds: [selectedToId],
            memo
          });
          return;
        }

        const participants = members
          .map((m) => m.id)
          .filter((id) => selectedParticipantIds.has(id));
        if (participants.length === 0) {
          participantError.textContent = '対象メンバーを1人以上選んでください';
          showToast('対象メンバーを1人以上選んでください');
          return;
        }

        const title = titleInput.value.trim() || '立て替え';

        modal.close();
        onSave({
          kind: 'expense',
          title,
          amountYen,
          currency,
          originalAmount,
          payerId: selectedPayerId,
          participantIds: participants,
          memo
        });
      }
    })
  );

  window.setTimeout(() => {
    if (!existing) amountInput.focus();
  }, 0);
}

function formatSyncTime(timestamp: number | null): string {
  if (!timestamp) return '未同期';
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function createAvatarNode(
  displayName: string,
  photoURL: string | null,
  sizeClass: string
): HTMLElement {
  const initial = (displayName.trim()[0] || 'G').toUpperCase();
  const wrap = el('span', { className: `account-avatar ${sizeClass}` });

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
      wrap.replaceChildren(document.createTextNode(initial));
    });
    wrap.appendChild(img);
  } else {
    wrap.textContent = initial;
  }

  return wrap;
}

function openSignOutConfirmDialog(cloudSync: CloudSyncManager, onDone: () => void): void {
  const modal = createModal('ログアウトしますか？');
  const clearCheckbox = el('input', {
    attrs: { type: 'checkbox', id: 'wp-clear-local-on-signout' }
  });

  modal.body.append(
    el('p', {
      className: 'account-desc',
      text: 'クラウドとの同期を停止します。クラウド上のデータはアカウントに残るため、再ログインすればいつでも復元できます。'
    }),
    el('label', { className: 'account-checkbox-row' }, [
      clearCheckbox,
      el('span', {
        text: 'この端末（ブラウザ）のローカルデータも消去する（共有PC向け）'
      })
    ])
  );

  modal.footer.append(
    el('button', {
      className: 'btn btn-text btn-md',
      text: 'キャンセル',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    }),
    el('button', {
      className: 'btn btn-danger btn-md',
      text: 'ログアウト',
      attrs: { type: 'button' },
      onClick: async () => {
        const clearLocalData = clearCheckbox.checked;
        modal.close();
        await cloudSync.signOut({ clearLocalData });
        showToast(
          clearLocalData
            ? 'ログアウトし、端末のデータを消去しました'
            : 'ログアウトしました'
        );
        onDone();
      }
    })
  );
}

export function openAccountDialog(cloudSync: CloudSyncManager): void {
  let unsubscribe: (() => void) | null = null;
  let signingIn = false;

  const modal = createModal('Google アカウント連携', () => {
    unsubscribe?.();
    unsubscribe = null;
  });

  const renderContent = (state: CloudSyncState) => {
    modal.body.replaceChildren();
    modal.footer.replaceChildren();

    if (!state.configured) {
      modal.body.append(
        el('div', { className: 'account-notice-card' }, [
          el('div', { className: 'account-notice-head' }, [
            createIcon('cloudOff', 18),
            el('strong', { text: 'Firebase 設定が未完了です' })
          ]),
          el('p', {
            className: 'account-desc',
            text: '現在はオフライン（このブラウザのローカル保存のみ）で動作しています。Google アカウントにデータを紐づけるには、Firebase プロジェクトを作成して環境変数を設定してください。'
          }),
          el('ol', { className: 'account-steps' }, [
            el('li', {
              text: 'Firebase コンソールでプロジェクトを作成し、Google ログインと Firestore を有効化'
            }),
            el('li', {
              text: 'プロジェクト直下の .env.example を .env.local にコピーして各キーを設定'
            }),
            el('li', {
              text: '開発サーバー（またはビルド）を再起動するとログインボタンが有効になります'
            })
          ]),
          el('p', {
            className: 'field-hint',
            text: '詳しい手順はリポジトリ内の FIREBASE_SETUP.md を参照してください。'
          })
        ])
      );

      modal.footer.append(
        el('button', {
          className: 'btn btn-primary btn-md',
          text: '閉じる',
          attrs: { type: 'button' },
          onClick: () => modal.close()
        })
      );
      return;
    }

    if (!state.user) {
      modal.body.append(
        el('div', { className: 'account-intro-card' }, [
          el('div', { className: 'account-notice-head' }, [
            createIcon('cloud', 18),
            el('strong', { text: 'Google アカウントで自動同期' })
          ]),
          el('p', {
            className: 'account-desc',
            text: 'ログインすると、立て替えセッションがあなたの Google アカウント（Cloud Firestore）に紐づき、PC とスマホ間でリアルタイム同期されます。'
          }),
          el('ul', { className: 'account-benefits' }, [
            el('li', { text: '現在この端末に保存されているセッションも自動で統合されます' }),
            el('li', { text: 'オフラインで編集した内容も、接続復帰時に自動同期されます' }),
            el('li', { text: 'ログインしなくても従来どおりオフライン完結で利用できます' })
          ])
        ])
      );

      if (state.errorMessage) {
        modal.body.appendChild(
          el('div', { className: 'account-error-box', text: state.errorMessage })
        );
      }

      const signInBtn = el(
        'button',
        {
          className: 'btn btn-primary btn-lg account-google-btn',
          attrs: { type: 'button', ...(signingIn ? { disabled: 'true' } : {}) },
          onClick: async () => {
            if (signingIn) return;
            signingIn = true;
            renderContent(cloudSync.getState());
            const result = await cloudSync.signInWithGoogle();
            signingIn = false;
            if (result.ok) {
              showToast('Google アカウントでログインしました');
              modal.close();
              return;
            }
            if (!result.cancelled && result.message) {
              showToast(result.message);
            }
            renderContent(cloudSync.getState());
          }
        },
        [
          createIcon('user', 17),
          signingIn ? 'ログイン中...' : 'Google アカウントでログイン'
        ]
      );
      modal.body.appendChild(signInBtn);

      modal.footer.append(
        el('button', {
          className: 'btn btn-text btn-md',
          text: '閉じる',
          attrs: { type: 'button' },
          onClick: () => modal.close()
        })
      );
      return;
    }

    // ログイン済み表示
    const user = state.user;
    let statusLabel = 'クラウドと同期済み';
    let statusClass = 'done';
    if (state.status === 'syncing') {
      statusLabel = '同期中...';
      statusClass = 'neutral';
    } else if (state.status === 'offline') {
      statusLabel = 'オフライン（復帰時に自動同期）';
      statusClass = 'pending';
    } else if (state.status === 'error') {
      statusLabel = '同期エラー';
      statusClass = 'error';
    }

    modal.body.append(
      el('div', { className: 'account-profile-card' }, [
        createAvatarNode(user.displayName, user.photoURL, 'lg'),
        el('div', { className: 'account-profile-info' }, [
          el('div', { className: 'account-profile-name', text: user.displayName }),
          user.email
            ? el('div', { className: 'account-profile-email', text: user.email })
            : null
        ])
      ]),
      el('div', { className: 'account-status-card' }, [
        el('div', { className: 'account-status-row' }, [
          el('span', { className: 'field-label', text: '同期ステータス' }),
          el('span', {
            className: `status-badge ${statusClass}`,
            text: statusLabel
          })
        ]),
        el('div', { className: 'account-status-row' }, [
          el('span', { className: 'field-label', text: '最終同期' }),
          el('span', {
            className: 'account-sync-time tabular-nums',
            text: formatSyncTime(state.lastSyncedAt)
          })
        ])
      ])
    );

    if (state.errorMessage) {
      modal.body.appendChild(
        el('div', { className: 'account-error-box', text: state.errorMessage })
      );
    }

    modal.footer.append(
      el(
        'button',
        {
          className: 'btn btn-danger-text btn-md modal-footer-spacer',
          attrs: { type: 'button' },
          onClick: () => {
            openSignOutConfirmDialog(cloudSync, () => modal.close());
          }
        },
        [createIcon('logOut', 15), 'ログアウト']
      ),
      el(
        'button',
        {
          className: 'btn btn-outlined btn-md',
          attrs: {
            type: 'button',
            ...(state.status === 'syncing' ? { disabled: 'true' } : {})
          },
          onClick: async () => {
            const ok = await cloudSync.syncNow();
            showToast(ok ? '最新のデータに同期しました' : '同期できませんでした');
          }
        },
        [createIcon('refresh', 15), '今すぐ同期']
      ),
      el('button', {
        className: 'btn btn-primary btn-md',
        text: '閉じる',
        attrs: { type: 'button' },
        onClick: () => modal.close()
      })
    );
  };

  renderContent(cloudSync.getState());
  unsubscribe = cloudSync.subscribeState((next) => {
    renderContent(next);
  });
}

export function openHelpDialog(): void {
  const modal = createModal('ワリポケの使い方');

  const steps: Array<{ num: string; title: string; desc: string }> = [
    {
      num: '1',
      title: 'セッションを作成',
      desc: '「新しい立て替え」から旅行や飲み会の名前とメンバー（2人以上）を登録します。名前はスペースやカンマ区切りでまとめて追加できます。'
    },
    {
      num: '2',
      title: '立て替えを記録',
      desc: '「立て替えを記録」から金額・内容・立て替えた人・対象メンバーを入力します。全員だけでなく一部のメンバーだけの割り勘にも対応しています。'
    },
    {
      num: '3',
      title: '精算＆結果を共有',
      desc: '最小回数の送金ルートが自動計算されます。送金カードをタップすると精算済みチェックが付き、結果をコピー・LINE等でそのまま共有できます。'
    }
  ];

  const tips: Array<{ title: string; desc: string }> = [
    {
      title: '事前部分精算（先払い・一部返済）',
      desc: '精算前にメンバー間で一部金額を先に渡したときは「事前精算」として記録できます。総費用には含めず、精算残額から自動で差し引かれます。'
    },
    {
      title: '外貨入力（台湾ドル NT$）＆レート変更',
      desc: 'セッション設定で台湾ドル併用を選ぶと、NT$ と日本円を混在して記録できます。為替レートは後から変更でき、記録済みの NT$ も自動で一括再計算されます。'
    },
    {
      title: '端数の丸め単位（1円 / 10円 / 100円）',
      desc: '合計金額カード右上の「端数」ボタンから切替できます。丸めた場合は調整前の金額もあわせて確認できます。'
    },
    {
      title: '記録の編集・削除・メンバー名変更',
      desc: '立て替えカードをタップすると編集・削除できます。メンバー設定で名前チップをタップすると、過去記録を含めて一括で名前変更できます。'
    },
    {
      title: '完了（アーカイブ）で整理',
      desc: 'すべての精算が終わったらセッションを完了にすると、「完了済み」タブへ移動して一覧がすっきりします。'
    },
    {
      title: '招待 URL で複数人と共同編集',
      desc: '詳細画面の「共有」ボタンから招待 URL を発行して LINE 等で送ると、受け取ったメンバーはログイン不要でリアルタイムに立て替えを追加できます。'
    },
    {
      title: 'オフライン動作＆Google 同期',
      desc: 'ログインなしでもオフライン完結で使えます。ヘッダーから Google アカウントでログインすると、PC・スマホ間でリアルタイム同期されます。'
    },
    {
      title: 'バックアップ（エクスポート／インポート）',
      desc: '一覧画面右上のメニューから全セッションを JSON ファイルに書き出せます。機種変更やブラウザのデータ消去に備えたバックアップや、書き出したファイルからの復元（インポート）に使えます。詳細画面のメニューからは、そのセッションだけの書き出しもできます。'
    }
  ];

  modal.body.append(
    el('section', { className: 'help-section' }, [
      el('div', { className: 'help-section-head' }, [
        el('h3', { className: 'help-section-title', text: 'かんたん 3 ステップ' }),
        el('span', { className: 'eyebrow', text: 'QUICK START' })
      ]),
      el(
        'ol',
        { className: 'help-step-list' },
        steps.map((step) =>
          el('li', { className: 'help-step-item' }, [
            el('span', { className: 'help-step-badge tabular-nums', text: step.num }),
            el('div', { className: 'help-step-content' }, [
              el('div', { className: 'help-step-title', text: step.title }),
              el('p', { className: 'help-step-desc', text: step.desc })
            ])
          ])
        )
      )
    ]),
    el('section', { className: 'help-section' }, [
      el('div', { className: 'help-section-head' }, [
        el('h3', { className: 'help-section-title', text: '便利な機能' }),
        el('span', { className: 'eyebrow', text: 'TIPS' })
      ]),
      el(
        'div',
        { className: 'help-tip-list' },
        tips.map((tip) =>
          el('div', { className: 'help-tip-card' }, [
            el('div', { className: 'help-tip-title', text: tip.title }),
            el('p', { className: 'help-tip-desc', text: tip.desc })
          ])
        )
      )
    ])
  );

  modal.footer.append(
    el('button', {
      className: 'btn btn-primary btn-md',
      text: '閉じる',
      attrs: { type: 'button' },
      onClick: () => modal.close()
    })
  );
}

async function copyStringToClipboard(text: string): Promise<boolean> {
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

export function openShareSessionDialog(options: {
  session: SplitSession;
  onPublished?: (shareId: string) => void;
}): void {
  const { session, onPublished } = options;
  const modal = createModal('共同編集・招待リンク');

  let currentShareId: string | undefined = session.sharedId;
  let publishing = false;
  let errorMessage: string | null = null;

  const renderContent = () => {
    modal.body.replaceChildren();
    modal.footer.replaceChildren();

    if (!isFirebaseConfigured()) {
      modal.body.append(
        el('div', { className: 'account-notice-card' }, [
          el('div', { className: 'account-notice-head' }, [
            createIcon('cloudOff', 18),
            el('strong', { text: 'Firebase 設定が未完了です' })
          ]),
          el('p', {
            className: 'account-desc',
            text: '複数人での共同編集リンクを使うには、Firebase（Firestore）の設定が必要です。FIREBASE_SETUP.md を参考に環境変数と firestore.rules を設定してください。'
          })
        ])
      );
      modal.footer.append(
        el('button', {
          className: 'btn btn-primary btn-md',
          text: '閉じる',
          attrs: { type: 'button' },
          onClick: () => modal.close()
        })
      );
      return;
    }

    if (!currentShareId) {
      modal.body.append(
        el('div', { className: 'account-intro-card' }, [
          el('div', { className: 'account-notice-head' }, [
            createIcon('link', 18),
            el('strong', { text: '招待 URL でみんなと共同編集' })
          ]),
          el('p', {
            className: 'account-desc',
            text: `「${session.title}」の招待 URL を発行します。URL を受け取ったメンバーはログイン不要で立て替えの追加・編集・精算確認がリアルタイムにできます。`
          }),
          el('ul', { className: 'account-benefits' }, [
            el('li', { text: 'メンバーが同時に立て替えを入力しても上書き競合しません' }),
            el('li', { text: 'URL を開いたメンバーのアプリ一覧にも自動で保存されます' }),
            el('li', { text: '招待 URL は推測困難なランダム ID で発行されます' })
          ])
        ])
      );

      if (errorMessage) {
        modal.body.appendChild(
          el('div', { className: 'account-error-box', text: errorMessage })
        );
      }

      modal.body.appendChild(
        el(
          'button',
          {
            className: 'btn btn-primary btn-lg account-google-btn',
            attrs: { type: 'button', ...(publishing ? { disabled: 'true' } : {}) },
            onClick: async () => {
              if (publishing) return;
              publishing = true;
              errorMessage = null;
              renderContent();
              try {
                const shareId = await publishSessionAsShared(session);
                currentShareId = shareId;
                publishing = false;
                onPublished?.(shareId);
                showToast('招待 URL を作成しました');
                renderContent();
              } catch (err) {
                publishing = false;
                errorMessage = formatSharedError(err);
                renderContent();
              }
            }
          },
          [
            createIcon('link', 17),
            publishing ? '招待 URL を作成中...' : '招待 URL を作成する'
          ]
        )
      );

      modal.footer.append(
        el('button', {
          className: 'btn btn-text btn-md',
          text: 'キャンセル',
          attrs: { type: 'button' },
          onClick: () => modal.close()
        })
      );
      return;
    }

    const shareUrl = buildShareUrl(currentShareId);
    const urlInput = el('input', {
      className: 'input share-url-input',
      attrs: {
        type: 'text',
        readonly: 'true',
        value: shareUrl,
        'aria-label': '招待 URL'
      },
      onClick: () => {
        urlInput.select();
      }
    });

    modal.body.append(
      el('div', { className: 'account-intro-card' }, [
        el('div', { className: 'account-notice-head' }, [
          createIcon('link', 18),
          el('strong', { text: '共有中（リアルタイム共同編集）' })
        ]),
        el('p', {
          className: 'account-desc',
          text: 'この URL を LINE グループ等に送ると、受け取ったメンバー全員がログイン不要で立て替え記録の追加・精算確認ができます。'
        })
      ]),
      el('div', { className: 'field' }, [
        el('label', { className: 'field-label', text: '招待 URL' }),
        urlInput,
        el('div', {
          className: 'field-hint',
          text: '※ URL を知っている人は誰でもこのセッションを編集できます。公開 SNS 等への貼り付けにご注意ください。'
        })
      ]),
      el('div', { className: 'share-actions' }, [
        el(
          'button',
          {
            className: 'btn btn-outlined btn-lg',
            attrs: { type: 'button' },
            onClick: async () => {
              const ok = await copyStringToClipboard(shareUrl);
              showToast(ok ? '招待 URL をコピーしました' : 'コピーに失敗しました');
            }
          },
          [createIcon('copy', 16), 'URL をコピー']
        ),
        el(
          'button',
          {
            className: 'btn btn-primary btn-lg',
            attrs: { type: 'button' },
            onClick: async () => {
              const shareText = `【ワリポケ】「${session.title}」の割り勘に参加してください\n${shareUrl}`;
              if (typeof navigator.share === 'function') {
                try {
                  await navigator.share({
                    title: `【ワリポケ】${session.title}`,
                    text: `「${session.title}」の立て替えを共同編集できます`,
                    url: shareUrl
                  });
                  return;
                } catch (err) {
                  if (err instanceof DOMException && err.name === 'AbortError') {
                    return;
                  }
                }
              }
              const ok = await copyStringToClipboard(shareText);
              showToast(
                ok ? '共有未対応のため招待文をコピーしました' : '共有できませんでした'
              );
            }
          },
          [createIcon('share', 16), 'LINE等で招待']
        )
      ])
    );

    modal.footer.append(
      el('button', {
        className: 'btn btn-primary btn-md',
        text: '閉じる',
        attrs: { type: 'button' },
        onClick: () => modal.close()
      })
    );
  };

  renderContent();
}
