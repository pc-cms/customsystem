import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

// List controls only. Never store records, drafts or search terms on disk.
const Memory = createContext<Map<string, unknown> | null>(null);
export function HrListMemory({scope,children}:{scope:string|null; children:ReactNode}) {
  const values = useMemo(() => scope ? new Map<string, unknown>() : null, [scope]);
  return <Memory.Provider key={scope} value={values}>{children}</Memory.Provider>;
}

export function useListValue<T>(key:string|null, initial:T | (()=>T)) {
  const values = useContext(Memory);
  const [value,set] = useState<T>(() => {
    if (key && values?.has(key)) return values.get(key) as T;
    return typeof initial === "function" ? (initial as ()=>T)() : initial;
  });
  useLayoutEffect(() => {
    if (key && values) values.set(key,value);
  }, [values,key,value]);
  return [value,set] as const;
}
