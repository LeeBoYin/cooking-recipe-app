-- 外觀（跟著手機／淺色／深色）存在這支手機的瀏覽器，打開時立刻套用、不閃爍，各裝置可以不同；雲端不存
revoke update (theme) on public.user_settings from authenticated;
alter table public.user_settings drop column theme;
