/**
 * Aviso do Windows quando um agente fica ESPERANDO o usuário.
 *
 * Duas situacoes chamam `avisarEspera`: captcha que o agente nao venceu (capacidades/desafio.ts) e pagina
 * de login que o cofre nao cobre (capacidades/espera-login.ts). E so um lembrete para quem esta no PC: nada
 * espera por ele, porque o dono pode estar longe. Quem pergunta e o agente, no chat (24/12/2026).
 *
 * Texto: "Ponte esperando você no <site>: <motivo>". Clicar traz a aba/janela
 * para a frente. No maximo 1 aviso por aba a cada 2 minutos (senao uma pagina que
 * le toda hora viraria uma chuva de notificacoes). Liga/desliga no painel
 * (`chrome.storage.local.avisosEspera`, ligado por padrao).
 */


// Nomes amigaveis: o "nome" de cada caderno por site (bridge-server/caderno/*.json), embutido no build.
const CADERNOS: Array<{ nome?: string; dominios?: string[] }> = [];
// Copia publica: sem cadernos de site. Crie bridge-server/caderno/<site>.json e importe aqui se quiser.

/** Pura: host de teste/local nunca vira notificacao (o usuário nao quer ver teste na tela). */
export function ehHostLocal(host: string): boolean {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost') || h.endsWith('.test');
}

/** "PJe e PorAqui do TJ-RO" vira "PJe"; "InfinitePay (site financeiro)" vira "InfinitePay". */
export function abreviarNome(nome: string): string {
  return nome.split(/ \(| e /)[0].trim() || nome;
}

/** Pura: nome do caderno cujo dominio casa com o host; senao o hostname sem porta. */
export function nomeAmigavel(
  host: string,
  cadernos: Array<{ nome?: string; dominios?: string[] }> = CADERNOS,
): string {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  for (const c of cadernos) {
    if (c.nome && c.dominios?.some((d) => h === d.toLowerCase() || h.endsWith(`.${d.toLowerCase()}`))) {
      return abreviarNome(c.nome);
    }
  }
  return h;
}

export const JANELA_ANTIREPETICAO_MS = 2 * 60_000;
export const CHAVE_CONFIG = 'avisosEspera';
const PREFIXO_ID = 'praxedes_espera_';

/** Pura: ja passaram 2 min desde o ultimo aviso desta aba? */
export function podeAvisar(ultimoPorAba: Map<number, number>, tabId: number, agora: number): boolean {
  const ultimo = ultimoPorAba.get(tabId);
  return ultimo === undefined || agora - ultimo >= JANELA_ANTIREPETICAO_MS;
}

/** Pura: o texto da notificacao. O site e o host, nunca a URL inteira. */
export function textoDoAviso(site: string, motivo: string): string {
  return `Ponte esperando você no ${site}: ${motivo}`;
}

/** Pura: o id da notificacao leva o tabId, para o clique achar a aba sem estado em memoria. */
export function idDaNotificacao(tabId: number, agora: number): string {
  return `${PREFIXO_ID}${tabId}_${agora}`;
}
export function tabIdDaNotificacao(id: string): number | null {
  const m = new RegExp(`^${PREFIXO_ID}(\\d+)_`).exec(id);
  return m ? Number(m[1]) : null;
}

export interface RegistroAviso {
  quando: number;
  tabId: number;
  site: string;
  motivo: string;
  /** criada: foi para o Windows; local: host de teste, so registrado (nada na tela); suprimida: antirepeticao; desligada: opcao do painel. */
  resultado: 'criada' | 'local' | 'suprimida' | 'desligada' | 'erro';
  /** O texto exato enviado ao Windows (so quando criada). */
  mensagem?: string;
  erro?: string;
}

const ultimoPorAba = new Map<number, number>();
/** Ultimos avisos tentados (diagnostico e teste). */
export const registroAvisos: RegistroAviso[] = [];

function anotar(r: RegistroAviso): void {
  registroAvisos.unshift(r);
  if (registroAvisos.length > 30) registroAvisos.length = 30;
}

export async function avisosLigados(): Promise<boolean> {
  try {
    const v = (await chrome.storage.local.get(CHAVE_CONFIG))[CHAVE_CONFIG];
    return v !== false;
  } catch {
    return true;
  }
}

/** Barato: da para consultar ANTES de gastar uma sonda na pagina. */
export async function vale(tabId: number): Promise<boolean> {
  return (await avisosLigados()) && podeAvisar(ultimoPorAba, tabId, Date.now());
}

/**
 * Notifica que o agente espera o usuário. `siteAlvo` troca o site mostrado (navegacao barrada: o destino, nao a aba atual). Nunca lanca (aviso e enfeite: nao
 * pode derrubar nem atrasar comando). Devolve true se a notificacao foi criada.
 */
export async function avisarEspera(tabId: number, motivo: string, siteAlvo?: string): Promise<boolean> {
  const agora = Date.now();
  let site = siteAlvo || 'navegador';
  if (!siteAlvo) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url) site = new URL(tab.url).host || site;
    } catch { /* aba sumiu: o aviso sai sem o site */ }
  }

  if (!(await avisosLigados())) {
    anotar({ quando: agora, tabId, site, motivo, resultado: 'desligada' });
    return false;
  }
  if (!podeAvisar(ultimoPorAba, tabId, agora)) {
    anotar({ quando: agora, tabId, site, motivo, resultado: 'suprimida' });
    return false;
  }
  ultimoPorAba.set(tabId, agora);

  const mensagem = textoDoAviso(nomeAmigavel(site), motivo);
  if (ehHostLocal(site)) {
    // Fixture/teste: registra o que SERIA dito, sem mostrar nada ao usuário.
    anotar({ quando: agora, tabId, site, motivo, resultado: 'local', mensagem });
    return false;
  }
  try {
    await new Promise<void>((resolve, reject) => {
      chrome.notifications.create(idDaNotificacao(tabId, agora), {
        type: 'basic',
        title: 'PraxedesIA v6',
        message: mensagem,
        iconUrl: chrome.runtime.getURL('icon-t-128.png'),
        priority: 2,
      }, () => {
        const e = chrome.runtime.lastError;
        if (e) reject(new Error(e.message)); else resolve();
      });
    });
    anotar({ quando: agora, tabId, site, motivo, resultado: 'criada', mensagem });
    return true;
  } catch (err) {
    ultimoPorAba.delete(tabId);
    anotar({ quando: agora, tabId, site, motivo, resultado: 'erro', erro: String(err) });
    return false;
  }
}

