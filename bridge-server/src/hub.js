import { EventEmitter } from 'node:events';
import { WebSocketServer, WebSocket } from 'ws';
import { consumoDaMedicao, arquivarMedicao } from './consumo.js';

export const HOST = '127.0.0.1';
export const PORT = Number(process.env.PRAXEDES_BRIDGE_PORT || 8789);

const HEARTBEAT_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Transporte da ponte, com auto-eleicao de hub.
 *
 * Quem consegue bindar a porta vira HUB: aceita a conexao da extensao e
 * roteia os comandos dos demais agentes. Quem nao consegue bindar vira PEER
 * e manda seus comandos pelo hub. Assim nao existe daemon separado para
 * ninguem lembrar de subir, e varios agentes usam o mesmo Chrome ao mesmo tempo.
 *
 * Eventos emitidos: 'role' (hub|peer), 'extension' (true|false), 'push' (evento
 * vindo da extensao), 'log'.
 */
export class BridgeLink extends EventEmitter {
  constructor({ clientId, name, token }) {
    super();
    this.clientId = clientId;
    this.name = name;
    this.token = token;

    this.role = null;
    /** Comandos meus aguardando resposta: id -> {resolve, reject, timer, ext} */
    this.pending = new Map();

    // Perfil ativo DESTA sessao (hub ou peer). Sessao que nunca chamou
    // usarPerfil() fica em "padrao" — o que ja existia antes de perfis
    // multiplos, para nao mudar nada de quem nao escolher (item 3 do desenho).
    this.perfilAtivo = 'padrao';

    // Estado de hub
    this.wss = null;
    // perfil -> ws da extensao daquele perfil. Reconexao do MESMO perfil
    // substitui a conexao antiga dele; perfil diferente convive (item 2).
    this.extensoes = new Map();
    this.peers = new Map(); // clientId -> ws
    // Comando de peer em andamento: id -> { peer, ext }. Sem isto, extensao que cai com o comando no meio so
    // devolvia erro ao hub; o peer (quase todo agente) ficava parado ate o prazo, de 60 s a 5 min.
    this.rotas = new Map();

    // Estado de peer
    this.upstream = null;
    this.reconnectTimer = null;

    // OCIOSO (20/10/2026): processo adormecido -- sem socket, sem timers. `acordar()`
    // religa. Enquanto true, nenhuma reeleicao automatica pode religar sozinha.
    this.suspenso = false;
  }

  get connected() {
    if (this.role === 'hub') return this.extensoes.size > 0;
    return this.upstream?.readyState === WebSocket.OPEN;
  }

  /**
   * Escolhe o perfil (extensao/Chrome) que recebe os comandos desta sessao a
   * partir de agora. Sem chamar isto, fica em "padrao" — item 3 do desenho:
   * o agente escolhe, nunca o hub decide por ele.
   */
  usarPerfil(perfil) {
    const nome = String(perfil ?? '').trim();
    this.perfilAtivo = nome || 'padrao';
    return this.perfilAtivo;
  }

