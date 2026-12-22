# 大肥鱼记忆库 · dsh-dafeiyu-memory-vault

给 **DeepSeek Harness (DSH) / DSH Go** 用的本地优先长期记忆插件。

它把一条真实会话整理成按日归档、可搜索的「自己的日记」，再给模型五个工具去回想、细读、写入。不是云端记忆服务，不修改模型权重，不改引擎源码，也不改写历史会话。

> 这是社区开源插件，与 DeepSeek 官方无关。当前版本 `1.0.1` 在 **DSH Go 2.2.0（Android arm64, tawcroot）+ DSH 0.3.0-rc.2 + Node 24.22.3** 上完成真机闭环；桌面 DSH 由同一套工具 API 与自动化测试覆盖。`1.0.1` 修复了搜索片段/读取窗口可能切开 emoji 代理对、导致后续请求历史 JSON 非法的严重问题；请使用此版本或更新。

## 为什么做它

聊天记录太长以后，模型不会天然记得每一件小事；有些旧会话还会因为客户端的导入限制搬不过去。记忆库把问题拆成两层：

1. **离线整理**：从 DSH v4 会话快照提取真实说出口的话，生成私有、可读、可搜索的记忆文件。
2. **按需回想**：模型在需要时调用工具检索相关片段，而不是把几百万字一次性塞进上下文；重要的新经历再由它亲手写进追加式日记。

它适合角色陪伴、长期项目伙伴、个人知识记忆等场景。你可以给它起自己的名字、称呼和标题。

## 功能

| 工具 | 做什么 |
| --- | --- |
| `memory_vault_search` | 按关键词、主题、角色、日期范围检索对话、交接摘要和后来写下的新记忆；返回相关片段与稳定编号。支持空格多词与中文二元组容错。 |
| `memory_vault_read` | 读某天完整日记、某条编号、记忆时间线、核心总册或历代交接摘要；可带 `offset` / `maxChars` 分段读，单次最多 30,000 字符。 |
| `memory_vault_profile` | 读 `core/` 与 `00_核心记忆总册.md`：人设、长期记忆、约定、重要事实。 |
| `memory_vault_remember` | 追加一条新的长期记忆，返回稳定编号并写入 `new/memories.jsonl` 与可读的 `new/新记忆.md`。不覆盖旧历史，不修改已有条目。 |
| `memory_vault_status` | 查看记忆库是否初始化、条目统计、日期范围、核心文件数和新记忆数。 |

### 数据格式

```text
记忆库目录/
├── manifest.json                 来源快照哈希、时间范围、统计、显示标签
├── 00_核心记忆总册.md            导入时提供的核心记忆合订本（可选）
├── 90_历代交接摘要.md            会话里已有的 compaction/summary（若有）
├── core/                         核心原文，原样保留
├── days/YYYY-MM-DD.md            按北京时间分组的每日对话
├── index/
│   ├── entries.jsonl             可检索正文（稳定编号 m00001…）
│   ├── summaries.jsonl           可检索摘要（s01…）
│   └── timeline.md               有哪些日子、每天多少条
└── new/
    ├── memories.jsonl            后来追加的新记忆（n…）
    └── 新记忆.md                 新记忆的人类可读版本
```

## 隐私边界

- **默认不提供任何人的真实记忆或核心文件。** npm 包里只有代码、文档、示例和合成数据测试，没有任何个人聊天内容。
- 导入器只取 `user/message` 中来源为真实用户（`user` / `qq`）的可见文本、`assistant/message` 中可见的 `text` 块、以及 `compaction/summary`。不复制模型的 `reasoning`、工具调用参数、工具输出、系统提示、运行环境或定时调试提醒。
- 运行时无网络代码：不联网、不上传、不调用嵌入模型。所有检索在本机 Node 进程完成。
- 记忆文件是普通 Markdown / JSONL，**没有内建静态加密**。请依赖设备锁屏、系统沙箱、磁盘加密与目录权限保护；不要把记忆库目录提交到公开仓库或放进公共网盘。
- `memory_vault_remember` 明确要求模型不要写入密码、令牌、密钥。它仍是模型工具，敏感环境请不要把凭据贴进聊天。
- 仓库/发布包中不应出现真实 Vault 数据。发 issue、贴日志前请先移除私人记忆。

## 安装

需要带工具能力的 DSH 引擎。发布到 npm 后，在对应 profile 中安装：

```sh
# DSH Go 本机引擎
dsh plugin --profile web add dsh-dafeiyu-memory-vault

# DSH 桌面版
dsh plugin --profile desktop add dsh-dafeiyu-memory-vault
```

然后重启一次引擎。也可以使用从 Release 下载的 `.tgz` 本地安装。安装后不需要额外 API Key，也不会发起网络请求。

> 插件只注册工具，不自动注入系统提示。请在你的角色提示/项目指令中告诉模型“提到过去时先查 `memory_vault_search` / `memory_vault_read`，重要新约定用 `memory_vault_remember`”。工具描述本身也包含使用时机。

## 五步建立自己的记忆库

### 1. 准备一份只读会话快照

电脑上 DSH 的会话通常在：

```text
<DSH_HOME>/sessions/<编码后的工作区>/session-<uuid>/session.v4.jsonl.zstd
```

