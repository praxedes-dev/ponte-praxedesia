/**
 * browser_baixar_midia: video, audio e imagem de qualquer pagina, em cinco camadas, da mais leve a mais teimosa:
 *   1. yt-dlp sem login (cerca de 1.800 sites) e gallery-dl (imagem em alta, cerca de 300 sites);
 *   2. os mesmos com os cookies do Chrome, so se sem login nao deu (conta logada em robo de download e risco a toa);
 *   3. o que a aba carregou: lista de pedacos (HLS/DASH), arquivo do player, player embutido, ficha e codigo da pagina;
 *   4. o mesmo endereco buscado por DENTRO do Chrome, quando o site recusa quem nao e o navegador;
 *   5. captura do que o player monta (MediaSource), adiantando o video sem som, para site que nao mostra endereco nenhum.
 * Video com DRM (Netflix, Globoplay pago) nao sai por nenhuma delas, e a resposta diz isso.
 *
 * Os cookies viram um arquivo temporario (formato Netscape) e sao APAGADOS no fim, deu certo ou nao.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, extname, basename, delimiter } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CONFIG_DIR } from './token.js';

/**
 * Pasta do ffmpeg para o yt-dlp juntar video e audio (02/11/2026: saiu o caminho
 * fixo de C:\Program Filesfmpeg). Procura no PATH que ESTE processo enxerga e,
 * se nao achar (ponte subiu com PATH antigo), na pasta de atalhos do winget.
 */
export function pastaDoFfmpeg() {
  const pastas = (process.env.PATH || '').split(delimiter).filter(Boolean);
  pastas.push(join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'));
  return pastas.find((p) => existsSync(join(p, 'ffmpeg.exe'))) ?? null;
}
const argsFfmpeg = () => { const p = pastaDoFfmpeg(); return p ? ['--ffmpeg-location', p] : []; };

// Sites em que o gallery-dl e o motor certo (imagem em alta; no Instagram e
// no X ele traz tambem os videos do post).
const GALERIA = [
  'behance.net', 'pinterest.', 'pin.it', 'instagram.com', 'artstation.com', 'deviantart.com',
  'flickr.com', 'tumblr.com', 'x.com', 'twitter.com', 'reddit.com', 'imgur.com', 'dribbble.com',
  'unsplash.com', 'pixiv.net', 'vk.com', 'bsky.app', 'threads.net',
];
// Sites de video: yt-dlp.
const VIDEO = [
  'youtube.com', 'youtu.be', 'tiktok.com', 'facebook.com', 'fb.watch', 'vimeo.com', 'twitch.tv',
  'dailymotion.com', 'kwai.com', 'globoplay.globo.com', 'g1.globo.com', 'ge.globo.com', 'soundcloud.com', 'linkedin.com',
  'loom.com', 'streamable.com', 'ted.com', 'rumble.com', 'bilibili.com', 'odysee.com', 'cnnbrasil.com.br', 'uol.com.br',
  'r7.com', 'band.uol.com.br', 'bbc.com', 'bbc.co.uk', 'archive.org', 'wistia.com', 'spotify.com', 'mixcloud.com', 'bandcamp.com',
];

// Sites que recusam tudo que nao e navegador de verdade (Behance: 403 ate
// imitando o Chrome, medido 26/09/2026). So o modo pagina, pela aba.
const SO_PELA_ABA = ['behance.net'];

const casa = (host, lista) => lista.some((d) => host === d || host.endsWith(`.${d}`) || host.startsWith(d));

export const MIDIA_TOOL = {
  name: 'browser_baixar_midia',
  description: 'Baixa video, audio e imagens de qualquer pagina, post, perfil ou video, em alta, com o login do Chrome quando precisa. Site desconhecido: acha o video no player da aba, busca por dentro do Chrome ou captura enquanto toca. Sem url, usa a aba aberta. Devolve os arquivos conferidos. Para ENTENDER um video, use browser_ler_video.',
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Pagina, post, projeto, perfil ou video. Sem isto: a aba aberta.' },
      pasta: { type: 'string', description: 'Onde gravar. Padrao: Downloads\\ponte-midia\\<site>-<data-hora>.' },
      so: { type: 'string', enum: ['tudo', 'imagens', 'videos', 'audio'], description: 'Padrao tudo. audio: so o som, em m4a.' },
      qualidade: { type: 'string', enum: ['melhor', '1080', '720', '480'], description: 'Altura maxima do video. Padrao melhor.' },
      trecho: { type: 'string', description: 'So um pedaco do video, ex.: "1:20-2:05".' },
      nome: { type: 'string', description: 'Nome do arquivo, sem extensao; varios: nome-01, nome-02...' },
      limite: { type: 'number', description: 'Maximo de arquivos (perfil, playlist, pagina grande). Padrao 100.' },
      min_px: { type: 'number', description: 'Imagens da pagina: ignora menor que isto (lado maior). Padrao 300.' },
      motor: {
        type: 'string', enum: ['auto', 'gallery-dl', 'yt-dlp', 'pagina', 'captura'],
        description: 'Padrao auto. pagina: o que a aba mostra. captura: copia o video enquanto o player toca (recarrega a aba).',
      },
    },
  },
};

/**
 * ATUALIZACAO AUTOMATICA (pedido do usuário, 26/09/2026). Site de video
 * muda toda semana e motor velho falha com "No video formats found". Uma vez
 * por dia, antes de baixar, atualiza os dois motores pelo pip (e assim que
 * estao instalados: o `yt-dlp -U` nao funciona em instalacao por pip). E se
 * um motor falhar com cara de "site mudou", atualiza na hora e tenta de novo.
 */
