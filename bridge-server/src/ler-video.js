/**
 * browser_ler_video: transforma um video em algo que o agente le. Baixa (ou usa o arquivo), transcreve a fala com os
 * tempos e monta pranchas com os quadros que importam (troca de cena mais cobertura uniforme), cada um com o tempo
 * escrito. As primeiras pranchas voltam na propria resposta. Para olhar um momento de perto, chama de novo com
 * `arquivo` e `trecho`. Tudo roda neste PC: ffmpeg e faster-whisper.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baixarMidia, lerTrecho, medir, pastaDoFfmpeg, rodar } from './midia.js';
import { CONFIG_DIR } from './token.js';

const TRANSCRITOR = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'transcrever.py');
const DETALHE = { pouco: { quadros: 9, naResposta: 1 }, normal: { quadros: 24, naResposta: 2 }, muito: { quadros: 60, naResposta: 4 } };
const MAX_FALA = 9_000;

export const LER_VIDEO_TOOL = {
  name: 'browser_ler_video',
  description: 'Entende um video de qualquer site (ou arquivo do PC): baixa, transcreve a fala com os tempos e devolve pranchas de quadros com o tempo em cada um. Sem url, usa o video da aba. Para olhar um momento de perto, chame de novo com arquivo (vem na resposta) e trecho.',
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Pagina do video. Sem isto: a aba aberta.' },
      arquivo: { type: 'string', description: 'Video ou audio que ja esta no PC (caminho completo). Nao baixa nada.' },
      trecho: { type: 'string', description: 'So um pedaco, ex.: "0:12-0:18".' },
      detalhe: { type: 'string', enum: ['pouco', 'normal', 'muito'], description: 'Quantos quadros: 9, 24 ou 60. Padrao normal.' },
      so: { type: 'string', enum: ['tudo', 'fala', 'imagem'], description: 'Padrao tudo. fala: so a transcricao (mais rapido).' },
      idioma: { type: 'string', description: 'Idioma da fala, ex.: pt. Padrao: descobre sozinho.' },
    },
  },
};

/** Video baixado so para ler e provisorio: mora aqui e some depois de 7 dias. */
const PROVISORIOS = join(CONFIG_DIR, 'videos');
function pastaProvisoria() {
  mkdirSync(PROVISORIOS, { recursive: true });
  for (const n of readdirSync(PROVISORIOS)) {
    const p = join(PROVISORIOS, n);
    try { if (Date.now() - statSync(p).mtimeMs > 7 * 24 * 3600_000) rmSync(p, { recursive: true, force: true }); } catch { /* em uso */ }
  }
  return mkdtempSync(join(PROVISORIOS, 'v-'));
}

