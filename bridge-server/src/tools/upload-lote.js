/**
 * Upload em lote que nao mente (obra 05).
 *
 * `browser_upload_batch` substitui o ciclo manual de cinco passos por lote da
 * skill protocolo-pje-ponte (§4.1): reacha o input a cada lote (a ref antiga
 * expira e "funciona" sem anexar nada) e confere a lista real da pagina, na
 * ordem, antes de seguir para o proximo lote.
 *
 * `browser_upload_verify` le o check verde pela OPACITY, nao pelo `<select>`
 * de tipo — que MENTE (documento sem tipo aplicado nao existe no servidor
 * mesmo aparecendo na tela).
 */
import { existsSync } from 'node:fs';

export const TOOLS = [
  {
    name: 'browser_upload_batch',
    description: 'Anexa arquivos em lotes num campo de upload, reachando o input a cada lote, e confere nome a nome na lista da pagina (seletores padrao: Dropzone do PJe). Para no primeiro lote que perder arquivo. Prova que ENTROU na lista, nao o tipo: no PJe aplique o tipo e confira com browser_upload_verify antes de assinar. Outro site: passe conferir_lista:false, ou seletor_item/seletor_nome; "nao apareceu" com seletor padrao nao prova falha. Input de arquivo unico volta com lista:"inexistente": confira na tela.',
    inputSchema: {
      type: 'object',
      properties: {
        caminhos: {
          type: 'array',
          items: { type: 'string' },
          description: 'Caminhos completos dos arquivos no Windows, na ordem em que devem ser anexados.',
        },
        seletor_input: {
          type: 'string',
          description:
            'Seletor CSS do input de arquivo. Padrao "input[type=file][multiple]" — o de MULTIPLOS '
            + 'anexos; o input singular (sem "multiple") e o documento principal, outro campo.',
        },
        tamanho_lote: { type: 'number', description: 'Quantos arquivos por lote. Padrao 10.' },
        seletor_item: {
          type: 'string',
          description: 'Seletor de cada item da lista apos anexar. Padrao ".dz-preview" (Dropzone).',
        },
        seletor_nome: {
          type: 'string',
          description: 'Seletor do nome dentro do item. Padrao "[data-dz-name]".',
        },
        timeout_lote_ms: {
          type: 'number',
          description: 'Teto de espera por lote ate os arquivos aparecerem na lista, em ms. Padrao 30000.',
        },
        conferir_lista: {
          type: 'boolean',
          description:
            'false em site que NAO e o PJe (Gemini, Portal OAB, formulario comum): entrega os arquivos ao '
            + 'input e volta na hora, com lista:"inexistente" e o que o input recebeu (no_input), sem esperar '
            + 'timeout_lote_ms por uma lista de Dropzone que nao existe. Quem prova que o site aceitou e a tela. '
            + 'Padrao true (confere nome a nome: e o que protege os anexos do PJe).',
        },
        forcar: {
          type: 'boolean',
          description:
            'Ignora o pre-voo que barra nome de arquivo >= 80 caracteres (recusado EM SILENCIO pelo '
            + 'PJe) e tenta anexar mesmo assim. Use so para confirmar o diagnostico — o relatorio '
            + 'volta como erro, com o que entrou e o que nao.',
        },
      },
      required: ['caminhos'],
    },
    action: 'cap_upload_lote',
    build: (i) => {
      const caminhos = Array.isArray(i.caminhos) ? i.caminhos.map(String) : [];

      // O servidor MCP roda no Windows e TEM disco; a extensao nao. Falhar
      // aqui, antes de mandar qualquer coisa para a extensao, poupa um lote
      // inteiro de espera so para descobrir que o caminho estava errado.
      const semArquivo = caminhos.filter((c) => !existsSync(c));
      if (semArquivo.length > 0) {
        throw new Error(
          `arquivo(s) nao encontrado(s) no disco — nada foi enviado para a extensao: ${semArquivo.join(', ')}`,
        );
      }

      return {
        params: {
          caminhos,
          seletor_input: i.seletor_input,
          tamanho_lote: i.tamanho_lote,
          seletor_item: i.seletor_item,
          seletor_nome: i.seletor_nome,
          timeout_lote_ms: i.timeout_lote_ms,
          forcar: i.forcar,
          conferir_lista: i.conferir_lista,
        },
      };
    },
    // Varios lotes, cada um podendo esperar o teto inteiro: o timeout do
    // TRANSPORTE (link.send) precisa cobrir a soma, com folga para o attach e
    // a ida-e-volta de cada evaluate — senao a ponte desiste antes da
    // extensao terminar (armadilha nomeada na obra 16, vale aqui tambem).
    timeout: (i) => {
      const total = Array.isArray(i.caminhos) ? i.caminhos.length : 0;
      const tamanhoLote = Number(i.tamanho_lote) || 10;
      const timeoutLote = Number(i.timeout_lote_ms) || 30_000;
      const lotes = Math.max(1, Math.ceil(total / tamanhoLote));
      return lotes * timeoutLote + 30_000;
    },
  },
  {
    name: 'browser_upload_verify',
    description: 'Confere no PJe o check verde de cada anexo (opacity do marcador do Dropzone). Nao confie no <select> de tipo: ele aparece preenchido mesmo quando o servidor nao gravou. So le. Em outro site passe seletor_item/seletor_ok/seletor_nome.',
    inputSchema: {
      type: 'object',
      properties: {
        seletor_item: {
          type: 'string',
          description: 'Seletor de cada item da lista. Padrao ".dz-preview".',
        },
        seletor_ok: {
          type: 'string',
          description: 'Seletor do marcador de sucesso dentro do item. Padrao ".dz-success-mark".',
        },
        seletor_nome: {
          type: 'string',
          description: 'Seletor do campo com o nome gravado. Padrao \'input[id$=":descDoc"]\'.',
        },
        seletor_nome_fallback: {
          type: 'string',
          description: 'Seletor alternativo se o principal nao existir na pagina. Padrao "[data-dz-name]".',
        },
      },
    },
    action: 'cap_upload_conferir',
    build: (i) => ({
      params: {
        seletor_item: i.seletor_item,
        seletor_ok: i.seletor_ok,
        seletor_nome: i.seletor_nome,
        seletor_nome_fallback: i.seletor_nome_fallback,
      },
    }),
  },
];
