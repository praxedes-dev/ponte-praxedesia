import { debuggerManager as dm } from '../../debugger-manager';
import { areaDoTurnstile, clicarNoPonto } from '../../execution-engine/molduras';
import { avisarEspera } from '../../painel/avisos';
import type { ContextoCapacidade, ModuloCapacidades, Resultado } from './registro';

/**
 * Pagina de verificacao ("nao sou robo") no caminho do agente. Este Chrome e o do dono, logado, numa tarefa que
 * ele pediu; a ponte faz o que ele faria antes de desistir (pedido dele, 24/12/2026):
 *   1. espera a verificacao que passa sozinha (Cloudflare e parecidas), ate 15 s;
 *   2. clica UMA vez na caixinha, se houver, e espera de novo;
 *   3. sobrou desafio (fotos, letras, arrastar, quebra-cabeca): devolve ao agente com o recorte certo para olhar e a
 *      ferramenta certa para responder, no maximo 3 vezes;
 *   4. dai em diante, o agente mostra a tela ao dono no chat.
 * Nada sai para servico de fora. Bloqueio de verdade ("access denied") nao tem o que resolver: para na hora.
 *
 * Duas classes: `pagina` = a pagina INTEIRA e a verificacao (vira erro, senao o agente toma aquilo pelo conteudo);
 * `campo` = formulario normal com captcha dentro (TJ-SP, custas): segue ok, com aviso.
 */
interface Deteccao {
  url: string;
  pagina: string | null;
  bloqueio: string | null;
  campo: boolean;
  /** Ponto da caixinha, em pixels CSS da janela. */
  caixa: { x: number; y: number } | null;
  /** O que o agente tem de fazer olhando, e onde esta na tela. */
  tarefa: { tipo: 'fotos' | 'letras' | 'arrastar' | 'quebra-cabeca'; area: { x: number; y: number; w: number; h: number } } | null;
  /** Ha um Turnstile sem resposta e a caixinha dele nao aparece para o script (parte fechada da pagina). */
  escondido: boolean;
}

const ACOES_MONITORADAS = new Set(['navigate', 'open_tab', 'read_page', 'extract', 'click', 'cap_click_xy']);
const ESPERA_SOZINHO_MS = 15_000;
const ESPERA_DEPOIS_DO_CLIQUE_MS = 6_000;
const MAX_TENTATIVAS = 3;

