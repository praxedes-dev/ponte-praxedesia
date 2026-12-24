import { debuggerManager as dm } from '../debugger-manager';
import {
  caminhoDeCadastro, esconderSegredos, gerarCodigo, lerChaveTotp, mascararUsuario, normalizarSite, podeTentar, siteCasa,
  type ChaveTotp,
} from './logica';
import { naTela, type Etapa, type PedidoDeTela, type RespostaDeTela } from './tela';

/**
 * Cofre de logins da ponte (24/12/2026): usuario, senha e chave do Authenticator, presos ao site.
 *
 * Dois usos do MESMO caminho (`entrar`): o dono abre a tela de login e ela se preenche sozinha (`auto`), ou o
 * agente chama browser_entrar (`agente`). O agente ve so o NOME do login: a senha sai daqui direto para a
 * pagina, e qualquer resposta da ponte que a contenha volta com "[senha do cofre]" (`limparResposta`).
 *
 * Guarda: chrome.storage.local com AES-GCM; a chave mora no IndexedDB da extensao e nao e extraivel. O texto
 * cifrado leva o id e os sites como dado autenticado, entao mexer no storage para apontar um login a outro
 * site invalida o registro. Protege contra ler o arquivo do perfil; nao contra quem ja controla o Chrome.
 */

export interface LoginDoCofre {
  id: string;
  nome: string;
  sites: string[];
  /** Preenche sozinho quando a tela de login abre. */
  auto: boolean;
  /** O agente pode usar em browser_entrar. */
  agente: boolean;
  /** So o codigo de 2 fatores: usuario, senha ou certificado sao com o dono, e a ponte nao toca na tela de senha. */
  soCodigo?: boolean;
  usuarioVisivel: string;
  temSenha: boolean;
  temCodigo: boolean;
  usadoEm?: number;
}
interface Registro extends LoginDoCofre { iv: string; cifrado: string }
interface Segredos { usuario?: string; senha?: string; totp?: ChaveTotp }

export interface NovoLogin {
  id?: string; nome: string; sites: string[]; auto?: boolean; agente?: boolean; soCodigo?: boolean;
  /** Ausente = manter o que ja existe; string vazia = apagar. */
  usuario?: string; senha?: string; totp?: string;
}

const CHAVE_STORAGE = 'cofre';
const CHAVE_TENTATIVAS = 'cofreTentativas';

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const dormir = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

// ---------------------------------------------------------------- chave e registros

let chaveEmMemoria: Promise<CryptoKey> | null = null;
function chave(): Promise<CryptoKey> {
  chaveEmMemoria ??= (async () => {
    const db = await new Promise<IDBDatabase>((ok, erro) => {
      const r = indexedDB.open('ponte-cofre', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('chaves'); };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => erro(r.error);
    });
    const pedir = <T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => new Promise<T>((ok, erro) => {
      const r = f(db.transaction('chaves', modo).objectStore('chaves'));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => erro(r.error);
    });
    const existente = await pedir<CryptoKey | undefined>('readonly', (s) => s.get('principal'));
    if (existente) return existente;
    const nova = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await pedir('readwrite', (s) => s.add(nova, 'principal'));
    return nova;
  })();
  chaveEmMemoria.catch(() => { chaveEmMemoria = null; });
  return chaveEmMemoria;
}

const dadoAutenticado = (id: string, sites: string[]) => new TextEncoder().encode(JSON.stringify([id, [...sites].sort()]));

async function cifrar(id: string, sites: string[], s: Segredos): Promise<{ iv: string; cifrado: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: dadoAutenticado(id, sites) },
    await chave(), new TextEncoder().encode(JSON.stringify(s)));
  return { iv: b64(iv), cifrado: b64(c) };
}
async function abrir(r: Registro): Promise<Segredos> {
  const p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(r.iv), additionalData: dadoAutenticado(r.id, r.sites) },
    await chave(), deB64(r.cifrado));
  return JSON.parse(new TextDecoder().decode(p)) as Segredos;
}

