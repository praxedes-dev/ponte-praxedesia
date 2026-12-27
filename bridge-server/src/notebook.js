/**
 * Gemini Notebook (ex-NotebookLM): perguntar a um caderno e receber a resposta com as citacoes (27/12/2026).
 *
 * A API oficial (developers.google.com/notebook) poe fonte, mas nao tem metodo de pergunta. Aqui o pedido sai por
 * dentro da aba logada, pelas rotas que o proprio site usa. Nada e clicado: joinha e feedback autorizam o Google a
 * revisar a conversa e os arquivos, e por este caminho eles nem existem. Mapa das rotas: apis-internas/notebook.md.
 *
 * - Pergunta isolada (padrao): o servidor lembra da conversa do caderno mesmo sem receber historico. Com um numero de
 *   conversa inventado ele responde do zero e nada fica gravado no chat do caderno.
 * - A resposta vem em quadros cumulativos; so o ultimo traz a marca de final. Sem ela, a resposta foi cortada.
 * - Fonte que nao existe nao da erro (o modelo so diz que "nenhuma fonte esta selecionada"): conferir antes.
 * - A chave da pagina vence: o servidor recusa com 400 ANTES de processar, entao renovar e repetir uma vez e seguro.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { contaPadrao } from './aistudio.js';

const SITE = 'https://notebook.google.com';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ESPERA_PADRAO_S = 300; // pergunta larga num caderno de 54 fontes levou 98 s
const ESPERA_MAX_S = 600;
const MARGEM = 1500;

const ESTADOS = { 1: 'processando', 2: 'pronta', 3: 'erro', 5: 'preparando' };
const TIPOS = {
  1: 'Google Docs', 2: 'Google Slides', 3: 'PDF', 4: 'texto colado', 5: 'pagina da web', 6: 'PowerPoint', 7: 'Google Sheets', 8: 'Markdown',
  9: 'YouTube', 10: 'audio ou video', 11: 'Word', 12: 'Excel', 13: 'imagem', 14: 'Google Drive', 15: 'Gmail', 16: 'CSV', 17: 'EPUB', 18: 'conversa do Gemini',
};
const ERROS = {
  3: 'o site recusou o formato do pedido (a rota interna pode ter mudado: ver apis-internas/notebook.md)',
  5: 'nao existe, ou esta conta nao tem acesso',
  7: 'esta conta nao tem permissao',
  8: 'a cota desta conta acabou por agora',
  16: 'a conta nao esta logada',
};

const CONTA = { type: 'string', description: 'E-mail da conta Google. Padrao: a conta com plano configurada na ponte.' };
const CADERNO = { type: 'string', description: 'Id, URL ou titulo (inteiro ou parte) do caderno.' };

export const NOTEBOOK_TOOLS = [
  {
    name: 'browser_notebook_perguntar',
    description: 'Gemini Notebook (ex-NotebookLM): pergunta a um caderno e devolve {resposta, citacoes[{n, fonte, trecho, posicao}]}; o [n] da resposta e a citacao n, com o trecho literal da fonte. Espera a resposta terminar. Cada pergunta e isolada: nao ve as anteriores nem entra no chat do caderno, entao escreva a pergunta completa. Nao apoie nada em resposta sem citacao.',
    inputSchema: {
      type: 'object',
      properties: {
        caderno: CADERNO,
        pergunta: { type: 'string', description: 'A pergunta, completa.' },
        fontes: { type: 'array', items: { type: 'string' }, description: 'So estas fontes (id ou titulo). Padrao: todas as prontas.' },
        na_conversa: { type: 'boolean', description: 'true = pergunta no chat do proprio caderno: leva em conta o que ja foi dito la e fica gravada. Padrao false.' },
        espera_s: { type: 'number', description: `Teto da espera, em segundos. Padrao ${ESPERA_PADRAO_S}, maximo ${ESPERA_MAX_S}.` },
        conta: CONTA,
      },
      required: ['caderno', 'pergunta'],
    },
  },
  {
    name: 'browser_notebook_listar',
    description: 'Gemini Notebook: sem caderno, lista os cadernos da conta e a cota usada; com caderno, lista as fontes dele e o estado de cada uma (processando, preparando, pronta, erro).',
    inputSchema: { type: 'object', properties: { caderno: CADERNO, conta: CONTA } },
  },
  {
    name: 'browser_notebook_fonte',
    description: 'Gemini Notebook: le o texto que o caderno extraiu de uma fonte. Com perto_de (a posicao de uma citacao), devolve so aquele ponto e o que vem em volta.',
    inputSchema: {
      type: 'object',
      properties: {
        caderno: CADERNO,
        fonte: { type: 'string', description: 'Id ou titulo (inteiro ou parte) da fonte.' },
        perto_de: { type: 'array', items: { type: 'number' }, description: 'A posicao [inicio, fim] que veio na citacao.' },
        arquivo: { type: 'string', description: 'Caminho completo de um .txt ou .md para gravar o texto.' },
        conta: CONTA,
      },
      required: ['caderno', 'fonte'],
    },
  },
];

/**
 * Texto dos blocos do documento, um por linha. Bloco = [inicio, fim, paragrafo, , tabela]; paragrafo[0] = pedacos
 * [inicio, fim, [texto, estilo]]; tabela[2] = linhas [ , , celulas], celula[2] = blocos. Imagem nao tem texto.
 * Roda tambem dentro da pagina (vai por toString): nao pode usar nada de fora dela.
 */
