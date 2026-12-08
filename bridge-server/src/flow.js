/**
 * Google Flow em uma chamada (30/09/2026, pedido do usuario via sessao
 * "Google Flow alteracoes"). Cada tool aqui junta a sequencia que antes
 * custava de 5 a 12 chamadas, passando pelas MESMAS tools de sempre
 * (rodarTool: freio, somente leitura, aba explicita).
 *
 * Mapa da tela aferido em 30/09/2026 (num projeto de testes):
 * - grade: <img data-media-id="<uuid>">, ordem = mais recente primeiro;
 * - editor: /project/<p>/edit/<media-id> abre direto; "Baixar midia" (aria);
 *   imagem GERADA abre menu 1K / 2K Aprimorada / 4K (4K bloqueado no Pro);
 *   imagem ENVIADA baixa direto, sem menu;
 * - "+" do topo = aria "Menu para adicionar arquivos" > menuitem "Enviar";
 * - comando: [contenteditable] + aria "Iniciar geracao" (vira "Parar" enquanto
 *   gera); bloco novo na grade mostra "NN%" ate terminar;
 * - "+" da barra = aria "Adicionar elementos a caixa de comando" > busca
 *   "Pesquisar recursos" > [role=option] com o nome > botao "Incluir no comando".
 */
import { existsSync, renameSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { homedir } from 'node:os';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

const PROJETO = {
  type: 'string',
  description: 'Projeto do Flow: URL ou uuid. Sem isto, o projeto aberto na aba.',
};

// As 14 proporcoes do seletor da tela nova (Nano Banana 3, 08/12/2026).
export const PROPORCOES = ['8:1', '4:1', '21:9', '16:9', '3:2', '4:3', '5:4', '1:8', '1:4', '9:16', '2:3', '3:4', '4:5', '1:1'];

export const FLOW_TOOLS = [
  {
    name: 'browser_flow_baixar',
    description:
      'Google Flow: baixa imagens do projeto no tamanho original (2K no Nano Banana 3) numa chamada so, ou videos em mp4 (videos:N). Sem ids, pega as N mais recentes da '
      + 'grade. Tenta o menu "Baixar midia"; se o Chrome nao entregar o arquivo (janela pequena ou aba oculta), pega o link do original '
      + 'pela rota interna do Flow e o proprio servidor da ponte baixa e grava <nome>_<id8>.<png|jpg>. Sem janela "Salvar como". '
      + 'Aceita nomes de destino. Imagem tirada com extrair/remover_fundo e PNG com transparencia.',
    inputSchema: {
      type: 'object',
      properties: {
        projeto: PROJETO,
        ids: { type: 'array', items: { type: 'string' }, description: 'data-media-id das imagens. Sem isto: as mais recentes.' },
        recentes: { type: 'number', description: 'Quantas das mais recentes (sem ids). Padrao 1.' },
        videos: { type: 'number', description: 'Baixa os N VIDEOS mais recentes do projeto (mp4), em vez de imagens.' },
        tamanho_video: { type: 'string', enum: ['720p', '360p', '270p'], description: 'Com videos: 720p (padrao, Aprimorada: video de 360p sai em 720p), 360p (original) ou 270p (GIF).' },
        tamanho: { type: 'string', enum: ['1K', '2K'], description: 'Padrao 2K (4K e bloqueado no plano Pro).' },
        pasta: { type: 'string', description: 'Onde gravar. Padrao Downloads\\flow.' },
        via: { type: 'string', enum: ['auto', 'rota'], description: 'Imagem: auto (padrao) tenta o menu "Baixar midia" e, se o Chrome nao entregar o arquivo, cai na rota interna; rota vai direto pela rota interna (mais rapido, nao depende da janela do Chrome).' },
        nomes: { type: 'array', items: { type: 'string' }, description: 'Nome de cada arquivo (sem extensao), na ordem.' },
      },
    },
  },
  {
    name: 'browser_flow_subir',
    description:
      'Google Flow: sobe uma lista de arquivos para o projeto numa chamada, pelo "+" > Enviar, SEM abrir a janela do '
      + 'Windows, e espera o envio terminar. Devolve os data-media-id novos.',
    inputSchema: {
      type: 'object',
      properties: {
        projeto: PROJETO,
        caminhos: { type: 'array', items: { type: 'string' }, description: 'Caminhos completos dos arquivos.' },
      },
      required: ['caminhos'],
    },
  },
  {
    name: 'browser_flow_gerar',
    description:
      'Google Flow: escreve o comando na barra, envia e espera a geracao terminar. Devolve o texto final do agente e '
      + 'os data-media-id novos com as dimensoes. Declare no comando modelo, proporcao e quantidade (regra da skill '
      + 'google-flow). Opcional: incluir imagens/personagens do projeto pelo nome antes de enviar.',
    inputSchema: {
      type: 'object',
      properties: {
        projeto: PROJETO,
        comando: { type: 'string', description: 'O prompt.' },
        incluir: { type: 'array', items: { type: 'string' }, description: 'Nomes de recursos do projeto a anexar antes.' },
        espera_s: { type: 'number', description: 'Teto de espera da geracao. Padrao 240.' },
        agente: { type: 'boolean', description: 'Liga (true) ou desliga (false) o modo Agente antes de enviar. Sem isto, nao mexe.' },
        baixar: { type: 'string', enum: ['1K', '2K'], description: 'Ao terminar, ja baixa as midias novas: imagem nesse tamanho, video em mp4 720p (ou tamanho_video).' },
        pasta: { type: 'string', description: 'Com baixar: onde gravar. Padrao Downloads\\flow.' },
        proporcao: { type: 'string', enum: PROPORCOES, description: 'Proporcao da imagem, marcada no menu de configuracao antes de enviar (o Flow guarda a escolha entre projetos). Sem isto, nao mexe e vale a que estiver na tela.' },
      },
      required: ['comando'],
    },
  },
  {
    name: 'browser_flow_editar',
    description:
      'Google Flow (editor de imagem, Nano Banana 3): edita UMA regiao detectada de uma imagem e devolve o id da versao nova. Sem regiao, so '
      + 'lista as regioes (rotulo em ingles + caixa em milesimos [ymin,xmin,ymax,xmax]) para voce escolher. acao: editar = muda a regiao '
      + 'conforme o texto; cor = pinta a regiao com a cor hex; extrair = deixa so a regiao e apaga o resto, PNG transparente; '
      + 'remover_fundo = tira o fundo da regiao, PNG transparente; remover = apaga a regiao (nao testada). A versao nova fica na pilha da '
      + 'mesma imagem (nao entra solta na grade). Com baixar:"2K" ja baixa o arquivo. Sem enviar nada quando falta parametro.',
    inputSchema: {
      type: 'object',
      properties: {
        projeto: PROJETO,
        id: { type: 'string', description: 'data-media-id da imagem (ou da pilha) a editar.' },
        regiao: { type: 'string', description: 'Rotulo da regiao, em ingles, como o Flow mostra (ex. "Cat"). Sem isto, devolve a lista de regioes e nao altera nada.' },
        acao: { type: 'string', enum: ['editar', 'extrair', 'cor', 'remover', 'remover_fundo'], description: 'O que fazer com a regiao.' },
        texto: { type: 'string', description: 'Com acao editar: o que mudar na regiao.' },
        cor: { type: 'string', description: 'Com acao cor: hex, ex. #2255DD.' },
        baixar: { type: 'string', enum: ['1K', '2K'], description: 'Ao terminar, baixa a versao nova (original).' },
        pasta: { type: 'string', description: 'Com baixar: onde gravar. Padrao Downloads\\flow.' },
        espera_s: { type: 'number', description: 'Teto de espera da edicao. Padrao 180.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'browser_flow_saldo',
    description:
      'Google Flow: le o saldo de creditos da conta (rota interna, sem gastar nada). conta = numero do /u/N da URL do Flow ou e-mail; '
      + 'sem conta, usa a conta da aba/projeto que ja esta aberto.',
    inputSchema: {
      type: 'object',
      properties: {
        conta: { type: 'string', description: 'Numero N de flow.google.com/u/N ou e-mail da conta.' },
        projeto: PROJETO,
      },
    },
  },
  {
    name: 'browser_flow_esperar',
    description:
      'Google Flow: espera a geracao em andamento terminar SEM mexer na pagina (so le a tela, a cada 1 s, por no '
      + 'maximo 2 min) e responde uma vez: terminou, falhou (com o texto da falha, ex. "atividade incomum") ou '
      + 'ainda_gerando (chame de novo). Use depois de enviar o comando, na mesma aba, em vez de ficar olhando.',
    inputSchema: {
      type: 'object',
      properties: {
        max_s: { type: 'number', description: 'Teto em segundos. Padrao e maximo: 120.' },
        antes: { type: 'number', description: 'Quantas midias havia na grade antes de enviar (para contar as novas).' },
      },
    },
  },
  {
    name: 'browser_flow_incluir',
    description:
      'Google Flow: anexa ao comando imagens, personagens ou envios do projeto, pelo NOME (busca no "+" da barra > '
      + '"Incluir no comando"). Nao envia nada: so prepara a barra.',
    inputSchema: {
      type: 'object',
      properties: {
        projeto: PROJETO,
        nomes: { type: 'array', items: { type: 'string' }, description: 'Nomes (ou parte do nome) dos recursos.' },
      },
      required: ['nomes'],
    },
  },
];

export function criarContexto(input, rodarTool, send) {
  const aba = input.aba !== undefined ? { aba: input.aba } : {};
  const tool = async (nome, args, erroSe = true) => {
    const r = await rodarTool(nome, { ...args, ...aba }, { bruto: true });
    const texto = r.content?.[0]?.text ?? '';
    if (r.isError && erroSe) throw new Error(`${nome}: ${texto.slice(0, 300)}`);
    return { ...r, texto };
  };
  const js = async (codigo) => {
    const r = await tool('browser_javascript', { codigo: `JSON.stringify((function(){ ${codigo} })())` });
    try { return JSON.parse(r.texto); } catch { return r.texto; }
  };
  const ate = async (codigo, ms, passo = 500) => {
    const fim = Date.now() + ms;
    for (;;) {
      const v = await js(codigo);
      if (v) return v;
      if (Date.now() > fim) return null;
      await esperar(passo);
    }
  };
  const centro = (seletor) => js(`var e=document.querySelector(${JSON.stringify(seletor)}); if(!e) return null;
    var r=e.getBoundingClientRect(); if(!r.width) return null; return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};`);
  return { tool, js, ate, centro, aba, send: (a, args, t) => send(a, { ...args, ...aba }, t) };
}

async function abrirProjeto(ctx, input, sufixo = '') {
  const atual = await ctx.js('return location.href;');
  let uuid = String(input.projeto ?? '').match(UUID)?.[0];
  if (!uuid) uuid = String(atual).match(/\/project\/([0-9a-f-]{36})/)?.[1];
  if (!uuid) throw new Error('sem projeto: passe "projeto" (URL ou uuid) ou abra o projeto na aba');
  // Conta /u/N/ (08/11/2026): sem o prefixo o Flow abre "Projeto nao encontrado".
  const u = (String(input.projeto ?? '').match(/flow\.google\.com(\/u\/\d+)\//) || String(atual).match(/flow\.google\.com(\/u\/\d+)\//))?.[1] ?? '';
  ctx.base = `https://flow.google.com${u}`;
  const alvo = `${ctx.base}/project/${uuid}${sufixo}`;
  // Ja dentro do projeto (ex.: editor /edit/<midia>, 10/11/2026): fica onde esta. Antes
  // voltava para a grade e o comando caia no campo errado.
  const dentro = !sufixo && atual.split('?')[0].startsWith(`${alvo}/`);
  if (atual.split('?')[0] !== alvo && !dentro) {
    await ctx.tool('browser_navigate', { url: alvo });
  }
  return uuid;
}

const LISTAR_GRADE = `return Array.from(document.querySelectorAll('img[data-media-id]')).map(function(i){var r=i.getBoundingClientRect();
  return {id:i.getAttribute('data-media-id'), y:Math.round(r.y), x:Math.round(r.x)};}).sort(function(a,b){return a.y-b.y||a.x-b.x;})
  .filter(function(v,i,a){return a.findIndex(function(o){return o.id===v.id;})===i;});`;

// Abre o "Baixar midia" do editor ja aberto e escolhe o item do menu pelo rotulo ("2K", "720p"...).
// Sem o rotulo no menu, cai no "Tamanho original"; sem menu (midia enviada), baixa direto.
// 24/11/2026: marca botao e item VISIVEIS com aria-label proprio e clica pelo no (o menu abre animando;
// clique por coordenada caia fora) e arma o download com o menu aberto, por 180 s.
async function baixarNoEditor(ctx, pasta, rotulo, espera_ms = 180_000) {
  const btn = await ctx.ate(`var bs=Array.from(document.querySelectorAll('[aria-label="Baixar mídia"],[aria-label="ponte-baixar-midia"]'))
    .filter(function(e){var r=e.getBoundingClientRect(); return r.width>0 && r.height>0;});
    if(!bs.length) return null; bs[bs.length-1].setAttribute('aria-label','ponte-baixar-midia'); return true;`, 20_000);
  if (!btn) throw new Error('o editor nao mostrou o botao "Baixar midia"');
  await esperar(5000); // a pagina do editor ainda hidrata quando o botao aparece
  await ctx.tool('browser_click', { ariaLabel: 'ponte-baixar-midia', exato: true });
  const MARCAR = `var its=Array.from(document.querySelectorAll('[role=menuitem]')).filter(function(e){return e.getBoundingClientRect().width>0;});
    if(!its.length) return null;
    var e=its.find(function(e){return (e.innerText||'').split(/\\s+/).indexOf(${JSON.stringify(rotulo)})>=0;})
      || its.find(function(e){return /original/i.test(e.innerText||'');}); if(!e) return null;
    e.setAttribute('aria-label','ponte-baixar-item'); return (e.innerText||'').replace(/\\s+/g,' ').trim();`;
  const item = await ctx.ate(MARCAR, 6000, 300);
  await ctx.tool('browser_download_arm', { pasta, ttl_s: Math.ceil(espera_ms / 1000) });
  if (item) {
    await esperar(400);
    await ctx.tool('browser_click', { ariaLabel: 'ponte-baixar-item', exato: true });
    await esperar(1200); // menu ainda aberto = o clique nao pegou: tenta mais uma vez
    if (await ctx.js(MARCAR)) await ctx.tool('browser_click', { ariaLabel: 'ponte-baixar-item', exato: true }, false);
  }
  const w = await ctx.tool('browser_download_wait', { timeout_ms: espera_ms });
  let dado; try { dado = JSON.parse(w.texto); } catch { dado = { caminho: w.texto }; }
  return { item, dado };
}

function renomear(caminho, nome) {
  if (!nome || !caminho || !existsSync(caminho)) return caminho;
  const novo = join(dirname(caminho), `${nome}${extname(caminho)}`);
  if (existsSync(novo)) return caminho;
  renameSync(caminho, novo);
  return novo;
}

// 24/11/2026: video nao tem data-media-id na grade. Clica no k-esimo flow-video-tile (ordem da tela =
// mais recente primeiro), pega o id na URL do editor e baixa pelo menu: 270p GIF / 360p original /
// 720p Aprimorada. Padrao 720p (video gerado em 360p sai aprimorado).
async function baixarVideos(ctx, uuid, n, pasta, tamanho = '720p', nomes = []) {
  const saida = [];
  for (let k = 0; k < n; k++) {
    try {
      await ctx.tool('browser_navigate', { url: `${ctx.base}/project/${uuid}` });
      const ok = await ctx.ate(`var ts=document.querySelectorAll('flow-video-tile'); var t=ts[${k}]; if(!t) return null;
        t.scrollIntoView({block:'center'}); return true;`, 20_000);
      if (!ok) { saida.push({ video: k + 1, ok: false, erro: 'o projeto nao tem esse video na grade' }); break; }
      await esperar(800);
      // A miniatura nao entra na arvore de acessibilidade: clica no centro dela (nao anima).
      const c = await ctx.js(`var t=document.querySelectorAll('flow-video-tile')[${k}]; var r=t.getBoundingClientRect();
        return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};`);
      await ctx.tool('browser_click', { x: c.x, y: c.y });
      const id = await ctx.ate(`var m=location.pathname.match(/\\/edit\\/([0-9a-f-]{36})/); return m ? m[1] : null;`, 15_000);
      if (!id) throw new Error('o clique no video nao abriu o editor');
      const { item, dado } = await baixarNoEditor(ctx, pasta, tamanho);
      saida.push({ video: k + 1, id, ok: true, tamanho: item || 'original', caminho: renomear(dado.caminho, nomes[k]), bytes: dado.bytes });
    } catch (err) {
      saida.push({ video: k + 1, ok: false, erro: String(err.message || err).slice(0, 300) });
    }
  }
  return saida;
}

// ---------- rotas internas (batchexecute) ----------

/** JS assincrono na pagina; devolve o valor ja decodificado (ou {erro}). */
async function jsAsync(ctx, corpo, timeout_ms = 55_000) {
  const r = await ctx.tool('browser_javascript', {
    codigo: `(async function(){ ${corpo} })().then(function(v){return JSON.stringify(v);}, function(e){return JSON.stringify({erro:String(e&&e.message||e)});})`,
    so_valor: true, max_chars: 100_000, timeout_ms,
  });
  try { return JSON.parse(r.texto); } catch { return r.texto; }
}

// 08/12/2026 (mapa flow-nb3.md, secao 3): POST em /u/N/_/AiSandboxAngularFrontend/data/batchexecute com os
// tokens da propria pagina (WIZ_global_data). Sem reCAPTCHA nas rotas de leitura (as29s, nzlxg, CsdYNb).
// Escrito sem \\n e sem \\/ dentro do codigo da pagina (o transporte desfaz uma camada de escape).
const RPC_PAGINA = `var W=window.WIZ_global_data; var NL=String.fromCharCode(10);
  async function rpc(id,payload){
    var u=new URL(location.origin+location.pathname.split('/').slice(0,3).join('/')+'/_/AiSandboxAngularFrontend/data/batchexecute');
    u.searchParams.set('rpcids',id); u.searchParams.set('source-path',location.pathname); u.searchParams.set('bl',W.cfb2h); u.searchParams.set('f.sid',W.FdrFJe); u.searchParams.set('hl','pt'); u.searchParams.set('rt','c');
    var body=new URLSearchParams({'f.req':JSON.stringify([[[id,JSON.stringify(payload),null,'generic']]]),at:W.SNlM0e});
    var r=await fetch(u,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded;charset=UTF-8'},body:body});
    var t=await r.text(); var out=[];
    t.split(NL).forEach(function(l){ if(l.charAt(0)!=='[') return; try{ JSON.parse(l).forEach(function(e){ if(e&&e[0]==='wrb.fr'&&e[1]===id&&e[2]) out.push(JSON.parse(e[2])); }); }catch(x){} });
    if(r.status!==200) throw new Error('rota '+id+' HTTP '+r.status);
    return out[0];
  }`;

async function rpcFlow(ctx, rpc, payload) {
  const v = await jsAsync(ctx, `${RPC_PAGINA} return {dados: await rpc(${JSON.stringify(rpc)}, ${JSON.stringify(payload)})};`);
  if (!v || typeof v !== 'object' || v.erro) throw new Error(`rota ${rpc} falhou: ${v?.erro ?? String(v).slice(0, 200)}`);
  return v.dados;
}

/** Procura em profundidade uma string que casa com o filtro. */
function acharString(no, ok) {
  if (typeof no === 'string') return ok(no) ? no : null;
  if (Array.isArray(no)) { for (const x of no) { const r = acharString(x, ok); if (r) return r; } }
  return null;
}

const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function extPeloCabecalho(b) {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return '.png';
  if (b[0] === 0xff && b[1] === 0xd8) return '.jpg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  if (b.toString('ascii', 0, 3) === 'GIF') return '.gif';
  return null;
}

/**
 * Baixar pela rota as29s (mapa flow-nb3.md 3.3 e 5): devolve o link assinado do original e o PROPRIO servidor
 * da ponte baixa (o link vale sem login, por algumas horas). Nome: <titulo>_<id8>.<ext> (ext pelo cabecalho do
 * arquivo; PNG quando ha transparencia). Nao depende da janela do Chrome nem do menu "Baixar midia".
 */
async function baixarPorRota(ctx, id, pasta, nome) {
  const dados = await rpcFlow(ctx, 'as29s', [id]);
  const url = acharString(dados, (s) => /^https:[/][/]flow-content[.]google[/]/.test(s));
  if (!url) throw new Error('a rota as29s nao devolveu o link do original');
  const mime = acharString(dados, (s) => /^(image|video)[/][a-z0-9.+-]+$/i.test(s));
  const titulo = acharString(dados, (s) => s.length > 12 && !/^https?:/.test(s) && !UUID.test(s) && !/^(image|video)[/]/.test(s) && /\s/.test(s));
  const r = await fetch(url);
  if (!r.ok) throw new Error(`o link do original respondeu HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const ext = extPeloCabecalho(buf) || (mime === 'video/mp4' ? '.mp4' : '.png');
  mkdirSync(pasta, { recursive: true });
  const base = nome ? String(nome) : `${slug(titulo) || 'flow'}_${id.slice(0, 8)}`;
  let caminho = join(pasta, `${base}${ext}`);
  for (let k = 2; existsSync(caminho); k++) caminho = join(pasta, `${base}-${k}${ext}`);
  writeFileSync(caminho, buf);
  return { caminho, bytes: buf.length, tipo: mime || r.headers.get('content-type') };
}

/** Imagem: tenta o menu "Baixar midia"; se o Chrome nao entregar o arquivo, cai na rota as29s. */
async function baixarImagem(ctx, id, pasta, tamanho, nome, via = 'auto') {
  let motivo;
  if (via === 'rota') {
    const r = await baixarPorRota(ctx, id, pasta, nome);
    return { id, ok: true, via: 'rota', tamanho: 'original', caminho: r.caminho, bytes: r.bytes, tipo: r.tipo };
  }
  try {
    const { item, dado } = await baixarNoEditor(ctx, pasta, tamanho, 30_000);
    if (dado?.caminho && existsSync(dado.caminho)) {
      return { id, ok: true, via: 'menu', tamanho: item || 'original (imagem enviada, sem menu)', caminho: renomear(dado.caminho, nome), bytes: dado.bytes };
    }
  } catch (err) {
    motivo = String(err.message || err).slice(0, 160);
  }
  const r = await baixarPorRota(ctx, id, pasta, nome);
  return { id, ok: true, via: 'rota', tamanho: 'original', caminho: r.caminho, bytes: r.bytes, tipo: r.tipo, ...(motivo ? { menu_falhou: motivo } : {}) };
}

async function baixar(input, ctx) {
  const tamanho = input.tamanho === '1K' ? '1K' : '2K';
  const pasta = input.pasta || join(homedir(), 'Downloads', 'flow');
  const uuid = await abrirProjeto(ctx, input);
  if (Number(input.videos) > 0) {
    const arquivos = await baixarVideos(ctx, uuid, Number(input.videos), pasta, input.tamanho_video || '720p', Array.isArray(input.nomes) ? input.nomes : []);
    return { projeto: uuid, pasta, total: arquivos.length, ok: arquivos.filter((a) => a.ok).length, arquivos };
  }
  let ids = Array.isArray(input.ids) ? input.ids : null;
  if (!ids || !ids.length) {
    const grade = await ctx.ate(`var g=(function(){${LISTAR_GRADE}})(); return g.length ? g : null;`, 20_000);
    if (!grade) throw new Error('a grade do projeto nao mostrou nenhuma imagem');
    ids = grade.slice(0, Math.max(1, Number(input.recentes) || 1)).map((g) => g.id);
  }
  const nomes = Array.isArray(input.nomes) ? input.nomes : [];
  const saida = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    try {
      await ctx.tool('browser_navigate', { url: `${ctx.base}/project/${uuid}/edit/${id}` });
      saida.push(await baixarImagem(ctx, id, pasta, tamanho, nomes[i], input.via));
    } catch (err) {
      saida.push({ id, ok: false, erro: String(err.message || err).slice(0, 300) });
    }
  }
  return { projeto: uuid, pasta, total: saida.length, ok: saida.filter((s) => s.ok).length, arquivos: saida };
}

async function subir(input, ctx, uploadPorClique, rodarTool) {
  const caminhos = (input.caminhos || []).map(String);
  const faltam = caminhos.filter((c) => !existsSync(c));
  if (faltam.length) throw new Error(`arquivo(s) nao encontrado(s): ${faltam.join(', ')}`);
  const uuid = await abrirProjeto(ctx, input);
  await ctx.ate(`return !!document.querySelector('[aria-label="Menu para adicionar arquivos"]');`, 20_000);
  const antes = new Set(((await ctx.js(LISTAR_GRADE)) || []).map((g) => g.id));
  const mais = await ctx.centro('[aria-label="Menu para adicionar arquivos"]');
  if (!mais) throw new Error('botao "+" do topo nao achado');
  await ctx.tool('browser_click', { x: mais.x, y: mais.y });
  const enviar = await ctx.ate(`var e=Array.from(document.querySelectorAll('[role=menuitem]')).find(function(e){return /(^|\\n)Enviar$/.test((e.innerText||'').trim()) && e.getBoundingClientRect().width>0;});
    if(!e) return null; var r=e.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};`, 5000, 300);
  if (!enviar) throw new Error('item "Enviar" do menu "+" nao apareceu');
  const r = await uploadPorClique({ caminhos, x: enviar.x, y: enviar.y, ...ctx.aba }, rodarTool, ctx.send);
  // Espera os blocos novos aparecerem e o "NN%" sumir.
  const fim = Date.now() + 60_000 + 30_000 * caminhos.length;
  let novos = [];
  while (Date.now() < fim) {
    await esperar(1500);
    const g = (await ctx.js(LISTAR_GRADE)) || [];
    novos = g.filter((x) => !antes.has(x.id)).map((x) => x.id);
    const pct = await ctx.js(`return /\\b\\d{1,3}%/.test(document.querySelector('main')?.innerText || document.body.innerText);`);
    if (novos.length >= caminhos.length && !pct) break;
  }
  return { projeto: uuid, entregues: r.entregues, novos_ids: novos, completo: novos.length >= caminhos.length };
}

async function incluir(input, ctx) {
  const nomes = (input.nomes || []).map(String);
  const feitos = [];
  for (const nome of nomes) {
    const mais = await ctx.centro('[aria-label="Adicionar elementos à caixa de comando"]');
    if (!mais) throw new Error('botao "+" da barra de comando nao achado');
    await ctx.tool('browser_click', { x: mais.x, y: mais.y });
    const busca = await ctx.ate(`var e=document.querySelector('input[placeholder="Pesquisar recursos"],input[aria-label="Pesquisar recursos"]'); if(!e) return null;
      var r=e.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};`, 5000, 300);
    if (busca) {
      await ctx.tool('browser_click', { x: busca.x, y: busca.y });
      await ctx.tool('browser_press_key', { key: 'a', modifiers: ['Control'] });
      await ctx.tool('browser_type', { text: nome, modo: 'teclado', delay_ms: 20 });
      await esperar(800);
    }
    const opcao = await ctx.ate(`var alvo=${JSON.stringify(nome.toLowerCase())};
      var e=Array.from(document.querySelectorAll('[role=option]')).filter(function(o){return o.getBoundingClientRect().width>0;})
        .find(function(o){return (o.innerText||'').toLowerCase().indexOf(alvo)>=0;});
      if(!e) return null; var r=e.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), nome:(e.innerText||'').split('\\n')[0]};`, 5000, 300);
    if (!opcao) { await ctx.tool('browser_press_key', { key: 'Escape' }, false); feitos.push({ nome, ok: false, erro: 'nao achei recurso com esse nome' }); continue; }
    await ctx.tool('browser_click', { x: opcao.x, y: opcao.y });
    // Aferido 30/09: clicar no recurso ja o inclui e FECHA o seletor. So se o
    // seletor continuar aberto e que ainda falta o botao "Incluir no comando".
    await esperar(700);
    const aberto = await ctx.js(`var e=document.querySelector('input[placeholder="Pesquisar recursos"],input[aria-label="Pesquisar recursos"]'); return !!(e && e.getBoundingClientRect().width);`);
    if (!aberto) { feitos.push({ nome, ok: true, recurso: opcao.nome }); continue; }
    const btn = await ctx.ate(`var e=Array.from(document.querySelectorAll('button')).find(function(b){return (b.innerText||'').trim()==='Incluir no comando' && b.getBoundingClientRect().width>0 && !b.disabled;});
      if(!e) return null; var r=e.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};`, 4000, 300);
    if (!btn) { await ctx.tool('browser_press_key', { key: 'Escape' }, false); feitos.push({ nome, ok: false, erro: 'botao "Incluir no comando" nao apareceu' }); continue; }
    await ctx.tool('browser_click', { x: btn.x, y: btn.y });
    await esperar(600);
    feitos.push({ nome, ok: true, recurso: opcao.nome });
  }
  return { incluidos: feitos.filter((f) => f.ok).length, itens: feitos };
}

/**
 * Proporcao da imagem (08/12/2026, mapa flow-nb3.md secao 1): chip "Gatilho de configuracoes" abre o painel;
 * flow-aspect-ratio-menu button.aspect-ratio-menu-trigger ("Proporcao: 16:9") abre 14 [role=menuitemradio]
 * ("16:9 + quebra de linha + Widescreen"), sem aria-label proprio. A escolha PERSISTE entre projetos e contas: so mexe quando
 * o pedido traz "proporcao". Marca o item com aria-label proprio e clica pelo no (o menu abre animando).
 */
async function definirProporcao(ctx, pedida) {
  const prop = String(pedida).trim();
  if (!PROPORCOES.includes(prop)) throw new Error(`proporcao "${prop}" invalida. Use: ${PROPORCOES.join(', ')}. Nada foi enviado.`);
  const GATILHO = 'button[aria-label="Gatilho de configurações"]';
  const TRIGGER = 'flow-aspect-ratio-menu button.aspect-ratio-menu-trigger';
  const LER = `var t=document.querySelector('${TRIGGER}'); if(!t||!t.getBoundingClientRect().width) return null; return (t.getAttribute('aria-label')||'').replace(/^[^:]*:\\s*/,'').trim()||null;`;
  const PAINEL_ABERTO = `return !!document.querySelector('flow-prompt-box-settings') && !!document.querySelector('${TRIGGER}');`;
  let atual = await ctx.js(LER);
  if (!atual) {
    const chip = await ctx.centro(GATILHO);
    if (!chip) throw new Error('chip de configuracoes ("Gatilho de configuracoes") nao achado; nada foi enviado');
    await ctx.tool('browser_click', { x: chip.x, y: chip.y });
    atual = await ctx.ate(LER, 6000, 300);
    if (!atual) throw new Error('o painel de configuracoes nao mostrou o seletor de proporcao (aba Imagem?); nada foi enviado');
  }
  if (atual !== prop) {
    const gat = await ctx.centro(TRIGGER);
    if (!gat) throw new Error('botao de proporcao nao achado; nada foi enviado');
    await ctx.tool('browser_click', { x: gat.x, y: gat.y });
    const MARCAR = `var its=Array.from(document.querySelectorAll('[role=menuitemradio]')).filter(function(e){return e.getBoundingClientRect().width>0;});
      var e=its.find(function(e){return (e.innerText||'').trim().split(/\\s+/)[0]===${JSON.stringify(prop)};}); if(!e) return null;
      e.setAttribute('aria-label','ponte-proporcao-item'); return its.length;`;
    const n = await ctx.ate(MARCAR, 6000, 300);
    if (!n) { await ctx.tool('browser_press_key', { key: 'Escape' }, false); throw new Error(`o menu de proporcao nao mostrou "${prop}"; nada foi enviado`); }
    await esperar(800); // o menu abre animando
    await ctx.tool('browser_click', { ariaLabel: 'ponte-proporcao-item', exato: true });
    const leu = await ctx.ate(`var t=document.querySelector('${TRIGGER}'); var v=t?(t.getAttribute('aria-label')||'').replace(/^[^:]*:\\s*/,'').trim():''; return v===${JSON.stringify(prop)}?v:null;`, 5000, 300);
    if (!leu) throw new Error(`escolhi "${prop}" no menu, mas o seletor mostra "${await ctx.js(LER)}"; nada foi enviado`);
  }
  // Fecha o painel de configuracoes (Escape fecha o menu e depois o painel).
  for (let i = 0; i < 3 && (await ctx.js(PAINEL_ABERTO)); i++) {
    await ctx.tool('browser_press_key', { key: 'Escape' }, false);
    await esperar(500);
  }
  return prop;
}

async function gerar(input, ctx) {
  const uuid = await abrirProjeto(ctx, input);
  const campo0 = await ctx.ate(`var e=Array.from(document.querySelectorAll('[contenteditable=true]')).find(function(e){return e.getBoundingClientRect().width>0;});
    return !!e;`, 20_000);
  if (!campo0) throw new Error('campo de comando nao achado');
  // Modo Agente (29/10/2026): o chip fica como o ultimo que mexeu deixou. Apagado,
  // o Flow gera no modo manual e ignora o que o comando pede de modelo e formato.
  // Modo Agente (10/11/2026): so mexe no chip se "agente" vier. Sem o parametro, fica
  // como esta na tela (o usuario nao quer o Agente ligado a revelia).
  const AGENTE = 'button.agent-mode-chip';
  if (typeof input.agente === 'boolean') {
    const quer = input.agente ? 'true' : 'false';
    if (await ctx.js(`var b=document.querySelector('${AGENTE}'); return !!b && b.getAttribute('aria-pressed')!=='${quer}';`)) {
      const chip = await ctx.centro(AGENTE);
      if (chip) await ctx.tool('browser_click', { x: chip.x, y: chip.y });
      const ok = await ctx.ate(`var b=document.querySelector('${AGENTE}'); return !!b && b.getAttribute('aria-pressed')==='${quer}';`, 4000, 300);
      if (!ok) throw new Error(`nao consegui ${input.agente ? 'ligar' : 'desligar'} o modo Agente do Flow; nada foi enviado. `
        + 'Se o painel lateral do agente estiver aberto, feche-o no X do canto do painel e repita.');
    }
  }
  if (input.proporcao !== undefined) await definirProporcao(ctx, input.proporcao);
  let incluidos = null;
  if (Array.isArray(input.incluir) && input.incluir.length) incluidos = await incluir({ nomes: input.incluir }, ctx);
  const antes = new Set(((await ctx.js(LISTAR_GRADE)) || []).map((g) => g.id));
  const videosAntes = Number(await ctx.js(`return document.querySelectorAll('flow-video-tile').length;`)) || 0;
  const campo = await ctx.js(`var e=Array.from(document.querySelectorAll('[contenteditable=true]')).find(function(e){return e.getBoundingClientRect().width>0;});
    var r=e.getBoundingClientRect(); return {x:Math.round(r.x+Math.min(40,r.width/2)), y:Math.round(r.y+r.height/2)};`);
  // Clique REAL no campo antes de digitar: foco dado por JS logo depois de
  // navegar fazia o texto sumir (pegadinha aferida da skill).
  await ctx.tool('browser_click', { x: campo.x, y: campo.y });
  await ctx.tool('browser_type', { text: String(input.comando), modo: 'teclado', delay_ms: 8 });
  const escrito = await ctx.js(`var e=Array.from(document.querySelectorAll('[contenteditable=true]')).find(function(e){return e.getBoundingClientRect().width>0;});
    return (e.innerText||'').replace(/\\s+/g,' ').trim();`);
  const alvo = String(input.comando).replace(/\s+/g, ' ').trim();
  if (escrito !== alvo) throw new Error(`o comando nao ficou igual no campo (ficou: "${String(escrito).slice(0, 120)}"); nada foi enviado`);
  const env = await ctx.centro('[aria-label="Iniciar geração"]');
  if (!env) throw new Error('botao "Iniciar geracao" nao achado');
  await ctx.tool('browser_click', { x: env.x, y: env.y });
  // Espera: o botao vira "Parar" enquanto gera; termina quando volta e nao ha "NN%".
  const fim = Date.now() + (Number(input.espera_s) || 240) * 1000;
  await esperar(4000);
  let terminou = false;
  while (Date.now() < fim) {
    const st = await ctx.js(`return {parar: !!document.querySelector('[aria-label="Parar"]'), pct: /\\b\\d{1,3}%/.test((document.querySelector('main')||document.body).innerText)};`);
    if (!st.parar && !st.pct) { terminou = true; break; }
    await esperar(3000);
  }
  const g = (await ctx.js(LISTAR_GRADE)) || [];
  const novos = g.filter((x) => !antes.has(x.id)).map((x) => x.id);
  const dims = novos.length ? await ctx.js(`var ids=${JSON.stringify(novos)}; return ids.map(function(id){var i=document.querySelector('img[data-media-id="'+id+'"]');
    return {id:id, w:i&&i.naturalWidth, h:i&&i.naturalHeight, src:i&&i.src};});`) : [];
  const resposta = await ctx.js(`var t=document.body.innerText; var i=t.lastIndexOf('O que você quer criar?'); return (i>0?t.slice(Math.max(0,i-400),i):'').replace(/\\s+/g,' ').trim();`);
  // Pedido do usuario (24/11/2026): terminou, ja baixa, sem uma chamada por passo.
  const videosNovos = Math.max(0, (Number(await ctx.js(`return document.querySelectorAll('flow-video-tile').length;`)) || 0) - videosAntes);
  let baixados;
  if (input.baixar && novos.length) baixados = (await baixar({ projeto: uuid, ids: novos, tamanho: input.baixar, pasta: input.pasta }, ctx)).arquivos;
  if (input.baixar && videosNovos) baixados = [...(baixados || []), ...await baixarVideos(ctx, uuid, videosNovos, input.pasta || join(homedir(), 'Downloads', 'flow'), input.tamanho_video || '720p')];
  return {
    projeto: uuid, terminou, novos: dims, resposta_do_agente: resposta,
    ...(videosNovos ? { videos_novos: videosNovos } : {}),
    ...(baixados ? { baixados } : {}),
    ...(incluidos ? { incluidos } : {}),
    ...(!novos.length && !videosNovos ? { aviso: 'nenhuma midia nova na grade: o agente pode ter respondido com pergunta. Leia resposta_do_agente.' } : {}),
  };
}

// Pedido do usuario (09/11/2026): a ponte espera, nao o agente. Le a tela a
// cada 1 s, ate 2 min, sem navegar nem instalar nada na pagina.
async function esperarGeracao(input, ctx) {
  const teto = Math.min(120, Math.max(1, Number(input.max_s) || 120)) * 1000;
  const inicio = Date.now();
  let st = null;
  while (Date.now() - inicio < teto) {
    st = await ctx.js(`var t=(document.querySelector('main')||document.body).innerText;
      var f=t.match(/Falha[^\\n]{0,200}/);
      return {parar: !!document.querySelector('[aria-label="Parar"]'), pct: /\\b\\d{1,3}%/.test(t),
        falha: f ? f[0] : (/atividade incomum/i.test(t) ? 'atividade incomum' : null),
        midias: document.querySelectorAll('img[data-media-id],video').length};`);
    if (st && st.falha) return { estado: 'falhou', falha: st.falha, segundos: Math.round((Date.now() - inicio) / 1000), midias: st.midias };
    if (st && !st.parar && !st.pct) {
      return { estado: 'terminou', segundos: Math.round((Date.now() - inicio) / 1000), midias: st.midias,
        ...(typeof input.antes === 'number' ? { novas: st.midias - input.antes } : {}) };
    }
    await esperar(1000);
  }
  return { estado: 'ainda_gerando', segundos: Math.round(teto / 1000), midias: st?.midias };
}

// ---------- editor de imagem: editar uma regiao (08/12/2026, mapa flow-nb3.md secao 2 e 3.4) ----------

const ACOES_EDITOR = { editar: 'Editar', extrair: 'Extrair', cor: 'Cor', remover: 'Remover', remover_fundo: 'Extrair' };

const VIS_P = `function vis(e){var r=e.getBoundingClientRect();return r.width>0&&r.height>0;}`;

/** Marca o elemento achado por "busca" (corpo JS que deixa o no em `e`) com aria-label proprio e clica nele DE VERDADE pelo no. */
async function clicarMarcado(ctx, busca, rotulo, espera_ms = 5000) {
  const ok = await ctx.ate(`${VIS_P} ${busca} if(!e) return null; e.setAttribute('aria-label',${JSON.stringify(rotulo)}); return true;`, espera_ms, 250);
  if (!ok) return false;
  await clicarComDecisao(ctx, { ariaLabel: rotulo, exato: true });
  return true;
}

/**
 * Clique que o freio da ponte pode barrar (ex.: a pilula "Remover", icone "delete"): a ponte avisa o usuario no
 * Windows e devolve "aguardando decisao" com um id. Espera a resposta dele (browser_decisao so espera, quem aprova
 * e ele, no botao); APROVADA = repete o MESMO clique uma vez. NEGADA ou sem resposta = erro, nada e enviado.
 */
async function clicarComDecisao(ctx, args) {
  const r = await ctx.tool('browser_click', args, false);
  if (!r.isError) return r;
  const id = /id:"([a-z0-9]+)"/i.exec(r.texto)?.[1];
  if (!id || !/aguardando/i.test(r.texto)) throw new Error(`browser_click: ${r.texto.slice(0, 300)}`);
  const d = await ctx.tool('browser_decisao', { id, esperar_s: 120 }, false);
  if (!/APROVADA/.test(d.texto) || /NEGADA|CANCELADA/.test(d.texto)) {
    throw new Error(`o usuario nao aprovou o clique barrado pelo freio (decisao ${id}): ${String(d.texto).replace(/\s+/g, ' ').slice(0, 200)}. Nada foi enviado.`);
  }
  const r2 = await ctx.tool('browser_click', args, false);
  if (r2.isError) throw new Error(`browser_click (depois da aprovacao): ${r2.texto.slice(0, 300)}`);
  return r2;
}

const HIST_IDS = `return Array.from(document.querySelectorAll('.history-step img[data-media-id]')).map(function(i){return i.getAttribute('data-media-id');}).filter(function(v,i,a){return a.indexOf(v)===i;});`;

const REGIOES_JS = `${VIS_P} var r=Array.from(document.querySelectorAll('button.segment-box')).map(function(b){
  var s=b.style; var n=function(v){return Math.round(parseFloat(v)*10);};
  var t=n(s.top), l=n(s.left); return {rotulo:b.getAttribute('aria-label')||'', caixa:[t, l, t+n(s.height), l+n(s.width)], selecionada:/is-selected/.test(b.className)};});`;


async function editar(input, ctx) {
  const id = String(input.id ?? '').match(UUID)?.[0];
  if (!id) throw new Error('id obrigatorio (data-media-id da imagem a editar)');
  const regiao = input.regiao === undefined ? '' : String(input.regiao).trim();
  const acao = input.acao === undefined ? '' : String(input.acao).trim().toLowerCase();
  if (regiao) {
    if (!ACOES_EDITOR[acao]) throw new Error(`acao invalida "${acao}". Use: ${Object.keys(ACOES_EDITOR).join(', ')}. Nada foi enviado.`);
    if (acao === 'editar' && !String(input.texto ?? '').trim()) throw new Error('acao editar precisa de "texto". Nada foi enviado.');
    if (acao === 'cor' && !/^#[0-9a-f]{6}$/i.test(String(input.cor ?? '').trim())) throw new Error('acao cor precisa de "cor" em hex de 6 digitos (ex. #2255DD). Nada foi enviado.');
  }
  // Ao editar, a imagem nova entra na GRADE do projeto (o id velho deixa de abrir no editor): guarda os ids da
  // grade antes para achar a nova depois (aferido 08/12/2026).
  let gradeAntes = null;
  if (regiao) {
    const u0 = await abrirProjeto(ctx, input);
    await ctx.tool('browser_navigate', { url: `${ctx.base}/project/${u0}` });
    gradeAntes = new Set(((await ctx.ate(`var g=(function(){${LISTAR_GRADE}})(); return g.length ? g : null;`, 20_000, 500)) || []).map((g) => g.id));
  }
  const uuid = await abrirProjeto(ctx, input, `/edit/${id}`);
  // Editor pronto: botao "Baixar midia" e a barra de ferramentas.
  if (!(await ctx.ate(`${VIS_P} var b=document.querySelector('[aria-label="Baixar mídia"]'); return !!(b&&vis(b));`, 30_000, 500))) {
    throw new Error('o editor de imagem nao abriu (sem botao "Baixar midia"); nada foi enviado');
  }
  // "Selecionar" ja vem ligado (aria-pressed=true); se nao, liga.
  if (await ctx.js(`var b=document.querySelector('button[aria-label="Selecionar"]'); return !!b && b.getAttribute('aria-pressed')!=='true';`)) {
    await ctx.tool('browser_click', { ariaLabel: 'Selecionar', exato: true });
    await esperar(800);
  }
  // As regioes chegam por uma chamada de detecao ao abrir: espera aparecerem (ou conclui que nao ha).
  const lidas = await ctx.ate(`${REGIOES_JS} return r.length?r:null;`, 20_000, 500) || [];
  // Rotulos repetidos (ex.: tres "Window") ganham ref "Window#1", "Window#2"...; o indice conta na ordem da tela.
  const vistos = {};
  const regioes = lidas.map((r) => {
    const k = r.rotulo.toLowerCase();
    vistos[k] = (vistos[k] || 0) + 1;
    return { ...r, n: vistos[k] };
  }).map((r, _, todas) => ({ ...r, ref: todas.filter((o) => o.rotulo.toLowerCase() === r.rotulo.toLowerCase()).length > 1 ? `${r.rotulo}#${r.n}` : r.rotulo }));
  if (!regiao) return { projeto: uuid, id, regioes: regioes.map((r) => ({ ref: r.ref, rotulo: r.rotulo, caixa: r.caixa })), dica: 'passe regiao = ref (rotulo; se repetido, "Rotulo#N") e acao; caixa = [ymin,xmin,ymax,xmax] em milesimos' };
  const alvo = regioes.find((r) => r.ref.toLowerCase() === regiao.toLowerCase()) || regioes.find((r) => r.rotulo.toLowerCase() === regiao.toLowerCase());
  if (!alvo) throw new Error(`regiao "${regiao}" nao existe nesta imagem. Regioes: ${regioes.map((r) => r.ref).join(', ') || '(nenhuma detectada)'}. Nada foi enviado.`);
  const rotulo = alvo.rotulo;
  const histAntes = new Set((await ctx.js(HIST_IDS)) || []);

  let antesCred = null;
  try { antesCred = (await rpcFlow(ctx, 'nzlxg', []))?.[0] ?? null; } catch { /* saldo e so informativo */ }

  // Regiao por JS (.click() no segment-box: o clique real cairia na regiao sobreposta). Depois so cliques reais por no.
  const SEL = `Array.from(document.querySelectorAll('button.segment-box')).filter(function(b){return b.getAttribute('aria-label')===${JSON.stringify(rotulo)};})[${alvo.n - 1}]`;
  const selecionou = async () => {
    await ctx.js(`var b=${SEL}; if(b) b.click(); return 1;`);
    return ctx.ate(`var b=${SEL}; return !!b && /is-selected/.test(b.className) && document.querySelectorAll('button.mode-pill').length>0;`, 6000, 300);
  };
  if (!(await selecionou())) throw new Error(`nao consegui selecionar a regiao "${rotulo}" (nao apareceram as pilulas de acao). Nada foi enviado.`);
  await esperar(500);

  const pilula = ACOES_EDITOR[acao];
  const clicouPilula = await clicarMarcado(ctx, `var e=Array.from(document.querySelectorAll('button.mode-pill')).find(function(b){return b.getAttribute('aria-label')===${JSON.stringify(pilula)}&&vis(b);});`, 'ponte-pilula', 6000);
  if (!clicouPilula) throw new Error(`a pilula "${pilula}" nao apareceu para a regiao "${rotulo}". Nada foi enviado.`);

  const concluido = async () => {
    if (!(await clicarMarcado(ctx, `var e=Array.from(document.querySelectorAll('button')).find(function(b){return vis(b)&&(b.innerText||'').trim().slice(-9)==='Concluído';});`, 'ponte-concluido', 6000))) {
      throw new Error('botao "Concluido" nao apareceu. Nada foi enviado.');
    }
  };
  const BARRA = `var e=Array.from(document.querySelectorAll('[contenteditable=true]')).find(function(e){return vis(e)&&/^Descreva/.test(e.getAttribute('aria-label')||'');});`;
  // Mudancas empilhadas (cor/editar/remover) so saem com Enter no campo da barra.
  let custoLido = null;
  const implementar = async () => {
    const vaiImplementar = await ctx.ate(`${VIS_P} var b=document.querySelector('button.submit-label-button'); return (b&&vis(b))?(b.innerText||'').replace(/\\s+/g,' ').trim():null;`, 6000, 300);
    if (!vaiImplementar) throw new Error('a mudanca nao ficou empilhada (nao vi "Implementar N mudanca"). Nada foi enviado.');
    // Depois do Concluido o popover some e a barra de baixo volta a ser "O que voce quer mudar?" (aferido 08/12/2026).
    // Confere o custo no painel de configuracao da barra (so envia se for 0 credito).
    if (await clicarMarcado(ctx, `var e=Array.from(document.querySelectorAll('[aria-label="Gatilho de configurações"]')).find(vis);`, 'ponte-chip-cfg', 3000)) {
      const rot = await ctx.ate(`var t=document.body.innerText.replace(/\\s+/g,' '); var m=/A geração vai usar ([0-9.,]+) crédito/.exec(t); return m?m[1]:null;`, 4000, 300);
      await ctx.tool('browser_press_key', { key: 'Escape' }, false);
      await esperar(500);
      if (rot !== null && rot !== '0') throw new Error(`o painel diz que a edicao vai usar ${rot} credito(s); nao enviei (so envio com custo 0).`);
      custoLido = rot;
    }
    const campo = await ctx.js(`${VIS_P} var e=Array.from(document.querySelectorAll('[contenteditable=true]')).find(function(e){return vis(e)&&/^O que/.test(e.getAttribute('aria-label')||'');});
      if(!e) return null; var r=e.getBoundingClientRect(); return {x:Math.round(r.x+r.width-40), y:Math.round(r.y+r.height/2)};`);
    if (!campo) throw new Error('campo da barra ("O que voce quer mudar?") nao achado para implementar. Nada foi enviado.');
    await ctx.tool('browser_click', { x: campo.x, y: campo.y });
    await ctx.tool('browser_press_key', { key: 'Enter' });
    return vaiImplementar;
  };

  let implementou = null;
  if (acao === 'extrair' || acao === 'remover_fundo') {
    const modo = acao === 'extrair' ? 'Extrair NB3' : 'Remover plano de fundo NB3';
    if (!(await clicarMarcado(ctx, `var e=Array.from(document.querySelectorAll('.extract-panel button')).find(function(b){return (b.innerText||'').replace(/\\s+/g,' ').trim().slice(-${modo.length})===${JSON.stringify(modo)}&&vis(b);});`, 'ponte-modo', 6000))) {
      throw new Error(`botao "${modo}" nao apareceu no painel Extrair. Nada foi enviado.`);
    }
    if (!(await ctx.ate(`var e=Array.from(document.querySelectorAll('.extract-panel button')).find(function(b){return (b.innerText||'').replace(/\\s+/g,' ').trim().slice(-${modo.length})===${JSON.stringify(modo)};}); return !!e&&e.getAttribute('aria-pressed')==='true';`, 3000, 250))) {
      throw new Error(`o modo "${modo}" nao ficou marcado. Nada foi enviado.`);
    }
    await concluido(); // este Concluido ja envia
  } else if (acao === 'cor') {
    const hex = String(input.cor).trim().toUpperCase();
    const ok = await ctx.ate(`var e=document.querySelector('input.hex-input[aria-label="Cor hexadecimal"]'); if(!e) return null;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e, ${JSON.stringify(hex)});
      e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return e.value.toUpperCase()===${JSON.stringify(hex)}?true:null;`, 6000, 300);
    if (!ok) throw new Error('nao consegui escrever a cor no campo hexadecimal. Nada foi enviado.');
    await esperar(400);
    await concluido(); // empilha
    implementou = await implementar();
  } else if (acao === 'editar') {
    const campo = await ctx.ate(`${VIS_P} ${BARRA} if(!e) return null; var r=e.getBoundingClientRect(); return {x:Math.round(r.x+Math.min(40,r.width/2)), y:Math.round(r.y+r.height/2)};`, 6000, 300);
    if (!campo) throw new Error('campo "Descreva as mudancas" nao apareceu. Nada foi enviado.');
    await ctx.tool('browser_click', { x: campo.x, y: campo.y });
    await ctx.tool('browser_type', { text: String(input.texto), modo: 'teclado', delay_ms: 8 });
    const ficou = await ctx.js(`${VIS_P} ${BARRA} return e?(e.innerText||'').replace(/\\s+/g,' ').trim():null;`);
    if (ficou !== String(input.texto).replace(/\s+/g, ' ').trim()) throw new Error(`o texto nao ficou igual no campo (ficou: "${String(ficou).slice(0, 120)}"). Nada foi enviado.`);
    // A seta "Iniciar geracao" do popover da regiao so EMPILHA a mudanca (chip "Cat: <texto>"); o Enter no campo
    // da regiao nao faz nada (aferido 08/12/2026). Quem envia e o Enter da barra, em implementar().
    if (!(await clicarMarcado(ctx, `var e=Array.from(document.querySelectorAll('button')).find(function(b){return vis(b)&&b.getAttribute('aria-label')==='Iniciar geração';});`, 'ponte-iniciar', 4000))) {
      throw new Error('botao "Iniciar geracao" do popover nao apareceu. Nada foi enviado.');
    }
    await esperar(800);
    implementou = await implementar();
  } else if (acao === 'remover') {
    // Lixeira da regiao: a pilula empilha a remocao (como cor); o Enter da barra implementa. Ver ESTADO.md: teste de 08/12/2026.
    await esperar(500);
    if (await ctx.js(`${VIS_P} var b=Array.from(document.querySelectorAll('button')).find(function(b){return vis(b)&&(b.innerText||'').trim().slice(-9)==='Concluído';}); return !!b;`)) await concluido();
    if (await ctx.js(`${VIS_P} var b=document.querySelector('button.submit-label-button'); return !!(b&&vis(b));`)) implementou = await implementar();
  }

  // O editor fica em branco enquanto a edicao roda e a pagina nao se atualiza sozinha (aferido 08/12/2026).
  // Extrair e remover fundo viram bloco NOVO na grade; cor/editar entram como versao na pilha da propria
  // imagem (historico do editor). Recarrega as duas telas, uma de cada vez, ate aparecer um id novo.
  await esperar(6000);
  const fim = Date.now() + (Number(input.espera_s) || 180) * 1000;
  let novos = []; let onde = null;
  for (let volta = 0; Date.now() < fim && !novos.length; volta++) {
    await ctx.tool('browser_navigate', { url: `${ctx.base}/project/${uuid}` });
    await esperar(2500);
    novos = ((await ctx.js(LISTAR_GRADE)) || []).map((x) => x.id).filter((v) => !gradeAntes.has(v));
    if (novos.length) { onde = 'grade'; break; }
    await ctx.tool('browser_navigate', { url: `${ctx.base}/project/${uuid}/edit/${id}` });
    await esperar(4500);
    novos = ((await ctx.js(HIST_IDS)) || []).filter((v) => !histAntes.has(v)).reverse();
    if (novos.length) { onde = 'historico'; break; }
    await esperar(3000);
  }
  const resposta = { projeto: uuid, id_origem: id, regiao: alvo.ref, acao, ...(implementou ? { implementou } : {}), ...(custoLido !== null ? { custo_no_painel: `${custoLido} creditos` } : {}), terminou: novos.length > 0, ...(onde ? { onde_apareceu: onde } : {}) };
  if (!novos.length) return { ...resposta, aviso: 'nenhuma versao nova apareceu no tempo: confira a tela (a edicao pode ter falhado ou demorar mais; use espera_s maior).' };
  const idNovo = novos[0]; // grade: mais recente primeiro; historico: invertido acima, o mais novo primeiro
  let depoisCred = null;
  try { depoisCred = (await rpcFlow(ctx, 'nzlxg', []))?.[0] ?? null; } catch { /* informativo */ }
  let info = null;
  try {
    const d = await rpcFlow(ctx, 'as29s', [idNovo]);
    info = { tipo: acharString(d, (s) => /^image[/][a-z0-9.+-]+$/i.test(s)) };
  } catch { /* informativo */ }
  const out = { ...resposta, id_novo: idNovo, ...(novos.length > 1 ? { ids_novos: novos } : {}), ...(info?.tipo ? { tipo: info.tipo } : {}),
    creditos_antes: antesCred, creditos_depois: depoisCred };
  if (input.baixar) {
    // Pela rota interna: versao nova de pilha nem sempre abre sozinha no editor, e a rota nao depende da janela.
    const pasta = input.pasta || join(homedir(), 'Downloads', 'flow');
    for (let t = 1; t <= 3 && !out.baixado?.ok; t++) {
      try { out.baixado = await baixarImagem(ctx, idNovo, pasta, '2K', undefined, 'rota'); } catch (err) {
        out.baixado = { ok: false, erro: String(err.message || err).slice(0, 300) };
        await esperar(5000);
      }
    }
  }
  return out;
}

/** Descobre o prefixo /u/N: da conta pedida, da URL do projeto, ou da aba que ja esta no Flow. */
async function prefixoConta(ctx, input) {
  const conta = String(input.conta ?? '').trim().replace(/^u\//, '');
  if (/^\d+$/.test(conta)) return `/u/${conta}`;
  const doProjeto = String(input.projeto ?? '').match(/flow\.google\.com(\/u\/\d+)\//)?.[1];
  if (!conta && doProjeto) return doProjeto;
  if (conta.includes('@')) {
    // O site redireciona ?authuser=<e-mail> para o /u/N certo (mesmo truque do AI Studio).
    try { await ctx.tool('browser_navigate', { url: `https://flow.google.com/?authuser=${encodeURIComponent(conta)}`, timeout_ms: 45_000 }); } catch { /* confere abaixo */ }
    const u = await ctx.ate(`var m=location.href.match(/flow[.]google[.]com(\\/u\\/\\d+)(\\/|$)/); return m?m[1]:null;`, 20_000, 500);
    if (!u) throw new Error(`o Flow nao abriu numa conta /u/N para ${conta} (essa conta esta logada neste Chrome?)`);
    return u;
  }
  const atual = await ctx.js('return location.href;');
  const daAba = String(atual).match(/flow\.google\.com(\/u\/\d+)(\/|$)/)?.[1];
  if (daAba) return daAba;
  throw new Error('sem conta: passe "conta" (numero do /u/N ou e-mail) ou "projeto" com a URL do Flow');
}

// 08/12/2026: saldo pela rota nzlxg (mapa flow-nb3.md 3.3): o primeiro numero da resposta e o saldo atual.
async function saldo(input, ctx) {
  const prefixo = await prefixoConta(ctx, input);
  const atual = String(await ctx.js('return location.href;'));
  if (!atual.startsWith(`https://flow.google.com${prefixo}/`)) {
    await ctx.tool('browser_navigate', { url: `https://flow.google.com${prefixo}/` });
  }
  const pronto = await ctx.ate(`return !!(window.WIZ_global_data && window.WIZ_global_data.SNlM0e);`, 20_000, 500);
  if (!pronto) throw new Error('a pagina do Flow nao carregou os tokens (logado?)');
  const dados = await rpcFlow(ctx, 'nzlxg', []);
  const creditos = Array.isArray(dados) ? dados[0] : null;
  if (typeof creditos !== 'number') throw new Error(`resposta inesperada da rota de saldo: ${JSON.stringify(dados).slice(0, 200)}`);
  const conta = await ctx.js(`var c=null; Array.from(document.querySelectorAll('[aria-label]')).some(function(e){var m=/[(]([^()\\s]+@[^()\\s]+)[)]/.exec(e.getAttribute('aria-label')||''); if(m){c=m[1];} return !!m;}); return c;`);
  return { conta: conta || prefixo, creditos, prefixo };
}

export async function executarFlow(nome, input, rodarTool, send, uploadPorClique) {
  const ctx = criarContexto(input, rodarTool, send);
  if (nome === 'browser_flow_saldo') return saldo(input, ctx);
  if (nome === 'browser_flow_editar') return editar(input, ctx);
  if (nome === 'browser_flow_baixar') return baixar(input, ctx);
  if (nome === 'browser_flow_subir') return subir(input, ctx, uploadPorClique, rodarTool);
  if (nome === 'browser_flow_gerar') return gerar(input, ctx);
  if (nome === 'browser_flow_esperar') return esperarGeracao(input, ctx);
  if (nome === 'browser_flow_incluir') { await abrirProjeto(ctx, input); return incluir(input, ctx); }
  throw new Error(`tool do flow desconhecida: ${nome}`);
}