let cache: Registro[] | null = null;
async function registros(): Promise<Registro[]> {
  cache ??= ((await chrome.storage.local.get(CHAVE_STORAGE))[CHAVE_STORAGE] as Registro[] | undefined) ?? [];
  return cache;
}
async function gravar(lista: Registro[]): Promise<void> {
  await chrome.storage.local.set({ [CHAVE_STORAGE]: lista });
  cache = lista;
}
/** Uma gravacao por vez: duas chamadas juntas leriam a mesma lista e a segunda apagaria a primeira. */
let fila: Promise<unknown> = Promise.resolve();
function emFila<T>(f: () => Promise<T>): Promise<T> {
  const r = fila.then(f, f);
  fila = r.catch(() => {});
  return r;
}

const semSegredo = ({ iv: _iv, cifrado: _c, ...resto }: Registro): LoginDoCofre => resto;

export async function listarLogins(): Promise<LoginDoCofre[]> { return (await registros()).map(semSegredo); }

export function salvarLogin(n: NovoLogin): Promise<LoginDoCofre> {
  return emFila(async () => {
    const lista = await registros();
    const antigo = n.id ? lista.find((x) => x.id === n.id) : undefined;
    if (n.id && !antigo) throw new Error('este login nao existe mais');
    const nome = n.nome.trim();
    if (!nome) throw new Error('de um nome ao login');
    if (lista.some((x) => x.id !== n.id && x.nome.toLowerCase() === nome.toLowerCase())) throw new Error(`ja existe um login chamado "${nome}"`);
    const sites = [...new Set(n.sites.filter((s) => s.trim()).map(normalizarSite))];

    const s: Segredos = antigo ? await abrir(antigo) : {};
    if (n.usuario !== undefined) s.usuario = n.usuario.trim() || undefined;
    if (n.senha !== undefined) s.senha = n.senha || undefined;
    if (n.totp !== undefined) s.totp = n.totp.trim() ? lerChaveTotp(n.totp) : undefined;
    const soCodigo = n.soCodigo ?? antigo?.soCodigo ?? false;
    if (soCodigo) { delete s.usuario; delete s.senha; }
    if (soCodigo && !s.totp) throw new Error('falta a chave do código: leia o QR code ou cole a chave');
    if (!sites.length && !s.totp) throw new Error('informe o site');

    const id = antigo?.id ?? crypto.randomUUID();
    const novo: Registro = {
      id, nome, sites,
      auto: n.auto ?? antigo?.auto ?? true,
      agente: n.agente ?? antigo?.agente ?? true,
      soCodigo,
      usuarioVisivel: mascararUsuario(s.usuario), temSenha: Boolean(s.senha), temCodigo: Boolean(s.totp),
      ...(antigo?.usadoEm ? { usadoEm: antigo.usadoEm } : {}),
      ...await cifrar(id, sites, s),
    };
    await gravar(antigo ? lista.map((x) => (x.id === id ? novo : x)) : [...lista, novo]);
    await zerarTentativas(id); // senha corrigida: a trava de 3 tentativas recomeca
    return semSegredo(novo);
  });
}

export function apagarLogin(id: string): Promise<void> {
  return emFila(async () => { await gravar((await registros()).filter((x) => x.id !== id)); });
}

/** Codigos do Authenticator, so para o painel do dono. A chave nao sai daqui. */
export async function codigosAtuais(): Promise<Array<{ id: string; codigo: string; restam: number; passo: number }>> {
  const saida = [];
  for (const r of await registros()) {
    if (!r.temCodigo) continue;
    try {
      const { totp } = await abrir(r);
      if (totp) saida.push({ id: r.id, passo: totp.passo, ...await gerarCodigo(totp) });
    } catch { /* registro ilegivel: o painel mostra o login sem codigo */ }
  }
  return saida;
}

export async function loginsDoSite(url: string | undefined): Promise<LoginDoCofre[]> {
  return (await registros()).filter((r) => siteCasa(r.sites, url)).map(semSegredo);
}

// ---------------------------------------------------------------- segredo nunca volta na resposta

const usados = new Map<string, number>();
function lembrarUsado(s: string): void { usados.set(s, Date.now() + 30 * 60_000); }
/** Passa toda resposta da ponte por aqui: senha usada nos ultimos 30 min some do texto. */
export function limparResposta<T>(v: T): T {
  if (!usados.size) return v;
  const agora = Date.now();
  for (const [s, ate] of usados) if (ate < agora) usados.delete(s);
  return usados.size ? esconderSegredos(v, [...usados.keys()]) : v;
}

