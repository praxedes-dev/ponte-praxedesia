# Ponte PraxedesIA

Deixa o **Claude Code** usar o **seu Chrome de verdade**, aquele que já está aberto e
logado nas suas contas. O Claude abre abas, lê a página, clica, digita, sobe e baixa
arquivos, como você faria, sem cair no bloqueio de "navegador inseguro" do Google. Onde
precisa de login, ele entra pelo cofre da ponte, com senha e 2 fatores, sem nunca ver a senha.

O destaque é o **Google Flow**: com quatro ferramentas, o Claude sobe imagem, gera
imagem ou vídeo, anexa personagem e baixa em 2K, cada uma em **uma chamada só**.

Feita por um advogado que não programava, com o próprio Claude Code. Código aberto
(licença MIT): use, mude e mande melhorias.

---

## O que ela faz

São duas peças que conversam entre si:

- **Extensão do Chrome**: o "braço" dentro do navegador. Não decide nada sozinha.
- **Servidor MCP** (Node): é por onde o Claude Code chama as ferramentas `browser_*`.

Ferramentas principais (todas começam com `browser_`):

| O que | Ferramentas |
|---|---|
| Abas | `tab_open`, `tab_close`, `tabs_list`, `navigate`, `back` |
| Ler a página | `read_page`, `find`, `extract`, `screenshot`, `javascript` |
| Agir | `click`, `hover`, `type`, `press_key`, `scroll`, `form_fill`, `drag` |
| Entrar em site | `entrar` (cofre de senhas e 2 fatores) |
| Arquivos | `upload_file`, `upload_por_clique`, `download`, `save_pdf` |
| Vídeo e imagem | `baixar_midia`, `ler_video` |
| Esperar | `wait_for_text`, `wait_for_change`, `wait_network` |

Vários agentes podem usar a ponte ao mesmo tempo, **cada um na sua aba**, numa janela
própria da ponte. A aba em que você está trabalhando nunca é trocada.

Depois de cada clique ou preenchimento a resposta já diz **o que mudou** na página, então o Claude
não precisa ler a tela inteira de novo.

### 🔑 Cofre de senhas e 2 fatores

No painel lateral da ponte, em **Senhas**, você guarda usuário, senha e o código de 2 fatores
de cada site. A partir daí:

- o agente chama `browser_entrar` e entra sozinho, inclusive com o código de 6 dígitos;
- se você quiser, a ponte também entra sozinha quando **você** abre o site;
- o código de 2 fatores aparece no painel, com botão de copiar, como num aplicativo autenticador;
- para cadastrar um 2 fatores novo, deixe o QR do site na tela e clique em **Ler o QR code da tela**;
- entra com certificado digital ou prefere digitar a senha? Escolha **Só o código**: a ponte não toca na tela de
  senha e põe só o código quando ele for pedido.

As senhas ficam criptografadas dentro do seu Chrome, não saem do computador, e o agente
**nunca as vê**: se uma aparecer na página, a ponte apaga da resposta. O login só é preenchido no
site exato que você cadastrou.

### 🎬 Baixar e "ler" vídeo de qualquer site

- `browser_ler_video`: o Claude **entende** o vídeo. A ponte baixa, transcreve a fala com os tempos e
  devolve pranchas de quadros. Depois ele pode voltar num trecho ("0:12-0:18") para ver de perto.
- `browser_baixar_midia`: baixa vídeo, som e imagem em alta. Funciona nas redes sociais e em site que ninguém
  conhece: se o endereço do vídeo não aparece, a ponte copia o que o player toca, adiantando sem som.

