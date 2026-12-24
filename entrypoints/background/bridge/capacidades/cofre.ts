import { apagarLogin, entrar, importarDaAntiga, listarLogins, salvarLogin, type NovoLogin } from '../../cofre';
import { siteCasa } from '../../cofre/logica';
import { COMO_PASSAR, financeiroEstaLiberado, hostFinanceiro, liberarFinanceiro } from '../policy';
import type { ModuloCapacidades } from './registro';

/** browser_entrar: o agente usa um login do cofre pelo NOME. Usuario, senha e chave nunca entram na resposta. */
export const modulo: ModuloCapacidades = {
  nome: 'cofre',
  capacidades: [
    {
      nome: 'cap_entrar',
      altera: true,
      async executar(ctx) {
        const p = ctx.params as { login?: string };
        const url = (await chrome.tabs.get(ctx.tabId)).url;
        const todos = (await listarLogins()).filter((l) => l.agente && l.sites.length);
        const doSite = todos.filter((l) => siteCasa(l.sites, url));
        const pedido = p.login?.trim().toLowerCase();
        const achados = pedido ? todos.filter((l) => l.nome.toLowerCase() === pedido) : doSite;
        if (achados.length !== 1) {
          const nomes = (l: typeof todos) => l.map((x) => `"${x.nome}" (${x.sites.join(', ')})`).join('; ');
          throw new Error(achados.length > 1
            ? `ha mais de um login para este site: ${nomes(achados)}. Repita com login:"<nome>".`
            : `nenhum login do cofre ${pedido ? `se chama "${p.login}"` : 'serve para esta pagina'}. `
              + `${todos.length ? `Cadastrados: ${nomes(todos)}.` : 'O cofre esta vazio.'} Para cadastrar, o usuario abre o painel da extensao, aba Senhas.`);
        }
        const banco = hostFinanceiro(url);
        if (banco && ctx.confirm) liberarFinanceiro(ctx.tabId, banco);
        else if (banco && !financeiroEstaLiberado(ctx.tabId, banco)) throw new Error(`[bloqueado] entrar em ${banco}, que e banco ou meio de pagamento. ${COMO_PASSAR}`);
        const r = await entrar(ctx.tabId, achados[0].id);
        if (!r.entrou) throw new Error(`nao entrei com "${r.login}"${r.etapas.length ? ` (fiz: ${r.etapas.join(', ')})` : ''}: ${r.motivo}.`);
        return r;
      },
    },
    {
      // So ESCREVE: cria um login novo. Nao le, nao altera e nao apaga nada do que ja existe. Serve para o dono
      // cadastrar de longe (bridge-server/scripts/cofre-cadastrar.mjs le os valores de arquivo).
      nome: 'cap_cofre_cadastrar_admin',
      executar: (ctx) => {
        const { id: _ignorado, ...novo } = ctx.params as unknown as NovoLogin;
        return salvarLogin(novo);
      },
    },
    {
      // Traz os logins da extensao antiga do dono, de extensao para extensao. So os NOMES voltam. `so_ver` nao grava nada.
      nome: 'cap_cofre_importar_admin',
      async executar(ctx) {
        const r = await importarDaAntiga((ctx.params as { so_ver?: boolean }).so_ver === true);
        const agora = (await listarLogins()).map((l) => ({ nome: l.nome, sites: l.sites, senha: l.temSenha, codigo: l.temCodigo, soCodigo: l.soCodigo === true, auto: l.auto, agente: l.agente }));
        return { ...r, noCofre: agora };
      },
    },
    {
      // So os logins criados pelos testes ("teste <numero>"): nenhum agente apaga login do dono.
      nome: 'cap_cofre_apagar_teste_admin',
      async executar(ctx) {
        const { nome } = ctx.params as { nome?: string };
        const l = /^teste \d+$/.test(nome ?? '') ? (await listarLogins()).find((x) => x.nome === nome) : undefined;
        if (!l) throw new Error('so apago login de teste');
        await apagarLogin(l.id);
        return 'apagado';
      },
    },
  ],
};
