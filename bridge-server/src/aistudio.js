/**
 * Google AI Studio (aistudio.google.com) PELA TELA, em uma chamada (09/11/2026,
 * pedido do usuario). Mesmo molde do flow.js: cada tool junta o que custava
 * dezenas de chamadas, passando pelas MESMAS tools da ponte (rodarTool: freio,
 * aba explicita). Clique e digitacao reais. NAO chama a API interna do site e
 * nao toca no BotGuard: o estudo apis-internas\ai-studio.md so serviu para
 * mapear a tela.
 *
 * Mapa da tela aferido em 09/11/2026 (conta PRO, viewport 1280x800):
 * - prompt novo: /app/u/0/prompts/new_chat?model=<id>; o cartao
 *   button.model-selector-card mostra o id do modelo carregado;
 * - campo: textarea[aria-label="Enter a prompt"] (digitar com modo teclado);
 *   botao "Run" (texto "Run Ctrl keyboard_return"); enquanto gera vira "Stop";
 * - painel Run settings: mat-select[aria-label=...] "Aspect ratio",
 *   "Resolution" (imagem) / "Video Resolution" (Omni), "Thinking Level";
 *   Omni: input[aria-label="Video duration in seconds"] (spinbutton);
 *   as opcoes abrem em [role=option] e podem ficar abaixo da dobra (scroll);
 * - conversa: ms-chat-turn; o turno do modelo e .chat-turn-container.model.
 *   O turno de raciocinio tem ms-thought-chunk (tambem traz uma imagem
 *   rascunho: NAO e o resultado). Resultado: ms-image-chunk img.loaded-image
 *   (src blob:), texto em ms-text-chunk;
 * - depois da 1a resposta o site grava o prompt na biblioteca do usuario
 *   (comportamento do site; a tool nao apaga nada).
 */
/*
 * 05/12/2026 (pedido do usuario): conta, System instruction salva, ferramentas e continuar.
 * - conta: e-mail (vai como ?authuser=<e-mail>, o site redireciona para o /u/N certo) ou o N
 *   do /u/N. Sem o parametro: arquivo "aistudio-conta" na pasta de config da ponte (o e-mail
 *   da conta PRO fica fora do codigo, que tem copia publica), senao /u/0. A conta e LIDA na
 *   tela (botao "Conta do Google: ... (<e-mail>)") e conferida antes de enviar.
 * - instrucao: o site guarda as System instructions no localStorage
 *   ("aistudio_all_system_instructions" = [{title, text}]); sem titulo aparecem como
 *   "Untitled" e nao da para escolher. Escolhe pelo painel (cartao .system-instructions-card
 *   abre um mat-dialog com um mat-select) e confere o texto no textarea.
 * - ferramentas: button[role=switch] do painel, pelo aria-label (ver FERRAMENTAS).
 * - continuar: usa a conversa aberta na aba; so os turnos depois do envio contam (turno_base).
 */
/*
 * 08/12/2026 (Nano Banana 3, mapa apis-internas\aistudio-nb3.md): modelo gemini-nano-banana-3 (resolucao ate 8K,
 * proporcoes 4:1, 1:4, 8:1, 1:8, radios Background e Output format = parametros fundo e saida). Transparente sai
 * PNG RGBA; auto e opaco saem JPEG. O download pelo botao "Download" falha no NB3 (a ponte cancela): le-se o blob
 * do <img> dentro da pagina, em fatias de 8 M caracteres de base64 (18 M derrubou a conexao do MCP; nenhuma
 * resposta isolada passa de ~12 M). Espera: nunca por wait_for_text "Stop" (casa "Add stop sequence" do painel):
 * o botao "Stop" e lido por JS (/(^|\s)Stop$/) e o resultado e o ms-image-chunk do turno sem ms-thought-chunk.
 */
