import type { ModuloCapacidades } from './registro';
import { executarJs } from './js';
import { siteSimples } from '../../debugger-manager';
import { avaliarEmTodas } from '../../execution-engine/molduras';
import {
  acharMidia, andarCaptura, lerCaptura, pedacoDaMidia, tocarMidia, type MidiaAchada, type Pedaco,
} from './midia-achar';

/**
 * Baixar midia da pagina (26/09/2026, pedido do usuário: "o motor dessas
 * extensoes de baixar do Behance/Instagram/YouTube dentro do nosso MCP").
 *
 * A extensao so faz o que so ela alcanca: o endereco da aba, os cookies
 * COMPLETOS da sessao (dominio, validade — o yt-dlp e o gallery-dl pedem o
 * arquivo no formato Netscape, nao "nome=valor") e a lista de imagens e
 * videos da pagina. Quem baixa e o servidor MCP, no Windows, com os motores
 * de comunidade (bridge-server/src/midia.js).
 */

interface CookieCompleto {
  domain: string;
  hostOnly: boolean;
  path: string;
  secure: boolean;
  expirationDate?: number;
  name: string;
  value: string;
}

async function cookiesDe(urls: string[]): Promise<CookieCompleto[]> {
  const vistos = new Map<string, CookieCompleto>();
  for (const url of urls) {
    if (!/^https?:/i.test(url)) continue;
    const lista = await chrome.cookies.getAll({ url }).catch(() => [] as chrome.cookies.Cookie[]);
    for (const c of lista) {
      vistos.set(`${c.domain}|${c.path}|${c.name}`, {
        domain: c.domain, hostOnly: c.hostOnly, path: c.path, secure: c.secure,
        expirationDate: c.expirationDate, name: c.name, value: c.value,
      });
    }
  }
  return [...vistos.values()];
}

const LISTAR = `(async function(minPx, rolar){
  // Rolagem ate o fim: Behance, Pinterest e cia so carregam a imagem quando ela
  // entra na tela (lazy load). Sem rolar, a lista sai com meia duzia.
  if (rolar) {
    var ultimo = -1;
    for (var passo = 0; passo < 80; passo++) {
      window.scrollBy(0, Math.max(400, innerHeight * 0.9));
      await new Promise(function (r) { setTimeout(r, 350); });
      var fim = document.documentElement.scrollHeight;
      if (window.scrollY + innerHeight >= fim - 5) {
        if (fim === ultimo) break;
        ultimo = fim;
        await new Promise(function (r) { setTimeout(r, 900); });
      }
    }
    window.scrollTo(0, 0);
    await new Promise(function (r) { setTimeout(r, 300); });
  }
  var out = new Map();
  function add(u, tipo, w, h) {
    if (!u || /^data:/i.test(u)) return;
    try { u = new URL(u, location.href).href; } catch (e) { return; }
    if (!out.has(u)) out.set(u, { url: u, tipo: tipo, w: w || 0, h: h || 0 });
  }
  // Maior candidato do srcset: e o truque de toda extensao "baixar em alta".
  function maior(el) {
    var ss = el.getAttribute('srcset') || '';
    var melhor = null, bw = -1;
    ss.split(',').forEach(function (p) {
      var partes = p.trim().split(/\\s+/);
      if (!partes[0]) return;
      var n = parseFloat(partes[1]) || 0;
      if (n >= bw) { bw = n; melhor = partes[0]; }
    });
    return melhor || el.currentSrc || el.src;
  }
  document.querySelectorAll('img').forEach(function (img) {
    var w = img.naturalWidth, h = img.naturalHeight;
    if (Math.max(w, h) < minPx) return;
    var pic = img.closest('picture');
    var fonte = pic ? pic.querySelector('source[srcset]') : null;
    add(fonte ? maior(fonte) : maior(img), 'imagem', w, h);
  });
  // Imagem de fundo por CSS (capa, galeria): so em caixa que apareceria grande na tela.
  Array.prototype.slice.call(document.querySelectorAll('*'), 0, 8000).forEach(function (e) {
    var r = e.getBoundingClientRect();
    if (Math.max(r.width, r.height) < minPx) return;
    var f = getComputedStyle(e).backgroundImage;
    if (!f || f.indexOf('url(') < 0) return;
    (f.match(/url\\((['"]?)([^'")]+)\\1\\)/g) || []).forEach(function (u) { add(u.replace(/^url\\(['"]?|['"]?\\)$/g, ''), 'imagem', r.width, r.height); });
  });
  document.querySelectorAll('video').forEach(function (v) {
    var s = v.querySelector('source');
    var u = v.currentSrc || v.src || (s && s.src);
    if (u) add(u, /^blob:/i.test(u) ? 'video-em-pedacos' : 'video', v.videoWidth, v.videoHeight);
  });
  ['og:image', 'og:image:secure_url', 'twitter:image', 'og:video', 'og:video:secure_url'].forEach(function (p) {
    var m = document.querySelector('meta[property="' + p + '"],meta[name="' + p + '"]');
    if (m && m.content) add(m.content, /video/.test(p) ? 'video' : 'imagem', 0, 0);
  });
  document.querySelectorAll('a[href]').forEach(function (a) {
    var h = a.getAttribute('href') || '';
    if (/\\.(jpe?g|png|webp|gif|avif|mp4|webm|mov)(\\?|#|$)/i.test(h)) add(h, /\\.(mp4|webm|mov)/i.test(h) ? 'video' : 'imagem', 0, 0);
  });
  return Array.from(out.values()).slice(0, 500);
})`;

