const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, listener) {
  const receive = (_event, value) => listener(value)
  ipcRenderer.on(channel, receive)
  return () => ipcRenderer.removeListener(channel, receive)
}

contextBridge.exposeInMainWorld('mixstreamDesktop', {
  config: () => ipcRenderer.invoke('desktop:config'),
  settings: patch => ipcRenderer.invoke('desktop:settings', patch),
  signIn: url => ipcRenderer.invoke('desktop:sign-in', url),
  storage: {
    getItem: key => ipcRenderer.invoke('desktop:session:get', key),
    setItem: (key, value) => ipcRenderer.invoke('desktop:session:set', key, value),
    removeItem: key => ipcRenderer.invoke('desktop:session:remove', key),
  },
  edge: (name, body, token) => ipcRenderer.invoke('desktop:edge', name, body, token),
  activity: playback => ipcRenderer.invoke('desktop:activity', playback),
  reconnectDiscord: () => ipcRenderer.invoke('desktop:discord-reconnect'),
  update: action => ipcRenderer.invoke('desktop:update', action),
  onMedia: listener => subscribe('desktop:media', listener),
  onDiscord: listener => subscribe('desktop:discord', listener),
  onUpdate: listener => subscribe('desktop:update-state', listener),
})
