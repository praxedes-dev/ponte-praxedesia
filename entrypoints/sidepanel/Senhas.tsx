import { useCallback, useEffect, useState, type ClipboardEvent, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { ChevronLeft, Eye, EyeOff } from 'lucide-react';
import type { LoginDoCofre, NovoLogin, ResultadoDeEntrar } from '../background/cofre';
import { gerarCodigo, lerChaveTotp, siteCasa } from '../background/cofre/logica';
import { Etiqueta, PonteGrande } from './Ponte';
import { cofre, texto, useAbaAtual, useDoisCliques, type AbaAtual } from './comum';
import { dadosDoLink, lerQrDaImagem, lerQrDaTela } from './qr';

interface Codigo { id: string; codigo: string; restam: number; passo: number }
interface Listagem { logins: LoginDoCofre[]; antiga: boolean; aviso: { quando: number; login: string; motivo: string } | null }

function useCopiar(codigo: string): [boolean, () => void] {
  const [copiado, setCopiado] = useState(false);
  const copiar = () => {
    void navigator.clipboard.writeText(codigo).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 1500); });
  };
  return [copiado, copiar];
}
const emDois = (c: string) => { const m = Math.ceil(c.length / 2); return <>{c.slice(0, m)}<i />{c.slice(m)}</>; };

