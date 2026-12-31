const { contextBridge, ipcRenderer, webUtils } = require('electron')
contextBridge.exposeInMainWorld('shuttle', {
  call: (action, data) => {
    if (action === 'dropFiles') throw Error('请拖入本机文件')
    return ipcRenderer.invoke('shuttle', action, data)
  },
  drop: (id, remote, files) =>
    ipcRenderer.invoke('shuttle', 'dropFiles', {
      id,
      remote,
      paths: files.map((file) => webUtils.getPathForFile(file)),
    }),
  listen: (fn) => {
    const listener = (_, payload) => fn(payload)
    ipcRenderer.on('event', listener)
    return () => ipcRenderer.off('event', listener)
  },
})
