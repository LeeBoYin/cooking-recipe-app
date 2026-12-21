// 試色頁讀本機照片用的開發伺服器外掛。只在 `vite dev` 有（apply: 'serve'），建置時不存在。
// 照片放在主要工作目錄的 .local/filter-photos/（worktree 也讀得到）；有轉好檔的 filter-photos-jpg/ 就先用它
// （Chrome 打不開 HEIC）。要換地方就設 FILTER_PHOTOS_DIR。
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'vite';

const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.heic': 'image/heic',
};

function photosDir(): string {
  if (process.env.FILTER_PHOTOS_DIR) return path.resolve(process.env.FILTER_PHOTOS_DIR);
  // worktree 共用同一個 .git，它的上一層就是主要工作目錄
  const git = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: import.meta.dirname, encoding: 'utf8' });
  const local = path.join(path.dirname(git.trim()), '.local');
  const converted = path.join(local, 'filter-photos-jpg');
  return existsSync(converted) ? converted : path.join(local, 'filter-photos');
}

export function filterPhotos(): Plugin {
  return {
    name: 'filter-photos',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__filter-photos', (req, res) => {
        void (async () => {
          try {
            const dir = photosDir();
            const names = (await readdir(dir).catch(() => [])).filter((f) => TYPES[path.extname(f).toLowerCase()]).sort();
            const name = decodeURIComponent((req.url ?? '/').split('?')[0]!.slice(1));
            if (name === '') {
              res.setHeader('content-type', 'application/json');
              res.end(JSON.stringify({ dir, names }));
              return;
            }
            // 只給清單裡有的檔案，不能用路徑跳到別的資料夾
            if (!names.includes(name)) {
              res.statusCode = 404;
              res.end();
              return;
            }
            res.setHeader('content-type', TYPES[path.extname(name).toLowerCase()]!);
            res.setHeader('cache-control', 'no-store');
            res.end(await readFile(path.join(dir, name)));
          } catch (error) {
            res.statusCode = 500;
            res.end(String(error));
          }
        })();
      });
    },
  };
}
