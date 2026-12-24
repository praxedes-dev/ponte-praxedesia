import { debuggerManager as dm } from '../../debugger-manager';
import { resolverAlvoDaAcao } from '../../execution-engine';
import type { ActionTarget } from '../../../../shared/types';
import type { ModuloCapacidades } from './registro';

/** Ponteiro em cima do elemento, sem clicar: menu e dica que so abrem assim. O que abriu volta em `mudou`. */
export const modulo: ModuloCapacidades = {
  nome: 'hover',
  capacidades: [{
    nome: 'cap_hover',
    altera: true,
    input: true,
    async executar(ctx) {
      const p = ctx.params as { target?: ActionTarget };
      const r = await resolverAlvoDaAcao({ type: 'click', target: p.target }, ctx.tabId);
      if (!r.ok) throw new Error(`hover: ${r.motivo}`);
      const m = await dm.send<{ result?: { value?: { x: number; y: number } } }>(ctx.tabId, 'Runtime.callFunctionOn', {
        objectId: r.alvo.objectId, returnByValue: true,
        functionDeclaration: `function(){ this.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          var r = this.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }`,
      });
      const c = m?.result?.value;
      if (!c) throw new Error('hover: nao consegui medir o elemento. Releia a pagina.');
      // Dois movimentos: alguns menus so reagem a quem CHEGA no elemento, nao a quem ja nasce nele.
      await dm.send(ctx.tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.max(0, c.x - 5), y: Math.max(0, c.y - 5) });
      await dm.send(ctx.tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
      await new Promise((ok) => { setTimeout(ok, 350); });
      return { ponteiro_em: { x: Math.round(c.x), y: Math.round(c.y) } };
    },
  }],
};
