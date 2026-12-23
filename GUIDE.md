# Wenyuan Pavilion Guide

[Back to project home](./README.md)

### Create a team from a DSH session

In a DSH session with an existing working directory, type the following command.

```text
/ai-team create --team docs Organize API documentation
```

You can also run `/ai-team create --recommend Organize API documentation` to match a documentation, content, education, video, or game preset to the goal. A single candidate enters the draft along with the matching rationale. When there are multiple candidates or not enough clues, use `--team` to specify a preset. Omit both options to use the team from settings.

If you need a specific headcount, use `/ai-team create --recommend Write a textbook, with 6 people`. You can also describe missing roles in the goal, for example `/ai-team create --recommend Organize API documentation, add an interaction experience review, with six people`. This example adds UX design on top of the documentation preset, and the draft lists "Experience, Interaction" as the supplement basis. When the candidate count or role split is ambiguous, first make the roles clear in the goal, or use `--team` to specify a preset matched to the headcount.

The session shows the working directory, goal, team preset, headcount, and roles. Type `/ai-team confirm <draftId>` at the end of the draft to create the project, or use the corresponding cancel command to discard the draft. The draft follows the current session and can be regenerated after the host restarts.

The new project appears in Wenyuan Pavilion, with PMO auto initially off. Once the team is ready, you can turn on PMO auto on the project page.

Running projects save pending member direct messages, main-conversation messages, @-mentions, and blueprint decision replies. Each message queues by source event ID, and the queue for the same member is delivered in order. When host slots are full or the old agent tree has not been released, the plugin saves a redelivery plan and due time. After a restart it re-checks project state and member eligibility. Plans whose delivery receipt is already in the ledger are removed from the recovery queue. If the host exits right after receiving a message but before the plugin writes the receipt, recovery may deliver it again.

When you need one confirmation to dispatch the first sample draft, use `/ai-team kickoff Organize API documentation`. The draft shows the recommended team, executors, sample scope, and independent acceptance criteria at the same time. You can state a headcount at the end of the goal, or use `/ai-team kickoff --team docs Organize API documentation` to specify a preset. After confirming, you can view the first tasks and dispatch progress from the board. Later tasks can also continue to be drafted in the same session.

Scripts can call the same command through DSH's authenticated `commands/execute`. For example, after creating a session with the target working directory, send this in that session:

```text
/ai-team kickoff --json {"goal":"Organize API documentation","team":"docs","members":5}
```

Only `goal` is required. `team` specifies a preset, `members` checks the headcount, and `workingDir` can pass the current session's absolute directory. On success, parse the JSON in `result.text` and check `members` and `firstTask` in the preview. Then send `/ai-team confirm <draftId>` in the same session; a successful receipt contains `projectId` and `taskId`. Retrying confirmation during the same host run returns the same receipt.

### Adjust the roster from a DSH session

`/ai-team roster` shows the projects and member IDs in the current workspace. When there are multiple projects in the same workspace, choose a project first and use `/ai-team roster <projectId>` to view members. Use `/ai-team talent [keyword]` to view talent IDs.

You can use `/ai-team adjust` to describe several adjustments to the same project in one sentence. When there are multiple projects in the same workspace, prefix the sentence with the project ID. Members or talents with the same name are listed with IDs to choose from.

```text
/ai-team adjust Add a copywriter to the team.
/ai-team adjust Change Jiaoshu's role to Documentation Coordinator.
/ai-team adjust Remove Mohen from the team.
/ai-team adjust Add a copywriter to the team; change Jiaoshu's role to Documentation Coordinator; have Mohen hand off their tasks to Jiaoshu before leaving.
```

```text
/ai-team add <projectId> <talentId>
/ai-team set-role <projectId> <memberId> <newRole>
/ai-team leave <projectId> <memberId> [successorId]
```

Change commands show a draft first; write it with the confirmation command in the same session. When there are unfinished tasks, you must specify a successor within the project who will stay. Multiple adjustments share one ledger record; confirming re-checks members, talents, and original tasks. If there is a conflict or the draft is stale, preview again before confirming.

### Create and assign cards from a DSH session

Use `/ai-team task` to submit a draft of the first batch of tasks. One card per line: `Title | Assignee | Result definition [| Independent QA item]`. The fourth column can hold independent QA items, separated by semicolons. Use the name or ID of a current member as the assignee.

