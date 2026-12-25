import { net } from 'electron';

import { createPlugin } from '@/utils';

import { score } from './match';
import style from './style.css?inline';

type Track = { title: string; artists: string; secs: number };
type Ipc = { invoke: (event: string, ...args: unknown[]) => Promise<unknown> };
type Ytcfg = { get: (key: string) => string | number | undefined };

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

// Reads a public Spotify playlist from its embed page (no Spotify login needed, first 100 songs).
async function readSpotify(id: string) {
  if (!/^[A-Za-z0-9]+$/.test(id))
    throw new Error("That isn't a Spotify playlist link.");
  const html = await (
    await net.fetch(`https://open.spotify.com/embed/playlist/${id}`, {
      headers: { 'User-Agent': UA },
    })
  ).text();
  const m = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
  );
  if (!m) throw new Error("Couldn't read that playlist. Is it public?");
  type Entity = {
    name?: string;
    title?: string;
    trackList?: {
      title?: string;
      subtitle?: string;
      duration?: number;
      entityType?: string;
    }[];
  };
  const e = (
    JSON.parse(m[1]) as {
      props: { pageProps: { state: { data: { entity: Entity } } } };
    }
  ).props.pageProps.state.data.entity;
  return {
    name: e.name || e.title || 'Spotify playlist',
    tracks: (e.trackList || [])
      .filter((t) => (t.entityType || 'track') === 'track')
      .map((t) => ({
        title: t.title ?? '',
        artists: (t.subtitle ?? '').replace(/\u00a0/g, ' '),
        secs: Math.round((t.duration ?? 0) / 1000),
      })),
  };
}

// ---- YouTube Music API, as the signed-in user (runs in the page) ----------------------------
const cfg = () => (window as unknown as { ytcfg: Ytcfg }).ytcfg;

async function headers() {
  const c = Object.fromEntries(
    document.cookie
      .split('; ')
      .map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]),
  );
  const sid = c.SAPISID || c['__Secure-3PAPISID'];
  if (!sid) throw new Error('Sign in first (top right), then import.');
  const ts = Math.floor(Date.now() / 1000);
  const hash = await crypto.subtle.digest(
    'SHA-1',
    new TextEncoder().encode(`${ts} ${sid} ${location.origin}`),
  );
  const hex = [...new Uint8Array(hash)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    'Authorization': `SAPISIDHASH ${ts}_${hex}`,
    'X-Goog-AuthUser': String(cfg().get('SESSION_INDEX') ?? 0),
    'X-Origin': location.origin,
  };
  const page = cfg().get('DELEGATED_SESSION_ID'); // brand account / second channel
  if (page) h['X-Goog-PageId'] = String(page);
  return h;
}

async function api(endpoint: string, body: object) {
  const r = await fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    credentials: 'include',
    headers: await headers(),
    body: JSON.stringify({ context: cfg().get('INNERTUBE_CONTEXT'), ...body }),
  });
  if (!r.ok)
    throw new Error(
      r.status === 429
        ? 'Too many requests. Wait a minute and try again.'
        : `YouTube Music said ${r.status}.`,
    );
  return r.json();
}

type Item = {
  playlistItemData?: { videoId?: string };
  flexColumns?: {
    musicResponsiveListItemFlexColumnRenderer?: {
      text?: { runs?: { text: string }[] };
    };
  }[];
};
const colText = (c: NonNullable<Item['flexColumns']>[number]) =>
  (c.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [])
    .map((r) => r.text)
    .join('');

function items(o: unknown, out: Item[] = []): Item[] {
  if (Array.isArray(o)) o.forEach((x) => items(x, out));
  else if (o && typeof o === 'object') {
    const r = (o as { musicResponsiveListItemRenderer?: Item })
      .musicResponsiveListItemRenderer;
    if (r) out.push(r);
    Object.values(o).forEach((x) => items(x, out));
  }
  return out;
}

// Signed-in search is skewed by the account's history and misses obvious songs, so search signed
// out (like the phone app) and only fall back to the account if YouTube refuses.
async function search(query: string) {
  const body = { query, params: 'EgWKAQIIAWoMEA4QChADEAQQCRAF' };
  const client = (
    cfg().get('INNERTUBE_CONTEXT') as unknown as {
      client: { clientVersion: string; gl?: string };
    }
  ).client;
  const r = await fetch('/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion: client.clientVersion,
          hl: 'en',
          gl: client.gl ?? 'US',
        },
      },
      ...body,
    }),
  });
  return r.ok ? r.json() : api('search', body);
}

async function find(t: Track) {
  const r = await search(`${t.title} ${t.artists.split(',')[0]}`);
  let best: string | null = null;
  let top = 0.8;
  for (const it of items(r).slice(0, 5)) {
    const vid = it.playlistItemData?.videoId;
    const cols = it.flexColumns ?? [];
    if (!vid || cols.length < 2) continue;
    const s = score(
      t.title,
      t.artists,
      t.secs,
      colText(cols[0]),
      colText(cols[1]),
    );
    if (s > top) [top, best] = [s, vid];
  }
  return best;
}

// ---- Import screen (YouTube enforces Trusted Types: createElement/textContent only) ----------
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  txt?: string,
) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt) e.textContent = txt;
  return e;
}

