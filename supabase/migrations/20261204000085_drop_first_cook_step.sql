-- 新手引導拿掉「發第一道菜」這一步：把設定裡已記下的這個步驟代碼清掉。
-- 只改 user_settings.onboarding_completed_steps 這個陣列，不刪任何列、不動其他欄位。
update public.user_settings
   set onboarding_completed_steps = array_remove(onboarding_completed_steps, 'first_cook')
 where 'first_cook' = any (onboarding_completed_steps);
