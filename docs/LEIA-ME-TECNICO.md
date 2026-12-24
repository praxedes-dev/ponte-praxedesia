# PraxedesIA — ponte entre os agentes locais e o Chrome real

Extensão Chrome + servidor MCP que dá aos agentes deste PC (Claude Code, OpenCode, Codex)
acesso ao **Chrome de verdade**: o que já está aberto, logado, com as sessões e a reputação
de perfil que os sites reconhecem.

Ela não decide nada. Quem decide é o agente do outro lado; a extensão é o braço.

## Por que existe

A extensão Claude in Chrome deixou de estar conectada neste PC. O plano B óbvio —
Playwright por `connectOverCDP` — está bloqueado: desde o Chrome 136 o
`--remote-debugging-port` é recusado no perfil padrão, e só funcionaria num perfil separado,
deslogado de tudo. A PraxedesIA roda **dentro** do Chrome já aberto, com `chrome.debugger`,
e contorna exatamente esse bloqueio.

## Como funciona

```
Claude Code ⇄ stdio ⇄┐
OpenCode    ⇄ stdio ⇄┤ hub WS 127.0.0.1:8789 ⇄ extensão ⇄ chrome.debugger ⇄ abas
Codex       ⇄ stdio ⇄┘
```

Cada agente sobe seu próprio servidor MCP. O primeiro a bindar a porta 8789 vira **hub** e
conversa com a extensão; os demais viram **peers** e são roteados por ele. Se o hub morre,
outro assume em cerca de 1 s e as abas dos agentes continuam abertas. **Não há daemon para manter no ar** — nada de PM2.

## Cada agente tem a sua aba, numa janela da ponte

A ponte **não usa a aba do usuário**. No primeiro comando, cada agente ganha uma aba própria
dentro de **uma janela da ponte**, compartilhada por todos os agentes. Duas sessões abertas
não navegam uma em cima da outra, e o que o usuário está vendo nunca é trocado por um link
que o agente precisava abrir.

A janela **lembra onde foi deixada**: o usuário a arrasta uma vez para o canto ou monitor que
menos incomoda e ela volta lá sempre. Ela nasce com foco e o devolve em seguida — criada sem
foco ela nunca é pintada, e aba não pintada ignora clique.

Como todos dividem a janela e clicar exige a aba ativa nela, o input passa por uma **fila**:
sem isso, dois agentes clicando juntos ativariam a aba um do outro.

**Janela coberta funciona.** Testado com a janela da ponte inteira atrás da janela do usuário
maximizada: o clique chegou e navegou. O usuário pode trabalhar por cima dela sem que o agente
perca a capacidade de clicar. Existe um fallback desligado (`focarParaClicar` no storage) para
o caso de algum ambiente suspender a pintura de janela coberta; até hoje não foi preciso.

### "Olha isso aqui": a aba do usuário é somente leitura

`browser_use_current_tab` aponta para a aba que o usuário está vendo, e `browser_use_tab`
para uma aba específica dele (PJe já logado, por exemplo). As duas entram em **modo somente
leitura**: ler, procurar, extrair, screenshot e JS funcionam; navegar, clicar, digitar, rolar
e preencher ficam **barrados**. Um erro do agente não pode custar a aba em que o usuário
trabalha. Só quando ele pedir explicitamente para agir ali, o agente repete com
`permitir_acao: true`. `browser_use_own_tab` volta para a aba própria.

O histórico desse desenho está no diário interno do projeto (não incluído nesta cópia): foi a segunda reversão. Grupo por agente
exigia foco e acumulava grupo; aba corrente resolveu isso e criou a colisão entre sessões e a
troca da aba do usuário. Cada versão corrigiu o sintoma da anterior; esta ataca a raiz —
compartilhar o que é do usuário.

## Instalação

1. `cd bridge-server && npm install`
2. Na raiz: `npm run build`
3. Em `chrome://extensions`, ligar o **Modo de desenvolvedor** e **Carregar sem compactação**
   apontando para `.output/chrome-mv3`
4. Pegar o token em `~/.praxedes-bridge-v6/token` e colar no painel da extensão (ícone na barra)
5. Registrar nos agentes:

```bash
claude mcp add --scope user praxedes-bridge -- node "<pasta-do-projeto>\bridge-server\src\index.js" --name "Claude Code"
```

No OpenCode, o bloco equivalente já está em `~/.config/opencode/opencode.jsonc`.

## O que ela faz que a extensão do Claude não faz

