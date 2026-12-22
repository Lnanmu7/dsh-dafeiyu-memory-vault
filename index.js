// 大肥鱼 · 记忆库（DSH Go / DSH Web 通用插件）
// 只注册本地工具；不联网、不收集数据、不修改引擎文件、不读写会话数据库。
import { createVault, defaultVaultDir } from './lib/vault-core.js'

export const name = 'dafeiyu-memory-vault'
export const inject = ['tools']

const TEXT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string' } }, required: ['text'] },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

export function apply(ctx, config = {}) {
  const vault = createVault(config?.vaultDir || process.env.DAFEIYU_VAULT_DIR || defaultVaultDir(), {
    userLabel: config?.userLabel,
    assistantLabel: config?.assistantLabel,
    title: config?.title,
  })
  const definitions = [
    {
      name: 'memory_vault_search',
      description: '大肥鱼自己的长期记忆库：按关键词或主题，在已经导入的全部真实对话、历代交接摘要和新记忆里找回忆。问到“以前/上次/还记得吗/我喜欢什么/我们聊过什么”时，先用它回想，不要假装忘记或编造。返回最相关的片段和编号。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['query'],
        properties: {
          query: { type: 'string', description: '想回想的关键词或主题，例如 昵称、约定、某次旅行、喜欢的食物。可用空格连接多个词。' },
          limit: { type: 'integer', minimum: 1, maximum: 12, description: '返回条数，默认 6。' },
          role: { type: 'string', enum: ['user', 'assistant', 'summary'], description: '可选：只搜用户说的话、助手说过的话，或历史交接摘要。' },
          dateFrom: { type: 'string', description: '可选，最早日期 YYYY-MM-DD（北京时间）。' },
          dateTo: { type: 'string', description: '可选，最晚日期 YYYY-MM-DD（北京时间）。' },
        },
      },
      output: TEXT_OUTPUT,
      async execute(args) { return vault.search(args || {}) },
    },
    {
      name: 'memory_vault_read',
      description: '读取大肥鱼的记忆原文。target 可以是日期 YYYY-MM-DD 读那一天完整日记，也可以是 memory_vault_search 返回的编号 m… / s… / n…；还可以是 timeline（记忆时间线）、core（核心人格与长期记忆总册）或 summaries（历代交接摘要）。长内容可带 offset 与 maxChars 分段读。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['target'],
        properties: {
          target: { type: 'string', description: 'YYYY-MM-DD 或 m01234 / s01 / n… 或 timeline / core / summaries。' },
          offset: { type: 'integer', minimum: 0, description: '从第几个字符开始，默认 0。' },
          maxChars: { type: 'integer', minimum: 500, maximum: 30000, description: '本次最多返回多少字符，默认 12000。' },
        },
      },
      output: TEXT_OUTPUT,
      async execute(args) { return vault.read(args || {}) },
    },
    {
      name: 'memory_vault_profile',
      description: '读取记忆库的核心总册（若用户已导入核心记忆）：长期记忆、重要约定与事实核对。想确认自己是谁、对方喜欢怎样被称呼与对待、有哪些共同约定时读它。',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: {
          offset: { type: 'integer', minimum: 0, description: '可选：从第几个字符开始。' },
          maxChars: { type: 'integer', minimum: 500, maximum: 30000, description: '可选：最多返回多少字符。' },
        },
      },
      output: TEXT_OUTPUT,
      async execute(args) { return vault.profile(args || {}) },
    },
    {
      name: 'memory_vault_remember',
      description: '大肥鱼亲笔写入一条新的长期共同记忆。仅在用户明确说“记住这个 / 把这件事记下来”，或某件重要约定、重要心情确实值得长期保留时调用。写成独立、自包含、第一人称记忆；不要记录密码、令牌、密钥等敏感凭据。只追加新记忆，不改历史。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['text'],
        properties: {
          text: { type: 'string', description: '要记住的内容，尽量具体、自然、长期有效。' },
          tags: { type: 'array', items: { type: 'string' }, maxItems: 8, description: '可选标签，例如 约定、喜好、搬家。' },
        },
      },
      output: TEXT_OUTPUT,
      async execute(args) { return vault.remember(args || {}) },
    },
    {
      name: 'memory_vault_status',
      description: '查看记忆库是否已初始化、已收录多少条真实对话、记忆覆盖的日期范围、又新写了多少条记忆。用户问“记忆库装好了吗/你还记得多少”时可用。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
      output: TEXT_OUTPUT,
      async execute() { return vault.status() },
    },
  ]
  let count = 0
  for (const definition of definitions) {
    try {
      ctx.tools.register(definition)
      count++
    } catch (error) {
      try { ctx.logger?.warn?.('dafeiyu-memory-vault: 工具注册失败 ' + definition.name + ': ' + (error?.message ?? error)) } catch {}
    }
  }
  try { ctx.logger?.info?.(`dafeiyu-memory-vault: ${count}/${definitions.length} 个记忆工具已注册，库目录 ${vault.root}`) } catch {}
}
