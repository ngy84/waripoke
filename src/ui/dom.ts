export interface ElementOptions {
  className?: string;
  text?: string;
  attrs?: Record<string, string>;
  onClick?: (event: MouseEvent) => void;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElementOptions = {},
  children: Array<Node | string | null | undefined | false> = []
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) {
    node.className = options.className;
  }
  if (options.text !== undefined) {
    node.textContent = options.text;
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      node.setAttribute(key, value);
    }
  }
  if (options.onClick) {
    const handler = options.onClick;
    node.addEventListener('click', (e) => handler(e as MouseEvent));
  }
  for (const child of children) {
    if (!child) continue;
    if (typeof child === 'string') {
      node.appendChild(document.createTextNode(child));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function amountSizeClass(baseClass: string, formatted: string): string {
  const len = formatted.length;
  if (len >= 17) return `${baseClass} is-xlong`;
  if (len >= 13) return `${baseClass} is-long`;
  return baseClass;
}

let toastContainer: HTMLDivElement | null = null;

export function showToast(message: string, durationMs = 2400): void {
  if (!toastContainer) {
    toastContainer = el('div', {
      className: 'toast-container',
      attrs: { role: 'status', 'aria-live': 'polite' }
    });
    document.body.appendChild(toastContainer);
  }
  const toast = el('div', { className: 'toast', text: message });
  toastContainer.appendChild(toast);
  window.setTimeout(() => {
    toast.remove();
  }, durationMs);
}

export interface PopupMenuItem {
  label: string;
  danger?: boolean;
  onSelect: () => void;
}

export function openPopupMenu(anchor: HTMLElement, items: PopupMenuItem[]): void {
  const backdrop = el('div', { className: 'popup-backdrop' });
  const menu = el('div', { className: 'popup-menu', attrs: { role: 'menu' } });

  const close = () => {
    backdrop.remove();
    menu.remove();
    window.removeEventListener('keydown', onKeyDown);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };

  for (const item of items) {
    const btn = el('button', {
      className: item.danger ? 'popup-item danger' : 'popup-item',
      text: item.label,
      attrs: { type: 'button', role: 'menuitem' },
      onClick: () => {
        close();
        item.onSelect();
      }
    });
    menu.appendChild(btn);
  }

  backdrop.addEventListener('click', close);
  window.addEventListener('keydown', onKeyDown);

  document.body.appendChild(backdrop);
  document.body.appendChild(menu);

  // アンカー付近に画面外へはみ出さないよう配置
  const anchorRect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;

  let left = anchorRect.right - menuRect.width;
  if (left < margin) left = margin;
  if (left + menuRect.width > window.innerWidth - margin) {
    left = window.innerWidth - menuRect.width - margin;
  }

  let top = anchorRect.bottom + 4;
  if (top + menuRect.height > window.innerHeight - margin) {
    top = Math.max(margin, anchorRect.top - menuRect.height - 4);
  }

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}