export function textoDosBlocos(blocos) {
  const saida = [];
  for (const b of Array.isArray(blocos) ? blocos : []) {
    if (!Array.isArray(b)) continue;
    let t = '';
    if (Array.isArray(b[2])) {
      t = (b[2][0] || []).map((p) => (Array.isArray(p) && Array.isArray(p[2]) && typeof p[2][0] === 'string' ? p[2][0] : '')).join('');
    } else if (Array.isArray(b[4])) {
      t = (b[4][2] || []).map((l) => ((l && l[2]) || []).map((c) => textoDosBlocos(c && c[2]).replace(/\s+/g, ' ').trim()).join(' | ')).join('\n');
    }
    if (t) saida.push(t.replace(/\n$/, ''));
  }
  return saida.join('\n');
}

/** Dentro da pagina. As chaves de sessao nunca saem daqui. */
const PAGINA = `
const W = window.WIZ_global_data || {};
const OPC = [2, null, null, [1, null, null, null, null, null, null, null, null, null, [1]]];
const montar = (rota, extra) => {
  const u = new URL('/_/LabsTailwindUi/data/' + rota, location.origin);
  const q = { bl: W.cfb2h, 'f.sid': W.FdrFJe, hl: 'pt-BR', authuser: W.oPEP7c, _reqid: String(100000 + Math.floor(Math.random() * 800000)), rt: 'c', ...extra };
  for (const k of Object.keys(q)) if (q[k]) u.searchParams.set(k, q[k]);
  return u;
};
const renovar = async () => {
  const t = await (await fetch('/?authuser=' + encodeURIComponent(W.oPEP7c || ''), { credentials: 'include' })).text();
  const pega = (k) => (t.match(new RegExp('"' + k + '":"([^"]*)"')) || [])[1];
  if (!pega('SNlM0e') || pega('oPEP7c') !== W.oPEP7c) return false;
  for (const k of ['SNlM0e', 'FdrFJe', 'cfb2h']) W[k] = pega(k);
  return true;
};
const postar = async (rota, extra, pedido, signal) => {
  const vai = () => fetch(montar(rota, extra), { method: 'POST', credentials: 'include', signal,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Same-Domain': '1' },
    body: new URLSearchParams({ 'f.req': JSON.stringify(pedido), at: W.SNlM0e }) });
  let r = await vai();
  if ([400, 401, 403].includes(r.status) && await renovar()) r = await vai();
  return r;
};
const quadros = (texto) => texto.split('\\n').filter((l) => l.startsWith('[[')).flatMap((l) => { try { return JSON.parse(l); } catch { return []; } });
const rpc = async (id, params, caminho) => {
  const r = await postar('batchexecute', { rpcids: id, 'source-path': caminho || '/' }, [[[id, JSON.stringify(params), null, 'generic']]]);
  const q = quadros(await r.text()).find((x) => x[0] === 'wrb.fr');
  if (q && typeof q[2] === 'string') return JSON.parse(q[2]);
  throw new Error('rota ' + id + ' ' + ((q && q[5] && q[5][0]) ? '#' + q[5][0] : 'HTTP ' + r.status));
};
`;

