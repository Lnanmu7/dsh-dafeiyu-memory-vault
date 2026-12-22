# Changelog

All notable changes are documented here. The format follows Keep a Changelog and Semantic Versioning.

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
