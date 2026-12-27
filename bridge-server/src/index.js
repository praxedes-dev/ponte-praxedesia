#!/usr/bin/env node
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { BridgeLink } from './hub.js';
import { TOOLS, TOOL_BY_NAME } from './tools.js';
import { formatarPagina, procurar } from './format.js';
import { CONFIG_DIR, getToken } from './token.js';
import { ROTEIRO_TOOL, executarRoteiro } from './roteiro.js';
import { MIDIA_TOOL, baixarMidia } from './midia.js';
import { LER_VIDEO_TOOL, lerVideo } from './ler-video.js';
import { COOKIES_SALVAR_TOOL, salvarCookies } from './cookies-salvar.js';
import { YOUTUBE_TOOL, transcricaoYoutube } from './youtube.js';
import { UPLOAD_CLIQUE_TOOL, uploadPorClique } from './upload-clique.js';
import { FLOW_TOOLS, executarFlow } from './flow.js';
import { GEMINI_TOOLS, executarGemini } from './gemini.js';
import { AISTUDIO_TOOLS, executarAistudio } from './aistudio.js';
import { NOTEBOOK_TOOLS, executarNotebook } from './notebook.js';
import { limitarResposta } from './saida.js';
import { prefixoDoCaderno } from './caderno.js';
import { MEDICAO_ARQ, tamanhoDaResposta, ehClienteDeTeste } from './consumo.js';

// stdout pertence ao protocolo MCP. Todo log vai para stderr.
const log = (msg) => process.stderr.write(`[praxedes-bridge] ${msg}\n`);

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const clientName = argValue('--name', process.env.PRAXEDES_BRIDGE_NAME || basename(process.cwd()));
const clientId = randomUUID().slice(0, 8);

const link = new BridgeLink({ clientId, name: clientName, token: getToken() });
link.on('log', log);
link.on('role', (role) => log(`papel: ${role}`));
link.on('extension', (online) => log(online ? 'extensao online' : 'extensao offline'));

const STATUS_TOOL = {
  name: 'browser_status',
  description:
    'Diagnostico da ponte: se a extensao PraxedesIA esta conectada, qual o papel deste processo '
    + '(hub ou peer), quantos agentes compartilham o Chrome agora, quais PERFIS (extensoes/Chrome) '
    + 'estao conectados e qual e o perfil ATIVO desta sessao. Chame isto primeiro quando algo falhar, '
    + 'ou para conferir o nome exato de um perfil antes de browser_usar_perfil.',
  inputSchema: { type: 'object', properties: {} },
};

const USAR_PERFIL_TOOL = {
  name: 'browser_usar_perfil',
  description:
    'Escolhe qual perfil do Chrome (qual extensao conectada) recebe os comandos desta sessao a partir '
    + 'de agora — por exemplo "trabalho" para operar o WhatsApp Web do perfil de trabalho, mantendo outra '
    + 'sessao no perfil pessoal. Sem chamar isto a sessao fica no perfil "padrao" (o de sempre). Todo '
    + 'comando desta sessao vai so para o perfil ativo — se ele cair, a acao falha dizendo qual perfil '
    + 'faltou, nunca migra sozinha para outro. Confira os nomes conectados com browser_status.',
  inputSchema: {
    type: 'object',
    properties: {
      perfil: {
        type: 'string',
        description: 'Nome do perfil, igual ao definido nas opcoes da extensao daquele Chrome (ex.: "padrao", "trabalho").',
      },
    },
    required: ['perfil'],
  },
};

