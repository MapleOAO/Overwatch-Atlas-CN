# 汉化证据快照

此目录存放由公开数据源同步、可供离线生成 locale 的结构化证据快照。快照只保留生成所需字段、来源地址和修订号，不保存网页 HTML。

- `huiji-dialogue.json`：由 `pnpm run l10n:sync:dialogue` 从守望先锋灰机 Wiki 的公开 MediaWiki API 刷新。
