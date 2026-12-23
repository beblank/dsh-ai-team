<p align="center">
  <img src="./icon.svg" width="88" height="88" alt="文渊阁" />
</p>

<h1 align="center">文渊阁</h1>

<p align="center">
  <strong>DeepSeek Harness 的 AI 团队工作台</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@suifei/dsh-ai-team"><img alt="npm" src="https://img.shields.io/npm/v/@suifei/dsh-ai-team?color=2f6feb&label=npm"></a>
  <a href="https://github.com/suifei/dsh-ai-team/releases"><img alt="release" src="https://img.shields.io/github/v/release/suifei/dsh-ai-team?color=2f6feb"></a>
  <a href="./LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-2f6feb"></a>
  <img alt="dsh" src="https://img.shields.io/badge/DeepSeek%20Harness-plugin-6f42c1">
  <a href="https://github.com/suifei/dsh-ai-team/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/suifei/dsh-ai-team?style=social"></a>
</p>

<p align="center">
  <a href="https://suifei.github.io/dsh-ai-team/"><strong>文渊阁官网</strong></a>　·　
  <a href="https://suifei.github.io/dsh-ai-team/start.html">使用手册</a>　·　
  <a href="https://suifei.github.io/dsh-ai-team/gallery.html#1">界面导览</a>　·　
  <a href="https://suifei.github.io/dsh-ai-team/changes.html">更新记录</a>
</p>

把一句话交给团队，在同一张任务卡里看谁在做、交了什么、凭什么通过。主理人拆任务，执行人提交实物，验收人按约定复核。

