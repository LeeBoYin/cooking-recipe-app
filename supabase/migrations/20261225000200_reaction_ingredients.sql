-- 料理反應加上愛心與食材圖案（02 J 節）。代碼只加不刪，和 packages/core 的 REACTION_KINDS 一致
alter table public.reactions drop constraint reactions_kind_check;
alter table public.reactions add constraint reactions_kind_check check (kind in (
    'yummy', 'want_to_learn', 'amazing', 'fire', 'drooling', 'heart_eyes', 'love', 'warm',
    'chef_kiss', 'perfect_score', 'thumbs_up', 'wow', 'lol', 'pretty', 'cheers', 'goes_with_rice',
    'spicy', 'want_to_eat', 'comfort_food', 'bento', 'hug', 'well_done', 'thanks', 'cool',
    'garlic', 'onion', 'egg', 'tomato', 'leafy_greens', 'mushroom', 'meat', 'shrimp',
    'fish', 'drumstick', 'potato', 'carrot', 'corn', 'broccoli', 'cheese', 'herb', 'celebrate',
    'heart_orange', 'heart_yellow', 'heart_green', 'heart_blue', 'heart_purple', 'heart_brown', 'heart_black'
));
