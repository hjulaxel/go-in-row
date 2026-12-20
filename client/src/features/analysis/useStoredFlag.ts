import { useCallback, useState } from 'react';

/** A boolean UI setting remembered in localStorage (falls back to memory when storage is unavailable). */
export function useStoredFlag(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? initial : raw === '1';
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v: boolean) => {
      setValue(v);
      try {
        window.localStorage.setItem(key, v ? '1' : '0');
      } catch {
        // Storage disabled: the setting lasts for this page view only.
      }
    },
    [key],
  );
  return [value, set];
}
