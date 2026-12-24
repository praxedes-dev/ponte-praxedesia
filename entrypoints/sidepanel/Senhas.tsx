import { useCallback, useEffect, useState, type ClipboardEvent, type FormEvent } from 'react';
import { ArrowLeft, Check, Copy, Eye, EyeOff, LogIn, Plus, QrCode } from 'lucide-react';
import type { LoginDoCofre, NovoLogin, ResultadoDeEntrar } from '../background/cofre';
import { gerarCodigo, lerChaveTotp, siteCasa } from '../background/cofre/logica';
import { cofre, texto, useAbaAtual, useDoisCliques, type AbaAtual } from './comum';
import { dadosDoLink, lerQrDaImagem, lerQrDaTela } from './qr';

interface Codigo { id: string; codigo: string; restam: number; passo: number }
interface Listagem { logins: LoginDoCofre[]; antiga: boolean; aviso: { quando: number; login: string; motivo: string } | null }

/** O código do momento. O pavio embaixo queima até ele vencer; nos últimos 5 s, em vermelho. */
function CodigoVivo({ c, grande = false }: { c: Omit<Codigo, 'id'>; grande?: boolean }) {
  const [copiado, setCopiado] = useState(false);
  const copiar = async () => {
    await navigator.clipboard.writeText(c.codigo);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  };
  const meio = Math.ceil(c.codigo.length / 2);
  return (
    <button type="button" className="codigo" data-grande={grande} data-acabando={c.restam <= 5} onClick={() => { void copiar(); }}
      aria-label={`Copiar o código ${c.codigo}, vale mais ${c.restam} segundos`}>
      <span className="codigo-numero">{copiado ? 'Copiado' : <>{c.codigo.slice(0, meio)}<i />{c.codigo.slice(meio)}</>}</span>
      {copiado ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      <span className="pavio" style={{ transform: `scaleX(${c.restam / c.passo})` }} />
    </button>
  );
}

/** Código calculado aqui mesmo, da chave que acabou de ser lida: é o que o site pede para confirmar a ativação. */
function CodigoDaChave({ chave }: { chave: string }) {
  const [c, setC] = useState<Omit<Codigo, 'id'> | null>(null);
  useEffect(() => {
    let vivo = true;
    const calcular = async () => {
      try { const k = lerChaveTotp(chave); const r = await gerarCodigo(k); if (vivo) setC({ ...r, passo: k.passo }); } catch { if (vivo) setC(null); }
    };
    void calcular();
    const t = setInterval(() => { void calcular(); }, 1000);
    return () => { vivo = false; clearInterval(t); };
  }, [chave]);
  if (!c) return <p className="erro">Chave inválida. Ela tem só letras de A a Z e números de 2 a 7.</p>;
  return (
    <div className="chave-lida">
      <CodigoVivo c={c} grande />
      <p>Chave lida. Se o site pedir um código para confirmar, use este. Depois salve aqui embaixo.</p>
    </div>
  );
}

function Chave({ ligado, mudar, titulo, detalhe }: { ligado: boolean; mudar: (v: boolean) => void; titulo: string; detalhe: string }) {
  return (
    <label className="chave">
      <span><b>{titulo}</b><small>{detalhe}</small></span>
      <input type="checkbox" role="switch" checked={ligado} onChange={(e) => mudar(e.target.checked)} />
    </label>
  );
}

function Formulario({ login, aba, fechar }: { login: LoginDoCofre | null; aba: AbaAtual | null; fechar: (aviso?: string) => void }) {
  const [nome, setNome] = useState(login?.nome ?? '');
  const [sites, setSites] = useState(login ? login.sites.join(', ') : aba?.host ?? '');
  const [usuario, setUsuario] = useState('');
  const [senha, setSenha] = useState('');
  const [ver, setVer] = useState(false);
  const [totp, setTotp] = useState('');
  const [trocarTotp, setTrocarTotp] = useState(!login?.temCodigo);
  const [auto, setAuto] = useState(login?.auto ?? true);
  const [agente, setAgente] = useState(login?.agente ?? true);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const receberQr = async (ler: Promise<string>) => {
    setErro('');
    try {
      const link = await ler;
      const d = dadosDoLink(link);
      setTotp(link);
      setTrocarTotp(true);
      if (!nome && d.nome) setNome(d.nome);
      if (!login && !usuario && d.usuario) setUsuario(d.usuario);
    } catch (e) { setErro(texto(e)); }
  };
  const colar = (e: ClipboardEvent) => {
    const img = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (img) { e.preventDefault(); void receberQr(lerQrDaImagem(img)); }
  };
  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    setErro('');
    setOcupado(true);
    // Em edição, campo vazio = manter o que está guardado.
    const n: NovoLogin = {
      ...(login ? { id: login.id } : {}), nome: nome || sites.split(',')[0], sites: sites.split(','), auto, agente,
      ...(usuario || !login ? { usuario } : {}), ...(senha || !login ? { senha } : {}), ...(totp || !login ? { totp } : {}),
    };
    try { await cofre({ type: 'COFRE_SALVAR', login: n }); fechar(`${n.nome} salvo.`); } catch (x) { setErro(texto(x)); setOcupado(false); }
  };
  const [armado, apagar] = useDoisCliques(() => {
    cofre({ type: 'COFRE_APAGAR', id: login!.id }).then(() => fechar(`${login!.nome} apagado.`), (x) => setErro(texto(x)));
  });

  return (
    <form className="formulario" onSubmit={(e) => { void salvar(e); }} onPaste={colar} autoComplete="off">
      <button type="button" className="voltar" onClick={() => fechar()}><ArrowLeft size={16} aria-hidden /> Voltar</button>
      <h2>{login ? `Editar ${login.nome}` : 'Novo login'}</h2>

      <label className="campo">Site
        <input value={sites} onChange={(e) => setSites(e.target.value)} placeholder="github.com" spellCheck={false} />
        <small>O login só funciona neste endereço exato. Mais de um: separe com vírgula.</small>
      </label>
      <label className="campo">Nome
        <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="GitHub" />
        <small>É por este nome que você pede ao agente.</small>
      </label>
      <label className="campo">Usuário, e-mail ou CPF
        <input value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder={login?.usuarioVisivel ? `${login.usuarioVisivel} (vazio mantém)` : ''} autoComplete="off" spellCheck={false} />
      </label>
      <label className="campo">Senha
        <span className="com-botao">
          <input type={ver ? 'text' : 'password'} value={senha} onChange={(e) => setSenha(e.target.value)} placeholder={login?.temSenha ? 'Guardada (vazio mantém)' : ''} autoComplete="new-password" spellCheck={false} />
          <button type="button" onClick={() => setVer(!ver)} aria-label={ver ? 'Esconder a senha' : 'Mostrar a senha'}>{ver ? <EyeOff size={16} /> : <Eye size={16} />}</button>
        </span>
        <small>Sem senha aqui, a extensão usa a que o Chrome tem salva para o site.</small>
      </label>

      <fieldset>
        <legend>Código de 2 fatores</legend>
        {!trocarTotp ? (
          <div className="linha">
            <span>Chave guardada.</span>
            <button type="button" className="fraco" onClick={() => setTrocarTotp(true)}>Trocar a chave</button>
          </div>
        ) : /^otpauth:/i.test(totp) ? (
          <>
            <CodigoDaChave chave={totp} />
            <button type="button" className="fraco" onClick={() => setTotp('')}>Ler outro QR code</button>
          </>
        ) : (
          <>
            <button type="button" className="forte" disabled={!aba} onClick={() => { void receberQr(lerQrDaTela(aba!.windowId)); }}>
              <QrCode size={16} aria-hidden /> Ler o QR code da tela
            </button>
            <small>Abra no site a tela que mostra o QR do Authenticator e clique. Também dá para colar aqui a imagem do QR (Ctrl+V) ou a chave escrita:</small>
            <input value={totp} onChange={(e) => setTotp(e.target.value)} placeholder="Chave, ex.: JBSW Y3DP EHPK 3PXP" spellCheck={false} aria-label="Chave do Authenticator" />
            {totp && <CodigoDaChave chave={totp} />}
          </>
        )}
      </fieldset>

      <Chave ligado={auto} mudar={setAuto} titulo="Entrar sozinho" detalhe="Ao abrir a tela de login, preenche e entra." />
      <Chave ligado={agente} mudar={setAgente} titulo="Agentes podem usar" detalhe="Eles pedem pelo nome e nunca veem a senha." />

      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="submit" className="forte" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Salvar'}</button>
        {login && <button type="button" className="perigo" data-armado={armado} onClick={apagar}>{armado ? 'Clique de novo para apagar' : 'Apagar'}</button>}
      </div>
    </form>
  );
}

