/** Uma aba de uma sessao de agente. */
export interface TabSession {
  tabId: number;
  windowId: number;
  url: string;
  title?: string;
}

/** A sessao de um agente: as abas dele e em qual ele esta. */
export interface AgentWorkspace {
  workspaceId: string;
  name: string;
  activeTabId: number;
  tabs: Record<number, TabSession>;
}

export interface ActionTarget {
  strategy: 'semantic' | 'xpath' | 'coordinates' | 'agent-id';
  role?: string;
  text?: string;
  placeholder?: string;
  ariaLabel?: string;
  x?: number;
  y?: number;
  agentId?: number;
  /** Na busca semantica, casa o nome INTEIRO e recusa ambiguidade (lista os candidatos). */
  exato?: boolean;
}

export interface PlannedAction {
  type: string;
  target?: ActionTarget;
  params?: Record<string, unknown>;
}

export interface PageState {
  url: string;
  title: string;
  interactiveElements: InteractiveElement[];
  textContent: string;
  contentLength: number;
  screenshot?: string;
  accessibilityTree?: string;
  /** B3: ha nos cortados por profundidade (a leitura nao mostra tudo). */
  avisoProfundidade?: string;
  /** Fase 4: escopo sem resultado, itens omitidos, pagina trocou durante a leitura. */
  avisoLeitura?: string;
}

export interface InteractiveElement {
  agentId: number;
  tag: string;
  role: string;
  text: string;
  ariaLabel?: string;
  placeholder?: string;
  ariaPlaceholder?: string; // used by CodeMirror / rich editors instead of placeholder=""
  ce?: string;              // contenteditable attribute value ("true", "", "plaintext-only")
  href?: string;
  type?: string;
  /** Fase 4 (L1): o centro do elemento esta fora da janela da aba. */
  foraDaVista?: boolean;
  isSubmit?: boolean;       // true when element looks like a chat/form submit button (Run, Send, Submit…)
  rect: { x: number; y: number; w: number; h: number };
}

/** Um evento por comando da ponte (capacidades/auditoria.ts). */
export interface AuditEvent {
  id: string;
  workspaceId: string;
  tabId?: number;
  type: 'bridge_command';
  timestamp: number;
  payload: Record<string, unknown>;
}
