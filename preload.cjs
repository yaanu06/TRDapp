const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trd', {
  chatgpt: {
    session: () => ipcRenderer.invoke('chatgpt:session'),
    connect: (reconsent = false) => ipcRenderer.invoke('chatgpt:connect', reconsent),
    verify: () => ipcRenderer.invoke('chatgpt:verify'),
    test: () => ipcRenderer.invoke('chatgpt:test'),
    visionTest: () => ipcRenderer.invoke('chatgpt:vision-test'),
    analyzeChart: (symbol, includeDaily) => ipcRenderer.invoke('chatgpt:analyze-chart', symbol, includeDaily),
    disconnect: () => ipcRenderer.invoke('chatgpt:disconnect'),
    models: () => ipcRenderer.invoke('chatgpt:models'),
    usage: () => ipcRenderer.invoke('chatgpt:usage')
  }
});