const MARCA_ATUALIZACAO = join(CONFIG_DIR, 'motores-atualizados.txt');
const UM_DIA = 24 * 3600_000;

async function atualizarMotores(forcar = false) {
  let ultima = 0;
  try { ultima = statSync(MARCA_ATUALIZACAO).mtimeMs; } catch { /* nunca atualizou */ }
  if (!forcar && Date.now() - ultima < UM_DIA) return null;
  const r = await rodar('python', ['-m', 'pip', 'install', '-q', '-U', 'yt-dlp[default]', 'gallery-dl'], 4 * 60_000);
  try {
    mkdirSync(CONFIG_DIR, { recursive: true });
    writeFileSync(MARCA_ATUALIZACAO, new Date().toISOString());
  } catch { /* sem marca, tenta de novo amanha */ }
  return r.codigo === 0 ? 'motores atualizados' : `atualizacao falhou: ${r.erro.trim().split('\n').pop()?.slice(0, 160)}`;
}

/** Erro com cara de motor desatualizado (o site mudou). */
const PARECE_VELHO = /No video formats found|Unable to extract|please report this issue|KeyError|extractor error/i;

/**
 * Troca miniatura pelo ORIGINAL: o truque de toda extensao "baixar em alta".
 * Candidatos em ordem de preferencia; o primeiro que responder vale.
 */
