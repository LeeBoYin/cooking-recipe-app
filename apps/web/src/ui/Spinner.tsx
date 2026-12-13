// 轉圈（照片上傳中等蓋在照片上的狀態用，白色）。「減少動態效果」時不轉，旁邊要有文字或標籤說明
export function Spinner({ className = 'size-6 border-2' }: { className?: string }) {
  return <span aria-hidden className={`block animate-spin rounded-full border-solid border-white/35 border-t-white motion-reduce:animate-none ${className}`} />;
}
