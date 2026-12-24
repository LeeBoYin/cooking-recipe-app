// 公開頁的「我也想加入」（02 L〈想加入〉、17 畫面 2e）：只填一格「你是誰？」，送給這一頁的作者。
// 邀請連結由作者自己傳，這裡不發 token。同一支手機送過就只顯示說明。
import { useState } from 'react';
import { hasRequestedToJoin, rememberJoinRequest, requestToJoin } from '../../data/publicShare.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { InputDialog } from '../../ui/InputDialog.tsx';

const NAME_MAX = 20;

export function JoinButton({ token, authorName, onGone }: { token: string; authorName: string; onGone: () => void }) {
  const [sent, setSent] = useState(() => hasRequestedToJoin(token));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(name: string, close: () => void) {
    setBusy(true);
    setError(null);
    try {
      const result = await requestToJoin(token, name);
      if (result === 'limited') {
        setError(t('publicPage.join.limited', { name: authorName }));
        return;
      }
      close();
      if (result === 'gone') onGone();
      else {
        rememberJoinRequest(token);
        setSent(true);
      }
    } catch {
      setError(t('publicPage.join.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return <p role="status" className="m-0 w-full text-left text-caption leading-relaxed text-ink">{t('publicPage.join.sent', { name: authorName })}</p>;
  }
  return (
    <>
      <Button size="lg" className="w-full" onClick={() => setOpen(true)}>{t('publicPage.join')}</Button>
      {open && (
        <InputDialog
          title={t('publicPage.join.who')}
          label={t('publicPage.join.who')}
          hint={t('publicPage.join.hint', { name: authorName })}
          maxLength={NAME_MAX}
          error={error}
          submitLabel={t('publicPage.join.send')}
          busy={busy}
          onChange={() => setError(null)}
          onSubmit={(name, close) => void submit(name, close)}
          onClose={() => {
            setOpen(false);
            setError(null);
          }}
        />
      )}
    </>
  );
}
