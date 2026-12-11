# organize_cook 評估集

每次調整提示詞或換模型時跑一次，看 [03 品質評估](../../docs/03-ai-design.md#品質評估)的四項指標：一道菜認對的比例、改動的準確率與找全的比例、**憑空多出改動的比例**（最重要）、改多少（`distance`）的差距。

評估用的紀錄是測試者同意提供、或自己編的，**不從正式資料庫取**。

## 檔案放哪裡

| 檔案 | 說明 |
|------|------|
| `cases.example.json` | 4 組示範，只說明格式（文字是編的，不能拿來評分），會進儲存庫 |
| `cases.json` | 真的評估集，33 組，文字全是編的、人工標註，會進儲存庫。之後要加測試者提供的紀錄時，先確認對方同意放進公開的儲存庫 |

## 格式

```jsonc
{
  "schemaVersion": 1,
  "cases": [
    {
      "id": "follow-01",                 // 唯一
      "kind": "follow",                  // follow 接著做｜same_version 同版本後面幾筆｜ancestor_only 只有祖先連結｜solo 完全自己做的第一筆
      "note": "標註時的備註，不送給 AI",
      "cook": { "title": "媽媽的滷肉飯", "body": "…" },          // 這一筆的菜名、做法和心得
      "compare": [{ "title": "滷肉飯", "body": "…" }],            // 比較對象，最多 3 筆；ancestor_only、solo 一定是空的，follow、same_version 至少 1 筆
      "ancestors": ["祖先連結的標題"],                              // 沒有就是 []
      "hasDish": false,                  // 版本是不是已經有 dish_id（字典比對對得到）；true 時不送一道菜的候選、不評一道菜
      "candidates": { "dishes": ["lu-rou-fan"], "ingredients": ["sugar"] },   // 選填。省略就依字典與文字自動挑；要固定候選時寫字典 ID（名稱與別名取自字典）
      "expected": {
        "dishId": "lu-rou-fan",          // hasDish 為 false 時必填：字典 ID，字典裡沒有就是 null
        "changes": [{ "op": "less", "ingredientId": "sugar" }],   // 人工標的真正改動：op 加字典 ID（label 不比）；沒有改動就是 []
        "distance": "tweak"              // 有比較對象時必填：same｜tweak｜major｜remix；沒有比較對象時省略
      }
    }
  ]
}
```

`op` 與各個 ID 欄位的意思同 [05 CookDiff](../../docs/05-data-model.md)：`add`／`remove`／`more`／`less` 用 `ingredientId`，`replace` 用 `ingredientId`（新的）加 `replacesIngredientId`（被換掉的），`technique` 用 `techniqueId`，`equipment` 用 `equipmentTypeId`，`other` 不用 ID。ID 必須在字典裡，跑之前會檢查。

**標註的原則**

- 「改動」指文字裡明確寫出來、或兩份文字比對得出來的；只是寫法不同、份量說得比較精確但實際一樣，不算。
- 分配建議：follow、same_version、ancestor_only、solo 各 6～8 組；其中 5 組左右的菜字典裡沒有（`dishId: null`）、5 組左右的文字完全沒有改動（`changes: []`，專門抓憑空多出）、幾組有 AI 容易混淆的情況（用量不同但其實一樣、文字裡有「別這樣做」的否定句、祖先標題有提到但作者沒做）。
- `compare` 的 `body` 可以是空字串（對方沒寫做法），這是要測的情況之一。
- 文字寫了改用哪個廚具（例如「改用氣炸鍋」）時只標廚具，不另外標手法。
- 「下次要…」是之後的打算、「本來想…後來沒有」是沒做的事，都不算改動。
- 字典沒有的菜，用 `candidates.dishes` 固定放幾道很像但不對的菜：正式環境用相似度挑候選，一定會送幾道過去，沒有候選就測不出 AI 會不會硬猜。

## 怎麼跑

需要 Deno 與 Anthropic 的 API 金鑰。金鑰**只放在這一次指令的環境變數**，不要寫進任何檔案、不要貼進對話；腳本不會印出它。

```bash
ANTHROPIC_API_KEY=你的金鑰 pnpm eval:organize evals/organize-cook/cases.json
```

比較 Haiku 5.5（03 的「往下換」規則：分數差不多、憑空多出改動的比例沒有變高才換）：

```bash
ANTHROPIC_API_KEY=你的金鑰 pnpm eval:organize evals/organize-cook/cases.json --model haiku
```

不帶檔案時用 `cases.example.json`（只能確認流程通，案例太少不能評分）。每組案例呼叫一次 Claude，30 組約 US$0.2 以內。

## 輸出

每組一行（✓ 全對、△ 有差異；只印案例 ID 與字典 ID，不印任何文字），最後一份總結：模型與 effort、一道菜認對的比例（含字典沒有時正確回 `null` 的比例）、改動的準確率與找全的比例、憑空多出改動的比例（程式再檢查之前與之後各一個，差就是檢查擋掉的）、`distance` 相同的比例與平均差幾級、依 `kind` 分的找全與多出、用量與花費。總結可以直接貼進 [spikes/README.md](../../spikes/README.md) 的「organize_cook 評估結果」。

和正式環境的差異：一道菜與食材等候選在資料庫用相似度與文字比對挑，這裡沒指定 `candidates` 時用「名稱互相包含」近似，所以一道菜的候選可能和正式環境略有不同；要精準比較時用 `candidates` 固定。