export function Senhas() {
  const aba = useAbaAtual();
  const [lista, setLista] = useState<Listagem | null>(null);
  const [codigos, setCodigos] = useState<Map<string, Codigo>>(new Map());
  const [editando, setEditando] = useState<LoginDoCofre | 'novo' | null>(null);
  const [aviso, setAviso] = useState<{ t: string; ruim?: boolean } | null>(null);
  const [entrando, setEntrando] = useState('');

  const carregar = useCallback(async () => {
    try { setLista(await cofre<Listagem>({ type: 'COFRE_LISTAR' })); } catch (e) { setAviso({ t: texto(e), ruim: true }); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    const ler = () => { cofre<Codigo[]>({ type: 'COFRE_CODIGOS' }).then((l) => setCodigos(new Map(l.map((c) => [c.id, c]))), () => {}); };
    ler();
    const t = setInterval(ler, 1000);
    return () => clearInterval(t);
  }, []);

  const entrar = async (l: LoginDoCofre) => {
    setEntrando(l.id);
    setAviso(null);
    try {
      const r = await cofre<ResultadoDeEntrar>({ type: 'COFRE_ENTRAR', id: l.id, tabId: aba!.id });
      setAviso(r.entrou ? { t: `Entrou com ${l.nome}.` } : { t: `Não entrei com ${l.nome}: ${r.motivo}.`, ruim: true });
    } catch (e) { setAviso({ t: texto(e), ruim: true }); }
    setEntrando('');
  };
  const importar = async () => {
    try {
      const r = await cofre<{ trazidos: string[]; pulados: string[] }>({ type: 'COFRE_IMPORTAR' });
      setAviso({ t: `${r.trazidos.length ? `Vieram: ${r.trazidos.join(', ')}.` : 'Nada novo para trazer.'}${r.pulados.length ? ` Ficaram de fora: ${r.pulados.join('; ')}.` : ''} Confira se entra e então remova a extensão antiga.` });
    } catch (e) { setAviso({ t: texto(e), ruim: true }); }
    void carregar();
  };

  if (editando) {
    return <Formulario login={editando === 'novo' ? null : editando} aba={aba} fechar={(t) => { setEditando(null); if (t) setAviso({ t }); void carregar(); }} />;
  }
  if (!lista) return <p className="vazio">{aviso?.t ?? 'Abrindo o cofre…'}</p>;

  const daqui = lista.logins.filter((l) => siteCasa(l.sites, aba?.url));
  const outros = lista.logins.filter((l) => !daqui.includes(l));
  const recente = lista.aviso && Date.now() - lista.aviso.quando < 10 * 60_000 ? lista.aviso : null;
  const linha = (l: LoginDoCofre) => {
    const c = codigos.get(l.id);
    return (
      <li key={l.id}>
        <button type="button" className="login" onClick={() => setEditando(l)} aria-label={`Editar ${l.nome}`}>
          <b>{l.nome}</b>
          <small>{[l.usuarioVisivel, l.sites.length ? l.sites.join(', ') : 'sem site: só mostra o código'].filter(Boolean).join(' · ')}</small>
        </button>
        {c && <CodigoVivo c={c} />}
      </li>
    );
  };

  return (
    <>
      {aviso && <p className={aviso.ruim ? 'erro' : 'certo'} role="status">{aviso.t}</p>}
      {recente && !aviso && <p className="erro" role="status">{recente.login}: {recente.motivo}.</p>}

      {lista.antiga && (
        <section className="faixa">
          <p>A extensão “PJe - login automatico” está ligada. Traga os logins dela para cá.</p>
          <button type="button" className="forte" onClick={() => { void importar(); }}>Trazer os logins</button>
        </section>
      )}

      <section className="aqui">
        <h2>{aba?.host || 'Página do navegador'}</h2>
        {daqui.map((l) => {
          const c = codigos.get(l.id);
          return (
            <div key={l.id} className="aqui-login">
              <div className="linha">
                <button type="button" className="login" onClick={() => setEditando(l)} aria-label={`Editar ${l.nome}`}><b>{l.nome}</b><small>{l.usuarioVisivel || 'senha salva no Chrome'}</small></button>
                <button type="button" className="forte" disabled={Boolean(entrando)} onClick={() => { void entrar(l); }}><LogIn size={16} aria-hidden /> {entrando === l.id ? 'Entrando…' : 'Entrar agora'}</button>
              </div>
              {c && <CodigoVivo c={c} grande />}
            </div>
          );
        })}
        {!daqui.length && (aba?.host
          ? <><p>Nenhum login guardado para este site.</p><button type="button" className="forte" onClick={() => setEditando('novo')}><Plus size={16} aria-hidden /> Guardar login deste site</button></>
          : <p>Abra um site para guardar ou usar um login.</p>)}
      </section>

      <div className="linha titulo">
        <h3>{outros.length ? `Outros logins (${outros.length})` : 'Outros logins'}</h3>
        <button type="button" className="fraco" onClick={() => setEditando('novo')}><Plus size={14} aria-hidden /> Adicionar</button>
      </div>
      {outros.length ? <ul className="logins">{outros.map(linha)}</ul> : <p className="vazio">Os logins de outros sites aparecem aqui.</p>}
    </>
  );
}