/** Roda DENTRO da pagina, como texto. */
export const FUNC_DETECCAO = `
  function () {
    var b = document.body, titulo = (document.title || '').trim();
    var vazio = { url: location.href, pagina: null, bloqueio: null, campo: false, caixa: null, tarefa: null, escondido: false };
    if (!b) return vazio;
    var texto = (b.innerText || '').replace(/\\s+/g, ' ').slice(0, 4000);
    var curta = b.querySelectorAll('*').length < 400 && texto.length < 1500;
    var tem = function (s) { return !!document.querySelector(s); };
    var preenchido = function (n) { return [].slice.call(document.querySelectorAll('[name="' + n + '"]')).some(function (e) { return (e.value || '').length > 0; }); };
    var passou = { turnstile: preenchido('cf-turnstile-response'), recaptcha: preenchido('g-recaptcha-response'), hcaptcha: preenchido('h-captcha-response') };

    var molduras = [].slice.call(document.querySelectorAll('iframe')).map(function (f) {
      var src = f.src || '', r = f.getBoundingClientRect();
      var tipo = /challenges\\.cloudflare\\.com/.test(src) ? 'turnstile'
        : /recaptcha\\/(api2|enterprise)\\/anchor/.test(src) ? 'recaptcha'
        : /recaptcha\\/(api2|enterprise)\\/bframe/.test(src) ? 'recaptcha-imagem'
        : /hcaptcha\\.com/.test(src) ? (/frame=challenge/.test(src) ? 'hcaptcha-imagem' : 'hcaptcha')
        : /arkoselabs\\.com|funcaptcha\\.com/.test(src) ? 'quebra' : /geetest\\.com/.test(src) ? 'arrastar' : /captcha-delivery\\.com/.test(src) ? 'arrastar' : null;
      var vis = f.checkVisibility ? f.checkVisibility({ visibilityProperty: true, opacityProperty: true }) : r.width > 0;
      return { tipo: tipo, src: src, r: r, vis: vis && r.width > 30 && r.height > 30 && r.bottom > 0 && r.right > 0 };
    }).filter(function (m) { return m.tipo && m.vis && m.src.indexOf('size=invisible') < 0; });
    var area = function (r) { var x = Math.max(0, Math.floor(r.left)), y = Math.max(0, Math.floor(r.top)); return { x: x, y: y, w: Math.min(innerWidth, Math.ceil(r.right)) - x, h: Math.min(innerHeight, Math.ceil(r.bottom)) - y }; };
    var tarefa = null;
    molduras.forEach(function (m) {
      if (tarefa || m.r.width < 150 || m.r.height < 100) return;
      if (/imagem$/.test(m.tipo)) tarefa = { tipo: 'fotos', area: area(m.r) };
      else if (m.tipo === 'quebra') tarefa = { tipo: 'quebra-cabeca', area: area(m.r) };
      else if (m.tipo === 'arrastar') tarefa = { tipo: 'arrastar', area: area(m.r) };
    });
    var vendo = function (e) { var r = e.getBoundingClientRect(); return r.width > 40 && r.height > 14 && r.bottom > 0 && r.top < innerHeight && (!e.checkVisibility || e.checkVisibility({ visibilityProperty: true, opacityProperty: true })); };
    if (!tarefa) {
      var desliza = [].slice.call(document.querySelectorAll('.geetest_panel,.geetest_slider,.geetest_box,[class*="slide" i][class*="captcha" i],[id*="slide" i][id*="captcha" i],[class*="slider-captcha" i],#px-captcha')).filter(vendo)[0];
      if (desliza) tarefa = { tipo: 'arrastar', area: area(desliza.getBoundingClientRect()) };
    }
    if (!tarefa) {
      // Imagem com letras (PJe, Receita, tribunais): <img> ou <canvas> que se chama captcha, com um campo de texto na pagina.
      var letras = [].slice.call(document.querySelectorAll('img,canvas')).filter(function (e) {
        var r = e.getBoundingClientRect();
        return /captcha/i.test((e.getAttribute('src') || '').slice(0, 300) + ' ' + e.id + ' ' + e.className + ' ' + (e.getAttribute('alt') || '')) && vendo(e) && r.width <= 600 && r.height <= 260;
      })[0];
      if (letras && tem('input:not([type]),input[type=text],input[type=tel],input[type=number]')) tarefa = { tipo: 'letras', area: area(letras.getBoundingClientRect()) };
    }
    var caixa = null;
    if (!tarefa) molduras.forEach(function (m) {
      if (caixa || !/^(turnstile|recaptcha|hcaptcha)$/.test(m.tipo) || passou[m.tipo]) return;
      if (m.r.width < 200 || m.r.width > 420 || m.r.height < 50 || m.r.height > 110) return;
      if (m.r.left < 0 || m.r.top < 0 || m.r.right > innerWidth || m.r.bottom > innerHeight) return;
      caixa = { x: Math.round(m.r.left + 28), y: Math.round(m.r.top + m.r.height / 2) };
    });

    var bloqueio = null;
    if (curta) {
      if (tem('#cf-error-details, .cf-error-code') && /blocked|access denied|error 10(0\\d|1\\d|20)/i.test(texto)) bloqueio = 'Cloudflare';
      else if (/^access denied$/i.test(titulo) || /you don.t have permission to access .* on this server/i.test(texto)) bloqueio = 'Akamai';
      else if (/request unsuccessful\\. incapsula|the requested url was rejected/i.test(texto)) bloqueio = 'Imperva/F5';
    }
    var pagina = null;
    if (!bloqueio) {
      if (/^(just a moment|um momento|attention required|verifica[cç][aã]o autom[aá]tica|checking your browser)/i.test(titulo)) pagina = 'titulo "' + titulo.slice(0, 60) + '"';
      else if (tem('#challenge-running, #challenge-form, #challenge-stage, .cf-browser-verification, #cf-chl-widget') && b.querySelectorAll('*').length < 60) pagina = 'verificacao da Cloudflare';
      else if (/Verificação automática em andamento|Verifying you are human|suspeita de acesso via robô/i.test(texto)) pagina = 'aviso de verificacao no texto';
      else if (curta && tem('iframe[src*="captcha-delivery.com"], #px-captcha, #sec-if-cpt-container, #captcha-container')) pagina = 'verificacao de acesso';
      else if (curta && molduras.length && texto.length < 400 && ![].slice.call(document.querySelectorAll('input:not([type=hidden]):not([type=submit]),textarea,select')).some(function (e) { return e.getBoundingClientRect().width > 20; })) pagina = 'a pagina so tem o captcha';
    }
    // O lugar do captcha conta mesmo antes de a caixinha carregar (script lento).
    var lugar = [['.g-recaptcha', 'recaptcha'], ['.h-captcha', 'hcaptcha'], ['.cf-turnstile', 'turnstile']].some(function (p) {
      return !passou[p[1]] && [].slice.call(document.querySelectorAll(p[0])).some(function (e) { return e.getAttribute('data-size') !== 'invisible' && (!e.checkVisibility || e.checkVisibility()); });
    });
    var campo = !pagina && !bloqueio && (lugar || molduras.some(function (m) { return /^(turnstile|recaptcha|hcaptcha)$/.test(m.tipo) && !passou[m.tipo]; }));
    var escondido = !passou.turnstile && !caixa && !tarefa && (tem('[name="cf-turnstile-response"]') || tem('.cf-turnstile'));
    return { url: location.href, pagina: pagina, bloqueio: bloqueio, campo: campo || escondido && !pagina || (!pagina && !!tarefa), caixa: caixa, tarefa: tarefa, escondido: escondido };
  }
`;

