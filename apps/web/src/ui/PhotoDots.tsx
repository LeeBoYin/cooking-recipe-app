// 照片輪播下面的小圓點（動態的紀錄卡與一筆紀錄頁共用，17 畫面 1、2）：一張照片一個點，目前這張是 ink。只有一張時不顯示
export function PhotoDots({ count, index, className = '' }: { count: number; index: number; className?: string }) {
  if (count <= 1) return null;
  return (
    <span aria-hidden className={`flex justify-center gap-1.5 ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`size-1.5 rounded-full ${i === index ? 'bg-ink' : 'bg-line'}`} />
      ))}
    </span>
  );
}
