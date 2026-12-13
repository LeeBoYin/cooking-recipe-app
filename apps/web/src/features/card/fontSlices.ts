// 芫荽照 Unicode 範圍切成許多小檔（和 Google Fonts 的切法相同）：挑出畫面上的字會用到哪幾檔。

export function parseUnicodeRange(value: string): [number, number][] {
  return value.split(',').map((part) => {
    const [from, to] = part.trim().replace(/^u\+/i, '').split('-');
    const start = parseInt(from ?? '', 16);
    return [start, to === undefined ? start : parseInt(to, 16)];
  });
}

export function neededSlices(text: string, ranges: Record<string, string>): string[] {
  const codes = new Set(Array.from(text, (ch) => ch.codePointAt(0)!));
  return Object.entries(ranges)
    .filter(([, value]) => {
      const spans = parseUnicodeRange(value);
      for (const code of codes) if (spans.some(([a, b]) => code >= a && code <= b)) return true;
      return false;
    })
    .map(([key]) => key);
}
