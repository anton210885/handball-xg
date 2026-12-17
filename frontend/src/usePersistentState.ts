import { Dispatch, SetStateAction, useEffect, useState } from "react";

/** Wie useState, aber der Wert bleibt in diesem Browser-Tab erhalten (sessionStorage),
 *  auch wenn man die Seite verlässt und zurückkommt. Ohne key verhält es sich wie useState. */
export function usePersistentState<T>(key: string | undefined, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    if (key) {
      try {
        const raw = sessionStorage.getItem(key);
        if (raw !== null) return JSON.parse(raw) as T;
      } catch { /* beschädigt oder nicht verfügbar */ }
    }
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useEffect(() => {
    if (!key) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch { /* Speicher voll: dann eben nicht merken */ }
  }, [key, value]);
  return [value, setValue];
}
