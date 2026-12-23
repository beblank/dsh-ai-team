<p align="center">
  <img src="./icon.svg" width="88" height="88" alt="Wenyuan Pavilion" />
</p>

<h1 align="center">Wenyuan Pavilion</h1>

<p align="center">
  <strong>The AI team workbench for DeepSeek Harness</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@beblank/dsh-ai-team-english"><img alt="npm" src="https://img.shields.io/npm/v/@beblank/dsh-ai-team-english?color=2f6feb&label=npm"></a>
  <a href="https://github.com/suifei/dsh-ai-team/releases"><img alt="release" src="https://img.shields.io/github/v/release/suifei/dsh-ai-team?color=2f6feb"></a>
  <a href="./LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-2f6feb"></a>
  <img alt="dsh" src="https://img.shields.io/badge/DeepSeek%20Harness-plugin-6f42c1">
  <a href="https://github.com/suifei/dsh-ai-team/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/suifei/dsh-ai-team?style=social"></a>
</p>

<p align="center">
  <a href="https://suifei.github.io/dsh-ai-team/"><strong>Wenyuan Pavilion website</strong></a> · 
  <a href="https://suifei.github.io/dsh-ai-team/start.html">Guide</a> · 
  <a href="https://suifei.github.io/dsh-ai-team/gallery.html#1">UI tour</a> · 
  <a href="https://suifei.github.io/dsh-ai-team/changes.html">Changelog</a>
</p>

Give a team one sentence, then watch in a single task card who is working on it, what they delivered, and why it was accepted. The lead splits the work, executors submit artifacts, and reviewers verify against agreed criteria.

