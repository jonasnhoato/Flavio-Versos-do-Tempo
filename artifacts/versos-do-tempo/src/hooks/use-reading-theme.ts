import { useEffect, useState } from 'react';

export type ReadingTheme = 'dark' | 'sepia';
const KEY = 'versos-do-tempo-theme-v1';

function readTheme(): ReadingTheme {
  try {
    return window.localStorage.getItem(KEY) === 'sepia' ? 'sepia' : 'dark';
  } catch {
    return 'dark';
  }
}

function applyTheme(theme: ReadingTheme) {
  if (theme === 'sepia') {
    document.documentElement.setAttribute('data-theme', 'sepia');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

const listeners = new Set<(t: ReadingTheme) => void>();

export function useReadingTheme() {
  const [theme, setTheme] = useState<ReadingTheme>(() => {
    const initial = readTheme();
    applyTheme(initial);
    return initial;
  });

  useEffect(() => {
    listeners.add(setTheme);
    return () => {
      listeners.delete(setTheme);
    };
  }, []);

  const toggle = () => {
    const next: ReadingTheme = theme === 'dark' ? 'sepia' : 'dark';
    applyTheme(next);
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      // ignore
    }
    listeners.forEach((fn) => fn(next));
  };

  return { theme, isSepia: theme === 'sepia', toggle };
}
