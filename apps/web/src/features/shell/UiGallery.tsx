import { useState } from 'react';
import { Button } from '../../ui/Button.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { BottomActionBar } from './BottomActionBar.tsx';
import { useToast } from './Toast.tsx';
import { TopBar } from './SubPage.tsx';
import { EmptyState } from './EmptyState.tsx';
import {
  BellIllustration,
  CardsIllustration,
  ClocheIllustration,
  DraftIllustration,
  FeedIllustration,
  FootprintsIllustration,
  FridgeNoteIllustration,
  FriendsIllustration,
  PlateIllustration,
  PotIllustration,
  SpoonsIllustration,
  WishIllustration,
} from './illustrations/index.tsx';

// 只在開發模式（/_ui）出現的元件展示頁，用來檢查淺色／深色與手機寬度。內容不進介面字典。
export default function UiGallery() {
  const toast = useToast();
  const [comment, setComment] = useState('');
  const [seg, setSeg] = useState('a');
  const [line, setLine] = useState('a');
  const [checked, setChecked] = useState(true);
  const [sheet, setSheet] = useState(false);
  const items = [
    { id: 'a', label: '照片牆' },
    { id: 'b', label: '族譜' },
  ];
  return (
    <section className="flex flex-col gap-4 pb-28">
      <TopBar title="元件展示（只在開發模式）" />
      <Wordmark label="煮啥" />
      <div className="flex flex-wrap gap-2">
        <Button>主要按鈕</Button>
        <Button variant="secondary">次要</Button>
        <Button variant="outline">想做</Button>
        <Button variant="text">看大家的</Button>
        <Button disabled>停用</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Tag kind="relation">接著 阿美 做的</Tag>
        <Tag kind="photo">完成</Tag>
        <Tag kind="cover">代表照</Tag>
        <Tag kind="type">朋友</Tag>
        <Tag kind="method">少糖</Tag>
        <span className="text-error">錯誤文字</span>
        <span className="text-brand-text">橘色小字</span>
      </div>
      <Tabs variant="segmented" label="分段" items={items} value={seg} onChange={setSeg} />
      <Tabs variant="underline" label="底線" items={[...items, { id: 'c', label: '好友' }]} value={line} onChange={setLine} />
      <ListGroup>
        <ListRow chevron label="跟原版差多少" icon="edit" value="差不多" onClick={() => undefined} />
        <ListRow chevron label="誰看得到" icon="lock" value="朋友" onClick={() => undefined} />
        <ListRow label="登出" danger onClick={() => undefined} />
      </ListGroup>
      <Checkbox checked={checked} onChange={setChecked} label="同時分享到動態" hint="朋友會在動態看到" />
      <TextField label="菜名" placeholder="紅燒肉" />
      <TextField label="搜尋" placeholder="找一道菜" trailing={<IconButton icon="send" filled small label="送出" disabled />} />
      <MultilineInput placeholder="留言⋯⋯" value={comment} onChange={setComment} maxLength={500} minHeight={48} trailing={<IconButton icon="send" filled small label="送出" disabled={comment.trim() === ''} />} />
      <MultilineInput label="做法和心得" placeholder="說點什麼…" value="" onChange={() => {}} maxLength={4000} />
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => toast('這是提示')}>提示</Button>
        <Button variant="secondary" onClick={() => toast('已刪除', { action: { label: '復原', onClick: () => undefined } })}>有動作的提示</Button>
        <Button variant="secondary" onClick={() => setSheet(true)}>底部面板</Button>
      </div>
      {sheet && (
        <Sheet label="面板" onClose={() => setSheet(false)}>
          <h2 className="m-0 text-card-title font-bold">面板標題</h2>
          <p className="m-0 text-body">內文。</p>
        </Sheet>
      )}
      <div className="grid grid-cols-2 gap-2">
        <EmptyState compact illustration={<FeedIllustration />} body="動態" />
        <EmptyState compact illustration={<BellIllustration />} body="通知" />
        <EmptyState compact illustration={<WishIllustration />} body="想做" />
        <EmptyState compact illustration={<PlateIllustration />} body="我的菜" />
        <EmptyState compact illustration={<DraftIllustration />} body="草稿" />
        <EmptyState compact illustration={<FriendsIllustration />} body="好友清單" />
        <EmptyState compact illustration={<PotIllustration />} body="朋友做過的" />
        <EmptyState compact illustration={<FridgeNoteIllustration />} body="朋友想做" />
        <EmptyState compact illustration={<SpoonsIllustration />} body="我們之間" />
        <EmptyState compact illustration={<CardsIllustration />} body="空的清單" />
        <EmptyState compact illustration={<ClocheIllustration />} body="看不到了" />
        <EmptyState compact illustration={<FootprintsIllustration />} body="料理足跡" />
      </div>
      <BottomActionBar secondary={<Button variant="secondary">想做</Button>} primary={<Button>下一步</Button>} />
    </section>
  );
}
