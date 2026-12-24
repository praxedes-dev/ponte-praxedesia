import { useEffect, useState } from 'react';

function Guardado({ chave, titulo, ajuda, vazio, secreto = false, depois }: {
  chave: string; titulo: string; ajuda: string; vazio: string; secreto?: boolean; depois: string;
}) {
  const [atual, setAtual] = useState('');
  const [novo, setNovo] = useState('');
  const [salvo, setSalvo] = useState(false);
  useEffect(() => { chrome.storage.local.get(chave, (r) => { setAtual(String(r[chave] ?? '')); }); }, [chave]);
  const salvar = async () => {
    await chrome.storage.local.set({ [chave]: novo.trim() });
    setAtual(novo.trim());
    setNovo('');
    setSalvo(true);
  };
  return (
    <form className="ajuste" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
      <label className="campo">{titulo}
        <span className="com-botao">
          <input value={novo} onChange={(e) => { setNovo(e.target.value); setSalvo(false); }} spellCheck={false}
            placeholder={atual ? (secreto ? `••••••••${atual.slice(-4)}` : atual) : vazio} />
          <button type="submit" className="link" disabled={!novo.trim()}>Salvar</button>
        </span>
        <small>{salvo ? depois : ajuda}</small>
      </label>
    </form>
  );
}

export function Ajustes() {
  const [avisos, setAvisos] = useState(true);
  useEffect(() => { chrome.storage.local.get('avisosEspera', (r) => setAvisos(r.avisosEspera !== false)); }, []);
  return (
    <>
      <h1>Ajustes</h1>
      <label className="chave">
        <span><b>Lembrete no Windows</b><small>Quando aparece um login sem senha no cofre ou um captcha que o agente não passou. Some sozinho e nada fica esperando por ele.</small></span>
        <input type="checkbox" role="switch" checked={avisos} onChange={(e) => { setAvisos(e.target.checked); void chrome.storage.local.set({ avisosEspera: e.target.checked }); }} />
      </label>
      <Guardado chave="bridgePerfil" titulo="Nome deste Chrome" vazio="padrao" ajuda="Como o agente chama este perfil quando há mais de um ligado, por exemplo “trabalho”." depois="Salvo. Recarregue a extensão para valer." />
      <Guardado chave="bridgeToken" titulo="Chave de ligação com o servidor" vazio="Nenhuma chave salva" secreto ajuda="Está no arquivo “token”, na pasta de configuração da ponte. Só precisa trocar se a ponte não conectar." depois="Salva. A ponte já está tentando conectar." />
      <section className="sobre">
        <h3>Sobre o cofre</h3>
        <p>Os logins ficam cifrados neste perfil do Chrome e só são digitados no site cadastrado. Remover a extensão apaga o cofre.</p>
        <small>Versão {chrome.runtime.getManifest().version}</small>
      </section>
    </>
  );
}
