# 汉化工作流

## 目标

中文版本必须可持续吸收 `upstream/main`。因此不修改英文数据的主键、对象 ID、素材路径或关联名称；翻译以独立 locale 覆盖层应用。

## 状态

- `official`：国服客户端或官网明确采用的译名。
- `verified-community`：官方中文缺失，经可靠中文 Wiki 与英文原文交叉核对。
- `provisional`：原项目自创内容或证据不足的暂译；必须进入待确认清单。
- `standard-geographic`：现实国家、地区或城市的大陆简体通行译名，不代表暴雪专名认证。
- `editorial`：Atlas 项目自创分类或说明的中文编辑译文，不冒充国服官方文本。

## 更新流程

1. 将上游更新合并到同步分支。
2. 运行 `pnpm run l10n:sync:heroes`，校验英雄集合是否发生变化。
3. 修改术语 JSON 后运行 `pnpm run l10n:terms:generate`；JSON 是证据与显示值的唯一真源，运行时 JS 模块不得手工维护。
4. 如需刷新国服对话证据，运行 `pnpm run l10n:sync:dialogue`；日常上游合并只需运行 `pnpm run l10n:dialogue:generate`，它使用已提交的快照，不依赖网络。
5. 运行 `pnpm run l10n:audit`，校验生成模块、对话 locale 与快照，并列出新增英文界面文本、缺失内容覆盖和失效词条。
6. 先补术语证据，再翻译长文本；不得在没有术语表的情况下批量替换专名。
7. 运行测试、资源预算和本地页面检查。

## 上游冲突原则

- 上游英文文件是事实和素材输入，不是中文显示层。
- locale 覆盖层只按稳定 ID 合并；上游改写英文句子时，审计将对应中文标记为需要复核。
- 删除上游条目时，不自动删除中文历史记录，先移动到过期清单，避免误丢译文。

## 长文本覆盖层

- 时间线使用 `src/locales/zh-CN/content/timeline.json`，以 `yearStart|name` 作为经过审计的复合键，并同时保存英文源快照和中文译文。
- 对话剧场使用 `src/locales/zh-CN/content/dialogue.json`，以 conversation id 为键，逐行保存 line id、英文字幕和中文译文。可只收录已获得可验证中文证据的行；每个已收录行仍必须按稳定 line id 校验英文源漂移。
- `src/locales/zh-CN/sources/huiji-dialogue.json` 是网络同步与可复现生成之间的证据快照。它不保存页面 HTML，只保留必要的双语对、对话 ID、来源页与修订号。
- Atlas 自创的对话标题使用 `src/locales/zh-CN/content/dialogue-titles.json`，统一标记为 `editorial`；该词库与国服字幕证据分离，不得把项目标题译文声称为游戏官方文本。
- 对话时代、标签、地图/事件条件和可组合分支标签使用 `src/locales/zh-CN/content/dialogue-metadata.json`；审计会拒绝重复键、空译文、无效状态和已经不再出现在上游对话数据中的陈旧键。
- 人物、组织与 NPC 档案使用 `src/locales/zh-CN/content/profiles.json`，以 `hero|name`、`faction|name` 或 `npc|name` 为键。当前上游档案说明几乎都是占位符，实际可翻译字段主要由术语层覆盖。
- 对话翻译只在展示层覆盖标题与字幕，不改写 `conversations.json`；这样本地编辑器保存和上游合并都不会把中文文本写回素材源。
- 时间线覆盖层支持标题、说明、时代、城市、新闻标题、来源标签、预览徽标，以及四类地点/筛选条目的地点、国家和说明。
- 对话覆盖层支持标题、时代、标签、地图/事件条件、字幕、免责声明与分支路径标签。
- 标题、行数、字幕或嵌套集合发生变化时，`l10n:audit` 必须报告 source drift，禁止静默套用旧译文。

## 完整性口径

- 审计同时报告“条目数”和“实际展示文本单元数”，避免只翻译事件标题就被误判为整条完成。
- 关系图实体名由 53 个英雄、41 个组织和 76 个 NPC 的术语目录共同覆盖。
- 档案地点、分类、时间线嵌套字段、对话分支标签都属于完成范围。
- 上游损坏数据分别列入 `profileSourceDataDefects`、`timelineSourceDataDefects` 和 `dialogueSourceDataDefects`，不应通过编造中文文本掩盖。时间线中的 `No description available.`、空 HTML 与纯空白正文会保留界面级中文占位提示，但不会被计作需要“翻译”的剧情正文。

当前审计快照（2026-08-24，汉化阶段暂时冻结）：时间线完整事件 `260/408`、实际文本单元 `4656/6034`；其中上游 116 条空白/占位描述的事件元数据已经全部覆盖，未虚构剧情正文。对话完整会话 `1370/1749`、实际文本单元 `9367/10267`。
