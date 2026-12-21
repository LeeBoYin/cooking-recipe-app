// 試色頁：好幾張照片 × 好幾組參數並排比較。只在本機的開發伺服器有：
// 它是另一個 HTML（/dev/filters.html），沒有任何正式的程式匯入它，建置時不會打包。
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_STRENGTH, PHOTO_FILTERS, analyzePhoto, applyFilter, buildFilter, type PhotoFilter, type Pixels } from '../src/photos/filter.ts';
import { analyzeImage, filterCanvas } from '../src/photos/filterCanvas.ts';
import { fitLongEdge } from '../src/photos/sizes.ts';
import { CORRECTIONS, IN_USE, STYLE_CANDIDATES } from './candidates.ts';
import { DAMAGES, SAMPLE_SCENES, damage, difference, sampleScene, type DamageKind, type SampleScene } from './samples.ts';

const LABELS: Record<PhotoFilter, string> = { original: '原圖', auto: '自動', bright: '明亮', fresh: '清爽', warm: '暖色', rich: '濃郁' };
const VIEWS = ['all', 'auto', 'bright', 'fresh', 'warm', 'rich', 'numbers'] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABELS: Record<View, string> = { ...LABELS, all: '總覽', numbers: '校正的數字' };

type Photo = { name: string; canvas: HTMLCanvasElement };
// correction、style 是第幾組候選
type Column = { title: string; note: string; filter: PhotoFilter; correction: number; style: number };

const EDGE = 900;

function pixelsOf(canvas: HTMLCanvasElement): Pixels {
  // ImageData 的寬高不能用 {...} 複製，先換成一般物件
  const { data, width, height } = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
  return { data, width, height };
}

function toCanvas({ data, width, height }: Pixels): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true })!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas;
}

async function loadPhoto(name: string): Promise<Photo> {
  const blob = await (await fetch(`/__filter-photos/${encodeURIComponent(name)}`)).blob();
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const size = fitLongEdge(bitmap.width, bitmap.height, EDGE);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  return { name, canvas };
}

function Cell({ photo, column, strength, width }: { photo: Photo; column: Column; strength: number; width: number }) {
  const base = useRef<HTMLCanvasElement>(null);
  const corrected = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const { filter, correction, style } = column;
  // 和正式的畫面一樣：強度 100 只算一次，疊在「自動」的結果上用透明度表示強度。最下面是原圖，按住時露出來
  useEffect(() => {
    for (const canvas of [base.current!, corrected.current!, top.current!]) {
      canvas.width = photo.canvas.width;
      canvas.height = photo.canvas.height;
      canvas.getContext('2d', { willReadFrequently: true })!.drawImage(photo.canvas, 0, 0);
    }
    const analysis = analyzeImage(photo.canvas, photo.canvas.width, photo.canvas.height, CORRECTIONS[correction]!.params);
    const params = filter === 'original' || filter === 'auto' ? null : STYLE_CANDIDATES[filter][style]!.params;
    filterCanvas(corrected.current!, buildFilter(analysis, filter === 'original' ? 'original' : 'auto'));
    filterCanvas(top.current!, buildFilter(analysis, filter, params));
  }, [photo, filter, correction, style]);
  return (
    <figure style={{ width }}>
      <div className="stack">
        <canvas ref={base} />
        <canvas ref={corrected} />
        <canvas ref={top} style={{ opacity: strength / 100 }} />
      </div>
      <figcaption>{column.title} <span className="muted">{column.note}</span></figcaption>
    </figure>
  );
}

