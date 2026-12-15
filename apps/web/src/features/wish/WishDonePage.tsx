import { t } from '../../i18n/index.ts';
import { SubPage } from '../shell/SubPage.tsx';
import { WishList } from './WishList.tsx';

// 「做過了」頁（17 畫面 10g）：想做頁「做過了」的「看全部」，列出全部做過的想做，最近做的在前
export function WishDonePage() {
  return (
    <SubPage title={t('wish.section.done')}>
      <WishList doneOnly />
    </SubPage>
  );
}