async function detectar(tabId: number): Promise<Deteccao | null> {
  // Com teto: arquivo grande sendo capturado (Fetch.getResponseBody) prende todo comando da aba, e o clique ja aconteceu.
  const res = await Promise.race([
    dm.send<{ result?: { value?: Deteccao }; exceptionDetails?: { text: string } }>(
      tabId, 'Runtime.evaluate', { expression: `(${FUNC_DETECCAO})()`, returnByValue: true },
    ),
    dormir(3_000).then(() => null),
  ]);
  if (res?.exceptionDetails) throw new Error(`[desafio] deteccao falhou na pagina: ${res.exceptionDetails.text}`);
  const d = res?.result?.value ?? null;
  if (d && !d.caixa && !d.tarefa && (d.escondido || d.pagina)) {
    const a = await Promise.race([areaDoTurnstile(tabId), dormir(2_500).then(() => null)]);
    if (a) d.caixa = { x: Math.round(a.x + 28), y: Math.round(a.y + Math.min(a.h / 2, 33)) };
  }
  return d;
}

const dormir = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** Le a tela ate o desafio sair ou o prazo acabar. `null` no meio = navegando, que e bom sinal. */
async function esperarSair(tabId: number, prazoMs: number, saiu: (d: Deteccao) => boolean): Promise<Deteccao | null> {
  let d: Deteccao | null = null;
  for (const fim = Date.now() + prazoMs; Date.now() < fim;) {
    await dormir(700);
    d = await detectar(tabId).catch(() => null);
    if (d && saiu(d)) return d;
  }
  return d;
}

/** Quantas vezes seguidas o agente bateu nesta verificacao, por aba e host. Zera quando a pagina passa. */
const tentativas = new Map<number, { host: string; n: number }>();
/** Caixinha ja clicada nesta URL: um clique so, para nao virar insistencia. */
const caixaClicada = new Map<number, string>();
/** Formulario em que ja esperei o captcha passar sozinho: uma vez por endereco. */
const esperouCampo = new Map<number, string>();
try { chrome.tabs.onRemoved.addListener((id) => { tentativas.delete(id); caixaClicada.delete(id); esperouCampo.delete(id); }); } catch { /* teste */ }

const hostDe = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Como olhar e como responder cada desafio. O recorte ampliado custa menos e se le melhor que a tela inteira. */
export function instrucaoDaTarefa(t: NonNullable<Deteccao['tarefa']>): string {
  const olhar = `olhe com browser_screenshot {regiao:${JSON.stringify({ ...t.area, tela: true })}, escala:2}`;
  if (t.tipo === 'letras') return `${olhar}, leia as letras e digite no campo delas com browser_type (se nao der para ler, clique em trocar a imagem)`;
  if (t.tipo === 'arrastar') return `${olhar}, ache a peca e o encaixe e use browser_drag da peca ate o encaixe, em pixels da tela`;
  if (t.tipo === 'quebra-cabeca') return `${olhar} e responda com browser_click {x,y} na propria moldura`;
  return `${olhar}, clique nas fotos pedidas com browser_click {x,y}, uma por vez, e depois em Verificar`;
}

export function instrucaoDoDesafio(n: number, tarefa: Deteccao['tarefa']): string {
  if (n > MAX_TENTATIVAS) return `Ja foram ${MAX_TENTATIVAS} tentativas: pare, mostre o browser_screenshot ao usuario no chat e espere ele resolver.`;
  return tarefa
    ? `Para resolver: ${instrucaoDaTarefa(tarefa)} (tentativa ${n} de ${MAX_TENTATIVAS}); depois releia a pagina. Se nao passar, mostre o print ao usuario no chat.`
    : `Ja esperei e cliquei na caixinha quando havia uma. Releia em alguns segundos (tentativa ${n} de ${MAX_TENTATIVAS}); se continuar, mostre o browser_screenshot ao usuario no chat.`;
}