export function candidatosEmAlta(url) {
  const out = [];
  const troca = (de, para) => { const n = url.replace(de, para); if (n !== url) out.push(n); };
  const be = /^(https:\/\/[^/]*behance\.net\/project_modules\/)[^/]+(\/.+)$/i.exec(url);
  if (be) out.push(`${be[1]}source${be[2]}`, `${be[1]}fs${be[2]}`, `${be[1]}max_3840${be[2]}`);
  const pin = /^(https:\/\/i\.pinimg\.com\/)[^/]+(\/.+)$/i.exec(url);
  if (pin) out.push(`${pin[1]}originals${pin[2]}`, `${pin[1]}736x${pin[2]}`);
  if (/pbs\.twimg\.com\/media/i.test(url)) troca(/([?&]name=)\w+/, '$1orig');
  if (/(googleusercontent|ggpht)\.com\//i.test(url)) troca(/=[swh]\d+[^/]*$/, '=s0');
  if (/cdn\.shopify\.com|\/cdn\/shop\//i.test(url)) { troca(/_(\d+x\d*|\d*x\d+|small|medium|large|grande)(@\dx)?(?=\.\w+(\?|$))/i, ''); troca(/([?&])width=\d+&?/i, '$1'); }
  if (/static\.wixstatic\.com\/media/i.test(url)) troca(/(\/media\/[^/]+)\/v1\/.*$/i, '$1');
  if (/miro\.medium\.com/i.test(url)) troca(/\/(v2\/)?(resize|max|fit)[^/]*(\/[^/]*)?\//i, '/');
  if (/\/wp-content\/uploads\//i.test(url)) { troca(/-\d{2,4}x\d{2,4}(?=\.\w+(\?|$))/, ''); troca(/^https:\/\/i\d\.wp\.com\/([^?]+).*$/, 'https://$1'); }
  if (/res\.cloudinary\.com\/.*\/upload\//i.test(url)) troca(/\/upload\/(?:[a-z]{1,3}_[^/]+\/)+/i, '/upload/');
  if (/images\.(unsplash|pexels)\.com|imgix\.net/i.test(url)) out.push(url.split('?')[0]);
  out.push(url);
  return [...new Set(out)];
}

/** Filtro por site: no Behance so as imagens DO projeto (fora capas de outros projetos e icones). */
function doConteudo(host, url) {
  if (host.endsWith('behance.net')) return /\/project_modules\//.test(url);
  return true;
}

function arquivoDeCookies(cookies) {
  const linhas = ['# Netscape HTTP Cookie File'];
  for (const c of cookies ?? []) {
    const dominio = c.hostOnly ? c.domain.replace(/^\./, '') : (c.domain.startsWith('.') ? c.domain : `.${c.domain}`);
    const exp = c.expirationDate ? Math.floor(c.expirationDate) : 0;
    linhas.push([
      dominio, c.hostOnly ? 'FALSE' : 'TRUE', c.path || '/', c.secure ? 'TRUE' : 'FALSE', exp, c.name, c.value,
    ].join('\t'));
  }
  const caminho = join(tmpdir(), `ponte-cookies-${randomUUID()}.txt`);
  writeFileSync(caminho, `${linhas.join('\n')}\n`, { mode: 0o600 });
  return caminho;
}

function cabecalhoCookie(cookies, url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return ''; }
  return (cookies ?? [])
    .filter((c) => {
      const d = c.domain.replace(/^\./, '');
      return c.hostOnly ? host === d : (host === d || host.endsWith(`.${d}`));
    })
    .map((c) => `${c.name}=${c.value}`).join('; ');
}

export function rodar(cmd, args, timeoutMs, sinal) {
  return new Promise((resolve) => {
    // Saida em UTF-8 sempre: no Windows o Python escreve em cp1252 e o titulo chegava com letra trocada.
    const p = spawn(cmd, args, { windowsHide: true, signal: sinal, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
    let saida = '';
    let erro = '';
    const timer = setTimeout(() => { p.kill(); erro += `\n[parado: passou de ${timeoutMs / 1000}s]`; }, timeoutMs);
    p.stdout.on('data', (d) => { saida += d; });
    p.stderr.on('data', (d) => { erro += d; });
    p.on('error', (e) => {
      clearTimeout(timer);
      const falta = e.code === 'ENOENT' ? `ERROR: falta instalar ${basename(cmd)} (${/ff(mpeg|probe)/.test(cmd) ? 'ffmpeg.org ou winget install Gyan.FFmpeg' : 'pip install -U "yt-dlp[default,curl-cffi]" gallery-dl'})` : e.message;
      resolve({ codigo: -1, saida, erro: `${erro}\n${falta}` });
    });
    p.on('close', (codigo) => { clearTimeout(timer); resolve({ codigo, saida, erro }); });
  });
}

/** Todos os arquivos da pasta (e subpastas), com tamanho. */
function listar(pasta) {
  const out = [];
  const andar = (d) => {
    for (const nome of readdirSync(d)) {
      const p = join(d, nome);
      const st = statSync(p);
      if (st.isDirectory()) andar(p);
      else out.push({ caminho: p, bytes: st.size });
    }
  };
  if (existsSync(pasta)) andar(pasta);
  return out;
}

const EXT_VIDEO = /\.(mp4|webm|mov|mkv|m4v|ts)$/i;
const EXT_AUDIO = /\.(mp3|m4a|aac|ogg|opus|wav|flac|mka)$/i;
const EXT_PARCIAL = /\.(part|ytdl|temp)$|\.f[\w-]+\.(mp4|webm|m4a|mkv)$|\.part-Frag/i;
const NAVEGADOR = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const VINTE_MIN = 20 * 60_000;

/** "1:20-2:05" (ou "80-125") em segundos. */
export function lerTrecho(s) {
  if (!s) return null;
  const seg = (x) => x.trim().split(':').reduce((n, p) => n * 60 + Number(p.replace(',', '.')), 0);
  const [a, b] = String(s).split(/\s*(?:-|–|a|ate|até)\s*/).filter(Boolean);
  const de = seg(a ?? '');
  const ate = seg(b ?? '');
  if (!Number.isFinite(de) || !Number.isFinite(ate) || ate <= de) throw new Error(`trecho "${s}" nao deu para ler: use "inicio-fim", como "1:20-2:05"`);
  return { de, ate };
}

/** O que o arquivo e de verdade: duracao, tamanho de imagem e se tem som. null = nao abre como midia. */
export async function medir(caminho) {
  const pasta = pastaDoFfmpeg();
  const r = await rodar(pasta ? join(pasta, 'ffprobe') : 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate:stream_disposition=attached_pic', '-of', 'json', caminho], 30_000);
  if (r.codigo !== 0) return null;
  const j = JSON.parse(r.saida || '{}');
  const v = (j.streams ?? []).find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = (j.streams ?? []).find((s) => s.codec_type === 'audio');
  if (!v && !a) return null;
  const [n, d] = String(v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {
    duracao_s: Number(Number(j.format?.duration ?? 0).toFixed(1)), ...(v ? { largura: v.width, altura: v.height, fps: Math.round((n / (d || 1)) * 100) / 100, video: v.codec_name } : {}),
    som: a ? a.codec_name : false,
  };
}

const ultimoErro = (r) => r.erro.trim().split('\n').filter((l) => /error|erro|parado|unsupported|denied|forbidden/i.test(l)).slice(-1).join('').replace(/^ERROR:\s*/, '').replace(/; please report this issue.*$/i, '').slice(0, 260);

function argsYtDlp(pasta, op, nome = '%(title).80B [%(id)s].%(ext)s') {
  const args = [
    '-P', pasta, '-o', nome, '--no-mtime', '--windows-filenames', '--no-playlist', '--playlist-end', String(op.limite),
    '--merge-output-format', 'mp4', ...argsFfmpeg(), '-N', '8', '--retries', '5', '--fragment-retries', '8',
    // YouTube exige decifrar a assinatura em JavaScript; sem runtime o yt-dlp responde "No video formats found".
    '--js-runtimes', 'node', '--extractor-args', 'generic:impersonate',
  ];
  if (op.so === 'imagens') args.push('--skip-download', '--write-thumbnail');
  else if (op.so === 'audio') args.push('-f', 'ba/b', '-x', '--audio-format', 'm4a');
  // Mesma altura: prefere h264 com aac, que abre em qualquer editor.
  else args.push('-f', 'bv*+ba/b', '-S', op.qualidade ? `res:${op.qualidade},vcodec:h264,acodec:aac` : 'res,fps,vcodec:h264,acodec:aac');
  if (op.trecho && op.so !== 'imagens') args.push('--download-sections', `*${op.trecho.de}-${op.trecho.ate}`, '--force-keyframes-at-cuts');
  return args;
}

/** Entrega ao yt-dlp, num endereco local, o que so o Chrome consegue buscar (lista e pedacos). */
async function abrirPonteLocal(send, frameId) {
  const senha = randomUUID();
  const srv = createServer(async (req, res) => {
    try {
      const [, s, cod] = req.url.split('/');
      if (s !== senha) { res.writeHead(404).end(); return; }
      const alvo = Buffer.from(cod.replace(/\.\w+$/, ''), 'base64url').toString();
      const { bytes, tipo } = await buscarPeloChrome(send, alvo, frameId);
      if (bytes.subarray(0, 7).toString() === '#EXTM3U') {
        const ligar = (u) => daqui(new URL(u, alvo).href);
        const lista = bytes.toString('utf8').split(/\r?\n/).map((l) => (l.startsWith('#') ? l.replace(/URI="([^"]+)"/g, (_, u) => `URI="${ligar(u)}"`) : l.trim() ? ligar(l.trim()) : l)).join('\n');
        res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' }).end(lista);
        return;
      }
      res.writeHead(200, { 'content-type': tipo || 'application/octet-stream', 'content-length': bytes.length }).end(bytes);
    } catch (err) {
      res.writeHead(502, { 'content-type': 'text/plain' }).end(String(err.message ?? err).replace(/[^\x20-\x7e]/g, ' '));
    }
  });
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  const daqui = (u) => {
    const ext = /\.(m3u8|mpd|mp4|m4s|ts|aac|vtt|key)(\?|$)/i.exec(u)?.[1] ?? 'bin';
    return `http://127.0.0.1:${srv.address().port}/${senha}/${Buffer.from(u).toString('base64url')}.${ext}`;
  };
  return { url: daqui, fechar: () => { srv.closeAllConnections?.(); srv.close(); } };
}

const PEDACO = 3_000_000;
async function buscarPeloChrome(send, url, frameId, aoReceber) {
  const partes = [];
  let via;
  let tipo = '';
  for (let desde = 0, total = 1; desde < total; desde += PEDACO) {
    const r = await send('cap_midia_buscar', { params: { url, frame_id: frameId, desde, tam: PEDACO, via } }, 5 * 60_000);
    if (!r?.ok) throw new Error(r?.erro ?? 'o Chrome nao entregou o arquivo');
    via = r.via; total = r.total; tipo = r.tipo;
    const b = Buffer.from(r.base64, 'base64');
    if (aoReceber) aoReceber(b); else partes.push(b);
    if (total === 0) break;
  }
  return { bytes: Buffer.concat(partes), tipo };
}

const EXT_DO_TIPO = { jpeg: 'jpg', 'svg+xml': 'svg', quicktime: 'mov', mpeg: 'mp3', 'x-m4a': 'm4a', 'x-matroska': 'mkv', plain: 'txt' };
function nomeLivre(pasta, url, tipo, n) {
  let nome = 'midia';
  try { nome = decodeURIComponent(basename(new URL(url).pathname)) || nome; } catch { /* blob */ }
  nome = nome.replace(/[<>:"/\\|?*]+/g, '_').slice(-110);
  const sub = (tipo.split('/')[1] || '').split(';')[0];
  if (!/\.\w{2,5}$/.test(nome) && sub) nome = `${nome}.${EXT_DO_TIPO[sub] ?? sub}`;
  let final = nome;
  for (let i = 1; existsSync(join(pasta, final)); i += 1) final = `${String(n).padStart(3, '0')}-${i}-${nome}`;
  return join(pasta, final);
}

/** Arquivo inteiro num endereco: direto daqui e, se o site recusar, por dentro do Chrome. Grava em disco conforme chega. */
async function baixarArquivo(ctx, item, n) {
  let motivo = 'endereco so existe dentro da pagina';
  if (/^https?:/i.test(item.url)) {
    for (const url of item.tipo === 'imagem' ? candidatosEmAlta(item.url) : [item.url]) {
      try {
        const r = await fetch(url, {
          headers: { Cookie: cabecalhoCookie(ctx.cookies, url), Referer: item.frame || ctx.urlAba, 'User-Agent': NAVEGADOR }, signal: ctx.sinal,
        });
        const tipo = r.headers.get('content-type') || '';
        if (!r.ok || /text\/html/i.test(tipo)) { motivo = r.ok ? 'veio pagina, nao arquivo' : `HTTP ${r.status}`; await r.body?.cancel(); continue; }
        const destino = nomeLivre(ctx.pasta, url, tipo, n);
        writeFileSync(`${destino}.part`, '');
        for await (const b of r.body) appendFileSync(`${destino}.part`, b);
        const declarado = Number(r.headers.get('content-length'));
        if (declarado && !r.headers.get('content-encoding') && statSync(`${destino}.part`).size !== declarado) throw new Error('veio cortado');
        renameSync(`${destino}.part`, destino);
        return destino;
      } catch (err) { if (ctx.sinal?.aborted) throw err; motivo = String(err.message ?? err).slice(0, 80); }
    }
  }
  const destino = nomeLivre(ctx.pasta, item.url, item.tipo === 'imagem' ? 'image/jpeg' : item.tipo === 'audio' ? 'audio/mp4' : 'video/mp4', n);
  try {
    writeFileSync(`${destino}.part`, '');
    await buscarPeloChrome(ctx.send, item.url, item.frameId ?? 0, (b) => appendFileSync(`${destino}.part`, b));
    renameSync(`${destino}.part`, destino);
    return destino;
  } catch (err) {
    rmSync(`${destino}.part`, { force: true });
    throw new Error(`${motivo}; pelo Chrome: ${String(err.message ?? err).slice(0, 120)}`);
  }
}

/** Lista de pedacos ou player de outro site. */
async function baixarStream(ctx, item, n) {
  const nome = `video-${String(n).padStart(2, '0')}${item.tipo === 'embutido' ? ' - %(title).60B' : ''}.%(ext)s`;
  const origem = (() => { try { return new URL(item.frame || ctx.urlAba).origin; } catch { return ''; } })();
  const base = [...argsYtDlp(ctx.pasta, ctx.op, nome), '--referer', item.tipo === 'embutido' ? ctx.urlAba : (item.frame || ctx.urlAba)];
  if (item.tipo !== 'embutido' && origem) base.push('--add-headers', `Origin:${origem}`);
  let r = await ctx.rodar('yt-dlp', [...base, item.url], VINTE_MIN);
  if (r.codigo === 0) return;
  const primeiro = ultimoErro(r);
  r = await ctx.rodar('yt-dlp', [...base, '--cookies', ctx.arquivoCookies(), item.url], VINTE_MIN);
  if (r.codigo === 0) return;
  if (item.tipo !== 'hls') throw new Error(ultimoErro(r) || primeiro);
  const local = await abrirPonteLocal(ctx.send, item.frameId ?? 0);
  try {
    r = await ctx.rodar('yt-dlp', [...argsYtDlp(ctx.pasta, ctx.op, nome), local.url(item.url)], VINTE_MIN);
    if (r.codigo !== 0) throw new Error(`${primeiro}; pelo Chrome: ${ultimoErro(r)}`);
  } finally { local.fechar(); }
}

/** Fica so com o que e um video inteiro: lista mestre no lugar das variantes dela, e uma fonte por video. */
async function escolherVideos(ctx, achados) {
  const listas = achados.filter((i) => i.tipo === 'hls').slice(0, 15);
  const citadas = new Set();
  const textos = new Map();
  await Promise.all(listas.map(async (i) => {
    try {
      const texto = (await buscarPeloChrome(ctx.send, i.url, i.frameId)).bytes.toString('utf8');
      textos.set(i.url, texto);
      if (!/#EXT-X-STREAM-INF/.test(texto)) return;
      const cita = (u) => { try { citadas.add(new URL(u, i.url).href.split('?')[0]); } catch { /* linha torta */ } };
      for (const l of texto.split(/\r?\n/)) { if (l && !l.startsWith('#')) cita(l.trim()); for (const m of l.matchAll(/URI="([^"]+)"/g)) cita(m[1]); }
    } catch { /* o motor tenta direto */ }
  }));
  const mestres = listas.filter((i) => /#EXT-X-STREAM-INF/.test(textos.get(i.url) ?? ''));
  const soltas = listas.filter((i) => !mestres.includes(i) && !citadas.has(i.url.split('?')[0]));
  // Variantes sem a mestre a vista: a mais comprida por pasta, senao o mesmo video sai em cada qualidade.
  const porPasta = new Map();
  for (const i of soltas) {
    const dur = [...(textos.get(i.url) ?? '').matchAll(/#EXTINF:([\d.]+)/g)].reduce((s, m) => s + Number(m[1]), 0);
    const chave = new URL(i.url).host;
    const ja = porPasta.get(chave);
    if (!ja || dur > ja.dur) porPasta.set(chave, { i, dur });
  }
  const doPlayer = [...mestres, ...(mestres.length ? [] : [...porPasta.values()].map((x) => x.i)), ...achados.filter((i) => i.tipo === 'dash' && !mestres.length)];
  const arquivos = achados.filter((i) => ['video', 'audio'].includes(i.tipo));
  const camadas = [
    [...doPlayer, ...arquivos.filter((i) => i.de === 'player'), ...achados.filter((i) => i.tipo === 'embutido')],
    arquivos.filter((i) => i.de === 'rede'),
    achados.filter((i) => i.tipo === 'blob'),
    arquivos.filter((i) => i.de === 'ficha da pagina'), arquivos.filter((i) => i.de === 'meta'), arquivos.filter((i) => i.de === 'codigo da pagina'),
  ];
  const vistos = new Set();
  return camadas.map((c) => c.filter((i) => { const k = i.url.split('?')[0]; if (vistos.has(k)) return false; vistos.add(k); return true; })).filter((c) => c.length);
}

async function irPara(ctx) {
  if (ctx.url === ctx.urlAba) return;
  // Na aba do usuário sem permitir_acao a ponte recusa, como deve.
  await ctx.send('navigate', { params: { url: ctx.url } }, 60_000);
  await new Promise((r) => { setTimeout(r, 2500); });
  ctx.urlAba = ctx.url;
}

async function motorPagina(ctx) {
  await irPara(ctx);
  const { so, limite, minPx } = ctx.op;
  const avisos = [];
  let videos = 0;
  let resumo = '';
  if (so !== 'imagens') {
    const m = await ctx.send('cap_midia_achar', { params: { tocar: true } }, 60_000);
    ctx.drm = m.drm;
    // Cookies das molduras que so apareceram agora (player de outro site).
    ctx.cookies = (await ctx.send('cap_midia_contexto', { params: { url: ctx.url, urls: m.itens.map((i) => i.url).slice(0, 40) } }, 20_000)).cookies;
    let n = 0;
    for (const camada of await escolherVideos(ctx, m.itens)) {
      for (const item of camada.slice(0, limite)) {
        n += 1;
        try {
          if (['hls', 'dash', 'embutido'].includes(item.tipo)) await baixarStream(ctx, item, n);
          else {
            const caminho = await baixarArquivo(ctx, item, n);
            if (!(await medir(caminho))) { rmSync(caminho, { force: true }); throw new Error('o que veio nao abre como video'); }
          }
          videos += 1;
        } catch (err) { if (ctx.sinal?.aborted) throw err; if (item.tipo !== 'blob') avisos.push(`${item.tipo} de ${item.de} falhou (${item.url.slice(0, 90)}): ${String(err.message ?? err).slice(0, 260)}`); }
      }
      if (videos) break;
    }
    resumo = `${m.videos} player(s), ${m.itens.length} endereco(s) de midia, ${videos} baixado(s)`;
    ctx.temPlayer = m.videos > 0 || m.itens.length > 0;
  }
  let imagens = 0;
  if (so === 'imagens' || so === 'tudo') {
    const host = new URL(ctx.url).hostname;
    const lista = (await ctx.send('cap_midia_listar', { params: { min_px: minPx, rolar: true } }, 90_000))
      .filter((i) => i.tipo === 'imagem' && doConteudo(host, i.url)).slice(0, limite);
    for (let i = 0; i < lista.length; i += 6) {
      await Promise.all(lista.slice(i, i + 6).map(async (it, k) => {
        try { await baixarArquivo(ctx, it, i + k + 1); imagens += 1; } catch (err) { if (ctx.sinal?.aborted) throw err; avisos.push(`imagem falhou (${it.url.slice(0, 90)}): ${String(err.message ?? err).slice(0, 120)}`); }
      }));
    }
    resumo += `${resumo ? '; ' : ''}${lista.length} imagem(ns), ${imagens} baixada(s)`;
  }
  return { avisos, resumo };
}

/** Ultimo recurso: recarrega a pagina com a copia ligada e adianta o video ate o fim, sem som. */
async function motorCaptura(ctx) {
  await irPara(ctx);
  const { hosts } = await ctx.send('cap_midia_captura', { params: { fase: 'ligar', hosts: [new URL(ctx.url).hostname] } }, 20_000);
  const tmp = mkdtempSync(join(tmpdir(), 'ponte-captura-'));
  const faixas = new Map();
  const { de = 0, ate: ateOnde = Infinity } = ctx.op.trecho ?? {};
  let ultimo = null;
  try {
    await ctx.send('navigate', { params: { url: ctx.url } }, 60_000);
    await ctx.send('cap_midia_achar', { params: { tocar: true } }, 60_000);
    let parado = Date.now();
    let marca = '';
    for (const limite = Date.now() + VINTE_MIN; Date.now() < limite;) {
      const quadros = await ctx.send('cap_midia_captura', { params: { fase: 'andar', desde: de } }, 60_000);
      const q = quadros.filter((x) => x.faixas.length).sort((a, b) => b.dur - a.dur || b.faixas.length - a.faixas.length)[0];
      if (q) {
        ultimo = q;
        for (let tem = q.faixas.some((f) => f.naFila); tem;) {
          const pedacos = await ctx.send('cap_midia_captura', { params: { fase: 'ler', frame_id: q.frameId } }, 60_000);
          for (const p of pedacos) guardarPedaco(tmp, faixas, q.faixas[p.n] ?? { mime: 'video/mp4', fonte: 0 }, p);
          tem = pedacos.length > 0;
        }
        if (q.drm || q.morto || q.fim || q.ate >= ateOnde) break;
      }
      const agora = q ? `${q.ate.toFixed(1)}|${q.faixas.map((f) => f.total)}` : '';
      if (agora !== marca) { marca = agora; parado = Date.now(); }
      if (Date.now() - parado > (q ? 25_000 : 15_000)) break;
      await new Promise((r) => { setTimeout(r, 450); });
    }
    if (!ultimo) return { resumo: `o player nao usa montagem na pagina, ou nao deu play (olhei em ${hosts.join(', ')})` };
    if (ultimo.drm) { ctx.drm = true; return { resumo: 'video com DRM' }; }
    // Propaganda e video usam fontes diferentes na mesma pagina: fica a fonte com mais dado.
    const peso = new Map();
    for (const f of faixas.values()) peso.set(f.fonte, (peso.get(f.fonte) ?? 0) + f.total);
    const fonte = [...peso.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const prontas = [];
    for (const f of [...faixas.values()].filter((x) => x.fonte === fonte && x.total > 0)) prontas.push(await juntarPartes(ctx, tmp, f));
    const v = prontas.find((x) => x.video) ?? prontas[0];
    const a = prontas.find((x) => !x.video && x !== v);
    if (!v) return { resumo: 'a captura nao pegou nenhum dado' };
    const destino = nomeLivre(ctx.pasta, 'https://x/captura.mp4', 'video/mp4', 1);
    const corte = ctx.op.trecho ? ['-ss', String(de), ...(Number.isFinite(ateOnde) ? ['-to', String(ateOnde)] : [])] : [];
    const so = ctx.op.so === 'audio';
    const r = await ctx.rodar(ffmpeg(), ['-y', '-v', 'error', ...(so ? [] : ['-i', v.caminho]), ...(a || so ? ['-i', (a ?? v).caminho] : []), ...corte, '-c', 'copy', '-movflags', '+faststart', so ? destino.replace(/mp4$/, 'm4a') : destino], VINTE_MIN);
    if (r.codigo !== 0) throw new Error(`nao consegui juntar video e som: ${r.erro.slice(-200)}`);
    const incompleto = !ultimo.fim && ultimo.ate < ateOnde;
    return { resumo: `capturado ate ${Math.round(Math.min(ultimo.ate, ateOnde))} s de ${Math.round(ultimo.dur) || '?'} s`, avisos: incompleto ? [`captura INCOMPLETA: o player parou de carregar em ${Math.round(ultimo.ate)} s de ${Math.round(ultimo.dur)} s`] : [] };
  } finally {
    await ctx.send('cap_midia_captura', { params: { fase: 'desligar' } }, 20_000).catch(() => {});
    rmSync(tmp, { recursive: true, force: true });
  }
}

const ffmpeg = () => { const p = pastaDoFfmpeg(); return p ? join(p, 'ffmpeg') : 'ffmpeg'; };

/** Cada troca de qualidade manda um cabecalho novo; cabecalho igual ao anterior (o player voltou) nao abre parte nova. */
function guardarPedaco(tmp, faixas, info, { n, base64 }) {
  const b = Buffer.from(base64, 'base64');
  let f = faixas.get(n);
  if (!f) { f = { n, fonte: info.fonte, mime: info.mime, partes: [], total: 0, cabecalho: '' }; faixas.set(n, f); }
  const cabecalho = b.subarray(4, 8).toString('latin1') === 'ftyp' || b.readUInt32BE(0) === 0x1a45dfa3;
  if (cabecalho || !f.partes.length) {
    const cara = b.subarray(0, 4096).toString('base64');
    const so = b.length < 20_000;
    if (cara === f.cabecalho && so) return;
    if (cara !== f.cabecalho || !f.partes.length) { f.cabecalho = cara; f.partes.push(join(tmp, `f${n}-${f.partes.length}.bin`)); }
  }
  appendFileSync(f.partes.at(-1), b);
  f.total += b.length;
}

async function juntarPartes(ctx, tmp, f) {
  const video = /video\//i.test(f.mime);
  const boas = [];
  for (const p of f.partes) if (statSync(p).size > 5_000 && await medir(p)) boas.push(p);
  if (boas.length <= 1) return { video, caminho: boas[0] ?? f.partes[0] };
  // Qualidade mudou no meio: reencoda tudo no tamanho da maior parte.
  const tamanhos = await Promise.all(boas.map(medir));
  const maior = tamanhos.reduce((x, y) => ((y.altura ?? 0) > (x.altura ?? 0) ? y : x));
  const saida = join(tmp, `f${f.n}-junto.${video ? 'mp4' : 'm4a'}`);
  const filtro = boas.map((_, i) => (video ? `[${i}:v]scale=${maior.largura}:${maior.altura},setsar=1,fps=${maior.fps || 30}[p${i}];` : `[${i}:a]anull[p${i}];`)).join('')
    + `${boas.map((_, i) => `[p${i}]`).join('')}concat=n=${boas.length}:v=${video ? 1 : 0}:a=${video ? 0 : 1}[s]`;
  const r = await ctx.rodar(ffmpeg(), ['-y', '-v', 'error', ...boas.flatMap((p) => ['-i', p]), '-filter_complex', filtro, '-map', '[s]', ...(video ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'] : ['-c:a', 'aac']), saida], VINTE_MIN);
  if (r.codigo !== 0) throw new Error(`nao consegui emendar as partes: ${r.erro.slice(-160)}`);
  return { video, caminho: saida };
}

/** A pagina do Vimeo so abre para o motor com login; o player do mesmo video, nao. */
const paraOMotor = (url) => url.replace(/^https?:\/\/(?:www\.)?vimeo\.com\/(\d+)(?:\/(\w+))?(?:[?#].*)?$/, (_, id, h) => `https://player.vimeo.com/video/${id}${h ? `?h=${h}` : ''}`);

/** O mesmo video achado por dois caminhos (player e ficha da pagina) fica uma vez so. */
function tirarRepetidos(arquivos) {
  const vistos = new Map();
  return arquivos.filter((a) => {
    const chave = a.bytes > 50_000 ? `${a.bytes}|${extname(a.caminho)}` : a.caminho;
    if (vistos.has(chave) && readFileSync(vistos.get(chave)).equals(readFileSync(a.caminho))) { rmSync(a.caminho, { force: true }); return false; }
    vistos.set(chave, a.caminho);
    return true;
  });
}

/** Baixar demora: se a sessao que era o hub fechar no meio, outra assume em 1 s e o pedido e refeito. */
const insistente = (send) => async (...a) => {
  for (let i = 0; ; i += 1) {
    try { return await send(...a); } catch (err) {
      if (i >= 3 || !/hub/i.test(err.message ?? '')) throw err;
      await new Promise((r) => { setTimeout(r, 1500); });
    }
  }
};

export async function baixarMidia(input, enviar, { sinal } = {}) {
  const send = insistente(enviar);
  const so = input.so || 'tudo';
  const op = {
    so, limite: Math.max(1, Math.min(Number(input.limite) || 100, 2000)), minPx: Number(input.min_px) || 300,
    qualidade: /^\d+$/.test(input.qualidade ?? '') ? input.qualidade : null, trecho: lerTrecho(input.trecho),
  };
  const contexto = await send('cap_midia_contexto', { params: { url: input.url } }, 20_000);
  const url = (input.url && String(input.url).trim()) || contexto.urlAba;
  if (!/^https?:/i.test(url)) throw new Error(`sem pagina para baixar (aba em "${url || 'vazio'}"): abra a pagina ou passe url.`);
  const host = new URL(url).hostname.replace(/^(www|m)\./, '');

  const agora = new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 16).replace(/[-:T]/g, (m) => (m === 'T' ? '-' : ''));
  const pasta = input.pasta && String(input.pasta).trim() ? String(input.pasta) : join(homedir(), 'Downloads', 'ponte-midia', `${host}-${agora}`);
  mkdirSync(pasta, { recursive: true });

  const pedido = input.motor || 'auto';
  const querVideo = so === 'videos' || so === 'audio';
  let ordem;
  if (pedido === 'yt-dlp') ordem = ['yt-dlp', 'yt-dlp com login'];
  else if (pedido === 'gallery-dl') ordem = ['gallery-dl', 'gallery-dl com login'];
  else if (pedido !== 'auto') ordem = [pedido];
  else if (casa(host, SO_PELA_ABA)) ordem = ['pagina'];
  else if (so === 'imagens') ordem = [...(casa(host, VIDEO) ? ['yt-dlp'] : casa(host, GALERIA) ? ['gallery-dl com login'] : ['gallery-dl']), 'pagina'];
  else if (casa(host, VIDEO) || (querVideo && casa(host, GALERIA))) ordem = ['yt-dlp', 'yt-dlp com login', ...(casa(host, GALERIA) ? ['gallery-dl com login'] : []), 'pagina'];
  // No Instagram, X e afins o gallery-dl traz foto e video do post; sem login ele quase nunca passa.
  else if (casa(host, GALERIA)) ordem = ['gallery-dl com login', 'yt-dlp', 'yt-dlp com login', 'pagina'];
  else if (querVideo) ordem = ['yt-dlp', 'pagina'];
  else ordem = ['gallery-dl', 'pagina'];
  if (pedido === 'auto' && so !== 'imagens') ordem.push('captura');

  const ctx = {
    send, sinal, op, pasta, url, urlAba: contexto.urlAba, cookies: contexto.cookies, drm: false, temPlayer: true, cookiesEmDisco: null,
    rodar: (cmd, args, ms) => rodar(cmd, args, ms, sinal),
    arquivoCookies() { if (this.cookiesEmDisco) rmSync(this.cookiesEmDisco, { force: true }); this.cookiesEmDisco = arquivoDeCookies(this.cookies); return this.cookiesEmDisco; },
  };
  const antes = new Set(listar(pasta).map((a) => a.caminho));
  const novos = () => listar(pasta).filter((a) => !antes.has(a.caminho) && !EXT_PARCIAL.test(a.caminho) && a.bytes > 0);
  const serve = (a) => (so === 'imagens' ? !EXT_VIDEO.test(a.caminho) && !EXT_AUDIO.test(a.caminho) : so === 'videos' ? EXT_VIDEO.test(a.caminho) : so === 'audio' ? EXT_AUDIO.test(a.caminho) : true);
  const tentativas = [];
  const avisos = [];
  let atualizou = false;
  if (ordem.some((m) => /-dl/.test(m))) { const a = await atualizarMotores(false); if (a) avisos.push(a); }
  try {
    for (const motor of ordem) {
      if (sinal?.aborted) throw new Error('cancelado pelo cliente');
      if (motor === 'captura' && (!ctx.temPlayer || ctx.drm)) continue;
      try {
        if (motor === 'pagina' || motor === 'captura') {
          const r = await (motor === 'pagina' ? motorPagina : motorCaptura)(ctx);
          avisos.push(...(r.avisos ?? []));
          tentativas.push({ motor, resultado: r.resumo });
        } else {
          const login = / com login$/.test(motor) ? ['--cookies', ctx.arquivoCookies()] : [];
          const chamar = () => (motor.startsWith('gallery-dl')
            ? ctx.rodar('gallery-dl', [...login, '-D', pasta, '--range', `1-${op.limite}`, '--no-mtime', url], 10 * 60_000)
            : ctx.rodar('yt-dlp', [...argsYtDlp(pasta, op), ...login, paraOMotor(url)], VINTE_MIN));
          let r = await chamar();
          if (r.codigo !== 0 && !atualizou && PARECE_VELHO.test(r.erro) && !novos().length) {
            atualizou = true;
            avisos.push(`${motor} falhou com cara de site que mudou; ${await atualizarMotores(true)}; tentei de novo`);
            r = await chamar();
          }
          if (/\bDRM\b/i.test(r.erro)) ctx.drm = true;
          tentativas.push({ motor, resultado: r.codigo === 0 ? 'ok' : (ultimoErro(r) || `saiu com codigo ${r.codigo}`) });
        }
      } catch (err) {
        if (sinal?.aborted) throw err;
        tentativas.push({ motor, resultado: `falhou: ${String(err.message ?? err).slice(0, 260)}` });
      }
      if (novos().some(serve)) break;
    }
  } finally {
    if (ctx.cookiesEmDisco) rmSync(ctx.cookiesEmDisco, { force: true });
  }

  let arquivos = tirarRepetidos(novos().filter(serve));
  if (input.nome && String(input.nome).trim() && arquivos.length) {
    const base = String(input.nome).trim().replace(/[<>:"/\\|?*]+/g, '_');
    arquivos = arquivos.map((a, i) => {
      const destino = join(pasta, `${base}${arquivos.length > 1 ? `-${String(i + 1).padStart(2, '0')}` : ''}${extname(a.caminho)}`);
      if (destino === a.caminho) return a;
      if (existsSync(destino)) { avisos.push(`ja existia ${destino}: mantive o nome original`); return a; }
      renameSync(a.caminho, destino);
      return { ...a, caminho: destino };
    });
  }
  const medidos = new Map(await Promise.all(arquivos.filter((a) => EXT_VIDEO.test(a.caminho) || EXT_AUDIO.test(a.caminho)).slice(0, 20).map(async (a) => [a.caminho, await medir(a.caminho)])));
  return {
    ok: arquivos.length > 0,
    url,
    pasta,
    total: arquivos.length,
    mb: Number((arquivos.reduce((s, a) => s + a.bytes, 0) / 1048576).toFixed(1)),
    arquivos: arquivos.slice(0, 60).map((a) => ({
      nome: a.caminho.slice(pasta.length + 1), kb: Math.round(a.bytes / 1024),
      ...(medidos.has(a.caminho) ? medidos.get(a.caminho) ?? { defeito: 'nao abre como video nem audio' } : {}),
    })),
    ...(arquivos.length > 60 ? { mais: arquivos.length - 60 } : {}),
    ...(ctx.drm && !arquivos.length ? { drm: 'o video tem protecao DRM (como Netflix e Globoplay pago): nao ha como baixar.' } : {}),
    tentativas,
    ...(avisos.length ? { avisos: avisos.slice(0, 15) } : {}),
  };
}
