import { debuggerManager as dm } from '../../debugger-manager';
import { loginsDoSite } from '../../cofre';
import { avisarEspera } from '../../painel/avisos';
import type { ContextoCapacidade, ModuloCapacidades, Resultado } from './registro';

/**
 * Tela de login na frente do agente: a resposta diz o proximo passo. Se o cofre tem login para o site, e
 * browser_entrar; se nao tem, o agente pergunta no chat (e o Windows mostra um lembrete simples a quem esta no PC).
 * Uma vez por pagina a cada 2 min, para nao repetir a mesma frase em toda leitura.
 */
const ACOES_OBSERVADAS = new Set(['navigate', 'open_tab', 'read_page', 'extract', 'click', 'cap_click_xy']);
const REPETIR_MS = 2 * 60_000;
const jaDito = new Map<number, { url: string; quando: number }>();
try { chrome.tabs.onRemoved.addListener((id) => { jaDito.delete(id); }); } catch { /* teste sem chrome.tabs */ }

export interface SondaDeLogin { visiveis: number; vazios: number; cadastro: boolean; codigo: boolean }

export const SONDA_LOGIN = `
  function () {
    var ver = function (e) {
      var r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.disabled && !e.readOnly;
    };
    var campos = [].slice.call(document.querySelectorAll('input[type=password]')).filter(ver);
    return {
      visiveis: campos.length,
      vazios: campos.filter(function (e) {
        var auto = false; try { auto = e.matches(':autofill'); } catch (x) {}
        return !e.value && !auto;
      }).length,
      cadastro: campos.some(function (e) { return /new-password/i.test(e.getAttribute('autocomplete') || ''); }),
      codigo: [].slice.call(document.querySelectorAll('input[autocomplete="one-time-code"], input[name="otp"], input[name="app_otp"]')).some(ver),
    };
  }
`;

/** O que a tela pede: senha vazia de login (nao cadastro) ou codigo de 2 fatores. */
export function oQueATelaPede(s: SondaDeLogin | undefined): 'senha' | 'codigo' | null {
  if (!s) return null;
  if (s.visiveis === 1 && s.vazios === 1 && !s.cadastro) return 'senha';
  return s.visiveis === 0 && s.codigo ? 'codigo' : null;
}

export function textoDoLogin(pede: 'senha' | 'codigo', todos: Array<{ nome: string; soCodigo?: boolean }>): string {
  const logins = pede === 'senha' ? todos.filter((l) => !l.soCodigo) : todos;
  const oque = pede === 'senha' ? 'LOGIN' : 'CODIGO DE 2 FATORES';
  if (logins.length === 1) return `a pagina pede ${oque} e o cofre tem "${logins[0].nome}" para este site: chame browser_entrar {}.`;
  if (logins.length) return `a pagina pede ${oque} e o cofre tem mais de um login: chame browser_entrar {login:"<nome>"}. Opcoes: ${logins.map((l) => `"${l.nome}"`).join(', ')}.`;
  if (todos.length) return `a pagina pede LOGIN e aqui quem entra e o usuario (certificado ou senha dele): o cofre guarda so o codigo de 2 fatores de "${todos[0].nome}". Peca no chat para ele entrar; quando a tela do codigo aparecer, a ponte poe o codigo sozinha.`;
  return `a pagina pede ${oque} e nao ha login deste site no cofre. Nao tente digitar: diga ao usuario no chat (ele entra, ou cadastra no painel da extensao, aba Senhas) e siga com o que nao depende disto.`;
}

/** Anota o texto no resultado sem perder o que ele ja traz. */
export function anotarLogin(acao: string, r: Resultado, texto: string): Resultado {
  const d = r.data;
  if (acao === 'extract') return typeof d === 'string' ? { ...r, data: `[aviso] ${texto}\n${d}` } : r;
  if (acao === 'read_page') {
    const base = d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : {};
    const antes = typeof base.aviso === 'string' && base.aviso ? `${base.aviso} | ` : '';
    return { ...r, data: { ...base, aviso: antes + texto } };
  }
  if (d === undefined || d === null) return { ...r, data: { login: texto } };
  if (typeof d === 'object' && !Array.isArray(d)) return { ...r, data: { ...(d as object), login: texto } };
  return r;
}

async function depois(ctx: ContextoCapacidade, r: Resultado): Promise<Resultado> {
  if (!r.ok || !ACOES_OBSERVADAS.has(ctx.acao)) return r;
  try {
    const url = (await chrome.tabs.get(ctx.tabId)).url ?? '';
    const dito = jaDito.get(ctx.tabId);
    if (dito && dito.url === url && Date.now() - dito.quando < REPETIR_MS) return r;
    const res = await Promise.race([
      dm.send<{ result?: { value?: SondaDeLogin } }>(
        ctx.tabId, 'Runtime.evaluate', { expression: `(${SONDA_LOGIN})()`, returnByValue: true },
      ),
      // Arquivo grande chegando prende os comandos da aba; a acao em si ja terminou.
      new Promise<null>((ok) => { setTimeout(() => ok(null), 3_000); }),
    ]);
    const pede = oQueATelaPede(res?.result?.value);
    if (!pede) return r;
    jaDito.set(ctx.tabId, { url, quando: Date.now() });
    const logins = (await loginsDoSite(url)).filter((l) => l.agente);
    if (!logins.length) void avisarEspera(ctx.tabId, pede === 'senha' ? 'página de login sem senha no cofre' : 'código de 2 fatores');
    else if (pede === 'senha' && logins.every((l) => l.soCodigo)) void avisarEspera(ctx.tabId, 'entre com o certificado ou a senha');
    return anotarLogin(ctx.acao, r, textoDoLogin(pede, logins));
  } catch {
    return r; // Aba navegando ou sem CDP: sem aviso, e o comando segue como estava.
  }
}

export const modulo: ModuloCapacidades = { nome: 'espera-login', capacidades: [], ganchos: { depois } };