/**
 * Videos em PEDACOS (HLS/DASH) carregados pela pagina ou por qualquer moldura:
 * o historico de recursos de cada frame (performance) guarda o endereco da
 * lista de pedacos, assinado, que o yt-dlp baixa direto. No player do Vimeo,
 * a configuracao traz tambem a lista HLS escolhida pelo proprio player.
 */
const STREAMS = `(function(){
  var out = [];
  try {
    performance.getEntriesByType('resource').forEach(function (e) {
      if (/\\.(m3u8|mpd)(\\?|$)|\\/(master|playlist)\\.json(\\?|$)/i.test(e.name)) out.push(e.name);
    });
  } catch (e) {}
  try {
    var cfg = window.playerConfig || (window.vimeo && window.vimeo.clip_page_config && window.vimeo.clip_page_config.player && window.vimeo.clip_page_config.player.config);
    var hls = cfg && cfg.request && cfg.request.files && cfg.request.files.hls;
    if (hls && hls.cdns) {
      var cdn = hls.cdns[hls.default_cdn] || hls.cdns[Object.keys(hls.cdns)[0]];
      if (cdn && cdn.url) out.unshift(cdn.url);
    }
    if (cfg && cfg.video) out.push('titulo:' + (cfg.video.title || '') + '|id:' + (cfg.video.id || ''));
  } catch (e) {}
  return out;
})()`;

const dormir = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });

/** Roda a funcao na pagina e em toda moldura (de qualquer site). Moldura que recusa so fica de fora. */
async function emTodas<A extends unknown[], T>(tabId: number, func: (...a: A) => T, args: A, mundo: 'MAIN' | 'ISOLATED' = 'ISOLATED'): Promise<Array<{ frameId: number; valor: Awaited<T> }>> {
  const r = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func, args, world: mundo } as chrome.scripting.ScriptInjection<A, T>).catch(() => []);
  return r.filter((x) => x.result !== undefined && x.result !== null).map((x) => ({ frameId: x.frameId, valor: x.result as Awaited<T> }));
}

export interface MidiaDaAba { itens: Array<MidiaAchada & { frameId: number; frame: string }>; drm: boolean; videos: number; tocando: boolean; titulo: string }

async function achar(tabId: number): Promise<MidiaDaAba> {
  const quadros = await emTodas(tabId, acharMidia, []);
  const itens = new Map<string, MidiaDaAba['itens'][number]>();
  for (const q of quadros) for (const i of q.valor.itens) if (!itens.has(i.url)) itens.set(i.url, { ...i, frameId: q.frameId, frame: q.valor.frame });
  // A lista HLS escolhida pelo player do Vimeo mora numa variavel da pagina, fora do alcance do mundo isolado.
  for (const s of await avaliarEmTodas<string[]>(tabId, STREAMS).catch(() => [])) {
    for (const u of s.valor ?? []) {
      if (!/^https?:/.test(u) || itens.has(u)) continue;
      const q = quadros.find((x) => { try { return new URL(x.valor.frame).host === s.onde; } catch { return false; } }) ?? quadros[0];
      itens.set(u, { url: u, tipo: /\.mpd/i.test(u) ? 'dash' : 'hls', de: 'player', frameId: q?.frameId ?? 0, frame: q?.valor.frame ?? '' });
    }
  }
  return {
    itens: [...itens.values()], drm: quadros.some((q) => q.valor.drm), videos: quadros.reduce((n, q) => n + q.valor.videos, 0),
    tocando: quadros.some((q) => q.valor.tocando), titulo: quadros.find((q) => q.frameId === 0)?.valor.titulo ?? '',
  };
}

