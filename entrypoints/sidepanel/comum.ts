import { useCallback, useEffect, useState } from 'react';

/** Pede algo ao cofre (background/cofre). Erro vem com a frase pronta para mostrar. */
export function cofre<T>(m: { type: string } & Record<string, unknown>): Promise<T> {
  return new Promise((ok, falhou) => {
    chrome.runtime.sendMessage(m, (r?: { ok: boolean; dado?: T; erro?: string }) => {
      if (chrome.runtime.lastError || !r) falhou(new Error('A extensão não respondeu. Recarregue em chrome://extensions.'));
      else if (r.ok) ok(r.dado as T);
      else falhou(new Error(r.erro ?? 'Não deu certo.'));
    });
  });
}

export const conta = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export const texto = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Botão de duas etapas: o primeiro clique arma por 4 s, o segundo faz. Sem caixa de confirmação. */
export function useDoisCliques(fazer: () => void): [boolean, () => void] {
  const [armado, setArmado] = useState(false);
  useEffect(() => {
    if (!armado) return undefined;
    const t = setTimeout(() => setArmado(false), 4000);
    return () => clearTimeout(t);
  }, [armado]);
  const clicar = useCallback(() => { if (armado) { setArmado(false); fazer(); } else setArmado(true); }, [armado, fazer]);
  return [armado, clicar];
}

export interface AbaAtual { id: number; url: string; host: string; windowId: number }

/** A aba que está na frente nesta janela, acompanhando troca de aba e de endereço. */
export function useAbaAtual(): AbaAtual | null {
  const [aba, setAba] = useState<AbaAtual | null>(null);
  useEffect(() => {
    const ler = async () => {
      const w = await chrome.windows.getCurrent();
      const [t] = await chrome.tabs.query({ active: true, windowId: w.id });
      let host = '';
      try { const u = new URL(t?.url ?? ''); if (/^https?:$/.test(u.protocol)) host = u.hostname; } catch { /* página interna */ }
      setAba(t?.id === undefined ? null : { id: t.id, url: t.url ?? '', host, windowId: t.windowId });
    };
    const agora = () => { void ler(); };
    const mudou = (_: number, m: { url?: string; status?: string }) => { if (m.url || m.status === 'complete') agora(); };
    agora();
    chrome.tabs.onActivated.addListener(agora);
    chrome.tabs.onUpdated.addListener(mudou);
    return () => { chrome.tabs.onActivated.removeListener(agora); chrome.tabs.onUpdated.removeListener(mudou); };
  }, []);
  return aba;
}
