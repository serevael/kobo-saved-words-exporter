const { contextBridge, ipcRenderer } = require('electron');

const names = [
  'getState', 'importNow', 'chooseFile', 'updateWord', 'updateBook', 'setExcluded', 'setExported',
  'lookUpAgain', 'markBatchNotExported', 'planExport', 'saveCsv', 'copyText', 'showFile',
];

contextBridge.exposeInMainWorld('kobo', {
  ...Object.fromEntries(names.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  onState: (listener) => ipcRenderer.on('state', (_event, state) => listener(state)),
});