// G1 (20/10/2026): regras de uso entregues uma vez por sessao, no handshake MCP.
const INSTRUCOES = [
  'Ponte PraxedesIA: o Chrome real e logado do usuário.',
  '- Leia (browser_read_page, browser_find, browser_extract) antes de print; print so quando a leitura nao explica a tela. Clique, Enter e escolha ja devolvem "mudou" (o que entrou e saiu da tela) e "erros_do_site": releia so se precisar de mais.',
  '- Acao que falhou: releia a pagina antes de tentar de outro jeito.',
  '- Lista ou tabela: um browser_javascript que devolve o array pronto. Resposta acima de 12000 caracteres vai para arquivo; leia so o trecho que precisar.',
  '- Video: browser_ler_video para entender (fala com tempos e quadros), browser_baixar_midia para guardar o arquivo.',
  '- Tela com receita pronta (Portal OAB, abas do PJe): browser_roteiro.',
  '- Excluir, assinar, pagar, protocolar, banco: se o usuário PEDIU isto no chat, passe pedido:"<a frase dele>" ja na primeira chamada e siga, sem perguntar de novo. Se ele nao pediu, a ponte barra: pergunte no chat. Nada depende de ele estar no PC.',
  '- Login: browser_entrar usa o cofre (senha e codigo de 2 fatores) sem mostrar nada. Usuario e senha ja preenchidos pelo Chrome: pode clicar em Entrar. Nunca digite senha.',
  '- Captcha: a ponte espera e clica na caixinha. Sobrou desafio: olhe com browser_screenshot e tente com browser_click {x,y}, no maximo 3 vezes; depois mostre o print no chat.',
  '- Subagente: abra a sua aba (browser_tab_open) e passe "aba" em toda chamada.',
].join('\n');

const server = new Server(
  { name: 'praxedes-bridge-v6', version: '0.1.0' },
  { capabilities: { tools: {} }, instructions: INSTRUCOES },
);

// X8 (fase 4): modo enxuto. PRAXEDES_BRIDGE_ENXUTO=1 lista so as ~15 tools principais no tools/list
// (cada schema custa tokens em TODA sessao). As demais continuam respondendo se chamadas pelo nome.
// NAO e o padrao.
export const TOOLS_ENXUTO = new Set([
  'browser_navigate', 'browser_read_page', 'browser_find', 'browser_extract', 'browser_click', 'browser_type',
  'browser_form_fill', 'browser_press_key', 'browser_scroll', 'browser_wait_for_text', 'browser_javascript',
  'browser_roteiro', 'browser_screenshot', 'browser_tabs_list', 'browser_status',
]);

/** Manutencao da propria ponte: respondem se chamadas pelo nome, mas nao gastam contexto de toda sessao (54 usos em 56 mil). */
const OCULTAS = new Set(['bridge_faxina_ociosos', 'bridge_limpar', 'bridge_fechar_aba_admin', 'bridge_capacidades', 'bridge_reload_extension', 'browser_forward']);

/** Sinal de cancelamento da chamada em curso (Esc no cliente): tool longa para no proximo passo. */
const chamadaAtual = new AsyncLocalStorage();
function enviar(acao, args, timeout) {
  if (chamadaAtual.getStore()?.aborted) return Promise.reject(new Error('cancelado pelo cliente: parei antes do proximo passo'));
  return link.send(acao, args, timeout);
}

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: listaDeTools(),
}));

function listaDeTools() {
  const todas = [
    STATUS_TOOL,
    USAR_PERFIL_TOOL,
    { ...ROTEIRO_TOOL, inputSchema: comAba(ROTEIRO_TOOL.inputSchema) },
    { ...MIDIA_TOOL, inputSchema: comAba(MIDIA_TOOL.inputSchema) },
    { ...LER_VIDEO_TOOL, inputSchema: comAba(LER_VIDEO_TOOL.inputSchema) },
    { ...COOKIES_SALVAR_TOOL, inputSchema: comAba(COOKIES_SALVAR_TOOL.inputSchema) },
    { ...YOUTUBE_TOOL, inputSchema: comAba(YOUTUBE_TOOL.inputSchema) },
    { ...UPLOAD_CLIQUE_TOOL, inputSchema: comAba(UPLOAD_CLIQUE_TOOL.inputSchema) },
    ...FLOW_TOOLS.map((t) => ({ ...t, inputSchema: comAba(t.inputSchema) })),
    ...GEMINI_TOOLS.map((t) => ({ ...t, inputSchema: comAba(t.inputSchema) })),
    ...AISTUDIO_TOOLS.map((t) => ({ ...t, inputSchema: comAba(t.inputSchema) })),
    ...NOTEBOOK_TOOLS.map((t) => ({ ...t, inputSchema: comAba(t.inputSchema) })),
    ...TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema: comAba(inputSchema) })),
  ];
  return todas.filter((t) => (process.env.PRAXEDES_BRIDGE_ENXUTO === '1' ? TOOLS_ENXUTO.has(t.name) : !OCULTAS.has(t.name)));
}

