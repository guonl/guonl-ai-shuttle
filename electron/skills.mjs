export function validateSkills(items = []) {
  if (!Array.isArray(items) || items.length > 20)
    throw Error('每个角色最多 20 个技能')
  const names = new Set()
  return items.map((item) => {
    if (
      typeof item.name !== 'string' ||
      !item.name.trim() ||
      item.name.length > 48 ||
      names.has(item.name.trim())
    )
      throw Error('技能名称为空、过长或重复')
    names.add(item.name.trim())
    if (
      !Array.isArray(item.steps) ||
      !item.steps.length ||
      item.steps.length > 8 ||
      item.steps.some(
        (s) => typeof s !== 'string' || !s.trim() || s.length > 4000,
      )
    )
      throw Error('每个技能需有 1 至 8 个非空步骤，每步最多 4000 字符')
    return { name: item.name.trim(), steps: item.steps.map((s) => s.trim()) }
  })
}
