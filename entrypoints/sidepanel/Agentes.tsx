import { useState } from 'react';
import { Etiqueta } from './Ponte';
import { useDoisCliques } from './comum';

export interface Periodo { chamadas: number; chars: number; tokens_texto: number; prints: number; tokens_imagem: number; tokens: number }
export interface Painel {
  extensaoOnline: boolean;
  bloqueados: number;
  agentes: Array<{
    clientId: string; nome: string; tabId?: number; titulo?: string; site?: string; modo?: 'leitura' | 'acao'; bloqueado: boolean;
    ultimaAcao?: { acao: string; ok: boolean; quando: number; erro?: string };
  }>;
  recentes: Array<{ quando: number; clientId: string; agente?: string; acao: string; ok: boolean; ms: number; site?: string; erro?: string }>;
  consumo: {
    servidor: ({ hoje: Periodo; sete_dias: Periodo; mes_atual: Periodo; mes_anterior: Periodo; top_tools_7d: Array<Periodo & { tool: string }>; erro?: string }) | null;
    sites: Array<{ site: string; chars: number; prints: number; tokens: number }>;
  };
}

function haQuanto(quando: number): string {
  const s = Math.max(0, Math.round((Date.now() - quando) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}
const mil = (n: number) => (n < 1000 ? String(n) : n < 1e6 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0).replace('.', ',')} mil` : `${(n / 1e6).toFixed(1).replace('.', ',')} mi`);

/** O nome interno da ação em palavra de gente. O que não está aqui aparece como veio. */
const ACAO: Record<string, string> = {
  navigate: 'abriu página', click: 'clicou', cap_click_xy: 'clicou', type: 'digitou', cap_digitar: 'digitou', press_key: 'tecla',
  read_page: 'leu a página', extract: 'leu o texto', cap_js: 'rodou script', cap_print: 'print', cap_screenshot_ref: 'print', scroll: 'rolou',
  open_tab: 'abriu aba', close_tab: 'fechou aba', switch_tab: 'trocou de aba', wait_for: 'esperou', wait_for_text: 'esperou texto',
  cap_entrar: 'entrou com o cofre', cap_form_input: 'preencheu campo', cap_form_fill: 'preencheu formulário', cap_upload_lote: 'anexou arquivos',
  cap_upload: 'anexou arquivo', cap_download: 'baixou', cap_download_esperar: 'baixou', cap_hover: 'passou o ponteiro', cap_entregar_aba: 'entregou a aba',
  bridge_tabs: 'viu as abas', cap_tabs_all: 'viu as abas', cap_use_tab: 'usou sua aba', cap_use_current_tab: 'olhou sua aba',
};
const nomeDaAcao = (a: string) => ACAO[a] ?? a.replace(/^cap_/, '').replace(/_/g, ' ');

function Zerar() {
  const [msg, setMsg] = useState('');
  const [armado, clicar] = useDoisCliques(() => {
    chrome.runtime.sendMessage({ type: 'PONTE_ZERAR_CONTADORES' }, (r) => {
      setMsg(chrome.runtime.lastError || !r?.ok ? 'Não consegui zerar.' : 'Zerado. O histórico foi arquivado.');
    });
  });
  return <div className="lado-a-lado"><small role="status">{msg}</small><button type="button" className="link" onClick={clicar}>{armado ? 'Clique de novo para zerar' : 'Zerar contagem'}</button></div>;
}

/** 88.000 vira 88 com "mil" pequeno do lado, como peso na balança. */
function Medida({ titulo, n }: { titulo: string; n: number }) {
  const [valor, unidade] = mil(n).split(' ');
  return <div><small>{titulo}</small><strong>{valor}{unidade && <em>{unidade}</em>}</strong></div>;
}

export function Agentes({ painel }: { painel: Painel | null }) {
  if (!painel) return <p className="vazio">Carregando</p>;
  const s = painel.consumo.servidor;
  const antes: Array<[string, Periodo]> = s && !s.erro ? [['7 dias', s.sete_dias], ['Este mês', s.mes_atual], ['Mês passado', s.mes_anterior]] : [];
  const mexendo = (a: Painel['agentes'][number]) => Boolean(a.ultimaAcao && Date.now() - a.ultimaAcao.quando < 60_000);
  return (
    <>
      <h1>Agentes</h1>
      {painel.agentes.length ? (
        <ul className="lista">
          {painel.agentes.map((a, i) => (
            <li key={a.clientId}>
              <div className="quem">
                <Etiqueta cor={i} quieta={a.bloqueado || !mexendo(a)} />
                <span><b>{a.nome}</b><small>{a.bloqueado ? 'parado por você' : a.site ? `${a.site}${a.modo === 'leitura' ? ', só lendo a sua aba' : ''}` : 'sem aba aberta'}</small></span>
              </div>
              {a.ultimaAcao && <span className="feito" title={a.ultimaAcao.erro}><b className={a.ultimaAcao.ok ? '' : 'erro'}>{nomeDaAcao(a.ultimaAcao.acao)}{a.ultimaAcao.ok ? '' : ': falhou'}</b><small>há {haQuanto(a.ultimaAcao.quando)}</small></span>}
            </li>
          ))}
        </ul>
      ) : <p className="vazio">Nenhum agente usando o Chrome.</p>}

      <h3>Hoje</h3>
      {s && !s.erro ? (
        <>
          <div className="medidas"><Medida titulo="Chamadas" n={s.hoje.chamadas} /><Medida titulo="Tokens" n={s.hoje.tokens} /></div>
          <ul className="lista curta">{antes.map(([n, p]) => <li key={n}><span>{n}</span><small>{mil(p.chamadas)} chamadas</small><b>{mil(p.tokens)}</b></li>)}</ul>
          <small>Tokens: estimativa do que a ponte respondeu, não o gasto total do modelo.</small>
        </>
      ) : <p className="vazio">{s?.erro ? `Não consegui ler a medição: ${s.erro}` : 'Sem resposta do servidor da ponte.'}</p>}

      <h3>Últimas ações</h3>
      {painel.recentes.length ? (
        <ul className="lista curta">
          {painel.recentes.map((r, i) => (
            <li key={`${r.quando}-${i}`} title={r.erro}>
              <span className={r.ok ? '' : 'erro'}>{nomeDaAcao(r.acao)}{r.ok ? '' : ': falhou'}</span><small>{r.site ?? r.agente ?? ''}</small><time>{haQuanto(r.quando)}</time>
            </li>
          ))}
        </ul>
      ) : <p className="vazio">Nada ainda.</p>}

      {painel.consumo.sites.length > 0 && (
        <>
          <h3>Sites que mais pesam em 7 dias</h3>
          <ul className="lista curta">{painel.consumo.sites.map((x) => <li key={x.site}><span>{x.site}</span><b>{mil(x.tokens)}</b></li>)}</ul>
        </>
      )}
      <Zerar />
    </>
  );
}