const ffmpeg = () => { const p = pastaDoFfmpeg(); return p ? join(p, 'ffmpeg') : 'ffmpeg'; };
const relogio = (s) => { const t = Math.max(0, s); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const r = (t % 60).toFixed(t % 1 ? 1 : 0).padStart(t % 1 ? 4 : 2, '0'); return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${r}`; };

/** Momentos a mostrar: as trocas de cena (logo depois do corte) e, com o que sobra, o meio dos maiores buracos. */
export function escolherMomentos(cortes, de, ate, n) {
  const dur = ate - de;
  if (dur <= 0) return [de];
  const folga = dur / n / 2.5;
  const cenas = cortes.filter((t) => t > de && t < ate - 0.1).map((t) => t + Math.min(0.25, folga / 2));
  // Corte demais (edicao rapida): espalha, senao as pranchas cobrem so o comeco.
  const passo = Math.max(1, Math.ceil(cenas.length / Math.ceil(n * 0.7)));
  const saida = [];
  for (const t of cenas.filter((_, i) => i % passo === 0)) if (saida.length < n && t - (saida.at(-1) ?? de - dur) > folga) saida.push(t);
  if (!saida.length) return Array.from({ length: n }, (_, i) => de + (dur * (i + 0.5)) / n);
  while (saida.length < n) {
    // Nas pontas o buraco conta em dobro: o quadro novo cai no meio do que ninguem mostrou.
    const pontos = [de - (saida[0] - de), ...saida, ate + (ate - saida.at(-1))];
    let maior = 1;
    for (let i = 2; i < pontos.length; i += 1) if (pontos[i] - pontos[i - 1] > pontos[maior] - pontos[maior - 1]) maior = i;
    const meio = maior === 1 ? (de + saida[0]) / 2 : maior === pontos.length - 1 ? (ate + saida.at(-1)) / 2 : (pontos[maior] + pontos[maior - 1]) / 2;
    saida.splice(maior - 1, 0, meio);
  }
  return saida;
}

async function acharCortes(arquivo, de, ate, sinal) {
  const r = await rodar(ffmpeg(), ['-hide_banner', '-ss', String(de), '-t', String(ate - de), '-i', arquivo, '-an', '-vf', "scale=240:-2,select='gt(scene,0.28)',metadata=print:file=-", '-f', 'null', '-'], 5 * 60_000, sinal);
  return [...r.saida.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]) + de);
}

async function pranchas(arquivo, momentos, medida, pasta, sinal) {
  const tmp = mkdtempSync(join(tmpdir(), 'ponte-quadros-'));
  try {
    const emPe = medida.altura > medida.largura;
    const [colunas, linhas] = emPe ? [6, 2] : [4, 3];
    const largura = Math.floor(1560 / colunas) - 4;
    const fonte = ['C:/Windows/Fonts/arialbd.ttf', '/System/Library/Fonts/Helvetica.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find((f) => existsSync(f));
    const fila = momentos.map((t, i) => ({ t, i }));
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let x = fila.shift(); x; x = fila.shift()) {
        const texto = `drawtext=${fonte ? `fontfile='${fonte.replace(':', '\\:')}':` : ''}text='${relogio(x.t).replace(/:/g, '\\:')}':x=6:y=6:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=5`;
        await rodar(ffmpeg(), ['-y', '-v', 'error', '-ss', x.t.toFixed(3), '-i', arquivo, '-frames:v', '1', '-vf', `scale=${largura}:-2,setsar=1,${texto}`, '-q:v', '3', join(tmp, `q${String(x.i).padStart(4, '0')}.jpg`)], 60_000, sinal);
      }
    }));
    const prontos = readdirSync(tmp).sort();
    const saidas = [];
    for (let i = 0; i < prontos.length; i += colunas * linhas) {
      const lote = prontos.slice(i, i + colunas * linhas);
      const destino = join(pasta, `prancha-${String(saidas.length + 1).padStart(2, '0')}.jpg`);
      lote.forEach((f, k) => writeFileSync(join(tmp, `l${saidas.length}-${String(k).padStart(3, '0')}.jpg`), readFileSync(join(tmp, f))));
      const r = await rodar(ffmpeg(), ['-y', '-v', 'error', '-start_number', '0', '-i', join(tmp, `l${saidas.length}-%03d.jpg`), '-frames:v', '1', '-vf', `tile=${Math.min(colunas, lote.length)}x${Math.ceil(lote.length / colunas)}:padding=4:color=white`, '-q:v', '4', destino], 60_000, sinal);
      if (r.codigo !== 0) throw new Error(`prancha: ${r.erro.slice(-200)}`);
      const tempo = (f) => momentos[Number(f.slice(1, 5))];
      saidas.push({ caminho: destino, de: tempo(lote[0]), ate: tempo(lote.at(-1)) });
    }
    return saidas;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

async function ouvir(arquivo, { de, ate }, inteiro, idioma, pasta, sinal) {
  const guardado = join(pasta, 'fala.json');
  if (existsSync(guardado) && statSync(guardado).mtimeMs >= statSync(arquivo).mtimeMs) {
    const j = JSON.parse(readFileSync(guardado, 'utf8'));
    return { ...j, trechos: j.trechos.filter(([a, b]) => b > de && a < ate) };
  }
  const tmp = mkdtempSync(join(tmpdir(), 'ponte-fala-'));
  try {
    const som = join(tmp, 'som.wav');
    const r1 = await rodar(ffmpeg(), ['-y', '-v', 'error', '-ss', String(de), '-t', String(ate - de), '-i', arquivo, '-vn', '-ac', '1', '-ar', '16000', som], 10 * 60_000, sinal);
    if (r1.codigo !== 0) throw new Error(r1.erro.slice(-200));
    const saida = join(tmp, 'fala.json');
    const r = await rodar('python', [TRANSCRITOR, som, saida, idioma ?? ''], 30 * 60_000, sinal);
    // O processo pode sair com erro ao soltar a placa de video depois de ja ter gravado tudo.
    if (!existsSync(saida)) throw new Error(/No module named 'faster_whisper'/.test(r.erro) ? 'falta instalar: pip install faster-whisper' : r.erro.trim().split('\n').pop()?.slice(0, 240));
    const j = JSON.parse(readFileSync(saida, 'utf8'));
    j.trechos = j.trechos.map(([a, b, t]) => [a + de, b + de, t]);
    if (inteiro) writeFileSync(guardado, JSON.stringify(j), 'utf8');
    return j;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

export async function lerVideo(input, send, { sinal } = {}) {
  const so = input.so || 'tudo';
  const { quadros, naResposta } = DETALHE[input.detalhe] ?? DETALHE.normal;
  let arquivo = input.arquivo && String(input.arquivo);
  let origem = '';
  const avisos = [];
  if (arquivo) {
    if (!existsSync(arquivo)) throw new Error(`nao achei ${arquivo}`);
  } else {
    const b = await baixarMidia({ url: input.url, so: so === 'fala' ? 'audio' : 'videos', qualidade: '720', limite: 1, pasta: pastaProvisoria() }, send, { sinal });
    if (!b.ok) throw new Error(`nao consegui baixar o video. ${JSON.stringify({ tentativas: b.tentativas, avisos: b.avisos, drm: b.drm })}`);
    const maior = [...b.arquivos].filter((a) => a.duracao_s).sort((x, y) => y.duracao_s - x.duracao_s)[0] ?? b.arquivos[0];
    arquivo = join(b.pasta, maior.nome);
    origem = b.url;
    if (b.total > 1) avisos.push(`a pagina tinha ${b.total} videos; li o mais longo. Os outros estao em ${b.pasta}`);
    avisos.push(...(b.avisos ?? []).filter((a) => /INCOMPLETA/.test(a)));
  }
  const medida = await medir(arquivo);
  if (!medida) throw new Error(`${arquivo} nao abre como video nem audio`);
  const total = medida.duracao_s;
  const pedido = lerTrecho(input.trecho);
  const faixa = { de: pedido?.de ?? 0, ate: Math.min(pedido?.ate ?? total, total) };
  if (faixa.de >= total) throw new Error(`o trecho comeca depois do fim do video (${relogio(total)})`);
  const pasta = join(dirname(arquivo), `${basename(arquivo, extname(arquivo))} - leitura`);
  mkdirSync(pasta, { recursive: true });

  const querImagem = so !== 'fala' && medida.largura;
  const querFala = so !== 'imagem' && medida.som;
  const [folhas, fala] = await Promise.all([
    querImagem ? (async () => {
      const cortes = await acharCortes(arquivo, faixa.de, faixa.ate, sinal);
      const n = Math.max(1, Math.min(quadros, Math.floor((faixa.ate - faixa.de) * Math.max(4, medida.fps || 25)) || 1));
      const sub = pedido ? join(pasta, `${relogio(faixa.de)}-${relogio(faixa.ate)}`.replace(/:/g, '.')) : pasta;
      mkdirSync(sub, { recursive: true });
      return { cortes, lista: await pranchas(arquivo, escolherMomentos(cortes, faixa.de, faixa.ate, n), medida, sub, sinal) };
    })() : null,
    querFala ? ouvir(arquivo, faixa, !pedido, input.idioma, pasta, sinal).catch((e) => { if (sinal?.aborted) throw e; avisos.push(`fala nao transcrita: ${e.message}`); return null; }) : null,
  ]);

  const linhas = [
    `[video] ${basename(arquivo)}${origem ? ` | ${origem}` : ''}`,
    `duracao ${relogio(total)}${medida.largura ? ` | ${medida.largura}x${medida.altura} a ${medida.fps} fps` : ' | so audio'}${pedido ? ` | lido o trecho ${relogio(faixa.de)}-${relogio(faixa.ate)}` : ''}${folhas ? ` | ${folhas.cortes.length} corte(s) de cena` : ''}`,
    `arquivo: ${arquivo}${origem ? ' (provisorio: some em 7 dias; para guardar, copie ou use browser_baixar_midia)' : ''}`,
  ];
  if (fala) {
    const texto = fala.trechos.map(([a, , t]) => `[${relogio(Math.floor(a))}] ${t}`).join('\n');
    const caminho = join(pasta, 'fala.txt');
    if (!pedido) writeFileSync(caminho, `${texto}\n`, 'utf8');
    if (!texto) linhas.push('', 'FALA: nenhuma (so musica, ruido ou silencio)');
    else linhas.push('', `FALA (${fala.idioma}, ${fala.trechos.length} trechos):`, texto.slice(0, MAX_FALA), ...(texto.length > MAX_FALA ? [`... continua (${texto.length} caracteres) em ${caminho}`] : []));
  } else if (so !== 'imagem' && !medida.som) linhas.push('', 'FALA: o video nao tem som');
  const imagens = (folhas?.lista ?? []).slice(0, naResposta);
  if (folhas) {
    linhas.push('', `QUADROS: ${folhas.lista.length} prancha(s), da esquerda para a direita, tempo no canto. ${imagens.length} abaixo${folhas.lista.length > imagens.length ? '; as outras (abra com Read se precisar):' : '.'}`);
    for (const f of folhas.lista.slice(imagens.length)) linhas.push(`${relogio(Math.floor(f.de))}-${relogio(Math.floor(f.ate))}: ${f.caminho}`);
  }
  if (avisos.length) linhas.push('', ...avisos.map((a) => `[aviso] ${a}`));
  return { content: [{ type: 'text', text: linhas.join('\n') }, ...imagens.map((f) => ({ type: 'image', data: readFileSync(f.caminho).toString('base64'), mimeType: 'image/jpeg' }))] };
}
