import { useEffect, useState } from 'react'
import { call, Data, warn } from './api'
import { ArchiveRestore, Download, RefreshCw } from 'lucide-react'
export function Preferences({ apply }: { apply: (s: Data) => void }) {
  const [prefs, set] = useState({ tray: false, updates: false }),
    [mode, pick] = useState(''),
    [busy, wait] = useState(false)
  useEffect(() => {
    call('desktop').then(set).catch(warn)
  }, [])
  function toggle(field: 'tray' | 'updates') {
    call('desktop', { ...prefs, op: 'save', [field]: !prefs[field] })
      .then(set)
      .catch(warn)
  }
  const exporting = mode === 'export'
  return (
    <div className="settings">
      <header>
        <h2>桌面与备份</h2>
        <button
          className="outline"
          onClick={() => call('desktop', { op: 'check' }).catch(warn)}
        >
          <RefreshCw />
          检查更新
        </button>
      </header>
      <div className="row pref">
        <label>
          <input
            type="checkbox"
            checked={prefs.tray}
            onChange={() => toggle('tray')}
          />{' '}
          关闭窗口时保留在托盘
        </label>
        <label>
          <input
            type="checkbox"
            checked={prefs.updates}
            onChange={() => toggle('updates')}
          />{' '}
          启动时检查 GitHub 更新
        </label>
      </div>
      <div className="row">
        <button className="outline" onClick={() => pick('export')}>
          <Download />
          导出加密备份
        </button>
        <button className="outline" onClick={() => pick('import')}>
          <ArchiveRestore />
          导入备份
        </button>
      </div>
      {mode && (
        <div className="shade">
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              if (exporting && form.get('password') !== form.get('confirm'))
                return warn('两次密码不一致')
              wait(true)
              try {
                const result = await call('backup', {
                  mode,
                  password: form.get('password'),
                  include: form.has('include'),
                })
                if (result) {
                  if (!exporting) apply(result)
                  pick('')
                  warn(
                    exporting
                      ? '加密备份已保存'
                      : '已导入配置副本，请核对主机与模型地址',
                  )
                }
              } catch (e) {
                warn(e)
              } finally {
                wait(false)
              }
            }}
          >
            <h2>{exporting ? '导出加密备份' : '导入加密备份'}</h2>
            <small>
              {exporting
                ? '包含主机、模型和 Agent。私钥、私钥口令、常用命令、指纹与历史均不导出。请妥善保管备份密码。'
                : '仅导入可信的 .shuttle 文件。新建副本并关联跳板机和模型，不替换原配置。私钥需重新选择。'}
            </small>
            <label>
              备份密码
              <input
                type="password"
                name="password"
                required
                minLength={10}
                maxLength={512}
                autoFocus
                placeholder="至少 10 个字符"
              />
            </label>
            {exporting && (
              <>
                <label>
                  再次输入密码
                  <input type="password" name="confirm" required />
                </label>
                <label className="check">
                  <input type="checkbox" name="include" />
                  包含已保存的 SSH 登录密码和模型密钥
                </label>
              </>
            )}
            <footer>
              <button type="button" disabled={busy} onClick={() => pick('')}>
                取消
              </button>
              <button className="primary" disabled={busy}>
                {busy ? '处理中…' : exporting ? '选择保存位置' : '选择备份文件'}
              </button>
            </footer>
          </form>
        </div>
      )}
    </div>
  )
}