async function depois(ctx: ContextoCapacidade, r: Resultado): Promise<Resultado> {
  if (!r.ok || !ACOES_MONITORADAS.has(ctx.acao)) return r;
  let d = await detectar(ctx.tabId);
  if (!d) return r;

  const clicarNaCaixa = async (): Promise<boolean> => {
    if (!d?.caixa || ctx.emSomenteLeitura || caixaClicada.get(ctx.tabId) === d.url) return false;
    caixaClicada.set(ctx.tabId, d.url);
    await clicarNoPonto(ctx.tabId, d.caixa.x, d.caixa.y);
    return true;
  };

  if (d.pagina) {
    // Ja esperei o tempo todo nesta verificacao: nas proximas chamadas, so uma conferida.
    const repetida = tentativas.get(ctx.tabId)?.host === hostDe(d.url);
    d = await esperarSair(ctx.tabId, d.caixa || repetida ? 3_000 : ESPERA_SOZINHO_MS, (x) => !x.pagina || Boolean(x.caixa)) ?? d;
    if (d.pagina && await clicarNaCaixa()) d = await esperarSair(ctx.tabId, ESPERA_DEPOIS_DO_CLIQUE_MS, (x) => !x.pagina) ?? d;
    if (!d.pagina && !d.bloqueio) {
      tentativas.delete(ctx.tabId);
      // O que a acao leu era a verificacao, nao a pagina: quem leu precisa ler de novo.
      return ctx.acao === 'read_page' || ctx.acao === 'extract'
        ? { ok: false, error: '[desafio] a pagina estava numa verificacao de acesso, que ja passou. Repita a leitura agora.' }
        : r;
    }
  }
  if (d.bloqueio) {
    return { ok: false, error: `[desafio] o site ${hostDe(d.url)} BLOQUEOU o acesso (${d.bloqueio}). Nao ha o que resolver e insistir piora: siga por outra fonte ou avise o usuario no chat.` };
  }
  if (d.pagina) {
    const host = hostDe(d.url);
    const antes = tentativas.get(ctx.tabId);
    const n = antes?.host === host ? antes.n + 1 : 1;
    tentativas.set(ctx.tabId, { host, n });
    if (n > MAX_TENTATIVAS) void avisarEspera(ctx.tabId, 'captcha para resolver');
    return { ok: false, error: `[desafio] ${d.url} esta numa verificacao de acesso (${d.pagina}), isto NAO e o conteudo pedido. ${instrucaoDoDesafio(n, d.tarefa)} Tribunal (SCON, eSAJ): uma abertura por vez.` };
  }
  tentativas.delete(ctx.tabId);
  // O Turnstile costuma passar sozinho em 1 a 3 s, e clicar cedo parece robo: da esse tempo antes de falar dele.
  if (d.campo && !d.tarefa && (d.escondido || d.caixa) && esperouCampo.get(ctx.tabId) !== d.url) {
    esperouCampo.set(ctx.tabId, d.url);
    const antes = d;
    d = await esperarSair(ctx.tabId, 3_000, (x) => !x.campo) ?? antes;
  }
  if (!d.campo) return r;

  const aviso = d.tarefa
    ? `esta pagina tem um captcha de ${d.tarefa.tipo}. ${instrucaoDoDesafio(1, d.tarefa)}${d.tarefa.tipo === 'letras' ? ' Preencha o resto do formulario antes: a imagem vence.' : ''}`
    : 'este formulario tem captcha: preencha de verdade (browser_type modo teclado) e, por ultimo, clique na caixinha '
      + `"nao sou robo"${d.caixa ? ` com browser_click {x:${d.caixa.x}, y:${d.caixa.y}}` : ''}. Preencher por JS faz o captcha barrar.`;
  if (ctx.acao === 'extract') return { ...r, data: `[aviso] ${aviso}\n${typeof r.data === 'string' ? r.data : ''}` };
  const base = r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? (r.data as Record<string, unknown>) : {};
  if (ctx.acao === 'read_page' || ctx.acao === 'navigate' || ctx.acao === 'open_tab' || r.data === undefined || Object.keys(base).length) return { ...r, data: { ...base, aviso } };
  return r;
}

export const modulo: ModuloCapacidades = { nome: 'desafio', capacidades: [], ganchos: { depois } };
