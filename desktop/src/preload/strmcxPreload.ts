import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('ReactNativeWebView', {
  postMessage(raw: string) {
    ipcRenderer.send('kaizoku:strmcx-msg', String(raw || ''));
  },
});