O servidor MCP roda no Windows e **tem disco** — extensão nenhuma tem. Daí vêm:

| Tool | Para quê |
|---|---|
| `browser_upload_file` | Anexar um arquivo do disco direto no formulário do site |
| `browser_download` | Baixar com a sessão logada, gravando onde você escolher |
| `browser_save_pdf` | Comprovante de protocolo em PDF de verdade, não print |
| `browser_cookies` | Exportar a sessão como header pronto para `curl` |
| `browser_emulate_device` | Testar layout mobile sem Playwright |
| `browser_use_tab` | Trabalhar numa aba que você já abriu e logou |
| `browser_javascript` | Rodar JS na página, no contexto real, e receber o retorno |
| `browser_form_input` | `select`, checkbox e radio pelo valor |
| `browser_wait_for_change` | Esperar a página crescer e estabilizar |

## Leitura de página é barata de propósito

`browser_read_page` vem no modo **interativo**: só o que dá para clicar ou preencher, uma
linha por elemento com a ref. `browser_find` procura por descrição e devolve só os
candidatos. Medido no g1.globo.com: árvore inteira ~5.268 tokens, modo padrão ~2.024,
`find` ~27.

## Trava: o que você pediu passa, o que ninguém pediu para

Botão que parece irreversível ("excluir", "pagar", "assinar", "protocolar") e site de banco são barrados se o agente
chegar neles por conta própria. Quando foi o usuário que pediu, o agente passa a frase dele em `pedido` e a ação segue na
primeira chamada:

```
browser_click { "text": "Excluir rascunho", "pedido": "pode apagar o rascunho de ontem" }
```

- A frase fica na auditoria (`bridge_auditoria` mostra quem fez o quê, e a pedido de quê).
- Sem pedido, o agente recebe o motivo e pergunta no chat. **Nada espera clique no Windows**: o dono pode estar longe do PC.
- Banco: um pedido libera aquele site, naquela aba, por 15 min. Pagar ou transferir exige o próprio pedido.
- A trava lê o texto real do elemento no DOM antes do clique e casa palavra inteira em texto com cara de botão. Conversa
  que só contém "pagar" não conta.
- Campo de senha não passa nem com pedido: para isso existe o cofre.

## Cofre: senha e código de 2 fatores

O painel da extensão guarda os logins (aba **Senhas**). Cada um tem site, usuário, senha e, se houver, a chave do
Authenticator. Dá para cadastrar o 2 fatores lendo o QR code que o site mostra, direto da tela.

- **Para o dono:** ao abrir a tela de login, a extensão preenche, põe o código e entra. O código também aparece no painel.
- **Para o agente:** `browser_entrar` usa o login pelo nome. Ele nunca vê a senha, e qualquer resposta que a contenha volta
  com `[senha do cofre]`.
- O login só funciona no endereço exato cadastrado, em https. Senha recusada não é repetida em laço, para não bloquear a conta.
- Fica cifrado neste perfil do Chrome (AES-GCM, chave não extraível). Remover a extensão apaga o cofre.
- Isso protege contra o agente e contra quem copiar o arquivo do perfil, não contra quem já controla o Chrome.

Cadastrar de longe, por arquivo: `node bridge-server/scripts/cofre-cadastrar.mjs --nome GitHub --site github.com --senha-de arquivo.txt`.

## A resposta da ação já diz o que mudou

Clique, Enter e escolha devolvem `mudou`: as linhas que entraram e saíram da tela, a página nova, ou "nada visivel mudou".
Se o próprio site respondeu com erro (4xx, 5xx), vem em `erros_do_site`. O agente não precisa reler a página a cada passo.

A leitura e o texto extraído incluem iframe da mesma origem e shadow DOM. `browser_javascript` aceita expressão, `return` e
`await` direto.

## Vídeo e imagem de qualquer site

`browser_baixar_midia` desce por camadas até uma dar certo (`bridge-server/src/midia.js`):

1. yt-dlp e gallery-dl sem login;
2. os mesmos com os cookies do Chrome (arquivo temporário, apagado no fim);
3. o que a aba carregou: lista HLS/DASH, arquivo do player, player embutido, ficha e código da página;
4. o mesmo endereço buscado por dentro do Chrome, para site que recusa quem não é o navegador;
5. captura do MediaSource: a página recarrega com uma cópia ligada, e o vídeo avança sem som até o fim.