server.setRequestHandler(CallToolRequestSchema, (req, extra) => chamadaAtual.run(extra?.signal, () => atender(req)));

async function atender(req) {
  // OCIOSO: toda chamada conta como atividade e, se o processo estava adormecido, religa antes.
  emVoo += 1;
  ultimaChamada = Date.now();
  const t0 = Date.now();
  let resposta;
  try {
    await garantirAcordado(req.params?.name);
    resposta = limitarResposta(await tratarChamada(req), { tool: req.params?.name, input: req.params?.arguments ?? {}, dir: SAIDAS_DIR });
    return resposta;
  } finally {
    emVoo -= 1;
    ultimaChamada = Date.now();
    registrarMedicao(req.params?.name, Date.now() - t0, resposta);
  }
}

async function tratarChamada(req) {
  const { name, arguments: input = {} } = req.params;

  if (name === 'browser_status') {
    // O peer pergunta ao hub em vez de responder "desconhecido": quem esta longe
    // da extensao ainda precisa saber se ela esta no ar.
    return textResult(JSON.stringify({
      agente: clientName,
      clientId,
      ...(await link.estado()),
    }, null, 2));
  }

  if (name === 'browser_usar_perfil') {
    const nome = String(input.perfil || '').trim();
    if (!nome) return errorResult('informe o nome do perfil (ex.: "padrao", "trabalho")');
    const ativo = link.usarPerfil(nome);
    return textResult(`perfil ativo desta sessao agora: "${ativo}"`);
  }

  if (name === ROTEIRO_TOOL.name) {
    const relatorio = await executarRoteiro(input, (n, a, o) => rodarTool(n, input.aba !== undefined && a?.aba === undefined ? { ...a, aba: input.aba } : a, o));
    const texto = JSON.stringify(relatorio, null, 2);
    return relatorio.ok ? textResult(texto) : errorResult(texto);
  }

  if (FLOW_TOOLS.some((t) => t.name === name)) {
    try {
      const rel = await executarFlow(name, input, rodarTool, enviar, uploadPorClique);
      return textResult(JSON.stringify(rel, null, 1));
    } catch (err) {
      return errorResult(err.message);
    }
  }

  if (GEMINI_TOOLS.some((t) => t.name === name)) {
    try {
      const rel = await executarGemini(name, input, rodarTool, enviar, uploadPorClique);
      return textResult(JSON.stringify(rel, null, 1));
    } catch (err) {
      return errorResult(err.message);
    }
  }

  if (AISTUDIO_TOOLS.some((t) => t.name === name)) {
    try {
      const rel = await executarAistudio(name, input, rodarTool, enviar);
      return textResult(JSON.stringify(rel, null, 1));
    } catch (err) {
      return errorResult(err.message);
    }
  }

  const doCaderno = NOTEBOOK_TOOLS.find((t) => t.name === name);
  if (doCaderno) {
    const falta = parametroFaltando(doCaderno, input);
    if (falta) return errorResult(falta);
    try {
      return textResult(JSON.stringify(await executarNotebook(name, input, enviar, (acao, args, timeout) => link.send(acao, args, timeout)), null, 1));
    } catch (err) {
      return errorResult(err.message);
    }
  }

  if (name === UPLOAD_CLIQUE_TOOL.name) {
    try {
      const rel = await uploadPorClique(input, rodarTool, enviar);
      return textResult(JSON.stringify(rel));
    } catch (err) {
      return errorResult(err.message);
    }
  }

  if (name === YOUTUBE_TOOL.name) {
    try {
      const rel = await transcricaoYoutube(input, (acao, args, timeout) => enviar(acao, input.aba !== undefined ? { ...args, aba: input.aba } : args, timeout));
      return textResult(JSON.stringify(rel, null, 1));
    } catch (err) {
      return errorResult(err.message);
    }
  }

  if (name === COOKIES_SALVAR_TOOL.name) {
    try {
      const rel = await salvarCookies(input, (acao, args, timeout) => enviar(acao, input.aba !== undefined ? { ...args, aba: input.aba } : args, timeout));
      return textResult(JSON.stringify(rel, null, 2));
    } catch (err) {
      return errorResult(err.message);
    }
  }

  if (name === LER_VIDEO_TOOL.name) {
    try {
      return await lerVideo(input, (acao, args, timeout) => enviar(acao, input.aba !== undefined ? { ...args, aba: input.aba } : args, timeout), { sinal: chamadaAtual.getStore() });
    } catch (err) {
      return errorResult(err.message);
    }
  }

  if (name === MIDIA_TOOL.name) {
    try {
      const rel = await baixarMidia(input, (acao, args, timeout) => enviar(acao, input.aba !== undefined ? { ...args, aba: input.aba } : args, timeout), { sinal: chamadaAtual.getStore() });
      const texto = JSON.stringify(rel, null, 2);
      return rel.ok ? textResult(texto) : errorResult(`nada baixado. ${texto}`);
    } catch (err) {
      return errorResult(err.message);
    }
  }

  return rodarTool(name, input);
}

