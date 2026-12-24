import { siteSimples } from '../../debugger-manager';
import type { ContextoCapacidade, ModuloCapacidades, Resultado } from './registro';

/**
 * Antes de o agente ler ou clicar, a pagina fica pronta: espera o esqueleto de carregamento sumir e recusa o aviso de
 * cookies. As duas coisas o agente fazia sozinho, gastando uma leitura cada (24/12/2026, ideias vistas no OpenBot).
 *
 * Cookies: so clica em RECUSAR ("Rejeitar", "Somente os necessarios"...). Aviso que so tem "Aceitar" fica como esta: o
 * Chrome e o do dono, e a escolha fica gravada. Nada disto roda na aba do usuario em modo leitura nem no Flow.
 */
const LEEM = new Set(['read_page', 'extract', 'screenshot', 'cap_print']);
const ABREM = new Set(['navigate', 'open_tab']);
const TETO_MS = 2_500;

/** Dentro da pagina: ainda esta montando? */
function montando(): { ocupada: boolean; motivo: string } {
  const visivel = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && (e.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true); };
  const algum = (s: string) => [...document.querySelectorAll(s)].slice(0, 60).some(visivel);
  if (algum('[aria-busy="true"],[class*="skeleton" i],[class*="shimmer" i]')) return { ocupada: true, motivo: 'esqueleto' };
  // PJe (RichFaces): a janela "por favor aguarde" enquanto o servidor responde.
  if (algum('[id$="status.start"],[id$=":status.start"]')) return { ocupada: true, motivo: 'aguarde do PJe' };
  const nova = performance.now() < 2_500;
  if (nova && document.readyState !== 'complete') return { ocupada: true, motivo: 'carregando' };
  // Aplicativo que ainda nao desenhou nada: sem texto (ou so "Carregando...") e sem nenhum controle ou imagem a vista.
  const texto = (document.body?.innerText ?? '').trim();
  if (nova && document.scripts.length > 0 && (!texto || /^(carregando|loading|aguarde|please wait)\W*$/i.test(texto)) && !algum('input,button,select,textarea,img,svg,canvas,video,iframe,a')) return { ocupada: true, motivo: 'em branco' };
  return { ocupada: false, motivo: '' };
}

/** Dentro da pagina e das molduras: acha o aviso de cookies e clica em recusar. Devolve o rotulo clicado. */
export function recusarCookies(): string | null {
  const PRONTOS = ['#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline', '#didomi-notice-disagree-button', '.cky-btn-reject',
    '.cmplz-deny', '.osano-cm-denyAll', '.iubenda-cs-reject-btn', '[data-testid="uc-deny-all-button"]', '#axeptio_btn_dismiss', '.adopt-c-button--reject', '#adopt-reject-all-button'];
  const RECUSA = /^(rejeitar|recusar|negar|nao aceitar|nao aceito|nao concordo)( (todos|tudo|todas|opcionais))?( os)?( cookies)?( opcionais| nao essenciais| nao necessarios)?$|^(aceitar |usar |permitir )?(somente|apenas|so) (os )?(cookies )?(necessarios|essenciais|obrigatorios)$|^continuar sem aceitar$|^(reject|decline|deny|refuse)( all| optional| non essential)?( cookies)?$|^(accept |use |allow )?(only )?(strictly )?(necessary|essential|required)( cookies)?( only)?$|^continue without accepting$|^rechazar( todo| todas)?( las cookies)?$|^(tout )?refuser( tout)?$|^continuer sans accepter$|^(alle )?ablehnen$|^rifiuta( tutto)?$/;
  const limpo = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const raizes: Array<Document | ShadowRoot> = [document];
  for (let i = 0; i < raizes.length && raizes.length < 60; i += 1) raizes[i].querySelectorAll('*').forEach((e) => { if (e.shadowRoot) raizes.push(e.shadowRoot); });
  const visivel = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 10 && r.height > 10 && (e.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true); };
  for (const r of raizes) for (const s of PRONTOS) {
    const e = r.querySelector<HTMLElement>(s);
    if (e && visivel(e)) { e.click(); return (e.innerText || s).trim().slice(0, 60); }
  }
  for (const r of raizes) {
    for (const e of [...r.querySelectorAll<HTMLElement>('button,[role="button"],input[type="button"],a:not([href]),a[href="#"],a[href^="javascript"]')].slice(0, 1500)) {
      const rotulo = (e.getAttribute('aria-label') || e.innerText || (e as unknown as HTMLInputElement).value || '').trim();
      if (!rotulo || rotulo.length > 60 || !RECUSA.test(limpo(rotulo)) || !visivel(e)) continue;
      // O botao so vale dentro de um aviso que fala de cookies, curto e por cima da pagina: "Recusar" solto pode ser proposta, convite, intimacao.
      let caixa: Element | null = e.parentElement;
      for (let i = 0; caixa && i < 9; i += 1, caixa = caixa.parentElement) {
        const t = (caixa.textContent ?? '');
        if (t.length > 6000) { caixa = null; break; }
        if (!/cookies?\b/i.test(t)) continue;
        const pos = getComputedStyle(caixa).position;
        if (['fixed', 'sticky', 'absolute'].includes(pos) || /cookie|consent|gdpr|lgpd|cmp/i.test(`${caixa.id} ${typeof caixa.className === 'string' ? caixa.className : ''}`) || caixa.matches('dialog,[role="dialog"]')) break;
      }
      if (!caixa) continue;
      e.click();
      return rotulo.slice(0, 60);
    }
  }
  return null;
}

