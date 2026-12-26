// 動態最上面的卡片（近況、可能認識的人、邀請朋友、安裝或通知提醒；同一次只放一張）要不要放，在「動態畫出來那一刻」決定一次：
// 那一刻已經回來的才放，之後才回來的不放（資料照樣進快取，下次打開動態用）。
// 這樣動態不用等卡片，晚到的卡片也不會插到已經看得到的內容上面、把下面的卡片往下推。
// 純函式，不碰畫面與網路，方便測試。

// 畫出動態那一刻，各張卡片的資料回來了沒
export interface CardsDecision {
  // 近況卡片的資料（不管有沒有卡片）已經回來、而且沒有放太久
  recapIn: boolean;
  // 那一份近況資料是哪一次抓的（query 的 dataUpdatedAt）；之後重抓了，這張卡片就不再畫
  recapAt: number;
  // 可能認識的人的資料已經回來
  peopleIn: boolean;
  // 邀請朋友卡片的資料已經回來
  inviteIn: boolean;
  // 安裝／通知提醒的資料已經回來
  promptIn: boolean;
  // 畫出來的是上次的動態（打開 App 先畫上次的）：卡片幾乎一定趕不上
  fromLast: boolean;
  // 近況要放的紀錄全部在同一張收合卡片裡：不放（02 G〈近況卡片〉）
  recapCovered: boolean;
}

export interface CardsInput {
  // 動態與好友都讀好、骨架換成內容了
  feedReady: boolean;
  recapIn: boolean;
  recapAt: number;
  peopleIn: boolean;
  inviteIn: boolean;
  promptIn: boolean;
  fromLast: boolean;
  recapCovered: boolean;
}

// 還沒畫出動態：沒有決定（null）；畫出的那一刻決定一次，之後沿用。動態又回到骨架時（例如「有新的分享」整份重讀）重新決定
export function decideCards(input: CardsInput, prev: CardsDecision | null): CardsDecision | null {
  if (!input.feedReady) return null;
  return prev ?? { recapIn: input.recapIn, recapAt: input.recapAt, peopleIn: input.peopleIn, inviteIn: input.inviteIn, promptIn: input.promptIn, fromLast: input.fromLast, recapCovered: input.recapCovered };
}

// 近況卡片：畫出動態那一刻資料已經在、而且還是那一份（重抓之後看過的就沒有了）才畫
export function recapCardShown(decision: CardsDecision | null, live: { updatedAt: number; expired: boolean }): boolean {
  return !!decision && decision.recapIn && !decision.recapCovered && !live.expired && live.updatedAt === decision.recapAt;
}

// 可能認識的人：畫出動態那一刻資料已經在、而且現在還有人可以列
export function suggestionCardShown(decision: CardsDecision | null, hasPeople: boolean): boolean {
  return !!decision && decision.peopleIn && hasPeople;
}

// 邀請朋友卡片：畫出動態那一刻資料已經在、而且現在還要顯示（按了收起之後就不畫）
export function inviteCardShown(decision: CardsDecision | null, liveShow: boolean | undefined): boolean {
  return !!decision && decision.inviteIn && liveShow === true;
}

// 安裝／通知提醒：同上
export function promptCardShown(decision: CardsDecision | null, liveShow: boolean | undefined): boolean {
  return !!decision && decision.promptIn && liveShow === true;
}

// 同一次只放一張：近況 > 可能認識的人 > 邀請朋友 > 安裝／通知提醒
export function pickCard(shown: { recap: boolean; people: boolean; invite: boolean; prompt: boolean }): 'recap' | 'people' | 'invite' | 'prompt' | null {
  return shown.recap ? 'recap' : shown.people ? 'people' : shown.invite ? 'invite' : shown.prompt ? 'prompt' : null;
}

// 要不要現在告訴資料庫「看到這裡」：畫出動態那一刻近況的結果已經在手上（有卡片，或確定沒有卡片），
// 而且這一份還沒記過。沒趕上的不記：資料庫的看到哪裡不動，下次打開還在
export function shouldMarkRecapSeen(decision: CardsDecision | null, markedAt: number | undefined): boolean {
  return !!decision && decision.recapIn && markedAt !== decision.recapAt;
}

// 先畫了上次的動態，近況的結果之後才回來：卡片不插進去，有卡片時用「有新的分享」提示，點了重新畫出動態才放
export function recapLate(decision: CardsDecision | null, recapIn: boolean): boolean {
  return !!decision && decision.fromLast && !decision.recapIn && recapIn;
}