Vídeo com proteção DRM (Netflix e afins) não sai. Precisa de Python, `pip install -U "yt-dlp[default,curl-cffi]" gallery-dl faster-whisper`
e do [ffmpeg](https://ffmpeg.org). Baixe só o que você tem direito de usar.

### ⭐ Google Flow em uma chamada

Com o Flow logado no seu Chrome (plano pago do Google, ex.: Google AI Pro):

| Ferramenta | O que faz |
|---|---|
| `browser_flow_subir` | Sobe imagens ou vídeos para o projeto **sem abrir a janela do Windows** e devolve os IDs |
| `browser_flow_gerar` | Escreve o pedido, envia, espera terminar e devolve o que nasceu. Com `baixar: "2K"`, já baixa tudo no fim (imagem ou vídeo) |
| `browser_flow_incluir` | Anexa ao pedido uma imagem ou personagem do projeto, pelo nome |
| `browser_flow_esperar` | Espera uma geração longa (vídeo) terminar |
| `browser_flow_editar` | Editor do Nano Banana 3: escolhe uma região da imagem e extrai (PNG transparente), tira o fundo, muda a cor, edita por texto ou apaga |
| `browser_flow_saldo` | Mostra quantos créditos a conta tem |
| `browser_flow_baixar` | Baixa imagens em 2K ou vídeos em 720p (`videos: 2` = os 2 mais recentes; vídeo gerado em 360p sai aprimorado), já com o nome que você escolher |

Na prática você só fala com o Claude: *"gera no meu projeto do Flow uma arte 3:4 de um café
na mesa, luz da manhã, e baixa em 2K"*.

Para tirar **bom resultado** (prompt, arte que vira molde, rascunho de layout, custo de cada modelo),
use junto a skill **google-flow**, que está na pasta [`skill-google-flow`](skill-google-flow/) (como instalar no LEIA-ME de lá).

Também tem ferramentas de uma chamada para o **Google AI Studio**
(`browser_aistudio_gerar`, `browser_aistudio_esperar`; com o Nano Banana 3, imagem até 8K e PNG transparente) e para o site do **Gemini**
(`browser_gemini_imagem`, `browser_gemini_video`).

E para o **Gemini Notebook** (o antigo NotebookLM): `browser_notebook_perguntar` faz uma pergunta a um caderno seu e devolve a resposta
com as citações, cada uma com o nome da fonte e o trecho literal; `browser_notebook_listar` mostra cadernos e fontes, e `browser_notebook_fonte`
lê o texto de uma fonte. São rotas internas do site: se o Google mudar algo, a ferramenta avisa em vez de inventar.

### Travas (ligadas por padrão)

- **Pediu, passa.** Excluir, assinar, pagar, protocolar ou mexer em site de banco só acontece se
  você pediu no chat: o Claude repassa a sua frase (`pedido`) e ela fica registrada. O que
  ninguém pediu continua barrado. Não há notificação para clicar, então funciona com você longe do PC.
- **Senha digitada não passa pela ponte.** Login é pelo cofre ou pelo gerenciador do Chrome.
- A aba que **você** está vendo entra em modo **somente leitura**; o Claude só age nela
  se você pedir.
- Janelas nativas do navegador ("tem certeza?") nunca são respondidas sozinhas: a ponte conta ao
  Claude o que está escrito nelas.

---

## Como instalar

Leva uns 10 minutos. Você vai precisar de:

- **Google Chrome** (versão 125 ou mais nova);
- **Node.js 22** ou mais novo ([nodejs.org](https://nodejs.org), botão "LTS");
- **Claude Code** instalado.

### 1. Baixar o código

Baixe este repositório (botão verde **Code → Download ZIP**) e descompacte numa pasta
fixa, por exemplo `Documentos\ponte`. Ou, se usa git:

```
git clone <endereço deste repositório> ponte
```

### 2. Montar a extensão

Abra o terminal **dentro da pasta da ponte** e rode:

```
npm ci
npm run build
```

Isso cria a pasta `.output\chrome-mv3`.

### 3. Instalar a extensão no Chrome

1. No Chrome, abra `chrome://extensions`.
2. Ligue o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e escolha a pasta `.output\chrome-mv3`.
4. Fixe o ícone da ponte na barra do Chrome (ícone de quebra-cabeça → alfinete).

### 4. Instalar o servidor

Ainda no terminal, na pasta da ponte:

```
cd bridge-server
npm ci
```

### 5. Ligar no Claude Code

Troque `CAMINHO` pelo endereço completo da pasta da ponte:

```
claude mcp add praxedes-bridge --scope user -- node "CAMINHO/bridge-server/src/index.js"
```

Exemplo no Windows: `node "C:/Users/voce/Documentos/ponte/bridge-server/src/index.js"`.

### 6. Parear a extensão com o servidor (uma vez só)

1. Abra uma sessão nova do Claude Code e peça qualquer coisa no navegador, por exemplo
   *"abre o google.com pela ponte"*. Na primeira vez o servidor cria um código de pareamento.
2. Veja o código:
   - Windows: `type %USERPROFILE%\.praxedes-bridge-v6\token`
   - macOS/Linux: `cat ~/.praxedes-bridge-v6/token`
3. Clique no ícone da ponte no Chrome. Abre um painel lateral: em **Ajustes**, cole o código e salve.

Pronto. Peça de novo e o Claude vai abrir uma janela da ponte e trabalhar nela.

---

## Dicas

- A janela da ponte trabalha **minimizada**; não precisa ficar olhando para ela.
- O Claude só vê o que está logado **no seu Chrome**. Entre no Flow (ou em qualquer site)
  uma vez, normalmente, antes de pedir.
- Downloads caem na pasta Downloads do Chrome.
- Algo travou? Peça ao Claude `browser_status`: ele mostra se a extensão está conectada.

## Avisos

- Gerar vídeo no Flow gasta crédito da **sua** conta Google.
- Página de "não sou robô": a ponte espera a verificação que passa sozinha e clica uma vez na
  caixinha (Turnstile, reCAPTCHA e hCaptcha). Fotos, letras e peça de arrastar o agente tenta no
  máximo 3 vezes, olhando a tela como você faria; depois chama você. Nada vai para serviço de fora.
- As funções do Flow, do AI Studio e do Gemini dependem da tela desses sites, que muda
  sem aviso. Se parar de funcionar, abra uma *issue* ou mande a correção.

## Para quem programa

- `docs/LEIA-ME-TECNICO.md`: arquitetura (hub e peers, janela da ponte, fila de input).
- `bridge-server/src/`: o servidor MCP. `entrypoints/background/`: a extensão (TypeScript, WXT).
- Porta do hub: `127.0.0.1:8789` (mude com `PRAXEDES_BRIDGE_PORT` no servidor e em
  `entrypoints/background/bridge/index.ts`).

## Licença

MIT. Veja [`LICENSE`](LICENSE).
