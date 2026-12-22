// 大肥鱼记忆库 · pure local filesystem retrieval, zero network, zero dependencies.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

const MAX_READ = 30000

/** DSH Go keeps user workspaces under /root/workspace; desktop DSH uses $HOME/.dsh. */
export function defaultVaultDir() {
  try {
    if (fs.existsSync('/root/workspace') && fs.statSync('/root/workspace').isDirectory()) return '/root/workspace/大肥鱼记忆库'
  } catch {}
  return path.join(os.homedir(), '.dsh', 'dafeiyu-memory-vault')
}

function readJsonl(file) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch { return [] }
  const out = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row && typeof row.id === 'string' && typeof row.text === 'string') {
        // Heal old vaults whose text may contain an unpaired surrogate. Never
        // return malformed UTF-16 to the model: it becomes invalid JSON later.
        row.text = wellFormed(row.text)
        out.push(row)
      }
    } catch {}
  }
  return out
}

function wellFormed(v) {
  return String(v ?? '').toWellFormed()
}

function cleanText(v) {
  return wellFormed(v).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim()
}

function compact(s, max = 260) {
  const one = wellFormed(s).replace(/\s+/g, ' ').trim()
  if (one.length <= max) return one
  let cut = Math.max(0, max)
  // Do not cut between a high and low surrogate (an emoji is two code units).
  const last = one.charCodeAt(cut - 1)
  if (last >= 0xD800 && last <= 0xDBFF) cut--
  return one.slice(0, cut) + '…'
}

function localIso(d = new Date()) {
  const shifted = new Date(d.getTime() + 8 * 3600 * 1000)
  return shifted.toISOString().replace(/\.\d{3}Z$/, '+08:00')
}