```text
/ai-team task
Organize API examples | Mohen | Provide two request/response pairs | Every field has a source; examples can be checked
Standardize terminology | Jiaoshu | List terms and their original sources
```

When there are multiple projects in the same workspace, state the project ID after `task` or `assign`. Use `/ai-team assign #2 Jiaoshu` to change the assignee of an unclaimed card on the board. Both commands show a draft in the current session, and after confirmation the project's existing rules dispatch it. Projects in the pilot continue in **Pilot workflow**.

### Start with a blueprint

In "New project → Start with a blueprint", fill in the business, monthly goal, the work you keep, weekly time available, and manual effort. The plugin compares candidates' known manual burden and narrows the first release to one real sample and one draft for review. In the preview you can see role prompts, the QA checklist, and seven-day launch steps.

After confirming the blueprint, the project first creates a team lead and a first-sample executor. "Pilot progress" shows the current stage, owner, evidence, and next step. After you submit a real sample and a manual baseline, the PMO dispatches according to the project switch. The lead accepts item by item, with at most two automatic return rounds.

With PMO auto on, the plugin confirms the draft is usable based on the QA checklist and submission evidence. After recording the actual manual time including preparation and review, it confirms the time saving, adds the independent review role from the blueprint, and re-runs with the original sample. With PMO auto off, you can confirm step by step manually. Reversible execution decisions with concrete options can also be answered by the PMO. Missing facts, exceeding the rework limit, publishing, sending, deleting, paying, and permanent changes still require your confirmation.

The project "Overview" computes accepted items, first-pass rate, and median time from claim to acceptance over the last seven days from the ledger. The delivery flow can jump to the corresponding board state, the AI collaboration card opens member profiles, and acceptance evidence opens the original task card.

### Read-only staffing review trial

After setting `staffingReviewMinutes: 180` and `diagLevel: full` in the `ai-team` configuration of the current DSH profile, running ordinary projects are sampled along with the existing inspection cycle, recording once per time window. With PMO auto off, sampling suggestions are only written to the diagnostic log. Pausing a project pauses inspection, and `staffingReviewMinutes: 0` (the default) disables sampling. The `pmo.staffing.review` record in the diagnostic log records `pmoAuto` at sampling time, queues by assigned role, unclaimed and awaiting-acceptance queues, longest and average waits, and each member's submissions, acceptances, and returns within the sampling window. The rework rate is submissions returned in this window divided by submissions in this window; with zero samples it is empty.

The wait time in the awaiting-acceptance queue is counted from the submission in this round. Changing the owner or handing over the original card keeps the original start; resubmitting after rework starts a new wait round.

Consecutive windows count submissions, acceptances, and returns using new ledger entries between `afterSeq` and `headSeq`. `afterSeq` is the ledger watermark of the previous sample. On the first sample, after a restart, or when the window is interrupted, `afterSeq` is `null`, and a new period of records starts by the time range `(since, now]`. Project-level `acceptanceActivity` includes results from departed members and manual handling. Pass counts include manual self-acceptance; the log lists self-acceptance counts separately.

The inspection also records task IDs with no eligible reviewer and the number of running turns for active members. When the host provides `capacityOf`, `host-live` indicates a live slot snapshot of the current agent tree, and `occupiedSlots` and `remainingSlots` record usage and remaining capacity respectively. `host` indicates the capacity receipt for this tree, and `default` indicates the default estimate. The usage and remaining-capacity fields for these two sources are empty. After the host releases a slot, the plugin first fills in the member who has queued longest in this tree. Staffing suggestions note slot shortages at sampling time, and tasks that have had no eligible reviewer for a long time also enter the existing backfill suggestions.

