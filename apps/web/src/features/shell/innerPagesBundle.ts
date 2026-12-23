// 所有內頁打包成一個檔案（innerPages.tsx 延後載入）。新增內頁時加在這裡，不要在 App.tsx 直接匯入。
// 合成一包而不是一頁一個檔案：一頁一個會把共用的程式切成很多小檔，壓縮變差，啟動檔反而變大。
export { JoinInvitePage } from '../auth/JoinInvitePage.tsx';
export { CookRoute } from '../feed/CookRoute.tsx';
export { PostPage } from '../feed/PostPage.tsx';
export { FeedbackPage } from '../feedback/FeedbackPage.tsx';
export { MyFeedbackPage } from '../feedback/MyFeedbackPage.tsx';
export { AddFriendsPage } from '../friends/AddFriendsPage.tsx';
export { BlocksPage } from '../friends/BlocksPage.tsx';
export { ProfileEditPage } from '../me/ProfileEditPage.tsx';
export { SettingsPage } from '../me/SettingsPage.tsx';
export { TrashPage } from '../me/TrashPage.tsx';
export { DraftsPage } from '../mine/DraftsPage.tsx';
export { HistoryPage } from '../mine/HistoryPage.tsx';
export { NotificationsPage } from '../notifications/NotificationsPage.tsx';
export { Onboarding } from '../onboarding/Onboarding.tsx';
export { PersonPage } from '../person/PersonPage.tsx';
export { SharedGroupPage } from '../person/SharedGroupPage.tsx';
export { RecordEntry } from '../record/RecordEntry.tsx';
export { RecordPage } from '../record/RecordPage.tsx';
export { SeasonalMonthsPage } from '../seasonal/SeasonalMonthsPage.tsx';
export { SeasonalPage } from '../seasonal/SeasonalPage.tsx';
export { SharePage } from '../wish/SharePage.tsx';
export { WishCollectionPage } from '../wish/WishCollectionPage.tsx';
export { WishCollectionsPage } from '../wish/WishCollectionsPage.tsx';
export { WishDonePage } from '../wish/WishDonePage.tsx';
