/** Tool de JavaScript arbitrario na pagina. */

export const TOOLS = [
  {
    name: 'browser_javascript',
    description: 'Roda JavaScript na pagina e devolve o retorno. Aceita expressao, comandos, return e await direto. Lista ou tabela: devolva o array pronto, so com os campos necessarios. Texto com aspas ou JSON vai em args, nunca colado no codigo. Na aba do usuario sem permissao so passa leitura. Clique ou submit por JS em botao irreversivel (excluir, assinar, pagar, protocolar) e barrado com [bloqueado], salvo com pedido.',
    inputSchema: {
      type: 'object',
      properties: {
        codigo: { type: 'string', description: 'Expressao ou corpo de funcao.' },
        max_chars: { type: 'number', description: 'Teto de caracteres da resposta; passando dele, corta e avisa o tamanho original.' },
        so_valor: { type: 'boolean', description: 'Devolve apenas o resultado: texto cru se for string, JSON compacto (sem recuo) se for objeto/array.' },
        args: {
          type: 'array',
          items: {},
          description:
            'Valores JSON-serializaveis que o codigo recebe como array `args` (ex.: args[0]). Use '
            + 'para texto com aspas ou quebra de linha em vez de colar o valor dentro de `codigo`; '
            + 'com args presente, codigo vira o CORPO de uma funcao async, entao use return.',
        },
        timeout_ms: {
          type: 'number',
          description:
            'Teto do script NA PAGINA, em ms. Quando estoura, A EXTENSAO desiste de esperar e devolve '
            + 'erro na hora -- medido em 06/09/2026, o parametro nativo do CDP para isto NAO aborta a '
            + 'avaliacao nesta versao do Chrome (uma promise de 3s com timeout_ms:1000 rodou os 3s '
            + 'inteiros e voltou sucesso). Ou seja: o script pode continuar rodando sozinho na pagina '
            + 'ate terminar, mesmo depois de voce ja ter recebido o erro de estouro -- se ele tiver '
            + 'efeito colateral (gravar, navegar, POST), o efeito ainda acontece, so que depois. '
            + 'Padrao: 55000. O transporte espera timeout_ms + 5000, entao suba isto (nao so espere '
            + 'mais) quando o script faz um ciclo AJAX longo. No estouro, a mensagem de erro traz um '
            + 'id_exec -- confira com browser_javascript_conferir se o script chegou a terminar (bem '
            + 'ou com erro) ou ainda esta rodando.',
        },
      },
      required: ['codigo'],
    },
    action: 'cap_js',
    build: (i) => ({ params: { codigo: i.codigo, args: i.args, timeout_ms: i.timeout_ms } }),
    timeout: (i) => (i.timeout_ms ?? 55_000) + 5_000,
    // S1 (20/10/2026): ganha `confirm` no schema (tools/index.js) -- o guarda de clique do JS.
    confirmavel: true,
  },
  {
    name: 'browser_javascript_conferir',
    description:
      'Confere o que aconteceu com uma execucao de browser_javascript que ESTOUROU o timeout_ms — a '
      + 'extensao desiste de esperar, mas o script pode continuar rodando na pagina ate terminar '
      + 'sozinho (ver a mensagem de erro de browser_javascript). Devolve status: "nunca_comecou" '
      + '(id_exec invalido, de outra aba, ou a pagina navegou/recarregou depois do inicio), '
      + '"ainda_rodando", "terminou_ok" ou "terminou_com_erro" (com detalhe do erro). A marca vive na '
      + 'PROPRIA pagina (window.__ponteJs) -- id_exec so serve enquanto a aba nao navegar de novo.',
    inputSchema: {
      type: 'object',
      properties: {
        id_exec: { type: 'string', description: 'O id_exec devolvido na mensagem de erro de estouro do browser_javascript.' },
      },
      required: ['id_exec'],
    },
    action: 'cap_js_conferir',
    build: (i) => ({ params: { id_exec: i.id_exec } }),
  },
];