/**
 * O caminho unico de toda tool que vai a extensao. Separado do handler para o
 * `browser_roteiro` passar pelo MESMO build/freio/formatacao de uma chamada
 * avulsa — roteiro que pulasse este caminho seria uma porta dos fundos no freio.
 * `bruto` devolve tambem o dado cru, que o roteiro usa para conferir e guardar.
 */
/**
 * Parametro `aba` em toda tool (26/09/2026). Subagentes da tool Agent herdam a
 * conexao da sessao-mae e caiam todos na mesma aba. Com `aba`, cada um age na
 * aba que ele mesmo abriu, so naquele comando.
 */
function comAba(schema) {
  if (!schema || schema.type !== 'object') return schema;
  return {
    ...schema,
    properties: {
      ...(schema.properties ?? {}),
      aba: {
        type: 'number',
        description: 'tabId de aba aberta por VOCE (browser_tab_open). Subagente: passe em toda chamada.',
      },
    },
  };
}

/**
 * O SDK nao confere o que o agente manda. Nome de parametro errado ("tecla" por "key", "coordinate" por x/y)
 * virava erro obscuro la na extensao; aqui a resposta ja diz os nomes certos.
 */
function parametroFaltando(tool, input) {
  const props = Object.keys(tool.inputSchema?.properties ?? {});
  const faltam = (tool.inputSchema?.required ?? []).filter((k) => input[k] === undefined);
  const semAlvo = ['browser_click', 'browser_hover'].includes(tool.name)
    && !['ref', 'ref_moldura', 'text', 'role', 'placeholder', 'ariaLabel', 'x'].some((k) => input[k] !== undefined);
  if (!faltam.length && !semAlvo) return null;
  const estranhos = Object.keys(input).filter((k) => !props.includes(k) && !['aba', 'confirm'].includes(k));
  return `${tool.name}: ${faltam.length ? `falta ${faltam.join(', ')}` : 'diga onde: ref, text ou x e y'}.`
    + `${estranhos.length ? ` Nao conheco: ${estranhos.join(', ')}.` : ''} Parametros: ${props.join(', ')}.`;
}

async function rodarTool(name, input, { bruto = false, timeout_ms: tetoMs } = {}) {
  const tool = TOOL_BY_NAME.get(name);
  if (!tool) return errorResult(`tool desconhecida: ${name}`);

  const falta = parametroFaltando(tool, input);
  if (falta) return errorResult(falta);
  const pedido = typeof input.pedido === 'string' ? input.pedido.trim() : '';
  if (input.confirm === true && !pedido) {
    return errorResult(`${name}: confirm nao vale mais sozinho. Se o usuário pediu isto no chat, repita com pedido:"<a frase dele>"; se nao pediu, pergunte a ele no chat.`);
  }

  const args = tool.build ? tool.build(input) : {};
  // Aba explicita por comando: cada subagente age na SUA aba (ver comAba).
  if (input.aba !== undefined && input.aba !== null) args.aba = input.aba;
  // A extensao le `confirm`; a frase vai junto para a auditoria (bridge_auditoria mostra quem fez o que a pedido de que).
  if (pedido) { args.confirm = true; args.pedido = pedido.slice(0, 300); }
  let timeout = typeof tool.timeout === 'function' ? tool.timeout(input) : tool.timeout;
  // B2: o roteiro passa o tempo que lhe resta; o transporte nunca espera mais que isso
  // (nem mais que o teto proprio da tool). 60 s e o padrao do hub (hub.js DEFAULT_TIMEOUT_MS).
  if (typeof tetoMs === 'number' && tetoMs > 0) timeout = Math.min(timeout ?? 60_000, tetoMs);
  // A mesma tool pode virar acoes diferentes conforme o input (click por ref ou
  // por coordenada; type rapido ou tecla a tecla).
  const acao = typeof tool.action === 'function' ? tool.action(input) : tool.action;

  try {
    const data = await enviar(acao, args, timeout);

    // O que a extensao nao alcanca: gravar em disco. Ela devolve base64 e a
    // escrita acontece aqui, do lado que roda no Windows.
    const resultado = tool.gravaEm
      ? gravarEmDisco(tool.gravaEm(input), data)
      : formatResult(tool, data, input);
    return bruto ? { ...resultado, data } : resultado;
  } catch (err) {
    return errorResult(err.message);
  }
}

