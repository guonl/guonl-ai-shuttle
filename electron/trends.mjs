const labels = { cpu: 'CPU', memory: '内存', disk: '根分区' }
export function rules(values) {
  const out = {}
  for (const key of Object.keys(labels)) {
    const n = values[key]
    if (!Number.isInteger(n) || n < 0 || n > 100)
      throw Error('阈值需为 0–100 的整数，0 表示关闭')
    out[key] = n
  }
  return out
}
export function appendSample(history, point) {
  const { time, cpu, memory, disk, ramKB, rootKB, rates } = point
  const alerts = []
  const previous = history.points.at(-1)
  for (const [key, label] of Object.entries(labels)) {
    const n = history.rules[key]
    if (
      n &&
      point[key] >= n &&
      (!previous || previous[key] < n || time - previous.time > 15000)
    )
      alerts.push(label + ' ' + point[key] + '% ≥ ' + n + '%')
  }
  const row = { time, cpu, memory, disk, ramKB, rootKB, rates, alerts }
  history.points = [...history.points.slice(-719), row]
  return row
}