const LER_CONTA = 'return { host: location.hostname, conta: (window.WIZ_global_data || {}).oPEP7c || "", pronta: !!(window.WIZ_global_data || {}).SNlM0e };';

const LER_CADERNOS = `
const [d, cota] = await Promise.all([
  rpc('wXbhsf', [null, 1, null, [2]]),
  rpc('EylDcb', [[2, null, [1], [1, null, null, null, null, null, null, null, null, null, [1, 3]]]]).catch(() => null),
]);
return { cadernos: ((d && d[0]) || []).map((n) => ({ id: n[2], titulo: n[0] || '(sem titulo)', fontes: (n[1] || []).length })),
  cota: ((cota && cota[1]) || []).map((j) => ({ janela: j[4], usado: j[6] || 0, renova: j[5] && j[5][0] })) };`;

const LER_CADERNO = `
const d = await rpc('rLM1Ne', [args[0], null, OPC, null, 0], '/notebook/' + args[0]);
const c = d && d[0];
if (!c) throw new Error('rota rLM1Ne #5');
return { id: args[0], titulo: c[0] || '(sem titulo)', fontes: (c[1] || []).map((f) => ({ id: f[0] && f[0][0], titulo: f[1] || '(sem titulo)',
  estado: f[3] && f[3][1], tipo: f[2] && f[2][4], palavras: f[2] && f[2][1] })) };`;

const LER_FONTE = `
${textoDosBlocos.toString()}
const d = await rpc('hizoJc', [[args[1]], [2], [2]], '/notebook/' + args[0]);
let blocos = (d && d[3] && d[3][0] && d[3][0][0]) || [];
const total = blocos.length ? blocos[blocos.length - 1][1] || 0 : 0;
if (args[2]) blocos = blocos.filter((b) => (b[1] || 0) >= args[2][0] && (b[0] || 0) <= args[2][1]);
return { texto: textoDosBlocos(blocos), total };`;

/** Comeca e volta na hora: resposta longa nao fica pendurada num comando so da ponte. */
const PERGUNTAR = `
const [chave, caderno, fontes, pergunta, conversa] = args;
const st = { fim: false, inicio: Date.now(), texto: '', corte: new AbortController() };
(window.__ponteCaderno = window.__ponteCaderno || {})[chave] = st;
(async () => {
  try {
    const p = [fontes.map((f) => [[f]]), pergunta, null, [2, null, [1], [1, null, null, null, null, null, null, null, null, null, [1, 3]]], conversa, null, null, caderno, 1];
    const r = await postar('google.internal.labs.tailwind.orchestration.v1.LabsTailwindOrchestrationService/GenerateFreeFormStreamed', {}, [null, JSON.stringify(p)], st.corte.signal);
    st.status = r.status;
    const leitor = r.body.getReader(); const dec = new TextDecoder();
    for (;;) { const { done, value } = await leitor.read(); if (done) break; st.texto += dec.decode(value, { stream: true }); }
  } catch (e) { st.erro = String((e && e.message) || e); }
  st.fim = true;
})();
return true;`;

const ACOMPANHAR = `
const st = (window.__ponteCaderno || {})[args[0]];
if (!st) return { perdida: true };
if (args[1]) { st.corte.abort(); delete window.__ponteCaderno[args[0]]; return { cortada: true }; }
for (let i = 0; i < 16 && !st.fim; i++) await new Promise((r) => setTimeout(r, 250));
if (!st.fim) return { fim: false };
delete window.__ponteCaderno[args[0]];
let ultimo = null; let final = null; let codigo = null;
for (const q of quadros(st.texto)) {
  if (q[0] !== 'wrb.fr') continue;
  if (typeof q[2] !== 'string') { codigo = (q[5] && q[5][0]) || codigo; continue; }
  const d = JSON.parse(q[2]);
  if (d && d[0] && d[0][0]) ultimo = d;
  if (d && d[4] === true) final = d;
}
return { fim: true, status: st.status, erro: st.erro, codigo, final: !!final, quadro: final && final[0] ? final : ultimo, ms: Date.now() - st.inicio };`;

