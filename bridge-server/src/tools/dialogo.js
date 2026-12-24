/**
 * Tool do freio de dialogo nativo (obra 04). Ver
 * entrypoints/background/bridge/capacidades/dialogo.ts para o desenho completo.
 */

export const TOOLS = [
  {
    name: 'browser_dialog',
    description:
      'Responde a pergunta nativa (alert, confirm, prompt, "sair sem salvar?") que a pagina abriu e que segura todo comando '
      + 'nesta aba; o erro dos outros comandos traz o texto exato. Responda voce quando a resposta faz parte do que o usuario '
      + 'pediu. Na duvida, pergunte no chat: aceitar errado um "sair sem salvar?" perde o que esta na tela.',
    inputSchema: {
      type: 'object',
      properties: {
        aceitar: {
          type: 'boolean',
          description: 'true = OK; false = Cancelar.',
        },
        texto: {
          type: 'string',
          description: 'Para prompt(): o texto a digitar. Ignorado em alert/confirm/beforeunload.',
        },
      },
      required: ['aceitar'],
    },
    action: 'cap_dialogo',
    build: (i) => ({ params: { aceitar: i.aceitar, texto: i.texto } }),
  },
];