import { existsSync, mkdirSync, writeFileSync, readFileSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { criarContexto } from './flow.js';
import { uploadPorClique } from './upload-clique.js';
import { CONFIG_DIR } from './token.js';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const PASTA_PADRAO = join(homedir(), 'Downloads', 'ai-studio');
const TETO_PADRAO_S = 300;
// Caracteres de base64 por leitura. 8 milhoes passa (08/12/2026: 6, 10 e 12 M passaram; 18 M derrubou a conexao
// do MCP). Nenhuma resposta isolada pode passar de ~12 M. Multiplo de 4 para decodificar fatia a fatia.
const FATIA = 8_000_000;
const TETO_MAX_S = 600; // teto de espera de um gerar (o 8K transparente com Thinking Medium pode passar de 4 min)
const FUNDOS = { auto: 'Auto', opaco: 'Opaque', transparente: 'Transparent' };
const SAIDAS = { imagens_e_texto: 'Images & text', so_imagens: 'Images only' };
const MODELO_NB3 = 'gemini-nano-banana-3';
const ARQ_CONTA = join(CONFIG_DIR, 'aistudio-conta');
const FERRAMENTAS = {
  busca: 'Grounding with Google Search',
  mapas: 'Grounding with Google Maps',
  codigo: 'Code execution',
  url: 'Browse the url context',
};

function contaPadrao() {
  try { const s = readFileSync(ARQ_CONTA, 'utf8').trim(); if (s) return s; } catch { /* sem arquivo */ }
  return '0';
}

export const AISTUDIO_TOOLS = [
  {
    name: 'browser_aistudio_gerar',
    description:
      'Google AI Studio (Chrome logado), PELA TELA: abre um prompt NOVO com o modelo, ajusta no painel Run settings so '
      + 'o que voce passar (clique real nos selects, conferido por leitura), digita o prompt, clica em Run e, se '
      + 'esperar (padrao), espera o resultado e baixa a midia gerada (imagem ou video) para a pasta. Devolve '
      + '{estado, arquivos[], texto?, conta, turno_base, url_do_prompt}. Modelos: gemini-nano-banana-3 (imagem, o mais novo: 1K a 8K, '
      + 'fundo transparente), gemini-nano-banana-2.1 (imagem), '
      + 'gemini-omni-1.2-flash (video), gemini-3.8-flash e gemini-4-neon (texto); a lista completa da conta sai em '
      + 'browser_aistudio_modelos. Escolhe a conta Google, uma System instruction SALVA pelo titulo (os "bots" do Dr. '
      + 'usuario) ou uma escrita por voce (instrucao_texto), e liga ferramentas (busca no Google, mapas, execucao de '
      + 'codigo, leitura de URL). Com continuar:true manda o prompt na conversa ja aberta na aba (pergunta de seguimento). '
      + 'Usa a cota do usuario: uma geracao por chamada, sem laco. O site grava cada prompt na biblioteca dele. Se um '
      + 'controle nao existir (ex.: duracao_s fora do Omni, instrucao sem esse titulo), falha antes de enviar e nada e gasto.',
    inputSchema: {
      type: 'object',
      properties: {
        modelo: { type: 'string', description: 'Id do modelo, ex. gemini-nano-banana-2.1, gemini-omni-1.2-flash, gemini-3.8-flash, gemini-4-neon. Obrigatorio em prompt novo; com continuar, se vier, so confere.' },
        prompt: { type: 'string', description: 'O que gerar.' },
        conta: { type: 'string', description: 'Conta Google: e-mail (ex. fulano@gmail.com) ou o numero N do /u/N. Padrao: a conta PRO configurada na ponte. A conta e conferida na tela antes de enviar.' },
        instrucao: { type: 'string', description: 'Titulo de uma System instruction SALVA no AI Studio (sem diferenciar maiuscula). Sem titulo ("Untitled") nao da para escolher. Com instrucao_texto, e o titulo com que a instrucao nova e salva. So em prompt novo.' },
        instrucao_texto: { type: 'string', description: 'System instruction escrita por voce (o "bot" do agente). Fica SALVA no AI Studio com o titulo de instrucao (padrao "ponte", reaproveitado a cada chamada) e serve de novo depois com instrucao:"<titulo>". Titulo que ja existe so e sobrescrito se comecar com "ponte": as do usuario nunca sao tocadas. So em prompt novo.' },
        ferramentas: { type: 'array', items: { type: 'string', enum: Object.keys(FERRAMENTAS) }, description: 'Ferramentas a LIGAR no painel: busca (Grounding with Google Search), mapas (Google Maps), codigo (Code execution), url (URL context). As outras ficam como o site deixar.' },
        continuar: { type: 'boolean', description: 'true = manda o prompt na conversa JA ABERTA nesta aba (depois de um gerar), sem abrir prompt novo. Nao aceita conta nem instrucao.' },
        proporcao: { type: 'string', description: 'Aspect ratio do painel: Auto, 1:1, 16:9, 9:16... (imagem e Omni). No gemini-nano-banana-3 tambem 4:1, 1:4, 8:1, 1:8. Padrao: o do site.' },
        resolucao: { type: 'string', description: 'Imagem: 1K, 2K, 4K (o gemini-nano-banana-3 tem tambem 8K, ~67 megapixels: 8192x8192 em 1:1). Omni: 360p, 720p, 1080p, 4k. Padrao: o do site.' },
        fundo: { type: 'string', enum: Object.keys(FUNDOS), description: 'So no gemini-nano-banana-3 (radios Background): auto (o site decide), opaco (sai JPEG) ou transparente (sai PNG RGBA de verdade). Padrao: o do site.' },
        saida: { type: 'string', enum: Object.keys(SAIDAS), description: 'So no gemini-nano-banana-3 (Output format): imagens_e_texto ou so_imagens. Padrao: o do site.' },
        duracao_s: { type: 'number', description: 'Omni: duracao do video em segundos (3 a 15). Padrao: o do site (10).' },
        thinking: { type: 'string', description: 'Thinking Level do painel: Minimal, Low, Medium, High (os que o modelo oferecer; o gemini-nano-banana-3 nao tem Low).' },
        esperar: { type: 'boolean', description: 'Esperar o resultado e baixar. Padrao true. Com false so envia (depois: browser_aistudio_esperar).' },
        espera_s: { type: 'number', description: `Teto da espera, em segundos. Padrao ${TETO_PADRAO_S}.` },
        pasta: { type: 'string', description: `Onde gravar a midia. Padrao ${PASTA_PADRAO}.` },
        anexos: { type: 'array', items: { type: 'string' }, description: 'Arquivos do disco (caminho completo) a anexar ao prompt antes de enviar: imagem ou video de referencia (ex. para o Omni). Pelo menu "Insert images, videos, or files" > "Upload files", sem janela do Windows.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'browser_aistudio_esperar',
    description:
      'Google AI Studio: espera a geracao em andamento terminar SEM mexer na pagina (so le a tela, a cada 1 s, por no '
      + 'maximo 300 s) e responde uma vez: terminou (com o que apareceu), falhou (com o texto do erro) ou '
      + 'ainda_gerando (chame de novo). Use depois de browser_aistudio_gerar com esperar:false, na mesma aba. '
      + 'Opcional baixar:true grava a midia pronta na pasta (unico passo que mexe na pagina, so le o arquivo).',
    inputSchema: {
      type: 'object',
      properties: {
        max_s: { type: 'number', description: `Teto em segundos. Padrao e maximo: ${TETO_PADRAO_S}.` },
        baixar: { type: 'boolean', description: 'Ao terminar, baixar a midia para a pasta. Padrao false.' },
        pasta: { type: 'string', description: `Com baixar:true. Padrao ${PASTA_PADRAO}.` },
        nome: { type: 'string', description: 'Com baixar:true: prefixo do nome dos arquivos. Padrao aistudio.' },
        desde_turno: { type: 'number', description: 'O turno_base que o gerar devolveu: so conta o que veio depois dele (obrigatorio na pratica depois de um gerar com continuar, senao o resultado antigo da conversa conta como pronto).' },
      },
    },
  },
  {
    name: 'browser_aistudio_modelos',
    description:
      'Google AI Studio: lista os modelos que a conta enxerga AGORA no seletor de modelo (id para o "modelo" do '
      + 'browser_aistudio_gerar, nome, e as marcas New e Paid). So le: nao gera nada nem gasta cota. Opcional '
      + 'categoria = aba do seletor (All, Featured, Gemini, Live, Images, Video, Audio, Music, Agents, Gemma).',
    inputSchema: {
      type: 'object',
      properties: {
        conta: { type: 'string', description: 'Conta Google: e-mail ou o numero do /u/N. Padrao: a conta PRO configurada na ponte.' },
        categoria: { type: 'string', description: 'Aba do seletor. Padrao: All.' },
      },
    },
  },
];

/** Le a lista do seletor de modelo (aberto num prompt novo) e fecha o seletor. */
async function listarModelos(input, ctx) {
  const conta = String(input.conta ?? contaPadrao()).trim().replace(/^u\//, '');
  const lida = await abrirPrompt(ctx, 'gemini-3.8-flash', conta);
  const card = await ctx.js(`${XY} var c=document.querySelector('button.model-selector-card'); if(!c||!vis(c)) return null; c.scrollIntoView({block:'nearest'}); return xy(c);`);
  if (!card) throw new Error('o cartao do modelo nao aparece no painel Run settings');
  await ctx.tool('browser_click', { x: card.x, y: card.y });
  const LISTA = `${VIS} var p=Array.from(document.querySelectorAll('mat-dialog-container')).filter(vis).pop(); var c=p&&p.querySelector('.model-options-container');`;
  if (!(await ctx.ate(`${LISTA} return c?1:null;`, 8000, 300))) throw new Error('o seletor de modelo nao abriu');
  await esperar(900); // painel deslizando
  const categoria = String(input.categoria || 'All').trim();
  const chips = await ctx.js(`${LISTA} return Array.from(p.querySelectorAll('ms-button-filter-chip, button.ms-button-filter-chip, .ms-button-filter-chip')).filter(vis).map(function(b){return (b.innerText||'').trim();}).filter(Boolean);`);
  const chip = (chips || []).find((c) => c.toLowerCase() === categoria.toLowerCase());
  if (!chip) { await fecharDialogo(ctx); throw new Error(`categoria "${categoria}" nao existe no seletor. Abas: ${(chips || []).join(', ')}`); }
  // Aba padrao do seletor e "Gemini" (classe ms-button-active). O painel desliza: so clica com duas
  // medidas iguais seguidas e confere a aba ativa (aferido 05/12/2026: o clique cedo nao pegava).
  const ACHA_CHIP = `var b=Array.from(p.querySelectorAll('.ms-button-filter-chip')).filter(vis).find(function(b){return (b.innerText||'').trim()===${JSON.stringify(chip)};});`;
  const ATIVA = `${LISTA} var a=p&&p.querySelector('.ms-button-filter-chip.ms-button-active'); return a?(a.innerText||'').trim():null;`;
  for (let tentativa = 0; tentativa < 3 && (await ctx.js(ATIVA)) !== chip; tentativa++) {
    let alvo = null; let ant = null;
    for (let i = 0; i < 10 && !alvo; i++) {
      await esperar(300);
      const p = await ctx.js(`${XY} ${LISTA} ${ACHA_CHIP} return b?xy(b):null;`);
      if (p && ant && p.x === ant.x && p.y === ant.y) alvo = p;
      ant = p;
    }
    if (alvo) { await ctx.tool('browser_click', { x: alvo.x, y: alvo.y }); await esperar(700); }
  }
  const ativa = await ctx.js(ATIVA);
  if (ativa !== chip) { await fecharDialogo(ctx).catch(() => {}); throw new Error(`nao consegui abrir a aba "${chip}" do seletor (ativa: ${ativa})`); }
  const modelos = await ctx.js(`${LISTA} if(!c) return null; var vistos={};
    return Array.from(c.querySelectorAll('.model-subtitle')).map(function(s){
      var row=s.closest('button')||s.parentElement; var id=(s.innerText||'').trim(); if(!id||vistos[id]) return null; vistos[id]=1;
      var nome=row.querySelector('.model-title-text'); var badges=Array.from(row.querySelectorAll('ms-badge')).map(function(b){return (b.innerText||'').trim().toLowerCase();});
      return {id:id, nome:nome?(nome.innerText||'').trim():'', novo:badges.indexOf('new')>=0, pago:badges.indexOf('paid')>=0};
    }).filter(Boolean);`);
  await fecharDialogo(ctx).catch(() => ctx.tool('browser_press_key', { key: 'Escape' }, false));
  if (!Array.isArray(modelos) || !modelos.length) throw new Error('o seletor abriu, mas nao li nenhum modelo');
  return { conta: lida, categoria: chip, categorias: chips, total: modelos.length, modelos };
}


// ---------- trechos que rodam na pagina ----------

const VIS = `function vis(e){var r=e.getBoundingClientRect();return r.width>0&&r.height>0;}`;
const XY = `${VIS} function xy(e){var r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};}`;
const NORM = `function norm(s){return String(s||'').toLowerCase().replace(/\\s+/g,'').replace(/p$/,'');}`;

/** Turnos da conversa a partir do turno "base" (continuar: o que ja estava na tela nao conta). */
const TURNOS = (base) => `function turnosNovos(){return Array.from(document.querySelectorAll('ms-chat-turn')).slice(${Math.max(0, Number(base) || 0)});}`;

/** Achata os elementos de midia do RESULTADO (fora do turno de raciocinio), na ordem da tela. */
const ACHAR_MIDIAS = (base = 0) => `${TURNOS(base)} function achar(){
  var out=[];
  turnosNovos().forEach(function(t){
    if(!t.querySelector('.chat-turn-container.model')||t.querySelector('ms-thought-chunk')) return;
    t.querySelectorAll('img').forEach(function(i){ if(i.closest('ms-image-chunk')||/loaded-image/.test(i.className)) out.push(i); });
    t.querySelectorAll('video').forEach(function(v){ out.push(v); });
  });
  return out;
}`;

/** Le o estado da tela sem mexer em nada. r.turnos = total de turnos da conversa (todos). */
const LER_TELA_VAR = (base = 0) => `${VIS} ${ACHAR_MIDIAS(base)}
  var stop=Array.from(document.querySelectorAll('button')).some(function(b){return vis(b)&&/(^|\\s)Stop$/.test((b.innerText||'').trim());});
  var turnos=turnosNovos();
  var total=document.querySelectorAll('ms-chat-turn').length;
  var texto=[];
  turnos.forEach(function(t){
    if(!t.querySelector('.chat-turn-container.model')||t.querySelector('ms-thought-chunk')) return;
    t.querySelectorAll('ms-text-chunk').forEach(function(c){ var s=(c.innerText||'').trim(); if(s) texto.push(s); });
  });
  var midias=achar().map(function(e){
    if(e.tagName==='IMG') return {tipo:'imagem',src:e.currentSrc||e.src,w:e.naturalWidth,h:e.naturalHeight,pronta:e.complete&&e.naturalWidth>0};
    var s=e.currentSrc||e.src||((e.querySelector('source')||{}).src)||'';
    return {tipo:'video',src:s,w:e.videoWidth,h:e.videoHeight,dur:isFinite(e.duration)?Math.round(e.duration*100)/100:null,pronta:!!s&&e.readyState>=1};
  });
  var RUIM=/error|fail|quota|exhaust|block|unable|could not|couldn.t|try again|limit|safety|polic|denied|permission|exceed|unavailable|overloaded|went wrong/i;
  var falha=null;
  Array.from(document.querySelectorAll('mat-snack-bar-container,simple-snack-bar,[role=alert],ms-chat-turn [class*="error"],ms-error-message')).forEach(function(e){
    if(falha||!vis(e)) return; var s=(e.innerText||'').replace(/\\s+/g,' ').trim(); if(s&&RUIM.test(s)) falha=s.slice(0,400);
  });
  var dialogo=null;
  Array.from(document.querySelectorAll('mat-dialog-container,[role=dialog],[role=alertdialog]')).forEach(function(e){ if(!dialogo&&vis(e)) dialogo=(e.innerText||'').replace(/\\s+/g,' ').trim().slice(0,300); });
  var r={gerando:stop, turnos:total, midias:midias, texto:texto.join('\\n\\n'), falha:falha, dialogo:dialogo, url:location.href};`;
const LER_TELA = (base = 0) => `${LER_TELA_VAR(base)} return r;`;

async function lerTela(ctx, base = 0) {
  const r = await ctx.js(LER_TELA(base));
  if (!r || typeof r !== 'object') throw new Error(`nao consegui ler a tela do AI Studio (${String(r).slice(0, 120)})`);
  return r;
}

/** JS assincrono na pagina (fetch/FileReader). Devolve o valor ja decodificado. */
async function jsAsync(ctx, corpo, timeout_ms = 55_000) {
  const r = await ctx.tool('browser_javascript', {
    codigo: `(async function(){ ${corpo} })().then(function(v){return JSON.stringify(v);}, function(e){return JSON.stringify({erro:String(e&&e.message||e)});})`,
    so_valor: true, max_chars: 100_000, timeout_ms,
  });
  try { return JSON.parse(r.texto); } catch { return r.texto; }
}

// ---------- ajustes do painel ----------

async function abrirSeletor(ctx, rotulos, nomeParam) {
  const achar = `${XY} var rot=${JSON.stringify(rotulos)};
    var e=Array.from(document.querySelectorAll('mat-select')).find(function(e){return rot.indexOf(e.getAttribute('aria-label'))>=0&&vis(e);});
    if(!e) return {falta:true, tem:Array.from(document.querySelectorAll('mat-select,input[aria-label]')).filter(vis).map(function(e){return e.getAttribute('aria-label');})};
    e.scrollIntoView({block:'nearest'}); var p=xy(e); p.atual=(e.innerText||'').trim(); p.rotulo=e.getAttribute('aria-label'); return p;`;
  let p = await ctx.js(achar);
  if (p && p.falta) {
    // Painel Run settings recolhido? Abre uma vez e tenta de novo.
    const abre = await ctx.js(`${XY} var b=Array.from(document.querySelectorAll('button')).find(function(b){return vis(b)&&/run settings/i.test(b.getAttribute('aria-label')||'')&&!/^close/i.test(b.getAttribute('aria-label')||'');}); return b?xy(b):null;`);
    if (abre) { await ctx.tool('browser_click', { x: abre.x, y: abre.y }); await esperar(800); p = await ctx.js(achar); }
  }
  if (!p || p.falta) {
    throw new Error(`o painel Run settings nao tem o controle "${nomeParam}" (${rotulos.join(' / ')}) neste modelo. Controles vistos: ${(p?.tem || []).join(', ') || '(nenhum)'}. Nada foi enviado.`);
  }
  return p;
}

async function escolherSelect(ctx, rotulos, valor, nomeParam) {
  const alvo = String(valor).trim();
  const sel = await abrirSeletor(ctx, rotulos, nomeParam);
  const casa = (txt) => { const a = txt.toLowerCase().replace(/\s+/g, ''); const b = alvo.toLowerCase().replace(/\s+/g, ''); return a === b || a === `${b}p`; };
  if (casa(sel.atual)) return sel.atual; // ja esta
  await ctx.tool('browser_click', { x: sel.x, y: sel.y });
  const lista = await ctx.ate(`${VIS} var o=Array.from(document.querySelectorAll('[role=option]')).filter(vis).map(function(o){return (o.innerText||'').trim();}); return o.length?o:null;`, 4000, 250);
  if (!lista) throw new Error(`cliquei em "${nomeParam}" mas a lista de opcoes nao abriu. Nada foi enviado.`);
  const exato = lista.find(casa);
  if (!exato) {
    await ctx.tool('browser_press_key', { key: 'Escape' }, false);
    throw new Error(`"${valor}" nao e opcao de ${nomeParam} neste modelo. Opcoes: ${lista.join(', ')}. Nada foi enviado.`);
  }
  // A opcao pode estar abaixo da dobra: rola a lista e MEDE de novo na hora do clique.
  await ctx.js(`${VIS} var o=Array.from(document.querySelectorAll('[role=option]')).filter(vis).find(function(o){return (o.innerText||'').trim()===${JSON.stringify(exato)};}); if(o) o.scrollIntoView({block:'nearest'}); return 1;`);
  await esperar(200);
  const opc = await ctx.js(`${XY} var o=Array.from(document.querySelectorAll('[role=option]')).filter(vis).find(function(o){return (o.innerText||'').trim()===${JSON.stringify(exato)};}); return o?xy(o):null;`);
  if (!opc) throw new Error(`a opcao "${exato}" de ${nomeParam} sumiu antes do clique. Nada foi enviado.`);
  await ctx.tool('browser_click', { x: opc.x, y: opc.y });
  const leu = await ctx.ate(`var e=Array.from(document.querySelectorAll('mat-select')).find(function(e){return e.getAttribute('aria-label')===${JSON.stringify(sel.rotulo)};});
    var t=e?(e.innerText||'').trim():''; return t===${JSON.stringify(exato)}?t:null;`, 3000, 250);
  if (!leu) throw new Error(`escolhi "${exato}" em ${nomeParam}, mas a tela nao mostra esse valor. Nada foi enviado.`);
  return leu;
}

/**
 * Radios do painel (NB3, 08/12/2026): "Background" = radiogroup[aria-label="Background"] com role=radio
 * (Auto / Opaque / Transparent); "Output format" = dois role=radio ("Images & text" / "Images only"), sem grupo
 * com nome. Marca o radio com aria-label proprio, clica pelo no e confere aria-checked. Falha ANTES do Run.
 */
async function escolherRadio(ctx, nomeParam, texto, grupo) {
  const marca = `ponte-radio-${nomeParam}`;
  const RAIZ = grupo ? `document.querySelector('[role=radiogroup][aria-label="${grupo}"]')` : 'document';
  const ACHAR = `${XY} var raiz=${RAIZ}; var rs=raiz?Array.from(raiz.querySelectorAll('[role=radio],[aria-label=${marca}]')).filter(vis):[];
    var alvo=${JSON.stringify(texto)}; function t(e){return (e.innerText||'').replace(/\\s+/g,' ').trim();}
    var e=rs.find(function(e){var x=t(e); return x===alvo||x.slice(-(alvo.length+1))===' '+alvo;});`;
  const abrePainel = async () => {
    const abre = await ctx.js(`${XY} var b=Array.from(document.querySelectorAll('button')).find(function(b){return vis(b)&&/run settings/i.test(b.getAttribute('aria-label')||'')&&!/^close/i.test(b.getAttribute('aria-label')||'');}); return b?xy(b):null;`);
    if (abre) { await ctx.tool('browser_click', { x: abre.x, y: abre.y }); await esperar(800); }
  };
  let ok = await ctx.ate(`${ACHAR} if(!e) return null; e.scrollIntoView({block:'nearest'}); return {marcado:e.getAttribute('aria-checked')==='true'};`, 2500, 300);
  if (!ok) { await abrePainel(); ok = await ctx.ate(`${ACHAR} if(!e) return null; e.scrollIntoView({block:'nearest'}); return {marcado:e.getAttribute('aria-checked')==='true'};`, 4000, 300); }
  if (!ok) {
    const vistos = await ctx.js(`${VIS} return Array.from(document.querySelectorAll('[role=radio]')).filter(vis).map(function(e){return (e.innerText||'').replace(/\\s+/g,' ').trim();});`);
    throw new Error(`o painel Run settings nao tem a opcao "${texto}" de ${nomeParam} neste modelo (so o gemini-nano-banana-3 tem). Opcoes vistas: ${(vistos || []).join(' | ') || '(nenhuma)'}. Nada foi enviado.`);
  }
  if (ok.marcado) return texto;
  await ctx.js(`${ACHAR} if(!e) return null; e.setAttribute('aria-label','${marca}'); return 1;`);
  await ctx.tool('browser_click', { ariaLabel: marca, exato: true });
  const leu = await ctx.ate(`var e=document.querySelector('[aria-label=${marca}]'); return e&&e.getAttribute('aria-checked')==='true'?true:null;`, 3000, 250);
  if (!leu) throw new Error(`cliquei em "${texto}" (${nomeParam}), mas o radio nao ficou marcado. Nada foi enviado.`);
  return texto;
}

async function ajustarDuracao(ctx, segundos) {
  const alvo = String(Math.round(Number(segundos)));
  // O controle deslizante tem um input type=range com o MESMO aria-label: pegar o campo de texto.
  const SEL = 'input[aria-label="Video duration in seconds"]:not([type=range])';
  const campo = await ctx.js(`${XY} var e=document.querySelector('${SEL}'); if(!e||!vis(e)) return null; e.scrollIntoView({block:'nearest'}); return xy(e);`);
  if (!campo) throw new Error('o painel nao tem "Video duration in seconds" neste modelo (duracao_s so vale no Omni). Nada foi enviado.');
  await ctx.tool('browser_click', { x: campo.x, y: campo.y });
  await ctx.tool('browser_press_key', { key: 'a', modifiers: ['Control'] });
  await ctx.tool('browser_type', { text: alvo, modo: 'teclado', delay_ms: 30 });
  await ctx.tool('browser_press_key', { key: 'Tab' });
  const leu = await ctx.ate(`var e=document.querySelector('${SEL}'); return e&&e.value===${JSON.stringify(alvo)}?e.value:null;`, 3000, 250);
  if (!leu) {
    const v = await ctx.js(`var e=document.querySelector('${SEL}'); return e?e.value:null;`);
    throw new Error(`pedi ${alvo} s de duracao mas o campo ficou em "${v}" (o Omni aceita 3 a 15). Nada foi enviado.`);
  }
  return Number(leu);
}

// ---------- gerar ----------

const LER_PRONTO = `${VIS} var t=document.querySelector('textarea[aria-label="Enter a prompt"]'); var c=document.querySelector('.model-selector-card');
    var conta=null; Array.from(document.querySelectorAll('[aria-label]')).some(function(e){var m=/^Conta do Google:.*\\(([^()\\s]+@[^()\\s]+)\\)/.exec(e.getAttribute('aria-label')||''); if(m) conta=m[1]; return !!m;});
    return (t&&vis(t)&&c)?{modelo:(c.innerText||'').replace(/\\s+/g,' ').trim(), conta:conta, url:location.href}:null;`;

function urlNovoPrompt(modelo, conta) {
  const m = `model=${encodeURIComponent(modelo)}`;
  if (/^\d+$/.test(conta)) return `https://aistudio.google.com/app/u/${conta}/prompts/new_chat?${m}`;
  return `https://aistudio.google.com/app/prompts/new_chat?${m}&authuser=${encodeURIComponent(conta)}`;
}

async function abrirPrompt(ctx, modelo, conta) {
  // A navegacao no Google as vezes nao "acalma" a rede e o transporte estoura; a pagina
  // carrega mesmo assim. Quem decide e a leitura logo abaixo.
  try { await ctx.tool('browser_navigate', { url: urlNovoPrompt(modelo, conta), timeout_ms: 45_000 }); } catch { /* confere abaixo */ }
  const ok = await ctx.ate(LER_PRONTO, 40_000, 400);
  if (!ok) throw new Error('o campo de prompt do AI Studio nao apareceu (logado em aistudio.google.com com essa conta?). Nada foi enviado.');
  if (!ok.modelo.toLowerCase().includes(modelo.toLowerCase())) {
    throw new Error(`o AI Studio nao carregou o modelo "${modelo}" (a tela mostra "${ok.modelo.slice(0, 80)}"). Nada foi enviado.`);
  }
  if (conta.includes('@') && (ok.conta || '').toLowerCase() !== conta.toLowerCase()) {
    throw new Error(`pedi a conta ${conta}, mas a tela esta na conta ${ok.conta || '(nao li)'} (${ok.url}). Essa conta esta logada neste Chrome? Nada foi enviado.`);
  }
  return ok.conta;
}

/** Continuar: a aba ja tem uma conversa do AI Studio aberta. Devolve {conta, base}. */
async function conferirConversa(ctx, modelo) {
  const ok = await ctx.js(LER_PRONTO);
  if (!ok || !/aistudio\.google\.com\/app\/(u\/\d+\/)?prompts\//.test(ok.url || '')) {
    throw new Error(`continuar precisa de uma conversa do AI Studio aberta nesta aba (a aba esta em ${ok?.url || 'outra pagina'}). Rode um gerar antes, na mesma aba. Nada foi enviado.`);
  }
  if (modelo && !ok.modelo.toLowerCase().includes(modelo.toLowerCase())) {
    throw new Error(`a conversa aberta usa outro modelo ("${ok.modelo.slice(0, 80)}"), nao "${modelo}". Nada foi enviado.`);
  }
  const base = Number(await ctx.js(`return document.querySelectorAll('ms-chat-turn').length;`)) || 0;
  const st = await lerTela(ctx, base);
  if (st.gerando) throw new Error('a conversa ainda esta gerando a resposta anterior (botao Stop na tela). Espere com browser_aistudio_esperar. Nada foi enviado.');
  return { conta: ok.conta, base };
}

/**
 * Fecha o painel PELO BOTAO "Fechar painel": e ele que grava a instrucao no localStorage. O Escape
 * fecha DESCARTANDO a edicao (aferido 05/12/2026), entao so vale como ultimo recurso, quando nao
 * ha nada a gravar (salvar:false). O clique e por JS no proprio botao: nao depende de coordenada
 * (com a janela da ponte encoberta o clique por posicao caia no vazio).
 */
async function fecharDialogo(ctx, { salvar = false } = {}) {
  const aberto = `${VIS} return Array.from(document.querySelectorAll('mat-dialog-container')).some(vis);`;
  for (let i = 0; i < 3 && (await ctx.js(aberto)); i++) {
    const clicou = await ctx.js(`${VIS} var d=Array.from(document.querySelectorAll('mat-dialog-container')).find(vis); if(!d) return false;
      var b=Array.from(d.querySelectorAll('button')).find(function(b){return /^(close|fechar painel|close panel)$/i.test(b.getAttribute('aria-label')||'')||/^close$/i.test((b.innerText||'').trim());});
      if(!b) return false; b.click(); return true;`);
    if (!clicou && !salvar) await ctx.tool('browser_press_key', { key: 'Escape' }, false);
    await esperar(600);
  }
  if (await ctx.js(aberto)) throw new Error('o painel das System instructions nao fechou. Nada foi enviado.');
}

const norm200 = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200);

const LER_SALVAS = `try{return JSON.parse(localStorage.getItem('aistudio_all_system_instructions')||'[]').map(function(i){return {t:String(i.title||''), n:String(i.text||'').length, ini:String(i.text||'').slice(0,400)};});}catch(e){return [];}`;
const NORM_PAGINA = `function nrm(s){return String(s||'').replace(/\\s+/g,' ').trim();}`;
const DIALOGO = `var d=Array.from(document.querySelectorAll('mat-dialog-container')).find(vis);`;

async function lerSalvas(ctx) {
  const lista = await ctx.js(LER_SALVAS);
  return Array.isArray(lista) ? lista : [];
}

/** Abre o painel das System instructions (cartao do Run settings) e espera ele parar de deslizar. */
async function abrirPainelInstrucao(ctx) {
  const card = await ctx.js(`${XY} var b=document.querySelector('button.system-instructions-card'); if(!b||!vis(b)) return null; b.scrollIntoView({block:'nearest'}); return xy(b);`);
  if (!card) throw new Error('o cartao "System instructions" nao aparece no painel Run settings (este modelo aceita instrucao?). Nada foi enviado.');
  await ctx.tool('browser_click', { x: card.x, y: card.y });
  if (!(await ctx.ate(`${XY} ${DIALOGO} var s=d&&d.querySelector('mat-select'); return (s&&vis(s))?1:null;`, 6000, 300))) {
    await fecharDialogo(ctx); throw new Error('o painel das System instructions nao abriu. Nada foi enviado.');
  }
}

/**
 * No painel aberto, escolhe a opcao do seletor cujo texto (espacos normalizados) e "alvoNorm"
 * (sem diferenciar maiuscula). Mira so com duas medidas iguais sobre a opcao certa e confere o
 * seletor depois. Devolve o texto da opcao.
 */
async function escolherOpcaoPainel(ctx, alvoNorm) {
  const alvo = String(alvoNorm).replace(/\s+/g, ' ').trim().toLowerCase();
  const MEDIR_SEL = `${XY} ${DIALOGO} var s=d&&d.querySelector('mat-select'); return (s&&vis(s))?xy(s):null;`;
  const LER_SEL = `${VIS} ${NORM_PAGINA} ${DIALOGO} var s=d&&d.querySelector('mat-select'); return s?nrm(s.innerText):'';`;
  if (String(await ctx.js(LER_SEL)).toLowerCase() === alvo) return alvo; // ja esta
  const LER_OPC = `${VIS} ${NORM_PAGINA} var o=Array.from(document.querySelectorAll('[role=option]')).filter(vis).map(function(o){return nrm(o.innerText);}); return o.length?o:null;`;
  // O painel entra deslizando da direita: so mede e clica depois que ele para.
  let opcoes = null;
  for (let tentativa = 0; tentativa < 2 && !opcoes; tentativa++) {
    await esperar(900);
    const sel = await ctx.js(MEDIR_SEL);
    if (!sel) break;
    await ctx.tool('browser_click', { x: sel.x, y: sel.y });
    opcoes = await ctx.ate(LER_OPC, 3000, 250);
  }
  if (!opcoes) { await fecharDialogo(ctx); throw new Error('a lista de System instructions nao abriu. Nada foi enviado.'); }
  const exato = opcoes.find((o) => o.toLowerCase() === alvo);
  if (!exato) {
    await ctx.tool('browser_press_key', { key: 'Escape' }, false); await fecharDialogo(ctx);
    throw new Error(`"${alvoNorm}" nao aparece na lista do painel (${opcoes.length} opcoes). Nada foi enviado.`);
  }
  const ACHA_OPC = `${NORM_PAGINA} var o=Array.from(document.querySelectorAll('[role=option]')).filter(vis).find(function(o){return nrm(o.innerText)===${JSON.stringify(exato)};});`;
  // A lista rola com animacao: mede so quando o ponto central cai NA opcao certa (elementFromPoint),
  // senao o clique pega a vizinha (aferido 05/12/2026: pegou a de cima).
  await ctx.js(`${VIS} ${ACHA_OPC} if(o) o.scrollIntoView({block:'center'}); return 1;`);
  let opc = null; let ant = null;
  for (let i = 0; i < 12 && !opc; i++) {
    await esperar(300);
    const p = await ctx.js(`${XY} ${ACHA_OPC} if(!o) return null; var p=xy(o); var e=document.elementFromPoint(p.x,p.y); var q=e&&e.closest('[role=option]');
      return (q===o)?p:null;`);
    // Parada = duas medidas seguidas no mesmo ponto, as duas sobre a opcao certa.
    if (p && ant && p.x === ant.x && p.y === ant.y) opc = p;
    ant = p;
  }
  if (!opc) { await ctx.tool('browser_press_key', { key: 'Escape' }, false); await fecharDialogo(ctx); throw new Error(`nao consegui mirar a opcao "${exato}" na lista. Nada foi enviado.`); }
  await ctx.tool('browser_click', { x: opc.x, y: opc.y });
  const mostra = await ctx.ate(`${VIS} ${NORM_PAGINA} ${DIALOGO} var s=d&&d.querySelector('mat-select'); var t=s?nrm(s.innerText):''; return t===${JSON.stringify(exato)}?t:null;`, 3000, 250);
  if (!mostra) { await fecharDialogo(ctx); throw new Error(`cliquei em "${exato}", mas o seletor do painel mostra outra instrucao. Nada foi enviado.`); }
  return exato;
}

const LER_TEXTO_SI = `${VIS} ${DIALOGO}
    var t=(d&&d.querySelector('textarea'))||document.querySelector('textarea[aria-label="System instructions"]');
    var v=t?String(t.value):'';`;

/** Escolhe uma System instruction SALVA pelo titulo e confere o texto carregado. */
async function escolherInstrucao(ctx, titulo) {
  const alvo = String(titulo).trim();
  const salvas = await lerSalvas(ctx);
  const comNome = salvas.map((i) => i.t.trim()).filter(Boolean);
  const achadas = salvas.filter((i) => i.t.trim().toLowerCase() === alvo.toLowerCase());
  if (!achadas.length) {
    throw new Error(`nao ha System instruction salva com o titulo "${alvo}". Com titulo: ${comNome.join(' | ') || '(nenhuma)'}; ${salvas.length - comNome.length} sem titulo ("Untitled", de nome no AI Studio para usar). Para criar uma, passe tambem instrucao_texto. Nada foi enviado.`);
  }
  if (achadas.length > 1) throw new Error(`ha ${achadas.length} System instructions com o titulo "${alvo}": de nomes diferentes no AI Studio. Nada foi enviado.`);
  const salva = achadas[0];
  await abrirPainelInstrucao(ctx);
  const exato = await escolherOpcaoPainel(ctx, salva.t);
  const esperado = norm200(salva.ini);
  await ctx.ate(`${LER_TEXTO_SI} return v.replace(/\\s+/g,' ').trim().slice(0,200)===${JSON.stringify(esperado)}?true:null;`, 4000, 250);
  const carregado = norm200(await ctx.js(`${LER_TEXTO_SI} return v;`));
  await fecharDialogo(ctx);
  if (carregado !== esperado) throw new Error(`escolhi "${exato}", mas o texto da instrucao nao carregou (a tela mostra "${carregado.slice(0, 80)}"). Nada foi enviado.`);
  return { titulo: exato, caracteres: salva.n };
}

/**
 * Preenche um campo DO PAINEL pelo setter nativo + input/change (o mesmo do browser_type rapido),
 * sem mirar por coordenada: com a janela da ponte encoberta o campo cai "fora" e o browser_type
 * recusa (aferido 05/12/2026 no campo Title).
 */
const SETAR_CAMPO = (seletor, valor) => `${VIS} ${DIALOGO} var e=d&&d.querySelector(${JSON.stringify(seletor)}); if(!e) return null;
  e.focus(); var proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,'value').set.call(e, ${JSON.stringify(valor)});
  e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return e.value;`;

/**
 * Instrucao escrita pelo agente (instrucao_texto). Cria com o titulo pedido, ou, se o titulo ja
 * existe, SO sobrescreve quando ele comeca com "ponte" (as do usuario nunca sao tocadas).
 * O site grava no localStorage quando o painel FECHA (aferido 05/12/2026), no fim da lista.
 */
async function escreverInstrucao(ctx, titulo, texto) {
  const alvo = String(titulo).trim();
  const corpo = String(texto).replace(/\r\n/g, '\n');
  if (!corpo.trim()) throw new Error('instrucao_texto vazio. Nada foi enviado.');
  const salvas = await lerSalvas(ctx);
  const achadas = salvas.filter((i) => i.t.trim().toLowerCase() === alvo.toLowerCase());
  if (achadas.length > 1) throw new Error(`ha ${achadas.length} System instructions com o titulo "${alvo}". Use outro titulo. Nada foi enviado.`);
  const existe = achadas.length === 1;
  if (existe && !/^ponte/i.test(alvo)) {
    throw new Error(`ja existe uma System instruction "${alvo}" e eu so sobrescrevo as que comecam com "ponte". Para USAR a salva, passe so instrucao (sem instrucao_texto); para criar outra, use um titulo novo (ex. "ponte - ${alvo}"). Nada foi enviado.`);
  }
  await abrirPainelInstrucao(ctx);
  if (existe) {
    await escolherOpcaoPainel(ctx, achadas[0].t);
  } else {
    await escolherOpcaoPainel(ctx, '+ Create new instruction');
    const tit = await ctx.js(SETAR_CAMPO('input[placeholder="Title"]', alvo));
    if (String(tit ?? '').trim() !== alvo) { await fecharDialogo(ctx); throw new Error(`o titulo nao ficou certo no campo (ficou "${tit}"). Nada foi enviado.`); }
  }
  await ctx.js(SETAR_CAMPO('textarea', corpo));
  const ficou = await ctx.js(`${LER_TEXTO_SI} return v;`);
  if (String(ficou).replace(/\r\n/g, '\n') !== corpo) { await fecharDialogo(ctx); throw new Error(`o texto da instrucao nao ficou igual no campo (${String(ficou).length} de ${corpo.length} caracteres). Nada foi enviado.`); }
  // A pagina registra a edicao com atraso (debounce): fechar logo depois de digitar gravava o texto
  // ANTIGO (aferido 05/12/2026). Espera antes de fechar.
  await esperar(2000);
  await fecharDialogo(ctx, { salvar: true });
  const gravou = await ctx.ate(`try{var a=JSON.parse(localStorage.getItem('aistudio_all_system_instructions')||'[]');}catch(e){return null;}
    var i=a.find(function(i){return String(i.title||'').trim().toLowerCase()===${JSON.stringify(alvo.toLowerCase())};}); return (i&&String(i.text).replace(/\\r\\n/g,'\\n')===${JSON.stringify(corpo)})?true:null;`, 4000, 300);
  if (!gravou) {
    const visto = await ctx.js(`try{var a=JSON.parse(localStorage.getItem('aistudio_all_system_instructions')||'[]');}catch(e){return 'localStorage ilegivel';}
      var i=a.find(function(i){return String(i.title||'').trim().toLowerCase()===${JSON.stringify(alvo.toLowerCase())};});
      return {total:a.length, salvo:i?String(i.text).slice(0,80):null, painel_aberto:!!document.querySelector('mat-dialog-container'), cartao:((document.querySelector('button.system-instructions-card')||{}).innerText||'').replace(/\\s+/g,' ').slice(0,80)};`);
    throw new Error(`escrevi a instrucao "${alvo}", mas o AI Studio nao gravou o texto na lista salva (${JSON.stringify(visto)}). Nada foi enviado.`);
  }
  return { titulo: alvo, caracteres: corpo.length, criada: !existe };
}

/*
 * Ferramentas (05/12/2026): a chave do painel e PREFERENCIA DO USUARIO. Clique real nela grava em
 * localStorage (aiStudioUserPreference.enableSearchAsATool etc.) e vale para todo chat novo, inclusive
 * os que o usuario abre na mao (o teste "busca" deixou a busca ligada por padrao). Clique por JS
 * muda so a tela e NAO grava. Por isso: cada chamada deixa ligadas EXATAMENTE as pedidas (as outras
 * desligadas) e, depois que a geracao comeca, devolve cada chave mexida ao estado anterior.
 */
const ACHA_SWITCH = (rot) => `var s=Array.from(document.querySelectorAll('button[role=switch]')).find(function(b){return b.getAttribute('aria-label')===${JSON.stringify(rot)};});`;

async function lerSwitch(ctx, rot) {
  return ctx.js(`${VIS} ${ACHA_SWITCH(rot)} if(!s) return null; return {on:s.getAttribute('aria-checked')==='true', dis:s.disabled||s.getAttribute('aria-disabled')==='true', vis:vis(s)};`);
}

/** Poe a chave no estado "quer" com clique REAL (semantico pelo aria-label; reserva: coordenada). */
async function alternarSwitch(ctx, rot, quer) {
  const ler = `${ACHA_SWITCH(rot)} return s?(s.getAttribute('aria-checked')==='true'):null;`;
  if ((await ctx.js(ler)) === quer) return true;
  try { await ctx.tool('browser_click', { role: 'switch', ariaLabel: rot, exato: true }); } catch {
    const p = await ctx.js(`${XY} ${ACHA_SWITCH(rot)} if(!s) return null; s.scrollIntoView({block:'nearest'}); return xy(s);`);
    if (p) await ctx.tool('browser_click', { x: p.x, y: p.y }, false);
  }
  return !!(await ctx.ate(`${ACHA_SWITCH(rot)} return (s&&(s.getAttribute('aria-checked')==='true')===${quer})?true:null;`, 3000, 250));
}

async function ajustarFerramentas(ctx, pedidas) {
  const invalidas = pedidas.filter((n) => !FERRAMENTAS[n]);
  if (invalidas.length) throw new Error(`ferramenta(s) desconhecida(s): ${invalidas.join(', ')}. Use: ${Object.keys(FERRAMENTAS).join(', ')}. Nada foi enviado.`);
  // Secao "Tools" recolhida: abre uma vez.
  if (pedidas.length && !(await lerSwitch(ctx, FERRAMENTAS[pedidas[0]]))?.vis) {
    const sec = await ctx.js(`${XY} var b=Array.from(document.querySelectorAll('button,[role=button]')).find(function(b){return vis(b)&&/^tools$/i.test((b.innerText||'').trim().split('\\n')[0].trim());}); return b?xy(b):null;`);
    if (sec) { await ctx.tool('browser_click', { x: sec.x, y: sec.y }); await esperar(700); }
  }
  const mudadas = [];
  try {
    for (const [nome, rot] of Object.entries(FERRAMENTAS)) {
      const quer = pedidas.includes(nome);
      const st = await lerSwitch(ctx, rot);
      if (!st) {
        if (quer) throw new Error(`o painel nao tem a ferramenta "${nome}" (${rot}) neste modelo. Nada foi enviado.`);
        continue; // modelo sem essa chave (ex.: imagem): nada a desligar
      }
      if (st.on === quer) continue;
      if (st.dis) {
        if (quer) throw new Error(`a ferramenta "${nome}" (${rot}) esta desabilitada neste modelo ou junto com outra ja ligada. Nada foi enviado.`);
        continue;
      }
      if (!(await alternarSwitch(ctx, rot, quer))) throw new Error(`cliquei em "${nome}" (${rot}) mas a chave nao ${quer ? 'ligou' : 'desligou'}. Nada foi enviado.`);
      mudadas.push({ rot, antes: st.on });
    }
  } catch (e) {
    await restaurarFerramentas(ctx, mudadas);
    throw e;
  }
  return { ligadas: pedidas.slice(), mudadas };
}

/** Devolve as chaves mexidas ao estado anterior (preferencia do usuario). Nunca lanca. */
async function restaurarFerramentas(ctx, mudadas) {
  const falhas = [];
  for (const m of [...mudadas].reverse()) {
    try { if (!(await alternarSwitch(ctx, m.rot, m.antes))) falhas.push(m.rot); } catch { falhas.push(m.rot); }
  }
  return falhas;
}

/**
 * Digita o prompt tecla a tecla (modo teclado), em pedacos de 40 caracteres, LENDO o campo entre
 * um e outro. A pagina as vezes trava alguns segundos no meio da digitacao (aferido 09/11/2026:
 * pedaco de 5 teclas levando 4 a 9 s, e uma chamada unica estourando 68 s): se um pedaco estoura,
 * espera o campo parar de mudar, relê e continua do que faltou, sem repetir nem perder tecla.
 * Depois de 3 pedacos sem progresso cai no modo rapido (valor + eventos de input) e avisa.
 */
// Anexos (10/11/2026, pedido da sessao Imersos): menu "+" > "Upload files" e o seletor de arquivo
// interceptado pela ponte (sem janela do Windows).
// 05/12/2026 (defeito achado pela sessao Renda Extra): o botao virou "Insert images, videos, audio,
// or files" e a busca pelo nome antigo falhava; agora casa qualquer "Insert ... files". E a espera
// passou a ler a caixa do prompt (ms-prompt-box): cada anexo aparece com o NOME do arquivo e
// "Loading..." enquanto sobe, e troca para "<N> tokens" quando esta pronto (aferido com mp4).
const RE_BOTAO_ANEXAR = /^insert .*files?$/i;
const TETO_ANEXO_MS = 300_000;

async function anexar(ctx, caminhos) {
  const faltam = caminhos.filter((c) => !existsSync(c));
  if (faltam.length) throw new Error(`anexo(s) nao encontrado(s) no disco: ${faltam.join(', ')}. Nada foi enviado.`);
  const nomes = caminhos.map((c) => String(c).split(/[\\/]/).pop());
  const menu = await ctx.js(`${XY} var b=Array.from(document.querySelectorAll('button')).find(function(b){return vis(b)&&${RE_BOTAO_ANEXAR}.test((b.getAttribute('aria-label')||'').trim());}); if(!b) return {falta:true, vistos:Array.from(document.querySelectorAll('ms-prompt-box button[aria-label]')).map(function(b){return b.getAttribute('aria-label');}).slice(0,12)}; b.scrollIntoView({block:'nearest'}); return xy(b);`);
  if (!menu || menu.falta) throw new Error(`botao de anexar ("Insert ... files") nao achado na caixa do prompt. Botoes vistos: ${(menu?.vistos || []).join(' | ') || '(nenhum)'}. Nada foi enviado.`);
  await ctx.tool('browser_click', { x: menu.x, y: menu.y });
  const item = await ctx.ate(`${XY} var e=Array.from(document.querySelectorAll('[role=menuitem],button')).find(function(e){return vis(e)&&/^upload files?$/i.test((e.innerText||'').trim().split('\\n').pop().trim());}); return e?xy(e):null;`, 5000, 300);
  if (!item) { await ctx.tool('browser_press_key', { key: 'Escape' }, false); throw new Error('item "Upload files" do menu nao apareceu. Nada foi enviado.'); }
  await uploadPorClique({ caminhos, x: item.x, y: item.y, ...ctx.aba }, ctx.rodarTool, ctx.send);
  // Espera cada anexo aparecer pelo nome na caixa do prompt e o "Loading..." sumir (video grande demora).
  const LER = `var b=document.querySelector('ms-prompt-box')||document.body; var t=(b.innerText||'').replace(/\\s+/g,' ');
    var nomes=${JSON.stringify(nomes)}; var tok=(t.match(/[\\d.,]+ tokens/g)||[]);
    return {presentes:nomes.filter(function(n){return t.indexOf(n)>=0;}).length, carregando:/Loading\\.\\.\\./.test(t),
      erro:(/(upload failed|failed to upload|not supported|unsupported|too large|could not|error)[^.]{0,80}/i.exec(t)||[null])[0], tokens:tok};`;
  const ini = Date.now();
  let st = null;
  while (Date.now() - ini < TETO_ANEXO_MS) {
    await esperar(1500);
    st = await ctx.js(LER);
    if (st?.erro) throw new Error(`o AI Studio recusou o anexo: "${st.erro}". Nada foi enviado.`);
    if (st && st.presentes >= nomes.length && !st.carregando) break;
  }
  if (!st || st.presentes < nomes.length) throw new Error(`so ${st?.presentes ?? 0} de ${nomes.length} anexo(s) apareceram na caixa do prompt (${nomes.join(', ')}). Nada foi enviado.`);
  if (st.carregando) throw new Error(`os anexos ainda estavam carregando ("Loading...") depois de ${TETO_ANEXO_MS / 1000} s. Nada foi enviado.`);
  return { pedidos: nomes.length, prontos: st.presentes, segundos: Math.round((Date.now() - ini) / 1000), tokens: st.tokens };
}

async function digitarPrompt(ctx, prompt) {
  const SEL = 'textarea[aria-label="Enter a prompt"]';
  const alvo = String(prompt).replace(/\r\n/g, '\n');
  const ler = async () => String((await ctx.js(`var e=document.querySelector('${SEL}'); return e?e.value:null;`)) ?? '').replace(/\r\n/g, '\n');
  const focar = async () => {
    const campo = await ctx.js(`${XY} var e=document.querySelector('${SEL}'); if(!e||!vis(e)) return null; return xy(e);`);
    if (!campo) throw new Error('campo de prompt sumiu. Nada foi enviado.');
    await ctx.tool('browser_click', { x: campo.x, y: campo.y });
  };
  const estabilizar = async () => {
    let ant = null; let iguais = 0;
    for (let i = 0; i < 30 && iguais < 3; i++) {
      await esperar(700);
      const v = await ler();
      iguais = v === ant ? iguais + 1 : 0; ant = v;
    }
    return ant ?? '';
  };

  await focar();
  await ctx.tool('browser_press_key', { key: 'a', modifiers: ['Control'] }, false);
  await ctx.tool('browser_press_key', { key: 'Delete' }, false);
  let semProgresso = 0; let recomecos = 0; let modo = 'teclado';
  for (let volta = 0; volta < 200; volta++) {
    const atual = await ler();
    if (atual === alvo) return modo;
    if (!alvo.startsWith(atual)) {
      // O campo tem algo que nao e prefixo do prompt (tecla perdida ou repetida): limpa e recomeca.
      if (++recomecos > 2) throw new Error(`o prompt nao ficou igual no campo (ficou: "${atual.slice(0, 120)}"); nada foi enviado`);
      await focar();
      await ctx.tool('browser_press_key', { key: 'a', modifiers: ['Control'] }, false);
      await ctx.tool('browser_press_key', { key: 'Delete' }, false);
      continue;
    }
    if (semProgresso >= 3 && modo === 'teclado') {
      modo = 'teclado+rapido';
      await focar();
      await ctx.tool('browser_type', { text: alvo, modo: 'rapido', clear: true });
      await esperar(500);
      continue;
    }
    if (semProgresso >= 6) throw new Error(`o prompt nao ficou igual no campo (ficou: "${atual.slice(0, 120)}"); nada foi enviado`);
    const pedaco = alvo.slice(atual.length, atual.length + 40);
    let estourou = false;
    try {
      await ctx.tool('browser_type', { text: pedaco, modo: 'teclado', delay_ms: 8, timeout_ms: 25_000 });
    } catch { estourou = true; }
    const depois = estourou ? await estabilizar() : await ler();
    semProgresso = depois.length > atual.length ? 0 : semProgresso + 1;
  }
  throw new Error('digitacao do prompt nao terminou; nada foi enviado');
}

async function clicarRun(ctx, base = 0) {
  // O Run demora a habilitar depois da digitacao (Angular): espera ate 8 s antes de desistir.
  const ler = () => ctx.js(`${XY} var b=Array.from(document.querySelectorAll('button')).find(function(b){return vis(b)&&/^Run(\\s|$)/.test((b.innerText||'').trim());});
    if(!b) return null; return Object.assign(xy(b),{dis:b.disabled||b.getAttribute('aria-disabled')==='true'});`);
  let run = await ler();
  for (let i = 0; i < 16 && run && run.dis; i++) { await esperar(500); run = await ler(); }
  if (!run) throw new Error('botao "Run" nao achado. Nada foi enviado.');
  if (run.dis) throw new Error('o botao "Run" esta desabilitado (prompt vazio ou site pedindo algo). Nada foi enviado.');
  await ctx.tool('browser_click', { x: run.x, y: run.y });
  // Confirma que a geracao comecou: aparece "Stop" ou um turno de resposta.
  const come = await ctx.ate(`${LER_TELA_VAR(base)} r.ok = r.gerando || r.turnos>=${base + 2} || r.midias.length>0 || !!r.falha || !!r.dialogo; return r.ok ? r : null;`, 30_000, 400);
  if (!come) throw new Error('cliquei em Run mas a geracao nao comecou em 30 s (nenhum "Stop" nem resposta na tela). Confira a aba.');
  if (come.dialogo && !come.gerando && !come.midias.length) throw new Error(`apareceu uma janela depois do Run: "${come.dialogo}". Confira a aba.`);
}

// ---------- esperar ----------

/** Le a tela a cada 1 s ate terminar, falhar ou estourar o teto. Nao mexe na pagina. */
async function aguardar(ctx, tetoS, base = 0, tetoMaxS = TETO_PADRAO_S) {
  const teto = Math.min(tetoMaxS, Math.max(1, Number(tetoS) || TETO_PADRAO_S)) * 1000;
  const ini = Date.now();
  const seg = () => Math.round((Date.now() - ini) / 1000);
  let st = null; let vazioDesde = null; let falhasSeguidas = 0;
  while (Date.now() - ini < teto) {
    st = await lerTela(ctx, base);
    falhasSeguidas = st.falha ? falhasSeguidas + 1 : 0;
    // Erro na tela: vale na hora se parou de gerar; se ainda mostra "Stop", so depois de 3 leituras seguidas.
    if (st.falha && (!st.gerando || falhasSeguidas >= 3)) return { estado: 'falhou', falha: st.falha, segundos: seg(), tela: st };
    if (!st.gerando) {
      const temResultado = st.midias.length > 0 || !!st.texto;
      if (temResultado) {
        vazioDesde = null;
        if (st.midias.every((m) => m.pronta)) return { estado: 'terminou', segundos: seg(), tela: st };
      } else {
        vazioDesde ??= Date.now();
        // Parou de gerar, sem midia e sem texto, e nada mudou por 8 s: nao ha o que esperar.
        if (Date.now() - vazioDesde > 8000) {
          return { estado: 'falhou', falha: st.falha || 'a tela nao mostra geracao em andamento nem resultado (a geracao pode ter sido bloqueada ou nem comecou)', segundos: seg(), tela: st };
        }
      }
    } else { vazioDesde = null; }
    await esperar(1000);
  }
  return { estado: 'ainda_gerando', segundos: seg(), tela: st };
}

// ---------- baixar ----------

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' };

function conferirMagia(caminho, tipo) {
  const fd = openSync(caminho, 'r');
  try {
    const b = Buffer.alloc(16); readSync(fd, b, 0, 16, 0);
    if (tipo === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8;
    if (tipo === 'image/png') return b[0] === 0x89 && b[1] === 0x50;
    if (tipo === 'image/webp') return b.toString('ascii', 0, 4) === 'RIFF';
    if (tipo.startsWith('video/')) return b.toString('ascii', 4, 8) === 'ftyp' || (b[0] === 0x1a && b[1] === 0x45);
    return true;
  } finally { closeSync(fd); }
}

const carimbo = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

/** Le o blob/data da midia DENTRO da pagina, em base64, e grava no Node (nunca a API do site). */
async function baixarMidias(ctx, midias, pasta, prefixo, turnoBase = 0) {
  mkdirSync(pasta, { recursive: true });
  const base = carimbo();
  const arquivos = [];
  for (let i = 0; i < midias.length; i++) {
    const m = midias[i];
    const info = await jsAsync(ctx, `${ACHAR_MIDIAS(turnoBase)}
      var el=achar()[${i}]; if(!el) return {erro:'elemento de midia ${i} sumiu da tela'};
      var src=el.currentSrc||el.src||((el.querySelector('source')||{}).src)||'';
      var b=await (await fetch(src)).blob();
      var s=await new Promise(function(res,rej){var fr=new FileReader(); fr.onload=function(){res(String(fr.result));}; fr.onerror=rej; fr.readAsDataURL(b);});
      window.__aistudioB64=s.slice(s.indexOf(',')+1);
      return {tipo:b.type||'', bytes:b.size, chars:window.__aistudioB64.length};`, 120_000);
    if (!info || info.erro) throw new Error(`nao consegui ler a midia ${i + 1} da pagina: ${info?.erro ?? JSON.stringify(info)}`);
    // Fatias de FATIA caracteres (multiplo de 4): cada uma e decodificada sozinha, sem juntar 70 M de texto.
    const partes = [];
    for (let o = 0; o < info.chars; o += FATIA) {
      const r = await ctx.tool('browser_javascript', { codigo: `window.__aistudioB64.slice(${o},${o + FATIA})`, so_valor: true, max_chars: FATIA + 1000, timeout_ms: 120_000 });
      partes.push(Buffer.from(r.texto, 'base64'));
    }
    await ctx.js(`delete window.__aistudioB64; return 1;`);
    const buf = Buffer.concat(partes);
    if (buf.length !== info.bytes) throw new Error(`a midia ${i + 1} chegou com ${buf.length} bytes, mas a pagina tem ${info.bytes}`);
    const tipo = info.tipo || (m.tipo === 'video' ? 'video/mp4' : 'image/jpeg');
    const ext = EXT[tipo] || (m.tipo === 'video' ? '.mp4' : '.jpg');
    const nome = `${prefixo}_${base}${midias.length > 1 ? `-${i + 1}` : ''}`;
    let caminho = join(pasta, `${nome}${ext}`);
    for (let k = 2; existsSync(caminho); k++) caminho = join(pasta, `${nome}-${k}${ext}`);
    writeFileSync(caminho, buf);
    if (!conferirMagia(caminho, tipo)) throw new Error(`gravei ${caminho}, mas o cabecalho do arquivo nao e de ${tipo}`);
    arquivos.push({
      caminho, tipo, bytes: buf.length,
      ...(m.w ? { largura: m.w, altura: m.h } : {}),
      ...(m.dur ? { duracao_s: m.dur } : {}),
    });
  }
  return arquivos;
}

async function urlDoPrompt(ctx) {
  // Depois da 1a resposta o site troca new_chat por /prompts/<id>.
  const u = await ctx.ate(`return /\\/prompts\\/new_chat/.test(location.pathname)?null:location.href;`, 6000, 500);
  return u || (await ctx.js(`return location.href;`));
}

function resumo(est, arquivos, st, url) {
  return {
    estado: est.estado, segundos: est.segundos, arquivos,
    ...(st?.texto ? { texto: st.texto } : {}),
    ...(est.falha ? { falha: est.falha } : {}),
    url_do_prompt: url,
  };
}

async function gerar(input, ctx) {
  const continuar = input.continuar === true;
  const modelo = String(input.modelo || '').trim().replace(/^models\//, '');
  if (modelo && !/^[a-z0-9][a-z0-9._-]*$/i.test(modelo)) throw new Error('modelo invalido: use o id, ex. gemini-nano-banana-2.1');
  if (!modelo && !continuar) throw new Error('modelo obrigatorio em prompt novo (ex. gemini-3.8-flash); so com continuar:true ele e opcional');
  const prompt = String(input.prompt ?? '');
  if (!prompt.trim()) throw new Error('prompt obrigatorio');
  if (input.duracao_s !== undefined && !(Number(input.duracao_s) >= 3 && Number(input.duracao_s) <= 15)) {
    throw new Error('duracao_s deve ficar entre 3 e 15 (Omni)');
  }
  if (continuar && (input.conta !== undefined || input.instrucao !== undefined || input.instrucao_texto !== undefined)) {
    throw new Error('continuar usa a conversa ja aberta: conta e instrucao so valem em prompt novo. Nada foi enviado.');
  }
  const fundoTxt = input.fundo === undefined ? null : FUNDOS[String(input.fundo).trim().toLowerCase()] ?? Object.values(FUNDOS).find((v) => v.toLowerCase() === String(input.fundo).trim().toLowerCase());
  if (input.fundo !== undefined && !fundoTxt) throw new Error(`fundo invalido "${input.fundo}". Use: ${Object.keys(FUNDOS).join(', ')}. Nada foi enviado.`);
  const saidaTxt = input.saida === undefined ? null : SAIDAS[String(input.saida).trim().toLowerCase()] ?? Object.values(SAIDAS).find((v) => v.toLowerCase() === String(input.saida).trim().toLowerCase());
  if (input.saida !== undefined && !saidaTxt) throw new Error(`saida invalida "${input.saida}". Use: ${Object.keys(SAIDAS).join(', ')}. Nada foi enviado.`);
  if ((fundoTxt || saidaTxt) && modelo && modelo !== MODELO_NB3) throw new Error(`fundo e saida so existem no ${MODELO_NB3} (modelo pedido: ${modelo}). Nada foi enviado.`);
  const ferramentas = input.ferramentas === undefined ? [] : (Array.isArray(input.ferramentas) ? input.ferramentas.map((f) => String(f).trim().toLowerCase()) : null);
  if (!ferramentas) throw new Error('ferramentas deve ser uma lista, ex. ["busca"]');
  const pasta = input.pasta || PASTA_PADRAO;

  let conta; let base = 0;
  if (continuar) {
    ({ conta, base } = await conferirConversa(ctx, modelo));
  } else {
    const pedida = String(input.conta ?? contaPadrao()).trim().replace(/^u\//, '');
    if (!/^\d+$/.test(pedida) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(pedida)) throw new Error(`conta invalida: "${pedida}". Use o e-mail ou o numero do /u/N.`);
    conta = await abrirPrompt(ctx, modelo, pedida);
  }
  const ajustes = {};
  if (input.instrucao_texto !== undefined) {
    ajustes.instrucao = await escreverInstrucao(ctx, String(input.instrucao ?? '').trim() || 'ponte', input.instrucao_texto);
  } else if (input.instrucao !== undefined && String(input.instrucao).trim()) {
    ajustes.instrucao = await escolherInstrucao(ctx, input.instrucao);
  }
  // Ferramentas exatas nesta chamada; as chaves mexidas voltam ao estado anterior assim que a geracao
  // comeca (ou se der erro antes), para nao mudar o padrao dos chats do usuario.
  const ferr = await ajustarFerramentas(ctx, ferramentas);
  if (ferr.ligadas.length) ajustes.ferramentas = ferr.ligadas;
  let falhasRestaurar = [];
  try {
    if (input.proporcao) ajustes.proporcao = await escolherSelect(ctx, ['Aspect ratio'], input.proporcao, 'proporcao');
    if (input.resolucao) ajustes.resolucao = await escolherSelect(ctx, ['Resolution', 'Video Resolution'], input.resolucao, 'resolucao');
    if (fundoTxt) ajustes.fundo = await escolherRadio(ctx, 'fundo', fundoTxt, 'Background');
    if (saidaTxt) ajustes.saida = await escolherRadio(ctx, 'saida', saidaTxt, null);
    if (input.thinking) ajustes.thinking = await escolherSelect(ctx, ['Thinking Level'], input.thinking, 'thinking');
    if (input.duracao_s !== undefined) ajustes.duracao_s = await ajustarDuracao(ctx, input.duracao_s);
    if (Array.isArray(input.anexos) && input.anexos.length) ajustes.anexos = await anexar(ctx, input.anexos.map(String));
    const digitacao = await digitarPrompt(ctx, prompt);
    if (digitacao !== 'teclado') ajustes.digitacao = digitacao;
    await clicarRun(ctx, base);
  } finally {
    if (ferr.mudadas.length) falhasRestaurar = await restaurarFerramentas(ctx, ferr.mudadas);
  }

  const cab = { modelo: modelo || undefined, conta, turno_base: base, ajustes,
    ...(falhasRestaurar.length ? { aviso_ferramentas: `nao consegui devolver ao estado anterior: ${falhasRestaurar.join(', ')} (confira o painel Tools)` } : {}) };
  const depois = `chame browser_aistudio_esperar (baixar:true, desde_turno:${base}) na mesma aba`;
  if (input.esperar === false) {
    return { estado: 'enviado', ...cab, url_do_prompt: await ctx.js(`return location.href;`), aviso: `enviado; ${depois}` };
  }
  const est = await aguardar(ctx, input.espera_s, base, TETO_MAX_S);
  const url = await urlDoPrompt(ctx);
  if (est.estado === 'falhou') return { ...cab, ...resumo(est, [], est.tela, url) };
  if (est.estado === 'ainda_gerando') {
    return { ...cab, ...resumo(est, [], est.tela, url), aviso: `passou do teto; ${depois}` };
  }
  const arquivos = est.tela.midias.length ? await baixarMidias(ctx, est.tela.midias, pasta, modelo || 'aistudio', base) : [];
  return { ...cab, ...resumo(est, arquivos, est.tela, url) };
}

async function esperarGeracao(input, ctx) {
  const base = Math.max(0, Number(input.desde_turno) || 0);
  const est = await aguardar(ctx, input.max_s, base);
  const st = est.tela;
  const midias = (st?.midias || []).map((m) => ({ tipo: m.tipo, largura: m.w, altura: m.h, ...(m.dur ? { duracao_s: m.dur } : {}), pronta: m.pronta }));
  const saida = { estado: est.estado, segundos: est.segundos, midias, ...(st?.texto ? { texto: st.texto } : {}), ...(est.falha ? { falha: est.falha } : {}), url_do_prompt: st?.url };
  if (est.estado === 'terminou' && input.baixar === true && st.midias.length) {
    saida.arquivos = await baixarMidias(ctx, st.midias, input.pasta || PASTA_PADRAO, String(input.nome || 'aistudio').replace(/[\\/:*?"<>|]/g, '_'), base);
  }
  return saida;
}

export async function executarAistudio(nome, input, rodarTool, send) {
  const ctx = criarContexto(input, rodarTool, send);
  ctx.rodarTool = rodarTool;
  if (nome === 'browser_aistudio_gerar') return gerar(input, ctx);
  if (nome === 'browser_aistudio_esperar') return esperarGeracao(input, ctx);
  if (nome === 'browser_aistudio_modelos') return listarModelos(input, ctx);
  throw new Error(`tool do aistudio desconhecida: ${nome}`);
}