// ---------------------------------------------------------------- tentativas

type Tentativas = Record<string, number[]>;
async function lerTentativas(): Promise<Tentativas> {
  return ((await chrome.storage.session.get(CHAVE_TENTATIVAS))[CHAVE_TENTATIVAS] as Tentativas | undefined) ?? {};
}
async function anotarTentativa(id: string, etapa: Etapa): Promise<void> {
  const t = await lerTentativas();
  const k = `${id}|${etapa}`;
  t[k] = [...(t[k] ?? []), Date.now()].slice(-5);
  await chrome.storage.session.set({ [CHAVE_TENTATIVAS]: t });
}
async function zerarTentativas(id: string): Promise<void> {
  const t = await lerTentativas();
  for (const k of Object.keys(t)) if (k.startsWith(`${id}|`)) delete t[k];
  await chrome.storage.session.set({ [CHAVE_TENTATIVAS]: t });
}

// ---------------------------------------------------------------- entrar

export interface ResultadoDeEntrar { entrou: boolean; login: string; etapas: Etapa[]; motivo?: string; url?: string }

/** null = a pagina esta trocando (navegando) ou nao aceita script. */
async function rodarNaTela(tabId: number, p: PedidoDeTela): Promise<RespostaDeTela | null> {
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: naTela, args: [p] });
    return (r?.result as RespostaDeTela | undefined) ?? null;
  } catch { return null; }
}

/** Clique e tecla de verdade: o unico jeito de o Chrome soltar a senha que o gerenciador dele preencheu. */
async function comMouseDeVerdade(tabId: number, f: (clicar: (p: { x: number; y: number }) => Promise<void>, tecla: (key: string, vk: number, texto?: string) => Promise<void>) => Promise<void>): Promise<void> {
  const jaEstava = dm.isAttached(tabId);
  if (!jaEstava) await dm.attach(tabId);
  try {
    await f(
      async ({ x, y }) => {
        await dm.send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await dm.send(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await dormir(80);
        await dm.send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      },
      async (key, vk, texto) => {
        await dm.send(tabId, 'Input.dispatchKeyEvent', { type: texto ? 'keyDown' : 'rawKeyDown', key, code: key, windowsVirtualKeyCode: vk, ...(texto ? { text: texto } : {}) });
        await dm.send(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: vk });
      },
    );
  } finally {
    if (!jaEstava) await dm.detach(tabId);
  }
}

/** Login sem senha no cofre: usa a que o Chrome tem salva para o site. */
async function senhaDoChrome(tabId: number): Promise<{ fez: boolean; motivo?: string }> {
  let t: RespostaDeTela | null = null;
  // Da tempo para o Chrome preencher.
  for (let i = 0; i < 10; i++) {
    t = await rodarNaTela(tabId, { host: '' });
    if (t?.tela !== 'senha' || t.preenchidaPeloChrome) break;
    await dormir(250);
  }
  if (t?.tela !== 'senha' || !t.campo) return { fez: false, motivo: 'a tela de senha sumiu' };
  if (!t.preenchidaPeloChrome) {
    const campo = t.campo;
    await comMouseDeVerdade(tabId, async (clicar, tecla) => {
      await clicar(campo); await dormir(600);
      await tecla('ArrowDown', 40); await dormir(250);
      await tecla('Enter', 13, '\r');
    });
    await dormir(800);
    t = await rodarNaTela(tabId, { host: '' });
    if (!t?.preenchidaPeloChrome) return { fez: false, motivo: 'este login nao tem senha no cofre, e o Chrome tambem nao tem senha salva para o site' };
  }
  if (!t.botao) return { fez: false, motivo: 'senha preenchida, mas nao achei o botao de entrar' };
  const botao = t.botao;
  await comMouseDeVerdade(tabId, (clicar) => clicar(botao));
  return { fez: true };
}

const emAndamento = new Map<number, Promise<ResultadoDeEntrar>>();