function gravarEmDisco(caminho, data) {
  const base64 = typeof data === 'string' ? data : data?.base64;
  if (!base64) return errorResult('a extensao nao devolveu conteudo para gravar');

  const bytes = Buffer.from(base64, 'base64');
  mkdirSync(dirname(caminho), { recursive: true });
  writeFileSync(caminho, bytes);

  const kb = (bytes.length / 1024).toFixed(1);
  const tipo = data?.tipo ? ` (${data.tipo})` : '';
  return textResult(`gravado em ${caminho} — ${kb} KB${tipo}`);
}

function formatResult(tool, data, input) {
  // Tool nova que devolve imagem ou tem formatacao propria nao precisa editar
  // esta funcao: basta declarar `imagem` (mimeType) ou `formatar` na propria
  // definicao, em tools/<dominio>.js.
  if (tool.imagem) {
    // X5: print da tela inteira volta como objeto (imagem + escala) ou {igual:true}.
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      if (data.igual === true) return textResult('tela igual ao ultimo print (nenhuma imagem enviada)');
      const notas = [];
      if (data.escala && data.escala < 1) {
        notas.push(`imagem reduzida a ${Math.round(data.escala * 100)}% (${data.largura}x${data.altura}; a janela tem ${data.largura_tela}x${data.altura_tela}): `
          + `para browser_click {x,y}, divida os pixels da imagem por ${data.escala}`);
      }
      if (data.rotulos !== undefined) notas.push(`${data.rotulos} rotulo(s) [N]: o N e o ref de browser_click/browser_type`);
      return { content: [{ type: 'image', data: data.data, mimeType: tool.imagem }, ...(notas.length ? [{ type: 'text', text: notas.join('; ') }] : [])] };
    }
    return { content: [{ type: 'image', data, mimeType: tool.imagem }] };
  }
  if (tool.formatar) return textResult(tool.formatar(data, input));

  // Screenshot volta em base64 e precisa ir como imagem, nao como texto gigante.
  if (tool.action === 'screenshot' && typeof data === 'string') {
    return { content: [{ type: 'image', data, mimeType: 'image/jpeg' }] };
  }
  // read_page devolve o estado inteiro, com a arvore duplicada. Enxugar aqui e
  // o que impede uma leitura de pagina grande de comer a janela do agente.
  if (tool.name === 'browser_find') return textResult(procurar(data, input.query, input.limite));
  if (tool.action === 'read_page') return textResult(prefixoDoCaderno(data?.url) + formatarPagina(data, input));

  // X1: so_valor devolve apenas o resultado (string crua, ou JSON compacto), sem recuo nem envelope.
  if (input.so_valor === true && (tool.name === 'browser_javascript' || tool.name === 'browser_extract')) {
    if (data === undefined || data === null) return textResult('');
    return textResult(typeof data === 'string' ? data : JSON.stringify(data));
  }

  if (data === undefined || data === null) return textResult('ok');
  return textResult(typeof data === 'string' ? data : JSON.stringify(data, null, 2));
}

const textResult = (text) => ({ content: [{ type: 'text', text }] });
const errorResult = (text) => ({ content: [{ type: 'text', text }], isError: true });