`browser_ler_video` usa isso, transcreve a fala no próprio computador (faster-whisper) e devolve pranchas de quadros com o tempo
de cada um. Com `arquivo` e `trecho`, volta num momento e mostra de perto. Vídeo com DRM não sai, e a resposta diz.

Instalar: `pip install -U "yt-dlp[default,curl-cffi]" gallery-dl faster-whisper` e o ffmpeg no PATH.

## Captcha

A ponte espera a verificação que passa sozinha (até 15 s) e clica uma vez na caixinha. Se sobrar desafio de imagem, o
agente olha e tenta com clique normal, no máximo 3 vezes, e depois mostra a tela ao dono no chat. Nada vai a serviço de fora.

## Desenvolvimento

```bash
npm run build:seguro && node bridge-server/test/reload.js   # compila e recarrega a extensão no Chrome
cd bridge-server
node test/todos.js unit    # sem Chrome, em paralelo
node test/todos.js vivo    # com a extensão conectada, um por vez
node test/painel-print.mjs # fluxo e fotos do painel, num Chrome separado
```

## Armadilhas que já custaram caro

- **Input exige aba renderizada.** Aba em segundo plano aceita navegação, leitura e até
  screenshot, mas **ignora clique** — e a ação ainda retorna sucesso. Por isso, antes de
  qualquer input, a ponte ativa a aba do agente *na janela da ponte* (nunca na do usuário),
  passando por uma fila para dois agentes não ativarem a aba um do outro.
  `Page.setWebLifecycleState` foi testado e **não** resolve: aba em segundo plano ignora
  evento de mouse mesmo com o ciclo de vida ativo. Janela criada com `focused: false` também
  não pinta — ela precisa nascer com foco e devolvê-lo.
- **O Chrome recusa agrupar aba de janela sem foco.** Foi o que condenou o desenho de grupo
  por agente. Fica registrado para ninguém tentar de novo.
- **A extensão não pode aparecer na leitura que ela mesma faz.** O indicador visual ("Agente
  rodando") era um `<div>` no body, então entrava em `document.body.innerText` — que é justamente
  o que `wait_for_text`, `wait_for_change` e `extract` leem. Em 19/08/2026 isso travou um
  `wait_for_text {text:"Agente rodando", present:false}` por 180s: quem mandava desenhar a pílula
  era o próprio `wait_for_text`, e ninguém mandava apagar. Hoje a UI vive num **shadow root
  fechado**, fora do `<body>` e com `aria-hidden` — invisível para innerText, para a árvore de
  acessibilidade e para o screenshot, sem sumir da tela do usuário. Quem acende e apaga é a ponte,
  por comando. **Nada da extensão pode nascer fora desse shadow root.**
- **`chrome.scripting` roda no mundo isolado**, onde a CSP proíbe avaliar string como
  código. JS de página vai por `Runtime.evaluate` do CDP.
- **`replMode` no `Runtime.evaluate` quebra a serialização**: todo objeto volta `{}`. Por isso o valor vem por
  referência e é copiado num segundo passo.
- **A árvore de acessibilidade lista cada `<option>` como elemento próprio**, então a ref que
  chega costuma ser da opção e não do `select`. `form_input` sobe sozinho para o select.
- **DevTools aberto na mesma aba conflita** com `chrome.debugger`.
- A barra "PraxedesIA está depurando este navegador" fica permanente. É inofensiva.
- **Aba do agente fechada por fora não troca em silêncio.** O comando seguinte **falha alto**
  ("[aba trocou] sua aba (X) nao existe mais… abri outra (Y)") e o agente precisa navegar de
  novo. Em 03/09/2026 a versão anterior trocou calada para a aba em que o usuário tinha um
  cadastro do PJe aberto; uma aba nova em branco, calada, faria estrago parecido — o agente
  leria `about:blank` achando que era a página anterior.
- **`bridge_limpar` fecha só aba órfã.** Havia um `tudo` que esvaziava o conjunto inteiro de
  abas da ponte; com cinco agentes no mesmo Chrome, um limpando derrubava os outros.
- **`browser_tab_switch` para aba que não é da ponte entra em somente leitura**, igual a
  `browser_use_tab`. Era o último caminho até a aba do usuário que nascia em modo ação.
- **Servidor MCP antigo com extensão nova** recebe "capacidade desconhecida" com a instrução
  de reiniciar a sessão do agente. Os nomes de 19/08 (`cap_janela_propria`,
  `cap_voltar_aba_corrente`) têm alias por uma versão.