/** Uma sequencia por aba: o automatico e o pedido do agente na mesma tela dividem o mesmo resultado. */
export function entrar(tabId: number, id: string, o: { prazoMs?: number; automatico?: boolean } = {}): Promise<ResultadoDeEntrar> {
  const ja = emAndamento.get(tabId);
  if (ja) return ja;
  const p = entrarDeVerdade(tabId, id, o).finally(() => { emAndamento.delete(tabId); });
  emAndamento.set(tabId, p);
  return p;
}

async function entrarDeVerdade(tabId: number, id: string, o: { prazoMs?: number; automatico?: boolean }): Promise<ResultadoDeEntrar> {
  const r = (await registros()).find((x) => x.id === id);
  if (!r) throw new Error('login nao encontrado no cofre');
  const s = await abrir(r);
  const etapas: Etapa[] = [];
  const fim = Date.now() + (o.prazoMs ?? 60_000);
  const semTelaAte = Date.now() + 15_000;
  let feitaEm = 0;
  let semTelaDesde = 0;
  let url: string | undefined;
  const volta = (entrou: boolean, motivo?: string): ResultadoDeEntrar => ({ entrou, login: r.nome, etapas, ...(motivo ? { motivo } : {}), ...(url ? { url } : {}) });
  const deuCerto = async () => {
    await zerarTentativas(r.id);
    await emFila(async () => { await gravar((await registros()).map((x) => (x.id === r.id ? { ...x, usadoEm: Date.now() } : x))); });
    return volta(true);
  };

  while (Date.now() < fim) {
    const aba = await chrome.tabs.get(tabId).catch(() => null);
    if (!aba) return volta(false, 'a aba foi fechada');
    url = aba.url;
    if (!siteCasa(r.sites, url)) {
      // Saiu do site do login depois de uma etapa = entrou (o SSO do PJe devolve para o tribunal).
      if (etapas.length && url && aba.status === 'complete') return deuCerto();
      if (!etapas.length) return volta(false, `a aba nao esta no site deste login (${r.sites.join(', ')}). Abra a tela de login primeiro`);
      await dormir(400);
      continue;
    }

    const t = await rodarNaTela(tabId, { host: '', codigoPorTexto: !o.automatico || etapas.includes('senha') });
    if (!t?.tela) {
      if (!etapas.length && Date.now() > semTelaAte) return volta(false, 'nao achei tela de login nesta pagina');
      semTelaDesde ||= Date.now();
      if (etapas.length && t && Date.now() - semTelaDesde > 2_500) return deuCerto();
      await dormir(400);
      continue;
    }
    semTelaDesde = 0;

    const etapa = t.tela;
    if (etapas[etapas.length - 1] === etapa) {
      // A mesma tela continua ai: ou o site ainda processa, ou recusou.
      if (Date.now() - feitaEm < 8_000 && !t.erro) { await dormir(400); continue; }
      return volta(false, `o site recusou ${etapa === 'codigo' ? 'o codigo' : 'o login'}${t.erro ? `: "${t.erro}"` : ''}. Nao vou repetir`);
    }
    if (etapa !== 'codigo' && r.soCodigo) {
      // Dono entrando com certificado ou senha dele: no automatico, espera calado a tela do codigo; ao agente, explica.
      return volta(false, o.automatico ? undefined : `${r.nome} guarda so o codigo de 2 fatores: a entrada (senha ou certificado) e com o dono. Quando a tela do codigo aparecer, a ponte poe o codigo sozinha`);
    }
    if (etapa === 'usuario' && !s.usuario) return volta(false, 'o site pede o usuario e este login nao tem usuario no cofre');
    if (etapa === 'codigo' && !s.totp) return volta(false, 'o site pede o codigo de 2 fatores e este login nao tem a chave do Authenticator no cofre');

    const permissao = podeTentar((await lerTentativas())[`${r.id}|${etapa}`] ?? [], Date.now());
    if (!permissao.pode) return volta(false, permissao.motivo);
    await anotarTentativa(r.id, etapa);

    const host = new URL(url!).hostname;
    let feito: { fez?: boolean; motivo?: string } | null;
    if (etapa === 'senha' && !s.senha) feito = await senhaDoChrome(tabId);
    else {
      let segredo = s.senha;
      if (etapa === 'codigo') {
        let c = await gerarCodigo(s.totp!);
        // Codigo quase vencido chega vencido ao site: espera o proximo.
        if (c.restam < 5) { await dormir((c.restam + 1) * 1000); c = await gerarCodigo(s.totp!); }
        segredo = c.codigo;
      } else if (etapa === 'senha') lembrarUsado(s.senha!);
      feito = await rodarNaTela(tabId, { host, etapa, usuario: s.usuario, segredo, codigoPorTexto: true });
    }
    // null aqui = a pagina navegou no meio do clique, que e o esperado quando o login passa.
    if (feito && feito.fez === false) return volta(false, feito.motivo);
    etapas.push(etapa);
    feitaEm = Date.now();
    await dormir(600);
  }
  return volta(false, 'o login nao terminou no prazo');
}

