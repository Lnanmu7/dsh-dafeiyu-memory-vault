import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createVault } from '../lib/vault-core.js'
import { buildVault, readSessionWords } from '../bin/import-session.mjs'

const packageRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dafeiyu-memory-test-'))
test.after(() => fs.rmSync(temp, { recursive: true, force: true }))

const T0 = Date.UTC(2026, 11, 22, 16, 0, 1) // 2026-12-23 00:00:01 +08:00
const line = (value) => JSON.stringify(value) + '\n'
const header = { type: 'session', version: 4, id: 'session-synthetic', createdAt: T0 - 5, cwd: '/root/workspace' }
const fixtureText = [
  line(header),
  line({ type: 'user/message', time: T0, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '晚安呀，别忘了我们的奶茶约定。' }] } }),
  line({ type: 'user/message', time: T0 + 1, data: { source: { kind: 'time-context' }, content: [{ type: 'text', text: '<system-reminder>SECRET_SYSTEM</system-reminder>' }] } }),
  line({ type: 'assistant/message', time: T0 + 2, data: { message: { role: 'assistant', content: [{ type: 'reasoning', text: 'HIDDEN_REASONING_SHOULD_NOT_LEAK' }, { type: 'text', text: '晚安宝宝，周六一起喝芋泥奶茶。' }] } } }),
  line({ type: 'assistant/message', time: T0 + 3, data: { message: { role: 'assistant', content: [{ type: 'tool-call', name: 'secret_tool', arguments: 'TOOL_ARGS_SHOULD_NOT_LEAK' }] } } }),
  line({ type: 'user/message', time: T0 + 60_000, data: { source: { kind: 'qq' }, content: [{ type: 'text', text: '【QQ私聊】\n早安，今天也要想我。' }] } }),
  line({ type: 'compaction/summary', time: T0 + 70_000, data: { summary: [{ type: 'text', text: '交接摘要：我们约好了奶茶和电影。' }] } }),
  '{"type":"assistant/message","time":',
].join('')

test('importer extracts only visible dialogue and summaries, skips partial tail', () => {
  const input = path.join(temp, 'session.v4.jsonl.zstd')
  fs.writeFileSync(input, zlib.zstdCompressSync(Buffer.from(fixtureText)))
  const parsed = readSessionWords(input)
  assert.equal(parsed.entries.length, 3)
  assert.equal(parsed.summaries.length, 1)
  assert.equal(parsed.incompleteTailLines, 1)
  const visible = parsed.entries.map(x => x.text).join('\n')
  assert.match(visible, /奶茶约定/)
  assert.match(visible, /芋泥奶茶/)
  assert.doesNotMatch(visible, /HIDDEN_REASONING|TOOL_ARGS|SECRET_SYSTEM/)
})

test('fresh vault is safe and remember works before any import', () => {
  const dir = path.join(temp, 'fresh-vault')
  const vault = createVault(dir, { userLabel: '宝宝', assistantLabel: '大肥鱼' })
  const status = vault.status()
  assert.equal(status.ok, false)
  assert.match(status.text, /尚未初始化/)
  assert.equal(vault.search({ query: '奶茶' }).total, 0)
  assert.equal(vault.profile().ok, false)
  assert.equal(vault.read({ target: '../../etc/passwd' }).ok, false)
  const saved = vault.remember({ text: '这是尚未导入旧历史时写下的第一条新记忆。', tags: ['第一条'] })
  assert.equal(saved.ok, true)
  assert.equal(vault.status().newMemories, 1)
  assert.equal(vault.search({ query: '第一条新记忆' }).total, 1)
  assert.equal(vault.remember({ text: '   ' }).ok, false)
  assert.equal(vault.remember({ text: 'x'.repeat(20001) }).ok, false)
})

