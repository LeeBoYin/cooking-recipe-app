// 口述整理（dictation）與和大廚一起寫（recipe_chat）共用的提示詞段落與追問的輸出格式（03〈寫法〉〈和大廚一起寫〉）。
// 追問要不要顯示由程式決定（core 的 cleanRecipeAsks、filterRecipeAsks）。
import {
  RECIPE_ASK_OPTION_MAX,
  RECIPE_ASK_QUESTION_MAX,
  RECIPE_ASK_TOPICS,
  RECIPE_CHAT_REPLY_MAX,
  type RecipeGap,
} from '../../../packages/core/src/index.ts';
import type { JsonSchema } from './json-schema.ts';

export const WRITING_RULES =
  '寫法（使用者原本就寫好、這次沒要改的內容不用照這些改寫）：\n' +
  '- 步驟一步一個動作，大約 60 字以內；一句話裡有好幾個動作（「然後」「再」）就拆成幾步。步驟最多 10 步，超過就把相近的合成一步。不加編號。\n' +
  '- 切、洗、醃、泡這類準備動作有兩個以上時，合成第一步，用「備料：」開頭（其他語言用該語言的說法）。\n' +
  '- 使用者有說火候就寫在那一步的開頭（「中火，…」）；有說怎樣算好就寫在那一步的最後（「…炒到邊緣微焦」）。沒說的不要自己補，改成追問。\n' +
  '- 料理筆記一個重點一行：要提前準備的事（「前一晚先醃」）放第一行，接著防雷，最後是可以替代的食材。\n' +
  '- 心得保留使用者的說法，只修錯字、斷句與贅字，不加 emoji；步驟與料理筆記才改寫得清楚。';

export const ASK_RULES =
  `reply：給使用者的一句話，${RECIPE_CHAT_REPLY_MAX} 字以內，像家裡的大廚，用使用者說話的語言。不要列清單、不要把追問寫在裡面、不提次數、不催促。\n` +
  '- reply 只講這道菜本身（做法、味道、剛改了什麼），不提食譜還缺什麼、不請使用者之後再補或記下什麼（缺的交給 asks）；不用驚嘆號。\n' +
  'asks：最多 2 個追問，依重要性排，目的是讓朋友照著做得出來，不是把每個欄位填滿。\n' +
  '- 從「還可以問的缺口」裡挑最值得問的；這道菜不需要的就不問。step_detail 不會列在缺口裡，由你看哪一步的火候或怎樣算好沒講清楚。\n' +
  '- amount 只問會影響味道或成敗的主料與調味（例：滷肉的醬油、鬆餅的麵粉）。蔥花、香菜這類點綴，和鹽、胡椒這類配料，寫「適量」是合理的，不要問；沒有別的值得問就少問一題或不問。\n' +
  '- 每一題有 topic（缺口的主題代號）、index、question、options。index 只有 amount（第幾樣食材）、long_step、step_detail（第幾步）要填，是「你這次改完之後」清單裡的編號（從 1 開始）；其他主題 index 給 0。\n' +
  `- question 是一個問題，${RECIPE_ASK_QUESTION_MAX} 字以內；options 給 2–4 個使用者按了就能直接當回答的短答案，每個 ${RECIPE_ASK_OPTION_MAX} 字以內。不用給「略過」「不知道」這類選項。\n` +
  '- 選項不放溫度與時間的數字。舒肥等低溫烹調一律不問溫度，也不問時間（question 和 options 都不能出現）。\n' +
  '- 「問過或略過的」不要再問。\n' +
  '- 問幾人份（servings）時，每個選項都寫成「N 人份」（例「2 人份」；其他語言用該語言的說法），不要只給數字。有給「平常煮幾人份」就把那個人數放在第一個選項。它只是提示，不是這道菜的份量：使用者沒說出口，不要拿它填份量。';

const TOPIC_LABELS: Record<RecipeGap['topic'], string> = {
  title: '沒有標題',
  method: '沒有食材也沒有步驟',
  servings: '沒有幾人份',
  amount: '這樣食材沒有數量',
  long_step: '這一步太長',
  tips: '沒有料理筆記',
  story: '沒有心得',
};

// 份量還沒填時附上的提示
export const defaultServingsBlock = (n: number): string => `【平常煮幾人份】${n}（只是提示，不是這道菜的份量）`;

export const gapLine = (g: RecipeGap): string => ('index' in g ? `${g.topic}（index ${g.index}）：${TOPIC_LABELS[g.topic]}` : `${g.topic}：${TOPIC_LABELS[g.topic]}`);

// 結構化輸出不支援 maxItems、maximum：數量與長度由程式整理
export const ASKS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      topic: { type: 'string', enum: [...RECIPE_ASK_TOPICS] },
      index: { type: 'integer' },
      question: { type: 'string' },
      options: { type: 'array', items: { type: 'string' } },
    },
    required: ['topic', 'index', 'question', 'options'],
    additionalProperties: false,
  },
} as const satisfies JsonSchema;
