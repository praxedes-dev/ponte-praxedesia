/**
 * Texto que a pessoa ve na pagina, incluindo o que `body.innerText` nao alcanca: shadow root aberto e iframe da
 * mesma origem (o "texto nao apareceu" com o texto na tela). Vai serializada por executeScript: nada de fora.
 */
export interface PedidoDeTexto {
  procurar?: string;
  caseSensitive?: boolean;
  /** textContent (DOM inteiro, visivel ou nao) em vez de innerText. */
  oculto?: boolean;
  /** Devolver o texto: a partir de `desde` (negativo = cauda), ate `max` caracteres. */
  max?: number;
  desde?: number;
}
export interface TextoLido { achou: boolean; url: string; titulo: string; total: number; texto?: string }

export function lerTexto(p: PedidoDeTexto): TextoLido {
  const partes: string[] = [];
  let documentos = 0;
  const visitar = (raiz: Document | ShadowRoot): void => {
    if (++documentos > 60) return;
    if (raiz instanceof ShadowRoot) {
      for (const e of raiz.children) {
        if (e.tagName === 'STYLE' || e.tagName === 'SCRIPT') continue;
        const t = p.oculto ? e.textContent : (e as HTMLElement).innerText;
        if (t?.trim()) partes.push(t);
      }
    } else if (raiz.body) partes.push((p.oculto ? raiz.body.textContent : raiz.body.innerText) ?? '');
    for (const e of raiz.querySelectorAll('*')) {
      if (e.shadowRoot && e.id !== 'praxedes-agent-ui') visitar(e.shadowRoot);
      else if (e.tagName === 'IFRAME') {
        // Outra origem lanca ou devolve null: a leitura de moldura de outro site e por CDP.
        try {
          const d = (e as HTMLIFrameElement).contentDocument;
          const r = e.getBoundingClientRect();
          if (d && (p.oculto || (r.width > 1 && r.height > 1))) visitar(d);
        } catch { /* outra origem */ }
      }
    }
  };
  visitar(document);
  const texto = partes.join('\n');
  const alvo = p.procurar ?? '';
  const achou = alvo !== '' && (p.caseSensitive ? texto.includes(alvo) : texto.toLowerCase().includes(alvo.toLowerCase()));
  const saida: TextoLido = { achou, url: location.href, titulo: document.title, total: texto.length };
  if (p.max !== undefined) {
    const desde = p.desde ?? 0;
    saida.texto = desde >= 0 && desde < texto.length ? texto.slice(desde, desde + p.max) : texto.slice(-p.max);
  }
  return saida;
}

export interface Mudanca { entrou?: string[]; saiu?: string[]; mais?: number }

/**
 * O que mudou na tela, em linhas. `null` = nada visivel mudou. Teto curto de proposito: e o recibo da acao, nao
 * uma releitura; pagina que muda muito diz quantas linhas ficaram de fora.
 */
export function compararTextos(antes: string, depois: string, tetoLinhas = 20, tetoChars = 1500): Mudanca | null {
  const linhas = (t: string) => t.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1);
  const conta = new Map<string, number>();
  for (const l of linhas(antes)) conta.set(l, (conta.get(l) ?? 0) + 1);
  const entrou: string[] = [];
  for (const l of linhas(depois)) {
    const n = conta.get(l) ?? 0;
    if (n > 0) conta.set(l, n - 1); else entrou.push(l);
  }
  const saiu = [...conta].flatMap(([l, n]) => Array<string>(n).fill(l));
  if (!entrou.length && !saiu.length) return null;
  let gasto = 0;
  const cortar = (ls: string[], teto: number) => {
    const r: string[] = [];
    for (const l of ls) {
      const c = l.length > 200 ? `${l.slice(0, 200)}…` : l;
      if (r.length >= teto || gasto + c.length > tetoChars) break;
      gasto += c.length;
      r.push(c);
    }
    return r;
  };
  const e = cortar(entrou, tetoLinhas);
  const s = cortar(saiu, 6);
  const mais = entrou.length + saiu.length - e.length - s.length;
  return { ...(e.length ? { entrou: e } : {}), ...(s.length ? { saiu: s } : {}), ...(mais > 0 ? { mais } : {}) };
}