// ---------------------------------------------------------------- MEDICAO
// Uma linha JSON por chamada MCP: tool, duracao e tamanho (em caracteres) do que
// foi devolvido ao agente. Serve para comparar fases (antes/depois de cada melhoria)
// sem depender do Chrome. `chars` = texto; `img_chars` = imagem em base64 (separado,
// porque um print pesa por outro critério). PRAXEDES_BRIDGE_MEDICAO=0 desliga;
// PRAXEDES_BRIDGE_MEDICAO_ARQ troca o arquivo (os testes usam).
const SAIDAS_DIR = process.env.PRAXEDES_BRIDGE_SAIDAS_DIR || join(CONFIG_DIR, 'saidas');
const MEDICAO_LIGADA = process.env.PRAXEDES_BRIDGE_MEDICAO !== '0';
const MEDICAO_TETO_BYTES = 5 * 1024 * 1024;

function registrarMedicao(tool, ms, resposta) {
  if (!MEDICAO_LIGADA) return;
  // Teste nao polui o uso real: so vale para o arquivo padrao (os testes que apontam o proprio arquivo seguem medindo).
  if (!process.env.PRAXEDES_BRIDGE_MEDICAO_ARQ && (ehClienteDeTeste(clientName) || process.env.PRAXEDES_BRIDGE_TESTE === '1')) return;
  try {
    const linha = JSON.stringify({
      t: new Date().toISOString(), agente: clientName, tool, ms,
      ...tamanhoDaResposta(resposta), ...(resposta?.isError ? { erro: true } : {}),
    }) + '\n';
    mkdirSync(dirname(MEDICAO_ARQ), { recursive: true });
    try {
      if (statSync(MEDICAO_ARQ).size > MEDICAO_TETO_BYTES) renameSync(MEDICAO_ARQ, `${MEDICAO_ARQ}.1`);
    } catch { /* arquivo ainda nao existe */ }
    appendFile(MEDICAO_ARQ, linha, () => { /* medicao nunca derruba a chamada */ });
  } catch { /* idem */ }
}

// ---------------------------------------------------------------- OCIOSO
// Sem nenhuma chamada de tool por PRAXEDES_BRIDGE_OCIOSO_MIN minutos (padrao 60), o
// processo larga o WebSocket, os timers e (se hub, e so se estiver sozinho) a porta,
// ficando com o esqueleto stdio. A proxima chamada religa e responde normal.
// 0 ou negativo desliga.
const OCIOSO_MIN = process.env.PRAXEDES_BRIDGE_OCIOSO_MIN !== undefined && process.env.PRAXEDES_BRIDGE_OCIOSO_MIN !== ''
  ? Number(process.env.PRAXEDES_BRIDGE_OCIOSO_MIN)
  : 60;
const OCIOSO_RECHECAR_MAX_MS = 5 * 60_000;
// Extensao sem hub entra em repouso e tenta 1 vez por minuto (alarme); quem acorda como hub espera por ela ate 65 s.
const ACORDAR_ESPERA_EXTENSAO_MS = process.env.PRAXEDES_BRIDGE_ACORDAR_ESPERA_MS !== undefined
  ? Number(process.env.PRAXEDES_BRIDGE_ACORDAR_ESPERA_MS)
  : 65_000;
let ultimaChamada = Date.now();
let emVoo = 0;
let timerOcioso = null;
let acordando = null;

function armarOcioso(ms) {
  if (!(OCIOSO_MIN > 0)) return;
  clearTimeout(timerOcioso);
  timerOcioso = setTimeout(() => { verificarOcioso().catch((e) => log(`ocioso: ${e.message}`)); }, Math.max(ms, 50));
  timerOcioso.unref?.();
}

async function verificarOcioso() {
  const limite = OCIOSO_MIN * 60_000;
  const parado = Date.now() - ultimaChamada;
  if (emVoo > 0 || parado < limite) return armarOcioso(emVoo > 0 ? limite : limite - parado);
  const rssAntes = Math.round(process.memoryUsage().rss / 1048576);
  const r = await link.suspender();
  if (!r.suspenso) {
    log(`ocioso: nao larguei (${r.motivo}); vejo de novo ja`);
    return armarOcioso(Math.min(limite, OCIOSO_RECHECAR_MAX_MS));
  }
  log(`ocioso: adormecido apos ${Math.round(parado / 1000)}s sem chamada (rss ${rssAntes} MB -> ${Math.round(process.memoryUsage().rss / 1048576)} MB)`);
}

