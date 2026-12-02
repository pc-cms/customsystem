import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A rule form keeps its local edits when the saved settings refresh. Compare
 * against the PREVIOUS saved baseline, not the incoming value: an unchanged
 * form can follow another editor's save, while an edited form stays intact.
 * The same rule handles our own save response without replacing a newer draft.
 */
export function useLotteryRuleDraft<T>(
  savedValue: T,
  savedVersion: string | null | undefined,
  equals: (a: T, b: T) => boolean = Object.is,
) {
  const [draft, setDraft] = useState(savedValue);
  const baseline = useRef({ value: savedValue, version: savedVersion });

  useEffect(() => {
    const previous = baseline.current;
    if (previous.version === savedVersion && equals(previous.value, savedValue)) return;
    baseline.current = { value: savedValue, version: savedVersion };
    setDraft((current) => equals(current, previous.value) ? savedValue : current);
  }, [savedValue, savedVersion, equals]);

  const resetDraft = useCallback(() => setDraft(savedValue), [savedValue]);

  return { draft, setDraft, resetDraft };
}
