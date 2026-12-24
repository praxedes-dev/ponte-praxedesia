import jsQR from 'jsqr';

/** Acha um QR code na imagem. Tela grande com QR pequeno: tenta inteira e depois em pedaços, que sobem a precisão. */
async function lerImagem(fonte: Blob): Promise<string | null> {
  const img = await createImageBitmap(fonte);
  const tentar = (x: number, y: number, w: number, h: number): string | null => {
    const escala = Math.min(1, 1400 / Math.max(w, h));
    const c = new OffscreenCanvas(Math.max(1, Math.round(w * escala)), Math.max(1, Math.round(h * escala)));
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height);
    return jsQR(d.data, d.width, d.height)?.data || null;
  };
  const { width: W, height: H } = img;
  let r = tentar(0, 0, W, H);
  for (let i = 0; i < 3 && !r; i++) for (let j = 0; j < 3 && !r; j++) r = tentar((W / 4) * i, (H / 4) * j, W / 2, H / 2);
  img.close();
  return r;
}

const conferir = (t: string | null): string => {
  if (!t) throw new Error('Não achei QR code. Deixe ele inteiro na tela, sem nada por cima, e tente de novo.');
  if (/^otpauth-migration:/i.test(t)) throw new Error('Este é o QR de exportar do Google Authenticator, que junta várias contas. Use o QR que o próprio site mostra.');
  if (!/^otpauth:\/\/totp\//i.test(t)) throw new Error('Este QR code não é de 2 fatores. Use o que o site mostra ao ativar o Authenticator.');
  return t;
};

export async function lerQrDaTela(windowId: number): Promise<string> {
  const png = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
  return conferir(await lerImagem(await (await fetch(png)).blob()));
}
export async function lerQrDaImagem(b: Blob): Promise<string> { return conferir(await lerImagem(b)); }

/** "otpauth://totp/GitHub:fulano?issuer=GitHub" → nome e usuário para preencher o formulário. */
export function dadosDoLink(link: string): { nome: string; usuario: string } {
  const u = new URL(link);
  const rotulo = decodeURIComponent(u.pathname.replace(/^\/+(totp\/)?/, ''));
  const [antes, depois] = rotulo.includes(':') ? [rotulo.slice(0, rotulo.indexOf(':')), rotulo.slice(rotulo.indexOf(':') + 1)] : ['', rotulo];
  return { nome: (u.searchParams.get('issuer') ?? antes).trim(), usuario: depois.trim() };
}
