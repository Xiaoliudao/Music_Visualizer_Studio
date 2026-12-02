const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('studioDesktop',Object.freeze({
  chooseDirectory:()=>ipcRenderer.invoke('studio:choose-directory'),
}));