// ---------------------------------------------------------------- automatico e painel

async function talvezEntrar(tabId: number, url: string | undefined): Promise<void> {
  if (emAndamento.has(tabId) || !url || caminhoDeCadastro(url)) return;
  const candidatos = (await registros()).filter((r) => r.auto && siteCasa(r.sites, url));
  // Dois logins automaticos no mesmo site: nao da para adivinhar qual; fica no botao do painel.
  if (candidatos.length !== 1) return;
  const t = await rodarNaTela(tabId, { host: '', codigoPorTexto: candidatos[0].soCodigo });
  if (candidatos[0].soCodigo && t?.tela !== 'codigo') {
    // A tela do codigo pode aparecer sem trocar de pagina: olha mais um pouco e desiste sem tocar em nada.
    let achou = false;
    for (let i = 0; i < 12 && !achou; i++) {
      await dormir(1000);
      if (emAndamento.has(tabId)) return;
      const aba = await chrome.tabs.get(tabId).catch(() => null);
      if (!aba || !siteCasa(candidatos[0].sites, aba.url)) return;
      achou = (await rodarNaTela(tabId, { host: '', codigoPorTexto: true }))?.tela === 'codigo';
    }
    if (!achou) return;
  } else if (!t?.tela || t.tela === 'usuario') {
    // Pagina que monta o login depois do load: olha de novo por alguns segundos.
    for (let i = 0; i < 8; i++) {
      await dormir(700);
      if (emAndamento.has(tabId)) return;
      const de_novo = await rodarNaTela(tabId, { host: '' });
      if (de_novo?.tela === 'senha' || de_novo?.tela === 'codigo') break;
      // So o campo de usuario: age apenas em endereco de login, para nao encher campo de busca.
      if (de_novo?.tela === 'usuario' && /login|signin|sign-in|entrar|auth|sso|session/i.test(url)) break;
      if (i === 7) return;
    }
  }
  const r = await entrar(tabId, candidatos[0].id, { automatico: true, prazoMs: 45_000 });
  await avisarNaAba(tabId, r);
}

async function avisarNaAba(tabId: number, r: ResultadoDeEntrar): Promise<void> {
  if (r.entrou || !r.motivo) return;
  try {
    await chrome.action.setTitle({ tabId, title: `${r.login}: ${r.motivo}` });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#b3261e' });
    await chrome.action.setBadgeText({ tabId, text: '!' });
  } catch { /* aba fechou */ }
  ultimoAviso = { quando: Date.now(), login: r.login, motivo: r.motivo };
}
let ultimoAviso: { quando: number; login: string; motivo: string } | null = null;

/** So o painel lateral da propria extensao. Aba (mesmo com a pagina do painel aberta nela) e site ficam de fora. */
const vemDoPainel = (s: chrome.runtime.MessageSender) => s.id === chrome.runtime.id && !s.tab
  && Boolean(s.url?.startsWith(chrome.runtime.getURL('sidepanel.html')));

const ANTIGA: string = '';
interface Exportado {
  pje?: { cpf?: string; senha?: string; segredo?: string };
  oab?: { email?: string; senha?: string };
  contas?: Array<{ nome: string; segredo: string }>;
  sites?: string[];
}
/** A extensao antiga esta ligada e sabe entregar os logins? */
const antigaLigada = async (): Promise<boolean> => ANTIGA !== '' && (await chrome.runtime.sendMessage(ANTIGA, { tipo: 'ponte-oi' }).catch(() => null)) === true;