/** O código do momento, para ler de longe: a ponte conta o tempo e o número ocupa a largura toda. */
function Travessia({ c, nome, detalhe, children }: { c: Omit<Codigo, 'id'>; nome: string; detalhe?: string; children?: ReactNode }) {
  const [copiado, copiar] = useCopiar(c.codigo);
  return (
    <section className="travessia">
      <PonteGrande passo={c.passo} />
      <div className="lado-a-lado travessia-topo"><h2>{nome}</h2><time>0:{String(c.restam).padStart(2, '0')}</time></div>
      <button type="button" className="numero" style={{ '--digitos': c.codigo.length } as CSSProperties} onClick={copiar} aria-label={`Copiar o código ${c.codigo}, vale mais ${c.restam} segundos`}>{emDois(c.codigo)}</button>
      {detalhe && <p className="travessia-detalhe">{detalhe}</p>}
      <div className="botoes">
        <button type="button" className="tom" onClick={copiar}>{copiado ? 'Copiado' : 'Copiar'}</button>
        {children}
      </div>
    </section>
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
    <Travessia c={c} nome="Chave lida" detalhe="Se o site pedir um código para confirmar, use este. Depois salve aqui embaixo." />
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
  const [soCodigo, setSoCodigo] = useState(login?.soCodigo ?? false);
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
      ...(login ? { id: login.id } : {}), nome: nome || sites.split(',')[0], sites: sites.split(','), auto, agente, soCodigo,
      ...(!soCodigo && (usuario || !login) ? { usuario } : {}), ...(!soCodigo && (senha || !login) ? { senha } : {}), ...(totp || !login ? { totp } : {}),
    };
    try { await cofre({ type: 'COFRE_SALVAR', login: n }); fechar(`${n.nome} salvo.`); } catch (x) { setErro(texto(x)); setOcupado(false); }
  };
  const [armado, apagar] = useDoisCliques(() => {
    cofre({ type: 'COFRE_APAGAR', id: login!.id }).then(() => fechar(`${login!.nome} apagado.`), (x) => setErro(texto(x)));
  });

  return (
    <form className="formulario" onSubmit={(e) => { void salvar(e); }} onPaste={colar} autoComplete="off">
      <button type="button" className="voltar" onClick={() => fechar()} aria-label="Voltar"><ChevronLeft size={24} aria-hidden /></button>
      <h1>{login ? login.nome : 'Novo login'}</h1>

      <label className="campo">Site
        <input value={sites} onChange={(e) => setSites(e.target.value)} placeholder="github.com" spellCheck={false} />
        <small>O login só funciona neste endereço exato. Mais de um: separe com vírgula.</small>
      </label>
      <label className="campo">Nome
        <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="GitHub" />
        <small>É por este nome que você pede ao agente.</small>
      </label>
      <div className="escolha" role="radiogroup" aria-label="O que guardar">
        <button type="button" role="radio" aria-checked={!soCodigo} onClick={() => setSoCodigo(false)}>Senha e código</button>
        <button type="button" role="radio" aria-checked={soCodigo} onClick={() => setSoCodigo(true)}>Só o código</button>
      </div>
      {soCodigo ? <small className="explica">Você entra com o seu certificado ou a sua senha. Quando o site pedir o código, a ponte põe.</small> : <>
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
      </>}

      <fieldset>
        <legend>Código de 2 fatores</legend>
        {!trocarTotp ? (
          <div className="lado-a-lado">
            <span>Chave guardada</span>
            <button type="button" className="link" onClick={() => setTrocarTotp(true)}>Trocar a chave</button>
          </div>
        ) : /^otpauth:/i.test(totp) ? (
          <>
            <CodigoDaChave chave={totp} />
            <button type="button" className="link" onClick={() => setTotp('')}>Ler outro QR code</button>
          </>
        ) : (
          <>
            <small>Abra no site a tela que mostra o QR code do Authenticator e clique:</small>
            <button type="button" className="tom" disabled={!aba} onClick={() => { void receberQr(lerQrDaTela(aba!.windowId)); }}>Ler o QR code da tela</button>
            <small>Ou cole aqui a imagem do QR code (Ctrl+V) ou a chave escrita:</small>
            <input value={totp} onChange={(e) => setTotp(e.target.value)} placeholder="Chave, ex.: JBSW Y3DP EHPK 3PXP" spellCheck={false} aria-label="Chave do Authenticator" />
            {totp && <CodigoDaChave chave={totp} />}
          </>
        )}
      </fieldset>

      <Chave ligado={auto} mudar={setAuto} titulo={soCodigo ? 'Pôr o código sozinho' : 'Entrar sozinho'} detalhe={soCodigo ? 'Quando a tela do código aparecer.' : 'Ao abrir a tela de login, preenche e entra.'} />
      <Chave ligado={agente} mudar={setAgente} titulo="Agentes podem usar" detalhe={soCodigo ? 'Eles pedem pelo nome e nunca veem a chave.' : 'Eles pedem pelo nome e nunca veem a senha.'} />

      {erro && <p className="erro" role="alert">{erro}</p>}
      <div className="botoes rodape">
        {login && <button type="button" className="tom perigo" data-armado={armado} onClick={apagar}>{armado ? 'Clique de novo para apagar' : 'Apagar'}</button>}
        <button type="submit" className="forte" disabled={ocupado}>{ocupado ? 'Salvando' : 'Salvar'}</button>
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
      setAviso(r.entrou ? { t: l.soCodigo ? `Código de ${l.nome} aceito.` : `Entrou com ${l.nome}.` } : { t: `Não entrei com ${l.nome}: ${r.motivo}.`, ruim: true });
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
  if (!lista) return <p className="vazio">{aviso?.t ?? 'Abrindo o cofre'}</p>;

  const daqui = lista.logins.filter((l) => siteCasa(l.sites, aba?.url));
  const [principal, ...maisDaqui] = daqui;
  const outros = lista.logins.filter((l) => !daqui.includes(l));
  const recente = lista.aviso && Date.now() - lista.aviso.quando < 10 * 60_000 ? lista.aviso : null;
  const cor = (l: LoginDoCofre) => lista.logins.indexOf(l);
  const botaoEntrar = (l: LoginDoCofre) => (
    <button type="button" className="forte" disabled={Boolean(entrando)} onClick={() => { void entrar(l); }}>{l.soCodigo ? (entrando === l.id ? 'Pondo' : 'Pôr no site') : entrando === l.id ? 'Entrando' : 'Entrar'}</button>
  );
  const codigo = principal && codigos.get(principal.id);
  const quem = principal && (principal.usuarioVisivel || (principal.soCodigo ? 'só o código' : 'senha salva no Chrome'));

  return (
    <>
      {codigo ? (
        <Travessia key={principal.id} c={codigo} nome={principal.nome} detalhe={quem}>{botaoEntrar(principal)}</Travessia>
      ) : principal ? (
        <section className="travessia">
          <PonteGrande />
          <h2 className="travessia-nome">{principal.nome}</h2>
          <p className="travessia-detalhe">{quem}</p>
          <div className="botoes">{botaoEntrar(principal)}</div>
        </section>
      ) : (
        <section className="calma">
          <PonteGrande />
          {aba?.host ? <><p>{aba.host}</p><h1>Nenhum login guardado</h1><button type="button" className="forte" onClick={() => setEditando('novo')}>Guardar login deste site</button></>
            : <><p>Senhas</p><h1>Abra um site para entrar com o cofre</h1></>}
        </section>
      )}

      {aviso && <p className={aviso.ruim ? 'erro' : 'certo'} role="status">{aviso.t}</p>}
      {recente && !aviso && <p className="erro" role="status">{recente.login}: {recente.motivo}.</p>}
      {lista.antiga && (
        <section className="recado">
          <p>A extensão “PJe - login automatico” está ligada. Traga os logins dela para cá.</p>
          <button type="button" className="forte" onClick={() => { void importar(); }}>Trazer os logins</button>
        </section>
      )}

      <ul className="lista">
        {[...(principal ? [principal] : []), ...maisDaqui, ...outros].map((l) => <LinhaDoLogin key={l.id} l={l} c={codigos.get(l.id)} cor={cor(l)} principal={l === principal} editar={() => setEditando(l)} entrar={maisDaqui.includes(l) ? botaoEntrar(l) : null} />)}
        <li><button type="button" className="link" onClick={() => setEditando('novo')}>Adicionar login</button></li>
      </ul>
    </>
  );
}

/** Login do site aberto aparece grande em cima; na lista ele fica só para editar. */
function LinhaDoLogin({ l, c, cor, principal, editar, entrar }: { l: LoginDoCofre; c?: Codigo; cor: number; principal: boolean; editar: () => void; entrar: ReactNode }) {
  const [copiado, copiar] = useCopiar(c?.codigo ?? '');
  return (
    <li>
      <button type="button" className="quem" onClick={editar} aria-label={`Editar ${l.nome}`}>
        <Etiqueta cor={cor} passo={c && !principal ? c.passo : undefined} />
        <span><b>{l.nome}</b><small>{l.usuarioVisivel || (l.soCodigo ? 'só o código' : l.sites.length ? l.sites[0] : 'só mostra o código')}</small></span>
      </button>
      {principal ? <button type="button" className="link" onClick={editar} tabIndex={-1} aria-hidden>Editar</button>
        : c ? <button type="button" className="codigo" onClick={copiar} aria-label={`Copiar o código ${c.codigo}, vale mais ${c.restam} segundos`}>{copiado ? 'Copiado' : emDois(c.codigo)}</button> : entrar}
    </li>
  );
}
