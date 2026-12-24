/**
 * O que roda DENTRO da pagina de login (chrome.scripting.executeScript, mundo isolado, so o quadro principal).
 * A funcao vai serializada: nao pode usar nada de fora dela. Quem decide o que preencher e o service worker
 * (index.ts); aqui so se acha o campo, digita e aperta o botao.
 *
 * Aprendido na extensao "PJe - login automatico" (09 e 10/2026), que esta aqui dentro agora:
 * - login se digita LETRA A LETRA: preencher de uma vez quebrou o Portal da OAB (erro B8D365);
 * - pagina React so aceita depois de montada: espera a tela parada por 300 ms;
 * - aba escondida segura o setTimeout em 1 s ou mais: a pausa vai para o service worker.
 */
export type Etapa = 'usuario' | 'senha' | 'codigo';

export interface PedidoDeTela {
  /** Host para o qual o segredo foi liberado: se a pagina mudou no meio, nada e escrito. */
  host: string;
  /** Sem `etapa`: so olha a tela. */
  etapa?: Etapa;
  usuario?: string;
  segredo?: string;
  /** Aceitar campo de codigo achado so pelo texto da pagina (depois da senha, ou a pedido do agente). */
  codigoPorTexto?: boolean;
}

export interface RespostaDeTela {
  host: string;
  tela: Etapa | null;
  /** Senha ja preenchida pelo gerenciador do Chrome (so a aparencia: o valor real so sai com clique de verdade). */
  preenchidaPeloChrome?: boolean;
  /** Centro do campo de senha e do botao de entrar, para o clique de verdade. */
  campo?: { x: number; y: number };
  botao?: { x: number; y: number };
  fez?: boolean;
  motivo?: string;
  /** Mensagem de erro visivel na tela de login. */
  erro?: string;
}