/** Traz os logins da extensao "PJe - login automatico". Direto de extensao para extensao: nada passa por arquivo nem agente. */
export async function importarDaAntiga(soVer = false): Promise<{ trazidos: string[]; pulados: string[] }> {
  const e = await chrome.runtime.sendMessage(ANTIGA, { tipo: 'ponte-exportar' }).catch(() => null) as Exportado | null;
  if (!e) throw new Error('a extensao "PJe - login automatico" nao respondeu. Ligue e recarregue ela em chrome://extensions e tente de novo');
  const novos: NovoLogin[] = [];
  // PJe: CPF e senha pouco servem, quem entra e o certificado do dono (24/12/2026). Vem so o codigo.
  if (e.pje?.segredo) novos.push({ nome: 'PJe', sites: ['sso.cloud.pje.jus.br'], totp: e.pje.segredo, soCodigo: true });
  if (e.oab?.email && e.oab.senha) novos.push({ nome: 'Portal de Assinaturas da OAB', sites: ['oab.portaldeassinaturas.com.br'], usuario: e.oab.email, senha: e.oab.senha });
  const cobertos = new Set(novos.flatMap((n) => n.sites));
  for (const c of e.contas ?? []) {
    const site = /github/i.test(c.nome) ? ['github.com'] : [];
    site.forEach((h) => cobertos.add(h));
    novos.push({ nome: c.nome, sites: site, totp: c.segredo, soCodigo: true });
  }
  for (const origem of e.sites ?? []) {
    const h = normalizarSite(origem);
    if (!cobertos.has(h)) novos.push({ nome: h, sites: [h] });
  }
  const trazidos: string[] = [];
  const pulados: string[] = [];
  if (soVer) return { trazidos: novos.map((n) => `${n.nome}${n.totp ? ' (codigo)' : ''}${n.senha ? ' (senha)' : ''}`), pulados };
  for (const n of novos) {
    try { await salvarLogin(n); trazidos.push(n.nome); } catch (err) { pulados.push(`${n.nome} (${err instanceof Error ? err.message : err})`); }
  }
  return { trazidos, pulados };
}

type MensagemDoCofre =
  | { type: 'COFRE_ESPERAR'; ms: number }
  | { type: 'COFRE_LISTAR' }
  | { type: 'COFRE_CODIGOS' }
  | { type: 'COFRE_SALVAR'; login: NovoLogin }
  | { type: 'COFRE_APAGAR'; id: string }
  | { type: 'COFRE_ENTRAR'; id: string; tabId: number }
  | { type: 'COFRE_IMPORTAR' };

/** Chamar uma vez no carregamento do service worker. */
export function iniciarCofre(): void {
  chrome.runtime.onMessage.addListener((m: MensagemDoCofre, sender, responder) => {
    if (m?.type === 'COFRE_ESPERAR') {
      setTimeout(() => responder(true), Math.min(Number(m.ms) || 0, 5_000));
      return true;
    }
    if (!m?.type?.startsWith?.('COFRE_') || !vemDoPainel(sender)) return undefined;
    (async () => {
      switch (m.type) {
        case 'COFRE_LISTAR': return { logins: await listarLogins(), aviso: ultimoAviso, antiga: await antigaLigada() };
        case 'COFRE_CODIGOS': return codigosAtuais();
        case 'COFRE_SALVAR': return salvarLogin(m.login);
        case 'COFRE_APAGAR': return apagarLogin(m.id);
        case 'COFRE_ENTRAR': return entrar(m.tabId, m.id);
        case 'COFRE_IMPORTAR': return importarDaAntiga();
        default: throw new Error('pedido desconhecido');
      }
    })().then((dado) => responder({ ok: true, dado }), (err) => responder({ ok: false, erro: err instanceof Error ? err.message : String(err) }));
    return true;
  });

  chrome.tabs.onUpdated.addListener((tabId, mudou, aba) => {
    if (mudou.status !== 'complete' && !mudou.url) return;
    void talvezEntrar(tabId, aba.url).catch((err) => console.warn('[Cofre] automatico falhou:', err));
  });
}
