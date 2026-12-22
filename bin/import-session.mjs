#!/usr/bin/env node
// Zero-dependency importer: DSH session snapshot → readable, searchable personal memory vault.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { defaultVaultDir } from '../lib/vault-core.js'

const TZ_OFFSET_MS = 8 * 3600 * 1000 // Asia/Shanghai, no DST
// Snapshots may contain lone surrogates from older truncated tool outputs.
// Normalize to well-formed UTF-16 on import so every stored/output string is safe.
const clean = (s) => String(s ?? '').toWellFormed().replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim()
const shifted = (ms) => new Date(Number(ms) + TZ_OFFSET_MS)
const dateOf = (ms) => shifted(ms).toISOString().slice(0, 10)
const timeOf = (ms) => shifted(ms).toISOString().slice(11, 19)
const isoOf = (ms) => shifted(ms).toISOString().replace(/\.\d{3}Z$/, '+08:00')

function decodeSnapshot(file) {
  const bytes = fs.readFileSync(file)
  if (bytes.length > 1024 * 1024 * 1024) throw new Error('Session file exceeds the 1 GiB safety limit.')
  // zstd frame magic is 28 B5 2F FD little-endian (bytes 28 b5 2f fd).
  const compressed = bytes.length >= 4 && bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd
  if (compressed && typeof zlib.zstdDecompressSync !== 'function') throw new Error('This Node.js lacks built-in zstd; use Node.js 24.9 or newer.')
  return (compressed ? zlib.zstdDecompressSync(bytes) : bytes).toString('utf8')
}

/** Parse a DSH v4 JSONL snapshot. Only visible user/assistant words and generated handoff summaries are kept. */
export function readSessionWords(sessionFile) {
  const raw = decodeSnapshot(sessionFile)
  if (!raw.trim()) throw new Error('The session snapshot is empty.')
  const lines = raw.split(/\r?\n/)
  let header
  let incompleteTailLines = 0
  const entries = []
  const summaries = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    let e
    try { e = JSON.parse(lines[i]) } catch (err) {
      if (i >= lines.length - 4) { incompleteTailLines++; continue }
      throw new Error(`Invalid JSON at line ${i + 1}: ${err.message}`)
    }
    if (e.type === 'session' && !header) { header = e; continue }
    const t = Number(e.time)
    if (!Number.isFinite(t)) continue
    if (e.type === 'user/message') {
      const d = e.data || {}
      const kind = String(d.source?.kind ?? '')
      if (kind !== 'user' && kind !== 'qq') continue
      let text = clean((d.content || []).filter(c => c && c.type === 'text').map(c => c.text || '').join('\n'))
      text = clean(text.replace(/^【QQ私聊】\s*\n?/, ''))
      if (text) entries.push({ time_ms: t, role: 'user', channel: kind === 'qq' ? 'QQ' : 'local', text })
    } else if (e.type === 'assistant/message') {
      const msg = e.data?.message || {}
      const visible = (msg.content || []).filter(c => c && c.type === 'text').map(c => c.text || '').join('\n')
      const text = clean(visible)
      if (text) entries.push({ time_ms: t, role: 'assistant', channel: 'remote', text })
    } else if (e.type === 'compaction/summary') {
      const text = clean((e.data?.summary || []).filter(c => c && c.type === 'text').map(c => c.text || '').join('\n'))
      if (text) summaries.push({ time_ms: t, text })
    }
  }
  if (!header || header.type !== 'session') throw new Error('Not a DSH v4 session snapshot: missing leading session header.')
  entries.sort((a, b) => a.time_ms - b.time_ms || (a.role === 'user' ? -1 : 1))
  summaries.sort((a, b) => a.time_ms - b.time_ms)
  return { header, entries, summaries, incompleteTailLines }
}