/** Clique na notificacao: traz a aba (e a janela, tirando-a do minimizado) para a frente. */
export async function trazerAbaAFrente(notificationId: string): Promise<boolean> {
  const tabId = tabIdDaNotificacao(notificationId);
  if (tabId === null) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    const janela = await chrome.windows.get(tab.windowId);
    // So tira do minimizado; janela normal ou maximizada do usuario mantem o tamanho.
    await chrome.windows.update(tab.windowId, janela.state === 'minimized'
      ? { state: 'normal', focused: true }
      : { focused: true });
    await chrome.tabs.update(tabId, { active: true });
    chrome.notifications.clear(notificationId, () => { void chrome.runtime.lastError; });
    return true;
  } catch {
    chrome.notifications.clear(notificationId, () => { void chrome.runtime.lastError; });
    return false; // a aba foi fechada enquanto a notificacao esperava
  }
}

/** Liga o ouvinte de clique. Chamar uma vez, no carregamento do service worker. */
export function iniciarAvisos(): void {
  chrome.notifications.onClicked.addListener((id) => {
    if (id.startsWith(PREFIXO_ID)) void trazerAbaAFrente(id);
  });
}

/** Ids das notificacoes da ponte que o Chrome ainda tem ativas. */
export function notificacoesAtivas(): Promise<string[]> {
  return new Promise((resolve) => {
    chrome.notifications.getAll((todas) => resolve(Object.keys(todas ?? {}).filter((id) => id.startsWith(PREFIXO_ID))));
  });
}

/** So para teste/diagnostico: limpa a antirepeticao e as notificacoes ativas. */
export async function reiniciarAvisos(): Promise<void> {
  ultimoPorAba.clear();
  registroAvisos.length = 0;
  for (const id of await notificacoesAtivas()) {
    await new Promise<void>((r) => chrome.notifications.clear(id, () => r()));
  }
}
