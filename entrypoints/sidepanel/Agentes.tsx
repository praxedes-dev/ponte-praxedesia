import { useState } from 'react';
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
  return <div className="linha"><small role="status">{msg}</small><button type="button" className="fraco" onClick={clicar}>{armado ? 'Clique de novo para zerar' : 'Zerar contagem'}</button></div>;
}

export function Agentes({ painel }: { painel: Painel | null }) {
  if (!painel) return <p className="vazio">Carregando…</p>;
  const s = painel.consumo.servidor;
  const periodos: Array<[string, Periodo]> = s && !s.erro ? [['Hoje', s.hoje], ['7 dias', s.sete_dias], ['Este mês', s.mes_atual], ['Mês passado', s.mes_anterior]] : [];
  return (
    <>
      <h3>Conectados agora</h3>
      {painel.agentes.length ? (
        <ul className="agentes">
          {painel.agentes.map((a) => (
            <li key={a.clientId}>
              <span className="ponto" data-estado={a.bloqueado ? 'parado' : a.ultimaAcao && Date.now() - a.ultimaAcao.quando < 60_000 ? 'ativo' : 'quieto'} />
              <span><b>{a.nome}</b><small>{a.bloqueado ? 'parado por você' : a.site ? `em ${a.site}${a.modo === 'leitura' ? ', só lendo a sua aba' : ''}` : 'sem aba aberta'}</small></span>
              {a.ultimaAcao && <small className={a.ultimaAcao.ok ? '' : 'ruim'} title={a.ultimaAcao.erro}>{nomeDaAcao(a.ultimaAcao.acao)}{a.ultimaAcao.ok ? '' : ': falhou'}, há {haQuanto(a.ultimaAcao.quando)}</small>}
            </li>
          ))}
        </ul>
      ) : <p className="vazio">Nenhum agente usando o Chrome.</p>}

      <h3>Últimas ações</h3>
      {painel.recentes.length ? (
        <ul className="acoes-recentes">
          {painel.recentes.map((r, i) => (
            <li key={`${r.quando}-${i}`} title={r.erro} className={r.ok ? '' : 'ruim'}>
              <span>{nomeDaAcao(r.acao)}{r.ok ? '' : ': falhou'}</span><small>{r.site ?? r.agente ?? ''}</small><time>{haQuanto(r.quando)}</time>
            </li>
          ))}
        </ul>
      ) : <p className="vazio">Nada ainda.</p>}

      <h3>Quanto a ponte devolveu aos agentes</h3>
      {periodos.length ? (
        <table>
          <thead><tr><th>Período</th><th>Chamadas</th><th>Prints</th><th>Tokens</th></tr></thead>
          <tbody>{periodos.map(([n, p]) => <tr key={n}><td>{n}</td><td>{mil(p.chamadas)}</td><td>{mil(p.prints)}</td><td>{mil(p.tokens)}</td></tr>)}</tbody>
        </table>
      ) : <p className="vazio">{s?.erro ? `Não consegui ler a medição: ${s.erro}` : 'Sem resposta do servidor da ponte.'}</p>}
      <small>Estimativa do que a ponte respondeu, não o gasto total do modelo.</small>
      {painel.consumo.sites.length > 0 && <p className="sites"><b>Sites que mais pesam em 7 dias:</b> {painel.consumo.sites.map((x) => `${x.site} (${mil(x.tokens)})`).join(', ')}</p>}
      <Zerar />
    </>
  );
}
