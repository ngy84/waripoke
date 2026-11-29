import './styles/main.css';
import { registerSW } from 'virtual:pwa-register';
import { CloudSyncManager } from './data/cloudSyncManager';
import { SessionRepository } from './data/sessionRepository';
import { initTheme } from './data/themePreference';
import { showToast } from './ui/dom';
import { renderSessionDetailView } from './ui/sessionDetailView';
import { renderSessionListView } from './ui/sessionListView';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

initTheme();

// Service Worker を登録（オフライン動作＆自動更新）
registerSW({
  immediate: true,
  onOfflineReady() {
    showToast('オフラインでも利用できるようになりました');
  }
});

const root = document.getElementById('app');
if (!root) {
  throw new Error('#app element not found');
}

const repository = new SessionRepository();
const cloudSync = new CloudSyncManager(repository);
cloudSync.init();

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let currentViewRefresh: (() => void) | null = null;
let pendingRefresh = false;

function refreshCurrentViewSafely(): void {
  if (document.querySelector('.modal-backdrop')) {
    pendingRefresh = true;
    return;
  }
  pendingRefresh = false;
  currentViewRefresh?.();
}

// モーダルが閉じられたタイミングで保留中の同期反映を安全に描画する
const modalObserver = new MutationObserver(() => {
  if (pendingRefresh && !document.querySelector('.modal-backdrop')) {
    pendingRefresh = false;
    currentViewRefresh?.();
  }
});
modalObserver.observe(document.body, { childList: true });

cloudSync.subscribeDataChange(() => {
  refreshCurrentViewSafely();
});

cloudSync.subscribeState(() => {
  refreshCurrentViewSafely();
});

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event as BeforeInstallPromptEvent;
  refreshCurrentViewSafely();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  showToast('ホーム画面に追加されました');
  refreshCurrentViewSafely();
});

function navigateToList(): void {
  if (window.location.hash !== '' && window.location.hash !== '#/') {
    window.location.hash = '#/';
  } else {
    renderRoute();
  }
}

function navigateToSession(sessionId: string): void {
  window.location.hash = `#/session/${encodeURIComponent(sessionId)}`;
}

function getSessionIdFromHash(): string | null {
  const match = window.location.hash.match(/^#\/session\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function renderRoute(): void {
  pendingRefresh = false;
  const sessionId = getSessionIdFromHash();
  if (sessionId) {
    const handle = renderSessionDetailView({
      root: root!,
      repository,
      sessionId,
      onBack: navigateToList
    });
    currentViewRefresh = handle.refresh;
  } else {
    const handle = renderSessionListView({
      root: root!,
      repository,
      cloudSync,
      onOpenSession: navigateToSession,
      canInstallPwa: () => deferredInstallPrompt !== null,
      onRequestInstallPwa: async () => {
        if (!deferredInstallPrompt) return;
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = null;
        await promptEvent.prompt();
        await promptEvent.userChoice;
        refreshCurrentViewSafely();
      }
    });
    currentViewRefresh = handle.refresh;
  }
}

window.addEventListener('hashchange', renderRoute);
renderRoute();