/** Religa o link se o processo estava adormecido; quem acorda como hub espera a extensao voltar. */
async function garantirAcordado(tool) {
  armarOcioso(OCIOSO_MIN * 60_000);
  if (!link.suspenso) {
    // Troca de hub leva ate 1 s: espera em vez de devolver "sem conexao" na hora.
    for (const fim = Date.now() + 8_000; !link.connected && tool !== 'browser_status' && Date.now() < fim;) await new Promise((r) => setTimeout(r, 200));
    return;
  }
  acordando ??= (async () => {
    try {
      await link.acordar();
      log(`ocioso: acordei como ${link.role}`);
      if (link.role === 'hub') {
        const fim = Date.now() + ACORDAR_ESPERA_EXTENSAO_MS;
        while (!link.connected && Date.now() < fim) await new Promise((r) => setTimeout(r, 250));
      }
    } finally {
      acordando = null;
    }
  })();
  await acordando;
}

// ------------------------------------------------------------- ENCERRAMENTO
// O Claude Code fecha o stdin quando a sessao acaba (ou morre). Sem tratar isso, o
// WebSocket mantinha o processo vivo para sempre: orfao ocupando a porta ou um socket.
let encerrando = false;
async function encerrar(motivo) {
  if (encerrando) return;
  encerrando = true;
  log(`encerrando: ${motivo}`);
  const forca = setTimeout(() => process.exit(0), 1500);
  forca.unref?.();
  try { await link.parar(); } catch { /* saindo mesmo assim */ }
  process.exit(0);
}

/**
 * A ORDEM AQUI IMPORTA, e ja custou uma sessao inteira (09/09/2026).
 *
 * Este processo tem DOIS canais, e eles sao independentes:
 *   1. o stdio com o Claude Code — por onde ele recebe ordens;
 *   2. o WebSocket com o hub — por onde ele fala com a extensao no Chrome.
 *
 * O codigo antigo fazia `await link.start()` ANTES de `server.connect()`, ou
 * seja: so avisava o Claude Code "estou pronto" DEPOIS de conectar no hub. E o
 * `#becomePeer()` de hub.js so resolve em `open` ou `close` — se a conexao fica
 * no meio do caminho (o hub aceita o TCP mas ainda esta subindo, que e
 * exatamente o instante da eleicao quando varios servidores MCP nascem juntos),
 * a espera NAO TERMINA NUNCA.
 *
 * Resultado medido: o Claude Code espera 30s pelo handshake `initialize`,
 * desiste, marca o servidor como falho e NAO tenta de novo. O processo continua
 * vivo e acaba conectando no hub — virando um peer orfao, visivel na 8789 e
 * inutil para a sessao que o criou.
 *
 * Agora: o canal MCP sobe PRIMEIRO (nao depende de rede nenhuma) e a conexao
 * com o hub acontece em segundo plano. Nenhum problema de hub, porta ou Chrome
 * pode mais impedir a ponte de aparecer na sessao. Quem chamar uma tool antes
 * de o hub responder recebe erro claro de `link.send`, que e o comportamento
 * correto — melhor uma tool que falha explicando do que um servidor que some.
 */
async function main() {
  await server.connect(new StdioServerTransport());
  log(`canal MCP pronto como "${clientName}" (${clientId})`);
  process.stdin.on('end', () => { void encerrar('stdin fechou (a sessao acabou)'); });
  process.stdin.on('close', () => { void encerrar('stdin fechou (a sessao acabou)'); });
  process.stdin.on('error', () => { void encerrar('erro no stdin'); });
  armarOcioso(OCIOSO_MIN * 60_000);

  link.start()
    .then(() => log('ligado ao hub'))
    .catch((err) => log(`nao consegui ligar ao hub: ${err.message} — as tools do navegador vao falhar ate reconectar`));
}

main().catch((err) => {
  log(`falhou ao subir: ${err.message}`);
  process.exit(1);
});
