import { useEffect } from 'react';
import { resolveDark, useSettings } from '@/stores/settings';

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
    document.documentElement.style.setProperty('--app-font-size', `${fontSize}px`);
  }, [fontSize]);
}