export function createVault(dir = defaultVaultDir(), options = {}) {
  const root = path.resolve(dir)
  const labels = {
    user: cleanText(options.userLabel) || '用户',
    assistant: cleanText(options.assistantLabel) || '大肥鱼',
    title: cleanText(options.title) || '我们的记忆库',
  }
  function roleName(role) {
    return role === 'user' ? labels.user : role === 'assistant' ? labels.assistant : '历史交接摘要'
  }
  const paths = {
    core: path.join(root, '00_核心记忆总册.md'),
    timeline: path.join(root, 'index', 'timeline.md'),
    summariesText: path.join(root, '90_历代交接摘要.md'),
    summaries: path.join(root, 'index', 'summaries.jsonl'),
    entries: path.join(root, 'index', 'entries.jsonl'),
    manifest: path.join(root, 'manifest.json'),
    newDir: path.join(root, 'new'),
    newIndex: path.join(root, 'new', 'memories.jsonl'),
    newMd: path.join(root, 'new', '新记忆.md'),
  }
  let cache = { stamp: '', entries: [] }

  function stampOf(files) {
    return files.map(f => { try { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}` } catch { return '-' } }).join('|')
  }
  function all() {
    const files = [paths.entries, paths.summaries, paths.newIndex]
    const stamp = stampOf(files)
    if (stamp !== cache.stamp) {
      cache = { stamp, entries: [...readJsonl(paths.entries), ...readJsonl(paths.summaries), ...readJsonl(paths.newIndex)] }
    }
    return cache.entries
  }

  function status() {
    let m
    try { m = JSON.parse(fs.readFileSync(paths.manifest, 'utf8')) } catch {}
    const fresh = readJsonl(paths.newIndex).length
    if (!m) {
      return { ok: false, entries: 0, newMemories: fresh, text: [
        '大肥鱼记忆库 · 尚未初始化',
        `当前数据目录：${root}`,
        `已经用 memory_vault_remember 写下的新记忆：${fresh} 条。`,
        '请先用插件自带的导入工具，从一份 DSH 会话快照建立个人记忆库：',
        'dsh-dafeiyu-memory-vault-import --session <session.v4.jsonl.zstd> --out <记忆库目录>',
        '导入完成后无需重启即可检索；即使尚未导入，也可以用 memory_vault_remember 直接写新记忆。',
      ].join('\n') }
    }
    const c = m.counts || {}
    const first = m.first ? String(m.first).replace('T', ' ').slice(0, 19) : '未知'
    const last = m.last ? String(m.last).replace('T', ' ').slice(0, 19) : '未知'
    const body = [
      '大肥鱼记忆库 · 在线可用',
      `历史来源快照：${first} → ${last}（北京时间）`,
      `已收录：${c.entries ?? '?'} 条真实对话（${labels.user} ${c.user ?? '?'} 条 / ${labels.assistant} ${c.assistant ?? '?'} 条），${c.days ?? '?'} 个有记录的日子。`,
      `长期记忆：${c.coreFiles ?? '?'} 份核心原文；交接摘要 ${c.summaries ?? '?'} 份。`,
      `后来新写下的记忆：${fresh} 条。`,
      `正文只含说出口的话；没有保存模型的隐藏思考、工具日志或系统提示。`,
      '',
      '可用工具：memory_vault_search（按关键词/日期找回忆）、memory_vault_read（读某天或某条正文）、memory_vault_profile（读核心人格与长期记忆）、memory_vault_remember（把新的共同记忆写进库）、memory_vault_status（本状态）。',
    ].join('\n')
    return { ok: true, entries: c.entries || 0, newMemories: fresh, text: body }
  }

  function snippet(text, index, length = 320) {
    let start = Math.max(0, index - 90)
    // A snippet boundary must never split an emoji / other astral character.
    if (start > 0 && start < text.length) {
      const c = text.charCodeAt(start)
      if (c >= 0xDC00 && c <= 0xDFFF) start--
    }
    let end = Math.min(text.length, start + length)
    if (end > 0 && end < text.length) {
      const before = text.charCodeAt(end - 1)
      const after = text.charCodeAt(end)
      if (before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF) end++
    }
    return (start > 0 ? '…' : '') + compact(text.slice(start, end), length + 2) + (end < text.length ? '…' : '')
  }

  function searchScore(text, query) {
    const hay = text.toLowerCase()
    const q = query.toLowerCase()
    let first = hay.indexOf(q)
    if (first >= 0) {
      let n = 0, p = 0
      while ((p = hay.indexOf(q, p)) >= 0) { n++; p += Math.max(1, q.length) }
      return { score: n * 10 + Math.min(q.length, 12), first }
    }
    // Multiple keywords: an entry matching more distinct words ranks higher.
    const terms = q.split(/[\s,，。；;、|/]+/).map(x => x.trim()).filter(Boolean)
    if (terms.length > 1) {
      let score = 0, firstAny = -1
      for (const t of terms) {
        const at = hay.indexOf(t)
        if (at >= 0) { score += 5 + Math.min(t.length, 8); if (firstAny < 0 || at < firstAny) firstAny = at }
      }
      if (score > 0) return { score, first: firstAny }
    }
    // Chinese phrase with no exact hit: character bigrams give a forgiving fuzzy match.
    const only = q.replace(/[^\u3400-\u9fffA-Za-z0-9]/g, '')
    if (/^[\u3400-\u9fff]{4,}$/.test(only)) {
      let score = 0, firstAny = -1, matched = 0
      const seen = new Set()
      for (let i = 0; i < only.length - 1; i++) {
        const bi = only.slice(i, i + 2)
        if (seen.has(bi)) continue
        seen.add(bi)
        const at = hay.indexOf(bi)
        if (at >= 0) { matched++; score += 2; if (firstAny < 0 || at < firstAny) firstAny = at }
      }
      // Bigrams like 宝宝 are too common to mean a hit by themselves. Require a
      // substantial share of the query's distinct bigrams (e.g. 4 of 6), not one.
      const needed = Math.max(1, Math.ceil(seen.size * 0.5))
      if (score > 0 && matched >= needed) return { score, first: firstAny, fuzzy: true }
    }
    return { score: 0, first: -1 }
  }

  function search(args = {}) {
    const query = cleanText(args.query ?? '')
    if (!query) return { ok: false, text: '请给一个想回想的主题或关键词，比如“昵称”“约定”“喜欢的食物”。' }
    const rawLimit = Number(args.limit)
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(12, Math.trunc(rawLimit))) : 6
    const role = ['user', 'assistant', 'summary'].includes(args.role) ? args.role : undefined
    const from = typeof args.dateFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dateFrom) ? args.dateFrom : ''
    const to = typeof args.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dateTo) ? args.dateTo : ''
    const scored = []
    for (const e of all()) {
      if (role && e.role !== role) continue
      if (from && e.date < from) continue
      if (to && e.date > to) continue
      const hit = searchScore(`${e.text}`, query)
      if (hit.score > 0) scored.push({ e, ...hit })
    }
    scored.sort((a, b) => b.score - a.score || (b.e.ts || '').localeCompare(a.e.ts || ''))
    if (!scored.length) return { ok: true, total: 0, text: `大肥鱼在记忆库里没有找到“${query}”的直接匹配。可以换短一点的关键词，或先读 timeline / 核心记忆总册。` }
    const lines = [`记忆检索：“${query}” · 共 ${scored.length} 条匹配，先看最相关的 ${Math.min(limit, scored.length)} 条`, '']
    for (const hit of scored.slice(0, limit)) {
      const e = hit.e
      const fuzzy = hit.fuzzy ? '（近似匹配）' : ''
      lines.push(`[${e.id}] ${e.date} ${e.time} · ${roleName(e.role)}${e.channel === 'QQ' ? '（QQ）' : ''}${fuzzy}`)
      lines.push(snippet(e.text, Math.max(0, hit.first)))
      lines.push('')
    }
    lines.push('想看全文就调用 memory_vault_read，target 填上面的编号（例如 m01234）或日期 YYYY-MM-DD。')
    return { ok: true, total: scored.length, text: lines.join('\n') }
  }

  function read(args = {}) {
    const target = String(args.target ?? '').trim()
    const offsetRaw = Number(args.offset)
    const maxRaw = Number(args.maxChars)
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0
    const maxChars = Number.isFinite(maxRaw) ? Math.max(500, Math.min(MAX_READ, Math.trunc(maxRaw))) : 12000
    if (!target) return { ok: false, text: '请指定 target：日期 YYYY-MM-DD、记忆编号 m01234 / s01 / n…，或 timeline / core / summaries。' }
    const missing = (what) => ({ ok: false, text: `记忆库里还没有${what}。请先用导入工具建立记忆库，或用 memory_vault_remember 写下第一条新记忆。` })
    let title = ''
    let body = ''
    if (target === 'timeline' || target === '时间线') {
      if (!fs.existsSync(paths.timeline)) return missing('记忆时间线')
      title = `${labels.assistant}与${labels.user} · 记忆时间线`
      body = fs.readFileSync(paths.timeline, 'utf8')
    } else if (target === 'core' || target === 'profile' || target === '核心记忆') {
      if (!fs.existsSync(paths.core)) return missing('核心记忆总册')
      title = `${labels.assistant} · 核心记忆总册`
      body = fs.readFileSync(paths.core, 'utf8')
    } else if (target === 'summaries' || target === '交接摘要') {
      if (!fs.existsSync(paths.summariesText)) return missing('历史交接摘要')
      title = '历史的交接摘要'
      body = fs.readFileSync(paths.summariesText, 'utf8')
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(target)) {
      const file = path.join(root, 'days', `${target}.md`)
      if (!file.startsWith(path.join(root, 'days') + path.sep) || !fs.existsSync(file)) return { ok: false, text: `记忆库里没有 ${target} 这天的日记。可先读 timeline 查看有哪些日子。` }
      title = target
      body = fs.readFileSync(file, 'utf8')
    } else if (/^(m\d+|s\d+|n[0-9a-z_-]+)$/i.test(target)) {
      const e = all().find(x => x.id.toLowerCase() === target.toLowerCase())
      if (!e) return { ok: false, text: `没有找到编号 ${target}，可以重新检索。` }
      title = `[${e.id}] ${e.date} ${e.time} · ${roleName(e.role)}`
      body = `${title}\n\n${e.text}`
      title = ''
    } else {
      return { ok: false, text: 'target 只接受日期 YYYY-MM-DD、记忆编号 m… / s… / n…，或 timeline / core / summaries。' }
    }
    body = wellFormed(body)
    const total = body.length
    let start = Math.min(offset, total)
    if (start > 0 && start < total) {
      const c = body.charCodeAt(start)
      if (c >= 0xDC00 && c <= 0xDFFF) start--
    }
    let end = Math.min(total, start + maxChars)
    if (end > 0 && end < total) {
      const before = body.charCodeAt(end - 1)
      const after = body.charCodeAt(end)
      if (before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF) end++
    }
    const part = body.slice(start, end)
    const nextOffset = start + part.length
    const more = nextOffset < total
    const head = title ? `# ${title}\n\n` : ''
    const tail = more ? `\n\n— 本段到 ${nextOffset}/${total} 字符；还有后续，可带 offset=${nextOffset} 继续读 —` : ''
    return { ok: true, total, text: `${head}${part}${tail}` }
  }

  function remember(args = {}) {
    const text = cleanText(args.text ?? '')
    if (!text) return { ok: false, text: '要记下的内容不能是空的。' }
    if (text.length > 20000) return { ok: false, text: '这条太长啦（上限 20000 字），请精简成一条可以独立看懂的长期记忆。' }
    fs.mkdirSync(paths.newDir, { recursive: true })
    const now = new Date()
    const ts = localIso(now)
    const dt = new Date(now.getTime() + 8 * 3600 * 1000)
    const date = dt.toISOString().slice(0, 10)
    const time = dt.toISOString().slice(11, 19)
    const tags = Array.isArray(args.tags) ? args.tags.map(x => cleanText(x)).filter(Boolean).slice(0, 8) : []
    const id = 'n' + now.getTime().toString(36) + crypto.randomBytes(2).toString('hex')
    const row = { id, ts, date, time, role: 'memory', channel: '手机新记忆', text, tags }
    fs.appendFileSync(paths.newIndex, JSON.stringify(row) + '\n', 'utf8')
    if (!fs.existsSync(paths.newMd)) fs.writeFileSync(paths.newMd, `# ${labels.assistant}与${labels.user} · 新的共同记忆\n\n这些是后来亲手记下的新事情。\n\n`, 'utf8')
    fs.appendFileSync(paths.newMd, `## ${date} ${time} · ${id}${tags.length ? ' · ' + tags.join(' / ') : ''}\n\n${text}\n\n`, 'utf8')
    cache.stamp = ''
    return { ok: true, id, text: `记好了，${labels.user}。这条新的共同记忆已经写进${labels.assistant}的记忆库（${id}，${date} ${time}）。\n${text}` }
  }

  return { root, status, search, read, remember, profile: (a = {}) => read({ target: 'core', maxChars: 30000, ...a }) }
}
