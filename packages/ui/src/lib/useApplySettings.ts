import { useEffect } from 'react';
import { DEFAULT_FONT_SIZE, resolveDark, useSettings } from '@/stores/settings';

/** Mirrors theme and font size settings onto <html>. */
export function useApplySettings(): void {
  const theme = useSettings((s) => s.theme);
  const fontSize = useSettings((s) => s.fontSize);

  useEffect(() => {
    const apply = () => document.documentElement.classList.toggle('dark', resolveDark(theme));
    apply();
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--app-font-size', `${fontSize}px`);
    // Sizes in rem follow: 16px is the design size at the default of 13.
    root.fontSize = `${(16 * fontSize) / DEFAULT_FONT_SIZE}px`;
  }, [fontSize]);
}