const dormir = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
async function naPagina<T>(tabId: number, func: () => T, molduras = false): Promise<T[]> {
  const r = await Promise.race([
    chrome.scripting.executeScript({ target: { tabId, allFrames: molduras }, func }).catch(() => []),
    dormir(1_200).then(() => []),
  ]) as Array<{ result?: unknown }>;
  return r.map((x) => x.result as T).filter((x) => x !== undefined && x !== null);
}

/** Pagina cujo "esqueleto" nunca some: esperar uma vez basta. */
const cansou = new Map<number, string>();
/** Quantas vezes ja procurei o aviso neste endereco: ele pode demorar a aparecer, mas nao para sempre. */
const cookies = new Map<number, { url: string; vezes: number }>();
const recusado = new Map<number, string>();
try { chrome.tabs.onRemoved.addListener((id) => { cansou.delete(id); cookies.delete(id); recusado.delete(id); }); } catch { /* teste */ }

async function esperarMontar(tabId: number, url: string): Promise<void> {
  if (cansou.get(tabId) === url) return;
  const fim = Date.now() + TETO_MS;
  for (;;) {
    const [e] = await naPagina(tabId, montando);
    if (!e?.ocupada) return;
    if (Date.now() > fim) { if (e.motivo === 'esqueleto') cansou.set(tabId, url); return; }
    await dormir(200);
  }
}

async function cuidarDosCookies(tabId: number, url: string): Promise<void> {
  const limpa = url.split('#')[0];
  let c = cookies.get(tabId);
  if (!c || c.url !== limpa) { c = { url: limpa, vezes: 0 }; cookies.set(tabId, c); }
  if (c.vezes >= 4) return;
  c.vezes += 1;
  const [rotulo] = await naPagina(tabId, recusarCookies, true);
  if (!rotulo) return;
  c.vezes = 9;
  recusado.set(tabId, rotulo);
  await dormir(350);
}

async function preparar(ctx: ContextoCapacidade): Promise<void> {
  if (ctx.emSomenteLeitura || (await siteSimples(ctx.tabId))) return;
  const url = (await chrome.tabs.get(ctx.tabId).catch(() => null))?.url ?? '';
  if (!/^https?:/.test(url)) return;
  await esperarMontar(ctx.tabId, url);
  await cuidarDosCookies(ctx.tabId, url);
}

export const modulo: ModuloCapacidades = {
  nome: 'pagina-pronta',
  capacidades: [],
  ganchos: {
    async antes(ctx) {
      if (!LEEM.has(ctx.acao)) return;
      try { await preparar(ctx); } catch { /* a leitura segue como estava */ }
    },
    async depois(ctx, r): Promise<Resultado> {
      try {
        if (r.ok && ABREM.has(ctx.acao)) await preparar(ctx);
        const rotulo = recusado.get(ctx.tabId);
        if (!rotulo || !r.ok) return r;
        const base = r.data === undefined || r.data === null ? {} : r.data;
        if (typeof base !== 'object' || Array.isArray(base) || ctx.acao === 'cap_print') return r;
        recusado.delete(ctx.tabId);
        return { ...r, data: { ...base, cookies: `recusei o aviso de cookies ("${rotulo}")` } };
      } catch { return r; }
    },
  },
};
