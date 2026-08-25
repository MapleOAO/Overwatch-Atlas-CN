# 国服汉化来源登记

本项目将英文键与简体中文显示文本分离。英文键继续用于数据关联、文件路径和上游合并；中文只作为 `zh-CN` 展示层，避免汉化破坏现有引用关系。

## 来源优先级

1. **S 级：国服客户端或国服官网结构化数据**
   用于英雄、技能、职责、地图、组织等正式译名。可以由脚本同步的内容必须保留数据 URL 和校验规则。
2. **A 级：国服官网文章、动画字幕、漫画与官方出版物**
   用于剧情专名和官方长文本。记录具体页面 URL，不以搜索结果页作为证据。
3. **B 级：维护活跃的简体中文社区 Wiki**
   仅在官方中文资料没有覆盖时补充，并至少与英文原文或另一可靠中文来源交叉核对。
4. **C 级：项目暂译**
   原项目自创内容或尚无官方译名时使用。必须标记 `provisional`，进入待确认清单，后续官方译名出现时替换。

## 已登记来源

| ID | 等级 | 用途 | 地址 |
| --- | --- | --- | --- |
| `netease-overwatch-cn-hero-config` | S | 当前国服英雄名、职责与副职责 | [国服英雄一览](https://ow.blizzard.cn/heroes/)；实际版本化 JSON 由 `pnpm run l10n:sync:heroes` 自动发现并写入产物元数据 |
| `netease-overwatch-cn-news` | A | 新英雄、组织、地点和剧情术语 | [国服新闻](https://ow.blizzard.cn/news/) |
| `netease-overwatch-cn-patch-notes-2025-04` | A | `M.E.K.A Squad` 的国服译名“MEKA小队” | [2025 年 4 月国服补丁说明](https://ow.blizzard.cn/news/patch-notes/live/2025/04/) |
| `netease-overwatch-cn-patch-notes-2025-10` | A | Ingrid 的国服译名“英格瑞德” | [2025 年 10 月国服补丁说明](https://ow.blizzard.cn/news/patch-notes/live/2025/10/) |
| `netease-overwatch-cn-news-24246206` | A | “印蒂勇士”“安燃”“无漾”等国服译名与背景术语 | [“黑爪之治开始”国服新闻](https://ow.blizzard.cn/news/24246206/index.html) |
| `netease-overwatch-cn-news-24107757` | A | 朱诺开发故事中的“张佳怡”、漓江集团与朱诺计划术语 | [“踏入火星的第一步”国服新闻](https://ow.blizzard.cn/news/24107757/index.html) |
| `netease-overwatch-cn-hazard` | A | “怪咖盟”及骇灾剧情 | [骇灾设计与背景故事](https://ow.blizzard.cn/news/24160103/index.html) |
| `netease-overwatch-cn-mizuki` | A | 福冈、山神敏郎等新剧情专名 | [瑞稀英雄页](https://ow.blizzard.cn/heroes/mizuki/) |
| `netease-overwatch-cn-wuyang` | A | “无漾”、五行大学、成都剧情与《逆流而上》相关用语 | [无漾英雄页](https://ow.blizzard.cn/heroes/wuyang/) |
| `netease-overwatch-cn-anran` | A | “安燃”及当前国服英雄故事用语 | [安燃英雄页](https://ow.blizzard.cn/heroes/anran/) |
| `netease-overwatch-cn-freja` | A | 弗蕾娅·斯科乌、搜救部门、突击小队成员与早年履历用语 | [弗蕾娅英雄页](https://ow.blizzard.cn/heroes/freja/) |
| `netease-overwatch-cn-mei` | A | “美”、生态监测站：南极洲、急冻状态及南极科考队剧情用语 | [美英雄页](https://ow.blizzard.cn/heroes/mei/) |
| `netease-overwatch-cn-lifeweaver` | A | “生命之梭”、涅兰·普克夏曼尼、生物光束、费斯卡光子建筑师学院与大西洋生态城 | [生命之梭英雄页](https://ow.blizzard.cn/heroes/lifeweaver/) |
| `netease-overwatch-cn-kiriko` | A | 家守雾子、山神敏郎、朝、桥元家族及铁坂剧情用语 | [雾子英雄页](https://ow.blizzard.cn/heroes/kiriko/) |
| `netease-overwatch-cn-moira` | A | 莫伊拉·奥德莱恩、暗影守望、加布里尔·莱耶斯及基因实验剧情用语 | [莫伊拉英雄页](https://ow.blizzard.cn/heroes/moira/) |
| `netease-overwatch-cn-jetpack-cat` | A | “飞天猫”“啡咖”等当前国服译名 | [飞天猫英雄专题](https://ow.blizzard.cn/news/24265934/index.html) |
| `netease-overwatch-cn-reign-of-talon` | A | 当前剧情篇章“黑爪之治”、金驭、瑞稀与相关组织用语 | [黑爪之治剧情前瞻](https://ow.blizzard.cn/news/24246206/index.html) |
| `netease-overwatch-cn-domina` | A | “金驭”、瓦伊拉·辛加尼亚、费斯瓦卡玛·巴特、乌托邦与高强度光束术语 | [金驭英雄页](https://ow.blizzard.cn/heroes/domina/) |
| `official-overwatch-chinese-story-title` | 辅助 | 国服旧页面已下线时，仅辅助核对作品中文标题；不得据此替换国服英雄或专名 | [暴雪官方繁中《一砖一瓦》页面](https://overwatch.blizzard.com/zh-tw/news/23564382/) |
| `overlab-cn-wiki` | B | 官网未覆盖的旧剧情、NPC、地点与组织交叉核对 | [春语实验室](https://overlab.cn/) |
| `overwatch-huijiwiki-cn` | B | 国服游戏内台词、旧漫画/短篇和 NPC 专名的辅助核对 | [守望先锋灰机 Wiki](https://overwatch.huijiwiki.com/) |
| `gcores-overwatch-localization-junker-queen` | B | 渣客女王本地化说明中的“大清算”“废民”等正式译法 | [守望译事：渣客女王](https://www.gcores.com/articles/154799) |
| `overwatch-huijiwiki-cn-dialogue` | B | 国服中英双语对话文本、对话 ID 与页面修订号；通过公开 MediaWiki `/w/api.php` 同步 | [英雄语音分类](https://overwatch.huijiwiki.com/wiki/%E5%88%86%E7%B1%BB:%E8%8B%B1%E9%9B%84%E8%AF%AD%E9%9F%B3)；[按版本台词页](https://overwatch.huijiwiki.com/wiki/%E5%8F%B0%E8%AF%8D%E5%92%8C%E8%AF%AD%E9%9F%B3/2.22.0) |
| `biligame-ow-wiki` | B | 历史国服译名的辅助交叉核对 | [守望先锋 BWIKI](https://wiki.biligame.com/ow/) |
| `standard-zh-cn` | 通用 | 现实国家和城市的大陆简体通行译名；不作为守望先锋专名证据 | 对照现行大陆简体地名惯例，专名仍须回到国服来源 |

## 当前确认结果

- 国服英雄结构化数据当前返回 53 名英雄，与上游项目 `src/data/story-archive/heroes.json` 的 53 项完全对应。
- `D.Mon`、`死怨`、`西拉`、`安燃`、`埃姆雷`、`飞天猫`、`瑞稀`、`金驭`、`斩仇`、`无漾` 等新译名直接采用国服官网数据，不采用非官方音译。
- “守望先锋”“黑爪”“归零者”“智械危机”“地平线月球基地”“漓江集团”等核心术语须优先由国服官方页面确认。
- 76 个 NPC 已建立独立术语目录。可核定条目采用国服或简中游戏文本；尚无国服明文的音译仍标记为 `provisional`，同值英文代号不等于漏译。
- 现实地名与守望先锋虚构地名分开标记。现实地名可用大陆通行译名，虚构地名必须保留国服/社区/暂译的证据等级。
- 跨地区暴雪官方中文页只用于旧作品标题的辅助核对，并在证据 ID 中明确写出 `official-overwatch-chinese`；英雄名、组织名、技能名和当前剧情专名仍以国服为准。

## 证据要求

- 每条专名包含稳定英文键、中文显示值、状态和来源 ID。守望先锋专名使用 `official` / `verified-community` / `provisional`；现实地名可使用 `standard-geographic`，项目自创分类文案可使用 `editorial`。
- 同一英文词因语境有多种译法时，不做全局字符串替换；使用带命名空间的键。
- 搜索摘要只用于发现页面，不作为最终证据。提交到术语库前应记录可直接访问的原始页面。
- 对话快照保存每个英文规范化键的中英变体、同英雄候选、灰机对话 ID、来源页和修订号。生成器优先采用唯一中文候选的英文精确规范化匹配；还可在英雄、说话顺序、专名和否定语义一致时采用唯一对话序列匹配，或采用与次优候选拉开安全间距的高相似度匹配。多译文项、专名漂移和否定语义变化一律拒绝并等待人工复核。