// 把照片當成「正常的」，故意調黃、調暗，看校正後和原本差多少（平均每個色版，0–255）
function Numbers({ photos }: { photos: Photo[] }) {
  const rows = useMemo(() => photos.map(({ name, canvas }) => {
    const good = pixelsOf(canvas);
    const corrected = (photo: Pixels, index: number) => {
      const data = new Uint8ClampedArray(photo.data);
      applyFilter(data, buildFilter(analyzePhoto(photo, CORRECTIONS[index]!.params), 'auto'));
      return difference({ ...photo, data }, good);
    };
    return {
      name,
      untouched: CORRECTIONS.map((_, i) => corrected(good, i)),
      damaged: (Object.keys(DAMAGES) as DamageKind[]).map((kind) => {
        const bad = damage(good, DAMAGES[kind]);
        return { kind, before: difference(bad, good), after: CORRECTIONS.map((_, i) => corrected(bad, i)) };
      }),
    };
  }), [photos]);
  return (
    <>
      <p className="muted">數字是和原本照片的平均差距（0–255），越小越好。只適合顏色本來就正常的照片。「不動手腳」是直接校正原本的照片，要接近 0。紅字是校正後反而更差。</p>
      <table>
        <thead><tr><th>照片</th><th>動了什麼</th><th>校正前</th>{CORRECTIONS.map((c) => <th key={c.name}>{c.name}</th>)}</tr></thead>
        <tbody>
          {rows.flatMap((row) => [
            <tr key={row.name}><td>{row.name}</td><td>不動手腳</td><td>0</td>{row.untouched.map((v, i) => <td key={i}>{v.toFixed(1)}</td>)}</tr>,
            ...row.damaged.map((d) => (
              <tr key={row.name + d.kind}>
                <td /><td>{DAMAGES[d.kind].label}</td><td>{d.before.toFixed(1)}</td>
                {d.after.map((v, i) => <td key={i} className={v > d.before ? 'worse' : ''}>{v.toFixed(1)}</td>)}
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </>
  );
}

function Lab() {
  const [real, setReal] = useState<Photo[]>([]);
  const [dir, setDir] = useState('');
  const [failed, setFailed] = useState<string[]>([]);
  const [synthetic, setSynthetic] = useState(false);
  const [view, setView] = useState<View>('all');
  const [strength, setStrength] = useState(DEFAULT_STRENGTH);
  const [width, setWidth] = useState(240);
  const [correction, setCorrection] = useState(0);
  const [picked, setPicked] = useState(IN_USE);

  useEffect(() => {
    let stale = false;
    void (async () => {
      const list = (await (await fetch('/__filter-photos/')).json()) as { dir: string; names: string[] };
      if (stale) return;
      setDir(list.dir);
      setSynthetic(list.names.length === 0);
      // 一張一張讀，照片很多時記憶體才不會一次衝高
      const photos: Photo[] = [];
      const bad: string[] = [];
      for (const name of list.names) {
        try {
          photos.push(await loadPhoto(name));
        } catch {
          bad.push(name);
        }
        if (stale) return;
        setReal([...photos]);
        setFailed([...bad]);
      }
    })();
    return () => { stale = true; };
  }, []);

  const samples = useMemo<Photo[]>(() => (synthetic ? (Object.keys(SAMPLE_SCENES) as SampleScene[]).flatMap((scene) => {
    const good = sampleScene(scene);
    const photo = { name: `合成：${SAMPLE_SCENES[scene]}`, canvas: toCanvas(good) };
    // 「校正的數字」自己會調黃、調暗，只需要正常的那張
    if (view === 'numbers') return [photo];
    return [photo, { name: `${photo.name}（${DAMAGES.yellowDark.label}）`, canvas: toCanvas(damage(good, DAMAGES.yellowDark)) }];
  }) : []), [synthetic, view]);
  const photos = useMemo(() => [...real, ...samples], [real, samples]);

  const original: Column = { title: LABELS.original, note: '', filter: 'original', correction, style: 0 };
  let columns: Column[] = [];
  if (view === 'all') {
    columns = PHOTO_FILTERS.map((filter) => {
      if (filter === 'original') return original;
      const style = filter === 'auto' ? 0 : picked[filter];
      return { title: LABELS[filter], note: filter === 'auto' ? CORRECTIONS[correction]!.name : STYLE_CANDIDATES[filter][style]!.name, filter, correction, style };
    });
  } else if (view === 'auto') {
    columns = [original, ...CORRECTIONS.map((c, i): Column => ({ title: `自動 ${c.name}`, note: c.note, filter: 'auto', correction: i, style: 0 }))];
  } else if (view !== 'numbers') {
    const filter = view;
    columns = [
      original,
      { title: LABELS.auto, note: CORRECTIONS[correction]!.name, filter: 'auto', correction, style: 0 },
      ...STYLE_CANDIDATES[filter].map((c, i): Column => ({ title: `${LABELS[filter]} ${c.name}`, note: c.note, filter, correction, style: i })),
    ];
  }

  return (
    <>
      <header>
        <span>{VIEWS.map((v) => <button key={v} type="button" aria-pressed={v === view} onClick={() => setView(v)}>{VIEW_LABELS[v]}</button>)}</span>
        <label>風格的強度 <input type="range" min={0} max={100} value={strength} onChange={(e) => setStrength(Number(e.target.value))} /> {strength}</label>
        <label>大小 <input type="range" min={120} max={600} step={20} value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label>
        <label>校正 <select value={correction} onChange={(e) => setCorrection(Number(e.target.value))}>{CORRECTIONS.map((c, i) => <option key={c.name} value={i}>{c.name}</option>)}</select></label>
        {view === 'all' && (Object.keys(picked) as (keyof typeof picked)[]).map((f) => (
          <label key={f}>{LABELS[f]} <select value={picked[f]} onChange={(e) => setPicked({ ...picked, [f]: Number(e.target.value) })}>{STYLE_CANDIDATES[f].map((c, i) => <option key={c.name} value={i}>{c.name}</option>)}</select></label>
        ))}
        <label><input type="checkbox" checked={synthetic} onChange={(e) => setSynthetic(e.target.checked)} /> 合成圖</label>
        <span className="muted">照片：{dir}（{real.length} 張）；按住照片看原圖</span>
      </header>
      <main>
        {failed.length > 0 && <p className="worse">打不開：{failed.join('、')}。HEIC 先轉成 JPEG：sips -s format jpeg 檔名.heic --out 檔名.jpg</p>}
        {view === 'numbers' ? <Numbers photos={photos} /> : photos.map((photo) => (
          <section key={photo.name} className="row">
            <div className="muted">{photo.name}</div>
            <div className="cells">{columns.map((c) => <Cell key={c.title} photo={photo} column={c} strength={strength} width={width} />)}</div>
          </section>
        ))}
      </main>
    </>
  );
}

createRoot(document.getElementById('lab')!).render(<StrictMode><Lab /></StrictMode>);
