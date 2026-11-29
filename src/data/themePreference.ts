const THEME_KEY = 'waripoke_theme';

export type ThemeMode = 'light' | 'dark';

export function getEffectiveTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  if (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function applyTheme(theme: ThemeMode): void {
  if (theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }

  const metaTheme = document.querySelectorAll('meta[name="theme-color"]');
  metaTheme.forEach((meta) => {
    meta.setAttribute('content', theme === 'dark' ? '#09090B' : '#F7F7F8');
  });
}

export function initTheme(): ThemeMode {
  const theme = getEffectiveTheme();
  applyTheme(theme);
  return theme;
}

export function toggleTheme(): ThemeMode {
  const current = getEffectiveTheme();
  const next: ThemeMode = current === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // ignore storage errors
  }
  applyTheme(next);
  return next;
}
