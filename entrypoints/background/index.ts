import { bridgeClient } from './bridge';
import { auditLogger } from './audit';
import { debuggerManager } from './debugger-manager';
import { iniciarAvisos } from './painel/avisos';
import { iniciarCofre } from './cofre';

export default defineBackground(() => {
  debuggerManager.init();
  auditLogger.init().catch((err) => console.warn('[Auditoria] sem IndexedDB, nada sera gravado:', err));
  iniciarAvisos();
  iniciarCofre();

  // Ponte com os agentes locais. Reconecta sozinha: se o servidor ainda nao estiver de pe, ela tenta de novo.
  void bridgeClient.start();

  // Clique no icone abre o painel direto pelo Chrome: abrir pelo service worker perdia o gesto do usuario.
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  // Atalho de teclado (chrome://extensions/shortcuts).
  chrome.commands.onCommand.addListener((comando, aba) => {
    if (comando === 'toggle-side-panel' && aba?.windowId !== undefined) {
      chrome.sidePanel.open({ windowId: aba.windowId }).catch((err) => console.warn('[Painel] nao abriu:', err));
    }
  });

  chrome.tabs.onRemoved.addListener((tabId) => { void debuggerManager.detach(tabId); });
});
