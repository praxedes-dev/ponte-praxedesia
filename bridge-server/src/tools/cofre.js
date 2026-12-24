/** Login pelo cofre da extensao: o agente diz o nome, a extensao preenche. Nada secreto passa por aqui. */
export const TOOLS = [
  {
    name: 'browser_entrar',
    description:
      'Entra no site da aba atual com um login do cofre do usuário: preenche usuario, senha e codigo de 2 fatores e '
      + 'aperta entrar, sem mostrar nada disso. Abra antes a tela de login. Sem login guardado para o site, a resposta '
      + 'lista os nomes que existem. Se o site recusar, NAO repita (a conta pode ser bloqueada): avise no chat.',
    inputSchema: {
      type: 'object',
      properties: {
        login: { type: 'string', description: 'Nome do login no cofre. So quando houver mais de um para o site.' },
      },
    },
    action: 'cap_entrar',
    build: (i) => ({ params: { login: i.login } }),
    timeout: 90_000,
    confirmavel: true,
    formatar: (d) => `entrei com "${d.login}" (${d.etapas.join(', ')}). Pagina agora: ${d.url ?? '?'}`,
  },
];
