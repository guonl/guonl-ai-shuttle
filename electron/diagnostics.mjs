export const checks = Object.freeze({
  disk: 'df -h',
  load: 'uptime',
  memory: 'free -m',
  system: 'uname -sr',
})
export async function diagnose(s, key, confirm, allowed) {
  if (!Object.hasOwn(checks, key) || !allowed() || s.closed || s.diagnosing)
    throw Error('诊断不可用')
  s.diagnosing = true
  try {
    const command = checks[key]
    if (
      !(await confirm(
        '运行一次只读诊断？',
        s.host.user +
          '@' +
          s.host.address +
          ':' +
          s.host.port +
          '\n' +
          command +
          '\n结果仅在本机预览，不自动发送给模型。',
        '执行',
      ))
    )
      return
    if (s.closed || !allowed()) throw Error('授权已失效')
    return await new Promise((resolve, reject) => {
      let output = '',
        channel,
        finished = false
      function finish(error) {
        if (finished) return
        finished = true
        clearTimeout(timer)
        if (error) {
          channel?.close()
          reject(error)
        } else resolve(command + '\n' + output)
      }
      const timer = setTimeout(() => finish(Error('诊断超时')), 12000)
      s.client.exec(command, (err, ch) => {
        if (err) return finish(err)
        if (finished) return ch.close()
        channel = ch
        const collect = (data) => {
          output += data.toString()
          if (Buffer.byteLength(output) > 12000)
            finish(Error('诊断结果超过 12 KB'))
        }
        ch.on('data', collect)
          .on('error', finish)
          .on('close', () => finish())
        ch.stderr.on('data', collect)
      })
    })
  } finally {
    s.diagnosing = false
  }
}
