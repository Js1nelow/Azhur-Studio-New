import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

declare global {
  interface Window {
    COUNTER_ID?: string | number;
    ym?: (...args: unknown[]) => void;
    __yandexMetrikaInitialized?: boolean;
    __yandexMetrikaLastUrl?: string;
  }
}

function getNumericCounterId(): number | null {
  const raw = typeof window !== 'undefined' ? window.COUNTER_ID : undefined;
  if (raw !== undefined && /^\d+$/.test(String(raw))) {
    return Number(raw);
  }
  return null;
}

export function reachMetrikaGoal(goal: string) {
  const id = getNumericCounterId();
  if (id && typeof window.ym === 'function') {
    window.ym(id, 'reachGoal', goal);
  }
}

export function YandexMetrika() {
  const location = useLocation();

  useEffect(() => {
    const id = getNumericCounterId();
    if (!id) return;

    const url = window.location.href;
    if (window.__yandexMetrikaLastUrl === url) return;

    window.ym?.(id, 'hit', url, {
      title: document.title,
      referer: window.__yandexMetrikaLastUrl || document.referrer,
    });
    window.__yandexMetrikaLastUrl = url;
  }, [location.pathname, location.search, location.hash]);

  return null;
}
