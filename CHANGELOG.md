# Changelog

All notable changes are documented here. The format follows Keep a Changelog and Semantic Versioning.

## [1.0.1] - 2026-12-23

### Fixed

- **Critical UTF-16 boundary bug:** occurrence-based search snippets could truncate between the two UTF-16 code units of an emoji or other astral Unicode character. That lone high surrogate was then persisted as a tool result; later model requests serialized the history as invalid JSON and failed with `INVALID_REQUEST: unexpected end of hex escape`.
- Snippets and `memory_vault_read` windows now adjust both start and end boundaries to include complete surrogate pairs. Compact summaries and `memory_vault_remember` normalize output with `String.prototype.toWellFormed()`.
- Existing vault rows containing malformed legacy surrogates are healed to U+FFFD on load. The importer normalizes source strings to well-formed UTF-16 before writing any index or diary.

### Tests

- Added explicit regressions for emoji straddling both snippet boundaries, dense astral-character compaction, read-window start/end splits, malformed legacy index rows and malformed imported source. Suite: 8/8 passing.
- Reproduced the original query against the real private vault: fixed search returned 27 well-formed hits with zero lone surrogates and passed JSON round-trip plus 516 read-boundary checks.

## [1.0.0] - 2026-12-23

### Added

- Five local tools: `memory_vault_search`, `memory_vault_read`, `memory_vault_profile`, `memory_vault_remember`, `memory_vault_status`.
- Zero-dependency `dsh-dafeiyu-memory-vault-import` CLI for DSH v4 JSONL snapshots (zstd-compressed or plain).
- Daily Markdown diaries, JSONL search index, optional curated core-memory book, and generated handoff summaries.
- Append-only new-memory journal with stable IDs, Beijing timestamps and optional tags.
- Configurable user/assistant labels, title and vault directory.
- Graceful empty-vault behavior and path-traversal guard.
- Automated tests with synthetic data; no private memories are included in this package.

### Verified

- DSH Go 2.2.0 (Android arm64, tawcroot), built-in DSH 0.3.0-rc.2, Node 24.22.3, `deepseek-flash`: search/read recalled a real preference through a tool call, and `memory_vault_remember` wrote a new memory successfully.
- Importer and unit tests executed on Node.js 24.22.3 on Windows x64.

### Notes

- Desktop DSH compatibility is based on the shared documented tool API and unit tests; this release was physically verified on DSH Go.
- Tool descriptions and output are Simplified Chinese in this release.
