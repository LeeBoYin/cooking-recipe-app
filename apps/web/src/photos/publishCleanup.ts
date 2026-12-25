// 發佈成功後，草稿的原圖和試過沒用到的輸出就沒有用了：整理出可以刪的照片 ID（04 ADR-06〈舊檔〉）。
// 真正要不要刪，由 removeUnusedPhotoFiles 再問一次資料庫：還有資料列的不刪
export function unusedAfterPublish(draftIds: string[], outputIds: string[], published: { id: string }[]): string[] {
  const used = new Set(published.map((p) => p.id));
  return [...new Set([...draftIds, ...outputIds])].filter((id) => !used.has(id));
}