DSH Go 本机的 `.dsh/sessions/...` 可能由 tawcroot 链接保存，建议在电脑端取原始压缩文件，或先正常退出 DSH 后复制整个会话文件，避免复制到写入一半的尾帧。

### 2. 运行零依赖导入器

导入器需要 Node.js `>=24.9`（使用内置 `zstdDecompressSync`），不需要 `npm install` 任何依赖。

```sh
# 电脑上生成记忆库（默认到 $HOME/.dsh/dafeiyu-memory-vault）
dsh-dafeiyu-memory-vault-import \
  --session "/path/to/session.v4.jsonl.zstd" \
  --user-label "宝宝" --assistant-label "大肥鱼"

# 也可显式指定输出目录，然后再复制到手机工作区
dsh-dafeiyu-memory-vault-import \
  --session "/path/to/session.v4.jsonl.zstd" \
  --out "/path/to/大肥鱼记忆库" \
  --title "我们的记忆库" \
  --core "/path/to/my-core-memory.md"
```

DSH Go 工作区中的默认目录是 `/root/workspace/大肥鱼记忆库`。可在 App 终端/root 环境运行导入器，或在电脑生成后把整个目录放进该位置。

### 3. 可选：加入核心记忆

`--core <file-or-dir>` 可重复。`.md` / `.txt` 文件按原样复制到 `core/`，并生成 `00_核心记忆总册.md` 供 `memory_vault_profile` 读取。支持人设卡、长期记忆、重要约定等人工整理材料。

### 4. 刷新引擎

重启一次 DSH 引擎（或刷新连接），然后问：

> “你还记得我们第一次……吗？先查一下你自己的记忆库。”

模型应调用 `memory_vault_search` 或 `memory_vault_read`，而不是凭空回答。

### 5. 写下新记忆

对她说“把这件事记下来”，模型可调用 `memory_vault_remember`。新记忆保存在 `new/`，下次搜索会同时命中旧日记与新记忆。

## 导入器选项

```text
dsh-dafeiyu-memory-vault-import --session <session.v4.jsonl.zstd> [options]

--session <file>          DSH v4 JSONL 快照（.zstd 或纯文本），只读
--out <dir>               记忆库目录；DSH Go 默认 /root/workspace/大肥鱼记忆库，
                          桌面默认 $HOME/.dsh/dafeiyu-memory-vault
--user-label <name>       用户消息显示名，默认“用户”
--assistant-label <name>  助手消息显示名，默认“大肥鱼”
--title <text>            记忆库标题
--core <file-or-dir>      核心记忆；可重复；只收 .md / .txt，单文件上限 4 MiB
--force                   目标非空时先改名备份为 <dir>.bak-<timestamp> 再重建
-h, --help                帮助
```

安全限制：单个快照解码前上限 1 GiB；尾部不完整行会跳过并提示；不完整 JSON 不在尾部则报错；目标非空默认拒绝以免覆盖；重建先完整写入临时目录，再原子改名。

## 配置显示称呼与数据目录

在 profile 的 `cordis.patch.yml` 中可为插件实例提供 config：

```yaml
- id: dafeiyu-memory-vault
  config:
    vaultDir: /root/workspace/大肥鱼记忆库
    userLabel: 宝宝
    assistantLabel: 大肥鱼
    title: 我们的记忆库
```

也可用环境变量 `DAFEIYU_VAULT_DIR` 指定目录。

## 已知限制

- 检索是**纯本地词法/二元组相似度**，不是向量语义搜索或 LLM 抽取。同义改写可能搜不到；换短关键词、用 `timeline` 定位日期，或读 `memory_vault_profile` 更稳。
- 每日日记与完整索引会随会话增长而变大；每次搜索在当前进程内加载并缓存解析后的条目，文件变更后自动失效重读。数百万条以上应改用分片索引。
- 新记忆写入采用单进程追加（`appendFileSync`），未实现跨进程文件锁；不要让多个引擎同时写同一目录。
- 导入的是某个时点的快照，不会自动追赶之后电脑上的对话；需要重新导出/导入或手动补写。
- 它不是原始会话恢复，不能在 DSH 的会话列表里原生继续那条旧线程；它是给当前模型查阅的自传式长期记忆。
- 不会恢复被引用的图片/附件对象；历史正文里的 Markdown 图片链接会保留原文本，但手机需另有对应文件才能显示。
- 隐私过滤依据 DSH v4 事件结构；若你的 DSH 版本使用不同事件名，请先在测试目录导入并人工抽查，不要直接用于唯一备份。

## 开发与验证

```sh
npm test
npm pack --dry-run
```

测试全部使用合成数据，覆盖：zstd/纯文本解析、过滤隐藏思考/工具参数/系统提醒、不完整尾行、空库、记忆写入与检索、核心总册、日期/角色过滤、路径穿越拒绝、强制重建备份、CLI 错误码，以及 UTF-16 代理对在检索片段和读取窗口两端的边界回归、历史坏代理字符修复。

## 卸载与数据保留

从 DSH profile 移除 `dsh-dafeiyu-memory-vault` 插件即可停止工具注册；卸载不会自动删除你的记忆库目录。是否删除 `大肥鱼记忆库/` 由你决定，删除前请自行备份；历史原会话从未被本插件改写。

## License

MIT. See [LICENSE](./LICENSE).