export async function naTela(p: PedidoDeTela): Promise<RespostaDeTela> {
  const visivel = <T extends Element>(e: T | null | undefined): e is T => {
    if (!e || (e as unknown as HTMLInputElement).disabled || (e as unknown as HTMLInputElement).readOnly) return false;
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const esperar = (ms: number) => (document.hidden
    ? chrome.runtime.sendMessage({ type: 'COFRE_ESPERAR', ms }).then(() => {}).catch(() => new Promise<void>((ok) => { setTimeout(ok, ms); }))
    : new Promise<void>((ok) => { setTimeout(ok, ms); }));
  const inputs = (sel: string) => [...document.querySelectorAll<HTMLInputElement>(sel)].filter((e) => visivel(e));

  const acharCodigo = (): HTMLInputElement[] => {
    const direto = inputs('input[autocomplete="one-time-code"], input[name="otp"], input#otp, input[name="app_otp"], input#app_totp, input[name*="totp" i], input[name*="2fa" i], input[name*="mfa" i]')
      .filter((e) => !['hidden', 'checkbox', 'radio', 'submit', 'button'].includes(e.type));
    if (direto.length) return direto;
    // Codigo em caixinhas de um digito cada.
    const caixas = inputs('input[maxlength="1"]');
    if (caixas.length >= 6 && caixas.length <= 8) return caixas;
    if (!p.codigoPorTexto || !/c[oó]digo|autentica|verifica[cç][aã]o|token|two-factor|2fa|authenticator/i.test(document.body?.innerText ?? '')) return [];
    const soltos = inputs('input').filter((e) => ['text', 'tel', 'number'].includes(e.type));
    return soltos.length === 1 ? soltos : [];
  };

  const acharTela = (): { tela: Etapa | null; usuario?: HTMLInputElement; alvo?: HTMLInputElement; caixas?: HTMLInputElement[] } => {
    const senhas = inputs('input[type="password"]').filter((e) => !/new-password/i.test(e.autocomplete));
    // Duas senhas na tela = cadastro ou troca de senha: nao e login.
    if (senhas.length === 1 && inputs('input[type="password"]').length === 1) {
      const senha = senhas[0];
      const escopo: ParentNode = senha.form ?? document;
      const antes = [...escopo.querySelectorAll<HTMLInputElement>('input[type="text"], input[type="email"], input[type="tel"], input:not([type])')]
        .filter((e) => visivel(e) && Boolean(e.compareDocumentPosition(senha) & Node.DOCUMENT_POSITION_FOLLOWING));
      return { tela: 'senha', alvo: senha, usuario: antes[antes.length - 1] };
    }
    if (senhas.length) return { tela: null };
    const caixas = acharCodigo();
    if (caixas.length) return { tela: 'codigo', alvo: caixas[0], caixas };
    const usuario = inputs('input[type="email"], input[autocomplete~="username"], input[name*="user" i], input[name*="login" i], input[id*="user" i], input[id*="login" i]')
      .filter((e) => ['text', 'email', 'tel'].includes(e.type))[0];
    return usuario ? { tela: 'usuario', alvo: usuario } : { tela: null };
  };

  const acharBotao = (campo: HTMLInputElement): HTMLElement | null => {
    const texto = /^\s*(entrar|login|log ?in|acessar|sign ?in|continuar|continue|avan[cç]ar|pr[oó]ximo|next|verificar|verify|confirmar|enviar|ok)\b/i;
    const nunca = /google|apple|facebook|microsoft|certificado|passkey|chave de acesso|qr|esquec|forgot|cadastr|criar conta|sign up/i;
    for (const escopo of [campo.form, campo.closest('div, section, main'), document]) {
      if (!escopo) continue;
      const todos = [...escopo.querySelectorAll<HTMLElement>('button, input[type="submit"], input[type="button"], input[type="image"], [role="button"], a')].filter((e) => visivel(e));
      const rotulo = (b: HTMLElement) => ((b as HTMLInputElement).value || b.innerText || b.getAttribute('aria-label') || '').trim();
      const bons = todos.filter((b) => !nunca.test(rotulo(b)));
      const achado = bons.find((b) => (b as HTMLButtonElement).type === 'submit' && texto.test(rotulo(b)))
        ?? bons.find((b) => (b as HTMLButtonElement).type === 'submit' && b.tagName !== 'A' && Boolean(campo.form))
        ?? bons.find((b) => texto.test(rotulo(b)));
      if (achado) return achado;
    }
    return null;
  };

  const centro = (e: Element) => {
    e.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  };
  const pseudo = (e: Element, s: string) => { try { return e.matches(s); } catch { return false; } };
  const erroNaTela = () => {
    const alerta = [...document.querySelectorAll<HTMLElement>('[role="alert"], .alert-error, .alert-danger, .error, .erro, #input-error, .kc-feedback-text, .flash-error')]
      .find((e) => visivel(e) && e.innerText.trim());
    return alerta ? alerta.innerText.trim().replace(/\s+/g, ' ').slice(0, 200) : undefined;
  };

  const host = location.hostname;
  const t = acharTela();
  const base: RespostaDeTela = { host, tela: t.tela, erro: erroNaTela() };
  if (t.alvo && t.tela === 'senha') {
    base.preenchidaPeloChrome = Boolean(t.alvo.value) || pseudo(t.alvo, ':autofill') || pseudo(t.alvo, ':-webkit-autofill');
    base.campo = centro(t.alvo);
    const b = acharBotao(t.alvo);
    if (b) base.botao = centro(b);
  }
  if (!p.etapa) return base;
  if (host !== p.host) return { ...base, fez: false, motivo: 'a pagina mudou de site' };

  // Se o dono comecar a mexer na tela, a sequencia para: quem manda e ele.
  let mexeu = false;
  const olhar = (ev: Event) => { if (ev.isTrusted) mexeu = true; };
  document.addEventListener('pointerdown', olhar, true);
  document.addEventListener('keydown', olhar, true);
  try {
    // Tela parada: carregada e com os MESMOS campos por 300 ms (pagina React monta depois do load).
    let atual = acharTela();
    let desde = Date.now();
    for (const inicio = Date.now(); Date.now() - inicio < 8_000;) {
      await esperar(60);
      const agora = acharTela();
      if (agora.alvo !== atual.alvo || agora.usuario !== atual.usuario || document.readyState !== 'complete') { atual = agora; desde = Date.now(); }
      if (agora.alvo && Date.now() - desde >= 300) break;
    }
    if (atual.tela !== p.etapa || !atual.alvo) return { ...base, tela: atual.tela, fez: false, motivo: 'a tela mudou antes de preencher' };

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const digitar = async (e: HTMLInputElement, valor: string, duracao: number): Promise<boolean> => {
      e.focus();
      // Aba sem foco: o Chrome nao dispara o evento, e o React nao assume o campo.
      if (!document.hasFocus()) {
        e.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        e.dispatchEvent(new FocusEvent('focus'));
      }
      if (e.value) {
        setter.call(e, '');
        e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      }
      let feito = '';
      for (const letra of valor) {
        await esperar(duracao / valor.length);
        if (mexeu || !e.isConnected) return false;
        feito += letra;
        setter.call(e, feito);
        e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: letra }));
      }
      e.dispatchEvent(new Event('change', { bubbles: true }));
      return e.value === valor;
    };

    const alvo = atual.alvo;
    let ok = true;
    if (p.etapa === 'senha') {
      if (p.usuario && atual.usuario && atual.usuario.value !== p.usuario) ok = await digitar(atual.usuario, p.usuario, 700);
      if (ok) ok = await digitar(alvo, p.segredo ?? '', 900);
    } else if (p.etapa === 'usuario') {
      ok = await digitar(alvo, p.usuario ?? '', 700);
    } else if ((atual.caixas?.length ?? 0) >= 6) {
      const digitos = [...(p.segredo ?? '')];
      for (let i = 0; i < digitos.length && ok; i++) ok = await digitar(atual.caixas![i], digitos[i], 60);
    } else {
      ok = await digitar(alvo, p.segredo ?? '', 450);
    }
    // Codigo que o proprio site envia no ultimo digito: o campo some e nao ha mais o que apertar.
    if (!alvo.isConnected && p.etapa === 'codigo') return { ...base, fez: true };
    if (mexeu) return { ...base, fez: false, motivo: 'o usuario mexeu na tela durante o preenchimento' };
    if (!ok) return { ...base, fez: false, motivo: 'o campo nao aceitou o que foi digitado' };

    await esperar(250);
    if (!alvo.isConnected) return { ...base, fez: true };
    const botao = acharBotao(alvo);
    if (!botao) {
      if (!alvo.form) return { ...base, fez: false, motivo: 'preenchi, mas nao achei o botao de entrar' };
      alvo.form.requestSubmit();
      return { ...base, fez: true };
    }
    botao.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = botao.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, detail: 1 };
    for (const [tipo, buttons] of [['pointerdown', 1], ['mousedown', 1], ['pointerup', 0], ['mouseup', 0]] as const) {
      botao.dispatchEvent(tipo.startsWith('pointer')
        ? new PointerEvent(tipo, { ...o, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true })
        : new MouseEvent(tipo, { ...o, buttons }));
      if (tipo === 'mousedown') await esperar(80);
    }
    if (botao.isConnected) botao.click();
    return { ...base, fez: true };
  } finally {
    document.removeEventListener('pointerdown', olhar, true);
    document.removeEventListener('keydown', olhar, true);
  }
}
