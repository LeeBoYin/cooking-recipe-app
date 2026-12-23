import { useEffect } from 'react';
import { useLocation } from 'react-router';
import type { TrackScreen } from '@zhusha/core';
import { startTracking, trackScreen } from '../../data/track.ts';

// 路徑 → 固定的畫面代碼（14 的 `screen`）。只用路徑的形狀，不帶 ID 或任何內容；沒列到的算 other
const SCREENS: [RegExp, TrackScreen][] = [
  [/^\/$/, 'home'],
  [/^\/dishes$/, 'mine'],
  [/^\/wishes$/, 'wishes'],
  [/^\/wishes\/collections$/, 'wish_collections'],
  [/^\/wishes\/collections\/[^/]+$/, 'wish_collection'],
  [/^\/me$/, 'me'],
  [/^\/people\/[^/]+$/, 'person'],
  [/^\/settings$/, 'settings'],
  [/^\/feedback(\/[^/]+)?$/, 'feedback'],
  [/^\/trash$/, 'trash'],
  [/^\/drafts$/, 'drafts'],
  [/^\/notifications$/, 'notifications'],
  [/^\/(add-friend|blocks|friend\/[^/]+)$/, 'friends'],
  [/^\/record(\/[^/]+(\/write)?)?$/, 'record'],
  [/^\/cook\/[^/]+$/, 'cook'],
  [/^\/cooks\/[^/]+\/card$/, 'cook_card'],
  [/^\/mine\/footprint$/, 'footprint'],
  [/^\/history\/[^/]+$/, 'history'],
  [/^\/share$/, 'share'],
  [/^\/seasonal$/, 'seasonal_months'],
  [/^\/seasonal\/\d+\/\d+$/, 'seasonal'],
];

export function screenOf(pathname: string): TrackScreen {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return SCREENS.find(([re]) => re.test(path))?.[1] ?? 'other';
}

// 登入後放在路由旁：開始記錄事件，換頁時記 screen.view。後台（/admin）不記
export function ScreenTracker() {
  const { pathname } = useLocation();

  useEffect(() => startTracking(), []);
  useEffect(() => {
    if (pathname.startsWith('/admin')) return;
    trackScreen(screenOf(pathname));
  }, [pathname]);

  return null;
}
