import { useNavigate, useSearchParams } from 'react-router';
import { t } from '../../i18n/index.ts';
import { SubPage } from '../shell/SubPage.tsx';
import { sharedUrl } from './model.ts';
import { WishForm } from './WishForm.tsx';

// /share：Android 的分享選單進來的地方（manifest 的 share_target，GET 帶 title、text、url）。
// 抓得到網址就先解析成卡片，讓使用者選「收進想做」或「直接發紀錄」；沒有網址時只顯示空白的表單。
export function SharePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const url = sharedUrl({ url: params.get('url'), text: params.get('text'), title: params.get('title') });
  return (
    <SubPage title={t('wish.share.title')}>
      {url === null && <p className="m-0 mb-3 text-caption text-ink-muted">{t('wish.share.noUrl')}</p>}
      <WishForm
        // 網址換了就重來
        key={url ?? ''}
        initialUrl={url}
        withRecord
        onSaved={() => void navigate('/wishes', { replace: true })}
      />
    </SubPage>
  );
}
