import { compararTextos, lerTexto, type TextoLido } from '../../execution-engine/texto-da-pagina';
import { falhasDesde } from './rede-inspecao';
import type { ContextoCapacidade, ModuloCapacidades, Resultado } from './registro';

/**
 * A acao conta o que mudou na tela: linhas que entraram e sairam, a pagina nova, ou "nada visivel mudou". O agente
 * deixa de reler a pagina inteira depois de cada clique, e o clique sem efeito aparece na hora. Junto vao as
 * respostas de erro do proprio site durante a acao (o "Salvar" que devolveu 500).
 *
 * Roda depois de `assentar` e `confirmar` (ordem em capacidades/index.ts). E anotacao: se falhar, a acao segue.
 */
const MAX_LIDO = 200_000;
const antesDe = new WeakMap<ContextoCapacidade, { inicio: number; lido: TextoLido }>();

function interessa(ctx: ContextoCapacidade): boolean {
  if (['click', 'cap_click_xy', 'cap_form_input', 'cap_dialogo', 'cap_hover'].includes(ctx.acao)) return true;
  return ctx.acao === 'press_key' && /^(enter|return|escape|esc)$/i.test(String((ctx.params as Record<string, unknown>).key ?? ''));
}

async function ler(tabId: number): Promise<TextoLido | null> {
  try {
    const r = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId }, func: lerTexto, args: [{ max: MAX_LIDO }] }),
      // Dialogo nativo aberto ou pagina travada: a anotacao nao espera.
      new Promise<null>((ok) => { setTimeout(() => ok(null), 1_500); }),
    ]);
    return (r?.[0]?.result as TextoLido | undefined) ?? null;
  } catch { return null; }
}

export const modulo: ModuloCapacidades = {
  nome: 'mudou',
  capacidades: [],
  ganchos: {
    async antes(ctx) {
      if (!interessa(ctx)) return;
      const lido = await ler(ctx.tabId);
      if (lido) antesDe.set(ctx, { inicio: Date.now(), lido });
    },
    async depois(ctx: ContextoCapacidade, r: Resultado): Promise<Resultado> {
      const a = antesDe.get(ctx);
      if (!a || !r.ok) return r;
      const d = await ler(ctx.tabId);
      if (!d) return r;
      let mudou: unknown;
      const semHash = (u: string) => u.split('#')[0];
      if (semHash(d.url) !== semHash(a.lido.url)) mudou = { pagina: d.titulo || d.url, comeca: (d.texto ?? '').replace(/\s+/g, ' ').trim().slice(0, 500) };
      else mudou = compararTextos(a.lido.texto ?? '', d.texto ?? '') ?? 'nada visivel mudou';
      const falhas = falhasDesde(ctx.tabId, a.inicio, d.url);
      const base = r.data && typeof r.data === 'object' && !Array.isArray(r.data)
        ? (r.data as Record<string, unknown>)
        : r.data === undefined || r.data === null ? {} : { resultado: r.data };
      return { ...r, data: { ...base, mudou, ...(falhas.length ? { erros_do_site: falhas } : {}) } };
    },
  },
};
