// Picks the right YouTube Music result for a Spotify song: title similarity, artist bonus, length penalty.
export const norm = (s: string) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|- .*remaster.*|feat\..*/g, '')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .replace(/ +/g, ' ')
    .trim();

// 2*LCS/(len a + len b), like Python's difflib ratio.
export function similarity(a: string, b: string) {
  if (!a.length && !b.length) return 1;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = [0];
    for (let j = 1; j <= b.length; j++)
      cur[j] =
        a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return (2 * prev[b.length]) / (a.length + b.length);
}

export function score(
  title: string,
  artists: string,
  secs: number,
  ytTitle: string,
  ytInfo: string,
) {
  let s = similarity(norm(title), norm(ytTitle));
  const info = ytInfo.toLowerCase();
  if (
    artists
      .split(',')
      .some((a) => a.trim() && info.includes(a.trim().toLowerCase()))
  )
    s += 0.5;
  const d = ytInfo.match(/(\d+):(\d\d)(?!.*\d:\d)/);
  if (d && secs > 0) {
    const mins = +d[1] * 60;
    s -= Math.min(Math.abs(mins + +d[2] - secs), 60) / 120;
  }
  return s;
}
