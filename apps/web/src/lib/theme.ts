export type ThemeChoice = 'light' | 'dark' | 'system';

export const THEME_KEY = 'simos.theme';

export function getTheme(): ThemeChoice {
  const stored = localStorage.getItem(THEME_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'light') return 'light';
  if (choice === 'dark') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(choice: ThemeChoice): void {
  const resolved = resolveTheme(choice);
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  document.documentElement.style.colorScheme = resolved;
  window.dispatchEvent(new Event('simos-theme'));
}

export function setTheme(choice: ThemeChoice): void {
  localStorage.setItem(THEME_KEY, choice);
  applyTheme(choice);
}

/** Memanggil ulang tema saat OS berganti, hanya ketika pilihan = sistem. */
export function watchSystemTheme(apply: () => void): () => void {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = () => {
    if (getTheme() === 'system') apply();
  };
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}
