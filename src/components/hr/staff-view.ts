import { createContext, useLayoutEffect, useState } from "react";
export const StaffView = createContext<{ view: string; change: (view: string) => void } | null>(null);
// In-memory only. No names or search terms in URLs, IndexedDB or localStorage.
let owner = "";
const values = new Map<string, unknown>();
export function useStaffMemory<T>(scope: string, key: string, initial: T) {
  const [value, set] = useState<T>(() =>
    scope === owner && values.has(key) ? (values.get(key) as T) : initial,
  );
  useLayoutEffect(() => {
    if (owner !== scope) {
      values.clear();
      owner = scope;
    }
    values.set(key, value);
  }, [scope, key, value]);
  return [value, set] as const;
}

let position: { scope: string; top: number } | undefined;
export function useListPosition(scope: string, detail: boolean) {
  useLayoutEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    main.scrollTop = detail ? 0 : position?.scope === scope ? position.top : 0;
    return () => {
      if (!detail) position = { scope, top: main.scrollTop };
    };
  }, [scope, detail]);
}
