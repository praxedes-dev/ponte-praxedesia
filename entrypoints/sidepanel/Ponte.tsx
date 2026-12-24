import { useEffect, useRef } from 'react';

/**
 * A marca trabalhando: uma ponte de pedra com alguém atravessando (de longe, também é uma pessoa: cabeça e ombros).
 * No painel a bolinha é o tempo do código: sai da esquerda, passa pelo alto e, quando chega do outro lado, o código
 * troca. A mesma ponte, pequena e na cor de cada login ou agente, é a etiqueta dele nas listas.
 */
const PONTE = 'M-20,150 V98 C64,98 92,24 180,24 C268,24 296,98 380,98 V150 H262 A82,82 0 0 0 98,150 Z';
const PONTINHA = 'M0,22 V13.600 C6.600,13.600 9.600,2 17,2 C24.400,2 27.400,13.600 34,13.600 V22 H25 A8,8 0 0 0 9,22 Z';
const RAIO = 19;

/** Onde a bolinha encosta e onde fica o centro dela, com o contato pela normal da curva. */
function pontoNoDorso(x: number): { x: number; y: number } {
  const lado = x <= 180 ? x : 360 - x;
  if (lado <= -20) return { x, y: 98 - RAIO };
  const [a, b, c, d] = [-20, 64, 92, 180];
  const [e, f, g, h] = [98, 98, 24, 24];
  const em = (t: number, p: number, q: number, r: number, s: number) => (1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * q + 3 * (1 - t) * t * t * r + t ** 3 * s;
  let de = 0;
  let ate = 1;
  for (let i = 0; i < 24; i += 1) { const m = (de + ate) / 2; if (em(m, a, b, c, d) < lado) de = m; else ate = m; }
  const antes = { x: em(de - 0.002, a, b, c, d), y: em(de - 0.002, e, f, g, h) };
  const aqui = { x: em(de, a, b, c, d), y: em(de, e, f, g, h) };
  const comp = Math.hypot(aqui.x - antes.x, aqui.y - antes.y) || 1;
  const nx = ((aqui.y - antes.y) / comp) * (x <= 180 ? 1 : -1);
  return { x: x + nx * RAIO, y: aqui.y - ((aqui.x - antes.x) / comp) * RAIO };
}
const PASSOS = 48;
const CAMINHO = Array.from({ length: PASSOS + 1 }, (_, i) => pontoNoDorso(-RAIO + (i / PASSOS) * (360 + 2 * RAIO)));
const noRelogio = (passo: number) => Date.now() % (passo * 1000);
const semMovimento = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Anima pelo relógio, o mesmo que troca o código. Sem JavaScript a cada quadro. */
function usePeloRelogio<E extends SVGElement>(quadros: () => Keyframe[], passo: number | undefined) {
  const alvo = useRef<E>(null);
  useEffect(() => {
    if (!passo || !alvo.current) return undefined;
    const a = alvo.current.animate(quadros(), { duration: passo * 1000, iterations: Infinity });
    a.currentTime = noRelogio(passo);
    if (semMovimento()) {
      a.pause();
      const t = setInterval(() => { a.currentTime = Math.floor(noRelogio(passo) / 5000) * 5000; }, 1000);
      return () => { clearInterval(t); a.cancel(); };
    }
    return () => a.cancel();
  }, [passo]);
  return alvo;
}

/** Sem `passo`, a marca parada: a ponte inteira e a bolinha no alto. */
export function PonteGrande({ passo }: { passo?: number }) {
  const cheia = usePeloRelogio<SVGRectElement>(() => [{ transform: `translateX(${-360 - RAIO}px)` }, { transform: `translateX(${RAIO}px)` }], passo);
  const bola = usePeloRelogio<SVGCircleElement>(() => CAMINHO.map((p) => ({ transform: `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)` })), passo);
  return (
    <svg className="ponte" viewBox="0 -18 360 168" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <defs><clipPath id="ponte-grande"><path d={PONTE} /></clipPath></defs>
      <path className="ponte-base" d={PONTE} />
      <g clipPath="url(#ponte-grande)"><rect ref={cheia} className="ponte-cheia" width="360" height="150" /></g>
      <circle ref={bola} className="ponte-cheia" r={RAIO} style={{ transform: `translate(180px, ${24 - RAIO}px)` }} />
    </svg>
  );
}

/** `cor` é o lugar na lista: seis cores que se repetem. `quieta` = só o fundo claro da cor. */
export function Etiqueta({ cor, passo, quieta = false }: { cor: number; passo?: number; quieta?: boolean }) {
  const cheia = usePeloRelogio<SVGRectElement>(() => [{ transform: 'translateX(-34px)' }, { transform: 'none' }], passo);
  return (
    <svg className="etiqueta" viewBox="0 0 34 22" width="34" height="22" style={{ color: `var(--s${cor % 6})` }} aria-hidden>
      <defs><clipPath id={`et-${cor}`}><path d={PONTINHA} /></clipPath></defs>
      <path className="ponte-base" d={PONTINHA} />
      {!quieta && <g clipPath={`url(#et-${cor})`}><rect ref={cheia} className="ponte-cheia" width="34" height="22" /></g>}
    </svg>
  );
}