/** Resposta e citacoes a partir do ultimo quadro da pergunta. `fontes` = [{id, titulo}] do caderno. */
export function lerQuadro(quadro, fontes) {
  const linha = quadro?.[0];
  const resposta = typeof linha?.[0] === 'string' ? linha[0].trim() : '';
  const citacoes = (linha?.[4]?.[3] ?? []).map((c, i) => {
    const d = c?.[1];
    const id = d?.[5]?.[0]?.[0]?.[0];
    const faixa = d?.[3]?.[0];
    return {
      n: i + 1,
      fonte: fontes.find((f) => f.id === id)?.titulo ?? '(fonte que nao esta na lista do caderno)',
      fonte_id: id,
      trecho: textoDosBlocos(d?.[4]?.[0]).trim(),
      posicao: faixa ? [faixa[1] ?? 0, faixa[2] ?? 0] : undefined,
    };
  });
  return { resposta, citacoes, conversa: linha?.[2]?.[0] };
}

/** Numeros citados no texto: [1], [1, 3], [2-4]. */
export function numerosCitados(texto) {
  const usados = new Set();
  for (const [, dentro] of texto.matchAll(/\[(\d{1,3}(?:\s*[-–,]\s*\d{1,3})*)\]/g)) {
    for (const parte of dentro.split(',')) {
      const [de, ate = de] = parte.split(/[-–]/).map((x) => Number(x.trim()));
      for (let n = de; n <= ate; n += 1) usados.add(n);
    }
  }
  return usados;
}

const simples = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Um item da lista por id, titulo inteiro ou parte do titulo. Duvida nao se resolve no chute. */
export function achar(lista, pedido, oque) {
  const id = String(pedido).match(UUID)?.[0]?.toLowerCase();
  const alvo = simples(pedido);
  let casam = id ? lista.filter((x) => x.id === id) : lista.filter((x) => simples(x.titulo) === alvo);
  if (!casam.length && !id && alvo) casam = lista.filter((x) => simples(x.titulo).includes(alvo));
  if (casam.length === 1) return casam[0];
  const mostra = (casam.length ? casam : lista).slice(0, 12).map((x) => `"${x.titulo}" (${x.id})`).join('; ');
  throw new Error(casam.length
    ? `${casam.length} ${oque}s com "${pedido}": passe o id. ${mostra}`
    : `nao achei ${oque} com "${pedido}".${lista.length ? ` Existem: ${mostra}` : ''}`);
}

