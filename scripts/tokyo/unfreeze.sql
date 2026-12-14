-- 解除凍結：拿掉觸發器
set client_min_messages = warning;
drop function if exists migration_freeze.block() cascade;
drop schema if exists migration_freeze;