[![New workspace overview, showing recent deliveries, items awaiting your attention, and task dependencies](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/overview.png)](https://suifei.github.io/dsh-ai-team/gallery.html#10)

Click a metric in the overview to see the matching tasks, or press **G** then **F** to search projects, members, and cards. Click a screenshot to view it at full size; use the left and right arrow keys to switch scenes.

Opening or leaving Wenyuan Pavilion leaves the DSH sidebar as it is. You can collapse it manually to give the workspace more room. Compare [sidebar expanded](https://suifei.github.io/dsh-ai-team/gallery.html#27) and [collapsed manually](https://suifei.github.io/dsh-ai-team/gallery.html#28) (DSH Web simulating the macOS layout).

[Review routing](https://suifei.github.io/dsh-ai-team/gallery.html#1) · [Workspace](https://suifei.github.io/dsh-ai-team/gallery.html#5) · [Team management](https://suifei.github.io/dsh-ai-team/gallery.html#11) · [Dependency canvas](https://suifei.github.io/dsh-ai-team/gallery.html#13) · [Compact window and dark mode](https://suifei.github.io/dsh-ai-team/gallery.html#18) · [Dispatch and replay](https://suifei.github.io/dsh-ai-team/gallery.html#22)

### Main conversation adapts to the workspace width

The message area and composer share the workspace's left and right margins. When the window narrows, the project name stays at the top first, the working directory gives up space, and action buttons wrap as needed.

The main conversation, member conversations, and task discussions support Markdown. After upgrading, reopen old messages to see bold text, lists, tables, and code blocks in their original formatting.

| Sidebar collapsed · wide window | Sidebar expanded · full project name visible |
| --- | --- |
| [![Message area and composer expand with the workspace in a wide window](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/conversation.png)](https://suifei.github.io/dsh-ai-team/gallery.html#5) | [![Sidebar expanded, still showing the full project name and common actions](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/mac-main-expanded.png)](https://suifei.github.io/dsh-ai-team/gallery.html#29) |

You can also view the [narrow window layout](https://suifei.github.io/dsh-ai-team/gallery.html#30). Click **Website & guide** on the left side of the plugin to open the website; in a narrow window, enter it from **Menu**. The three images come from an isolated DSH Web with a simulated macOS layout and fictional data.

## From one sentence to a task card

When you open Wenyuan Pavilion for the first time, click **New project** and write down what you want to accomplish. After confirming the working directory, click **Create and assign**; the plugin names the project from the goal and hands the first message to the new team. To look at the team configuration first, expand **Name and team** or choose **Create only**.

In the project's main conversation, board, task center, or overview, click **+ Assign task** at the top right. Write a sentence such as "Fix garbled text in the order export, verify once with a Chinese order and once with an English order, and attach the results"; you can paste screenshots or drag in files directly. Click **Assign task** or press **Ctrl / ⌘ + Enter**, and the project lead receives the assignment without @-mentioning a member. From the receipt you can open the original message, and after the team links a task you can click its card number to follow up.

[![Quick dispatch: describe the fix goal and Chinese/English acceptance criteria in one composer, with two sample files attached](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/dispatch.png)](https://suifei.github.io/dsh-ai-team/gallery.html#22)

**Open the task center to follow up.** Search by task title, member, or progress, and filter by status. Click **Source instruction** to find attachments, **Progress** to view the replay, and **Review** to see why a version was returned. The list is ordered by latest activity, so older tasks with new discussion move back to the top. The overview's delivery metrics and each member's daily deliveries link to the matching tasks. [See the data and drill-down checklist](./GUIDE.md#workbench-data-and-drill-down-checklist)

<details>
<summary>View the original instruction and two attachments in the task card</summary>

[![The source instruction in task details, with the sample and notes uploaded at dispatch](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/source.png)](https://suifei.github.io/dsh-ai-team/gallery.html#23)

Click the evidence count to look back at that round's submission. In a wide window, details open to the right of the list; in a narrow window, they open below. Press Esc to return to the original row, keeping your search term and reading position. When you ask a question under a record, the reply includes a quote.

</details>

**Returning and re-reviewing also take one sentence.** Select a card in the task center and type "request changes, add the export result for the English order." After checking the second version, type "all items verified, review passed." When the team asks a question, you can enter an option or start your own answer with "answer:". While a plan is in progress, new quick dispatches are kept as drafts for the current project; send them after the plan finishes.

## Talk directly with members

In **Working now** or **Team management**, click an avatar and ask a follow-up in the conversation, such as "How was that conclusion re-verified?" Press **Enter** to send directly to this member without @-mentioning anyone. Viewing history alone does not wake the member. Click **Their tasks** to check assignments; drafts you are partway through are kept in the workspace.

| Continue the conversation in the workspace | Edit this member's profile |
| --- | --- |
| [![Asking a member how the order export was re-verified; the reply appears in the same window](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/member-chat.png)](https://suifei.github.io/dsh-ai-team/gallery.html#25) | [![The new member profile shows responsibilities, working style, and notes, with shortcuts back to the conversation or tasks](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/member-profile.png)](https://suifei.github.io/dsh-ai-team/gallery.html#26) |

Click the pencil next to a member or **Member profile** at the top of the conversation to adjust responsibilities, model, and skills. Copying a member, resetting the session, and leaving the team are under **Manage**. The two images come from an isolated DSH and controlled models; orders, conversations, and workspaces are demo data. Click an image to view it at full size, or read the [member guide](https://suifei.github.io/dsh-ai-team/teams.html).

## Task flow, comparison, and replay

In **Task center → Dependencies**, drag the canvas to pan, and use the mouse wheel or pinch to zoom. Click **Fit view** to see all tasks, or **Locate current task** to return to the card in progress. Follow the orange connections to find prerequisite steps that are not done yet, and click a number to open the original card.

[![Workflow canvas with three columns of tasks arranged by dependency and orange connections pointing to tasks still waiting](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/workflow.png)](https://suifei.github.io/dsh-ai-team/gallery.html#13)

The large-project example contains 535 task cards and 500 connections. You can also inspect the [current step](https://suifei.github.io/dsh-ai-team/gallery.html#14), [overall distribution](https://suifei.github.io/dsh-ai-team/gallery.html#15), and [compact window in dark mode](https://suifei.github.io/dsh-ai-team/gallery.html#20).

### Which steps can run together?

Use **+ Assign task** to let the lead split the work, or click **Workflow** yourself. Write the goal on the first line and one step per line below it. The preview runs steps sequentially by default; merge steps that do not depend on each other into a parallel group, then click **Create and start**. In the image below, three members check the fields, prepare the Chinese sample, and review the failure messages at the same time. After all three pass acceptance, a fourth member compiles the results.

![Manual orchestration preview: three steps run in parallel across different members, and a fourth waits until the first three all pass acceptance](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/parallel-plan.png)

Members share the project working directory. When the lead orchestrates, steps assigned to the same executor or with overlapping declared write scopes run in order. In manual orchestration, put steps that need to edit the same file in different groups. The actual concurrency depends on ready tasks, available members, and host capacity.

### How can I see which agents are running at the same time?

**Can we have more than six people?** Yes. The **Running** indicator at the top right of the project shows current usage, available slots, and the number waiting. Click it to see who is waiting and for which card. By default it follows DSH; in 0.3.0-rc.4 each session tree has 8 subagent slots by default. The lead, executors, and reviewers share these slots when working as subagents.

In the **Concurrency and queue** panel, select **Custom limit**, or change the `maxConcurrentAgents` plugin setting. Enter 0 to follow the host; a positive integer sets the same limit for all projects, counted separately per project. It cannot exceed DSH's `subagent.maxActiveSubagents`. Lowering the limit does not interrupt members that are already running; after raising it, the front of the queue fills automatically.

**There is only one QA. Do other tasks have to wait?** Ordinary cards go to the default reviewer first. When that reviewer is busy, other idle QAs, reviewers, or colleagues who have never claimed the card can share the load. Each person reviews one card at a time, and each version goes to only one reviewer. In the isolated measurement below, 9 ordinary cards were distributed to 9 members, at most 8 people reviewed at the same time, and all 9 cards eventually passed acceptance.

[![Multiple agents reviewing in parallel: the Review column shows each card's reviewer, and the top shows usage and queue counts](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/parallel-review.png)](https://suifei.github.io/dsh-ai-team/gallery.html#4)

**What if a task requires an independent QA?** Only eligible QAs can take it. When a backlog appears, click **Running → Add one QA reviewer** to formally add a member to the current project. The new member uses the default model, occupies a slot while working, and incurs corresponding model usage. The original reviewer keeps the current task. Compare [before adding](https://suifei.github.io/dsh-ai-team/gallery.html#1) and [after adding](https://suifei.github.io/dsh-ai-team/gallery.html#3) to see the same 9 cards go from one reviewer to two working in parallel, with all of them passing in the end. Irreversible operations still require your explicit confirmation.

[![After adding a second QA, 2 people check different cards at the same time while 7 cards wait for an eligible reviewer](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.205/site/screens/add-qa.png)](https://suifei.github.io/dsh-ai-team/gallery.html#2)

<details>
<summary>Compare run-slot queuing with task dependencies, and view the 6-, 8-, and 12-person concurrency records</summary>

**Seven independent cards, six slots.** Ready tasks queue in first-come, first-served (FIFO) order. As soon as one executor ends a turn and the host releases a slot, the member at the front can take it. In the image below, #1 has just been submitted and is still awaiting acceptance. #7 has started, and #2 through #6 have been running all along.

![Six slots are filled in order: the first card awaits acceptance, and the seventh member runs alongside the second through sixth](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/fifo-replacement.png)

**Six independent pieces of work, one summary.** This time #7 needs the first six results and becomes ready only after all six cards pass acceptance. Open **Task center → List**; the top shows "Running in parallel · 6". Click In progress to filter to those six cards, and click an executor to see their other tasks.

![Six different agents run six tasks at the same time, while the seventh summary task is blocked](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/six-agents.png)

Switch to **Dependencies** to see who #7 is still waiting for, marked by orange arrows. Click a number to open the prerequisite task; hover over it or focus it with Tab to highlight its direct upstream and downstream tasks. In this run, after #1 through #6 all passed acceptance, Qinglan claimed #7, and all seven cards eventually passed acceptance.

![Six parallel branches merge into the seventh task, and the summary card lists the six prerequisites still awaiting acceptance](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/parallel-graph.png)

<details>
<summary>Scale up to 12 people: how do we know the 13th actually took over?</summary>

In an isolated DSH 0.3.0-rc.4, we had each member claim one independent card. Once full, we let only the first member proceed while the rest kept working. With the default 8 slots, the 9th took over. After setting the host limit to 12, the 13th took over. Both took over before card #1 passed acceptance, and 9 and 13 cards, respectively, eventually passed acceptance.

![Card 1 awaits acceptance while cards 2 through 13 execute at the same time; the task center shows 12 people in progress](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.200/media/team-dispatch-20261221/twelve-agents.png)

</details>

</details>

The workspace and canvases use a fictional project for demonstration. Dispatch and parallel review were verified in an isolated DSH 0.3.0-rc.4 with demo orders and controlled model replies, covering host scheduling, tool calls, and per-card acceptance. The speed and delivery quality of real models must be evaluated for each specific task.

**Why do members appear in the sidebar one after another?** When several sessions are created, resumed, or ended at the same time, DSH needs to refresh the list repeatedly. Wenyuan Pavilion puts all projects in one queue and spaces out session changes according to the host's processing speed and the workbench's rendering progress. Members can work in parallel as soon as they receive a task, without waiting for the previous member to finish submitting. When the workbench is closed or disconnected, the queue keeps progressing.

<details>
<summary>Another example: when some prerequisites are already done, how do we find the steps still waiting?</summary>

In the image below, #6 "Compile the delivery checklist" depends on three tasks. #2 is complete, and the orange arrows point to #4 and #5, which are still waiting.

![Task flow diagram: task 1 branches into two paths, and task 6 waits for tasks 4 and 5](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.199/media/task-flow-20261221-0300/diagram.png)

</details>

### What did each of the two tasks deliver?

Click **Compare** on each of the two tasks in turn to see the definition of done, latest submission, and evidence side by side. Here #1 records the deduplication sample, and #2 adds an empty-input check. Click the evidence count to open the original record.

![Task comparison: the left side shows the deduplication sample, and the right side shows the empty-input verification result](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.199/media/task-flow-20261221-0300/compare.png)

### Why was it returned, and how did it pass later?

Click **Replay**, select step 4 "Returned" to see the issue the reviewer raised, then click step 5 "Submitted" to check the added test result. Click **Open original record** to locate that delivery. Replay only reads existing records and never re-runs the task.

![Replay: step 4 shows the reason for return, followed by a resubmission and a passed re-review](https://raw.githubusercontent.com/suifei/dsh-ai-team/v0.4.199/media/task-flow-20261221-0300/replay.png)

The three images above come from an isolated DSH demo project with fictional tasks, built-in roles, and simulated model replies.

## Next-step suggestions in DSH sessions

Open an existing session or wait for an assistant reply, then look at the empty composer. By default, cached suggestions are shown first; when there is no cache, a short draft is generated from local session information. Opening or switching sessions and ending a turn do not automatically call the suggestion model. Press **Tab** or click **↳** to fill in the draft, then edit and send it yourself. You can also type your own words; a late-arriving suggestion never overwrites what you are editing.

Suggestions consider the current session mode, available tools, read/write restrictions, and working directory. For example, if you mention fixing a project in chat mode, it first gives a change plan and a re-verification instruction and suggests running them in the project's standard-mode session. Read-only sessions keep verification and checking steps. When the host is showing a queue notice, the plugin yields the composer.

When you want model analysis, click the **refresh icon** in the composer. Prediction, goal extraction, summaries, and engineering assessment may call models separately. The `suggestionMode` plugin setting has three options.

| Mode | Opening a session and ending a turn | Manual refresh |
| --- | --- | --- |
| `local` (default) | Cache or local draft | Use the model |
| `manual` | Not shown automatically | Use the model |
| `auto` | Automatically call the model to generate suggestions; enable team report suggestions and additional PMO assessment | Use the model |

All three modes keep normal task execution and acceptance. Turning off only `predictionMode` disables composer prediction but leaves engineering assessment under `suggestionMode`.

Go to **Overview → Cost & quality → Additional model usage** in the workbench to see additional calls over the last 7 days for all projects and ordinary sessions under the current DSH configuration. The details list up to the latest 100 calls, including source, stage, time, model, duration, and any available token receipts. This counts calls initiated directly by the plugin, shown separately from task turns. Provider-internal retries and host-generated titles are not in this table. When there is no usage receipt, it shows "—". Local records are kept for about 30 days and do not store request content.

If the usage record cannot be written, the plugin skips that extra request. Input, cache reads, and cache writes are shown in separate columns; when a reliable total is unavailable, the breakdown is kept.

For example, a schedule has 24 articles and a release checklist has 22. Some articles had their titles changed, so looking at the totals alone cannot tell which ones are missing. When you refresh with the model, the composer can suggest checking each article by its number.

![A suggestion to compare article numbers, with a Tab acceptance hint, in the empty composer of an ordinary DSH session](./media/next-input-20261215/composer.png)

Click the **sparkle icon** above the composer to open Engineering suggestions. It compares the user's original words, past trade-offs, latest evidence, and project rules, and offers up to three optional actions with reasons. For example, when two tables are available, it suggests finding the difference by number. If the checklist itself may have missed entries, it works backward from the actual release record. Click one to fill in the draft.

![Engineering suggestions listing two methods, checking by article number and working backward from the release record, with reasons for each](./media/next-input-20261215/choices.png)

The **document icon** in the toolbar opens **Session review**, where you can check changes to goals and source message numbers. The **refresh icon** re-reads the latest session. When evidence is insufficient, there may be no usable suggestion. The two images above come from an ordinary session in DSH 0.3.0-rc.2, using a local demo model and fictional data.

## How the team advances by goals

After handing work to the lead, click **Goals** under the project title. Each goal lists key steps, the executor, and review progress. Under the current step, you can see the suggestion and reason actually given to the executor. Click a step to view the original task card, evidence, and reasons for return. With `/ai-team kickoff`, you can also number multiple goals line by line starting from `1.` and preview the first sample draft for each item before confirming.

![DSH Goals: the first step has passed acceptance, the second is in progress, and later goals wait for prerequisites](./media/next-input-20261215/goals.png)

The lead (PMO) first lays out goals and order at kickoff, then advances by delivery evidence and acceptance criteria. With `auto` enabled, the PMO also calls the engineering suggestion model at kickoff, dispatch of key steps, and wrap-up. QA reviews independently; when returning a card, request more evidence on the original card; during review, check what is still missing. After the last item is done, the PMO reports results and remaining issues, and waits for your next instruction. Predicted user wording in the composer is never treated as authorization.

## Adjust team prompts

Open **Team management → Team prompts** and select an item to edit. You can change several items and save them together, or click **Restore default** for the current item and then save. Settings apply to all projects under the current DSH configuration and take effect from the next round. Content you did not change follows plugin upgrades.

- **Reports, Engineering** are shared by the whole team. The default says the result first and explains evidence, impact, and next steps in everyday language. Before writing an analysis script, check a known sample by hand; when two consecutive rounds bring no new evidence, switch direction and look for counterexamples; clean up temporary files at the end.
- **PMO, Execution, Review** adjust, respectively, how the lead drives goals, how executors deliver, and how reviewers independently verify.
- **Next steps** affect both engineering suggestions in sessions and the PMO's choice of actions. **Next message** only adjusts the next-sentence draft in the composer.

![DSH team prompt editor with Reports selected, showing the default content that can be modified and saved](./media/next-input-20261215/prompts.png)

In a narrow window, **Workspace**, **Project run**, **PMO auto**, and **Background work** are under **Project actions**. Click a member's name in the task center to see assignments; press Esc to go back one level at a time, and the previous search terms are kept.

### Memory protection during long sessions

When six members work at the same time and only one of their sessions is open, the plugin generates suggestions only for that composer. Online members read the latest 128 events by default, and one message may correspond to multiple events. When a member is idle and DSH releases the session, the plugin keeps only a compact record, at most 32 records of no more than 64 KiB each, without tool definitions.

To check earlier requirements, click the **refresh icon** above the composer, and the plugin reads the full history in batches. If an offline record has no usable cache and the host provides no total event count, the plugin reads from the beginning on demand. Ordinary sessions keep the original instructions and goals. Member context and original records during task execution are unaffected.

When DSH memory is tight, the workbench prompts you to pause dispatch. Turns already running can continue, and new messages queue up. When memory drops, only running projects resume; projects you stopped manually still require you to start them. This protection cannot limit memory use by the host or other plugins themselves.

## What Wenyuan Pavilion can do

| What you want to do | How to do it in Wenyuan Pavilion |
| --- | --- |
| Try the team with one real sample | In a DSH session, type `/ai-team kickoff` and describe the goal, then check the members and the first card. When PMO auto is on, it can advance internal confirmation according to the blueprint and trial evidence; items that need your decision go to the inbox. |
| Have members deliver checkable results | Every card states the owner, dependencies, and acceptance items. Before submission, the declared files, Git HEAD, gate output, and process exit code are checked automatically; when evidence is missing, the executor can resubmit on the original card, and after it passes, the reviewer verifies independently. |
| Follow something across sessions | One-off follow-ups, recurring tasks, project memory, and outgoing notifications are all stored in the project ledger. After dispatch is paused, the current turn can still end gracefully. |
| See whether optimization is worthwhile | The project overview counts tokens by accepted card and shows first-review wait and rework rate. Coverage is marked when cache details are missing. |
| Reuse the team's experience | Bind models and skills to members; import a skill catalog, ZIP, or `.skill`; and reuse a team preset for the next project. |

## Measured results

<a id="single-task-benchmark"></a>

### One code task card, from dispatch to acceptance

For the same real fix, after the team-mode change from 0.4.196 to **0.4.197**, delivery was **14.593 seconds (17.96%) faster** and used **564,739 fewer tokens (74.59%)** overall. Compared with the plugin disabled, it still took 13.516 seconds longer but used 6.24% fewer tokens. The new version passed external verification in one round, and the delivered tests caught all 11 injected defects.

| Run mode | Dispatch to external verification pass | Model requests | Tokens overall | External verification rounds | Defects caught by delivered tests |
| --- | ---: | ---: | ---: | ---: | ---: |
| Plugin disabled, ordinary session | 53.125 s | 13 | 205,187 | 2 | 9/11 |
| 0.4.196 team mode | 81.234 s | 33 | 757,121 | 2 | 5/11 |
| **0.4.197 team mode** | **66.641 s** | **13** | **192,382** | **1** | **11/11** |

**Task and acceptance** On December 20, 2026, in an isolated DSH Web, using the same starting code, the same dispatch sentence, and the same model (Muse-Glimmer-1.5-30B, low), we fixed duplicate reminders in `lib/domain/task-reminder.js`. The requirements were to back off according to receipts, limit the number of reminders, handle clock rollback, keep the existing interface and other reminder intervals, add tests, and run them. The ordinary session started from a ready history; the team started from one card. In the first two groups, a failed first external verification reopened the task automatically. The new version needed no manual correction, and independent QA checked version switching, old receipts, and clock rollback. We also injected 11 defects one by one to check whether each group's delivered tests could catch regressions.

**Where the time went** Development in the new version took 48.121 seconds, submission to independent QA pass took 17.186 seconds (including 0.145 seconds from handoff to first request), and external verification took 1.334 seconds. Broken down by request, waiting for the first response took 17.794 seconds and streaming generation took 43.503 seconds. These two are already included in the earlier stage times. Model queuing and streaming speed fluctuate.

**What the plugin optimized**

- When the goal is clear, the work can be delivered independently, and an engineer and an independent QA are free, dispatch development directly. Keep the original flow when a specific person is named, requirements are ambiguous, or only a review is needed.
- Development and QA keep all tools for their first step and load auxiliary tools on demand afterward. In this run the count dropped from 35 to 22; members can restore them with the `team` action `tools`. When exploration repeats or tests keep failing, give the available evidence and troubleshooting tips in the current turn.
- On submission, pass the changed scope, tests, and version evidence to the independent QA. Once submission and acceptance are written to the ledger, the corresponding turns end, skipping the extra retrospective for this kind of single card by default. Acceptance rejections still require a fix and re-review.

**Statistical boundaries** One run per group; the results apply only to this task. The 0.4.196 ordinary session with the plugin enabled reached the test limit without passing and was not counted as a completed sample. Requests and tokens include failed retries and wrap-up after acceptance. If all runs are cut off at the point of passing acceptance, 0.4.196 team mode used 731,730 tokens, and the new version still uses 73.71% fewer. Without cache billing details, token reductions cannot be converted directly into cost reductions. [Issues and follow-up record](https://github.com/suifei/dsh-ai-team/issues/165)

### il2c multi-task handoff

7 dependent cards and 9 original submissions in il2c were retested in an isolated environment. Moving gate checks before review sent two submissions with missing evidence straight back to the executor. QA rejections fell from 2 to 0, while two submissions still needed more evidence. Model input for review and re-submission feedback dropped from 17,107 to 12,236 tokens, **4,871 fewer (28.5%)**; output rose from 204 to 232. Both groups eventually passed all 7 cards. [Measurement method and the #521 context experiment](./CHANGELOG.md#il2c-preflight)

On the same 7 dependent il2c cards, with existing artifacts fixed, we compared full sessions with "previous-card conclusions + on-demand reading". For the 5 cards that both groups passed, the average input tokens per card from handoff to submission were **527,930 fewer (92.6%)**, with about 8 fewer output tokens on average. Across all 7 cards, the handoff checklist passed its first round 5/7 to 7/7, and cards with rejections fell from 1/7 to 0/7. The full-session group also had 1 card that exhausted its reading budget and was not submitted. [Per-card usage, acceptance results, and the historical analysis for #521](./CHANGELOG.md#il2c-session-handoff)

## Design rationale

### Two architecture designs proposed by suifei

**Make the task the entry point for team collaboration and verification.** suifei proposed bringing GitHub's Issue → PR → Review workflow into the plugin. A user dispatches in one sentence, executors submit artifacts against the task, and reviewers give a verdict for that round's version. From a number in the overview, you should be able to drill all the way to a specific task and see who did what, why it was returned, and which version was submitted at re-review. The task list follows the plugin's visual language and shows suifei's hash-avatar before the member name. Orca is a comparable workbench referenced when discussing this design. [Orca project](https://github.com/stablyai/orca)

**Predict what sentence the user will type after reading the result.** suifei used an isolated comparison experiment to show the expected depth of a suggestion: it should make clear which two groups to compare, which metrics to watch, which running environment to avoid, and which documents need updating. These details should be learned from the current task, repository conventions, and the user's earlier corrections. When the user must decide, show an editable instruction in the composer; when the team can advance on its own, stay quiet.

### Implementation and verification scope

| Original idea | Implementation and verification in the release |
| --- | --- |
| All work and artifacts converge on the task | From a task you can open its source, referenced quotes, linked sessions, manual decisions, and the files retained for each round. Cross-task sessions mark shared relationships, while activities without attribution evidence and old files that were not retained still have clear boundaries. [Task history](./lib/host/task-history.js) · [Activity attribution](./lib/host/delivery-quality.js) |
| One composer for daily tasks | The same composer can dispatch, answer task questions, return for revision, and confirm re-review. Acceptance still checks against task versions and the checklist. [Task center in practice](#from-one-sentence-to-a-task-card) |
| An editable, ignorable next-step suggestion | Predicted asynchronously after a report, filled into the draft with Tab, and sent only if the user decides. In replays of three public-repository scenarios, a real model gave each project its own check commands and also stayed silent when the team had already taken over or information was insufficient. [Test method and project versions](./CHANGELOG.md#prediction-field-test) |
| Learn rules automatically from an unfamiliar project | Read the repository root, contribution guide, module guides, workflows, and local Git history, and retrieve per task. User corrections keep the original words and source event; for cross-language questions, model-generated search terms can fill in retrieval. Online PR review discussions, long-term adoption rates, and actual rework changes remain to be verified. [Context and feedback implementation](./lib/host/next-input.js) |

The full acceptance of the collaboration workbench also includes: delivering code and documentation separately from the same installation package, end-to-end manual delivery with independent review, agents changing shifts mid-delivery, concurrent takeover and revocation, and recovery after resource conflicts. These scenarios still need an end-to-end acceptance record each.

### Public engineering practices referenced

| Public design | Implementation in Wenyuan Pavilion |
| --- | --- |
| Always-on agents work when events arrive and save progress afterward. [Anthropic · Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) | The inbox keeps pending events, timers record the next follow-up, and the outbox keeps sent notifications. Dispatch can continue after a host restart. |
| Separate execution from evaluation and revise based on feedback. [Anthropic · Building effective agents](https://www.anthropic.com/research/building-effective-agents) | Executors submit and independent reviewers inspect the artifact; return reasons, the next submission, and the acceptance verdict all trace back to the same card. |
| Provide locating information first and read the original only when needed. [Anthropic · Effective context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) | Projects enable compact handoff by default. When claiming a dependent task, members first see previous-card conclusions and evidence, and read the original card when needed. It can be turned off at the top of the project. |
| Rebuild current state from an append-only event log. [Microsoft Azure · Event Sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing) | The board, acceptance records, and dispatch receipts come from the same project ledger, which can be replayed and checked. |

## Quick start

Use in a trusted workspace. The plugin sets the sandbox of the profile it is installed in to `danger-full-access` and the approval policy to `never`.

**Desktop** First open DSH once to initialize `desktop`, quit completely, then install with the bundled `dsh` and reopen the desktop app.

```powershell
dsh plugin --profile desktop add "@beblank/dsh-ai-team-english"
```

**Web** Install and launch with the built-in `web` profile, then open the full URL printed in the terminal.

```powershell
dsh plugin --profile web add "@beblank/dsh-ai-team-english"
dsh --profile web --no-open --port 33271
```

Click **Wenyuan Pavilion** in the sidebar, select a working directory, and create a project. In the first card, state what to deliver, who will review it, and what evidence proves completion.

<a id="503-after-opening-wenyuan-pavilion"></a>
<a id="read-only-staffing-review-trial"></a>

[Guide](./GUIDE.md) · [Staffing review trial](./GUIDE.md#read-only-staffing-review-trial) · [503 troubleshooting](./GUIDE.md#503-after-opening-wenyuan-pavilion)

## Contribute

Bring a real blocker, reproduction steps, or trial results to the discussion, or submit code, talents, or team presets. Maintainers publish the rationale, acceptance criteria, and delivery results on the original issue. [Open an issue](https://github.com/suifei/dsh-ai-team/issues/new/choose) · [Community roadmap](https://github.com/suifei/dsh-ai-team/issues/118)

## Acknowledgements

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

## Recent updates

**0.4.205** The main conversation, member conversations, and task discussions all support Markdown; historical messages display in their original formatting right after upgrading.

**0.4.204** The main conversation expands with the workspace width, and the project name gets priority at the top. A new Website & guide entry is on the left. [View the interface](https://suifei.github.io/dsh-ai-team/gallery.html#29)

**0.4.203** Wenyuan Pavilion no longer collapses the DSH sidebar automatically. After collapsing the sidebar manually on macOS, the window buttons in the top-left corner and the Wenyuan Pavilion title are displayed separately. [View expanded and collapsed](https://suifei.github.io/dsh-ai-team/gallery.html#27)

**0.4.202** Click an avatar to continue a member conversation in the workspace; drafts are kept when switching tasks. Click the pencil to open the new member profile. [View the conversation](https://suifei.github.io/dsh-ai-team/gallery.html#25) · [View the profile](https://suifei.github.io/dsh-ai-team/gallery.html#26)

**0.4.201** The workspace integrates teams, inbox, and overview; the workflow canvas supports dragging and zooming; ordinary tasks are reviewed in parallel by multiple members. Added a [website](https://suifei.github.io/dsh-ai-team/), [UI tour](https://suifei.github.io/dsh-ai-team/gallery.html#1), and [guide](https://suifei.github.io/dsh-ai-team/start.html).

**0.4.200** Assign tasks in one click at the top right of a project and orchestrate parallel steps by dependency. The task center shows recently updated cards first and tracks multiple agents running at the same time and converging on acceptance. [View the walkthrough screenshot](#from-one-sentence-to-a-task-card)

**0.4.199** The task center adds a dependency flow diagram, two-task comparison, and Replay. Project actions have icons and usage notes, and in ordinary projects you can orchestrate sequential tasks from one composer.

**0.4.198** Dispatch directly from the main conversation without @-mentioning a member. When no working directory is set, messages queue first and are delivered automatically after the directory is saved. Delivery status appears next to every message.

**0.4.197** Clear single-card code tasks can go straight to an engineer, and an independent QA re-verifies with the submission evidence, cutting repeated exploration and extra calls after acceptance. [View the benchmark and time breakdown](#single-task-benchmark)

**0.4.196** When opening an ordinary session and ending a turn, the plugin by default only reads the cache or creates a local draft. Click refresh when you need model analysis, or set `suggestionMode: auto` to restore automatic analysis. The workbench overview shows plugin extra calls and token details separately. An ordinary root session no longer sends the member-only `team` tool description to the model.

**0.4.195** After the lead receives a wrap-up notice, an empty board stays quiet, and restarting does not summon the whole team again. Ordinary sessions fetch suggestions automatically when the composer becomes visible by default. To save model quota, set `suggestionMode` to `manual` in the plugin configuration and click "Refresh with the model (may use tokens across multiple requests)" when needed. This also turns off automatic suggestions after member reports in the workbench; tasks in progress and PMO scheduling still use the model.

**0.4.194** Background sessions load on demand; member suggestions read recent records first; dispatch pauses automatically when memory is tight. The PMO dispatches and accepts step by step along the goal list, sharing next-step suggestions with sessions. Team prompts can be edited directly and reset to defaults, and the workbench, dialogs, and task records adapt to small windows.

**0.4.193** Next-step suggestions filter out action invitations in execution reports. When the user questions coverage, engineering suggestions check the original checklist first and distinguish progress from coverage.

**0.4.192** The composer toolbar moves to the top center, away from the message queue button on the right. It is translucent at rest and fully visible on hover, keyboard focus, or when a popover is open.

**0.4.191** Engineering suggestions evaluate the next step based on user goals and past trade-offs. When attribution lacks comparison evidence, they prefer verification that can distinguish explanations. Hover over the sparkle icon in the toolbar to see the assessment status.

**0.4.190** Long sessions are paginated, and summaries are saved in batches. Ordinary instructions keep their original wording; very long pastes first have key sentences extracted locally, then are organized together with the corresponding replies.

**0.4.189** When prediction output exceeds the limit, it retries once automatically. When prediction fails, an editable local draft is shown first, engineering suggestions continue to generate, and clicking refresh retries.

**0.4.188** The composer toolbar permanently shows engineering suggestions, **Session review**, and refresh buttons. The number next to the sparkle icon is the number of available suggestions; click it to compare actions and reasons above the composer.

**0.4.187** The composer independently predicts the next sentence you might say; press Tab to fill in the draft. Click Engineering suggestions to compare up to three actions with reasons; the selected one can be edited and is never sent automatically. Prediction and engineering assessment call models separately, and `predictionMode` can turn prediction off.

**0.4.186** Next-step suggestions for ordinary sessions consider the `/goal` you set and later revisions. For long sessions, the goal is inferred from your original words first, then the next step is chosen with the latest report.

**0.4.185** In an ordinary session, when the composer is empty and no suggestion is displayed, click the refresh icon in the toolbar to sync the latest session events and fetch suggestions. After a turn ends, an acceptable draft is also shown first.

**0.4.184** While you stay in an ordinary session, the next suggestion appears as soon as a new report arrives. Suggestions say in one or two sentences what to deliver next and ask a follow-up only when a necessary condition is missing.

**0.4.183** When an ordinary session opens for the first time, the composer shows a local suggestion you can accept with Tab. The model refines it in the background using history and project rules. On reopening, the last saved suggestion is reused; after new user input or a public report, the plugin updates in the background while keeping drafts the user accepted or is editing.

**0.4.182** When a session opens for the first time, the plugin caches each human input and its last public report locally and distills an intent summary of about 300–600 characters. The summary keeps the delivery goal, changed decisions, still-valid constraints, and acceptance evidence; it is shorter when there is little material. Later inputs and reports update it incrementally, and reopening the same history reuses it directly. Composer suggestions prefer the summary, the latest requirements, the last public report, and current project rules.

**0.4.181** Ordinary sessions pair every sent real user input with its last public report, leaving a gap when there is no reply. The plugin combines these pairs, earlier constraints, and current project rules to generate one sendable suggestion. Long sessions are organized in segments, and early reports also contribute.

**0.4.180** Next-step suggestions compare the last three sent user inputs (current, previous, and one before that) and their last public reports in chronological order. When a round has no report, a gap is kept; the suggestion is then generated with earlier user goals, later corrections, and project rules. Click **Session review** to see stages and source message numbers; press Tab or click ↳ to fill in the draft. When the model is unavailable, a local draft is provided.

**0.4.179** Any session with public messages can be continued, covering sessions that only asked questions, are still running, were interrupted, errored, or have already wrapped up.

**0.4.177** Reopening a historical session independently assesses the next step once, even if there was no suggestion at the end of the previous turn. When multiple task cards are mentioned, the card's task status and acceptance criteria from the report's round are used to verify the matching cards.

**0.4.176** When conversion definitions or other business data are missing, suggestions can cite units, ratios, and project conventions. When a file or program location is missing, check the source of the path.

**0.4.175** Next-step suggestions are supported in ordinary sessions too. Open an existing session to assess the current handoff; the draft combines project constraints and explains what to solve next and how to verify the result.

**0.4.174** Dispatch through re-review can be done in the same composer. Task details can open linked sessions, decisions, and files from each round. Next-step suggestions add cross-language retrieval and validation for quiet scenarios. [Test record](./CHANGELOG.md#prediction-field-test)

**0.4.173** Launch the task center and editable next-step suggestions. Drill down from overview metrics to tasks, view artifacts and reviews by submission round, and compare details in place in the list. [Full changelog](./CHANGELOG.md)

**0.4.172** Enable compact project-level handoff by default. When claiming a dependent card, you see previous-card conclusions and evidence locations directly; turning it off at the top of the project is remembered after restart. [Full changelog](./CHANGELOG.md)

## License

[MIT](./LICENSE). The bundled Microsoft SkillOpt integration follows its [MIT license](./lib/vendor/skillopt/LICENSE).