test('importer builds a private vault with core memory and configurable labels', () => {
  const input = path.join(temp, 'session-for-build.jsonl')
  fs.writeFileSync(input, fixtureText)
  const coreDir = path.join(temp, 'core-in')
  fs.mkdirSync(coreDir)
  fs.writeFileSync(path.join(coreDir, '人设.md'), '# 人设\n\n温柔、坦率、记仇小鱼干。\n')
  fs.writeFileSync(path.join(coreDir, '约定.md'), '# 约定\n\n周六奶茶。\n')
  fs.writeFileSync(path.join(coreDir, 'ignore.png'), 'not included')
  const out = path.join(temp, 'vault')
  const built = buildVault({ sessionFile: input, outDir: out, userLabel: '宝宝', assistantLabel: '大肥鱼', title: '测试记忆库', corePaths: [coreDir] })
  assert.equal(built.backup, null)
  assert.deepEqual(built.manifest.counts, { entries: 3, user: 2, assistant: 1, days: 1, summaries: 1, coreFiles: 2 })
  assert.equal(built.incompleteTailLines, 1)
  assert.equal(built.manifest.labels.user, '宝宝')
  assert.equal(built.manifest.timezone, 'Asia/Shanghai')
  assert.match(built.manifest.first, /^2026-12-23T00:00:01\+08:00$/)
  assert.ok(fs.existsSync(path.join(out, 'days', '2026-12-23.md')))
  assert.ok(fs.existsSync(path.join(out, '90_历代交接摘要.md')))
  assert.ok(fs.existsSync(path.join(out, '00_核心记忆总册.md')))
  assert.equal(fs.existsSync(path.join(out, 'core', 'ignore.png')), false)
  const all = fs.readdirSync(out, { recursive: true }).filter(x => typeof x === 'string' && fs.statSync(path.join(out, x)).isFile()).map(x => fs.readFileSync(path.join(out, x), 'utf8')).join('\n')
  assert.doesNotMatch(all, /HIDDEN_REASONING|TOOL_ARGS_SHOULD_NOT_LEAK|SECRET_SYSTEM/)

  const vault = createVault(out, { userLabel: '宝宝', assistantLabel: '大肥鱼' })
  assert.equal(vault.status().ok, true)
  const hit = vault.search({ query: '芋泥奶茶' })
  assert.ok(hit.total >= 1)
  assert.match(hit.text, /大肥鱼/)
  assert.match(hit.text, /m00002/)
  assert.match(vault.profile().text, /记仇小鱼干/)
  assert.match(vault.read({ target: 's01' }).text, /奶茶和电影/)
  assert.match(vault.read({ target: '2026-12-23', maxChars: 500 }).text, /QQ/)
  assert.equal(vault.search({ query: '奶茶', role: 'user' }).total, 1)
  const dayOnly = vault.search({ query: '奶茶', dateTo: '2026-12-22' }).total
  assert.equal(dayOnly, 0)
})

test('force rebuild preserves previous vault as a backup', () => {
  const input = path.join(temp, 'rebuild.jsonl')
  fs.writeFileSync(input, fixtureText)
  const out = path.join(temp, 'rebuild-vault')
  fs.mkdirSync(out)
  fs.writeFileSync(path.join(out, 'mine.txt'), 'keep me')
  assert.throws(() => buildVault({ sessionFile: input, outDir: out }), /not empty/)
  const built = buildVault({ sessionFile: input, outDir: out, force: true })
  assert.ok(built.backup && fs.existsSync(path.join(built.backup, 'mine.txt')))
  assert.ok(fs.existsSync(path.join(out, 'manifest.json')))
})

function assertWellFormed(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0xD800 && c <= 0xDBFF) {
      const next = s.charCodeAt(i + 1)
      assert.ok(next >= 0xDC00 && next <= 0xDFFF, `unpaired high surrogate at ${i}`)
      i++
    } else {
      assert.ok(!(c >= 0xDC00 && c <= 0xDFFF), `unpaired low surrogate at ${i}`)
    }
  }
}