function traduzir(err) {
  const m = String(err?.message ?? err).match(/rota (\w+) (?:#(\d+)|HTTP (\d+))/);
  if (!m) return err;
  return new Error(m[2] ? `Gemini Notebook: ${ERROS[m[2]] ?? `erro ${m[2]} do site`} (rota ${m[1]})` : `Gemini Notebook: o site respondeu HTTP ${m[3]} na rota ${m[1]}`);
}

/**
 * Uma aba so para os cadernos, por conta, em cada processo da ponte: a aba em que o agente trabalha nao sai do lugar.
 * Fecha sozinha depois de parada, antes que a faxina da extensao (5 min) a solte na janela do usuário.
 */
const abas = new Map();
const PARADA_MS = Number(process.env.PRAXEDES_BRIDGE_NOTEBOOK_PARADA_MS) || 120_000;

async function abrirAba(enviar) {
  const { activeTabId: anterior } = await enviar('bridge_tabs', { params: {} }, 30_000);
  // Sem url: a troca de aba dura um instante, em vez do tempo de carregar a pagina.
  let { newTabId } = await enviar('open_tab', { params: {} }, 90_000);
  // A extensao aproveita a aba em branco do agente; essa continua dele.
  if (newTabId === anterior) ({ newTabId } = await enviar('open_tab', { params: {} }, 90_000));
  if (anterior) await enviar('switch_tab', { params: { tabId: anterior } }, 30_000);
  return newTabId;
}

async function preparar(input, enviar, mandar, denovo = false) {
  const conta = String(input.conta ?? contaPadrao()).trim();
  const url = `${SITE}/?authuser=${encodeURIComponent(conta)}`;
  const naAba = (aba) => async (codigo, args = [], ms = 60_000) => {
    try {
      return await enviar('cap_js', { params: { codigo: PAGINA + codigo, args, timeout_ms: ms }, aba }, ms + 10_000);
    } catch (err) { throw traduzir(err); }
  };
  const serve = (e) => e?.pronta && /^notebook(lm)?\.google\.com$/.test(e.host) && (!conta.includes('@') || simples(e.conta) === simples(conta));
  const deixarPronta = async (aba) => {
    const js = naAba(aba);
    if (serve(await js(LER_CONTA))) return { aba, js };
    await enviar('navigate', { params: { url }, aba }, 90_000);
    const e = await js(LER_CONTA);
    if (!serve(e)) {
      throw new Error(e?.host === 'accounts.google.com' || !e?.conta
        ? `a conta ${conta} nao esta logada neste Chrome (a pagina parou em ${e?.host}). Avise no chat.`
        : `o Gemini Notebook abriu na conta ${e.conta}, e nao em ${conta}.`);
    }
    return { aba, js };
  };

  if (input.aba !== undefined) return deixarPronta(input.aba);
  let vez = abas.get(conta);
  if (!vez) {
    vez = { usos: 0, aba: abrirAba(enviar) };
    abas.set(conta, vez);
  }
  vez.usos += 1;
  clearTimeout(vez.relogio);
  const esquecer = () => { if (abas.get(conta) === vez) abas.delete(conta); };
  const soltar = () => {
    vez.usos -= 1;
    if (vez.usos > 0 || abas.get(conta) !== vez) return;
    vez.relogio = setTimeout(async () => {
      esquecer();
      await mandar('close_tab', { params: { tabId: await vez.aba } }, 30_000).catch(() => {});
    }, PARADA_MS);
    vez.relogio.unref();
  };
  // Duas perguntas ao mesmo tempo dividem a aba: uma navega, a outra espera ficar pronta.
  vez.pronta ??= vez.aba.then(deixarPronta).finally(() => { vez.pronta = undefined; });
  try {
    return { ...await vez.pronta, soltar };
  } catch (err) {
    const sumiu = /^\[aba( trocou)?\]/.test(err.message);
    if (sumiu || !(await vez.aba.catch(() => null))) esquecer();
    soltar();
    if (sumiu && !denovo) return preparar(input, enviar, mandar, true);
    throw err;
  }
}

async function abrirCaderno(js, pedido) {
  const id = String(pedido).match(UUID)?.[0]?.toLowerCase();
  if (id) return js(LER_CADERNO, [id]);
  const { cadernos } = await js(LER_CADERNOS);
  return js(LER_CADERNO, [achar(cadernos, pedido, 'caderno').id]);
}

async function listar(input, { js }) {
  if (!input.caderno) {
    const { cadernos, cota } = await js(LER_CADERNOS);
    const nomes = { 1: 'cinco_horas', 2: 'semana' };
    return {
      cadernos,
      cota_usada: Object.fromEntries(cota.map((j) => [nomes[j.janela] ?? `janela_${j.janela}`, `${j.usado.toFixed(2)}%`])),
    };
  }
  const c = await abrirCaderno(js, input.caderno);
  const fontes = c.fontes.map((f) => ({ ...f, estado: ESTADOS[f.estado] ?? `desconhecido (${f.estado})`, tipo: TIPOS[f.tipo] ?? `outro (${f.tipo})` }));
  return { caderno: { id: c.id, titulo: c.titulo }, total: fontes.length, prontas: fontes.filter((f) => f.estado === 'pronta').length, fontes };
}

async function lerFonte(input, { js }) {
  const perto = input.perto_de;
  if (perto !== undefined && !(Array.isArray(perto) && perto.length === 2 && perto.every(Number.isFinite))) throw new Error('perto_de precisa ser [inicio, fim], como veio na citacao');
  if (input.arquivo && !isAbsolute(input.arquivo)) throw new Error('arquivo precisa ser um caminho completo');
  const c = await abrirCaderno(js, input.caderno);
  const f = achar(c.fontes, input.fonte, 'fonte');
  const { texto, total } = await js(LER_FONTE, [c.id, f.id, perto ? [perto[0] - MARGEM, perto[1] + MARGEM] : null], 120_000);
  const rel = { fonte: f.titulo, fonte_id: f.id, estado: ESTADOS[f.estado] ?? f.estado, caracteres_da_fonte: total };
  if (!texto) return { ...rel, texto: '', aviso: 'o caderno nao tem texto extraido desta fonte (ou neste ponto dela)' };
  if (!input.arquivo) return { ...rel, texto };
  mkdirSync(dirname(input.arquivo), { recursive: true });
  writeFileSync(input.arquivo, texto, 'utf8');
  return { ...rel, arquivo: input.arquivo };
}

async function perguntar(input, { js }) {
  const pergunta = String(input.pergunta ?? '').trim();
  if (!pergunta) throw new Error('escreva a pergunta');
  const teto = Math.min(Math.max(Number(input.espera_s) || ESPERA_PADRAO_S, 10), ESPERA_MAX_S) * 1000;
  const c = await abrirCaderno(js, input.caderno);
  const avisos = [];

  const pedidas = input.fontes?.length ? input.fontes.map((f) => achar(c.fontes, f, 'fonte')) : c.fontes;
  const prontas = pedidas.filter((f) => f.estado === 2);
  const fora = pedidas.filter((f) => f.estado !== 2);
  if (!prontas.length) throw new Error(pedidas.length ? `nenhuma fonte pronta em "${c.titulo}": ${fora.slice(0, 8).map((f) => `"${f.titulo}" ${ESTADOS[f.estado] ?? f.estado}`).join('; ')}` : `o caderno "${c.titulo}" nao tem fonte`);
  if (fora.length) avisos.push(`${fora.length} fonte(s) ficaram de fora por nao estarem prontas: ${fora.slice(0, 8).map((f) => `"${f.titulo}" (${ESTADOS[f.estado] ?? f.estado})`).join('; ')}`);

  const chave = randomUUID();
  const conversa = input.na_conversa === true ? null : randomUUID();
  await js(PERGUNTAR, [chave, c.id, prontas.map((f) => f.id), pergunta, conversa]);
  const limite = Date.now() + teto;
  let r;
  for (;;) {
    r = await js(ACOMPANHAR, [chave]);
    if (r.perdida) throw new Error('a aba do Gemini Notebook foi recarregada no meio da resposta. Pergunte de novo.');
    if (r.fim) break;
    if (Date.now() > limite) {
      await js(ACOMPANHAR, [chave, true]).catch(() => {});
      throw new Error(`a resposta nao terminou em ${teto / 1000} s. Repita com espera_s maior (ate ${ESPERA_MAX_S}) ou com menos fontes.`);
    }
  }

  const lido = lerQuadro(r.quadro, c.fontes);
  if (!lido.resposta) {
    const porque = r.codigo ? ERROS[r.codigo] ?? `erro ${r.codigo} do site` : r.erro ? `a conexao caiu (${r.erro})`
      : r.status !== 200 ? `o site respondeu HTTP ${r.status}` : r.final ? 'a resposta veio vazia' : 'o site encerrou sem responder; costuma ser a cota do momento';
    throw new Error(`Gemini Notebook: ${porque}`);
  }
  if (!r.final) avisos.push('RESPOSTA CORTADA: a conexao fechou antes do fim. Pergunte de novo.');
  if (conversa && lido.conversa && lido.conversa !== conversa) avisos.push('o site nao respeitou a pergunta isolada: ela pode ter visto a conversa do caderno e ficado gravada la');
  if (!lido.citacoes.length) avisos.push('SEM CITACAO: nada nesta resposta esta amarrado a uma fonte');
  const semPar = [...numerosCitados(lido.resposta)].filter((n) => n < 1 || n > lido.citacoes.length);
  if (lido.citacoes.length && semPar.length) avisos.push(`sem trecho correspondente: [${semPar.join('], [')}]`);
  const semTrecho = lido.citacoes.filter((x) => !x.trecho).map((x) => x.n);
  if (semTrecho.length) avisos.push(`citacao sem texto (imagem, por exemplo): ${semTrecho.join(', ')}`);

  return {
    resposta: lido.resposta,
    citacoes: lido.citacoes,
    completa: r.final,
    ...(avisos.length ? { avisos } : {}),
    caderno: { id: c.id, titulo: c.titulo },
    fontes_consultadas: prontas.length,
    segundos: Math.round(r.ms / 100) / 10,
  };
}

/** `mandar` = o envio sem o cancelamento da chamada: fechar a aba depois nao pode depender de uma pergunta cancelada. */
export async function executarNotebook(nome, input, enviar, mandar = enviar) {
  const ctx = await preparar(input, enviar, mandar);
  try {
    if (nome === 'browser_notebook_perguntar') return await perguntar(input, ctx);
    if (nome === 'browser_notebook_listar') return await listar(input, ctx);
    if (nome === 'browser_notebook_fonte') return await lerFonte(input, ctx);
    throw new Error(`tool do notebook desconhecida: ${nome}`);
  } finally {
    ctx.soltar?.();
  }
}