Inspection reuses existing staffing suggestions and cooldown rules and records suggestions that were deferred. Staffing actions are still handled by existing authorization flows. Trial samples and adjustment suggestions can go back to [#116](https://github.com/suifei/dsh-ai-team/issues/116).

### 503 after opening Wenyuan Pavilion

First confirm that the plugin is installed in the profile used by the current entry point. For the desktop app, run `dsh plugin --profile desktop list "@beblank/dsh-ai-team-english" --depth 0` to read back the version. For the web entry point, replace `desktop` with `web` in the command and open the full URL printed by the current web process.

If it still reports 503, check whether an ordinary workspace or settings can open on the same entry point. In the issue, note the operating system, DSH and Wenyuan Pavilion versions, install command, and launch method, and attach the request path without query parameters and `error.code`, or one line of redacted startup log. Before submitting, remove tokens, cookies, and personal paths.

### Background work

Below the project title, click **Background work**. For example, to have the reviewer follow up on a test report every Monday at 10:00, select that member and fill in the local time of the first follow-up, with an interval of `10080` minutes. Leave the interval empty for a one-off follow-up. Cycles use a fixed number of minutes, so actual elapsed time still applies across daylight saving changes.

| Workbench | Who uses it | How the plugin handles it |
| --- | --- | --- |
| Follow-ups | Users can set one-off or recurring follow-ups for members. Members can set one-off follow-ups for themselves with `team followup` | Due items are checked at startup and about once a minute. Multiple cycles missed during downtime are merged into one, and the next occurrence follows the original schedule. "Wake delivered" means the host accepted it; the actual task result is still confirmed by the Task and acceptance records. |
| Project memory | Users maintain instructions and preferences; members save project progress and reference pointers with `remember` | Every plugin activation or member wake-up includes the user's always-on instructions and the names of the latest 12 ordinary memories. Members use `recall` to read the full text. Edits are checked by version; after removal, the member will no longer see that memory on the next read, while historical events remain in the ledger. |
| Notification outbox | Users and leads can queue results that the team needs to know. The lead uses `notify`; use `askHuman` when a user decision is needed | Each project delivers at most 3 notifications to the main conversation per round. Retrying with the same **Record ID** returns the original receipt; it can be canceled while not yet delivered. After a lead leaves, their pending notifications are canceled before delivery. |

Each project stores schedules, memories, and notifications separately. After turning off **PMO auto**, work already scheduled by the user still triggers on time. Turning off **Project run** pauses delivery; resuming immediately checks pending replies, due follow-ups, and the outbox. Work that becomes due while DSH is exiting is left for the next start.

In ordinary projects, after a member asks a question through `askHuman`, a structured answer from the user or PMO returns to the original member who asked. Discussions with existing tasks keep the discussion entry for notification; questions without a linked task receive the answer text. When the same member retries the same set of pending questions, the original inbox item is reused. If the asker, question, options, or suggestion changes, answers are collected separately even when the title is the same.

#### Compact handoff

**Compact handoff** at the top of the project is on by default. On upgrade, existing projects keep their manual setting; projects that were never set adopt the new default. When it is on and a member claims a task with prerequisite dependencies, `team claim` attaches the acceptance conclusions, recorded HEADs, and evidence locations of up to four completed previous cards. Read `team tasks` by card ID for full evidence, and `team thread` to read discussions on demand. After turning it off, the next claim returns to the original handoff method.

This setting only affects later claims in the current project. Members' existing DSH sessions keep their original context. In the project overview, compare each accepted card's input, output, first-review performance, and rework to decide which projects should enable it.

#### Reducing repeated wake-ups and context overhead

- **Look up tasks.** After receiving a wake-up with a `taskId`, members can use the `team` action `tasks` to read that card's acceptance criteria, dependencies, and evidence directly. Projects with more than 20 cards return summaries of active cards by page by default. When there are few cards but the whole page is too long, an index is also returned; read a single card by `taskId` before accepting. For history, use `scope: "all"` and `query`; continue paging with `nextOffset`. The workbench board still shows full data.
- **Follow-ups.** Stalled inspection and escalation for the same card, member, and task version count toward backoff only after successful delivery. The first reminder and first retry keep the original interval; after that the interval doubles each time, up to 4 hours. Timing restarts when task status advances; a member who just received an escalation skips ordinary inspections for one minute. Handoffs between members, independent acceptance, and user messages still deliver by event.
- **Write member profiles.** When saving notes, skills, or working style, the model receives the member ID and a version receipt; use `member` or `recall` to read the profile back. Queued discussion reminders check whether the card is still open before delivery.
- **Read more discussion.** `team thread` shows the latest 20 entries by default. Continue with the returned `nextPage` when you need earlier text, or use `query` to search keywords in this card's messages. Use `headSeq` from the first read as `baseSeq` to search and reply at the same point in time; new messages in the meantime are returned under the existing concurrent reply rules.

#### Comparing delivery before and after optimization

For code tasks, when submitting with `team submit`, you can include `verification` with the evidence. For example `{"base":"full starting commit hash","files":["src/index.js"],"gates":[{"name":"BUILD","result":"PASS"}],"exitCode":0}`. Files and gates can be checked separately. File names are relative to the project repository root; the plugin checks committed, staged, and working-tree files and untracked files that are not ignored. Files changed relative to the base have a fingerprint saved at submission and checked again at acceptance.

Run gates in the project root with DSH's `pwsh` or `bash`, have the same run print results line by line such as `BUILD=PASS` and `TEST=FAIL`, and pass the final exit code back to the outer process. The plugin reads tool output and process exit records from the executor's turn session. The acceptance panel lists inconsistent declarations, and the reviewer can return the card based on them. Known residual failures can be submitted honestly, and the independent reviewer judges against the card. Text-only historical submissions keep the original acceptance flow.

In **Overview → Cost & quality**, switch between **Last 7 days**, **Previous 7 days**, and **All time**, and expand to see details for each accepted task. Uncached input and output tokens are attributed when acceptance passes, counting only finished turns clearly linked to a single card; averages use only tasks with usage records. Missing sessions, multi-card collaboration, and unattributed steps affect coverage. When comparing two periods, also look at the number of accepted tasks, usage coverage, and unattributed steps.

"Project usage this period" sums uncached input and output in finished turns by the time the step occurred, including tasks not yet accepted. Unattributed parts are listed separately for turns with no recognized task ID, turns involving multiple tasks, or IDs that do not match this project. Percentages use the recorded input and output for the current period as denominators. Steps missing usage are counted separately.

First-review wait is measured from a card's first submission to the first pass or return, taking the median for the period in which the first submission occurred. The rework rate is calculated from rounds submitted in that period: rounds returned by the end of the period divided by all submitted rounds, with pending rounds listed separately. If a submission crosses the end of the period before a verdict arrives, it is still counted as pending for that period.

Expanding "Task notices and subsequent actions" shows which card the member was just working on, which card became unblocked, and when the member first called a tool for the target card when a discussion reply, acceptance request, return, or dispatch arrived. Each period lists the latest 20 delivery records. Multiple reminders may correspond to the same call; old receipts and missing sessions show observation gaps.

When a reviewer returns a task, the executor receives this round's comments in the wake-up message. Long comments show the first 320 characters; use the `team` action `tasks` with `taskId` to read the full `lastReview.note`. After resubmission, a change of executor, or entering the next rework round, this reminder is re-checked before delivery.

In the submission summary you can write `current HEAD=<commit hash>`, and the plugin compares it with the Git HEAD of the submission workspace at that time. To check the report body, list `REPORT=relative path` separately in the evidence, or pass `verification.reports`. When creating a card, you can also list `REPORT=relative path` in the QA checklist so every submission round must provide that file. Git-ignored reports are supported, up to 8 files, each no larger than 4 MiB, in UTF-8.

Gate results explicitly written in the body (such as `CLOCK=PASS`) and the exit code are checked against the same DSH run. When citing old results, put them under the "Historical results" heading, then record new results under a same-level heading "This round's measurements". A failed check points out the source, line number, and measured value. After a return, supplying only the report still keeps the previous round's file and gate checks; the executor must re-run the gates. Acceptance also re-checks the report fingerprint.

Submission evidence also supports shorthand. Write `BASE=full commit hash` and `CHANGED=file name` on separate lines, or write `BUILD=PASS` and `EXIT=0` on separate lines, and the plugin checks them automatically. Checking the exit code requires at least one named gate to locate the same run. When creating a card, if an item must reach a specific result, list `GATE BUILD=PASS` or `GATE EXIT=0` separately in the QA checklist. Even if checked off, it cannot pass when the actual result does not match.

#### Why due times, wake-ups, and notifications are stored separately

Anthropic describes a run as a loop of receiving events, loading memory, working within permissions, and saving results. Wenyuan Pavilion keeps the project ledger and member queue and places handoff points on replayable state changes. [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents)

1. **Save two things when a follow-up is due.** The same ledger record writes the identifier for this follow-up and the next due time. Even if the process exits before queuing the member, a restart finds the same pending item. A canceled follow-up is checked again before delivery.
2. **Distinguish host receipt from member completion.** Each due identifier corresponds to one wake-up receipt. If the host has received it but the plugin crashes before writing the receipt, recovery may wake the member again. Given the same identifier, the member can check for an existing result before continuing.
3. **Control context and permissions.** Users can store up to 8 always-on instructions, each 500 characters. Profiles and work progress are read on demand; members can update the progress they wrote, and users edit always-on instructions. Follow-ups reuse the permissions of the current project and member.
4. **Make outbox receipts and messages effective together.** A main-conversation event with a notification identifier generates both the message and the delivery receipt. If writing fails, the pending item is kept, and replaying the event presents it only once. Members can use `recall` to query what has been announced; when there is no new result, no notification is needed.

### API overview

```text
GET  /ai-team/api/health
GET  /ai-team/api/bootstrap?project=<id>
GET  /ai-team/api/projects/<id>/board
GET  /ai-team/api/projects/<id>/quadrants
GET  /ai-team/api/projects/<id>/members/<memberId>/history
GET  /ai-team/api/projects/<id>/events      # SSE
POST /ai-team/api/projects/<id>/commands
```

Commands cover `task.create/claim/submit/accept/request_changes/cancel/reopen/delete/reassign`, `member.add/activate/config.update/profile.update/message/leave/rejoin/takeover`, `project.create/activate`, `inbox.ack`, and others.

## Workbench data and drill-down checklist

The workbench centers on the current project. Press **G** then **F** to open quick find, and type a project name, member name, task title, or card number to jump there. Search itself does not send messages. After handling messages across projects or managing members, click the project name at the top left to return to the original view.

Opening or leaving Wenyuan Pavilion keeps the DSH sidebar in its original state. To give the board more room, click DSH's sidebar button to collapse it, and expand it again when you want to return to the original session. In a small window, DSH still shows the navigation drawer according to its own rules.

On macOS, after collapsing the sidebar manually, the Wenyuan Pavilion title and menu avoid the sidebar toggle and new-session button in the top-left corner. They can also be operated separately in full screen; after expanding the sidebar again, the workspace returns to the top.

To trace from one dispatch to the delivery result, follow the diagram below. Click a task number to open the same card; when navigating back along links, the search conditions of the source page are kept.

```mermaid
flowchart LR
  A[+ Assign task] --> B[Dispatch receipt]
  B --> C[Original message and attachments]
  B --> D[Linked task card]
  E[Board and overview metrics] --> F[Filtered task list]
  G[Members and teams] --> F
  F --> D
  D --> H[Source and discussion]
  D --> I[Prerequisites and dependents]
  I --> D
  D --> J[Submissions and evidence]
  D --> K[Review and re-review]
  K --> J
  D --> L[Execution session]
  M[Delivery quality and usage] --> L
  M --> F
```

### From dispatch to task

| Interface | Data you can view | Actions and links |
| --- | --- | --- |
| New project | Goal, working directory, project name, and team | After confirming the directory, use "Create and assign" to send the first request. Only creating the project does not dispatch. If creation succeeds but refresh fails, just read again. |
| Project title area | Current project, working directory, run status, draft marker | The main conversation, board, task center, and overview share "+ Assign task". When paused, missing a directory, or members are unavailable, follow the prompts. |
| Concurrency and queue | Current usage, effective limit, available slots, queued members, acceptance assignments | Click a queued member or card number to see details. Follow the host or set a limit for all projects. Members waiting for run slots and tasks waiting for reviewers are counted separately. |
| Assign task | Goal, acceptance requirements, attachment names, sizes, upload progress, and failure status | Paste, drag in, or select files. Up to 10 per dispatch, each up to 50 MB. Failed items must be removed and reselected. Ctrl / ⌘ + Enter sends; retrying the same dispatch verbatim reuses the receipt. Drafts are isolated by project within the current workbench. |
| While a list is running | Current tasks and drafts of new dispatches | Click "Task details" to follow the existing list. A new dispatch can be kept in the current workbench and sent after the list finishes. To append independent tasks immediately, convert a text-only draft without attachments to "Create manually" and fill in acceptance criteria. If the main conversation already has a draft, that draft is kept first. |
| Dispatch receipt | Message, delivery status, linked card number, title, task status | Click the original message to see the body and attachments. After receiving a task from card creation or explicitly listed in a reply, click the card number for details. "Sent" only means the dispatch has been recorded. |
| Main conversation | Speaker, time, delivery, attachments, quotes, task cards, unread and active members | Enter a profile or conversation from a member; open a task and follow state from a card; unread hints jump to the latest. When the definition of done and QA checklist need to be filled in, you can create a card manually. |
| Goals and Workflow | Completed goals, current tasks, tasks of parallel members, blocking reasons, delivery criteria, flow order | Click a step to open its card. Manual orchestration preview can merge independent steps or split and reorder them. The panel shows the **Running in parallel** count based on tasks actually in progress. |
| Project actions and trial | Workspace, PMO auto, Compact handoff, Background work, Project run, Generate handoff doc, Archive project, trial materials and stages | See notes and change settings from **Project actions**. On wide screens, PMO auto and Project run are shown directly. A trial follows the original stages to find tasks and decisions; an archive keeps a read-only record. |

### Reading the main conversation at different window widths

The main conversation's message area and composer follow the current workspace width. When top space is tight, the project name is shown first, the working directory shrinks first, and action buttons wrap as needed. The full directory can still be viewed in **Project actions**. The kickoff steps of a new project are arranged horizontally in a wide window and shown one by one in a narrow window.

Message bodies display as Markdown. After upgrading, reopen the main conversation, member conversations, or task discussions to read historical messages in their original formatting. Task event history, **Replay**, and the latest replies in the task center also show bold text, lists, tables, and code blocks.

When you need the guide or changelog, click **Website & guide** on the left side of Wenyuan Pavilion. In a narrow window, click **Menu** first. The website opens in the browser.

### Talk directly with members

In **Working now** or **Team management** on the left, click a member's avatar or name, and the workspace shows that member's conversation. You can ask "Which item failed the last acceptance?" or "Turn the last conclusion into a reproducible sample". Press **Enter** to send, **Shift + Enter** for a new line, no @ needed. The first open does not create a session or call a model.

Click **Their tasks** to check assignments and acceptance records, and **Chat** to continue writing. Drafts are separated by project and member and stay within the current workbench. Press **Esc** to go back one level at a time. To widen the conversation area, you can collapse the DSH sidebar manually; the member conversation stays where it was.

Click the pencil next to a member or **Member profile** at the top of the conversation to change the name, responsibilities, and working style, add notes, or switch to **Model** and **Skills**. To just ask a follow-up, click **Direct chat** on the profile page. Operations such as copying a member, resetting a session, and leaving the team are under **Manage**.

When the project is paused, sending proactively can still wake the member, and the project stays paused. **Delivered** means the host has accepted the message. The conversation updates automatically after the member replies; if delivery fails, check the member status and model configuration. Only user messages and public member replies from the currently bound session are shown here; use **Open in DSH** to view tool execution.

When paging backward, earlier messages also display as Markdown. New replies use the same formatting.

After changing the model, if a prompt says the session still uses the old configuration, first click **Open in DSH** to view the old records. After confirming the old session can end, go to **Member profile → Manage → Reset session**. Members without a session yet use the new configuration on their first send.

### How review is divided

After an ordinary task is submitted, it goes to the default independent reviewer first. When that reviewer is busy, it goes to other QAs or reviewers first, and idle colleagues can also review. The lead, the executor, and anyone who has claimed the card will not take this review. Blueprint first-sample trials follow their special review rules. Old cards submitted before the upgrade keep the original assignment rules.

**Waiting for a reviewer** means no one is assigned yet; the plugin fills the position in submission order when a card is submitted, a member frees up, or a member is added. **Members queued** already have work and are waiting to start, be delivered to, or get an available concurrency slot. Click the numbers in **Running** to look back at the matching tasks. Raising the run limit cannot solve a shortage of eligible QAs.

Tasks with a required QA still need independent QA to verify against the original checklist. When a QA is busy and cards are waiting, click "Add one QA reviewer" to formally add a new independent reviewer to the current project. The new member uses the default model, occupies a concurrency slot while working, and model calls are billed by actual usage. When there is no eligible independent QA, the manual acceptance entry is kept. Manual acceptance also checks the checklist item by item.

Ordinary tasks without an eligible reviewer go to "Needs your attention". Tasks marked irreversible must be checked and confirmed by you personally and do not occupy the QA acceptance queue. After a return and resubmission, re-check the checklist against the new version's evidence; checks and confirmations from the previous version do not carry over.

### Task details

| Interface | Data you can view | Actions and links |
| --- | --- | --- |
| Board | Column counts, tasks, blocked, followed, owner and executor, submission evidence | Click a column count to view tasks in the current board scope. Click a member to see assignments; click evidence to see submissions. |
| Task center | Keywords, source scope, All, To do, In progress, To accept, Done, Cancelled, Blocked | Scope, search, and status intersect; blocked is an additional condition. Old tasks with new discussion move forward too. An empty result does not widen the scope; clear filters to restore. |
| Task row | Number, title, source, discussion, prerequisites, dependents, updated time, executor, progress, review, evidence | The title opens details, the time opens the timeline, and progress opens **Replay**. **Discuss**, **Source instruction**, **Review**, and **Evidence** go straight to the corresponding records. When there is only one linked card, you can jump directly; with several, choose from the linked list. |
| Dependencies, task comparison | Levels, executors, waiting relationships, invalid references, selected task and comparison item | Drag, scroll to zoom, or pinch on the same canvas; click **Fit view** for the whole view, or **Locate current task** to return to the working position. Select two cards to compare, and click the previous/next card number to open the original card. |
| Task details and discussion | Owner, executor, reviewer, definition of done, item-by-item checks, status, discussion, quotes | Look up related work from team members. Reply to a record keeps the quote. New changes update records; stale drafts report a conflict. Submission, return, and acceptance still check permissions and versions. |
| Event history and replay | Source, discussion, submission, acceptance or return, evidence, linked tasks, sessions, commands, and time | Replay is view-only. Click an original record to return to the corresponding event. You can open source attachments, delivered files, web pages, or execution sessions. Hashes can be expanded for checking. Local paths that cannot be located show only the original text. |
| Artifacts and review | Evidence count of the latest submission, past submissions, acceptance basis, and re-review results | The checklist counts evidence items in the latest submission; the history tab counts events containing evidence, including source attachments. Acceptance can be traced to the corresponding submission; old records without an explicit reference are marked as inferred. |

### Tracing summaries to their sources

| Interface | Data you can view | Actions and links |
| --- | --- | --- |
| Overview | Delivery over the last seven days, first-round pass rate, median cycle time, items needing attention, counts by status, recent evidence | Click a metric to see the actual sample cards. The first-round pass rate uses samples with review rounds; cycle time uses samples with valid claim and acceptance times. |
| Four quadrants | Categories, totals, previews, pending items | The list uses the host's full task and inbox references by category. Tasks and decisions open separately; preview counts cannot replace the full set. |
| Member collaboration | In hand, delivered, accepted, daily deliveries | Enter the task list by member and date. In hand and delivered go by executor; acceptance goes by reviewer. Dates with no deliveries in the chart have no empty links. |
| Team management | Project members, team presets, cross-project people | The avatar opens a conversation in the workspace, clicking the active task count opens cards, and the pencil opens the profile. Link by the current project's member ID to avoid jumping to the wrong person with the same name. |
| Inbox | Unread, Reviews, Project risks, History | Return from a notification to the corresponding project's question or task, and read the status after handling. Notifications with no linked record keep their body text. |
| Delivery quality | Last 7 days, Previous 7 days, All time, per-card input and output, First review wait, Rework rate, sample coverage, dispatch notifications | Metrics open the corresponding sample cards. Notifications let you check the original focus, goal, and tasks that were unblocked. Historical statistics use the snapshot when entering or manually refreshing. |
| Project usage this period | Project, unattributed and reason, usage after acceptance, cross-card sharing, steps, input, output, cache, and total | Expand rows with a source to see per-session details, click a session to look back, and click a shared card to see participating tasks. Shared steps are counted once, not split. Subitems may overlap and are not added to the total. |
| Additional model usage | Sources over the last seven days, stages, models, usage, cache, duration, and status of the latest 100 records | Select a source to filter recent records, click the time to open the linked session, and view the card when the current project actually has it. Ordinary sessions may not belong to any project. A missing receipt shows "—". |
| Talents, skills, prompts, and models | Talent details, team presets, avatars, responsibilities, skill lists, models and reasoning effort, prompts | View and edit from the corresponding catalog or profile page. Settings and unapplied presets have no project task attribution. |
| DSH session composer | Drafts, candidate suggestions, reasons, Session review, team board entry | Tab or the icon fills in the draft; manual input and the queue take priority. Ordinary sessions form suggestions based on actual tools, directories, and read/write constraints; the default local mode does not automatically call the suggestion model. |

### Linking rules and boundaries

- Projects and tasks use stable identifiers. Dispatch uses `originRefs` or `parentEventId` and `taskIds` in an explicit reply. Matching names, similar titles, and close times cannot replace references.
- The list is ordered by the latest of task creation, change, and last discussion, with ties broken by creation time and number. Discussion does not rewrite acceptance time. After task activity refreshes, dynamic filtering is recalculated.
- Within a plan, the lead declares prerequisites with `after`; numbers start from 1 across goals. `[]` means it can start independently; `[1,2]` means both items must pass. When omitted, it waits for all previous branches to converge, compatible with old serial plans. Steps assigned to the same executor or with intersecting declared write scopes get an added ordering relationship. Undeclared writes cannot be inferred by scheduling, and the working directory is still shared.
- Data that was deleted, has no source, or has no valid sample keeps usable text or an empty state. The workbench does not re-run tasks or create new sessions to view history. A session starts only when the first message is sent to a member who does not have one yet.

To check the implementation, see [the interface](./client.js), [task and overview projections](./lib/host/views.js), [task history](./lib/host/task-history.js), [delivery statistics](./lib/host/delivery-quality.js), [direct call records](./lib/host/model-usage.js), and [dispatch](./lib/host/waker.js).

## Skills and SkillOpt

An agent = role + responsibilities + personality + several installed skills (the `skills` array). Each working role (execution / review) in the built-in talents carries a signature skill; the lead relies only on role rules + personality.

- Member profiles can add notes / skills; activation / wake prompts inject a bounded skill catalog;
- The full skill text is loaded by the member's own `skill` tool;
- **Skills are read from four roots in priority order, with lower numbers overriding higher ones**, so "installing a skill" = putting `SKILL.md` in a writable root and adding its name to the member's `skills`:
  - `<cwd>/.dsh/skills` (project, 100, highest)
  - `<cwd>/.agents/skills` (project, 200)
  - `<DSH_HOME>/skills` (user, 400)
  - Built into the plugin (600, **read-only**)
- **Custom agents**: write a `talent.yml` (responsibilities + personality + `skills: [...]`) under `~/.dsh/ai-team/catalog/user/talents/<talent>/`. Skill sources can be ones you wrote, installed from elsewhere, or extracted from an existing talent; a same-name talent overrides the built-in one and can then be added to the team.
- **Two self-evolution chains**: personality grows and consolidates through members' `evolve` / `distill` (writes to the ledger, works out of the box); skills are optimized through the built-in SkillOpt with gated changes to `SKILL.md`. Note that built-in skills are **read-only** inside the package; to evolve one in place, first copy (fork) it to a writable root and then edit it.
- **Microsoft SkillOpt is built in**: 7 `skillopt_*` tools, the Python engine bootstrap, and the `skillopt-sleep` skill ship with the plugin; no separate `dsh-skillopt` installation is needed.

### Contribution guidelines

A proposal can start with where you got stuck and what result you want. Existing versions, reproduction steps, redacted logs, or samples are also welcome. Maintainers give the classification, rationale, next step, and acceptance criteria for implementation in the original Issue. Anyone can add evidence or propose a different judgment.

Issues with complete evidence and acceptance criteria that can be adopted can be started directly by maintainers, with links to the implementation and verification in the original Issue. Community contributors can join the implementation or retest at any time.

| Issue type | Next step |
|---|---|
| Defect | Check the reproduction and expected behavior. Cover the original scenario with a regression test when fixing. |
| Improvement | Explain the blocker in the current flow and the result you hope to improve, and validate with a real use case. |
| Direction proposal | Discuss benefits and costs in the community and agree on one minimal trial round. When authorization or task state changes are involved, also explain who authorizes, how to disable it, and how unfinished tasks are handed over. |
| Usage or environment issue | Provide actionable troubleshooting steps and update the classification based on the results. |

A piece of feedback can be split into multiple verifiable issues and linked to each other. For capabilities that need cross-version work, record expected results, stages, acceptance evidence, and linked Issues in the [public roadmap](https://github.com/suifei/dsh-ai-team/issues/118). When pausing it, write down the reason and the conditions for discussing it again.