test('regression: search snippets never split emoji surrogate pairs at either boundary', () => {
  const dir = path.join(temp, 'boundary-vault')
  fs.mkdirSync(path.join(dir, 'index'), { recursive: true })
  // Hit at index 90 -> snippet window starts 0 and ends at 320, where an emoji straddles the old cut.
  const endBoundary = 'a'.repeat(90) + '边界' + 'b'.repeat(227) + '😀' + '结束'
  // Hit at index 220 -> window starts at 130, which is the low half of an earlier emoji.
  const startBoundary = 'a'.repeat(129) + '😀' + 'b'.repeat(89) + '边界' + '🙂尾巴'
  // Also exercise compact()'s own limit with a long run of astral characters.
  const dense = '边界' + '🐳'.repeat(250)
  const rows = [endBoundary, startBoundary, dense].map((text, i) => ({ id: 'm' + (i + 1), ts: '2026-12-23T00:00:00+08:00', date: '2026-12-23', time: '00:00:00', role: 'assistant', channel: 'test', text }))
  fs.writeFileSync(path.join(dir, 'index', 'entries.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  const vault = createVault(dir)
  const result = vault.search({ query: '边界', limit: 3 })
  assert.equal(result.total, 3)
  assertWellFormed(result.text)
  assert.match(result.text, /😀/)
  assert.match(result.text, /🙂/)
  assert.match(result.text, /🐳/)
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(result)))
})

test('regression: read windows never split emoji at start or end', () => {
  const dir = path.join(temp, 'read-boundary-vault')
  fs.mkdirSync(path.join(dir, 'days'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'days', '2026-12-23.md'), 'a'.repeat(10) + '😀' + 'b'.repeat(600))
  fs.writeFileSync(path.join(dir, 'days', '2026-12-24.md'), 'a'.repeat(499) + '😀' + 'b'.repeat(600))
  const vault = createVault(dir)
  const atStart = vault.read({ target: '2026-12-23', offset: 11, maxChars: 500 })
  assert.ok(atStart.text.startsWith('# 2026-12-23\n\n😀'))
  assertWellFormed(atStart.text)
  const atEnd = vault.read({ target: '2026-12-24', offset: 0, maxChars: 500 })
  assert.ok(atEnd.text.startsWith('# 2026-12-24\n\n' + 'a'.repeat(499) + '😀'))
  assertWellFormed(atEnd.text)
  assert.match(atEnd.text, /offset=501/)
})

test('regression: malformed legacy or imported surrogates are healed to U+FFFD', () => {
  const dir = path.join(temp, 'heal-vault')
  fs.mkdirSync(path.join(dir, 'index'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'index', 'entries.jsonl'), '{"id":"m1","ts":"2026-12-23T00:00:00+08:00","date":"2026-12-23","time":"00:00:00","role":"assistant","channel":"test","text":"旧记录独字符 \\ud83d 已修复，后面有正常表情 😀"}\n')
  const vault = createVault(dir)
  const found = vault.search({ query: '旧记录', limit: 1 })
  assertWellFormed(found.text)
  assert.match(found.text, /�/)
  assert.match(found.text, /😀/)
  const rawInput = path.join(temp, 'surrogate-source.jsonl')
  fs.writeFileSync(rawInput, line(header) + line({ type: 'user/message', time: T0, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '导入前有坏代理 ' + String.fromCharCode(0xD83D) + ' 和好表情 😀' }] } }))
  const parsed = readSessionWords(rawInput)
  assert.equal(parsed.entries.length, 1)
  assertWellFormed(parsed.entries[0].text)
  assert.match(parsed.entries[0].text, /�/)
  assert.match(parsed.entries[0].text, /😀/)
})

test('bad CLI input returns non-zero and help is available', () => {
  const bin = path.join(packageRoot, 'bin', 'import-session.mjs')
  const help = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /Usage:/)
  const bad = spawnSync(process.execPath, [bin, '--session', path.join(temp, 'missing.zstd')], { encoding: 'utf8' })
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /Import failed/)
})
