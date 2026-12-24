/**
 * Cofre de logins, parte PURA (sem chrome.*): codigo de 2 fatores, casamento de site, mascara e limpeza de
 * segredo nas respostas. Testada em bridge-server/test/cofre-unit.mjs.
 */

export interface ChaveTotp { segredo: string; algoritmo: 'SHA-1' | 'SHA-256' | 'SHA-512'; digitos: number; passo: number }

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(texto: string): Uint8Array<ArrayBuffer> {
  const limpo = texto.replace(/[\s=-]/g, '').toUpperCase();
  const saida: number[] = [];
  let bits = 0;
  let valor = 0;
  for (const c of limpo) {
    const i = ALFABETO.indexOf(c);
    if (i < 0) throw new Error('chave do Authenticator invalida: so letras A-Z e numeros 2-7');
    valor = ((valor << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) { saida.push((valor >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  if (!saida.length) throw new Error('chave do Authenticator vazia');
  return new Uint8Array(saida);
}

/** Aceita a chave solta ("JBSW Y3DP...") ou o link otpauth:// inteiro do QR code. Valida antes de guardar. */
export function lerChaveTotp(texto: string): ChaveTotp {
  const t = texto.trim();
  let chave: ChaveTotp = { segredo: t.replace(/[\s=-]/g, '').toUpperCase(), algoritmo: 'SHA-1', digitos: 6, passo: 30 };
  if (/^otpauth:/i.test(t)) {
    const u = new URL(t);
    if (!/^otpauth:\/\/totp\//i.test(t)) throw new Error('so codigo por tempo (totp) e aceito');
    const alg = (u.searchParams.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '');
    chave = {
      segredo: (u.searchParams.get('secret') ?? '').replace(/[\s=-]/g, '').toUpperCase(),
      algoritmo: alg === 'SHA256' ? 'SHA-256' : alg === 'SHA512' ? 'SHA-512' : 'SHA-1',
      digitos: Number(u.searchParams.get('digits')) || 6,
      passo: Number(u.searchParams.get('period')) || 30,
    };
  }
  base32(chave.segredo);
  if (chave.digitos < 6 || chave.digitos > 8) throw new Error('quantidade de digitos invalida');
  return chave;
}

/** TOTP (RFC 6238). */
export async function gerarCodigo(chave: ChaveTotp, agora = Date.now()): Promise<{ codigo: string; restam: number }> {
  const segundos = Math.floor(agora / 1000);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setBigUint64(0, BigInt(Math.floor(segundos / chave.passo)));
  const k = await crypto.subtle.importKey('raw', base32(chave.segredo), { name: 'HMAC', hash: chave.algoritmo }, false, ['sign']);
  const h = new DataView(await crypto.subtle.sign('HMAC', k, msg.buffer));
  const n = h.getUint32(h.getUint8(h.byteLength - 1) & 0x0f) & 0x7fffffff;
  return { codigo: String(n % 10 ** chave.digitos).padStart(chave.digitos, '0'), restam: chave.passo - (segundos % chave.passo) };
}

/** "https://github.com/login" ou "github.com" viram "github.com". Lanca se nao for endereco. */
export function normalizarSite(texto: string): string {
  const t = texto.trim().toLowerCase();
  if (!t) throw new Error('site vazio');
  const host = new URL(/^[a-z]+:\/\//.test(t) ? t : `https://${t}`).hostname;
  if (!host.includes('.') && host !== 'localhost') throw new Error(`"${texto}" nao parece um site`);
  return host;
}

/**
 * O login so vale no host EXATO cadastrado, em https. Site parecido, subdominio e http nao levam a senha.
 * Excecao: maquina local (127.0.0.1, localhost), para teste e sistema proprio.
 */
export function siteCasa(sites: string[], url: string | undefined): boolean {
  if (!url) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname.endsWith('.localhost');
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return false;
  return sites.includes(u.hostname);
}

/** "maria@site.com" vira "ma…@site.com"; CPF vira "12…89". So para mostrar. */
export function mascararUsuario(u: string | undefined): string {
  if (!u) return '';
  const [antes, dominio] = u.split('@');
  if (dominio) return `${antes.slice(0, 2)}…@${dominio}`;
  return u.length <= 4 ? '…' : `${u.slice(0, 2)}…${u.slice(-2)}`;
}

/** Tela de cadastro, troca de senha ou configuracao: o preenchimento automatico nao encosta. */
export function caminhoDeCadastro(url: string): boolean {
  try {
    return /\/(settings|account\/security|signup|sign-up|register|cadastr|criar-conta|reset|recover|recupera|forgot|esqueci|change-password|alterar-senha)/i
      .test(new URL(url).pathname);
  } catch { return true; }
}

const TROCA = '[senha do cofre]';

/** Todas as formas em que o segredo pode voltar: puro, em URL, em formulario e dentro de JSON. */
export function formasDoSegredo(s: string): string[] {
  const url = encodeURIComponent(s);
  return [...new Set([s, url, url.replace(/%20/g, '+'), JSON.stringify(s).slice(1, -1)])]
    .filter((x) => x.length >= 4).sort((a, b) => b.length - a.length);
}

/** Tira o segredo de qualquer texto dentro da resposta (string, lista ou objeto). Devolve o mesmo valor se nada casar. */
export function esconderSegredos<T>(valor: T, segredos: string[]): T {
  const formas = segredos.flatMap(formasDoSegredo);
  if (!formas.length) return valor;
  const limpar = (v: unknown): unknown => {
    if (typeof v === 'string') {
      let t = v;
      for (const f of formas) if (t.includes(f)) t = t.split(f).join(TROCA);
      return t;
    }
    if (Array.isArray(v)) return v.map(limpar);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [limpar(k) as string, limpar(x)]));
    return v;
  };
  return limpar(valor) as T;
}

/**
 * Trava contra bloqueio de conta: senha recusada repetida em laco bloqueia o acesso no site. A mesma etapa do
 * mesmo login nao repete antes de 20 s, e no maximo 3 vezes em 10 min sem um login que tenha dado certo.
 */
export function podeTentar(tentativas: number[], agora: number): { pode: boolean; motivo?: string } {
  const recentes = tentativas.filter((t) => agora - t < 10 * 60_000);
  if (recentes.some((t) => agora - t < 20_000)) return { pode: false, motivo: 'esta etapa foi tentada ha menos de 20 s e voltou' };
  if (recentes.length >= 3) return { pode: false, motivo: 'ja foram 3 tentativas em 10 min; parei para nao bloquear a conta' };
  return { pode: true };
}