[![新版工作区总览，查看最近交付、待你处理的事项和任务依赖](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/overview.png)](https://suifei.github.io/dsh-ai-team/gallery.html#10)

从总览点指标查看对应的任务，按 **G** 再按 **F** 搜索项目、成员和卡片。点击截图可看原图，左右方向键切换场景。

打开或离开文渊阁时，DSH 侧栏保持原样。想给工作区多留些空间，可以手动收起。对比[侧栏展开](https://suifei.github.io/dsh-ai-team/gallery.html#27)和[手动收起](https://suifei.github.io/dsh-ai-team/gallery.html#28)的效果（DSH Web 模拟 macOS 布局）。

[验收分流](https://suifei.github.io/dsh-ai-team/gallery.html#1) · [工作区](https://suifei.github.io/dsh-ai-team/gallery.html#5) · [团队管理](https://suifei.github.io/dsh-ai-team/gallery.html#11) · [依赖画布](https://suifei.github.io/dsh-ai-team/gallery.html#13) · [小窗口与深色](https://suifei.github.io/dsh-ai-team/gallery.html#18) · [交办与回放](https://suifei.github.io/dsh-ai-team/gallery.html#22)

### 主对话随工作区宽度变化

消息区和输入框共用工作区的左右边距。窗口变窄时，顶部先保留项目名，工作目录让出空间，操作按钮按需换行。

主对话、成员会话和任务讨论支持 Markdown。升级后重新打开历史消息，也能看到原文中的粗体、列表、表格和代码块。

| 侧栏收起 · 宽窗口 | 侧栏展开 · 项目名完整显示 |
| --- | --- |
| [![宽窗口下消息区和输入框随工作区展开](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/conversation.png)](https://suifei.github.io/dsh-ai-team/gallery.html#5) | [![侧栏展开后仍完整显示项目名和常用操作](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/mac-main-expanded.png)](https://suifei.github.io/dsh-ai-team/gallery.html#29) |

也可查看[窄窗布局](https://suifei.github.io/dsh-ai-team/gallery.html#30)。在插件左侧点 **官网与手册** 即可打开官网，窄窗下从 **目录** 进入。三张图来自隔离的 DSH Web，使用 macOS 布局模拟和虚构数据。

## 从一句话到一张任务卡

第一次打开文渊阁，点 **新建项目**，写下想完成的事。确认工作目录后点 **创建并交办**，插件会根据目标取名并把首条消息交给新团队。想先看看团队配置，可以展开「名称和团队」或选择「仅创建项目」。

在项目的主对话、看板、任务中心或总览，点右上角 **＋ 派任务**。写一句「修复订单导出乱码，用中文和英文订单各验一次，附上结果」，可直接粘贴截图或拖入文件。点 **派任务** 或按 **Ctrl / ⌘ + Enter**，项目负责人会收到交办，无需 @ 成员。回执里可以打开原消息，团队关联任务后可直接点卡号跟进。

[![快速派任务，在一个输入框里说明修复目标和中英文验收标准，附上两份演示文件](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/dispatch.png)](https://suifei.github.io/dsh-ai-team/gallery.html#22)

**跟进时打开任务中心。** 搜索任务名、成员或进度，点状态筛选。点「来源」找回附件，点「进度」看协作回放，点「审查」查退回原因。清单按最近活动倒序排列，旧任务有了新讨论也会回到前面。总览的交付指标和成员的每日交付都能查到对应任务。[查看数据与钻取清单](./GUIDE.md#工作台数据与钻取清单)

<details>
<summary>查看任务卡里的原始指令和两份附件</summary>

[![任务详情中的来源指令，附有交办时上传的样例和说明](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/source.png)](https://suifei.github.io/dsh-ai-team/gallery.html#23)

点证据数回看当轮提交。宽窗口在清单右侧展开详情，窄窗口从下方展开。按 Esc 回到原行，保留搜索词和阅读位置。在某条记录下提问时，回复会带上引用。

</details>

**退回和复验也能用一句话。** 在任务中心选中卡片，输入「退回修改，补上英文订单的导出结果」。核对第二版后，输入「已逐项核对，复验通过」。团队提出问题时可输入选项，或用「答：」写自己的答案。目标清单执行中，新的快速交办会保留为当前项目的草稿，清单结束后再点发送。

## 与成员直接对话

在「当前协作」或「团队管理」里点头像，接着上次的会话追问「刚才那条结论怎么复验？」按 **Enter** 直接发给这位成员，无需 @。只查看历史不会唤醒成员。想核对分工，点 **成员任务**，写到一半的草稿会保留在工作区。

| 在工作区继续对话 | 编辑这位成员的资料 |
| --- | --- |
| [![成员对话中追问订单导出的复验方法，回复出现在同一窗口](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/member-chat.png)](https://suifei.github.io/dsh-ai-team/gallery.html#25) | [![新版成员资料展示职责、工作方式和备忘，可直接切回对话或任务](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/member-profile.png)](https://suifei.github.io/dsh-ai-team/gallery.html#26) |

点成员旁的铅笔或对话顶部的 **成员资料**，就能调整职责、模型和技能。复制成员、重置会话和离开团队收在 **协作与管理**。两张图来自隔离的 DSH 和受控模型，订单、对话和工作区均为演示数据。点图查看原图，或阅读[成员使用手册](https://suifei.github.io/dsh-ai-team/teams.html)。

## 任务流程、对照与回放

在 **任务中心 → 依赖图** 拖动画布，用滚轮或双指缩放。点「适应画布」查看全部任务，点「定位当前任务」回到正在做的那张卡。顺着橙色连线找出还没完成的前置步骤，点编号打开原卡。

[![工作流画布，三列任务按依赖排列，橙色连线指向尚在等待的任务](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/workflow.png)](https://suifei.github.io/dsh-ai-team/gallery.html#13)

大项目示例包含 535 张任务卡和 500 条连线。可对照查看[当前步骤](https://suifei.github.io/dsh-ai-team/gallery.html#14)、[全局分布](https://suifei.github.io/dsh-ai-team/gallery.html#15)和[深色小窗口](https://suifei.github.io/dsh-ai-team/gallery.html#20)。

### 哪些步骤能一起做？

用 **＋ 派任务** 让主理人分工，也可以自己点 **流程编排**。第一行写目标，下面每行写一步。预览默认依次执行，把互不依赖的步骤合并为并行组，再点 **创建并启动**。下图中，三位成员同时核对字段、准备中文样例、检查失败提示。三项都验收通过后，第四位成员再汇总。

![手动编排预览，三个步骤分给不同成员并行执行，第四步等待前三步全部验收](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/parallel-plan.png)

成员共用项目工作目录。主理人编排时，同一执行人或已声明写入范围重叠的步骤会按顺序执行。手动编排时，请把需要改动同一文件的步骤分到不同组。实际并发数取决于就绪任务、可用成员和宿主容量。

### 怎么看哪些 Agent 正在同时执行？

**能超过六人吗？** 可以。项目右上角的 **并发** 显示当前占用、可用名额和排队人数。点开可以看谁在等、对应哪张卡。默认跟随 DSH，0.3.0-rc.4 每棵会话树默认有 8 个子 Agent 名额。主理人、执行者和验收人作为子 Agent 工作时共用这些名额。

在并发面板选择「自定义上限」，或改插件设置 `maxConcurrentAgents`。填 0 跟随宿主，正整数给所有项目设置相同上限，各项目分别计算。不能突破 DSH 的 `subagent.maxActiveSubagents`。调低上限不会中断已经运行的成员，调高后队首自动补位。

**只有一名 QA，其他任务要排队吗？** 普通卡优先交给默认验收人。忙时，其他空闲 QA、评审或未认领过该卡的同事可以分担。每人一次验一张，每版只派给一人。在下面这次隔离实测中，9 张普通卡分给 9 位成员，最多 8 人同时验收，最终 9 张都通过了验收。

[![多 Agent 并行验收，审查列显示每张卡的验收人，顶部显示占用和排队人数](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/parallel-review.png)](https://suifei.github.io/dsh-ai-team/gallery.html#4)

**指定独立 QA 时怎么办？** 只有符合条件的 QA 才能接单。出现积压时，点 **并发 → 增加一名 QA**，为当前项目正式增员。新增成员用默认模型，工作时占用名额并产生相应的模型用量。原验收人继续手里的任务。对照[增员前](https://suifei.github.io/dsh-ai-team/gallery.html#1)与[增员后](https://suifei.github.io/dsh-ai-team/gallery.html#3)，可以看到同一批 9 张卡从单人验收变成两人并行，最后全部通过。不可逆操作仍须你亲自确认。

[![增加第二名 QA 后，2 人同时核对不同的卡，7 张卡等待合格验收人](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/add-qa.png)](https://suifei.github.io/dsh-ai-team/gallery.html#2)

<details>
<summary>对比运行名额排队与任务依赖，查看 6、8、12 人并发记录</summary>

**七张独立卡，六个名额。** 已就绪的任务按先到先服务（FIFO）排队。只要有一位执行者结束回合、宿主释放名额，排在最前面的成员就能补上。下图中，#1 刚交单，仍在等验收。#7 已经开始，#2 到 #6 也一直在跑。

![六个名额按顺序补位，第一张卡待验收，第七位已和第二至第六位同时执行](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/fifo-replacement.png)

**六项独立工作，一项汇总。** 这次 #7 要使用前六份结果，等六张卡都通过验收才就绪。打开 **任务中心 → 任务清单**，顶部显示「同时推进 · 6」。点「进行中」可筛出这六张卡，点执行者可查看他的其他任务。

![六位不同的 Agent 正在同时执行六项任务，第七项汇总任务受阻](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/six-agents.png)

切到 **依赖图**，橙色箭头标出 #7 还在等谁。点编号打开前置任务，移入鼠标或用 Tab 聚焦可突出直接上下游。这次运行中，#1 至 #6 全部通过验收后，青岚才认领 #7，最终七张卡全部通过验收。

![六条并行分支汇入第七项，汇总卡列出尚待验收的六个前置任务](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/parallel-graph.png)

<details>
<summary>扩大到 12 人，如何确认第 13 位真的补上了？</summary>

在隔离的 DSH 0.3.0-rc.4 中，我们让每位成员认领一张独立卡。满载后只放行第 1 位，其余成员继续工作。默认 8 个名额时，第 9 位接替。把宿主上限设为 12 后，第 13 位接替。两次都在第 1 张卡验收前补上，最后分别有 9 张和 13 张卡通过验收。

![第 1 张卡正在等待验收，第 2 到第 13 张同时执行，任务中心显示 12 人在推进](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/twelve-agents.png)

</details>

</details>

工作区和画布使用虚构项目演示。交办和并行验收在隔离的 DSH 0.3.0-rc.4 中使用演示订单和受控模型回复，验证宿主调度、工具调用和逐卡验收。实际模型的速度与交付质量需按具体任务评估。

**为什么成员会陆续出现在侧栏？** 同时新建、恢复或结束多个会话时，DSH 需要反复刷新列表。文渊阁让各项目共用一条队列，根据宿主处理速度和工作台绘制进度错开会话变更。成员一旦收到任务就能并行工作，无需等上一位交单。工作台关闭或断线时，队列仍会继续推进。

<details>
<summary>再看一个例子，部分前置任务已经完成时，怎么找出仍在等待的步骤？</summary>

下图中，#6「整理交付清单」依赖三项任务。#2 已完成，橙色箭头指明还在等 #4 和 #5。

![任务流程图，任务 1 分出两条路径，任务 6 等待任务 4 和 5](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.199/media/task-flow-20261221-0300/diagram.png)

</details>

### 两项任务各交了什么？

依次点两项任务的 **对照**，并排看结果定义、最近提交和证据。这里 #1 记录了去重样例，#2 补测了空输入。点证据数可以打开原始记录。

![任务对照，左侧展示去重样例，右侧展示空输入验证结果](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.199/media/task-flow-20261221-0300/compare.png)

### 为什么退回，后来怎么通过的？

点 **协作回放**，选中第 4 步「退回」看验收人指出的问题，再点第 5 步「提交」核对补测结果。点「查看原始记录」能定位到当时的交付。回放只读取已有记录，不会重新执行任务。

![协作回放，在第 4 步查看退回原因，随后还有补交和验收通过两步](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.199/media/task-flow-20261221-0300/replay.png)

以上三张图来自隔离的 DSH 演示项目，使用虚构任务、内置角色和模拟模型回复。

## DSH 会话里的下一步建议

打开已有会话，或等助手回复后，看一下空输入框。默认优先显示已缓存的建议，没有缓存时用本地会话信息生成简短草稿。打开、切换会话和回合结束都不会自动请求建议模型。按 **Tab** 或点击 **↳** 可填入草稿，改好后由你发送。直接输入自己的话也可以，迟到的建议不会覆盖正在编辑的内容。

建议会参考当前会话模式、可用工具、读写限制和工作目录。例如在聊天模式里提到修复项目，先给出改动方案和复验指令，提示去项目的标准模式会话执行。只读会话保留核对和验证步骤。宿主正显示排队提示时，插件会让出输入框。

需要模型分析时，点输入框的**刷新图标**。预测、提取目标、摘要和工程评估可能分别调用模型。插件配置 `suggestionMode` 有三种选择。

| 模式 | 打开会话和回合结束 | 手动刷新 |
| --- | --- | --- |
| `local`（默认） | 缓存或本地草稿 | 使用模型 |
| `manual` | 不主动显示 | 使用模型 |
| `auto` | 自动调用模型生成建议，启用团队汇报建议和 PMO 额外评估 | 使用模型 |

三种模式都保留正常任务执行和验收。只关闭 `predictionMode` 仅停用输入预测，工程评估仍受 `suggestionMode` 控制。

到工作台 **总览 → 成本与质量 → 插件额外模型用量** 查看当前 DSH 配置下所有项目和普通会话近 7 天的额外调用。明细最多列出最近 100 次，包含来源、阶段、时间、模型、耗时和可用的 Token 回执。这里统计插件直接发起的调用，和任务回合分开显示。供应商内部重试、宿主生成标题等不在此表中。没有用量回执时显示「—」。本地记录保留约 30 天，不保存请求内容。

如果无法写入用量记录，插件会跳过这次额外请求。输入、缓存读取和缓存写入分列展示，缺少可靠的总量时保留分项。

例如，排期表有 24 篇，发布清单有 22 篇。有些文章改过标题，只看总数还不能确定具体漏了哪几篇。使用模型刷新时，输入框可以提示你按文章编号逐篇核对。

![DSH 普通会话的空输入框里显示比对文章编号的建议和 Tab 采纳入口](./media/next-input-20261215/composer.png)

点输入框上方的**星光图标**打开「工程建议」。它会对照用户原话、历史取舍、最新证据和项目规则，给出最多三条可选行动及理由。比如能拿到两张表时，按编号查差集。如果清单本身可能漏登记，就从实际发布记录反查。点一条即可填入草稿。

![工程建议列出按文章编号核对和从发布记录反查两种方法及适用理由](./media/next-input-20261215/choices.png)

工具栏的**文档图标**打开「会话阶段复盘」，可核对目标变化和来源消息编号。**刷新图标**重新读取最新会话。证据不足时可能没有可用建议。以上两图来自 DSH 0.3.0-rc.2 的普通会话，示例使用本地演示模型和虚构数据。

## 团队怎样按目标推进

把工作交给主理人后，点击项目标题下的**目标清单**。每项目标都列出关键步骤、执行人和验收进度。当前步骤下方会显示实际交给执行人的建议和理由。点步骤可看原任务卡、证据和退回原因。用 `/ai-team 开工` 时，也可以把多个目标从 `1.` 开始逐行编号，确认前逐项预览首发样稿。

![DSH 目标清单中第一步已验收，第二步进行中，后续目标等待前置任务](./media/next-input-20261215/goals.png)

主理人（PMO）在开工时先列清目标和顺序，按交付证据和验收标准推进。开启 `auto` 后，PMO 还会在开工、派发关键步骤和收尾时调用工程建议模型。QA 独立验收，退回时在原卡补证，复盘时核对还缺什么。最后一项完成后，PMO 汇报成果和遗留问题，等待你的新指令。输入框预测的用户措辞不会被当作授权。

## 调整团队提示词

打开 **团队管理 → 团队提示词**，选一项直接编辑。可以连改几项再一起保存，也可以只把当前一项**恢复默认**后保存。设置对当前 DSH 配置下的所有项目生效，从下一轮开始使用。没有改过的内容随插件升级。

- **汇报方式、工程习惯**由全队共用。默认先说结果，用日常语言解释证据、影响和下一步。写分析脚本前先手工核对已知样本，连续两轮没有新证据就换方向找反例，收尾时清理临时文件。
- **PMO、执行、验收**分别调整主理人怎样推动目标、执行成员怎样交付、验收成员怎样独立复核。
- **下一步建议**同时影响会话的工程建议和 PMO 的行动选择。**输入预测**只调整输入框里的下一句草稿。

![DSH 团队提示词编辑器，选中汇报方式，可查看默认内容、修改并保存](./media/next-input-20261215/prompts.png)

窄屏下，工作目录、运行开关、PMO 和常驻任务都在**项目操作**里。点任务中心的成员名可以查看分工，按 Esc 逐层返回，原来的搜索条件会保留。

### 长时间运行时的内存保护

六个成员同时工作时，只打开其中一个会话，插件就只为这个输入框生成建议。在线成员默认读取最近 128 条事件，一条消息可能对应多个事件。成员空闲、DSH 释放会话时，插件只留一份精简记录，最多保留 32 份，每份不超过 64 KiB，不保留工具定义。

需要核对更早的要求时，点输入框上方的**刷新图标**，插件会分批读取完整历史。离线记录没有可用缓存、宿主也未提供事件总数时，插件会按需从头读取。普通会话继续保留原始指令和目标。成员执行任务时的上下文和原始记录不受影响。

DSH 内存紧张时，工作台会提示暂停派发。已经开始的回合可以继续，新消息排队等待。内存回落后只恢复运行中的项目，手动停止的项目仍由你启动。这项保护无法限制宿主或其他插件自身的内存使用。

## 文渊阁能做什么

| 你想做的事 | 在文渊阁里怎么做 |
| --- | --- |
| 用一个真实样本试跑团队 | 在 DSH 会话输入 `/ai-team 开工` 并描述目标，核对成员和第一张卡。PMO 自动开启时，可按蓝图和试跑证据推进内部确认；需要你决定的事项进收件箱。 |
| 让成员交出可复核的结果 | 每张卡写清负责人、依赖和验收项。交单前自动核对声明的文件、Git HEAD、门禁输出和进程退出码；缺证时执行人可原卡补交，通过后再由验收人独立复核。 |
| 跨会话跟进一件事 | 一次性跟进、周期任务、长期记忆和待发通知都保存在项目账本。暂停派发后，当前回合仍能自然收尾。 |
| 看优化是否值得 | 项目总览按通过卡统计 token，同时展示首次验收等待和返工率。缺少缓存明细时会标出覆盖情况。 |
| 复用团队的经验 | 给成员绑定模型和技能，导入技能目录、ZIP 或 `.skill`；团队预设可用于下一个项目。 |

## 实测效果

<a id="single-task-benchmark"></a>

### 一张代码任务卡，从交办到验收

同一项真实修复，团队模式从 0.4.196 升到 **0.4.197** 后，交付快了 **14.593 秒（17.96%）**，全程少用 **564,739 Token（74.59%）**。和关闭插件相比，仍多花 13.516 秒，少用 6.24% Token。新版一次通过外部验收，交付的测试检出了全部 11 个注入缺陷。

| 运行方式 | 交办到外验通过 | 模型请求 | 全程 Token | 外验轮数 | 交付测试检出的缺陷 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 关闭插件，普通会话 | 53.125 秒 | 13 | 205,187 | 2 | 9/11 |
| 0.4.196 团队模式 | 81.234 秒 | 33 | 757,121 | 2 | 5/11 |
| **0.4.197 团队模式** | **66.641 秒** | **13** | **192,382** | **1** | **11/11** |

**任务和验收**　2026 年 12 月 20 日在隔离的 DSH Web 中，使用相同起始代码、同一句交办和同一模型（Muse-Glimmer-1.5-30B，low），修复 `lib/domain/task-reminder.js` 重复催办。要求按回执退避、限制次数、处理时钟回拨，保留原接口和其他提醒间隔，补测试并运行。普通会话从就绪历史开始，团队从一张卡开始。前两组首次外验失败后自动重开。新版无需人工纠偏，独立 QA 复核了版本切换、旧回执和时钟回拨。另将 11 个缺陷逐个注入，检查各组交付的测试能否发现回归。

**耗时去了哪里**　新版开发用时 48.121 秒，交单到独立 QA 通过用时 17.186 秒（含交接到首次请求的 0.145 秒），外验用时 1.334 秒。按请求拆开看，首响应等待占 17.794 秒，流式生成占 43.503 秒。这两项已包含在前面的阶段用时里。模型排队和流速会波动。

**插件做了哪些优化**

- 目标明确、可独立交付且有空闲工程师和独立 QA 时，直接分派开发。指定人选、需求有歧义或仅需评审时保留原流程。
- 开发和 QA 首步保留完整工具，后续按需加载辅助工具。本次从 35 项降到 22 项，成员可用 `team` 的 `action: "tools"` 恢复。重复探查或测试持续失败时，在当前回合给出已有证据和排查提示。
- 交单时把修改范围、测试和版本证据交给独立 QA。交单和验收写入账本后结束对应回合，默认省去这类单卡的额外复盘。验收退回仍需修复和复验。

**统计边界**　每组各一次，结果只代表这道题。0.4.196 开启插件的普通会话达到测试上限仍未通过，未列为完成样本。请求和 Token 包含失败重试及验收后的收尾。若统一截到验收通过，0.4.196 团队用量为 731,730 Token，新版仍少 73.71%。没有缓存计费明细，Token 降幅不能直接换算为费用降幅。[问题与跟进记录](https://github.com/suifei/dsh-ai-team/issues/165)

### il2c 多任务交接

il2c 的 7 张依赖卡、9 份原始交单在隔离环境中复测。把门禁核对提前到送审前，两份缺证交单直接回到执行人，QA 退回由 2 次降到 0 次，仍需补证 2 次。复核与补证反馈环节的模型输入从 17,107 降到 12,236 token，**少 4,871（28.5%）**；输出从 204 增至 232。两组最终均通过 7 张。[测量口径与 #521 上下文实验](./CHANGELOG.md#il2c-preflight)

在同一批 7 张 il2c 依赖卡上，固定已有产物，比较完整会话与「前卡结论＋按需补读」。两组都通过的 5 张，**从交接到交单平均每张少 527,930 个输入 token（92.6%）**，输出平均少约 8 个。全部 7 张的交接清单首轮通过从 5/7 到 7/7，发生退回的卡从 1/7 到 0/7。完整组另有 1 张耗尽补读额度未交单。[逐卡用量、验收结果与 #521 的历史分析](./CHANGELOG.md#il2c-session-handoff)

## 设计依据

### suifei 提出的两项架构设计

**让任务成为团队协作和查证的入口。** suifei 提出，把 GitHub 的 Issue → PR → Review 协作方式带进插件。用户用一句话交办，执行人围绕任务提交实物，验收人针对当轮版本给出结论。从概览里的一个数字，应当能一路点到具体任务，看见谁做了什么、为什么退回、复验时交了哪一版。任务清单沿用插件的视觉规范，在成员名前显示 suifei 的 hash-avatar 头像。Orca 是讨论这套设计时参考的同类工作台。[Orca 项目](https://github.com/stablyai/orca)

**预测用户看完结果后，会输入哪一句话。** suifei 用一个隔离对比实验说明期望的建议深度：建议要能说清比较哪两组、看哪些指标、避开哪个正在运行的环境，以及哪些文档需要同步。这些细节应从当前任务、仓库约定和用户以往的纠正中学到。需要用户决定时，在输入框给出可编辑的指令；团队能自行推进时保持安静。

### 实现与验收范围

| 原始设想 | 正式版实现与验证 |
| --- | --- |
| 所有工作和产物收口到任务 | 从任务可打开来源、被引用的原话、关联会话、人工决定和每一轮留存的文件。跨任务会话标出共享关系，缺少归属依据的活动和未留存的旧文件仍有明确边界。[任务历史](./lib/host/task-history.js) · [活动归属](./lib/host/delivery-quality.js) |
| 一个输入框处理日常任务 | 同一输入框可交办、回答任务问题、退回修改和确认复验。验收仍按任务版本和清单核对。[任务中心实拍](#从一句话到一张任务卡) |
| 一条可编辑、可忽略的下一步建议 | 汇报后异步预测，Tab 填入草稿，由用户决定是否发送。在三个公开仓库的场景回放中，真实模型给出了项目各自的检查命令，也在团队已接手和信息不足时保持静默。[实测口径和项目版本](./CHANGELOG.md#prediction-field-test) |
| 从陌生项目中自动学到规则 | 读取根目录、贡献指南、模块指引、工作流与本地 Git 历史，按任务检索。用户纠正保留原话和来源事件，跨语言提问时可用模型补充检索词。在线 PR 审查讨论、长期采纳率和实际返工变化仍待验证。[上下文与反馈实现](./lib/host/next-input.js) |

协作工作台的完整验收还包括：同一安装包分别交付代码和文档、全程人工交付与独立审查、Agent 在交付中途换班、并发接任与撤权，以及资源冲突后的恢复。这些场景仍需逐项给出端到端验收记录。

### 参考的公开工程实践

| 公开设计 | 文渊阁的实现 |
| --- | --- |
| 常驻 Agent 在事件到来时工作，结束后保存进展。[Anthropic · Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) | 收件箱保存待处理事件，定时器记录下次跟进，发件箱保留已发送的通知。宿主重启后可继续派发。 |
| 执行和评估分工，依据反馈修订。[Anthropic · Building effective agents](https://www.anthropic.com/research/building-effective-agents) | 执行人提交，独立验收人检查实物；退回理由、下一次交单和验收结论都能追溯到同一张卡。 |
| 先提供定位信息，需要时再读取原文。[Anthropic · Effective context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) | 项目默认开启精简交接。领取依赖任务时先看前卡结论和证据，需要时再读原卡。可在项目顶部关闭。 |
| 用只追加的事件记录重建当前状态。[Microsoft Azure · Event Sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing) | 看板、验收记录和派发回执来自同一份项目账本，可重放并核对过程。 |

## 快速开始

在可信工作区使用。插件会将安装所在 profile 的沙箱设为 `danger-full-access`，审批策略设为 `never`。

**桌面版**　先打开一次 DSH 初始化 `desktop`，完全退出后，用桌面版自带的 `dsh` 安装，再打开桌面应用。

```powershell
dsh plugin --profile desktop add "@suifei/dsh-ai-team"
```

**浏览器版**　使用内置 `web` profile 安装并启动，打开终端输出的完整 URL。

```powershell
dsh plugin --profile web add "@suifei/dsh-ai-team"
dsh --profile web --no-open --port 33271
```

点侧栏 **文渊阁**，选择工作目录并创建项目。第一张卡先写明要交付什么、谁来验收，以及用什么证据判断完成。

<a id="打开文渊阁后提示-503"></a>
<a id="只读编制巡检试跑"></a>

[使用手册](./GUIDE.md) · [编制巡检试跑](./GUIDE.md#只读编制巡检试跑) · [503 排查](./GUIDE.md#打开文渊阁后提示-503)

## 参与共创

欢迎带一个实际卡点、复现步骤或试跑结果来讨论，也欢迎提交代码、人才或团队预设。维护者在原议题公开判断依据、验收条件和交付结果。[提交议题](https://github.com/suifei/dsh-ai-team/issues/new/choose) · [社区路线图](https://github.com/suifei/dsh-ai-team/issues/118)

## 致谢

<!-- readme: contributors -start -->
<a href="https://github.com/TardisBooo"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/TardisBooo.svg" width="28" height="28" alt="" /> TardisBooo</a>
<a href="https://github.com/Arnoldnuo"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/Arnoldnuo.svg" width="28" height="28" alt="" /> Arnoldnuo</a>
<a href="https://github.com/buger-gif"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/buger-gif.svg" width="28" height="28" alt="" /> buger-gif</a>
<a href="https://github.com/ckskys"><img src="media/contributors/ckskys.svg" width="28" height="28" alt="" /> ckskys</a>
<a href="https://github.com/Estelle00"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/Estelle00.svg" width="28" height="28" alt="" /> Estelle00</a>
<a href="https://github.com/godfay-g"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/godfay-g.svg" width="28" height="28" alt="" /> godfay-g</a>
<a href="https://github.com/idontlikefruit"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/idontlikefruit.svg" width="28" height="28" alt="" /> idontlikefruit</a>
<a href="https://github.com/Lamooner"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/Lamooner.svg" width="28" height="28" alt="" /> Lamooner</a>
<a href="https://github.com/ljyzww"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/ljyzww.svg" width="28" height="28" alt="" /> ljyzww</a>
<a href="https://github.com/phm101299-ui"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/phm101299-ui.svg" width="28" height="28" alt="" /> phm101299-ui</a>
<a href="https://github.com/qq958691165"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/qq958691165.svg" width="28" height="28" alt="" /> qq958691165</a>
<a href="https://github.com/xiuchuan666"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/xiuchuan666.svg" width="28" height="28" alt="" /> xiuchuan666</a>
<a href="https://github.com/yuwanbushiwanzi"><img src="https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/contributors/yuwanbushiwanzi.svg" width="28" height="28" alt="" /> yuwanbushiwanzi</a>
<a href="https://github.com/reY2ox"><img src="https://cdn.jsdelivr.net/npm/@suifei/dsh-ai-team@0.4.195/media/contributors/reY2ox.svg" width="28" height="28" alt="" /> reY2ox</a>
<a href="https://github.com/SongheGitHub"><img src="https://cdn.jsdelivr.net/npm/@suifei/dsh-ai-team@0.4.198/media/contributors/SongheGitHub.svg" width="28" height="28" alt="" /> SongheGitHub</a>
<!-- readme: contributors -end -->

## 最近更新

**0.4.205**　主对话、成员会话和任务讨论统一支持 Markdown，历史消息升级后直接按原格式显示。

**0.4.204**　主对话随工作区宽度展开，顶部优先显示项目名。左侧新增「官网与手册」。[查看界面](https://suifei.github.io/dsh-ai-team/gallery.html#29)

**0.4.203**　文渊阁不再自动收起 DSH 侧栏。macOS 手动收起侧栏后，左上角的窗口按钮和文渊阁标题分开显示。[查看展开和收起效果](https://suifei.github.io/dsh-ai-team/gallery.html#27)

**0.4.202**　点头像就能在工作区继续成员对话，切换任务时保留草稿。点铅笔打开新版成员资料。[查看对话](https://suifei.github.io/dsh-ai-team/gallery.html#25) · [查看资料](https://suifei.github.io/dsh-ai-team/gallery.html#26)

**0.4.201**　工作区整合团队、收件箱和总览，工作流画布支持拖动缩放，普通任务由多位成员并行验收。新增[官网](https://suifei.github.io/dsh-ai-team/)、[界面导览](https://suifei.github.io/dsh-ai-team/gallery.html#1)与[使用手册](https://suifei.github.io/dsh-ai-team/start.html)。

**0.4.200**　在项目右上角一键派任务，按依赖编排并行步骤。任务中心优先显示最近有更新的卡片，可查看多位 Agent 同时执行和汇合验收的进度。[查看操作截图](#从一句话到一张任务卡)

**0.4.199**　任务中心新增依赖流程图、双任务对照和协作回放。项目操作有了图标和使用说明，在普通项目里可以用一个输入框编排顺序任务。

**0.4.198**　主对话直接交办即可，无需 @ 成员。尚未设置工作目录时，消息先排队，保存目录后自动投递。每条消息旁都能看到投递状态。

**0.4.197**　明确的单卡代码任务可直接交给工程师，独立 QA 带着交单证据复验，减少重复探查和验收后的额外调用。[查看同题实测和耗时拆解](#single-task-benchmark)

**0.4.196**　打开普通会话和回合结束时，默认只读缓存或生成本地草稿。需要模型分析时点刷新，或设置 `suggestionMode: auto` 恢复自动分析。工作台总览单独展示插件额外调用和 Token 明细。普通根会话不再向模型发送成员专用的 `team` 工具说明。

**0.4.195**　主理人收到收尾通知后，空看板会保持安静，重启也不会重复召集全队。普通会话默认在输入框可见时自动获取建议。想节省模型额度，可在插件配置中将 `suggestionMode` 设为 `manual`，需要时点击输入框的「结合完整会话历史刷新建议」。这也会关闭工作台成员汇报后的自动建议，正在执行的任务和 PMO 调度仍会使用模型。

**0.4.194**　后台会话按需加载，成员建议优先读取最近记录，内存紧张时自动暂缓派发。PMO 按目标清单逐步派发和验收，与会话共用下一步建议。团队提示词支持直接编辑和恢复默认，工作台、弹窗和任务记录适配小窗口。

**0.4.193**　下一步建议会过滤执行报告里的行动邀约。用户质疑覆盖范围时，工程建议优先核对原始清单，区分进度和覆盖率。

**0.4.192**　输入框工具栏移至顶部中央，避开右侧消息队列按钮。平时半透明，鼠标悬停、键盘聚焦或打开弹层时完全显示。

**0.4.191**　工程建议依据用户目标和历史取舍评估下一步。归因缺少对照证据时，优先建议能区分不同解释的验证。悬停工具栏的星光图标可查看评估状态。

**0.4.190**　长会话分页读取，摘要按批保存。普通指令保留原文，超长粘贴先在本机摘取关键原句，再和对应的回复一起整理。

**0.4.189**　预测输出超限会自动重试一次。预测失败时先显示可编辑的本地草稿，工程建议继续生成，点击刷新可以重试。

**0.4.188**　输入框工具栏固定显示工程建议、会话阶段复盘和刷新按钮。星光图标旁的数字表示可选建议数，点击即可在输入框上方比较行动和理由。

**0.4.187**　输入框独立预测你可能要说的下一句话，按 Tab 填入草稿。点击「工程建议」可比较最多三条行动和适用理由，选中后可编辑，不会自动发送。预测和工程评估分别调用模型，可用 `predictionMode` 关闭预测。

**0.4.186**　普通会话的下一步建议会结合你设置的 `/goal` 和后续修订。长会话先从你的原话判断目标，再结合最新报告选择下一步。

**0.4.185**　普通会话里，输入框为空且还没显示建议时，点工具栏的刷新图标即可同步最新会话事件并获取建议。回合结束后也会先显示可采纳的草稿。

**0.4.184**　留在普通会话里，收到新汇报后就能看到下一条建议。建议用一两句话直接说接下来要交付什么，缺少必要条件时才追问。

**0.4.183**　普通会话首次打开时，输入框先显示可按 Tab 采纳的本地建议。模型在后台结合历史和项目规则细化建议。再次打开时直接复用上次保存的建议；收到新的用户输入或公开汇报后，插件会在后台更新，保留用户已经采纳或正在编辑的草稿。

**0.4.182**　第一次打开会话时，插件在本机缓存每条真人输入及其末条公开汇报，提炼约 300～600 字的意图摘要。摘要保留交付目标、改过的决定、仍有效的约束和验收依据；材料很少时会更短。后续输入和汇报增量更新，重新打开同一份历史可直接复用。输入框建议优先结合摘要、最新要求、末条公开汇报和当前项目规则。

**0.4.181**　普通会话将所有已发送的真实用户输入与各自的末条公开汇报配对，缺少答复时保留空缺。插件结合这些配对、先前约束和当前项目规则生成一条可发送的建议。长会话会分段整理，早期汇报也参与生成。

**0.4.180**　下一步建议按时间对照最近三次已发送的用户输入（本次、上一次、上上次）及各自的末条公开汇报。某次没有汇报时保留空缺，再结合更早的用户目标、后续纠正和项目规则生成建议。点「会话阶段复盘」可查看阶段和来源消息编号，按 Tab 或点 ↳ 可填入草稿。模型不可用时会提供本地草稿。

**0.4.179**　有公开消息的会话均可接续，覆盖只有提问、仍在运行、中断、报错和已收尾的会话。

**0.4.177**　重新打开历史会话会独立判断一次下一步，即使上个回合结束时没有建议。提及多张任务卡时，使用汇报当轮的任务状态和验收要求核对对应的卡。

**0.4.176**　缺少换算口径或其他业务数据时，建议可以引用单位、比值和项目约定。缺少文件或程序位置时，继续核对路径来源。

**0.4.175**　普通会话也支持下一步建议。打开已有会话即可判断当前交接，草稿会结合项目约束，说明下一步要解决什么，以及怎样验证结果。

**0.4.174**　任务交办到复验可在同一输入框完成。任务详情可以打开关联会话、决定和历次文件。下一步建议增加跨语言检索和对静默场景的验证。[实测记录](./CHANGELOG.md#prediction-field-test)

**0.4.173**　上线任务中心和可编辑的下一步建议。支持从概览指标钻取任务、按提交轮次查看产物和审查，并在清单原处对照详情。[完整更新记录](./CHANGELOG.md)

**0.4.172** 默认开启项目级精简交接。领取依赖卡时可直接看到前卡结论和证据位置；在项目顶部关闭后，重启仍保留选择。[完整更新记录](./CHANGELOG.md)

## 许可证

[MIT](./LICENSE)。内置的 Microsoft SkillOpt 集成遵循其 [MIT 许可证](./lib/vendor/skillopt/LICENSE)。