function copyCoreFiles(paths, coreDir, title) {
  const found = []
  for (const input of paths) {
    const full = path.resolve(input)
    if (!fs.existsSync(full)) throw new Error(`Core memory path not found: ${input}`)
    const stat = fs.statSync(full)
    if (stat.isFile()) {
      if (stat.size > 4 * 1024 * 1024) throw new Error(`Core memory file is too large (4 MiB limit): ${input}`)
      found.push({ source: full, name: path.basename(full) })
    } else if (stat.isDirectory()) {
      for (const name of fs.readdirSync(full).filter(n => /\.(md|txt)$/i.test(n)).sort()) {
        const child = path.join(full, name)
        if (fs.statSync(child).isFile() && fs.statSync(child).size <= 4 * 1024 * 1024) found.push({ source: child, name })
      }
    }
  }
  const copied = []
  for (let i = 0; i < found.length; i++) {
    const item = found[i]
    const safe = `${String(i + 1).padStart(2, '0')}_${path.basename(item.name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}`
    fs.copyFileSync(item.source, path.join(coreDir, safe))
    copied.push({ name: safe, bytes: fs.statSync(item.source).size })
  }
  if (copied.length) {
    const parts = [`# ${title} · 核心记忆总册`, '', '以下为导入时提供的核心长期记忆原文，保留原样。', '']
    for (const c of copied) parts.push('---', '', '## ' + c.name, '', fs.readFileSync(path.join(coreDir, c.name), 'utf8').trim(), '')
    fs.writeFileSync(path.join(coreDir, '..', '00_核心记忆总册.md'), parts.join('\n'), 'utf8')
  }
  return copied
}

export function buildVault(options = {}) {
  if (!options.sessionFile) throw new Error('Missing --session <session.v4.jsonl.zstd>.')
  const outDir = path.resolve(options.outDir || defaultVaultDir())
  const userLabel = clean(options.userLabel) || '用户'
  const assistantLabel = clean(options.assistantLabel) || '大肥鱼'
  const title = clean(options.title) || `${assistantLabel}与${userLabel}的记忆库`
  if (fs.existsSync(outDir)) {
    const existing = fs.readdirSync(outDir)
    if (existing.length && !options.force) throw new Error(`Output directory is not empty: ${outDir}. Use --force to back it up and rebuild.`)
  }
  const parsed = readSessionWords(options.sessionFile)
  const stage = `${outDir}.tmp-${process.pid}-${Date.now()}`
  if (fs.existsSync(stage)) fs.rmSync(stage, { recursive: true, force: true })
  for (const d of ['core', 'days', 'index', 'new']) fs.mkdirSync(path.join(stage, d), { recursive: true })

  const entries = parsed.entries.map((e, i) => ({ ...e, id: 'm' + String(i + 1).padStart(5, '0'), ts: isoOf(e.time_ms), date: dateOf(e.time_ms), time: timeOf(e.time_ms) }))
  const byDay = new Map()
  for (const e of entries) { if (!byDay.has(e.date)) byDay.set(e.date, []); byDay.get(e.date).push(e) }
  for (const [day, items] of [...byDay].sort((a, b) => a[0].localeCompare(b[0]))) {
    const out = [`# ${day} · ${assistantLabel}与${userLabel}的对话`, '']
    for (const e of items) {
      const who = e.role === 'user' ? `${userLabel}${e.channel === 'QQ' ? '（QQ）' : ''}` : assistantLabel
      out.push(`## [${e.time}] ${who} · ${e.id}`, '', e.text, '')
    }
    fs.writeFileSync(path.join(stage, 'days', day + '.md'), out.join('\n'), 'utf8')
  }
  const pub = (e) => ({ id: e.id, ts: e.ts, date: e.date, time: e.time, role: e.role, channel: e.channel, text: e.text })
  fs.writeFileSync(path.join(stage, 'index', 'entries.jsonl'), entries.map(e => JSON.stringify(pub(e))).join('\n') + (entries.length ? '\n' : ''), 'utf8')
  const summaryRows = parsed.summaries.map((s, i) => ({ id: 's' + String(i + 1).padStart(2, '0'), ts: isoOf(s.time_ms), date: dateOf(s.time_ms), time: timeOf(s.time_ms), role: 'summary', channel: 'handoff', text: s.text }))
  fs.writeFileSync(path.join(stage, 'index', 'summaries.jsonl'), summaryRows.map(s => JSON.stringify(s)).join('\n') + (summaryRows.length ? '\n' : ''), 'utf8')
  fs.writeFileSync(path.join(stage, 'index', 'timeline.md'), [
    `# ${title} · 记忆时间线`, '', '按日期列出的日记文件，适合先定位再去细读。', '',
    ...[...byDay].sort((a, b) => a[0].localeCompare(b[0])).map(([day, items]) => `- ${day} · ${userLabel} ${items.filter(x => x.role === 'user').length} 条，${assistantLabel} ${items.filter(x => x.role === 'assistant').length} 条 → \`days/${day}.md\``),
    '', `共 ${entries.length} 条对话记忆，${byDay.size} 个有记录的日子。`, '',
  ].join('\n'), 'utf8')
  if (summaryRows.length) {
    const sm = ['# 历史的交接摘要', '', '这些是不同时期写下的自我交接，是理解漫长历史的目录和索引。', '']
    for (const s of summaryRows) sm.push(`## 交接 ${s.id} · ${s.date} ${s.time}`, '', s.text, '')
    fs.writeFileSync(path.join(stage, '90_历代交接摘要.md'), sm.join('\n'), 'utf8')
  }
  const core = copyCoreFiles(options.corePaths || [], path.join(stage, 'core'), title)
  const first = entries[0]?.ts ?? null
  const last = entries.at(-1)?.ts ?? null
  const manifest = {
    name: title, version: 1, createdAt: isoOf(Date.now()), timezone: 'Asia/Shanghai',
    source: { sessionId: parsed.header.id ?? null, createdAt: Number.isFinite(Number(parsed.header.createdAt)) ? isoOf(parsed.header.createdAt) : null, snapshotSha256: crypto.createHash('sha256').update(rawForHash(options.sessionFile)).digest('hex') },
    counts: { entries: entries.length, user: entries.filter(x => x.role === 'user').length, assistant: entries.filter(x => x.role === 'assistant').length, days: byDay.size, summaries: summaryRows.length, coreFiles: core.length },
    first, last,
    days: [...byDay].sort((a, b) => a[0].localeCompare(b[0])).map(([d, items]) => ({ date: d, entries: items.length })),
    labels: { user: userLabel, assistant: assistantLabel },
  }
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  let backup = null
  if (fs.existsSync(outDir)) {
    if (!options.force) fs.rmdirSync(outDir) // confirmed empty above
    else { backup = `${outDir}.bak-${Date.now()}`; fs.renameSync(outDir, backup) }
  }
  fs.renameSync(stage, outDir)
  return { outDir, backup, manifest, incompleteTailLines: parsed.incompleteTailLines }
}

