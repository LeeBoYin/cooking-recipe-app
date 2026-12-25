import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

// 建置檢查：每個進入點（啟動檔、每個延後載入的檔案）用到的介面文字，都要在它自己或啟動檔載入得到的文字檔裡。
// 少了的話畫面會在執行時壞掉，型別檢查看不出來（i18n/index.ts 的型別是所有文字檔合在一起）。
const TEXT_FILE = /\/src\/i18n\/zh-TW(\.\w+)?\.ts$/;

const keysIn = (file: string) => [...readFileSync(file, 'utf8').matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]!);

export function textsAreLoaded(): Plugin {
  return {
    name: 'texts-are-loaded',
    apply: 'build',
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((f) => f.type === 'chunk');
      const byName = new Map(chunks.map((c) => [c.fileName, c]));
      // 靜態匯入得到的所有原始檔
      const modulesFrom = (start: string) => {
        const seen = new Set<string>();
        const queue = [start];
        while (queue.length > 0) {
          const file = queue.pop()!;
          const chunk = byName.get(file);
          if (!chunk || seen.has(file)) continue;
          seen.add(file);
          queue.push(...chunk.imports);
        }
        return new Set([...seen].flatMap((file) => byName.get(file)!.moduleIds.map((id) => id.split('?')[0]!)));
      };
      const home = new Map<string, string>();
      const textFiles = new Set(chunks.flatMap((c) => c.moduleIds).filter((id) => TEXT_FILE.test(id)));
      for (const file of textFiles) for (const key of keysIn(file)) home.set(key, file);

      const startup = new Set(chunks.filter((c) => c.isEntry).flatMap((c) => [...modulesFrom(c.fileName)]));
      const missing = new Set<string>();
      for (const chunk of chunks.filter((c) => c.isEntry || c.isDynamicEntry)) {
        const loaded = new Set([...startup, ...modulesFrom(chunk.fileName)]);
        for (const id of loaded) {
          if (!/\/src\/.*\.tsx?$/.test(id) || TEXT_FILE.test(id)) continue;
          const code = readFileSync(id, 'utf8');
          const used = [...code.matchAll(/['"`]([a-zA-Z]+(?:\.[\w-]+)+)['"`]/g)].map((m) => m[1]!);
          // 由資料組成的 key（`trash.kind.${kind}`）：這個開頭的全部都要在
          const prefixes = [...code.matchAll(/`([a-zA-Z]+\.[\w.-]*)\$\{/g)].map((m) => m[1]!);
          for (const [key, file] of home) {
            if (loaded.has(file)) continue;
            if (used.includes(key) || prefixes.some((p) => key.startsWith(p))) missing.add(`${key}（${path.basename(id)}，從 ${chunk.fileName}）`);
          }
        }
      }
      if (missing.size > 0) this.error(`有畫面用到還沒載入的文字：\n${[...missing].join('\n')}\n啟動檔要用的搬到 zh-TW.ts；延後載入的檔案匯入 i18n/inner.ts`);
    },
  };
}
