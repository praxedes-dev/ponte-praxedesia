import { useCallback, useEffect, useState } from 'react';
import { Agentes, type Painel } from './Agentes';
import { Ajustes } from './Ajustes';
import { Senhas } from './Senhas';
import { conta, useDoisCliques } from './comum';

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
      setAviso(chrome.runtime.lastError || !r?.ok ? 'Não consegui parar. Recarregue a extensão em chrome://extensions.' : `Tudo parado: ${conta(r.interrompidos, 'ação interrompida', 'ações interrompidas')}, ${conta(r.abasFechadas, 'aba da ponte fechada', 'abas da ponte fechadas')}.`);
      atualizar();
    });
  });
  const liberar = () => chrome.runtime.sendMessage({ type: 'PONTE_LIBERAR' }, () => { void chrome.runtime.lastError; setAviso(''); atualizar(); });

  const n = painel?.agentes.length ?? 0;
  const estado = !painel ? 'Verificando' : !painel.extensaoOnline ? 'Ponte desligada' : n === 0 ? 'Ponte ligada' : n === 1 ? '1 agente ligado' : `${n} agentes ligados`;
  return (
    <>
      <header>
        <span>{estado}</span>
        <button type="button" className="parar" data-armado={armado} onClick={parar}>{armado ? 'Clique de novo' : 'Parar tudo'}</button>
      </header>
      <main role="tabpanel" aria-label={aba}>
        {(aviso || (painel?.bloqueados ?? 0) > 0) && (
          <div className="recado" role="status">
            <p>{aviso || `${conta(painel!.bloqueados, 'agente parado', 'agentes parados')} por você.`}</p>
            {(painel?.bloqueados ?? 0) > 0 && <button type="button" className="forte" onClick={liberar}>Liberar agentes</button>}
          </div>
        )}
        {aba === 'Senhas' ? <Senhas /> : aba === 'Agentes' ? <Agentes painel={painel} /> : <Ajustes />}
      </main>
      <nav role="tablist" aria-label="Seções do painel">
        {ABAS.map((a) => <button key={a} type="button" role="tab" aria-selected={a === aba} onClick={() => setAba(a)}>{a}</button>)}
      </nav>
    </>
  );
}