function openImport(ipc: Ipc) {
  if (document.getElementById('zolify-modal')) return;
  const modal = el('div');
  modal.id = 'zolify-modal';
  const card = el('div', 'card');
  const close = el('button', 'x', '\u2715');
  close.onclick = () => modal.remove();
  const field = el('div', 'field');
  const input = el('input');
  input.placeholder = 'open.spotify.com/playlist/...';
  const paste = el('button', 'chip', 'Paste');
  paste.onclick = async () => {
    try {
      input.value = (await navigator.clipboard.readText()).trim();
    } catch {
      input.focus();
    }
  };
  field.append(input, paste);
  const go = el('button', 'go', 'Import playlist');
  const status = el('div', 'status');
  const bar = el('div', 'bar');
  const fill = el('div');
  const done = el('div', 'done');
  const list = el('div', 'list');
  bar.append(fill);
  bar.style.display = done.style.display = status.style.display = 'none';
  card.append(
    close,
    el('h2', undefined, 'Import from Spotify'),
    el(
      'div',
      'hint',
      "Paste a public Spotify playlist link. We'll find every song and save it to your Library.",
    ),
    field,
    go,
    status,
    bar,
    done,
    list,
  );
  modal.append(card);
  modal.onclick = (e) => {
    if (e.target === modal) modal.remove();
  };
  document.body.append(modal);
  navigator.clipboard
    .readText()
    .then((c) => {
      if (c.includes('open.spotify.com/playlist')) input.value = c.trim();
    })
    .catch(() => {});
  input.focus();

  const say = (s: string, err = false) => {
    status.textContent = s;
    status.className = 'status' + (err ? ' err' : '');
    status.style.display = '';
  };
  const row = (t: Track, ok: boolean) => {
    const r = el('div', 'row');
    const ic = el('div', 'ic', ok ? '\u2713' : '\u2715');
    const col = el('div');
    ic.style.background = ok ? '#1db954' : '#2a2a2a';
    ic.style.color = ok ? '#000' : '#b3b3b3';
    col.style.minWidth = '0';
    const tt = el('div', 't', t.title);
    if (!ok) tt.style.color = '#7a7a7a';
    col.append(
      tt,
      el('div', 'a', ok ? t.artists : `${t.artists}  \u2022  not found`),
    );
    r.append(ic, col);
    list.prepend(r);
  };

  go.onclick = async () => {
    const m = input.value.match(/playlist[/:]([A-Za-z0-9]+)/);
    if (!m) return say("That isn't a Spotify playlist link.", true);
    go.disabled = true;
    go.textContent = 'Importing\u2026';
    list.textContent = '';
    done.style.display = 'none';
    try {
      await headers(); // fail fast if not signed in
      say('Reading Spotify playlist\u2026');
      const pl = (await ipc.invoke('spotify-import:read', m[1])) as {
        name: string;
        tracks: Track[];
      };
      if (!pl.tracks.length) throw new Error('No songs in that playlist.');
      const ids: string[] = [];
      let missing = 0;
      bar.style.display = '';
      for (let i = 0; i < pl.tracks.length; i++) {
        const t = pl.tracks[i];
        let vid: string | null = null;
        try {
          vid = await find(t);
        } catch (e) {
          if (/Too many/.test(String(e))) throw e;
        }
        if (vid && !ids.includes(vid)) ids.push(vid);
        else if (!vid) missing++;
        row(t, !!vid);
        say(`Finding songs\u2026  ${i + 1} / ${pl.tracks.length}`);
        fill.style.width = `${((i + 1) * 100) / pl.tracks.length}%`;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!ids.length)
        throw new Error('None of these songs were found on YouTube Music.');
      say('Saving playlist\u2026');
      const r = (await api('playlist/create', {
        title: pl.name,
        description: 'Imported from Spotify',
        privacyStatus: 'PRIVATE',
        videoIds: ids,
      })) as { playlistId?: string };
      if (!r.playlistId)
        throw new Error("YouTube Music didn't create the playlist.");
      status.style.display = bar.style.display = 'none';
      done.textContent = '';
      const open = el('button', 'go', 'Open playlist');
      open.onclick = () => {
        modal.remove();
        location.href = `/playlist?list=${r.playlistId}`;
      };
      done.append(
        el('b', undefined, '\u2713  Added to your Library'),
        el('div', 'name', pl.name),
        el(
          'div',
          'sub',
          `${ids.length} of ${pl.tracks.length} songs added` +
            (missing ? `  \u2022  ${missing} not found` : ''),
        ),
        open,
      );
      done.style.display = '';
    } catch (e) {
      const msg = String((e as Error).message || e).replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        '',
      );
      say(
        /Failed to fetch|network/i.test(msg)
          ? 'No internet connection. Check it and try again.'
          : msg,
        true,
      );
      bar.style.display = 'none';
    }
    go.disabled = false;
    go.textContent = 'Import playlist';
  };
}

export default createPlugin({
  name: () => 'Spotify Import',
  description: () =>
    'Adds an "Import from Spotify" button that copies a public Spotify playlist into your Library.',
  restartNeeded: false,
  config: { enabled: true },

  backend({ ipc }) {
    ipc.handle('spotify-import:read', (id: string) => readSpotify(id));
  },

  renderer: {
    styleSheet: null as CSSStyleSheet | null,
    timer: 0 as ReturnType<typeof setInterval> | 0,

    async start({ ipc }) {
      this.styleSheet = new CSSStyleSheet();
      await this.styleSheet.replace(style);
      document.adoptedStyleSheets = [
        ...document.adoptedStyleSheets,
        this.styleSheet,
      ];
      // YouTube re-renders the nav bar, so keep the button in place
      this.timer = setInterval(() => {
        const right = document.querySelector(
          'ytmusic-nav-bar #right-content, ytmusic-nav-bar .right-content',
        );
        if (right && !document.getElementById('zolify-btn')) {
          const b = el('button', undefined, '\u2b07  Import from Spotify');
          b.id = 'zolify-btn';
          b.onclick = () => openImport(ipc);
          right.prepend(b);
        }
      }, 1000);
    },
    async stop() {
      clearInterval(this.timer);
      document.getElementById('zolify-btn')?.remove();
      await this.styleSheet?.replace('');
    },
  },
});
