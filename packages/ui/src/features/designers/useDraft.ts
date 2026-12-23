import { useEffect, useState } from 'react';
import { useDesignerDirty } from './state';

/**
 * Editable copy of a designer's object. It starts from `initial` once that loads, tracks
 * whether it differs (for the tab's unsaved dot), and `reset()` adopts the next `initial`.
 */
export function useDraft<T>(tabId: string, initial: T | undefined) {
  const [base, setBase] = useState<T | undefined>(initial);
  const [draft, setDraftState] = useState<T | undefined>(initial);
  const [pendingReset, setPendingReset] = useState(false);

  // Adopt the initial value when it first arrives, or after a save.
  if (initial !== undefined && (base === undefined || (pendingReset && initial !== base))) {
    setBase(initial);
    setDraftState(initial);
    setPendingReset(false);
  }

  const dirty =
    draft !== undefined && base !== undefined && JSON.stringify(draft) !== JSON.stringify(base);
  const setDirty = useDesignerDirty((s) => s.set);
  useEffect(() => {
    setDirty(tabId, dirty);
  }, [tabId, dirty, setDirty]);
  useEffect(() => () => setDirty(tabId, false), [tabId, setDirty]);

  return {
    draft,
    setDraft: (d: T) => setDraftState(d),
    dirty,
    /** After saving: the draft becomes the new baseline (and adopts a reloaded initial). */
    reset: () => {
      setBase(draft);
      setPendingReset(true);
    },
  };
}
