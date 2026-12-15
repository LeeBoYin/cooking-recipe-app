import { useEffect, useMemo, type PointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { prefetchCook } from './cookQueries.ts';
import { createPressPrefetch } from './pressPrefetch.ts';

// 放在連到 /cook/:id 的卡片或照片格上：`<Link {...usePrefetchCookOnPress(id, authorId)}>`。
// 一個列表裡每一格各有一個，所以用 createPressPrefetch 的小物件，不掛全域的監聽。
export function usePrefetchCookOnPress(cookId: string, authorId?: string) {
  const queryClient = useQueryClient();
  const press = useMemo(() => createPressPrefetch(() => prefetchCook(queryClient, cookId, authorId)), [queryClient, cookId, authorId]);
  useEffect(() => press.cancel, [press]);
  return {
    onPointerDown: (e: PointerEvent) => press.down(e.clientX, e.clientY),
    onPointerMove: (e: PointerEvent) => press.move(e.clientX, e.clientY),
    onPointerUp: () => press.up(),
    onPointerCancel: () => press.cancel(),
  };
}
