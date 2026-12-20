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

把一句话交给团队，在同一张任务卡里看谁在做、交了什么、凭什么通过。主理人拆任务，执行人提交实物，验收人按约定复核。

## 从一句话到一张任务卡

打开 **文渊阁 → 任务中心**。输入任务名、成员名或进度就能筛选；输入一条新的交办要求，团队可以沿着这条指令建卡。清单把执行进度和审查结果分开显示，待审、退回和复验通过一眼可见。

交办后留在同一个输入框。比如先发「请给我一份本周清单，列明数量」，看到第一版后发「退回修改，补上遗漏的数量」，核对第二版后发「已逐项核对，复验通过」。团队有问题时可直接输入选项，或用「答：」写自己的答案。另起一件事时，用「新任务：」开头。

![演示任务清单，显示执行者、进度、审查和证据数量](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/task-center-20261207/task-list.png)

**点证据数，就能回看当轮提交。** 宽窗口在清单右侧展开详情，窄窗口从下方展开。按 Esc 回到原行，保留搜索词和阅读位置。在某条记录下提问时，回复会带上引用。

**在普通会话里接着聊。** 打开有历史汇报的 DSH 会话，插件会根据上次的结果，在空输入框里给出可接着问的一步。遇到待验收的提交，会建议先核对该任务的当前状态和验收证据。留在同一会话等 Agent 回复时，已答完的问题可以保持安静。把指针停在 ↳ 图标上可看全文，按 Tab 或点图标可以填入草稿，改好后由你发送。

插件先从会话里核对已完成的部分和仍缺的证据，再查当前仓库的做法。比如用户还没提供待测程序的路径，草稿可以请 Agent 区分构建目标和独立程序，说明两种情况各要查什么。README 中的示例路径只作参考。只问一个文件名且已经得到答案时，输入框可以保持安静。

![任务详情展开在清单旁，可按轮次查看提交的证据](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.173/media/task-center-20261207/task-detail.png)

两张图均在 DSH 中实拍，使用虚构的编辑部任务和演示数据。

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
<!-- readme: contributors -end -->

## 最近更新

**0.4.197**　明确的单卡代码任务可直接交给工程师，独立 QA 带着交单证据复验，减少重复探查和验收后的额外调用。[查看同题实测和耗时拆解](#single-task-benchmark)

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
