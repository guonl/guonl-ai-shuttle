import { app, dialog, Tray, Menu, nativeImage, shell } from 'electron'
import path from 'node:path'

export function desktop(win, read, write, smoke, hasWork) {
  const prefs = read('desktop') || {
    id: 'desktop',
    tray: false,
    updates: false,
  }
  let tray,
    quitting = false,
    checking = false
  const show = () => {
    win.show()
    win.focus()
  }
  const alert = (message, detail = '') =>
    dialog.showMessageBox(win, { message, detail })
  async function check(manual) {
    if (smoke || checking) return
    if (!app.isPackaged) {
      if (manual) await alert('请在安装版本中检查更新')
      return
    }
    checking = true
    try {
      const mod = await import('electron-updater')
      const updater = mod.autoUpdater || mod.default.autoUpdater
      updater.autoDownload = false
      updater.autoInstallOnAppQuit = false
      if (!updater.listenerCount('error')) updater.on('error', () => {})
      const result = await updater.checkForUpdates()
      if (!result?.isUpdateAvailable) {
        if (manual) await alert('已是最新版本', app.getVersion())
        return
      }
      const version = result.updateInfo.version
      const mac = process.platform === 'darwin'
      const reply = await dialog.showMessageBox(win, {
        message: '发现 Shuttle ' + version,
        detail: mac
          ? '当前为临时签名版本，请从项目发布页下载更新。'
          : '从项目发布页下载并验证安装包，下载后可选择安装时间。',
        buttons: ['稍后', mac ? '打开发布页' : '下载'],
        defaultId: 0,
        cancelId: 0,
      })
      if (!reply.response) return
      if (mac)
        return await shell.openExternal(
          'https://github.com/guonl/guonl-ai-shuttle/releases/latest',
        )
      await updater.downloadUpdate()
      if (hasWork()) {
        await alert('更新已下载', '结束连接后再次检查更新即可安装。')
        return
      }
      const install = await dialog.showMessageBox(win, {
        message: '更新已下载，立即重启安装？',
        buttons: ['稍后', '重启安装'],
        defaultId: 0,
        cancelId: 0,
      })
      if (install.response && !hasWork()) {
        quitting = true
        updater.quitAndInstall(false, true)
      }
    } catch (e) {
      if (manual)
        await alert(
          '暂时无法检查或下载更新',
          '请检查网络以及项目是否已发布对应版本。\n' + e.message.slice(0, 180),
        )
    } finally {
      checking = false
    }
  }
  function sync() {
    if (!prefs.tray) {
      tray?.destroy()
      tray = undefined
      return
    }
    if (tray) return
    const icon = nativeImage
      .createFromPath(
        app.isPackaged
          ? path.join(process.resourcesPath, 'tray.png')
          : path.join(import.meta.dirname, '../build/icon.png'),
      )
      .resize({ width: 18, height: 18 })
    if (icon.isEmpty()) throw Error('托盘图标加载失败')
    tray = new Tray(icon)
    tray.setToolTip('Shuttle')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '显示 Shuttle', click: show },
        {
          label: '检查更新',
          click: () => {
            show()
            void check(true)
          },
        },
        { type: 'separator' },
        { label: '退出 Shuttle', click: () => app.quit() },
      ]),
    )
    tray.on('click', show)
  }
  app.on('activate', show)
  app.on('before-quit', () => {
    quitting = true
  })
  win.on('close', (e) => {
    if (tray && !quitting) {
      e.preventDefault()
      win.hide()
    }
  })
  sync()
  if (prefs.updates && !smoke)
    setTimeout(() => {
      if (prefs.updates && !win.isDestroyed()) void check(false)
    }, 10000).unref()
  return {
    reset: () => {
      quitting = false
    },
    async run(d) {
      if (d.op === 'check') await check(true)
      if (d.op === 'save') {
        prefs.tray = !!d.tray
        prefs.updates = !!d.updates
        sync()
        write('desktop', prefs)
      }
      return prefs
    },
  }
}
