import { useState } from 'react';
import { LINK_I18N_KEY, LinkError, type Ancestor } from '../../data/links.ts';
import { useResolveLink } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { Icon } from '../shell/Icon.tsx';

const FIELD = 'h-12 min-w-0 flex-1 rounded-card border border-solid border-line bg-surface px-3 text-body text-ink font-[inherit] placeholder:text-ink-muted';

// 17〈「參考了」區塊〉：階段一只有連結。每個來源一列（左邊標「連結」、右邊 ✕），最後一列「＋ 貼參考連結」。
// 沒有任何來源時只剩標題與那一列，說明文字隱藏。
export function SourcesBlock({ sources, onChange }: { sources: Ancestor[]; onChange: (next: Ancestor[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const resolve = useResolveLink('cook');

  const submit = async () => {
    setError(null);
    try {
      const ancestor = await resolve.mutateAsync({ url: url.trim() });
      if (sources.some((s) => s.id === ancestor.id)) {
        setError(t('record.sources.duplicate'));
        return;
      }
      onChange([...sources, ancestor]);
      setUrl('');
      setAdding(false);
    } catch (e) {
      setError(t(LINK_I18N_KEY[e instanceof LinkError ? e.code : 'unknown']));
    }
  };

  // iPhone 讀剪貼簿會跳「允許貼上」，所以只在按鈕按下去時才讀（spikes 13-2）
  const paste = async () => {
    try {
      setUrl(await navigator.clipboard.readText());
    } catch {
      /* 沒允許就算了，讓使用者自己長按貼上 */
    }
  };

  return (
    <div>
      <h2 className="m-0 mb-1 text-caption font-normal text-ink-muted">{t('record.sources.title')}</h2>
      <div className="overflow-hidden rounded-card bg-surface [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-divider">
        {sources.map((a) => (
          <div key={a.id} className="flex items-start gap-2 p-2">
            <Tag kind="type" className="mt-1 shrink-0">{t('record.sources.link')}</Tag>
            <div className="min-w-0 flex-1"><AncestorCard ancestor={a} /></div>
            <button
              type="button"
              aria-label={t('record.sources.remove')}
              onClick={() => onChange(sources.filter((s) => s.id !== a.id))}
              className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
            >
              <Icon name="close" size={20} />
            </button>
          </div>
        ))}
        {adding ? (
          <form
            className="flex flex-col gap-2 p-2"
            onSubmit={(e) => { e.preventDefault(); if (url.trim()) void submit(); }}
          >
            <div className="flex gap-2">
              <input
                autoFocus
                type="url"
                inputMode="url"
                aria-label={t('record.sources.urlLabel')}
                placeholder={t('record.sources.urlPlaceholder')}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className={FIELD}
              />
              <Button variant="secondary" onClick={() => void paste()}>{t('record.sources.paste')}</Button>
            </div>
            {error && <p role="alert" className="m-0 text-caption text-error">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="text" onClick={() => { setAdding(false); setError(null); setUrl(''); }}>{t('record.sources.cancel')}</Button>
              <Button type="submit" disabled={!url.trim() || resolve.isPending}>
                {resolve.isPending ? t('common.loading') : t('record.sources.submit')}
              </Button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex min-h-12 w-full items-center gap-2 border-0 bg-transparent px-3 text-left font-[inherit] text-list text-ink-muted"
          >
            <Icon name="plus" size={20} />
            {t('record.sources.add')}
          </button>
        )}
      </div>
      {sources.length > 0 && <p className="m-0 mt-1 text-small text-ink-muted">{t('record.sources.note')}</p>}
    </div>
  );
}