  async start() {
    this.suspenso = false;
    try {
      await this.#becomeHub();
    } catch (err) {
      if (err?.code !== 'EADDRINUSE') { this.#scheduleReelection(); throw err; }
      await this.#becomePeer();
    }
  }

  // ---------------------------------------------------------------- hub

  #becomeHub() {
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host: HOST, port: PORT });

      const onError = (err) => {
        wss.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        wss.removeListener('error', onError);
        this.wss = wss;
        this.role = 'hub';
        this.emit('role', 'hub');
        this.emit('log', `hub no ws://${HOST}:${PORT}`);

        wss.on('error', (e) => this.emit('log', `erro no hub: ${e.message}`));
        wss.on('connection', (ws) => this.#onHubConnection(ws));
        this.#startHeartbeat();
        resolve();
      };

      wss.once('error', onError);
      wss.once('listening', onListening);
    });
  }

  #onHubConnection(ws) {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });

    ws.once('message', (raw) => {
      let hello;
      try {
        hello = JSON.parse(raw.toString());
      } catch {
        return ws.close(1008, 'hello invalido');
      }

      if (hello.type !== 'hello' || hello.token !== this.token) {
        this.emit('log', 'conexao recusada: token invalido');
        return ws.close(1008, 'token invalido');
      }

      if (hello.role === 'extension') {
        // Nome do perfil: quem nao configurou nada nas opcoes da extensao cai
        // em "padrao" — o pessoal, comportamento de hoje. `instanceId` e
        // gerado uma vez por instalacao (chrome.storage daquele perfil, nunca
        // muda sozinho) e serve so para distinguir "e a MESMA extensao
        // reconectando" (substitui, igual sempre foi) de "sao DUAS extensoes
        // diferentes com o mesmo nome de perfil" (recusa a segunda — nunca
        // silencioso, que e o defeito que este desenho existe para fechar).
        const perfil = String(hello.perfil || '').trim() || 'padrao';
        const instanceId = hello.instanceId || null;
        const atual = this.extensoes.get(perfil);

        if (
          atual?.readyState === WebSocket.OPEN
          && instanceId && atual.instanceId && atual.instanceId !== instanceId
        ) {
          this.emit('log', `conexao recusada: perfil "${perfil}" ja esta em uso por outra extensao`);
          ws.send(JSON.stringify({
            type: 'welcome', role: 'hub',
            erro: `perfil "${perfil}" ja esta em uso por outra extensao — escolha outro nome nas opcoes da extensao`,
          }));
          return ws.close(1008, `perfil "${perfil}" ja em uso`);
        }

        if (atual) {
          this.#falharDaExtensao(atual);
          atual.close(1000, 'substituida');
        }
        ws.role = 'extension';
        ws.perfil = perfil;
        ws.instanceId = instanceId;
        this.extensoes.set(perfil, ws);
        this.emit('extension', true);
        this.emit('log', `extensao conectada: perfil "${perfil}"`);
      } else {
        ws.role = 'peer';
        ws.clientId = hello.clientId;
        ws.name = hello.name;
        this.peers.set(hello.clientId, ws);
        this.emit('log', `agente conectado: ${hello.name || hello.clientId}`);
      }

      ws.send(JSON.stringify({
        type: 'welcome',
        role: 'hub',
        extensionOnline: this.extensoes.size > 0,
        perfis: [...this.extensoes.keys()],
      }));
      // Extensao nova recebe a lista; agente novo avisa as extensoes ja conectadas.
      if (ws.role === 'extension') this.#enviarAgentes(ws);
      else this.#avisarAgentes();
      ws.on('message', (data) => this.#onHubMessage(ws, data));
      ws.on('close', (codigo) => this.#onHubClose(ws, codigo));
    });
  }

  #consumoCache = null;

  #onHubMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    // Peer perguntando o estado da ponte. Sem isto ele nao tem como saber se a
    // extensao esta conectada, porque quem fala com ela e o hub.
    if (msg.type === 'status' && ws.role === 'peer') {
      return ws.send(JSON.stringify({
        type: 'result',
        id: msg.id,
        ok: true,
        result: {
          extensaoConectada: this.extensoes.size > 0,
          perfis: [...this.extensoes.keys()],
          hub: { clientId: this.clientId, name: this.name, pid: process.pid },
          agentes: [...this.peers.values()].map((p) => ({ clientId: p.clientId, name: p.name })),
        },
      }));
    }

    // Comando vindo de outro agente: repassa para a extensao do perfil ativo
    // DAQUELE agente, mantendo o dono. Nunca cai para "qualquer uma que
    // estiver ligada" — perfil sem extensao falha alto (item 4).
    if (msg.type === 'cmd' && ws.role === 'peer') {
      const perfil = msg.perfil || 'padrao';
      const ext = this.extensaoDo(perfil);
      if (!ext) {
        return ws.send(JSON.stringify({
          type: 'result', id: msg.id, ok: false,
          error: `extensao do perfil "${perfil}" nao esta conectada — confira browser_status ou troque de perfil`,
        }));
      }
      this.rotas.set(msg.id, { peer: ws, ext });
      return ext.send(JSON.stringify({ ...msg, clientId: ws.clientId }));
    }

    // O agente desistiu (prazo ou Esc): a extensao nao despacha o que ainda nao comecou.
    if (msg.type === 'cancelar' && ws.role === 'peer') {
      const rota = this.rotas.get(msg.id);
      this.rotas.delete(msg.id);
      if (rota?.ext.readyState === WebSocket.OPEN) rota.ext.send(JSON.stringify({ type: 'cancelar', id: msg.id }));
      return;
    }

    if (ws.role !== 'extension') return;

    // Painel da extensao pedindo o consumo agregado de medicao.jsonl (cache de 5 s: o painel pergunta de tempos em tempos).
    if (msg.type === 'consumo') {
      const agora = Date.now();
      if (!this.#consumoCache || agora - this.#consumoCache.em > 5_000) {
        let dados;
        try { dados = consumoDaMedicao(); } catch (err) { dados = { erro: String(err?.message ?? err) }; }
        this.#consumoCache = { em: agora, dados };
      }
      return ws.send(JSON.stringify({ type: 'consumo', id: msg.id, dados: this.#consumoCache.dados }));
    }

    // Botao "Zerar contadores" do painel: arquiva o medicao.jsonl com a data e recomeca vazio.
    if (msg.type === 'zerar_consumo') {
      let dados;
      try { dados = { ok: true, ...arquivarMedicao() }; } catch (err) { dados = { ok: false, erro: String(err?.message ?? err) }; }
      this.#consumoCache = null;
      return ws.send(JSON.stringify({ type: 'zerar_consumo', id: msg.id, dados }));
    }

    // Resposta da extensao: minha, ou de um agente que eu roteio.
    if (msg.type === 'result' || msg.type === 'prorrogar') {
      if (!msg.clientId || msg.clientId === this.clientId) {
        return msg.type === 'result' ? this.#settle(msg) : this.#prorrogar(msg);
      }
      if (msg.type === 'result') this.rotas.delete(msg.id);
      const peer = this.peers.get(msg.clientId);
      if (peer?.readyState === WebSocket.OPEN) peer.send(JSON.stringify(msg));
      return;
    }

    // Evento espontaneo (console, rede, navegacao): entrega ao dono da aba.
    if (msg.type === 'push') {
      if (!msg.clientId || msg.clientId === this.clientId) this.emit('push', msg);
      const peer = msg.clientId ? this.peers.get(msg.clientId) : null;
      if (peer?.readyState === WebSocket.OPEN) peer.send(JSON.stringify(msg));
    }
  }

  /** A extensao caiu ou foi trocada: todo comando que estava com ELA falha na hora, meu ou de outro agente. */
  #falharDaExtensao(ext) {
    const motivo = 'a extensao caiu com o comando em andamento: ele PODE ter executado. Releia a pagina antes de repetir';
    for (const [id, entry] of [...this.pending]) {
      if (entry.ext !== ext) continue;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new Error(motivo));
    }
    for (const [id, rota] of [...this.rotas]) {
      if (rota.ext !== ext) continue;
      this.rotas.delete(id);
      if (rota.peer.readyState === WebSocket.OPEN) rota.peer.send(JSON.stringify({ type: 'result', id, ok: false, error: motivo }));
    }
  }

  #onHubClose(ws, codigo) {
    if (ws.role === 'extension') this.#falharDaExtensao(ws);
    // So limpa o mapa se esta conexao AINDA e a dona do perfil dela — uma
    // substituicao (mesmo perfil reconectando) ja trocou a entrada do mapa
    // antes de fechar a antiga; sem este confere, o close tardio da conexao
    // VELHA apagaria a NOVA que acabou de assumir. Uma queda de perfil nunca
    // pode derrubar o outro perfil (item 5 do desenho).
    if (ws.role === 'extension' && this.extensoes.get(ws.perfil) === ws) {
      this.extensoes.delete(ws.perfil);
      this.emit('extension', this.extensoes.size > 0);
      this.emit('log', `extensao desconectada: perfil "${ws.perfil}"`);
    }
    if (ws.role === 'peer') {
      for (const [id, rota] of [...this.rotas]) if (rota.peer === ws) this.rotas.delete(id);
      // Fechamento atrasado de um agente que ja voltou por outra conexao: a nova e que vale.
      if (this.peers.get(ws.clientId) !== ws) return;
      this.peers.delete(ws.clientId);
      this.emit('log', `agente saiu: ${ws.clientId}`);
      this.#avisarAgentes();
      // Sessao encerrada de verdade (1000): fecha as abas ja. Queda seca: da 10 s para ele voltar, senao uma
      // engasgada da conexao fechava a pagina em que ele estava trabalhando.
      if (codigo === 1000) this.#fecharAbasDe(ws.clientId);
      else setTimeout(() => { if (!this.peers.has(ws.clientId)) this.#fecharAbasDe(ws.clientId); }, 10_000).unref?.();
    }
  }

  /** Sem isto as abas do agente que saiu ficam orfas. Vai a TODOS os perfis: ele pode ter usado mais de um. */
  #fecharAbasDe(clientId) {
    for (const ext of this.extensoes.values()) {
      if (ext.readyState === WebSocket.OPEN) {
        ext.send(JSON.stringify({ type: 'cmd', id: `close:${clientId}`, clientId, action: 'bridge_close_workspace' }));
      }
    }
  }

  /** Quem esta conectado a este hub: ele mesmo (tambem e um agente) e cada peer. */
  #listaDeAgentes() {
    return [
      { clientId: this.clientId, name: this.name },
      ...[...this.peers.values()].map((p) => ({ clientId: p.clientId, name: p.name })),
    ];
  }

  #enviarAgentes(ext) {
    if (ext.readyState !== WebSocket.OPEN) return;
    ext.send(JSON.stringify({ type: 'peers', agentes: this.#listaDeAgentes() }));
  }

  /** Contagem de agentes para o icone/painel da extensao: so quando entra ou sai alguem. */
  #avisarAgentes() {
    for (const ext of this.extensoes.values()) this.#enviarAgentes(ext);
  }

  // --------------------------------------------------------------- peer

  /**
   * Prazo para o hub responder o handshake WebSocket.
   *
   * Antes NAO havia prazo: esta Promise so terminava em `open` ou `close`. Uma
   * conexao que ficasse no meio do caminho — TCP aceito, handshake WebSocket
   * nunca completado, que e o instante em que o hub ainda esta subindo —
   * pendurava a Promise para sempre. Como `index.js` esperava por ela antes de
   * abrir o canal MCP, o Claude Code inteiro ficava sem a ponte (medido em
   * 09/09/2026, com cinco servidores MCP nascendo juntos).
   *
   * `index.js` ja nao depende mais disto para subir, mas o prazo continua
   * necessario: sem ele, um hub zumbi (processo vivo que nao responde) deixaria
   * este peer esperando em silencio, em vez de assumir a eleicao.
   */
  static TEMPO_MAXIMO_PARA_LIGAR_MS = 5_000;

  #becomePeer() {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://${HOST}:${PORT}`);
      this.upstream = ws;

      // Sem isto, hub que aceita a conexao e nao responde prende o peer para
      // sempre. Com isto, ele desiste e tenta assumir a eleicao — que e o
      // comportamento certo quando o hub anterior virou zumbi.
      const prazo = setTimeout(() => {
        this.emit('log', `hub nao respondeu em ${BridgeLink.TEMPO_MAXIMO_PARA_LIGAR_MS}ms — vou tentar assumir`);
        try { ws.terminate(); } catch { /* ja morto */ }
        this.#scheduleReelection();
        resolve();
      }, BridgeLink.TEMPO_MAXIMO_PARA_LIGAR_MS);
      const encerrarPrazo = () => clearTimeout(prazo);

      ws.on('open', () => {
        encerrarPrazo();
        ws.send(JSON.stringify({
          type: 'hello', role: 'peer', clientId: this.clientId, name: this.name, token: this.token,
        }));
        this.role = 'peer';
        this.emit('role', 'peer');
        this.emit('log', `conectado ao hub em ${HOST}:${PORT}`);
        resolve();
      });

      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.type === 'result') this.#settle(msg);
        else if (msg.type === 'prorrogar') this.#prorrogar(msg);
        else if (msg.type === 'push') this.emit('push', msg);
      });

      ws.on('close', () => {
        encerrarPrazo();
        this.#failAllPending('conexao com o hub caiu');
        this.emit('log', 'hub caiu, tentando reassumir');
        this.#scheduleReelection();
        resolve();
      });

      ws.on('error', () => { /* tratado no close */ });
    });
  }

  /**
   * O hub morreu. Espera um passo aleatorio curto para os agentes nao
   * disputarem a porta no mesmo instante e tenta assumir.
   */
  #scheduleReelection() {
    if (this.suspenso) return;
    clearTimeout(this.reconnectTimer);
    const delay = 200 + Math.floor(Math.random() * 800);
    this.reconnectTimer = setTimeout(() => {
      this.start().catch(() => this.#scheduleReelection());
    }, delay);
  }

  // ------------------------------------------------------------ ocioso

  /**
   * Larga a conexao com o hub, os timers e (se for hub) a porta -- o processo MCP
   * fica so com o esqueleto stdio. `acordar()` religa na proxima chamada.
   *
   * Nao suspende (devolve `{suspenso:false, motivo}`):
   *  - com comando meu pendente (alguem espera resposta);
   *  - sendo HUB com agentes conectados: derrubar a porta interrompe quem esta
   *    trabalhando. O hub so solta a porta quando fica sozinho; os peers
   *    ociosos soltam primeiro (cada um se desliga) e o hub solta na verificacao
   *    seguinte.
   */
  async suspender() {
    if (this.suspenso) return { suspenso: true, ja: true };
    if (this.pending.size > 0) return { suspenso: false, motivo: 'comandos pendentes' };
    if (this.role === 'hub' && this.peers.size > 0) {
      return { suspenso: false, motivo: `hub com ${this.peers.size} agente(s) conectado(s)` };
    }

    this.suspenso = true;
    const papel = this.role;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    clearInterval(this.heartbeat);
    this.heartbeat = null;

    if (this.wss) {
      const wss = this.wss;
      this.wss = null;
      for (const ws of wss.clients) { try { ws.terminate(); } catch { /* ja morto */ } }
      await new Promise((resolve) => { wss.close(() => resolve()); });
    }
    if (this.upstream) {
      const up = this.upstream;
      this.upstream = null;
      try { up.terminate(); } catch { /* ja morto */ }
    }
    this.extensoes.clear();
    this.peers.clear();
    this.role = null;
    this.emit('log', `ocioso: larguei ${papel === 'hub' ? 'a porta e a extensao' : 'a conexao com o hub'}`);
    return { suspenso: true, papel };
  }

  /** Religa depois de `suspender()`. Devolve true se estava adormecido. */
  async acordar() {
    if (!this.suspenso) return false;
    await this.start();
    return true;
  }

  /** Encerramento limpo (stdin fechou): solta a porta ou o socket sem agendar reeleicao. */
  async parar() {
    this.suspenso = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.heartbeat);
    if (this.wss) {
      const wss = this.wss;
      this.wss = null;
      for (const ws of wss.clients) { try { ws.terminate(); } catch { /* ja morto */ } }
      await new Promise((resolve) => { wss.close(() => resolve()); });
    }
    if (this.upstream) {
      // close (nao terminate): o hub recebe o fechamento e libera as abas deste agente.
      try { this.upstream.close(1000, 'processo encerrando'); } catch { /* ja morto */ }
      this.upstream = null;
    }
  }

  // ------------------------------------------------------------- comum

  #startHeartbeat() {
    this.heartbeat = setInterval(() => {
      for (const ws of this.wss?.clients ?? []) {
        if (ws.isAlive === false) { ws.terminate(); continue; }
        ws.isAlive = false;
        ws.ping();
      }
    }, HEARTBEAT_MS);
    this.heartbeat.unref?.();
  }

  /**
   * O comando esta na fila da janela da ponte esperando a vez (03/11/2026): a
   * espera nao conta no prazo dele. Recomeca o relogio do zero.
   */
  #prorrogar(msg) {
    const entry = this.pending.get(msg.id);
    if (!entry?.estourar) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(entry.estourar, entry.timeoutMs);
  }

  #settle(msg) {
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(msg.id);
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error || 'falha sem mensagem'));
  }

  /** A conexao com o hub caiu: tudo o que estava pendente falha. */
  #failAllPending(reason) {
    for (const [id, entry] of [...this.pending]) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new Error(reason));
    }
  }

  /**
   * Estado da ponte. O hub responde de cabeca; o peer tem de perguntar, porque
   * quem conversa com a extensao e o hub.
   */
  async estado() {
    const base = { papel: this.role, endereco: `ws://${HOST}:${PORT}`, pid: process.pid, memoria_rss_mb: Math.round(process.memoryUsage().rss / 1048576) };

    if (this.role === 'hub') {
      return {
        ...base,
        extensaoConectada: this.extensoes.size > 0,
        perfis: [...this.extensoes.keys()],
        perfilAtivo: this.perfilAtivo,
        agentes: [...this.peers.values()].map((p) => ({ clientId: p.clientId, name: p.name })),
      };
    }

    if (this.upstream?.readyState !== WebSocket.OPEN) {
      return { ...base, extensaoConectada: false, perfilAtivo: this.perfilAtivo, erro: 'sem conexao com o hub' };
    }

    const id = `${this.clientId}:status:${++BridgeLink.seq}`;
    this.upstream.send(JSON.stringify({ type: 'status', id }));
    const doHub = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ erro: 'o hub nao respondeu' });
      }, 5000);
      this.pending.set(id, { resolve, reject: resolve, timer });
    });
    return { ...base, perfilAtivo: this.perfilAtivo, ...doHub };
  }

  /**
   * Extensao que atende o perfil. 24/11/2026: perfil "padrao" (ninguem escolheu) com UMA so extensao
   * ligada vai para ela, mesmo que o painel tenha outro nome (instalacao nova em que a pessoa preencheu
   * o campo de perfil). Perfil escolhido pelo nome continua sem cair para outra.
   */
  extensaoDo(perfil) {
    const ext = this.extensoes.get(perfil);
    if (ext || perfil !== 'padrao' || this.extensoes.size !== 1) return ext;
    return [...this.extensoes.values()][0];
  }

  /** Avisa a extensao que ninguem mais espera este comando. */
  #cancelar(id, ext) {
    const para = this.role === 'hub' ? ext : this.upstream;
    if (para?.readyState === WebSocket.OPEN) para.send(JSON.stringify({ type: 'cancelar', id }));
  }

  /** Executa uma acao no browser (no perfil ativo desta sessao) e devolve o resultado. */
  send(action, args = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const id = `${this.clientId}:${++BridgeLink.seq}`;
    const perfil = this.perfilAtivo || 'padrao';
    // `name` (obra 10, auditoria): so para o gancho `depois` gravar QUEM
    // mandou o comando — o hub so repassa (#onHubMessage, `{ ...msg, clientId }`),
    // nunca le este campo para nada alem disso.
    // `perfil`: qual extensao deve receber o comando (item 3/4 do desenho de
    // perfis multiplos, docs/obra-20260904). Nunca cai para "qualquer uma".
    const payload = JSON.stringify({
      type: 'cmd', id, clientId: this.clientId, name: this.name, action, args, perfil,
    });

    let ext;
    if (this.role === 'hub') {
      ext = this.extensaoDo(perfil);
      if (!ext) {
        return Promise.reject(new Error(
          `extensao do perfil "${perfil}" nao esta conectada — abra o Chrome daquele perfil e confira `
          + 'o painel da extensao, ou troque de perfil com browser_usar_perfil',
        ));
      }
      ext.send(payload);
    } else {
      if (this.upstream?.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error('sem conexao com o hub da ponte'));
      }
      this.upstream.send(payload);
    }

    return new Promise((resolve, reject) => {
      const estourar = () => {
        this.pending.delete(id);
        this.#cancelar(id, ext);
        reject(new Error(`acao "${action}" estourou ${Math.round(timeoutMs / 1000)}s sem resposta`));
      };
      const timer = setTimeout(estourar, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, ext, estourar, timeoutMs });
    });
  }
}

BridgeLink.seq = 0;
