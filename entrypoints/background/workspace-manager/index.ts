import { debuggerManager } from '../debugger-manager';
import type { AgentWorkspace, TabSession } from '../../../shared/types';

/**
 * Quais abas sao de cada sessao de agente. So em memoria: a ponte nunca usou o que voltava do storage, e o que
 * ficava la acumulava sessoes mortas para sempre (com risco de um id de aba reciclado cair numa aba do usuario).
 */
class WorkspaceManager {
  private workspaces = new Map<string, AgentWorkspace>();

  constructor() {
    void chrome.storage.local.remove('workspaces'); // sobra das versoes que gravavam

    // O Chrome descarta aba parada para poupar memoria e o debugger cai junto: recarrega e anexa de novo.
    chrome.tabs.onUpdated.addListener((tabId, mudou) => {
      if (!mudou.discarded || !this.donoDaAba(tabId)) return;
      void (async () => {
        try {
          await chrome.tabs.reload(tabId);
          await new Promise((r) => { setTimeout(r, 2000); });
          await debuggerManager.attach(tabId);
        } catch (err) {
          console.warn(`[Workspace] nao recuperei a aba ${tabId} descartada:`, err);
        }
      })();
    });
    chrome.tabs.onRemoved.addListener((tabId) => {
      const ws = this.donoDaAba(tabId);
      if (ws) delete ws.tabs[tabId];
    });
  }

  private donoDaAba(tabId: number): AgentWorkspace | undefined {
    return [...this.workspaces.values()].find((w) => tabId in w.tabs);
  }

  async create(nome: string, tab: chrome.tabs.Tab): Promise<AgentWorkspace> {
    const ws: AgentWorkspace = { workspaceId: crypto.randomUUID(), name: nome, activeTabId: tab.id!, tabs: {} };
    this.workspaces.set(ws.workspaceId, ws);
    this.porAba(ws.workspaceId, tab);
    // Falha aqui nao invalida o workspace: o motor anexa de novo no primeiro comando.
    await debuggerManager.attach(tab.id!).catch((err) => console.warn('[Workspace] debugger nao anexou agora:', err));
    return ws;
  }

  get(workspaceId: string): AgentWorkspace | undefined { return this.workspaces.get(workspaceId); }

  /**
   * Inclui a aba no objeto VIVO. Trocar a lista inteira por uma copia perdia a aba do subagente vizinho quando os
   * dois abriam ao mesmo tempo.
   */
  porAba(workspaceId: string, tab: chrome.tabs.Tab, url?: string): void {
    const ws = this.workspaces.get(workspaceId);
    if (!ws || tab.id === undefined) return;
    const info: TabSession = { tabId: tab.id, windowId: tab.windowId, url: url ?? tab.url ?? 'about:blank', ...(tab.title ? { title: tab.title } : {}) };
    ws.tabs[tab.id] = info;
  }

  tirarAba(workspaceId: string, tabId: number): void {
    const ws = this.workspaces.get(workspaceId);
    if (ws) delete ws.tabs[tabId];
  }

  switchActiveTab(workspaceId: string, tabId: number): void {
    const ws = this.workspaces.get(workspaceId);
    if (ws) ws.activeTabId = tabId;
  }

  async destroy(workspaceId: string): Promise<void> {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) return;
    this.workspaces.delete(workspaceId);
    for (const tabId of Object.keys(ws.tabs).map(Number)) await debuggerManager.detach(tabId);
  }
}

export const workspaceManager = new WorkspaceManager();