/** O que o site recusa ate por dentro da pagina (sem CORS) ainda passa pela extensao, com os mesmos cookies. */
const pelaExtensao = new Map<string, Blob>();
async function pedacoPelaExtensao(url: string, desde: number, tam: number): Promise<Pedaco> {
  let b = pelaExtensao.get(url);
  if (!b) {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) return { ok: false, erro: `HTTP ${r.status}` };
    b = await r.blob();
    pelaExtensao.set(url, b);
    setTimeout(() => pelaExtensao.delete(url), 5 * 60_000);
  }
  const bytes = new Uint8Array(await b.slice(desde, desde + tam).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  if (desde + tam >= b.size) pelaExtensao.delete(url);
  return { ok: true, status: 200, tipo: b.type, total: b.size, base64: btoa(s) };
}

const CAPTURA = 'ponte-captura-midia';
const desligarCaptura = () => chrome.scripting.unregisterContentScripts({ ids: [CAPTURA] }).catch(() => {});

export const modulo: ModuloCapacidades = {
  nome: 'midia',
  capacidades: [
    {
      nome: 'cap_midia_contexto',
      async executar(ctx) {
        const aba = await chrome.tabs.get(ctx.tabId);
        const urlAba = aba.url ?? '';
        const pedida = typeof ctx.params.url === 'string' ? (ctx.params.url as string) : '';
        const quadros = await emTodas(ctx.tabId, () => location.href, []);
        const urls = [urlAba, pedida, ...quadros.map((q) => q.valor), ...((ctx.params.urls as unknown as string[] | undefined) ?? [])].filter(Boolean);
        return { urlAba, tituloAba: aba.title ?? '', cookies: await cookiesDe(urls) };
      },
    },
    {
      /** O que a aba tem de video e audio. `tocar` da play sem som e espera o player revelar o endereco. */
      nome: 'cap_midia_achar',
      async executar(ctx): Promise<MidiaDaAba> {
        let r = await achar(ctx.tabId);
        const util = (x: MidiaDaAba) => x.itens.some((i) => i.tipo === 'hls' || i.tipo === 'dash' || i.tipo === 'video');
        if (ctx.params.tocar !== true || ctx.emSomenteLeitura || util(r) || (await siteSimples(ctx.tabId))) return r;
        const n = (await emTodas(ctx.tabId, tocarMidia, [false])).reduce((s, x) => s + x.valor, 0);
        if (!n) await emTodas(ctx.tabId, tocarMidia, [true]);
        for (const fim = Date.now() + 8_000; Date.now() < fim && !util(r);) {
          await dormir(800);
          r = await achar(ctx.tabId);
        }
        return r;
      },
    },
    {
      nome: 'cap_midia_buscar',
      async executar(ctx): Promise<Pedaco & { via?: string }> {
        const p = ctx.params as unknown as { url: string; frame_id?: number; desde?: number; tam?: number; via?: string };
        const desde = Number(p.desde) || 0;
        const tam = Math.min(Number(p.tam) || 3_000_000, 6_000_000);
        if (!/^(https?|blob):/.test(p.url ?? '')) throw new Error('endereco de midia invalido');
        let erro = '';
        if (p.via !== 'extensao') {
          const r = await chrome.scripting.executeScript({ target: { tabId: ctx.tabId, frameIds: [p.frame_id ?? 0] }, func: pedacoDaMidia, args: [p.url, desde, tam] })
            .then((x) => x[0]?.result as Pedaco | undefined).catch((e) => ({ ok: false, erro: String(e?.message ?? e) } as Pedaco));
          if (r?.ok) return { ...r, via: 'pagina' };
          erro = r?.erro ?? 'a pagina nao respondeu';
        }
        if (p.url.startsWith('blob:')) return { ok: false, erro };
        const e = await pedacoPelaExtensao(p.url, desde, tam).catch((x) => ({ ok: false, erro: String(x?.message ?? x) } as Pedaco));
        return e.ok ? { ...e, via: 'extensao' } : { ok: false, erro: `${erro} / ${e.erro}` };
      },
    },
    {
      /** Copia do que o player monta (MediaSource). Fases: ligar (antes de recarregar), andar, ler, desligar. */
      nome: 'cap_midia_captura',
      altera: true,
      async executar(ctx) {
        const p = ctx.params as unknown as { fase: string; hosts?: string[]; desde?: number; frame_id?: number };
        if (p.fase === 'desligar') { await desligarCaptura(); return { ok: true }; }
        if (p.fase === 'ligar') {
          if (await siteSimples(ctx.tabId)) throw new Error('neste site a ponte nao toca na pagina: use as ferramentas browser_flow_*');
          await desligarCaptura();
          const quadros = (await emTodas(ctx.tabId, () => location.host, [])).map((x) => x.valor);
          const hosts = [...new Set([...quadros, ...(p.hosts ?? [])].filter(Boolean))].slice(0, 30);
          await chrome.scripting.registerContentScripts([{
            id: CAPTURA, js: ['captura-midia.js'], matches: hosts.map((h) => `*://${h.replace(/:\d+$/, '')}/*`),
            allFrames: true, runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false,
          }]);
          setTimeout(() => void desligarCaptura(), 45_000);
          return { hosts };
        }
        if (p.fase === 'ler') return chrome.scripting.executeScript({ target: { tabId: ctx.tabId, frameIds: [p.frame_id ?? 0] }, func: lerCaptura, args: [3_000_000], world: 'MAIN' }).then((x) => x[0]?.result ?? []);
        return (await emTodas(ctx.tabId, andarCaptura, [Number(p.desde) || 0], 'MAIN')).filter((x) => x.valor.tem).map((x) => ({ frameId: x.frameId, ...x.valor }));
      },
    },
    {
      // Grava texto/HTML de um trecho da pagina direto no disco (26/09/2026,
      // sessao Storytelling: o Gemini barra fetch de blob:, e usar a area de
      // transferencia disputava o Ctrl+C do usuário). O conteudo nao passa
      // pela conversa do agente: o servidor grava e devolve so o tamanho.
      nome: 'cap_salvar_texto',
      async executar(ctx) {
        const seletor = typeof ctx.params.seletor === 'string' ? (ctx.params.seletor as string) : '';
        const formato = ctx.params.formato === 'html' ? 'html' : 'texto';
        const r = await executarJs(ctx.tabId, `(function(sel, fmt){
          var els = sel ? Array.prototype.slice.call(document.querySelectorAll(sel)) : [document.body];
          if (!els.length) return { erro: 'nenhum elemento casou com o seletor ' + sel };
          var partes = els.map(function (e) { return fmt === 'html' ? e.outerHTML : (e.innerText || e.textContent || ''); });
          var nl = String.fromCharCode(10);
          return { texto: partes.join(fmt === 'html' ? nl : nl + nl), n: els.length };
        })(${JSON.stringify(seletor)}, ${JSON.stringify(formato)})`, ctx.emSomenteLeitura) as { texto?: string; n?: number; erro?: string } | undefined;
        if (!r || r.erro) throw new Error(r?.erro ?? 'a pagina nao devolveu o texto');
        const bytes = new TextEncoder().encode(r.texto ?? '');
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { base64: btoa(bin), tipo: formato === 'html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', elementos: r.n };
      },
    },
    {
      nome: 'cap_midia_listar',
      async executar(ctx) {
        const minPx = Number(ctx.params.min_px ?? 200);
        const rolar = ctx.params.rolar === true;
        const r = await executarJs(
          ctx.tabId, `${LISTAR}(${Number.isFinite(minPx) ? minPx : 200}, ${rolar})`, ctx.emSomenteLeitura,
          undefined, 60_000,
        );
        return Array.isArray(r) ? r : [];
      },
    },
  ],
};
