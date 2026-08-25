# 上游同步与本地派生层

本仓库把 `DiegoSolanoC/Overwatch-Atlas` 视为英文事实、功能更新和原始素材来源；中文内容与优化素材是可重放的本地派生层。发布分支采用独立的轻量历史，不继承上游超过 2 GiB 的旧素材对象。

## Remote 约定

- `upstream`：`https://github.com/DiegoSolanoC/Overwatch-Atlas.git`，只允许 fetch；本地将 push URL 设为 `DISABLED`，防止误推英文源仓库。
- `origin`：中文 fork；创建远端 fork 后再配置，不得把 `origin` 指回英文源仓库。
- 本地开发分支使用 `codex/` 前缀；长期发布分支可由维护者另行确定。

## 同步命令

```powershell
pnpm run upstream:setup
pnpm run upstream:audit
pnpm run upstream:watch
pnpm run upstream:check
pnpm run upstream:apply
pnpm run upstream:post-sync
```

- `upstream:setup`：为新克隆的中文 fork 添加只读 `upstream`，并把 push URL 固定为 `DISABLED`；若同名 remote 已指向其他仓库则拒绝覆盖。
- `upstream:audit`：离线校验 `config/upstream-sync.json` 的结构和仓库身份，CI 每次提交都会运行。
- `upstream:watch`：只用 `git ls-remote` 对比上游 `main` 与已吸收 SHA，不下载完整历史；每周一的 `Watch upstream` 工作流也会运行，出现新提交时以失败状态提醒维护者。
- `upstream:check`：以 `blob:none` 部分克隆和有限深度 fetch 获取 `lastIntegratedCommit` 之后的上游历史，以记录 SHA 而非本地 `HEAD` 为基线，分类报告上游变更，并找出同时被中文派生层修改的潜在冲突；检查阶段不会下载整套原始素材 blob。机器可读报告写入忽略提交的 `reports/upstream/latest.generated.json`。
- `upstream:apply`：只有报告已审阅、工作树完全干净且上游未触碰受保护的本地化路径时，才以三方补丁把 `lastIntegratedCommit..upstream/main` 应用到当前快照；不会 merge 上游历史。`upstream:merge` 保留为兼容别名。
- `upstream:post-sync`：重放全部派生步骤；只有全部校验和 Pages 构建通过后，才把 `lastIntegratedCommit` 推进到新的上游 SHA。

增量补丁应用完成后，`upstream:post-sync` 会依次：

1. 从国服官网重新校验英雄译名；
2. 将上游恢复或新增的核心 PNG、菜单 PNG、归档 PNG 重新派生为 WebP；
3. 删除已由规范资源覆盖的完全相同图片；
4. 从上游 Git blob 把新增或变化的角色语音派生为 32 kbps 单声道 Opus，把新增音乐派生为 56 kbps 立体声 Opus，并把主题与界面音效派生为 64/48 kbps 立体声 Opus；
5. 在所有素材派生完成后重建平台清单；
6. 执行汉化漂移审计和资源预算检查；
7. 生成完整 GitHub Pages 产物；
8. 最后更新 `config/upstream-sync.json` 中的已吸收上游 SHA。

## 推荐更新流程

1. 在中文主分支上提交或暂存完当前工作，确保 `git status` 为空。
2. 运行 `pnpm upstream:check`，审阅分类汇总与 `collisions`；代码、数据和素材变化应分别评估。
3. 从中文主分支创建 `codex/upstream-YYYYMMDD` 集成分支。
4. 运行 `pnpm upstream:apply`。若发生冲突，优先恢复上游英文结构和原始素材，再保留中文 locale 与派生脚本；解决并暂存后继续下一步。
5. 运行 `pnpm upstream:post-sync`，不要手工修改 `lastIntegratedCommit`。
6. 审阅生成的素材变化、汉化漂移报告和 Pages 页面，再合并集成分支。

`lastIntegratedCommit` 是“已完整重放并验证过本地派生层”的上游位置，不等同于当前 `HEAD`，也不能仅因 fetch 或未完成的 merge 而推进。

## 冲突处理

- 英文 JSON 冲突优先保留上游结构，再让 locale 审计报告源文本漂移。
- `src/locales/zh-CN/**` 不应由上游覆盖；过期译文先保留并进入审计清单。
- 上游新增 PNG 必须先进入原始位置，随后由派生脚本转换；不要手工把二进制改名后跳过校验。
- 生成文件出现冲突时，先保留上游输入，应用补丁后重新生成，不手工拼接生成结果。
- 如果 `upstream:check` 报告 `protectedChanges`，自动 apply 会拒绝继续；应先确认上游是否意外引入了与中文派生层同名的路径，再手工集成。
- 如果记录的 SHA 不再是上游分支祖先，视为上游历史被重写；禁止自动更新基线，先人工核对仓库身份与提交内容。
