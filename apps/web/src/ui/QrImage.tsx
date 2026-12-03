import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

// QR Code 圖片：後台的邀請連結與「我 → 好友連結」共用。白底黑碼，掃得到比好看重要，所以深色模式也一樣
export function QrImage({ text, label, size = 192 }: { text: string; label: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void QRCode.toDataURL(text, { margin: 1, width: size, errorCorrectionLevel: 'M' }).then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [text, size]);
  return src ? <img src={src} width={size} height={size} alt={label} className="rounded-card border border-line" /> : null;
}
