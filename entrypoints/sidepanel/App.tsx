import { useCallback, useEffect, useState } from 'react';
import { OctagonX } from 'lucide-react';
import { Agentes, type Painel } from './Agentes';
import { Ajustes } from './Ajustes';
import { Senhas } from './Senhas';
import { useDoisCliques } from './comum';

const ABAS = ['Senhas', 'Agentes', 'Ajustes'] as const;
type Aba = (typeof ABAS)[number];

export default function App() {
  const [aba, setAba] = useState<Aba>('Senhas');
  const [painel, setPainel] = useState<Painel | null>(null);
  const [aviso, setAviso] = useState('');

  const atualizar = useCallback(() => {
    chrome.runtime.sendMessage({ type: 'PONTE_PAINEL' }, (r?: Painel) => {
      if (!chrome.runtime.lastError && Array.isArray(r?.agentes)) setPainel(r!);
    });
  }, []);
  useEffect(() => {
    // Ponte em repouso (servidor fora do ar): abrir o painel tenta reconectar na hora.
    chrome.runtime.sendMessage({ type: 'PONTE_RECONECTAR' }, () => { void chrome.runtime.lastError; });
    atualizar();
    const t = setInterval(atualizar, 2000);
    return () => clearInterval(t);
  }, [atualizar]);

  const [armado, parar] = useDoisCliques(() => {
    chrome.runtime.sendMessage({ type: 'PONTE_PARAR_TUDO' }, (r) => {
      setAviso(chrome.runtime.lastError || !r?.ok ? 'Não consegui parar. Recarregue a extensão em chrome://extensions.' : `Tudo parado: ${r.interrompidos} ação(ões) interrompida(s), ${r.abasFechadas} aba(s) da ponte fechada(s).`);
      atualizar();
    });
  });
  const liberar = () => chrome.runtime.sendMessage({ type: 'PONTE_LIBERAR' }, () => { void chrome.runtime.lastError; setAviso(''); atualizar(); });

  const n = painel?.agentes.length ?? 0;
  const estado = !painel ? 'Verificando…' : !painel.extensaoOnline ? 'Ponte desligada' : n === 0 ? 'Ponte ligada' : n === 1 ? 'Ponte ligada, 1 agente' : `Ponte ligada, ${n} agentes`;
  return (
    <>
      <header>
        <img src="/logo/T.svg" alt="" width={28} height={28} />
        <p><b>PraxedesIA</b><small data-ligada={painel?.extensaoOnline === true}>{estado}</small></p>
        <button type="button" className="parar" data-armado={armado} onClick={parar}><OctagonX size={16} aria-hidden /> {armado ? 'Clique de novo' : 'Parar tudo'}</button>
      </header>
      {(aviso || (painel?.bloqueados ?? 0) > 0) && (
        <div className="faixa" role="status">
          <p>{aviso || `${painel!.bloqueados} agente(s) parado(s) por você.`}</p>
          {(painel?.bloqueados ?? 0) > 0 && <button type="button" className="forte" onClick={liberar}>Liberar agentes</button>}
        </div>
      )}
      <nav role="tablist" aria-label="Seções do painel">
        {ABAS.map((a) => <button key={a} type="button" role="tab" aria-selected={a === aba} onClick={() => setAba(a)}>{a}</button>)}
      </nav>
      <main role="tabpanel" aria-label={aba}>
        {aba === 'Senhas' ? <Senhas /> : aba === 'Agentes' ? <Agentes painel={painel} /> : <Ajustes />}
      </main>
    </>
  );
}
