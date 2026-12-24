/**
 * Funcoes que rodam DENTRO da pagina e das molduras (chrome.scripting, func serializada: nada de fora do corpo).
 * Quem baixa e o servidor MCP (bridge-server/src/midia.js); aqui so se descobre o que existe e se entrega o que o
 * site recusa a quem nao e o navegador.
 */
export interface MidiaAchada {
  url: string;
  /** hls/dash = lista de pedacos; video/audio = arquivo; blob = montado na pagina; embutido = player de outro site. */
  tipo: 'hls' | 'dash' | 'video' | 'audio' | 'blob' | 'embutido';
  de: string;
  dur?: number;
  w?: number;
  h?: number;
  titulo?: string;
}
export interface MidiaDaMoldura { frame: string; titulo: string; drm: boolean; videos: number; tocando: boolean; itens: MidiaAchada[] }

export function acharMidia(): MidiaDaMoldura {
  const itens = new Map<string, MidiaAchada>();
  const tipoDe = (u: string): MidiaAchada['tipo'] | null => {
    if (/\.m3u8(\?|#|$)|\/m3u8\b|format=m3u8|\/hls\/.*(master|index|playlist)(\?|$)/i.test(u)) return 'hls';
    if (/\.mpd(\?|#|$)|format=mpd/i.test(u)) return 'dash';
    if (/\.(mp4|webm|mov|m4v|mkv|ogv)(\?|#|$)|mime(_type)?=video/i.test(u)) return 'video';
    if (/\.(mp3|m4a|aac|ogg|opus|wav|flac)(\?|#|$)|mime(_type)?=audio/i.test(u)) return 'audio';
    return null;
  };
  const por = (u: string | null | undefined, de: string, tipo?: MidiaAchada['tipo'], extra: Partial<MidiaAchada> = {}) => {
    if (!u || itens.size >= 200) return;
    let abs: string;
    try { abs = new URL(u, location.href).href; } catch { return; }
    const t = abs.startsWith('blob:') ? 'blob' : (tipo ?? tipoDe(abs));
    if (!t || !/^(https?|blob):/.test(abs)) return;
    // Pedaco solto de uma lista (seg-12.mp4, init.mp4, range=0-1): sozinho nao toca.
    if (t === 'video' && /(\/|[-_.])(seg(ment)?|chunk|frag(ment)?|init|part)[-_.]?\d*[^/]*\.(mp4|m4v|webm)|\/range\/|[?&](bytestart|range|sq)=/i.test(abs)) return;
    const ja = itens.get(abs);
    if (ja) Object.assign(ja, extra); else itens.set(abs, { url: abs, tipo: t, de, ...extra });
  };

  const raizes: Array<Document | ShadowRoot> = [document];
  for (let i = 0; i < raizes.length && raizes.length < 400; i += 1) {
    raizes[i].querySelectorAll('*').forEach((e) => { if (e.shadowRoot) raizes.push(e.shadowRoot); });
  }
  const todos = <T extends Element>(s: string) => raizes.flatMap((r) => [...r.querySelectorAll<T>(s)]);

  let drm = false;
  let tocando = false;
  const videos = todos<HTMLMediaElement>('video,audio');
  for (const v of videos) {
    if (v.mediaKeys) drm = true;
    if (!v.paused && v.readyState > 2) tocando = true;
    const extra = {
      dur: Number.isFinite(v.duration) ? Math.round(v.duration) : undefined,
      w: (v as HTMLVideoElement).videoWidth || undefined, h: (v as HTMLVideoElement).videoHeight || undefined,
    };
    const tipo = v.tagName === 'AUDIO' ? 'audio' as const : 'video' as const;
    for (const u of [v.currentSrc, v.src, ...[...v.querySelectorAll('source')].map((s) => s.src), v.getAttribute('data-src')]) {
      if (u) por(u, 'player', tipoDe(u) ?? tipo, extra);
    }
  }

  try {
    for (const e of performance.getEntriesByType('resource')) {
      const t = tipoDe(e.name);
      if (t && t !== 'audio') por(e.name, 'rede', t);
      else if (/\/(master|playlist)\.json(\?|$)/i.test(e.name)) por(e.name, 'rede', 'hls');
    }
  } catch { /* sem historico */ }

  document.querySelectorAll('meta[property^="og:video"],meta[name="twitter:player:stream"],meta[itemprop="contentUrl"]').forEach((m) => {
    const u = (m as HTMLMetaElement).content;
    if (tipoDe(u)) por(u, 'meta');
  });
  const andar = (o: unknown, fundo = 0): void => {
    if (!o || typeof o !== 'object' || fundo > 6) return;
    if (Array.isArray(o)) { o.forEach((x) => andar(x, fundo + 1)); return; }
    const r = o as Record<string, unknown>;
    if (typeof r.contentUrl === 'string') por(r.contentUrl, 'ficha da pagina', undefined, { titulo: typeof r.name === 'string' ? r.name.slice(0, 120) : undefined });
    if (typeof r.embedUrl === 'string') por(r.embedUrl, 'ficha da pagina', tipoDe(r.embedUrl) ?? 'embutido');
    Object.values(r).forEach((x) => andar(x, fundo + 1));
  };
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => { try { andar(JSON.parse(s.textContent ?? '')); } catch { /* ficha quebrada */ } });

  // Endereco escrito no codigo da pagina (configuracao do player), inclusive com as barras escapadas.
  let lido = 0;
  for (const s of document.scripts) {
    if (s.src || lido > 6_000_000) continue;
    const t = s.textContent ?? '';
    lido += t.length;
    if (!/m3u8|\.mpd|\.mp4|\.webm/i.test(t)) continue;
    const limpo = t.replace(/\\u002[fF]/g, '/').replace(/\\u0026/g, '&').replace(/\\\//g, '/').replace(/&amp;/g, '&');
    for (const m of limpo.matchAll(/https?:\/\/[^\s"'<>\\)]+?\.(?:m3u8|mpd|mp4|webm)(?:\?[^\s"'<>\\)]*)?/gi)) por(m[0], 'codigo da pagina');
  }

  const PLAYER = /youtube(-nocookie)?\.com\/embed|player\.vimeo\.com|dailymotion\.com\/embed|wistia|pandavideo|converteai|vturb|spotlightr|loom\.com\/embed|streamable\.com|cloudflarestream|videodelivery|mediadelivery|bunnycdn|jwplayer|jwplatform|brightcove|kaltura|vidyard|globoplay|facebook\.com\/plugins\/video|tiktok\.com\/(embed|player)|rumble\.com\/embed|odysee|twitch\.tv|ok\.ru\/videoembed|drive\.google\.com\/file/i;
  for (const f of todos<HTMLIFrameElement>('iframe')) {
    const u = f.src || f.getAttribute('data-src') || f.getAttribute('data-lazy-src') || '';
    if (PLAYER.test(u)) por(u, 'player embutido', 'embutido');
  }
  return { frame: location.href, titulo: document.title.slice(0, 160), drm, videos: videos.length, tocando, itens: [...itens.values()] };
}

/** Da play sem som em todo video da moldura; sem video ainda, clica no botao de play do player. */
export async function tocarMidia(clicar: boolean): Promise<number> {
  const raizes: Array<Document | ShadowRoot> = [document];
  for (let i = 0; i < raizes.length && raizes.length < 400; i += 1) {
    raizes[i].querySelectorAll('*').forEach((e) => { if (e.shadowRoot) raizes.push(e.shadowRoot); });
  }
  const videos = raizes.flatMap((r) => [...r.querySelectorAll<HTMLVideoElement>('video')]);
  for (const v of videos) { v.muted = true; await Promise.race([v.play().catch(() => {}), new Promise((ok) => { setTimeout(ok, 800); })]); }
  if (videos.some((v) => !v.paused) || !clicar) return videos.length;
  const alvo = raizes.flatMap((r) => [...r.querySelectorAll<HTMLElement>('button,[role="button"],[class*="play" i],[id*="play" i]')])
    .filter((e) => /play|reproduzir|assistir/i.test(`${e.getAttribute('aria-label') ?? ''} ${e.title} ${e.id} ${typeof e.className === 'string' ? e.className : ''}`) && !/playlist|display|autoplay/i.test(`${e.id} ${typeof e.className === 'string' ? e.className : ''}`))
    .map((e) => ({ e, r: e.getBoundingClientRect() }))
    .filter(({ e, r }) => r.width >= 24 && r.height >= 24 && !e.closest('a[href]:not([href^="#"])'))
    .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
  alvo?.e.click();
  return videos.length;
}

export interface Pedaco { ok: boolean; status?: number; tipo?: string; total?: number; base64?: string; erro?: string }

/** Busca o endereco de DENTRO da moldura (origem, Referer e login do proprio site) e entrega aos pedacos. */
export async function pedacoDaMidia(url: string, desde: number, tam: number): Promise<Pedaco> {
  const g = globalThis as unknown as { __ponteArquivos?: Map<string, { b: Blob; status: number; tipo: string }> };
  g.__ponteArquivos ??= new Map();
  let a = g.__ponteArquivos.get(url);
  if (!a) {
    let erro = '';
    for (const credentials of ['include', 'omit'] as const) {
      try {
        const r = await fetch(url, { credentials });
        if (!r.ok) { erro = `HTTP ${r.status}`; continue; }
        a = { b: await r.blob(), status: r.status, tipo: r.headers.get('content-type') ?? '' };
        break;
      } catch (e) { erro = String((e as Error)?.message ?? e); }
    }
    if (!a) return { ok: false, erro };
    g.__ponteArquivos.set(url, a);
  }
  const fatia = a.b.slice(desde, desde + tam);
  const dado = await new Promise<string>((ok, nao) => {
    const l = new FileReader();
    l.onload = () => ok(String(l.result));
    l.onerror = () => nao(l.error);
    l.readAsDataURL(fatia);
  });
  if (desde + tam >= a.b.size) g.__ponteArquivos.delete(url);
  return { ok: true, status: a.status, tipo: a.tipo || a.b.type, total: a.b.size, base64: dado.slice(dado.indexOf(',') + 1) };
}

export interface AndamentoDaCaptura {
  tem: boolean; drm: boolean; morto: boolean; dur: number; ate: number; fim: boolean;
  faixas: Array<{ n: number; fonte: number; mime: string; total: number; naFila: number }>;
}

/** Acende a copia nesta aba e empurra o video: pula para o fim do que ja carregou, e o player busca o proximo pedaco. */
export async function andarCaptura(desde: number): Promise<AndamentoDaCaptura> {
  type Cap = { ativo: boolean; morto: boolean; drm: boolean; faixas: Array<{ fonte: number; mime: string; total: number; pedacos: Uint8Array[] }> };
  const cap = (window as unknown as { __ponteCap?: Cap }).__ponteCap;
  const vazio = { tem: false, drm: false, morto: false, dur: 0, ate: 0, fim: false, faixas: [] };
  if (!cap) return vazio;
  cap.ativo = true;
  const raizes: Array<Document | ShadowRoot> = [document];
  for (let i = 0; i < raizes.length && raizes.length < 400; i += 1) {
    raizes[i].querySelectorAll('*').forEach((e) => { if (e.shadowRoot) raizes.push(e.shadowRoot); });
  }
  const v = raizes.flatMap((r) => [...r.querySelectorAll('video')])
    .filter((x) => x.currentSrc.startsWith('blob:') || x.srcObject)
    .sort((a, b) => (b.duration || 0) - (a.duration || 0))[0];
  const faixas = cap.faixas.map((f, n) => ({ n, fonte: f.fonte, mime: f.mime, total: f.total, naFila: f.pedacos.length }));
  if (!v) return { ...vazio, tem: true, drm: cap.drm, morto: cap.morto, faixas };
  v.muted = true;
  if (v.currentTime < desde - 1 && v.readyState > 0) v.currentTime = desde;
  if (v.paused && !v.ended) await Promise.race([v.play().catch(() => {}), new Promise((ok) => { setTimeout(ok, 500); })]);
  const b = v.buffered;
  let ate = v.currentTime;
  for (let i = 0; i < b.length; i += 1) if (b.start(i) <= ate + 0.6 && b.end(i) > ate) ate = b.end(i);
  const dur = Number.isFinite(v.duration) ? v.duration : 0;
  const fim = dur > 0 && (ate >= dur - 0.6 || v.ended);
  if (!fim && ate - v.currentTime > 1.5) v.currentTime = ate - 0.4;
  return { tem: true, drm: cap.drm, morto: cap.morto, dur, ate, fim, faixas };
}

/** Tira da memoria da pagina o que ja foi copiado, em ordem, ate `teto` bytes por vez. */
export function lerCaptura(teto: number): Array<{ n: number; base64: string }> {
  const cap = (window as unknown as { __ponteCap?: { guardado: number; faixas: Array<{ pedacos: Uint8Array[] }> } }).__ponteCap;
  const saida: Array<{ n: number; base64: string }> = [];
  if (!cap) return saida;
  let soma = 0;
  for (let n = 0; n < cap.faixas.length && soma < teto; n += 1) {
    const fila = cap.faixas[n].pedacos;
    while (fila.length && soma < teto) {
      const p = fila.shift()!;
      cap.guardado -= p.length;
      soma += p.length;
      let s = '';
      for (let i = 0; i < p.length; i += 0x8000) s += String.fromCharCode(...p.subarray(i, i + 0x8000));
      saida.push({ n, base64: btoa(s) });
    }
  }
  return saida;
}