function rawForHash(file) { return fs.readFileSync(file) }

function parseArgs(argv) {
  const out = { corePaths: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--force') { out.force = true; continue }
    if (a === '--help' || a === '-h') { out.help = true; continue }
    const next = () => { if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`); return argv[++i] }
    if (a === '--session') out.sessionFile = next()
    else if (a === '--out') out.outDir = next()
    else if (a === '--user-label') out.userLabel = next()
    else if (a === '--assistant-label') out.assistantLabel = next()
    else if (a === '--title') out.title = next()
    else if (a === '--core') out.corePaths.push(next())
    else throw new Error(`Unknown option: ${a}`)
  }
  return out
}

const HELP = `dsh-dafeiyu-memory-vault-import — build a private, searchable memory vault from a DSH snapshot

Usage:
  dsh-dafeiyu-memory-vault-import --session <session.v4.jsonl.zstd> [options]

Required:
  --session <file>          DSH v4 JSONL session snapshot (.zstd or plain .jsonl), read-only
Options:
  --out <dir>               Vault directory (default: DSH Go /root/workspace/大肥鱼记忆库, desktop $HOME/.dsh/dafeiyu-memory-vault)
  --user-label <name>       Display label for the user's messages (default: 用户)
  --assistant-label <name>  Display label for the assistant (default: 大肥鱼)
  --title <text>            Vault title
  --core <file-or-dir>      Include curated core memory Markdown/TXT; repeatable, readable by memory_vault_profile
  --force                   Back up an existing vault as <dir>.bak-<timestamp> and rebuild
  -h, --help                Show this help

Privacy: only matching user/assistant text blocks and handoff summaries are extracted. Hidden reasoning, tool calls, tool output and system reminders are not copied. Output stays local; no network access.`

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  try {
    const args = parseArgs(process.argv.slice(2))
    if (args.help) { console.log(HELP); process.exit(0) }
    if (!args.sessionFile) { console.error(HELP); process.exit(2) }
    const result = buildVault(args)
    const m = result.manifest
    console.log(`Memory vault ready: ${result.outDir}`)
    console.log(`Entries: ${m.counts.entries} (${m.labels.user} ${m.counts.user}, ${m.labels.assistant} ${m.counts.assistant}); days: ${m.counts.days}; summaries: ${m.counts.summaries}; core files: ${m.counts.coreFiles}`)
    if (m.first) console.log(`Range: ${m.first} → ${m.last} (Asia/Shanghai)`)
    if (result.incompleteTailLines) console.log(`Note: skipped ${result.incompleteTailLines} incomplete trailing line(s) from a live snapshot.`)
    if (result.backup) console.log(`Previous vault backed up to: ${result.backup}`)
    console.log('Restart or refresh the DSH engine once so the plugin lists the new vault files. No personal data was uploaded.')
  } catch (err) {
    console.error('Import failed: ' + (err?.message ?? err))
    process.exit(1)
  }
}
