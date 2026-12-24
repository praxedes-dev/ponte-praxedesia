/**
 * Copia o video que o proprio player entrega ao Chrome (MediaSource), para site que nao expoe arquivo nem lista.
 * So entra na pagina quando a ponte vai capturar (registerContentScripts, mundo da pagina, antes de tudo) e so guarda
 * de verdade depois que a ponte acende `ativo` na aba certa: em outra aba do mesmo site desliga sozinho em 30 s.
 */
(() => {
  if (window.__ponteCap || !window.SourceBuffer) return;
  const cap = { ativo: false, morto: false, drm: false, faixas: [], guardado: 0 };
  Object.defineProperty(window, '__ponteCap', { value: cap, enumerable: false });
  const TETO_SEM_DONO = 24 * 1048576;
  const TETO = 700 * 1048576;
  const donoDe = new WeakMap();
  const morrer = () => { cap.morto = true; cap.faixas.forEach((f) => { f.pedacos = []; }); };
  setTimeout(() => { if (!cap.ativo) morrer(); }, 30_000);

  const nova = (fonte, mime) => {
    const f = { fonte, mime: String(mime), pedacos: [], total: 0 };
    cap.faixas.push(f);
    return f;
  };
  const fontes = new WeakMap();
  let nFontes = 0;
  for (const MS of [window.MediaSource, window.ManagedMediaSource]) {
    if (!MS) continue;
    const original = MS.prototype.addSourceBuffer;
    MS.prototype.addSourceBuffer = function addSourceBuffer(mime) {
      const sb = original.call(this, mime);
      if (!fontes.has(this)) { nFontes += 1; fontes.set(this, nFontes); }
      donoDe.set(sb, nova(fontes.get(this), mime));
      return sb;
    };
  }
  const anexar = SourceBuffer.prototype.appendBuffer;
  SourceBuffer.prototype.appendBuffer = function appendBuffer(dado) {
    const f = donoDe.get(this);
    if (f && !cap.morto) {
      try {
        const copia = ArrayBuffer.isView(dado)
          ? new Uint8Array(dado.buffer.slice(dado.byteOffset, dado.byteOffset + dado.byteLength))
          : new Uint8Array(dado.slice(0));
        f.pedacos.push(copia);
        f.total += copia.length;
        cap.guardado += copia.length;
        if (cap.guardado > (cap.ativo ? TETO : TETO_SEM_DONO)) morrer();
      } catch { /* o player nunca pode quebrar por causa da copia */ }
    }
    return anexar.call(this, dado);
  };
  const trocar = SourceBuffer.prototype.changeType;
  if (trocar) {
    SourceBuffer.prototype.changeType = function changeType(mime) {
      const f = donoDe.get(this);
      if (f) donoDe.set(this, nova(f.fonte, mime));
      return trocar.call(this, mime);
    };
  }
  const chaves = HTMLMediaElement.prototype.setMediaKeys;
  if (chaves) {
    HTMLMediaElement.prototype.setMediaKeys = function setMediaKeys(k) {
      if (k) cap.drm = true;
      return chaves.call(this, k);
    };
  }
})();
