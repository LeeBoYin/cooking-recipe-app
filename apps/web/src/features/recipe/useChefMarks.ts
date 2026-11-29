import { useCallback, useMemo, useState } from 'react';
import type { EditorForm } from './model.ts';
import { markChefChanges, NO_MARKS, unmark, type ChefMarks, type MarkKey } from './marks.ts';

// 「改過的地方」的狀態：大廚改表單時用 record，作者自己編輯時用 remove，按儲存時用 clear，復原一輪時用 restore
export function useChefMarks() {
  const [marks, setMarks] = useState<ChefMarks>(NO_MARKS);
  const record = useCallback((prev: EditorForm, next: EditorForm) => setMarks((m) => markChefChanges(m, prev, next)), []);
  const remove = useCallback((...keys: MarkKey[]) => setMarks((m) => unmark(m, keys)), []);
  const clear = useCallback(() => setMarks(NO_MARKS), []);
  const restore = useCallback((previous: ChefMarks) => setMarks(previous), []);
  return useMemo(() => ({ marks, record, remove, clear, restore }), [marks, record, remove, clear, restore]);
}
