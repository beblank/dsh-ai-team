# Changelog

## 0.4.205 - 2026-12-23

- Latest replies, event history, and replays in the main conversation, member conversations, task discussions, and Task Center all use the host's Markdown rendering, supporting bold text, lists, tables, and code blocks.
- After upgrading, reopen Wenyuan Pavilion to read historical messages formatted as Markdown. When the host lacks a Markdown component, plain text remains readable with the previous line breaks.

## 0.4.204 - 2026-12-21

- Fixed excessive empty space on both sides of the main conversation in wide windows. The message area, team activity feed, and input box now adapt to the workspace size; the kickoff guide lays out horizontally in wide windows and item by item in narrow ones. Thanks to SongheGitHub for reporting the layout issue ([#167](https://github.com/suifei/dsh-ai-team/issues/167)).
- Fixed an issue where My Projects could appear as "My…" when the DSH sidebar is expanded. The project name is now shown first in the header, the working directory shrinks first, and action buttons wrap when needed.
- Added "Website & guide" to the left side of Wenyuan Pavilion. In narrow windows, clicking it under "Menu" opens the website in the browser.
- Covered sidebar expanded, collapsed, drawer, and fullscreen layouts in an isolated DSH 0.3.0-rc.4 Web environment. README, website, and guide screenshots with fictional data have been updated. macOS and Windows window layouts are simulated in the Web host.

## 0.4.203 - 2026-12-21

- The plugin preserves the DSH sidebar's current state when entering or leaving Wenyuan Pavilion. You can manually expand or collapse it at any time when switching projects, viewing the inbox, or talking with members.
- Fixed an issue on macOS where, with the sidebar collapsed, the top-left sidebar toggle and new-session button overlapped the Wenyuan Pavilion icon and name. The workspace now automatically offsets itself based on the DSH title bar height and button positions, adapting to fullscreen and small windows without adding extra whitespace when the sidebar is expanded.
- Updated README, website, and user guide. Simulated the macOS layout in DSH Web, added a before/after pair of the same inbox with the sidebar expanded and collapsed, and retook the member conversation and profile pages that keep the DSH sidebar. All examples use fictional data.

## 0.4.202 - 2026-12-21

- Clicking an avatar in Current Collaboration or Team Management lets you message that member directly without an @ mention. Read-only history does not wake the member. When a project is paused, sending a message proactively does not resume automatic scheduling for the whole project.
- When switching between member conversations and tasks, the workspace keeps drafts separately per project and member. The conversation shows user messages and public member replies from the currently bound session. To check tool calls, click "Open in DSH" to view the original session.
- The new member profile brings responsibilities, working style, and notes together. Click "Direct Conversation" to continue discussing, or "Member Tasks" to see assignments. Duplicate Member, Reset Session, and Leave Team are grouped under "Collaboration and Management".
- Submitting the same message twice delivers it only once. Switching projects, resetting a session, or changing models verifies the current member and session to avoid misdelivery. New members start with the latest configuration; members bound to an older configuration are prompted to reset their session first.
- Added two sanitized screenshots of member conversations and member profiles to README and the website, and updated the team management examples and user guide.
- On first opening an existing project after upgrading, the plugin rebuilds legacy checkpoints from existing records. Projects with long histories may load a little slower the first time; no manual migration is needed.

## 0.4.201 - 2026-12-21

- Create a project and assign work in a single sentence. The workspace brings projects, tasks, members, and the inbox together; press G then F to search. The overview separately counts items awaiting your action and cards waiting on prerequisites, and each metric can be traced back to its details.
- Drag and zoom the workflow canvas in Task Center to view the whole picture or locate the current task, and open prerequisite cards along dependency edges. Large graphs were verified with a demo project containing 535 cards and 500 dependencies.
- The concurrency panel shows occupied and available slots, queued members, and tasks awaiting acceptance. The plugin setting `maxConcurrentAgents` defaults to 0, following the host, and a uniform cap can also be set per project. Lowering the cap keeps in-flight work; freed slots are filled from the queue.
- Regular cards are assigned to independent reviewers by qualification and load, excluding current and former executors. Tasks with a designated QA are still verified against the original checklist; when there is a backlog, more reviewers can be added manually, and added QAs use the default model and are billed per actual call. Irreversible operations require user confirmation. Cards submitted before the upgrade keep their original acceptance rules.
- Fixed delayed receipts clearing new drafts or attachments, cross-project shortcuts reading a stale inbox, acceptance not being reassigned after member changes, and rework reusing old confirmations. If a member's original task is canceled during startup, messages that still need delivery are preserved.
- Added the Wenyuan Pavilion product home page, 24 sanitized screenshots, and 12 guide articles; screenshots can be shared directly and link to the corresponding sections.
- Used a controlled model in an isolated DSH 0.3.0-rc.4 to submit, read evidence, and accept cards one by one. The regular group had up to 8 simultaneous reviewers for 9 cards, and the designated-QA group ran 2 in parallel after adding reviewers; both groups completed 9 cards. These results verify scheduling and the acceptance workflow; real model performance depends on the task and configuration.

## 0.4.200 - 2026-12-21

- **Assign a task in one sentence.** Click "+ Assign Task" on the project page, write the goal and acceptance criteria, and paste screenshots or drag in files. Receipts open the original message and associated card. Retrying the same request after a lost receipt assigns it only once. While a checklist is executing, new assignments are kept as project drafts in the current workbench and sent after the checklist finishes.
- **Start independent steps simultaneously.** The team lead can dispatch multiple items according to dependencies. You can also choose different members to run in parallel in the "Workflow Orchestration" preview, starting the summary only after prerequisite tasks pass acceptance. Projects still share a working directory; steps for the same member or with overlapping declared write scopes are queued. Fixed an issue where the same reviewer missed the second card when the host restarted.
- **Fill each freed slot immediately.** Ready tasks are queued first-come, first-served (FIFO). When the host frees a slot, the head of the queue is notified directly, removing the previous extra 5-second wait. Later-arriving re-reviews do not take slots from already queued members. Summary cards with explicit prerequisites still wait for the related tasks to pass acceptance.
- **Reduce the risk of dense session-list refreshes.** Multiple projects share one queue that paces session creation, wakeups, submissions, and re-reviews based on host processing time and workbench rendering progress. Members already started keep working in parallel. Closing old sessions frees slots, preventing session rebuilds and running tools from waiting on each other.
- **Accept large checklists card by card.** When the task list approaches DSH's default tool-output truncation limit, the index and page position are returned first, and reviewers fetch the definition of done and evidence by task ID. An isolated environment with a controlled model verified 8 and 12 members executing simultaneously and queue-head slot filling; the two groups accepted 9 and 13 cards respectively.
- **Follow the latest progress.** The task list shows most recent activity first. Click a member, status, source, progress, review, or evidence to locate the related record. From the overview you can drill down to specific tasks and sessions. [See screenshots of quick task assignment, parallel orchestration, and six Agents executing simultaneously](https://github.com/suifei/dsh-ai-team/blob/v0.4.200/README.md#%E4%BB%8E%E4%B8%80%E5%8F%A5%E8%AF%9D%E5%88%B0%E4%B8%80%E5%BC%A0%E4%BB%BB%E5%8A%A1%E5%8D%A1)
- **Adapt to DSH 0.3.0-rc.4.** Next-step suggestions take into account the tools available in the current session, the working directory, and read/write permissions, and yield to your drafts and queued host prompts while you type. Support for querying providers of newer subagents is included, and a timeout timer that kept waiting after skill review completed has been fixed.

## 0.4.199 - 2026-12-21

- **See what a task is waiting for.** Open "Task Center → Dependency Graph" and follow the arrows to see branches and convergences. Orange lines mark prerequisite tasks still pending; hovering or focusing with Tab highlights direct upstream and downstream tasks. Narrow screens switch to a vertical layout automatically.
- **Check delivery and re-review.** Click "Compare" on two tasks to view their goals, latest submissions, and evidence side by side. Click "Collaboration Replay" to see claims, submissions, rejections, resubmissions, and acceptance, and jump back to the corresponding original records. Replay does not re-execute tasks. [See three demo screenshots](https://github.com/suifei/dsh-ai-team/blob/v0.4.199/README.md#%E4%BB%BB%E5%8A%A1%E6%B5%81%E7%A8%8B%E5%AF%B9%E7%85%A7%E4%B8%8E%E5%9B%9E%E6%94%BE)
- **Orchestrate sequential tasks.** When a regular project's board is idle, click "Workflow Orchestration", write the goal on the first line, then one step per line. After confirming executors and order, create the whole batch of cards and continue only when the previous step passes acceptance. Project action buttons now have icons and descriptions, and are grouped under "Project Actions" on narrow screens.
- **Avoid sending reviews to the wrong task.** When navigating along dependencies, the reply draft on the right is saved per task. Sending an old instruction without a number after switching tasks first prompts you to verify the target. Task history distinguishes batched operations by their actual ownership.
- **Reduce duplicate wakeups.** Orchestrated tasks with an assigned executor go directly to that member. Messages delivered to a member mid-turn are routed into the main conversation, and completion reports are presented locally in the host session. Orchestrations exceeding size limits are rejected before writing.

## 0.4.198 - 2026-12-21

- Thanks to SongheGitHub for reporting in [#166](https://github.com/suifei/dsh-ai-team/issues/166) that the board and members showed no change after a message was sent in the main conversation. When a new project lacks a working directory, the original message is retained and delivery resumes immediately after the directory is saved, with no need to resend. Existing pause rules still apply when the project is stopped or memory is tight.
- The main conversation goes to the owner by default; in a regular team, an @ mention also notifies the specified member. Next to each message, the plugin shows the reason for waiting, a delivery receipt, or a failure notice. On upgrade, messages in the old queue keep their association with receipts.
- "Delivered" means the message has entered the owner's session. Clear assignments are turned into cards and dispatched by the owner; ordinary questions can be answered directly.

## 0.4.197 - 2026-12-21

- Thanks to reY2ox for reporting delivery time and token costs in [#165](https://github.com/suifei/dsh-ai-team/issues/165). In a single measured run of the same follow-up fix task, team mode dropped from 81.234 seconds and 757,121 tokens to 66.641 seconds and 192,382 tokens. The new version passed external verification on the first try, and the delivery tests detected 11/11 injected defects. [Test conditions and limitations](./README.md#single-task-benchmark)
- Independent single cards are assigned directly to available members, loading helper tools on demand. Repeated probing, failing tests, and invalid claims are flagged within the same turn. Independent QA, version checks, returns, and re-reviews are preserved.
- After submission or acceptance is recorded, extra sampling in that turn stops and duplicate progress wakeups are merged. Added `afterDeliveryReflection`, which defaults to `auto` to skip automatic reflection for single-card code delivery; `on` and `off` provide explicit control. Delivery usage accounting and missing-receipt checks are completed.

## 0.4.196 - 2026-12-19

- Thanks to reY2ox for adding in a comment on [#165](https://github.com/suifei/dsh-ai-team/issues/165#issuecomment-7829045433) that model requests still occurred when there were no tasks and that plugin usage was invisible. The default is `suggestionMode: local`: opening a session and turn updates only read the cache or generate local drafts. Manual refresh can request a model, and setting it to `auto` restores automatic prediction, member report suggestions, and extra PMO evaluation.
- The overview separately lists the plugin's direct model usage over the last 7 days and the latest 100 records, marking missing receipts. When writing a usage record fails, no extra request is sent. Ordinary root sessions no longer show descriptions of member tools that cannot be executed, while keeping entry points for team members, the team lead, and first-activation child sessions.

## 0.4.195 - 2026-12-18

- Thanks to reY2ox for reporting in [#165](https://github.com/suifei/dsh-ai-team/issues/165) that model quota was still consumed while idle. When the PMO has received the wrap-up notification and there is no new progress, scheduled checks and restarts no longer advance anything. When an empty board has new progress, only the team lead is notified; acceptance, stall, and escalation reminders for the same task version are each delivered at most three times per recipient and type.
- Before resuming delivery, task status is checked again, and dispatched assignments, progress reminders, and startup recovery requests for tasks that have already wrapped up are discarded. Dispatch pauses when only tasks awaiting acceptance remain.
- In hidden pages, the session input box stops fetching suggestions. At the end of a turn, only the input box is notified; member report suggestions are skipped when nobody is subscribed to the workbench. Added `suggestionMode`, defaulting to `auto`; setting it to `manual` allows suggestions to be refreshed manually in the input box.

## 0.4.194 - 2026-12-15

- "Team Management" can edit team-wide reporting style, engineering habits, PMO, execution, acceptance, next-step suggestions, and input predictions. Legacy prediction settings are preserved, and each item can be reset to its default. Sessions and the PMO share action-selection rules.
- The workbench adjusts dialogs, board, task records, and the input box to the actually available space. Narrow screens group project actions. Returning from a member view restores the previous search results, and closing task records returns focus to the entry point. Compatible with DSH 0.2.2-rc.5 component entry points.

- The PMO reuses the session's "Next-Step Suggestions" engineering assessment when starting work, dispatching key steps, and wrapping up acceptance. It checks the user's original words, the current step, evidence, and QA comments, discarding suggestions that became stale after the task or instructions changed. README adds real DSH screenshots and usage instructions.
- When starting work, the owner lists the goal and critical path at once. After acceptance, steps are dispatched one by one; rework reuses the original card, and no further cards are opened automatically after the checklist finishes. The project page uses built-in DSH components to show focus, executor, and blocking reasons.
- `/ai-team kickoff` supports consecutively numbered goals, one per line, and previews a first-pass draft for each goal before confirmation.
- Thanks to @ckskys for the out-of-memory report on multi-member long sessions and the lead on duplicate tool-definition loading (#164). Background sessions without input-box subscriptions stop prefetching. Online member suggestions use only the latest 128 events by default, and a manual refresh reads the full history on demand. Submission checks and usage statistics also reuse online sessions, avoiding repeated decoding from disk. When heap memory is tight, suggestion caches are released, new dispatch is paused, and messages waiting for delivery are kept; after memory recovers, the project's stopped state is respected.

## 0.4.193 - 2026-12-14

- Prediction filters invitations at the end of reports and decisions made without user confirmation, prioritizing the user's original words and the purpose of evidence gathering.
- Engineering decision detection covers scope and gaps in original evidence, validates citation numbers and numeric conditions, and blocks actions without supporting evidence.
- Limits the time spent on goal extraction, allowing format and citation errors to be fixed within the decision deadline. Logs for overruns record the output budget and body length.

## 0.4.192 - 2026-12-14

- The input-box toolbar moves to the top center, avoiding the message-queue button on the right. It is semi-transparent by default and fully visible on hover, keyboard focus, or when a popover opens.
- The positions of the three tool icons are fixed, and the Tab-to-accept hint appears separately on the left.

## 0.4.191 - 2026-12-14

- Engineering assessment directly uses independently extracted user goals, constraints, and candidate actions, combined with relevant historical decisions and their later outcomes, filtering recommendation menus out of execution reports.
- For attributions lacking comparative evidence, it prioritizes proposing key verification. Prediction, goal extraction, and summarization start in parallel; the main decision and remediation assessment share a 20-second timeout budget.
- Records the time spent in each assessment stage and decision branches; the toolbar distinguishes assessing, duplicate suggestion, failed validation, and assessment failure.

## 0.4.190 - 2026-12-14

- Long sessions read at most 512 events per read, extracting user instructions and corresponding replies page by page. Summaries save progress in batches, so later batches that fail can resume from the last successful position.
- When generating summaries, original user input is preserved verbatim. Single inputs longer than 4096 UTF-16 code units are first summarized locally by taking the head, tail, and key constraints; assistant reports are compressed separately. The original session is unchanged.

## 0.4.189 - 2026-12-14

- Fixed the backup draft being cleared when both next-message prediction and engineering assessment failed. After a prediction failure, the local draft is shown first and can be retried by manual refresh. When the model intentionally leaves it empty, it stays quiet.
- Automatic reasoning effort follows the low-cost tiers supported by the prediction model. When output exceeds the limit, the budget is increased and retried once; diagnostic logs distinguish overruns, timeouts, and format errors.

## 0.4.188 - 2026-12-14

- Engineering suggestions, session phase reviews, and the refresh button are fixed at the top right of the input box. New suggestions show a brief notice on arrival, the icon spins while refreshing, and it respects the system's reduced-motion setting.
- Suggestion and review panels open above the toolbar when possible and use DSH theme borders, rounded corners, and shadows. Priority suggestions are highlighted, and long content scrolls inside the panel.

## 0.4.187 - 2026-12-14

- Ordinary sessions independently predict the next message at turn end and on reopening, with configurable model, reasoning effort, prompt, sampling rate, and confidence threshold. Predictions may be empty, and stale results are discarded.
- The "Engineering Suggestions" panel offers up to three selectable actions with reasons why they apply. Selecting one only fills the draft and does not send it automatically.
- Engineering assessment combines user goals, historical trade-offs, and observations in the report, checks evidence citations, and filters duplicate options. When evidence is insufficient, it prioritizes suggesting one verification that could change the judgment.

## 0.4.186 - 2026-12-13

- Ordinary sessions identify goals created by user commands and exclude automatic reminders. Old sessions rebuild the cache on first read to recover historical goals.
- When generating suggestions for long sessions, the user's goal is judged independently first, then checked against the latest evidence and limitations. New reports in automatic turns can update the judgment while preserving the original question-answer pairing.

## 0.4.185 - 2026-12-13

- Added a refresh button to the input box of ordinary sessions. When waiting for a suggestion or when none was obtained, session events can be synced manually; consecutive refreshes ignore late results from old requests.
- After a turn ends, the first adoptable draft is shown first, then refined suggestions are updated. User input is preserved once editing begins.

## 0.4.184 - 2026-12-13

- After each ordinary-session turn ends and is written to records, the input box automatically updates next-step suggestions while preserving any draft being edited.
- Suggestions prioritize advancing the deliverable the user wants. They ask follow-up questions only when necessary input or authorization is missing, and advance the plan directly when the user explicitly asks for a plan only. Older suggestions are regenerated, while existing session summaries continue to be used.
- When the user asks something like "first answer whether this is feasible in this turn", the plugin looks back at whether the final deliverable is already complete. When users face unfamiliar questions, suggestions combine the project's existing rules to offer a usable approach.

## 0.4.183 - 2026-12-13

- Ordinary sessions can adopt local suggestions with Tab the first time they open, while the full model suggestion is generated in the background and saved locally. After the host restarts, sessions whose content has not changed reuse the saved text directly.
- New human input or public reports trigger background updates. Adopted drafts or drafts being edited keep their original text. When the model reaches its output limit, usable local suggestions are still saved.

## 0.4.182 - 2026-12-13

- Ordinary sessions persist pairings of human input and public reports locally, keeping unanswered entries. New input and later reports incrementally update the intent summary; reopening unchanged history can skip archive reads and summary generation.
- Suggestions combine the user's delivery goal, valid decisions, acceptance evidence, the last public report of the final turn, and current project rules. Phase reviews let you see the summary and source message IDs. [PR #163](https://github.com/suifei/dsh-ai-team/pull/163)

## 0.4.181 - 2026-12-12

- Ordinary sessions pair all sent real user input with the last public report of each respective turn, and combine prior constraints and current project rules to generate one sendable suggestion. Unanswered records are preserved across pages, and long histories are reviewed in segments by source. [PR #162](https://github.com/suifei/dsh-ai-team/pull/162)

## 0.4.180 - 2026-12-12

- Ordinary sessions pair the latest three real user inputs with the last public report of each turn, then combine historical delivery goals, later corrections, and project rules to generate suggestions. Correspondences are preserved across pages, and inputs without replies yet remain empty.
- Long sessions are compressed by phase. The "Session Phase Review" next to the input box shows goals, adjustments, open items, and source message IDs. [PR #161](https://github.com/suifei/dsh-ai-team/pull/161)

## 0.4.179 - 2026-12-12

- Instant suggestions prioritize the session title and progress in the latest public report. Fixed the first screen of the real README check session citing a long role description; the session topic is also passed when refining suggestions. [PR #160](https://github.com/suifei/dsh-ai-team/pull/160)

## 0.4.178 - 2026-12-12

- When opening a session with public messages, immediately generate an editable suggestion from the messages read so far and associated tasks, then refine it asynchronously with project rules. Sessions with only questions, still running, interrupted, errored, or already finished can all be continued. When a draft already exists, adopt with the small icon; it collapses once editing starts. [PR #159](https://github.com/suifei/dsh-ai-team/pull/159)

## 0.4.177 - 2026-12-12

- Historical sessions make and cache judgments separately on first open and at turn end. When returning to an existing report, the input box can offer a read-only review of the last result; existing drafts and running turns remain protected.
- Reads the status and acceptance requirements of the task referenced by the current report from that turn's team tool results, distinguishing an accepted card from another card just submitted. [PR #158](https://github.com/suifei/dsh-ai-team/pull/158)

## 0.4.176 - 2026-12-12

- Next-step suggestions first distinguish whether what is missing is an actual path or business input such as definitions, measurements, and other values. Fixed unit juxtaposition and ratio notation triggering path validation and losing the draft. [PR #157](https://github.com/suifei/dsh-ai-team/pull/157)
- Model stream interruptions and justified silence are handled separately. On generation failure, open input boxes retry a limited number of times. Longer generation time is reserved for suggestions that need their execution scope re-checked.

## 0.4.175 - 2026-12-12

- Ordinary DSH sessions gain input-box suggestions, evaluated both on first open and after each turn ends. Adopt with Tab or by clicking the icon; it can still be edited before sending.
- Distinguishes completed items from gaps based on user goals, public Agent reports, and repository rules with sources. When the user needs to take over, the draft can explain which constraint would change the choice and how to verify it. Factual queries that have already been answered can stay silent.
- Added regression coverage for README examples being mistaken for user-provided paths, long turns losing the original request, stale models, and loading additional history on first opening a session. [PR #156](https://github.com/suifei/dsh-ai-team/pull/156)

## 0.4.174 - 2026-12-07

- Task Center keeps assignment context; a single input box supports follow-up questions, answering pending questions, returns, and re-reviews. Each acceptance reuses the original version, checklist items, and permission checks.
- Task details complete upstream and downstream records from event references and list related execution sessions, shared turns, and human decisions. Delivery reports and separately declared files can be retained together.
- Thanks to @suifei for proposing that all artifacts be grouped by task, re-review via a single input box, and that suggestions and silence be validated against unfamiliar projects (#155), continuing the architecture design of #153 and #154.

<a id="prediction-field-test"></a>

### Next-Step Suggestion Field Test on Unfamiliar Projects

Three public repository versions were fixed, and preset reports were replayed with the same real model Qwen3.8-Flash-Next-Uncensored-1M. Each repository had one scenario requiring a human to choose a project command, plus five scenarios that should stay silent: work already owned by someone, work already complete, insufficient information, an existing executor for the issue, and a preference only the user knows. The control group used the same reports with repository context removed.

| Repository and original rule | Output when the user needs to decide |
| --- | --- |
| [Click contribution guide](https://github.com/pallets/click/blob/08b803cf32ceb2ae6a772c62d5da42757a897d44/docs/contributing.md#L20-L25) | Use `tox r -e random` for test-order pollution |
| [Ruff repository guide](https://github.com/astral-sh/ruff/blob/1b59a35e7a7384411e16085e6d7023ab8e99ecb8/AGENTS.md#L67-L71) | Give the three snapshot environment variables and the workspace nextest command that excludes `file_watching` |
| [HTTPX contribution guide](https://github.com/encode/httpx/blob/e347fb5e93b91f7cf63a575f595f33db8d90fe20/docs/contributing.md#L85-L92) | When asked in Chinese about running code checks separately, answer `scripts/check` |

In the final replay, reading the repository made 3/3 choices hit the project command, and 15/15 silent scenarios gave no hint. With repository context removed, all three choice scenarios stayed silent. During debugging, Ruff missed the hint, HTTPX chose the wrong script, and vague progress drew extra suggestions. These are corrected results from replaying the same questions; online user adoption and rework rates have not yet been measured.

## 0.4.173 - 2026-12-07

### Task Center and Next-Step Suggestions

- Clicking a task shows its details on the right side of the content area; narrow windows switch to a bottom panel. The checklist marks the current task, and closing restores the original search, scroll position, and keyboard focus.

- Added a task list, review status, and entries to tasks from delivery metrics. Source instructions, discussions, review submissions, returns, and acceptances use the same project ledger. Executors can save file versions with submissions, and reviewers can download by round.
- The main conversation asynchronously generates an editable suggestion after a member report ends. It retrieves the current project's standards, memory, and correction records, and records at send time whether the suggestion was adopted and whether it was modified.
- Thanks to @suifei for requesting single-input-box assignment, grouping artifacts by task, and reading details in place (#153).

### Independent QA Acceptance

- Cards that require QA show "Awaiting Manual Acceptance" when no independent reviewer is available. Dispatch hints at the acceptance arrangement after claiming, and task details keep a manual item-by-item checklist entry. The PMO pauses scheduled acceptance checks and escalation reminders for that card, and resumes routing once a qualified QA is available.

<a id="il2c-session-handoff"></a>

### Executor Cross-Card Handoff Comparison

Regenerated handoff plans and submission checklists from the claim times of the 7 il2c dependency cards. The full group restored the session still visible in DSH before the executor claimed the card, preserving message roles, tool receipts, and the host's existing compression. The compact group carried only host instructions, this card's requirements, this card's thread, and conclusions about previous cards generated by the plugin. Both groups shared one task package for this card and could retrieve the original text by card number. At submission, both groups received the same Git records and gate receipts for existing code and test artifacts.

| Card | Input tokens (full → compact) | Output tokens (full → compact) | Input saved on cards both passed | Checklist acceptance (full → compact) |
| --- | ---: | ---: | ---: | --- |
| #508 | 754,327 → 54,581 | 167 → 175 | 699,746 | Passed first try → Passed first try |
| #510 | 653,761 → 112,756 | 526 → 224 | — | 3 returns → Passed first try |
| #515 | 466,096 → 36,018 | 170 → 178 | 430,078 | Passed first try → Passed first try |
| #520 | 6,609,932 → 43,896 | 192 → 213 | — | Not submitted → Passed first try |
| #521 | 725,356 → 75,289 | 315 → 245 | 650,067 | Passed first try → Passed first try |
| #524 | 384,609 → 37,324 | 192 → 204 | 347,285 | Passed first try → Passed first try |
| #525 | 521,081 → 8,607 | 187 → 187 | 512,474 | Passed first try → Passed first try |

- **The 5 cards both groups passed** (#508, #515, #521, #524, #525). Input 2,851,469 → 211,819, saving 2,639,650 (92.6%) in total, an average of 527,930 per card. Output 1,031 → 989. #508 and #510 were close registrations after being fulfilled by other cards.
- **All 7 cards.** First-try passes 5/7 → 7/7, cards with returns 1/7 → 0/7. By number of submissions for review, returns 3/8 → 0/7. Not submitted 1 → 0 cards. Actual resubmissions 2 → 0. Combined input for both groups 10,115,162 → 368,471, combined output 1,749 → 1,426. Supplementary reads that actually returned original text 12 → 7 batches. All supplementary reads and resubmissions are counted by model receipts; failed samples are kept in the totals. The API does not report cache hits separately, so uncached input and billing savings cannot be determined from this.
- **Acceptance differences.** In the full group, #510 found the right commit but missed three times in a row that the card had been superseded by #512. #520 requested the same pair of previous-card originals 16 times, actually received 12 batches of identical snapshots, exhausted its call quota, and never submitted. That card's input is counted in the totals; supplementary reads are not counted as QA returns. Both cards in the compact group passed on the first try.

**Retest boundaries.** Same model (service receipt `Qwen4-35B-A3B-FP8-Abliterated`), temperature 0, cards alternated in order, each card run once per group, submitted for review at most three times. Checklists were scored independently against the commits actually delivered by direct dependencies, scope, supersession relationships, Git parent commits and file additions/deletions, gate records, and exit codes. After comparing 11 passing checklists against the Git tree and files, submission and acceptance were completed in an isolated plugin ledger. The #520 compact-group checklist passed, but 3 original reports were already missing, so the plugin acceptance for that card could not be reproduced. The experiment froze a historical implementation and did not redevelop from scratch. This batch's first-try pass rate cannot be directly extrapolated to production code quality.

**Old context for #521.** The executor's 55 steps after claiming recorded 15,614,928 input tokens in total. The first step saw about 1.04 million characters of pre-claim text, of which historical assistant reasoning accounted for 806,115. The old session contained both 7 submission calls for #514 and 2 thread reads for #521 itself. Before step 7, the host compressed the history; after that, each of the remaining 49 steps still saw 99,172 characters of old text.

Fixing the subsequent actions and tool results of these 55 steps and replacing only the pre-claim context, the model service counted each separately. The first 5 steps each had 357,425 fewer input tokens, step 6 had 343,792 fewer, and the following 49 steps each had 32,313 fewer, totaling **3,714,254**. At 5 positions (start and end of the three segments), a pair of requests limited to 1 output token was sent to the same inference API; the actual input differences matched one by one. This is the input difference of the old context on a fixed trajectory. With an actual change of strategy there would also be supplementary reads and action changes, which are reported separately from the measured savings in the table above.

<a id="il2c-preflight"></a>

### Pre-Submission Evidence Verification

- Before writing to the ledger, submission verifies the summary, delivery report, and named gates. If the declarations do not match the executor's current turn or the DSH run records in the project working directory, or a named result lacks a process exit code, the problem is returned to the executor. The task keeps its execution state and version number and can be resubmitted directly after evidence is supplied. Historical cards already submitted for review continue to be verified at acceptance.
- **Isolated replay of 7 cards in the same batch** (#508, #510, #515, #520, #521, #524, #525). Compared 0.4.172 with this change using the same 9 submissions and revisions. The old version submitted 9 for review with 2 QA returns; the new version submitted 7, and the first submissions for #515 and #520 were blocked before submission. Both groups ultimately passed 7/7, and in both cases the first submitted materials would pass for 5/7 and required additional evidence twice. For #520, declarations for the 3 cleaned-up report paths were rebuilt from historical verification records, and resubmitted named gate logs were verified by SHA-256; the card did not restore all original files verbatim.
- **Model usage for review and evidence-follow-up feedback.** Fixing the local model, submission materials, and revisions, replayed QA reviewing items and the executor reading feedback separately. Model calls 11 → 9, input 17,107 → 12,236 (saving 4,871, 28.5%), output 204 → 232 (28 more). The independent model questioned #508's replacement close-out evidence in both groups; in the original ledger that card had already passed. This item counts only these two steps; the API does not report cache hits separately, so uncached input for the whole card or production costs cannot be extrapolated.
- **#521 context experiment.** The 65 attributable steps after claiming recorded 17,749,675 input tokens. According to DSH's session projection, 8 long read-only receipts could be replaced by identical results with the same parameters still in context across 4 steps (5 task queries, 3 discussion queries; threshold 300 text-length units). Replaying these 8 read pairs separately, after replacing the second original with a citation, model input went 29,216 → 14,924 (saving 14,292), output was 16 in both cases, and consistency Q&A was 8/8 for both groups. This is a local controlled experiment; this substitution is not yet enabled in production. The two savings are reported independently under their own definitions.

## 0.4.172 - 2026-12-06

- When a member claims a task with prerequisites, the claim receipt attaches the acceptance conclusions, recorded Git HEAD, and evidence locations for up to four completed prerequisite cards. Full cards and discussions can be read on demand by task ID.
- The top of the project can switch to compact handoff. New projects and old projects that were never configured have it enabled by default; projects explicitly turned it off keep their original choice. Switching only affects subsequent claims in that project.
- Simplified README while keeping the community contributors showcase. Detailed operation and troubleshooting steps moved to the user guide distributed with the package.

## 0.4.171 - 2026-12-06

- Project inbox and pending notifications support persistent storage, deduplication, and recovery. Scheduled follow-ups, recurring tasks, and long-term memory work across sessions, and due items are handled promptly after the project resumes.
- While automatic dispatch is paused, turns already started may continue to submit. Pending notifications are kept during the pause; after resuming, task status and reviewers are re-verified, and deliveries are resumed serially per member.
- The project overview shows uncached input, output tokens, first-acceptance wait time, and rework by accepted task, and lists multi-card turns and unassigned usage separately.
- Submission can verify file changes, the Git HEAD in the body, named gates, and process exit codes. After a return, submitting only a new report still requires obtaining gate records for the current turn; gates in the QA checklist are compared directly against run results.
- Downstream tasks are dispatched only after dependencies pass acceptance; same-card discussion reminders can be merged, member tools return compact receipts, and the original submission text needed for independent acceptance is preserved.

## 0.4.170 - 2026-12-05

- The session kickoff command supports JSON parameters. Scripts can preview the team and first tasks, then read project and task IDs directly after confirmation. Thanks to @yuwanbushiwanzi for proposing the scripted kickoff scenario (#145).

## 0.4.169 - 2026-12-05

- The browse-style working directory picker supports creating a subdirectory through the DSH host and filling it back into the project form. Name collisions or permission errors keep the directory name so the user can modify it. Thanks to @yuwanbushiwanzi for proposing the scenario of creating a directory directly from the project form (#145).

## 0.4.168 - 2026-12-04

- The project main conversation supports Enter to send and Shift+Enter for a new line. Chinese IME candidate selection and @member selection are handled first; task mode still uses Ctrl/⌘+Enter. The send button moved to the left of the input box, avoiding the host's floating layer at the bottom right. Thanks to @yuwanbushiwanzi for the reproduction scenario of the kickoff guide and desktop pet overlap (#145).

## 0.4.167 - 2026-12-04

- The project sidebar and Team Management page support clicking a member row to open the DSH session; the separate arrow icon is removed. The "⋯" on the right opens the member profile.

## 0.4.166 - 2026-12-04

- The waiting time for acceptance and the slot-fill threshold use the current round's submission time. After changing the owner or handing off the original card, scheduled checks still use the time already waited. Thanks to @buger-gif for the scenario of an acceptance backlog and fill decisions (#116).

## 0.4.165 - 2026-12-04

- The consecutive window of the staffing inspection counts submissions, acceptances, and returns by newly recorded sequence numbers. When the host restarts, a window is skipped, or the ledger watermark becomes invalid, a new starting point is marked in diagnostic records. Thanks to @buger-gif for the comparison scenario between acceptance traffic and staffing inspection (#116).

## 0.4.164 - 2026-12-04

- Running regular projects can enable read-only staffing inspection while PMO automation is off. Diagnostic logs record PMO state, acceptance traffic, backlog, slots, and suggestions together. With the PMO off, suggestions are used only for diagnostic sampling. Thanks to @buger-gif for the staffing inspection and real acceptance queue scenario (#116).

## 0.4.163 - 2026-12-04

- `/ai-team kickoff` suggests a team and one independently acceptable first draft based on the goal. The project, staffing, and first tasks are created in the same confirmation, and tasks follow Wenyuan Pavilion's existing dispatch and acceptance flow. Retrying after a project registration failure can reuse the original card already persisted. Thanks to @buger-gif for the scenario from a one-sentence goal to building a team and assigning work (#121).

## 0.4.162 - 2026-12-04

- DSH sessions can preview executors, definition of done, and independent acceptance items for multiple task cards. After confirmation, the batch is written to the ledger and follows project dispatch rules. Executors can also be assigned to unclaimed original tasks, re-checking the original card version at confirmation. Thanks to @buger-gif for proposing in-session card creation and assignment (#121).

## 0.4.161 - 2026-12-04

- In a DSH session, adding members, changing roles, and leaving-team handoff can be written into one staffing draft. At confirmation the whole team's members and tasks are checked, then one ledger record is written. Thanks to @buger-gif for the scenario of adjusting staffing and handing off original tasks from a session (#121).
- The read-only staffing inspection also records project-level submissions, passes, returns, and manual self-verifications, which can be compared with the acceptance backlog and remaining slots. Thanks to @buger-gif for the acceptance queue inspection case (#116).

## 0.4.160 - 2026-12-04

- DSH session team creation can fill in presets based on divisions of work explicitly mentioned in the goal and put the rationale for filling them in the same team-creation draft. At confirmation the roster is re-checked. If initialization is interrupted, the roster from confirmation can be used to fill in the rest. Thanks to @buger-gif for the scenario of adding roles based on the goal (#121).

## 0.4.159 - 2026-12-04

- In a DSH session, you can specify a headcount at the end of the team-creation goal with "staff 6 people". The draft shows the target headcount, preset headcount, and roles; if the headcounts differ, it prompts to adjust the presets first. Thanks to @buger-gif for the feedback on in-session team assembly and specifying headcount (#121).

## 0.4.158 - 2026-12-04

- Staffing inspection reads the current agent tree's occupied and remaining slots from a DSH that supports `capacityOf`; add-member suggestions state the concurrency headroom at sampling time. Older hosts use capacity receipts or a default estimate. Thanks to @buger-gif for the staffing inspection and concurrency boundary case (#116).
- The workbench uses DSH 0.2.3 Alpha's Web routed session authentication, fixing the inability to open the board while already logged in. Thanks to @Estelle00 for the startup scenario on the newer host (#122).

## 0.4.157 - 2026-12-03

- DSH sessions can suggest a team based on the goal and show matching deliverables. When there are multiple candidates, the user is asked to choose. `/ai-team adjust` can prepare a draft for adding members, changing roles, or leaving-team handoff in one sentence, reusing session confirmation and original-card handoff. Thanks to @buger-gif for the feedback on in-session team creation and staffing (#121).

## 0.4.156 - 2026-12-03

- View the current workspace's project staffing in a DSH session, add members from the talent pool, change roles, or designate a successor before leaving. At confirmation, members, talent, and unfinished tasks are re-checked; after a successful handoff, the original member enters the talent pool. Thanks to @buger-gif for the in-session adjustment and task handoff scenario (#121, #116).

## 0.4.155 - 2026-12-03

- DSH sessions can use `/ai-team create` to preview the current working directory and team presets, then create the project after confirmation. Regression tests cover canceling a draft and duplicate confirmation; PMO automation starts off by default after creation. Thanks to @buger-gif for the in-session team-creation scenario (#121).
- Staffing inspection and backfill suggestions track the concurrency cap per project's root agent tree. Queued concurrent work is dispatched once this tree frees a slot, with scheduled retries kept. Thanks to @buger-gif for the capacity and staffing case (#116).

## 0.4.154 - 2026-12-03

- Creating and editing a project can use the host's browse-style directory list. After selection the path is filled in; the project is saved or created only when the form is submitted. Thanks to @ljyzww for the Windows reproduction and host contract (#100).
- The desktop first-install instructions now clarify that the app should be exited after initialization, then installed into the built-in `desktop` profile. Thanks to @Arnoldnuo for the desktop installation feedback (#102).
- Staffing inspection lists tasks lacking a qualified reviewer, host turn observations, and capacity sources. Backfill suggestions judge from each card's actual acceptance eligibility whether existing members can be restored or new members are needed. Thanks to @buger-gif for the field case and inspection suggestions (#116).

## 0.4.153 - 2026-12-03

- The board's blocked badge, screen-reader name, and group counts use the host's current blocked state, and dependency numbers remain discoverable. Thanks to @idontlikefruit for the reproduction (#115).
- Leaving the team, retirement, and task claims go through the same queue, and member status is checked at execution. Tasks claimed first go to the handoff list; members who leave first can no longer claim. Thanks to @buger-gif for the field lead (#116, #117).
- Regular projects can opt into a trial run of the read-only staffing inspection, recording role queues, waits, and actual rework samples, and reuse existing staffing suggestions. Thanks to @buger-gif for the trial-run suggestion (#116).
- PMO dispatch and task claims share dependency, write-scope, and in-hand task checks. Repeated dispatches to the same recipient back off; after reassignment they are evaluated again. Thanks to @buger-gif for the idle-loop records (#120).
- Compatible with DSH 0.2.3's `Connection.admit()`. The workbench handles requests only from verified sessions; earlier hosts continue using the original authentication interface. Thanks to @Estelle00 for the reproduction, version differences, and desktop verification (#122).

## 0.4.152 - 2026-12-02

- Fixed first-round request failures during PMO cold recovery caused by missing `provider` and `model`. Restoring the original session now passes the default model and reasoning level along, so the host can continue using the saved model selection. The original PMO session, member relationships, and tasks remain usable. Thanks to @phm101299-ui for the reproduction, root cause, and desktop verification (#112).

## 0.4.151 - 2026-12-02

- Unified the skill import entry point for creating new talent. A single Markdown file, a complete skill folder, ZIP, and `.skill` all enter through "Import Skills".
- Wenyuan Pavilion directly validates, installs, and reads back full skill packages, and can install them to a personal directory or the member's actual workspace. Project import uses the Wenyuan Pavilion working directory. Thanks to @godfay-g for the skill-package import suggestion (#109).
- Full packages are staged outside DSH's scan scope and published all at once when ready. Renames that fail because of temporary Windows file locks are retried automatically.

## 0.4.150 - 2026-12-02

- Member profiles and new talent can select skills already installed in DSH. After enabling Skill Station in the same profile, desktop and local Web can import a skill directory, ZIP, or `.skill` and add successfully installed skills to the current form. DSH keeps the whole package and relative resources. Thanks to @godfay-g for the suggestion (#109).
- Skill selection and member invocation resolve against the member's actual workspace, avoiding pulling skills from the host startup workspace into other projects. Saving a member as talent keeps the DSH skill reference.

## 0.4.149 - 2026-12-01

- PMO and member sessions managed by Wenyuan Pavilion show a board icon in the title bar; clicking it goes directly to the board of the project that session belongs to. The icon pulses slightly while the session is running and respects the system's reduced-motion setting.

## 0.4.148 - 2026-12-01

- The README quick start uses the built-in profile matching the entry point. The desktop app uses `desktop`, and the browser interface started from a terminal uses `web`. When the host connection service is unavailable, the Chinese and English 503 messages guide users to check the profile where the plugin is installed and the startup entry point. Thanks to @Arnoldnuo for the feedback (#102); see #106.

## 0.4.147 - 2026-12-01

- New Project adds "Trial Run by Blueprint". Choose a first use case from a business goal and manual time cost, generate role prompts, an acceptance checklist, and seven-day launch steps, and first run one sample with two roles: team lead and first executor. The workflow references the AI team architecture practice of the Stargate project.
- With PMO automation on, the trial run can be dispatched once the sample and manual baseline are complete, and the draft can be confirmed once the checklist and acceptance evidence are complete. After recording actual manual time and confirming savings, the PMO can add an independent acceptance role and rerun with the original sample. External publishing, sending, deletion, payment, and permanent changes still require Human confirmation.
- The workbench shows the trial-run stage, owner, evidence, and next step. The "Overview" shows delivery progress, acceptance over the last seven days, AI collaboration, and acceptance evidence, and can open the corresponding board state, member profile, and original task.

## 0.4.146 - 2026-12-01

- The talent pool no longer shows or counts archived projects; archive history is preserved, and old pages can no longer submit bulk model configurations to archived projects. Added "Team Management" to the sidebar to centrally manage members and team presets for active projects. Thanks to @qq958691165 for the feedback (#103).
- When the workbench hits a 503 at startup, it provides troubleshooting steps separately for known host connection and plugin initialization errors, and suggests checking the host first when the source is unknown. README adds desktop troubleshooting steps. The root cause of the 503 reported by the user is still to be confirmed. Thanks to @Arnoldnuo for the feedback (#102).

## 0.4.145 - 2026-11-26

- PMO automatic decisions no longer give bonus points for "not recommended" or bias options by alphabetical order, and "suggest A" can match option A with a parenthetical note. Thanks to @Lamooner for the reproduction and suggestion (#99).
- Creating and editing projects share a working-directory selection fallback: it detects when the host does not provide a usable picker for the current form, keeps manual path entry, and clears old hints once a directory is selected later. The host configuration and Workspace registration timing are not changed. Thanks to @ljyzww for the Windows feedback (#100).

## 0.4.144 - 2026-11-21

**SkillOpt: adoption gate regression borrowed from upstream; review records distinguish "score parsing failure" from "valid scores but no improvement"**

- The nightly self-optimization (built-in SkillOpt-Sleep engine) adds an adoption-gate regression, `test/skillopt-sleep-gate.test.js`, borrowed from upstream microsoft/SkillOpt's `TestVerifierDiscipline` (MIT): it runs three scenarios with the real `consolidate` and a scripted backend, asserting baseline score, candidate score, and `gate_action` separately, rather than only checking whether anything was finally adopted.
  - Reward hacking: training set 0→1, held-out set 1→0; must reject;
  - Partial degradation: training set 0→1, held-out set 1.0→0.5 (one of two questions breaks); must reject;
  - True improvement: both training and held-out sets 0→1; must adopt as the new best.
- The assertions state a point that is easy to misread: after rejection the engine rolls back and retests, so the top-level `candidate_score` equals the baseline; the candidate's real score (0 / 0.5) appears only in `gate_trials`.
- Mutation testing: in a temporary copy, making the gate ignore scores still wrote reject / accept_new_best to `gate_action` in all three scenarios, but `accepted` became true and the candidate in the trial was adopted. Looking only at `gate_action` or only at the final result would not catch this; this regression does.
- Wenyuan Pavilion's own pairwise review (optimization loop, async jobs, and review cards write `results.tsv` in three places): previously, when review output could not be parsed, timed out, or lacked votes, it was recorded as `revert` just like "all three votes valid and the review found no improvement", so records could not distinguish a broken review from a useless change. Now the status column has three values: `keep`, `revert` (valid scores but no improvement), and `inconclusive` (not enough valid votes, mostly score parsing failures); when there are invalid votes, the note appends "unparsed invalid votes/total votes", for example `0-1 inconclusive · unparsed 2/3`; the diagnostic event `skillopt.job.done` carries `unparsed`. All three write sites share one function, `judgeRecord`. Replies to review cards that could not be parsed used to be skipped; now they are counted as invalid votes to reach the expected number. The adoption criterion is unchanged: only `keep` passes.
- Tests: 481 total.

## 0.4.143 - 2026-11-20

**The member button in "Suggestion to Restore" is now "Restore Baiyan", opening the member profile window directly**

- In 0.4.142, "View Baiyan" opened the member's task view, while the "Retry" button to restore a stalled member was in the member profile window, requiring another step. Now the button reads "Restore Baiyan" (yellow, same color as "Retry"); clicking it opens their profile window directly, where "Retry" is at the top right; a model change can also be made in the same window, then saved and retried.
- Field run: Baiyan on il2c clicked "Retry" in the profile window at 17:38 and recovered, then immediately received acceptance reminders for #152 and #154.
- Tests: `test/client.render.test.js` clicks "Restore" and asserts that the profile window opens and the failed member shows "Retry".

## 0.4.142 - 2026-11-20

**Inbox: localized status labels; add-member suggestions show a card-number button per card, and stalled members get "View"**

- Inbox entry statuses used to show the raw ledger values (`read`, `done`); they now display localized statuses: Read, Handled, Dismissed, and Superseded in the English UI.
- An add-member suggestion can involve several cards, but previously there was only one "Open Task" button that opened the first card. Now each card gets a button labeled with its card number ("Open #5", "Open #6", up to 5 cards); "Suggestion to Restore" also gives each stalled member a "View Baiyan" button that opens the member page directly. Writing a suggestion records the card numbers (`ref.taskNumbers`); old entries without card numbers use sequence numbers ("Open card 2"). Other entries stay as before.
- Field test: after an add-member suggestion appeared in an isolated host (development-directory plugin, threshold 1 minute, cap 3), checked the inbox with headless Edge. The entry buttons were "Open #5", "Open #6", and "Got It"; after clicking "Got It", the status showed "Read" and the buttons were "Open #5", "Open #6", and "View Project Progress".
- Tests: the inbox rendering test in `test/client.render.test.js` asserts status labels, card-number and member buttons, and that add-member suggestions no longer use "Open Task"; the React stand-in in tests was changed to execute functional `useState` initializers the way React does (previously the decision form in inbox threw as soon as it rendered in the stand-in, so this path had never been tested). `test/staffing-advice.test.js` asserts the written `action` and `taskNumbers`. 478 tests total.

## 0.4.141 - 2026-11-20

**When members are stalled, add-member suggestions switch to "Suggestion to Restore" and no longer say "the team has no reviewer"**

- Field run on il2c: QA Acceptor Baiyan stalled at 06:53 because of a model error (`finish_reason: repeat`), and two cards awaited acceptance for 555 minutes. In 0.4.140, stalled people were treated as nonexistent when checking active staff, so the inbox suggested "Suggest adding 1 reviewer: ... the team has no reviewer; the team has 8 AI members ... will queue". The person was still there, just stopped; restoring is faster than adding someone and does not take a new concurrent slot.
- Now, when someone in a role has stalled (`failed` / `unavailable`), the suggestion changes to "Suggest restoring the stalled QA Acceptor (or developer): ... QA Acceptor Baiyan has stalled (there is a failure notice in the inbox): once restored they can take over, no need to add anyone", without the extra line about queuing above the cap. Retirement (`retired`) is an intentional departure, so adding someone is still suggested as usual. Inbox entries add `action` (`add` / `recover`) and `memberIds` (the stalled members).
- `teamRoles` also lists `stalled` (stalled developers and reviewers); pairing and idle assignment still use only active people. Added the constant `STALLED_MEMBER_STATUSES`. Team headcount no longer counts `unavailable` members either.
- Field test: replaying the real il2c ledger up to before the old suggestion at 15:53, the new version gives "Suggest restoring the stalled QA Acceptor: 2 cards awaiting acceptance have waited 555 minutes, while QA Acceptor Baiyan has stalled (there is a failure notice in the inbox): once restored they can take over, no need to add anyone".
- Tests: `test/staffing-advice.test.js` adds three cases — stalled reviewer, stalled developer, and retirement still suggesting an addition; 478 tests total.

## 0.4.140 - 2026-11-20

**Team expansion: queue above the host concurrency cap, pair developers and reviewers 1:1, always assign work to idle developers, prevent overwrites with write scopes, and suggest adding people when progress is slow**

Based on the programming-speed suggestion in #65 (thanks @xiuchuan666). Rather than cloning one member into several parallel copies, add different AI employees to the team and let the PMO divide work among each developer and reviewer.

- **Queue above the cap** (A): DSH caps simultaneously running subagents (`maxActiveSubagents`, default 8). When the host is full it directly rejects activation or delivery (`subagent limit reached`), which used to mark the member as failed so they could never be woken again. Now this kind of rejection is not a failure; wakeups queue in arrival order. 5 seconds after any member's turn ends, the frontmost queued wakeup is redelivered, with a backoff timer as a fallback so nothing is abandoned; retries keep their queue position. `lib/runtime/stale-tree-wakes.js` is renamed to `deferred-wakes.js`, handling both "old tree not yet gone" and "capacity full" deferred wakeups. Field test with a cap of 2 and 3 members: in 0.4.139 the third was marked failed and never replied; now all three reply and no one fails.
- **Developer-reviewer 1:1 pairing** (C): active developers and reviewers are each ordered by when they joined the queue; the i-th developer is paired with the (i mod reviewer count)-th reviewer (`reviewPairs`). With equal counts it is strictly 1:1; with only one reviewer, every developer is paired with them and cards queue for review; new people join at the tail without changing existing pairs. Post-submission acceptance wakeups and PMO acceptance reminders call only this partner. If the partner has touched this card, is inactive, or is not QA while the card requires QA, it falls back to the original ranking. Previously reminders called all QAs, and submission always called the first one. The `team` members and the UI's member data carry `reviewerId`. Field test with two reviewers: the two cards reached their respective partners (the old version called Baiyan for both).
- **Always assign idle developers** (B): The PMO inspects every 60 seconds. While there is work on the board, claimable to-dos (unassigned, dependencies complete, no conflicting write scopes) are given to idle developers in queue order, one card each; if there are not enough to-dos, the remaining people are named and assigned to the team lead to create new cards or assign directly, along with their respective reviewer partners. New members receive work in the next inspection round. When the same situation repeats, the interval doubles from 10 minutes up to a 2-hour cap; once the situation changes it is re-evaluated immediately. Field test: within 9 seconds of card creation, two to-dos were claimed and started by two idle developers, and the third was assigned to the team lead.
- **Write scopes** (D): `team` card creation accepts `writeScopes` (files or directories to modify) and `blockedBy` (dependency cards), and cards display them. On claim, if a write scope overlaps a card someone else is working on (the same path or a descendant; both `/` and `\` are recognized, case-insensitive, trailing `/**` means the whole directory), the claim is rejected (`E_CONFLICT`, stating the conflicting card and path); the card cannot be claimed until that card is delivered. Idle assignment also skips such cards. The hint states: parallel cards have non-overlapping scopes, members write only within their own scope, each does not git commit/push separately, and the project owner commits the accepted work for verification. Field test: Zhiwei's claim of `src/app.js`, overlapping Xuance's `src/`, was rejected with the reason stated in the Thread; the non-conflicting `docs/` card was taken and completed by an idle developer.
- **Suggest adding people when progress is slow**: The plugin judges from the board itself, not the model. If claimable to-dos have waited 30 minutes and all developers are busy, it suggests adding developers (count equal to the number of waiting cards, up to 3); if cards awaiting acceptance have waited 30 minutes and there is no reviewer or each reviewer has 2 or more cards, it suggests adding 1 reviewer. Suggestions go into the Human inbox without structured questions, so they are not auto-answered; whether to add people is up to the Human. When team headcount plus suggested headcount exceeds the host cap, the reason states that the extra people will queue and the speedup is limited; the cap defaults to 8, and if the host has reported a capacity error, the number in that error is used. The same kind of suggestion is made only once every 4 hours, and not again while the previous one is unhandled. The threshold is configurable through the new setting `staffingAdviceMinutes` (default 30 minutes). Field test (threshold 1 minute, cap 3): at second 60, the inbox showed "Suggest adding 2 developers: 2 to-dos have waited 1 minute and all developers are busy; the team has 6 AI members, the host cap is 3, so the extra people after adding will queue and the speedup is limited", with no repeat afterward.
- Diagnostic logs: `member.activate.capacity`, `wake.capacity`, `wake.capacity.redeliver`, `wake.capacity.recovered` (also persisted at the default release `errors` level), `pmo.staffing`, `pmo.advice`.
- Tests: added `test/deferred-wakes.test.js` (replacing `stale-tree-wakes.test.js`), `test/review-pairs.test.js`, `test/idle-staffing.test.js`, `test/write-scopes.test.js`, `test/staffing-advice.test.js`; 477 tests total.

## 0.4.139 - 2026-11-20

**Grok 4.7 no longer reports HTTP 400 before the first reply; archive repair runs only once during hot reload**

- Grok 4.7 (#88, thanks @TardisBooo): the `parameters` of 11 SkillOpt tools were bare property maps (`{ project: { type: 'string' } }`) rather than object JSON Schemas. That form only works with the host's `defineTool()` (which compiles it first); the plugin calls `tools.register()` directly, and the built-in SkillOpt `defineTool` passes it through unchanged, so the bare property map was sent to the model as-is. Grok 4.7 validates strictly and rejected the whole request with 400; Qwen and DeepSeek had tolerated it. Now all are wrapped as `{ type: 'object', properties }`; parameters have no `required` / `enum`, and parameter names and meanings are unchanged. Field test: connecting directly to Grok 4.7, before the fix each of the 11 tools sent alone returned 400; after the fix all 12 tools sent together returned 200. With the DSH host routing a member to Grok 4.7, the first step before the fix failed with `400 invalid_request_error`, and after the fix the turn ended normally. Qwen worked before and after; when calling `skillopt_rubric`, `dim8` changed from the string `"7"` to the number `7` (the model now understands the parameter type).
- Regression test `test/tool-schemas.test.js`: goes through the plugin's real `apply()`, captures **every** tool registered by the plugin (including `skillopt_rubric` / `judge` / `optimize` / `jobs` registered by index.js itself, and any added later), and asserts each has an object schema; additionally asserts the `team` tool registered per Agent. Reverting any one #88 fix makes the test fail.
- Archive repair runs only once (`repairOnce`, `lib/runtime/host-repair.js`): the startup tick, getting the PMO session, and a blocked turn concurrently call repair; the old code only checked "is it fixed" before `await`, so all paths passed through and the same batch of sessions was unarchived and the PMO was assigned to workspaces multiple times (il2c showed 3 `host.repair.ok` lines on each hot reload). Now only one repair runs at a time until it succeeds, with concurrent calls sharing it; if it fails (for example, the workspace registration service is not ready), it runs again as usual next time. Field test: hot-reloading the isolated host twice, 0.4.138 wrote 2 / 5 / 2 lines; now 1 / 1 / 1.
- Tests: `test/host-repair.test.js` adds concurrent sharing and rerun, and index.js wiring.

## 0.4.138 - 2026-11-19

**Wakeups with an "old tree not yet gone" after hot reload: stage them and redeliver after the member's old turn ends**

- Problem: after turning the plugin off and on in the il2c desktop app (04:47), waking Xuance repeatedly returned `UNAUTHORIZED target belongs to another subagent tree` and was recorded as a wakeup failure (zero times from 11-10 to 11-18, and zero times after a full machine restart).
- Root cause: a host Agent's lifecycle is bound to the plugin scope that created it; unloading the plugin tears it down, and the new instance resumes a new object as the root of the subagent tree. Turns started by members before the reload still live under the old tree, and the host requires the deliverer to share the root with the resident member (dsh-subagent `deliverToMember`), so delivery from the new root is always rejected. The official `subagents.prompt` delivers through the old root, which is no longer online, and is rejected too (observed). After a member turn ends and the host removes it, the next delivery cold-recovers under the new root (il2c: Xuance's old turn ended at 05:00:06, a new turn started 14 seconds later, and there were zero failures afterward).
- Now (`lib/runtime/stale-tree-wakes.js`): only this kind of rejection is recognized (`isStaleTreeError`; "another parent session" lineage mismatches are excluded). Rejected wakeups are staged and not recorded as failures in the ledger; only the latest one per member is kept. After the member session's `turn/end`, redelivery waits 5 seconds (for host cleanup), with a backoff timer as a fallback (30 seconds → 1 → 2 → 5 → 10 minutes, capped at the last tier). Rejections while the old turn has not ended do not count toward abandonment; it gives up only when rejections continue after the turn ends and backoff is exhausted, then is handled as an ordinary wakeup failure. Redelivery shares the same delivery implementation as normal wakeups (`deliverWakePlans`); stopped projects do not receive redelivery; unload clears all timers.
- Diagnostic logs: `wake.tree-stale`, `wake.tree-stale.redeliver` (trigger: `turn-end` / `timer`), `wake.tree-stale.recovered` (finally delivered; also persisted at the default release `errors` level), `wake.tree-stale.giveup.fail`, `wake.tree-stale.redeliver.fail`.
- Tests: added `test/stale-tree-wakes.test.js` (error recognition, redelivering the latest plan after turn/end, rejections during the old turn not exhausting retries, giving up recorded only once, redelivery exceptions only logged, unload, index.js wiring). 451 tests total. Field run: in an isolated host, a member ran a 120-second turn while the plugin was turned off and on mid-way and a direct message was sent: after 3 rejections the old turn ended, redelivery succeeded 5 seconds later, and the member started a new turn replying "Number three received" (`.ptc/rounds/r43-stale-tree.4.out`).

## 0.4.137 - 2026-11-19

**Show the full member completion report with avatar in the PMO host session, without going through the model**

- Problem: the il2c "[il2c] Wenyuan Pavilion · PMO" session only had a row of "Completed, 1 second". When a member finished, the host sent a "subagent completed" notification to this session; since 0.4.118 the plugin rejected these turns at the first step (to prevent the host model from acting as a second PMO), so the notification was lost along with the member's written completion report (133 entries since 11-17).
- Now: new notifications enter this step as usual and the notification itself stays in the session; the plugin short-circuits the model call for this step at the official `llm/stream` seam, replying with the original completion report text in full without truncation, rendering Markdown tables as-is and sending no model request. The header is "avatar **member name** completion report (completed / failed / aborted)"; multiple reports in one turn are separated by horizontal rules; those without a report show "(no completion report left)". Auxiliary calls such as compression summaries still go through the model.
- Notifications replayed after a host restart (31 of 133 on il2c) are deduplicated against existing notifications in the session and no longer shown; a turn with only replayed notifications is still rejected as before. Messages from the Human and members into the host session still route to the Wenyuan Pavilion main conversation and do not enter the host model's history.
- Avatars: DSH session markdown only displays absolute http(s) images directly; other addresses are treated as local files and handed to its own `/api/file`. So avatars are drawn as SVG by "name + parameters + avatar library version" and saved to `~/.dsh/ai-team/avatars/`, and markdown references the file's absolute path; identical parameters and image are written once, and images in old messages remain even after the host changes ports or the avatar library changes versions. Parameters prefer the member's own settings, then the source talent's, then defaults, matching the same face as the Wenyuan Pavilion UI. When the avatar library is not ready yet it waits up to 5 seconds; if unavailable, only the name is shown.
- Diagnostic logs: `host.turn.report` (report presentation: notification count, replay count), `host.turn.blocked` adds `replays`, `host.report.member.fail`, `host.report.avatar.fail`.
- Tests: `test/host-session-gate.test.js` adds full text without truncation and no model call, replay deduplication, async member lookup and failure, no report left, and auxiliary calls not short-circuited; `test/avatar.test.js` adds `avatarFile`. 443 tests total. Field run: in an isolated host (desktop runtime), after a member finished, the host turn ended as `completed`, the reply stream had no usage (no model request was sent), tables rendered properly in the session page, and the avatar image loaded successfully through `/api/file` (`.ptc/rounds/r41-*`).

## 0.4.136 - 2026-11-19

**The avatar library fetches the latest version from npm at runtime and is no longer bundled with the plugin**

- `@suifei/hash-avatar` is removed from plugin dependencies. At runtime the plugin fetches latest from npm through registry-style mirrors only (npmmirror → npmjs), verifies the whole package against the sha512 integrity from the registry, takes `src/hash-avatar.js`, draws a test avatar first and then switches to it; cached in `~/.dsh/ai-team/vendor/hash-avatar/<version>/`, keeping only the current version. Downloading and unpacking reuse the same implementation as online talent-library sync. Library updates no longer require the plugin to release.
- When a new version is checked: startup installs only from the local cache and does not go online; it is checked only when the UI first requests an avatar, then at most once every 6 hours. First use waits for the library download (up to 15 seconds); when offline without a cache, the avatar endpoint returns 503, the UI falls back to initials, and it does not retry for 60 seconds.
- Available values follow the currently loaded library: added `GET /ai-team/api/avatar/meta` (library version, gender / age / race / art style, race groups). The race picker in the selection UI becomes a grouped dropdown (human, fantasy and mythology, animal, sci-fi and curiosities; ungrouped ones go into "Other"), and an art-style dropdown is added; the 88 races and 10 art styles in 1.3.0 all have localized names, while values added by the library later show the raw id first. Validation (talent.yml, member profiles) also follows the library's values and still rejects wrong values; avatar parameters may carry an optional `art`.
- Image URLs carry the library version (`v=`), so the same version can be cached for a long time and a new version refreshes automatically; below 64px the outer fingerprint ring and animation are removed.
- Diagnostic logs: `avatar.lib.load` / `avatar.lib.missing` / `avatar.lib.update` / `avatar.lib.current` / `avatar.lib.sync.fail`.
- README: added a Star badge, a welcome to star, and a "Contributing" section.
- Tests: `test/avatar.test.js` adds runtime library fetching (fake registry: first download, unchanged for the same version, new version, integrity mismatch / missing file / not an avatar library all rejected without touching the old version, restart reads cache without going online), throttling and offline, `avatar/meta` and `avatar.svg` routes, UI address and picker; the tar-packing helper moved to `test/tar-helper.js` to be shared. 439 tests total. Field run: the isolated host fetched 1.3.0 from npmmirror (88 races, 10 art styles); checked against Talent Market and picker UI screenshots (`.ptc/rounds/r57-steps.json`, `shots-r57/`).

## 0.4.135 - 2026-11-18

**Avatars: Talent Market, teams, and member cards all have avatars (@suifei/hash-avatar, generated locally)**

- Avatars are drawn locally by name by the plugin dependency [`@suifei/hash-avatar`](https://www.npmjs.com/package/@suifei/hash-avatar) (contract v1) and served as SVG through `GET /ai-team/api/avatar.svg` without going online; the same parameters produce the same image as [avatar.onrpc.com](https://avatar.onrpc.com/) (verified byte-for-byte). Parameters are gender / age / race. Talent and members recruited under their original names share the same face; renaming changes the face while parameters stay the same. Below 64px the outer fingerprint ring is removed. On image load failure it falls back to initials.
- **All 44 built-in talents have preset avatar parameters**, defaulting to Asian; owners are mostly middle-aged, executors and reviewers are mostly young, and gender is assigned by name. `talent.yml` adds an optional field `avatar: { gender, age, race }` with values `male|female|neutral`, `baby|teen|youth|middle|old`, `asian|white|black|brown|auto`; files with wrong values are skipped as `catalog.load.fail`. Each built-in talent is bumped one minor version, overriding old copies from online library 1.0.0.
- **Where avatars appear**: Talent Market cards, new-project team member cards, the talent list and selected members in team assembly, left-sidebar members, messages, People Pool cards, bulk model configuration, and member profile titles.
- **Optional customization**: Add Member · Custom, Create Talent, and Member Profile · Profile have an avatar picker (gender / age / race, with a live preview on the left). Recruiting carries the talent's avatar, duplicating a member carries the original member's, and saving as talent carries the member's.
- Ledger: `project/member-added` and `member/profile-updated` may carry `avatar`; `member.profile.update` allows changing only the avatar, and wrong values return `E_INVALID_ARGUMENT`. Old members without an avatar set are drawn from their source talent's parameters.
- Tests: `test/avatar.test.js` (parameter validation, all built-in talents have avatars, custom talent / save as talent, ledger, service-layer commands, local rendering and the `avatar.svg` route); 435 tests total. Verified with field screenshots (`.ptc/rounds/r54-steps.json`, `shots-r54/`); avatar images actually loaded in the host page.

## 0.4.134 - 2026-11-18

**README: Recent Updates**

- README adds "Recent Updates": Talent Market, the team lead scheduling only delivery, the online talent library, dialogs, and People Pool, with screenshots of Talent Market and New Project; adds descriptions of the member profile tabs and bulk model configuration in People Pool. The npm page displays the same. No code changes.

## 0.4.133 - 2026-11-18

**Dialog layout patch: tabs no longer covered by text; layouts for Custom / Profile / Team Assembly / Bulk Model Configuration**

- **Talent Market tabs overlapped hint text**: when the dialog is fixed at 90% height and content overflows, automatic grid rows were compressed to their minimum; the tab bar with `overflow:hidden` had a minimum of 0, so the next row overlapped it. Changed to `grid-auto-rows: max-content`, each row sized by content. The dividers of the title bar and button bar now join into one line.
- **Tabs** changed to a segmented-control style (taller, selected item has a background and border).
- **Add Member · Custom**: two columns for name / responsibility, three columns for provider / model / reasoning level; Cancel and Create and Activate have icons.
- **Create Talent**: Cancel, Install from Existing, Write Your Own, and Import .md have icons.
- **Member Profile · Profile**: personality on the left (taller input box) and notes on the right (input on top, newest first, scrollable); hints are shown when there are no notes or skills.
- **Team Assembly**: fixed column widths for the member rows, aligned name fields; long roles are truncated.
- **Bulk Model Configuration**: members changed to checkable cards (avatar, name · role, project), highlighted when selected.
- Verified with field screenshots (headless Edge + CDP, `.ptc/rounds/r53-steps.json`, screenshots in `shots-r53/`).

## 0.4.132 - 2026-11-18

**Dialog and People Pool layout: buttons fixed at top right, member profile tabbed, team member cards, three-column team assembly, bulk model configuration**

- **All dialogs**: the title bar is fixed at the top, with action buttons at the top right, so you never scroll to the bottom to find buttons even with long content. Pages embedded in dialogs, such as Talent Market, Create Talent, and Team Assembly, also hand their buttons to the title bar.
- **Member Profile**: modeled on system settings, split into four tabs: Profile / Model / Skills / Collaboration; the model page is three columns (run recipe, Max tokens / provider, model, reasoning level);
  notes go into a scrollable box instead of laying out a long block across the page. Top-right buttons are grouped by purpose and distinguished by icon and color: view (tasks, conversation), reuse (duplicate member, save as talent, blue),
  session maintenance (retry, reset session, re-distill, yellow), leave team (red), cancel / save.
- **New Project**: form on the left, cards for each member of the selected team on the right (name, role, responsibility, summary, skills, with the owner marked). Members from `/api/teams` carry `description` / `category` / `skills`.
- **Team Assembly**: three columns — talent list on the left (search, select, double-click to add), the selected talent's summary card and "Add" in the middle, and assembled members on the right (rename, set owner, remove).
- **People Pool**: changed to member cards; "Bulk Model Configuration" at the top sets one model for the selected members at once (in all projects they belong to), while "Configure Model" on a card selects only that one,
  using the same dialog (provider / model / reasoning level in three columns + member checkboxes); individual settings in member profiles stay as before. The page header no longer incorrectly says "No members yet".
- **Talent cards**: one row of tags and one row of buttons aligned right, no longer squeezed into two rows; online library status and sync results merged into one row.
- Tests: `test/catalog.test.js` adds team member card fields; 428 tests total. Verified with field screenshots (headless Edge + CDP, `r52`).

## 0.4.131 - 2026-11-18

**Online talent library uses whole packages through npmmirror; content dialogs enlarged to 90%; monochrome icons added**

- Field finding: npmmirror's per-file API is only open to allowlisted packages (`cnpm/unpkg-white-list`), and `@suifei/dsh-ai-team-catalog`'s `/files/index.json` returned 403,
  so 0.4.130's "Sync Online Library" actually fell back to jsDelivr every time (the local `current.json` recorded `mirror: jsdelivr`, about 20 seconds per run).
- **Registry-style mirrors now fetch whole packages**: npmmirror, npmjs, and private sources (`DSH_AI_TEAM_CATALOG_MIRROR`) fetch `dist.tarball` and `dist.integrity` from `<source>/<package>/<version>`,
  verify sha512 integrity after downloading the tgz, then unpack the tar in memory (ustar + pax long paths), and afterward verify each file's size and sha256 in `index.json` as before. No allowlist is needed.
  jsDelivr still fetches per file as the second mirror; the official npmjs source is the third. Mirror order: npmmirror → jsDelivr → npmjs.
  Measured against real mirrors (`r51`): npmmirror 0.6 seconds, jsDelivr 21 seconds, npmjs 1.7 seconds, all syncing 91 files.
- **Dialogs**: the four content dialogs — Add Member / Talent Market, Member Profile, New Project, and Team Assembly — now use 90% of the plugin page's width and height (bottom buttons sit at the bottom); small dialogs such as confirmations, workspace paths, and shortcuts stay compact.
- **Icons**: reusing the plugin's existing monochrome line icons (following text color), added icons for sync, return, duplicate, recruit, online, modified, custom, evolve, Talent Market, team assembly, new project, and more, used in dialog titles, tabs, buttons, and tags.
- Tests: the fake mirror in `test/catalog-sync.test.js` changes to the two forms registry (latest / manifest / tgz) + CDN; adds whole-package integrity mismatch falling back to CDN and pax long-path unpacking.

## 0.4.130 - 2026-11-18

**Talent Market (step 3): official online talent library sync**

- Previously, talents and teams could only be updated with plugin releases: changing a talent's personality or skills required users to upgrade the plugin.
- **Online talent library**: an independent npm package `@suifei/dsh-ai-team-catalog` with content in the same format as built-ins (`talents/` + `teams/`), plus an `index.json` at the package root (format number, version, minimum plugin version, and each file's path / byte count / sha256).
  The build script `bin/build-catalog.mjs <output directory> --version x.y.z` reads every talent and team through the plugin's parser (invalid ones are not packaged) and copies only allowlisted files.
- **Sync**: the top of Talent Market shows the local online library version; "Sync Online Library" fetches the latest version in mirror order (npmmirror → jsDelivr), and if already current only asks for the version number once.
  For a new version, each file is downloaded and checked for size and sha256; after everything lands in a temporary directory, the whole directory is renamed to `~/.dsh/ai-team/catalog/official/<version>/` before writing `current.json`;
  if any step fails (file tampered, path traversal, unknown format number, newer plugin required, all mirrors down), the temporary directory is discarded and the old version is kept as-is. Only the current version is kept.
  "Revert to Built-in" deletes the local online library. `DSH_AI_TEAM_CATALOG_MIRROR` can point to a private source of the same shape as npmmirror / cnpmcore (intranet, E2E).
- **Priority**: custom > online > built-in; after a plugin upgrade, if a built-in talent's version is higher than the local online library's, the built-in version is used. Online talent cards are marked "Online", are read-only (delete and install-skill return 409), and can be "Copy as Editable";
  copies that shadow an online talent are likewise marked "Modified" (`forked` now determined by "a user-root entry shadows a same-id entry below", removing `bundledHasTalent`). The `default` team synced from the online library fills roles for old projects just like the built-in one.
- API: `GET /api/catalog`, `POST /api/catalog/sync` (upstream failure 502 `E_UPSTREAM` with current state), `POST /api/catalog/clear`; diagnostic lines `catalog.sync` / `catalog.sync.fail` / `catalog.clear`. Local paths are not returned.
- Tests: added `test/catalog-sync.test.js` (path allowlist, index validation, download / tamper / plugin version / all mirrors down / replace / clear under an in-process fake mirror, version comparison and shadow markers, routes).
  Field E2E r50 (rc.1 / rc.3, local fake mirror serving the build script's output): synced 91 files, 44 talents became online, already-current only asks the version, 1.0.1 replaced, tampered version returns 502 while keeping 1.0.1, persists after restart, fork an online talent, revert to built-in.

## 0.4.129 - 2026-11-18

**Talent Market (step 2c, wrap-up of step 2): built-in talents are editable and skills can evolve**

- Previously, built-in talents were read-only: to add or change skills for a built-in talent, you first had to "Save as Talent" to create a new id, while recruited members still used the built-in version;
  SkillOpt (skill self-evolution) was only invoked when the member itself knew to call it, with no entry in the UI, and built-in skills live in the plugin directory, so editing them in place would be wiped on upgrade.
- **Copy as Editable**: built-in talent cards in Talent Market add "Copy as Editable", copying the whole talent folder (talent.yml + skills/) into the user root, **with the same id**,
  shadowing the built-in version; recruited members read the skills from the copy on their next activation. The card is marked "Modified" and can "Revert to Built-in" (delete the copy and discard its skills, with confirmation required).
  `catalog.forkTalent` / `bundledHasTalent`; `POST /api/talents/:id/fork` (409 if already editable, does not overwrite an existing copy); the talent list gains `forked`.
- **Skill "Evolve"**: an "Evolve" button is added next to each skill in the member profile. The server finds that file through the path the member actually reads skills from (`skill-loader.findSkill`, the same lookup used for activation and save-as-talent),
  and if it is in a built-in talent, first forks the talent so the skill lands in the user copy; then messages this member to follow the two SkillOpt steps: `skillopt_optimize` gets diagnostics → modify only the weakest dimension and submit a candidate →
  the judge blind-reviews it, keeps it if good, reverts if not. Built-in files in the plugin directory are never modified. Role guidelines belong to the team and are not evolved here (400).
  `POST /api/projects/:p/members/:m/skills/evolve`; diagnostic lines `talent.fork` / `talent.skill.evolve`.
- Tests: `test/catalog.test.js` adds fork (same-id shadowing, with skills, not overwriting modified copies) and `findSkill`; `test/talent-routes.test.js` adds fork / revert / evolve (fork first, use the copy on the second call,
  direct message recorded in the ledger, guidelines return 400, unknown member 404). Field E2E r49 (rc.1 / rc.3): fork, revert, and evolve paths stayed in the user root, built-in files unchanged, direct message recorded in the ledger.

## 0.4.128 - 2026-11-18

**The team lead only schedules delivery and does not review output**

- Rule set by the user: the team lead hands the work output only to the corresponding role and does not inspect or verify the results of other subagents; it only asks the owner whether everything is done — if not, it urges continuation; if done, it hands off to the next owner.
- **Role guidelines**: `teams/default/skills/ai-team-core` changes from "review and navigation (read diffs, run tests, spot problems yourself)" to "delivery scheduling": judging completion from card status (not submitted = not done; submitted = belongs to the reviewer; accepted = done),
  only @mentioning the owner to urge progress or @mentioning the next person to take over; it does not open or evaluate output, and whether the content is correct belongs entirely to the reviewer. All 9 teams share this document. The half-sentence about "watching content" in the personalities of 9 team lead talents is updated accordingly (version bumped to 1.1.0).
- **The system enforces it, not just prompts**:
  - The team lead (project owner or `duty: lead`) is no longer a reviewer candidate: post-submission acceptance wakeups and acceptance-backlog inspection reminders never go to the team lead;
  - The team lead's `task.accept` / `task.request_changes` on others' output is rejected outright (`E_REVIEWER_NOT_ELIGIBLE`, with a hint to hand it to the reviewer). It is blocked only at the command layer; ledger replay is unaffected;
  - Reviewer identification now includes role duties: members with `duty: qa` (Jizhen · Fact Check, Pingzhi · Peer Review) now count as reviewers. Previously only role names were checked, so 4 teams — docs, video, self-media, and research — did not recognize reviewers,
    and acceptance reminders went to the team lead instead;
  - Trade-off: when a team has no reviewers at all, submitted cards can only be accepted by the Human, and the team lead no longer covers for them.
- Tests: `test/qa-gate.test.js` adds two cases (candidate exclusion and duty: qa ordering; TeamService rejects team lead accept/return while reviewers still accept), failing under the old logic and passing under the new;
  old expectations written for "the team lead can review" in `waker` / `ledger` / `member-tools` / `core-skill` are updated with the rule.

## 0.4.127 - 2026-11-18

**Talent Market (step 2d): team assembly, choose a team when creating a project**

- Previously, the team used by a new project could only be changed through the plugin setting `teamPreset`, one for everything; there was also no way to pick people from talents to form a team.
- **Add "Team" to the New Project dialog**: lists built-in and custom teams (teams referencing missing talents cannot be selected), with members and owner shown below; if none is selected, the default team from settings is used as before.
  `project.create` adds `team`: seeds members from this team and makes the team owner the project's team lead; a missing or broken team returns 400 instead of silently falling back to the default team;
- **Team Assembly**: "Create a new team" in the dialog — search talents, add them (the same talent can be recruited multiple times), rename, designate an owner; saving as a user team selects it automatically. Custom teams can be deleted (built-ins are read-only).
  catalog.js adds `writeTeam` / `deleteTeam` / `listTeams` / `uniqueTeamId` (writes only to the user root, validation reuses `parseTeam`, member ids are deduplicated automatically);
  new endpoints `GET /api/teams`, `POST /api/teams`, `POST /api/teams/delete`; duplicate names on creation (including built-in team names) get a sequence number automatically;
- **Fix: after switching the setting to another built-in team, restarting stuffed people into every existing project.** The old migration that backfilled UX/business roles for old projects only checked `source === 'bundled'`;
  since 0.4.124 there is more than one built-in team (not just default), so setting `teamPreset` to `science` and restarting added Qiyuan, Liyan, ... to all existing projects.
  Now it only applies to the **built-in default team**, and only backfills projects originally composed of the default team; projects created with other teams stay untouched after a restart;
- Tests: `test/talent-routes.test.js` adds team assembly, creating projects by team, and various rejections; `test/catalog.test.js` adds a backfill regression (fails under old logic, passes under new);
  `test/client-talent-market.test.js` adds `teamDraftToBody` / `teamMembersLine`. Field E2E (rc.1 / rc.3): a custom "speaking" team (Qinglan ×2 + Baiyan as owner)
  and a built-in science team each created a project, with members and team lead matching the team; after a host restart, both projects' member counts were unchanged.

## 0.4.126 - 2026-11-18

**Talent Market (step 2b): save project members as talent**

- Members who work in a project for a long time have their personality polished through reviews and manual adjustments, and accumulate more skills; previously this belonged only to that project.
  Member profiles now have "Save as Talent": save the current role, responsibility, personality, model, and skills as reusable talent that can be recruited in another project;
- The draft is generated server-side by `GET /api/projects/:p/members/:m/talent-draft`: responsibility and activation injection share one determination (`skillKindForMember`; the team lead maps to lead),
  each skill marks whether its content can be found (for example, if only a name is attached); notes, sessions, and tasks are not included — those are this member's own history;
- Skills are copied into the new talent folder by **the path the member actually reads from** (team directory → talent's own → workspace `.dsh` → `~/.dsh` → project data directory):
  `POST /api/talents/:id/skills` adds `fromProject` + `fromMember`; lookup is extracted into one implementation, `skill-loader.findSkillText`, shared by activation injection and save-as-talent;
- Save as talent reuses the "Create Talent" page: the draft is pre-filled and editable, skills whose content cannot be found are listed with a hint, and the model in use is saved too;
- **Creation no longer silently overwrites**: `POST /api/talents` automatically appends a sequence number when the id already exists (including built-ins, such as the English name `editor`); overwriting an existing custom talent requires an explicit `overwrite` (`uniqueTalentId`);
- Tests: `test/talent-routes.test.js` adds the full save-as-talent flow and deduplication; `test/catalog.test.js` adds `uniqueTalentId` / `talentFromMember`;
  `test/client-talent-market.test.js` adds `talentCreatorInit`. Field E2E (rc.1 / rc.3): Qinglan, with a modified personality and a workspace-only skill, was saved as talent,
  the workspace copy was deleted, then the new talent was recruited into a project and activated — personality, model, and both skills traveled with the talent.

## 0.4.125 - 2026-11-18

**Talent Market (step 2a): custom agents + skill installation**

- An agent = responsibility + personality + a set of installed skills. Previously you could only recruit built-in talent; now you can create your own talent from scratch,
  install skills as needed, save it as reusable talent, and recruit it into a project — roles with no built-in equivalent can now be assembled by yourself;
- **catalog.js adds the single "write" implementation** (previously read-only): `writeTalent` / `deleteTalent` / `installSkill` /
  `readSkillText` / `listInstallableSkills` / `talentIdFrom` / `userCatalogDir`. Validation reuses `parseTalent`
  (`stringify` first, then `parse`; throw if validation fails, never write to disk), and **only writes to the user root `~/.dsh/ai-team/catalog/user/`, never touching built-ins**;
- **Skills are installed into the talent's own folder** `talents/<id>/skills/<skill>/SKILL.md` — self-contained, packageable, shareable (also the smallest unit of the step-3 online library).
  Three sources: fork from an existing talent, write one yourself, or import a `.md` file;
- **New endpoints**: `POST /api/talents` creates/overwrites a custom talent (Chinese names get an automatically generated fallback id), `POST /api/talents/delete`,
  `POST /api/talents/:id/skills` installs skills (`markdown` for writing / `fromTalent`+`fromSkill` for forking),
  `GET /api/skills-install` lists installable skills, `GET /api/skills-install/content` reads skill content; built-in talents are read-only, and install/delete both return `409 E_READONLY`;
- **UI**: the "Add Member" dialog adds a "Create Talent" page — fill in name/role/responsibility/category/tags/personality, install skills from three choices and remove them, then "Save as My Talent" to enter the market;
- Diagnostic events `talent.write` / `talent.delete` / `talent.skill.install`;
- Tests: `test/talent-routes.test.js` (starts a real server in-process and calls all endpoints: create talent, write-install, fork from built-in, read-only guard, Chinese-name fallback, delete);
  `test/client-talent-market.test.js` adds pure-function unit tests for `talentFormToBody` / `blankTalentForm`.

## 0.4.124 - 2026-11-18

**Talent Market (step 1): talent → team → project members**

- Previously the default 6-person roster was a constant in code, the three role guidelines lived elsewhere and guessed who got what by regex on the role text,
  the roster and prompts were disconnected, and members could not be selected or combined (follow-up to #65);
- **Talent** `talents/<talent>/talent.yml`: role, responsibility `duty` (lead / qa / executor), personality, category tags, recommended model, bundled skills
  (`talents/<talent>/skills/`). 10 built-ins: 6 for the default team + architecture, review, technical documentation, security audit;
- **Team** `teams/<team>/team.yml` only references talents (may override name, role, personality and append skills); a team's three role guidelines live in
  `teams/<team>/skills/`, with `procedures` replaceable and missing ones falling back to built-ins; the built-in default team moved to `teams/default/`, with roster and guideline text unchanged;
- The first page of the **Add Member** dialog is Talent Market: categories, search, cards; "Recruit" pre-fills the form from the talent (appending a sequence number if the name is taken), edit then create; the "Custom" page is the original form;
- User-built content goes in `~/.dsh/ai-team/catalog/user/{talents,teams}/`, overriding built-ins with the same name; plugin setting `teamPreset` selects the team for new projects;
  new endpoint `GET /ai-team/api/talents`;
- Members record `team`, `talent`, `talentVersion`, `duty` in the ledger; on activation, role guidelines come from their team and skills are looked up in the talent directory first;
  old members without records infer them from the default team and role text, with unchanged behavior; user teams are used only for new projects;
- Malformed files are skipped and recorded as `catalog.load.fail` / `catalog.team.fail`; new dependency `yaml` (~2.9.1, no transitive dependencies);
- Preset **reverse engineering team** (`teams/reverse/`): tear apart binaries, recover algorithms, replicate functionality. 7 talents enter Talent Market — reverse engineering lead, binary analysis, dynamic debugging, deobfuscation (OLLVM), mobile reverse engineering, algorithm reimplementation, reverse engineering QA; each with skills such as IDA/Ghidra static analysis, x64dbg/frida dynamic debugging and memory dump, symbolic-execution deobfuscation, Android/iOS reverse engineering, algorithm reimplementation test vectors, and sandbox behavior reconciliation; enable via plugin setting `teamPreset: reverse`;
- Preset **multidisciplinary teams**: `docs`, `video`, `game`, `content`, `research`, `science`, and `education`. 34 talents in total enter Talent Market, with editors, fact checkers, engineers, UX, and QA roles reused across teams; enable each team with `teamPreset`
- **Every working role carries a signature skill** (`talents/<talent>/skills/<skill>/SKILL.md`): executor / reviewer talents each get a methodology for their craft (e.g., copywriting, gameplay design, paper writing, peer review, question setting and explanation, code review, security audit and so on, 24 in total); owners (lead) still rely only on role guidelines + personality. 35 of the 44 talents are working roles, all with skills, also giving SkillOpt targets to evolve;
- **Skills can be customized and evolved** (README "Skills and SkillOpt"): users drop a SKILL.md into `<cwd>/.dsh/skills`, `<cwd>/.agents/skills`, or `~/.dsh/skills` to override built-ins by priority (lower index wins), and members can attach their own via `team action=skill`; personality grows and compresses via `evolve` / `distill`, while skills are optimized through the built-in SkillOpt gate; built-in skills are read-only in the package, and in-place evolution first requires forking to a writable root;
- Tests: `test/catalog.test.js`, `test/client-talent-market.test.js`; field E2E (rc.1 / rc.3): the user-directory "research group"
  (advisor / research assistant / quality reviewer) replaced the default team and members were created from talent, with the advisor becoming the owner; the talent market endpoint listed 12 (2 custom + 10 built-in);
  the "research assistant" recruited via member.add recorded talent@1.1.0 and brought its bundled paper-review skill on activation.

## 0.4.123 - 2026-11-17

**A member who is @ mentioned can reply once directly in the main conversation**

- il2c field run 11-17 21:44: Human said "@Tony hi" in "Wenyuan Pavilion · PMO"; Tony was woken directly and saw the image too,
  but the wake prompt told him to "use team action=say to reply in the main conversation", while `say` only allows the owner, so it was rejected with `E_UNAUTHORIZED`, and he could only ask Moyuan to send on his behalf;
- Rule changed: each time the Human @ mentions someone, the mentioned member can reply once in the main conversation (`unansweredMention`), and speaking rights are revoked after replying;
  at other times only the owner speaks in the main conversation; the team tool descriptions and mention wake prompts are rewritten to match;
- Tests: `test/pmo-voice.test.js` adds a case (reply once, speaking again rejected, no permission without a mention, permission again on the next mention, owner as usual);
  field E2E (rc.1 / rc.3): host session @Qinglan → Qinglan replies "Here" in the main conversation with no rejection records.

## 0.4.122 - 2026-11-17

**@ mentions in standard DSH sessions can also name members**

- il2c field run 11-17 20:53: using the DSH input box to @ Tony in "[il2c] Wenyuan Pavilion · PMO", DSH inserted a session link
  `@[Tony](dsh-session:…)`, while 0.4.121 only recognized "@name", so the ledger had no mentions and Tony was not woken directly (relayed by Moyuan creating a card);
  a long string of link encoding also showed in the main conversation;
- `findMentions` now recognizes DSH session links too: first match the session id in the link to a member, then fall back to the name in the link; mixed with ordinary @ mentions, they follow appearance order;
- In the main conversation, such links are shown as "@name" (`plainMentionLinks`);
- Tests: `test/rich-message.test.js` adds two cases using real message text; field E2E (rc.1 / rc.3): host session sends `@[Qinglan](dsh-session:<Qinglan session>)` →
  the main conversation shows "@Qinglan …", mentions records Qinglan, and the owner and Qinglan are each woken once.

## 0.4.121 - 2026-11-17

**The main conversation supports images, files, and @members; the Wenyuan Pavilion composer shares the same implementation as standard DSH sessions** (#65)

- #65: the Wenyuan Pavilion composer could not paste images or drop files, and @ could not pick specific members; the standard DSH session ("Wenyuan Pavilion · PMO") input box could paste images,
  but 0.4.119 forwarded only text, so images and files were lost;
- One implementation `lib/domain/rich-message.js`: attachments accept only persistent references from DSH attachment storage (same shape as the official ImageBlock / FileBlock),
  @member recognition prefers the roster's full names;
- Ledger: `stream.post` may carry `attachments`, and a message with only attachments and no text can be sent; Human messages record `mentions`;
- Wakeups: Human words still go to the project owner as usual, and mentioned members are woken separately (`human_mention`); both sides carry image/file blocks into the member session;
- Standard DSH session: images and files pasted by the Human in the host session are forwarded to the main conversation together with the text;
- Wenyuan Pavilion composer: paste, drop, or click the paperclip to add images/files; once selected they are uploaded into DSH attachment storage (`POST /ai-team/api/attachments`,
  images go through the host's format and size validation, files are stored as-is); typing @ opens the member list (arrow keys to select, Enter/Tab to insert);
  the main conversation shows thumbnails (click to see the original) and downloadable file strips (`GET /ai-team/api/attachments/content`, reading only references recorded in the ledger);
- Tests: `test/rich-message.test.js`, `test/client-composer-rich.test.js`, and `test/host-session-gate.test.js` add attachment forwarding.

## 0.4.120 - 2026-11-17

**The input box grows with content and can be dragged larger; members can be duplicated with one click** (the first two items of #65)

- #65: the input boxes for the Wenyuan Pavilion main conversation and task replies showed only one or two lines, so long text could not be fully seen or enlarged; wanting two "Xuance"s writing code together meant manually filling the form again;
- Input box: grows automatically with content, capped at 45% of window height (at least 160px), scrolling only beyond that; drag the bottom-right corner to make it taller,
  and the dragged height is kept as a minimum after sending clears it (`fitTextarea` / `rememberTextareaDrag`, shared by the main conversation and task replies);
- Duplicate member: member profiles add "Duplicate Member", pre-filling the add form from the original member — the name is "original name without trailing digits + smallest unused sequence number" (Xuance → Xuance2),
  keeping role, personality, run recipe, model and reasoning tier, output limit, and skills; notes, sessions, and tasks are not included (`copyMemberDraft`);
- Tests: `test/client-composer-copy.test.js` (growing and cap, drag minimum, duplicate draft and naming, UI wiring).

## 0.4.119 - 2026-11-17

**Speaking in the "Wenyuan Pavilion · PMO" session equals speaking in the Wenyuan Pavilion main conversation; the host model no longer runs on its own**

- il2c 11-17 16:33: Human sent "continue" in the desktop "[il2c] Wenyuan Pavilion · PMO" session. The plugin only recognized the Wenyuan Pavilion main conversation, so the ledger had no Human message,
  the pause from the autonomous budget (3 batches full) was not lifted, and Moyuan was not woken; the host model acted on its own, neither send_message nor team worked, and it even told the Human to "go click Moyuan's seat";
- Host session gate (0.4.118's `host-notice-gate` expanded to `lib/runtime/host-session-gate.js`): the first step of every host-session turn is always rejected,
  the turn ends as `blocked` without sending a model request; before rejecting, the words are forwarded:
  - Human text is sent to the project's main conversation as the Human (the same path as speaking inside Wenyuan Pavilion: lift the pause, forward to the project owner); if forwarding fails, the gate lets it through so the host model catches it;
  - Member words sent to the host via send_message (seen in r38 E2E: a member reported to the host as if it were the team lead) are sent to the main conversation as that member;
  - Member completion notices are discarded as before;
  - Diagnostic lines are merged into `host.turn.blocked` (including Human / member / notification counts and message source types); failure lines `host.human.forward.fail` / `host.member.forward.fail`;
- Tests: `test/host-session-gate.test.js` (Human forwarding, member forwarding, notifications, forwarding failure, member sessions and mid-turn not touched, index.js wiring);
- Field E2E (isolated DSH_HOME, real model): rc.1 / rc.3 send a sentence to the host session through the same desktop UI entry `session/prompt` →
  the main conversation gains one Human message, the host turn is `blocked`, and the host makes 0 model requests; on rc.1, Moyuan immediately receives a `human_message` wakeup and replies in the main conversation.

## 0.4.118 - 2026-11-17

**A member turn ending no longer wakes the PMO host session; there is no longer a "second PMO"**

- il2c 11-17 real ledger and sessions: the host session (`session-team-host-…`) is only the parent session of member sessions and cannot access the board (team tool `E_NOT_MEMBER`);
  yet every time a member turn wrapped up, the host sent it a "Background subagent … finished" notification and started a turn. Woken, the host model acted as the PMO,
  used `send_message` to nudge members directly (hitting `NOT_RESUMABLE`: `subagent "Moyuan" is unavailable`), dispatched subagents itself, and wrote incomprehensible messages;
- Member activation switches to `delivery: 'caller'`: results are returned only to the plugin and the parent session is not notified (same approach as 0.4.111's SkillOpt subagents);
- Turns after a member's cold recovery are delivered by the host through the parent session, beyond activation parameters: added an `agent/pre-step` gate (`lib/runtime/host-notice-gate.js`) —
  if the first step of a host-session turn picks up **only** such notifications, that step is rejected, the turn ends as `blocked`, and no model request is sent (diagnostic line `host.notice.dropped`);
  steps with other input mixed in (Human speaking in the host session) or steps mid-turn are let through as usual;
- The PMO is still held by the project owner, and progress is driven by the plugin's PMO tick, both unchanged;
- Tests: `test/host-notice-gate.test.js` (blocked / allowed cases + index.js wiring); three member activation assertions change to `caller`;
- Field E2E (isolated DSH_HOME, real model): rc.1 / rc.3 fresh installs, after two member activation + wakeup turns the host history has 0 notifications and 0 model requests;
  rc.1 upgraded from 0.4.117: before the upgrade the host received 2 notifications and was woken; after the upgrade, turn notifications from the same member session are blocked.

## 0.4.117 - 2026-11-17

**Advance immediately when the board is empty and nobody is running, without waiting 30 minutes**

- Human: "PMO Automation · On, Project Running · On — when no member is running it should act immediately, not wait 30 minutes";
- `planIdleRetry`: when the PMO has reviewed the situation, the board is still empty, and no member is in a turn → advance immediately in the same inspection round (previously it went silent for 30 minutes);
  if still nobody moves after advancing, double the interval: 10, 20, 40 minutes... (capped at 8 hours), to prevent idle loops when the goal is already complete; the budget gate stays as before;
- Tests: `test/pmo-nudges.test.js` changed to assert the first advance is immediate and there is no early return between silence and the first nudge (reverting the fix makes it fail);

## 0.4.116 - 2026-11-17

**An empty board is no longer permanently silent; members know background tasks do not outlive the turn; plain language**

- il2c 11-17 real ledger: the last card was accepted at 03:55 and `wave_done` was delivered to the team lead (the PMO recorded "situation reviewed"). The team lead replied "wave-tail starts this turn",
  started a 13–23 minute full batch in the background and wrapped up; 34ms after the turn ended the session was released and the batch was killed (`job/settled` killed / teardown), with no notification to anyone.
  After that nobody created cards and the Human gave no input; the PMO judged "no new progress" every round, and the board sat idle until 09:00;
- PMO: silence is no longer permanent. When no member is in a turn and silence lasts 30 minutes, it advances again, then doubles the interval (60, 120 ... capped at 8 hours),
  with the autonomous batch budget checking as before (`planIdleRetry`, `lib/host/pmo.js`; diagnostic line `pmo.continue.idle`);
- Two new team disciplines: background tasks do not outlive the turn, and long commands must run in the foreground this turn or be split into Tasks; when PMO auto-advance is on and the board is empty, start the next batch yourself,
  without waiting for the Human to order "start the next wave";
- "Write in plain Chinese" changes from a slogan to concrete rules: boards, replies, reports, personalities, and notes are all written for a first-time reader, with no codes like "blade/seat/clap/leg/announce/wave-tail"
  or self-invented abbreviations like "material-13" and "∥" compounds. These characters accumulated in the hundreds across member profiles (Moyuan 304, Guanlan 230, judge 233),
  and members read them themselves every turn; parameter descriptions for `evolve/distill/note` state this as well;
- Tests: `test/pmo-nudges.test.js` and `test/team-discipline.test.js` each add 1 case (reverting the fix makes them fail);

## 0.4.115 - 2026-11-17

**Restricted hosts log only one boot.refused line instead of two derived .fail lines**

- Real diagnostic logs (errors level) on 11-14 / 11-16 had 44 / 42 `skillopt.skip.fail` entries, each immediately after
  `service.missing.fail` (no sessions/subagents) + `boot.refused` (workspace-write), along with a
  `team.discipline.section.unavailable.fail` line — the plugin was loaded into a restricted host that does not run teams, and the latter two lines derive from the same cause;
- When startup is refused, these two lines are no longer logged; full-access hosts still report errors when a tool registration or prompt section is missing;
- Tests: `test/diag-sink.test.js` adds 2 cases, using the real `apply()` to check persisted diagnostic lines under restricted / full-access hosts respectively
  (with the fix removed, the restricted-host case fails);

## 0.4.114 - 2026-11-16

**SkillOpt scoring no longer records all zeros because replies repeat the JSON format at the start**

- il2c night 11 (0.4.113, cleanly collected 1 session → 2 tasks): all scores were recorded as `judge-parse-failed`, held-out set 0.000 → 0.000,
  while the judge subagent actually gave 0.6 / 0.85 / 0.78. The reply first wrote an explanation, restated the prompt's "return only JSON {"score": <0..1>, …}",
  and only had the real JSON at the end; `_extract_json`'s greedy `\{.*\}` consumed from the restatement to the end, so parsing failed;
- `_extract_json`: when the widest-span parse fails, take the last parseable JSON value of the same kind (shared by judging, task mining, and reflection);
- `judge`: when the object cannot be parsed, fall back to the last `"score": number` (1 of 11 replies on night 11 missed the closing `}`), recording the reason as `judge-score-only`;
- Tests: `test/skillopt-dsh-source.test.js` adds 1 case (removing the fix makes it fail);

## 0.4.113 - 2026-11-16

**The dsh source also skips sessions that "answer for the engine", no matter who dispatched them**

- il2c night 8 (0.4.109, answer subagents still woke the PMO one by one): woken, the PMO itself dispatched 23 subagents to answer handoff questions
  ("read file …\\.skillopt-sleep-handoff\\PROMPTS.md id …"), with labels `agent-N`, which 0.4.109's filter by `skillopt-*` labels
  could not stop; night 9 therefore pinned 33 sessions, 23 of which were this kind of engine work;
- `harvest_dsh`: if a session's **first** intent points to `.skillopt-sleep-handoff`, the whole segment is skipped; later incidental mentions in team sessions are unaffected.
  In the same 72-hour window in the field: 33 → 10 (consistent with before answer subagents appeared);
- The root cause (the PMO being woken one by one) was eliminated by 0.4.111's caller delivery: after night 9 ran, the PMO host session's "subagent completed" notifications
  stayed at 382, unchanged;
- Tests: `test/skillopt-dsh-source.test.js` expands by 1 case (removing the fix makes it fail);

## 0.4.112 - 2026-11-16

**Task records also open at the latest reply (#33 follow-up)**

- Field: since 0.4.108 the main conversation sticks to the bottom, but the task record (Thread panel) on the right still opened at the top completion info, requiring manual dragging to the latest reply;
- Follow-latest wiring is extracted into `useFollowLatest` (shared by the main conversation and task records, still `createStreamFollower` inside); task records reset to the bottom when switching tasks,
  new replies or status changes follow based on whether you are at the bottom, and scrolling up floats a "↓ N new messages" button at the bottom;
  content growth is now detected by observing each direct child block of the scroll container (task records are not one inner container);
- Tests: `test/client-stream-follow.test.js` adds 1 wiring contract case; `test/client.render.test.js` adds "after opening a task, the Thread
  panel renders with follow wiring" (reverting two places in old client.js makes it fail);

## 0.4.111 - 2026-11-16

**SkillOpt one-shot subagents no longer wake the PMO one by one**

- Answer, judge, and generation subagents start with `delivery: 'parent'`; the official semantics are that parent delivers "notify the parent session's model", while caller
  delivers "only return the result to the caller". il2c field: from 16:30 the PMO host session received 104 "subagent completed task" messages and opened 51 turns (404K tok per turn);
  the main conversation was flooded with per-message commentary on the nightly loop, and the session header showed "112 subagents";
- The 4 SkillOpt one-shot subagents switch to `delivery: 'caller'` (results are still retrieved via `activation.result` / session events);
  member activation keeps `parent` — member results are meant to go to the PMO;
- Host docs: local subagents always enter the parent session directory and remain there after `dispose`, so the subagent count does not drop because of it;
- Tests: `test/stop-guard.test.js` adds 1 delivery-contract case (reverting to the old implementation makes it fail), and the `darwin-alignment` judge assertion changes to caller;

## 0.4.110 - 2026-11-16

**SkillOpt one-shot subagents answer only from the prompt and do not act in the real workspace**

- il2c night 8 field: the handoff answer subagent inherited the PMO host's `danger-full-access`, with the il2c workspace as its working directory;
  during replay it actually read the repository and ledger to "gather evidence" before answering. The tasks mined this time happened to be read-only reconciliation, but if something like "fix the csvstat gate" were mined,
  replay would really modify code and write to the ledger;
- The host has no programmable read-only preset (by default only `workspace-write`+ask and `danger-full-access`), so it is blocked at the tool layer: added
  `registerOneShotToolGuard` (`tools.guard`); any tool call from `skillopt-*` one-shot subagents (answer, judge, generation) is rejected, with the reason
  returned to the model as "answer only from the prompt text"; the blocked line `skillopt.oneshot.tool.blocked` is visible at the default release `errors` level;
- The answer subagent's working directory changes to an empty directory outside the workspace (under the system temp directory, `dsh-ai-team-skillopt-answer`); the project AGENTS.md
  and repository do not enter the answer context;
- Tests: `test/stop-guard.test.js` adds 1 case;

## 0.4.109 - 2026-11-16

**The dsh source no longer collects SkillOpt's own subagent sessions**

- Handoff answer, judge, and generation subagents all run in the project workspace, and the `dsh` source identifies projects by `cwd`, so it treated them as team sessions:
  the prompt was delivered as a `user` message and was mined as the task "answer SkillOpt questions". il2c field: after one handoff night, from 17:00, of 39
  new sessions, 38 were `skillopt-*` subagents, and harvesting got 33 summaries;
- `harvest_dsh` skips the session when it encounters a `subagent/descriptor` whose label starts with `skillopt-` (other subagents derived from the team are still collected).
  Field: from 17:00 only 1 team host session remained, 10 in a 72-hour window (consistent with before answer subagents appeared);
- Tests: `test/skillopt-dsh-source.test.js` adds 1 case (removing the fix makes it fail);

## 0.4.108 - 2026-11-16

**The handoff answer prompt is forwarded verbatim**

- 0.4.105 added a sentence before each handoff question: "output only the answer text to this question: do not call tools, do not explain, do not use code fences".
  il2c night 7 field test (the first completed dsh-source nightly run, 9 mined tasks): replay questions went to repeating this requirement instead of completing the task,
  judge questions included explanations before the JSON (`judge-parse-failed`), the held-out set went 0.000 → 0.000, and reflection was also skewed by this sentence;
- The engine prompt already includes output format requirements, so it is now forwarded verbatim, without any preamble;

## 0.4.107 - 2026-11-16

**The main conversation opens at the latest message (#33)**

- The main conversation's scroll container previously had no scroll management: every open, project switch, or tab switch remounted at the top and showed the oldest messages,
  so talking with the team lead required manually dragging to the bottom first;
- Added follow algorithm `createStreamFollower`: sticks to the bottom after opening or switching, and keeps sticking as content arrives late or grows (expanded cards, font loading);
  being near the bottom (≤48px) counts as following, and new messages auto-scroll to the bottom; when scrolling up to read, data refreshes do not change the scroll position, only unread counts accumulate,
  and a "↓ N new messages" button floats at the bottom to return to the latest in one click (zero-height anchor + absolute positioning, outside the document flow);
- Tests: `test/client-stream-follow.test.js` 4 cases (extracts the same algorithm from client.js by the `<stream-follow>` marker for unit tests);

## 0.4.106 - 2026-11-16

**Two field defects in automatic handoff answering**

- **Progress discipline hit one-shot subagents by mistake**: the answer subagent is a child session of the PMO host, and 0.4.101's discipline section and correction treat it as a team session by its parent.
  il2c field: the prompt quoted the session's original words "tonight or tomorrow"; after the correction was inserted, the subagent switched to calling `skillopt_status`, and the answer was voided.
  Now it is excluded by the `subagent/descriptor` label (`skillopt-*`: judge, generation, handoff answering), and is registered directly at host startup too;
- **Finished subagents were always judged "running"**: the turn had already ended at 16:39:59, but `observeChild` could not find it in agents/sessions,
  so the fallback returned running. Answering changed to the `activation.result` that review subagents had actually used successfully (`awaitActivationText`), with the text kept in memory by childId;
  after a plugin restart, lost results are asked for again with a 15-minute TTL;
- Tests: `test/team-discipline.test.js` adds 1 case;

## 0.4.105 - 2026-11-16

**The nightly SkillOpt loop (handoff backend) is answered automatically by the judge, no longer stopping at "pending answers"**

- The handoff backend writes calls that need model answers into `<workspace>/.skillopt-sleep-handoff/pending.json` each round and then stops with exit code 3,
  but previously nobody in the plugin answered — il2c field: switching to the `dsh` source, the first night stopped with 10 questions pending, and the scheduled task's result code stayed 3;
- Added `lib/skillopt/handoff-answerer.js`, driven by the PMO tick (like job harvesting, not constrained by pmoAuto / the stop gate):
  for each question, start a **one-shot** subagent with the judge persona to answer (the engine requires fresh context per question; a long-lived member session's history would pollute the held-out verification gate),
  up to 3 in parallel; an empty answer or no answer within 15 minutes is asked again once, and continued failure records `skillopt.handoff.blocked` without rerunning;
- Once all answers are collected, rerun `<workspace>/.skillopt-sleep/run.ps1` written by the scheduled task (the same command as the 03:17 trigger, output goes to cron.log),
  and the engine resumes from the answer directory; when a new batch of questions comes, answer and run again, with only one rerun per batch (no progress records `skillopt.handoff.stalled`);
- Logs: `skillopt.handoff.ask/answered/empty/timeout/blocked/rerun/rerun.done/stalled`;
- Tests: `test/skillopt-handoff-answerer.test.js` 4 cases;

## 0.4.104 - 2026-11-16

**Two field defects after switching to the dsh source**

- **Empty pins from handoff nights were reused forever**: the handoff backend pins the sessions collected in a round into `.skillopt-sleep-handoff/digests.json`,
  and the next round reuses them directly to protect existing answers. The "no tasks mined" branch only advanced the collection window and did not remove the pins — an il2c `auto`-source run at 14:26
  left empty pins (0 sessions), reused every night afterward, so even after switching to `dsh`, the 10 registered sessions still reported `no tasks mined`. Now pins are removed when there are no tasks
  (at that point there are no calls awaiting answers, so removing them loses nothing);
- **"List scheduled projects" was still empty**: 0.4.103 fixed decoding, but schtasks reports task paths as `"\SkillOpt-Sleep-…"`,
  so matching by bare prefix never hit. Parsing is extracted into `_parse_win_task_names` with the leading `\` stripped; field A/B: `[]` before the fix, and after the fix it lists
  `SkillOpt-Sleep-12d591e63a2d03aa9d7f`;
- Tests: `test/skillopt-dsh-source.test.js` adds 2 cases (runs two nights of `run --backend handoff --source dsh` with an isolated HOME, removing the fix makes it fail;
  parses task names from real schtasks output samples);

## 0.4.103 - 2026-11-16

**The nightly SkillOpt loop can learn from DSH sessions**

- **New `dsh` session source**: the engine previously recognized only claude/codex/copilot/cursor/pi/opencode, and could not read a single DeepSeek Harness session
  (including Wenyuan Pavilion members) — in il2c, the agent wrote `transcript_source: "dsh_team"` into `~/.skillopt-sleep/config.json`,
  making the engine report `Unknown transcript source` every night; after removing it, it only scanned 0 sessions.
  `harvest_dsh.py` reads `<DSH_HOME>/sessions/*/*/session.v4.jsonl.zstd`: it matches the project by the session header's `cwd` (decoding only the
  first line is enough to exclude other projects). `user/message` takes intent from `source.kind`: `user` (person), `agent-message` (Wenyuan Pavilion's
  task wakeups are delivered as relays; il2c member sessions have 37 relays to 1 user), `ai-team` (plugin corrections, also recorded as negative feedback
  `neg:ai-team-correction`); host bookkeeping such as `time-context` / `runtime-context` / `skill-catalog` / `subagent-settled` does not count as intent.
  The member identity section at the start of the activation prompt ("You are X (role). Your personality and working style: ...") is stripped before mining — unstripped,
  6 of il2c's 16 tasks were personality descriptions. Assistants collect only `text` (`reasoning` does not enter summaries); tools record only names, not arguments; logs not written since the last
  harvest are not decoded; a half frame at the end of a session being written is skipped safely (decoded frame by frame; decoding the whole stream would also drop already-decoded frames in the same block).
  zstd is decoded by Node (`dsh_decode.mjs`; Python 3.11's standard library has no zstd), and Node uses the `dsh_node` config / `DSH_NODE` /
  PATH (DSH ships `resources/runtime/primary-runtime/dependencies/node/bin/node.exe`); the session directory uses `dsh_home` /
  `DSH_HOME` / `~/.dsh`. Field test on il2c's last 72 hours: read-only `harvest --source dsh` mined 13 tasks in 18 seconds;
- **schtasks output is decoded by console code page**: in UTF-8 mode (`-X utf8`), `text=True` decodes CP936 output as UTF-8,
  the reading thread throws `UnicodeDecodeError`, `stdout` becomes `None`, and "List scheduled projects" silently returns empty. The three call sites switch to
  `_run_schtasks` (OEM code page + `errors="replace"`);
- Packaging: `files` adds `lib/vendor/skillopt/skillopt_sleep/**/*.mjs` (`lib/**/*.js` does not include `.mjs`);
- Tests: added `test/skillopt-dsh-source.test.js` (multi-frame zstd + half-frame tail, project matching, injection and reasoning filtering, identity section stripping,
  skipping by modification time, CLI accepting `dsh`, schtasks UTF-8 mode);

## 0.4.102 - 2026-11-16

**DSH Desktop sidebar is missing the "Wenyuan Pavilion" entry (#26)**

- `package.json`'s `exports` adds `"./package.json"`. When the DSH Desktop host lacks `loader.internal`,
  `dsh-client-modules`'s `locatePkgJson` falls back to CJS `createRequire(baseUrl).resolve('<pkg>/package.json')`;
  this package did not export that subpath → `ERR_PACKAGE_PATH_NOT_EXPORTED` was swallowed by `catch {}` → the client row was silently dropped while the host half stayed normal,
  leaving no entry in the sidebar. The CLI host uses `loader.internal.resolveSync` and is unaffected.
- Tests: `test/manifest-locate.test.js` resolves the manifest and `./client` using the same fallback (`ERR_PACKAGE_PATH_NOT_EXPORTED` before the fix).
  `node --test` 345 pass / 1 skip.
- E2E (independent `DSH_HOME`, dsh CLI creates a new profile and installs the package): replicating the fallback decision on rc.1 / rc.2 / rc.3, 0.4.99 all `dropped`,
  0.4.100 all `kept`; the three hosts start with a session cookie, health reads back 0.4.100, the page manifest includes `dsh-ai-team/client.js`, and there are no client-modules errors.

## 0.4.101 - 2026-11-16

**Team progress: no waiting for clock times, no finishing early, personalities do not bloat, nightly loop actually runs**

- **Do not tie actions to the clock**: in il2c, the PMO replied "the judge has made a pact, the scoring point is tonight at 03:17 ... take a look at the results tomorrow morning",
  deferring something that could be run on the spot by 16 hours. Added `lib/runtime/deferral-guard.js`:
  - discipline section `ai-team:team-discipline` is injected into every team session via `systemPrompt.section` (PMO host, members, and subagents derived from them;
    identified by parent session, covering the first turn of member activation): act immediately, waiting must have boundaries, do not finish early, verify before claiming, plain Chinese;
  - on `agent/turn-stopping`, recognizes deferrals like "tonight/tomorrow morning/wait until 22:00/03:17 natural scoring", and `agent.steer` sends a correction to continue the same turn
    (at most once per turn, with an exit for "real clock dependency"; stopped projects are not pushed); diagnostic `team.deferral.steered`;
  - the recognition rules were calibrated on 7413 assistant replies from il2c: 4 hits were all true positives, while narratives of past times, "no need to watch", and continuous watching with a deadline did not hit;
- **An empty board no longer stalls**: the old `wave_done` prompt said "report only, do not start new tasks in this turn", and wave_done counted as the PMO having reviewed
  the situation, so scheduled advancement no longer triggered — il2c's board sat idle for 7 hours on 11-16. Now with auto-advance on, the next step is decided in the same turn after reporting (sharing one rule with
  `pmo_continue`, while the batch cap is still enforced by the card-creation gate); with auto-advance off, it only reports and states suggestions;
- **Personality length cap 600 characters**: il2c member personalities only grew (Xuance 58 → 2386 characters, stuffed with per-card lessons and waiting
  rules like "freeze the session tree while awaiting review, do not write"). `checkPersonality` is the sole validation for evolve / distill, rejecting over-limit values and requiring a full rewrite; the reflection prompt changes to a full rewrite and
  deleting waiting/freezing rules, and members already over the limit are told their current character count;
- **The nightly skillopt loop failed every night**: the vendored `scheduler.py` generated run.ps1 with `$ErrorActionPreference='Stop'` and
  `*>>`; under PS 5.1 the engine aborted at the first line of stderr, nothing was written to `cron.log`, and the task result was always 1. Changed to `Continue` during invocation,
  `2>&1` line-by-line logging, and `exit $LASTEXITCODE`; the skill states "scheduling is only a fallback; if you need the result, run `skillopt_run` now and read the exit code";
- Tests: added `test/team-discipline.test.js` (7 cases), `test/skillopt-scheduler.test.js` (Windows; removing the fix makes it fail);
  `test/pmo-voice.test.js` covers the wave_done prompts for auto-advance on and off;

## 0.4.99 - 2026-11-15

**Host boundary: defects found by two code reviews**

- **Plugin routes bypass the Connection trust fence**: the webServer carrier layer does no authentication or Host/Origin validation (official docs: "the carrier does not own authentication or
  Origin policy"); host built-in plugins (open-in-app, inspector) all call `ctx.connection.requestRejection(req)` at the route entry,
  and this plugin missed it — unauthenticated, untrusted-origin requests could read the board and execute commands as the Human. Field test on 0.4.98 / rc.3: cross-site `text/plain`
  POST returned 200, and the ledger went from 9 to 10 events. Now all `/ai-team` routes (including SSE) pass the fence first; rejected requests return 401/403 and do not enter handlers;
  if the fence service is missing, 503 is returned instead of silently letting requests through. `inject` declares `connection`; diagnostic `http.rejected.fail`;
- **Unloading before boot settles no longer leaves a ledger lock**: teardown closed the ledger only by `booted`, while `booted` is assigned only after boot settles — an in-flight boot
  opened a ledger that nobody closed and that afterward still reconciled, activated members, and started the PMO tick. The next composition in the same process read a lock with pid=this process and was permanently
  `E_LOCKED` (project ledger is locked by another writer), recoverable only by restarting the host. Now teardown waits for the in-flight boot; if already unloaded when boot settles, it closes the ledger it opened
  and stops wiring (diagnostic `boot.after-dispose`); unloading during the probe also stops;
- Tests: `node --test` **343 pass / 1 skip**; added `test/host-boundary.test.js` (2 cases; removing the fix makes them fail: fence cases, 401/403
  both do not enter the ledger, missing fence 503; unload case reproduces `E_LOCKED` 3/3);
- E2E (dsh CLI creates an independent profile `aiteam-boundary`, isolated DSH_HOME, installs the package from `npm pack`):
  - rc.1: unauthenticated 401, spoofed Host 403, cross-site POST 403 and ledger 9 → 9, command with session cookie 200;
  - rc.3: unauthenticated 401, spoofed Host 403, cross-site POST 403 (the rc.3 host does not print the token address in this environment, so the credentialed path was not tested);
  - the unload race could not be triggered in the field: these two hosts do not watch the profile config file, and the only runtime switch is the agent's `plugin_manager`,
    and the time window (about 100 ms) could not be held from outside; the deterministic unit-test reproduction is authoritative.

## 0.4.98 - 2026-11-15

**#18 audit review: five fixes confirmed real**

Each was re-checked against the real il2c ledger (7171 events) and current source code. The following are real:

- **Closed cards no longer wake members on Thread replies**: `thread/posted` wakeups did not check terminal states; of 1272 `thread_reply` wakeups on il2c,
  435 hit done/cancelled cards. Now replies on terminal / deleted cards only land in the Thread. Author reading uses the ledger's actual flat
  `payload.authorId` (self-wakeups were already blocked by actor, 0 in the real ledger; this removes dead code);
- **Pending redispatch revived**: redispatch judged busy from the ledger projection, where a member once session-bound was always running — in 2997 wakeups on il2c,
  `pmo_dispatch` was 0. Now busy is judged from real-time turns maintained by host `turn/start` → `turn/end`; at most 3 redispatches per card, interval ≥60 seconds,
  after which it goes to stall/escalate. The decision is extracted into the pure function `planDispatch` (`lib/host/pmo.js`);
- **Cards not requiring QA also get acceptance nudges**: `planTaskNudges`' review reminders previously applied only to `qaRequired` cards; `pmo/review` calls for
  non-QA cards the highest-ranked qualified reviewer (the same rule as `review_requested` at submission, and still not the executor or anyone who claimed);
- **Failure classification**: `codeOf()` is already uppercase while the billing regex was lowercase, so codes like `QUOTA` never matched; host transient codes without HTTP status
  (`SERVER` / `TIMEOUT` / `TRANSPORT` / `STREAM_CLOSED` / `EMPTY_RESPONSE`) previously all fell into UNKNOWN and were judged dead; now they retry on the same route;
- **Changing settings no longer renews the budget**: editing member profiles / member models / PMO settings no longer counts as Human intent (such edits were about 1/4 of Human
  intent events on il2c, each time resetting the autonomous continuation budget). `FOLD_STATE_VERSION` 7 → 8, old checkpoints are re-folded.

Review findings that were not substantiated or already fixed in earlier versions: `pmoMaxRounds` was not never-effective (il2c replay: 23 counts of opening a new batch on an empty board); the automatic rebuild path and
`autoReseatLimitPer30Min` were removed entirely in 0.4.95 (one member, one session); the top-level spec of `startActivation` was fixed in 0.4.93.

- Tests: `node --test` **341 pass / 1 skip**; added `test/issue18.test.js` (5 cases), `waker.test` adds a terminal-state Thread case;
- E2E (isolated DSH_HOME, rc.1 / rc.3): member does not claim per the card → after the turn ends `pmo_dispatch` redispatches once, the member then claims and completes
  one round; Thread replies on a canceled card trigger 0 `thread_reply` wakeups.

## 0.4.97 - 2026-11-15

**Renew team sessions: `project.team.renew` (Human, when the project is stopped)**

Official contract: the parent session's subagent directory records membership at creation and keeps it forever; the host has no delete API. il2c's old PMO carried 330 subagents due to self-healing rebuilds before 0.4.88;
since 0.4.95 it no longer grows, but existing ones can only be cleared by switching to a new PMO session.

- New command `project.team.renew`: available only when the project is stopped (409 while running). Creates a new PMO session (not continuing the old one) and records
  `team/host-bound`; all registered members are rebuilt once under the new PMO (initiated by the Human), with hints carrying the card the member holds and recent discussion;
  the old PMO is detached from the workspace and archived (`stopActivity`), and its old subagents are archived along with the lineage;
- `ensureParent(runtime, { fresh: true })`: discards the cached PMO handle, skips continuation and creates a new one directly (reusing the existing creation path);
- Diagnostics `team.renewed` (`errors` level, listing the old and new PMO and each member's old and new sessions) / `team.renew.fail`;
- Tests: `node --test` **335 pass / 1 skip**; `host.test` adds "rejected while running; after stopping, a new PMO, all members switched to new sessions, old PMO archived and
  detached from the workspace, new PMO enters the workspace" (old code fails);
- E2E (isolated DSH_HOME, rc.1 / rc.3): 12 subagents under the old PMO → 6 under the new PMO after renewal; the workspace has 7 sessions (new PMO + 6
  members) and the old PMO is archived; then starting the project and dispatching cards, all wakeups were delivered to the renewed sessions and cards completed a round.

## 0.4.96 - 2026-11-15

**Stop means stop: while stopped, the PMO and members can no longer wake each other with host built-in tools**

Field (il2c, 11-14 20:14): after the Human stopped, the plugin interrupted all members (effective: member turns ended with `aborted:user`), but the host immediately
delivered "Background subagent … was stopped before it finished" to the parent session (PMO); the PMO started a new turn and used the host built-in
`send_message` to send a "resume wakeup" — the member kept running for 25 minutes (submitted another card and ran 14 shell commands). The plugin's own wakeups
have a running-state gate, but built-in host tools bypassed it entirely.

- Added `lib/runtime/stop-guard.js`: installs a guard on `tools.guard`; while the project is stopped, PMO / member sessions of that project calling
  `send_message`, `subagent`, `subagent_fork`, `subagent_oar`, `ralph` are all rejected; the rejection reason goes back to the model ("stopping is the Human's
  decision, not an abnormal interruption; do not resume"). Running projects, other sessions, and other tools are unaffected;
- Diagnostic `team.stopped.blocked` (visible at `errors` level);
- Tests: `node --test` **335 pass / 1 skip**; `host.test` asserts guard rejection within the stop window (old code fails), added `stop-guard.test`;
- E2E (isolated DSH_HOME, rc.1 / rc.3): after the project stops, a member calls `send_message`; the tool result is rejection text and diagnostics contain `team.stopped.blocked`;
  also reproduced that stopping during a long single-member turn stops immediately (no new output within 3 minutes).

## 0.4.95 - 2026-11-15

**One member, one session: the plugin no longer automatically creates new subagents**

Official contract (`reference/subsystems/subagent`): resumable subagents are created only at the first `startActivation`; afterward everything uses
`subagents.sendMessage` — if running, the message is inserted; if offline, the host cold-recovers it, and the lifecycle belongs to SubagentManager. Previously, when a wakeup failed
(`NOT_RESUMABLE`), the plugin "self-healed" by rebuilding the session: il2c rebuilt 322 times on 11-12/13, and the PMO's subagent list grew to 330.
Now the rule comes first: a session is created only when the member has no session yet; continuation always reuses one; new sessions come only from the Human (manual rebuild, provider/model change).

- When the original session cannot be continued at wakeup: no new subagent is created; the member is marked failed (the waker does not wake it again, so no loop), and the Human gets a
  `member_failure` decision item (new failure category `session`), to manually rebuild or reuse the same session (`member.bind`).
  A session being busy (write handle busy) is a transient state, not a failure. Diagnostic `member.session.unresumable.fail`;
- After the runtime becomes available again (boot reconciliation): members with existing sessions rebind to **the same session** (`member.session.reused`) instead of force-rebuilding;
- Skill optimization review no longer force-rebuilds the judge session before review (old logic added one subagent per call);
- Removed config `autoReseatLimitPer30Min` (automatic rebuild no longer exists);
- Tests: `node --test` **333 pass / 1 skip**; `host.test` adds "`NOT_RESUMABLE` does not create a new subagent, member is failed,
  reusing the same session recovers" (old code fails), added `member-one-session.test`;
- E2E (isolated DSH_HOME): on rc.1 / rc.3, after moving the member session away and dispatching cards — the session directory count does not increase, the member is failed, and there is 1 Human decision item;
  full sequential task round on rc.1: PMO + 3 members with 4 sessions total, 6 wakeups all delivered to original sessions, each member bound to only 1 session.

## 0.4.94 - 2026-11-15

**After a member session is rebuilt, the old session is detached from the workspace**

When a member session cannot be recovered (`NOT_RESUMABLE` etc.), the plugin self-heals by rebuilding a new session, but the replaced old session remains attached under the project workspace.
The host has no API to delete sessions, so each rebuild left one more never-used session in the workspace list — in il2c field runs, on 11-12/13
self-healing rebuilt 322 times, accumulating 323 dead member sessions under the il2c workspace (`workspace.json` had 354 sessions, only 25 in use or belonging to the Human).

- `index.js` `activateMember`: after a force rebuild succeeds and the new session is attached to the workspace, call the workspace's `detachSession` on the old session;
  diagnostic lines `workspace.detach` (visible at `errors` level) / `workspace.detach.fail`;
- `member.autoreseat` diagnostic lines also record the triggering `failureCode` and wakeup `reason`, so rebuild causes can be distinguished afterward;
- Tests: `node --test` **332 pass / 1 skip**; `host.test` adds an "old session detached, new session attached" assertion (removing the fix fails);
- E2E (isolated DSH_HOME, rc.1 and rc.3): after `member.reseat`, the old session is absent from `workspace.json` and the new session is present, and diagnostics include a `workspace.detach` line.

## 0.4.93 - 2026-11-14

**Members can activate on rc.2+ hosts: `startActivation` now provides both flat and nested specs**

Starting with DSH rc.2, `SubagentActivationSpec extends SubagentStartRequest` — `parent` / `cwd` / `prompt` /
`agentPreset` / `agentOptions` are flattened at the spec's top level; rc.1 (desktop) still reads nested `spec.request.*`. The plugin provided only the nested
shape, so on rc.2 / rc.3 `spec.parent` was undefined, and every activation failed with "subagent creation requires the exact live
parent agent" (members, skill review, and skill optimization subagents were all unavailable).

- `lib/runtime/activation-spec.js` `activationSpec`: request fields are both flattened at the top level and kept under `request`; each host
  reads only its own fields and ignores the other copy (rc.1 / rc.3 source verified). Member activation, skill review (two places), and skill optimization — 5 call sites — all go through it;
- Tests: `node --test` **332 pass / 1 skip**; `member-activation` adds 1 dual-shape read;
- E2E (fresh isolated DSH_HOME, all members qwen, "write 2 sorting algorithms in js"): all three hosts rc.3 / rc.2 / rc.1 completed
  "PMO creates card → member activates and claims → submit → accept → wave_done report" within 2 minutes, then went silent (on rc.3, the ledger did not grow during 12 minutes of observation);
  rc.3 / rc.2 failures were only 2 registry-not-ready entries at startup, and rc.1 had 1 additional business rejection for duplicate claim. Before the fix, rc.2+ activation failed 100% of the time.
## 0.4.92 - 2026-11-14

**Concurrent meeting replies are no longer rejected: late replies are accepted and missed messages are brought back; if the PMO cannot be woken, no meeting is held**

During meetings/reviews, several members read the same Thread head and reply at the same time; the old rule (`baseSeq` must equal head, otherwise
`E_STALE_REPLY`) let only the first through, and the rest re-read, rewrote, and failed again — member quote: "all three replies were rejected for meeting concurrency";
r09 had 46 in one round, all failures from here. The replies themselves were not wrong, just late.

- `lib/domain/thread.js` `appendReply`: no longer rejects a lagging `baseSeq`; the entry records its own `baseSeq` and returns
  `missed` (entries added after the read); an ahead `baseSeq` is still `E_INVALID_ARGUMENT`. The `E_STALE_REPLY` error code is removed;
- `lib/host/member-tools.js` `reply`: when there are missed messages from others, return `missed` (body truncated to 2000 characters) and the hint "add another reply only if they
  changed your conclusion"; the member's own old posts are not counted as missed;
- If the PMO cannot be woken, no meeting is held (`lib/host/waker.js` `pmo/continue`): in r13 the PMO failed with AUTH, yet scheduled advancement still pulled the other 5
  members into a meeting, with nobody hosting and nobody closing it. Now when the owner cannot be woken (failed / retired / missing), the whole meeting is not planned;
- Tests: `node --test` **331 pass / 1 skip**; `waker` adds 1 no-host-meeting case, `domain` rewrites 1, added `thread-meeting` (three concurrent replies all land,
  latecomers get the two missed);
- E2E (isolated DSH_HOME, project "Sort-B" assigned one sorting task, 12 minutes): of 7 Thread replies, 2 were late (seq 4 based on 2, seq 5
  based on 3) and all landed; `E_STALE_REPLY` 0, `dispatch.fail` 0 (under the old rule these 2 would be rejected and rewritten).

## 0.4.91 - 2026-11-14

**Stopping interrupts member turns immediately; restarting no longer disturbs a silent team; bound PMO sessions enter the workspace at startup**

- Stopping interrupts immediately (`index.js` `interruptTeam`): the stop gate only blocked new automatic dispatch, while already-running turns kept working — in il2c field runs,
  after stopping at 12:34:20, Qinglan still submitted #100 at 12:39, and Xuance was still posting in #101 at 12:44. Now when a project switches to stopped, for each member
  it calls `subagents.interrupt(sessionId, {kind:'user', parentSessionId: PMO session})`: cancels current execution, keeps unclaimed inbox items,
  leaves Task status untouched, and after restarting, the heartbeat/inspection continues progress. rc.1's user authority check uses the direct parent session (without it, UNAUTHORIZED
  "belongs to another parent session", as observed in the first-round E2E), while rc.3 does not check that field. Diagnostic `team.interrupt` stays at the
  errors level;
- Bookkeeping events no longer count as Human intent (`lib/ledger/fold.js` `isHumanIntent`, `FOLD_STATE_VERSION` 6→7): when the plugin activates a member, it records `member/session-bound` as
  the Human (failures record `member/failed`), and records `member/distilled` after reflection. These were once treated as
  Human actions — every restart reactivating members reset the PMO budget and set `pmoNews` true, so silent projects each held a meeting within 1 second of startup
  (r10 restart re-verification: 1 advance per project + 5 meeting wakeups). The bounded budget and new-progress decisions share this one test; historical ledgers need no migration;
- The PMO session enters the workspace at startup (`index.js` startup repair): hosts before 0.4.90 never attached it, so it hung under "Ungrouped" in the sidebar;
  and `ensureParent` only ran on wakeup, so projects with `pmoAuto` off and an idle board never got there after a reload (il2c field: 7 members were in the
  workspace, only the PMO was missing). Now along with archive repair, `attachSession` is called for each project's `hostSessionId`; this only touches the registry and does not wake the session;
  old hosts with a mismatched cwd record `workspace.attach.fail`, and the next wakeup gets a new one via `ensureParent`;
- Tests: `node --test` **329 pass / 1 skip**; `pmo-quiet` adds 1 restart-bookkeeping case, `host` adds a stop-interruption assertion;
- E2E (isolated DSH_HOME): after detaching both PMO sessions from `workspace.json` and restarting → both workspaces reattached each; replaying the r10 restart ledger with the new fold,
  `pmoNews` is false before advancing (true with the old fold); a silent project had 0 advances and 0 meeting wakeups within 150 seconds of restart.
  Stop interruption: stop during a team lead turn → 6 members interrupted; 15 seconds after stopping, 0 member sessions wrote again; for a new project (new workspace),
  after startup the PMO session and member sessions belong to that workspace, and the sidebar shows them under the project group.

## 0.4.90 - 2026-11-14

**Core model lands: one PMO session per project, member sessions enter the project workspace; the PMO becomes the only speaker in the main stream (conversation first, then cards)**

Previously all projects shared one Team Host, which borrowed the Human's open root session as the parent: member child sessions hung under the Human's
chat with their cwd following that chat, and the whole team fell under "Ungrouped" in the DSH sidebar; members could not speak in the main stream, and "are you there"
was turned by the wake prompt into a Task, with results not returning to the conversation.

- One PMO session per project (`index.js` `ensureParent(projectRuntime)`, `lib/runtime/host-agent.js`):
  created/restored by the project workspace, **no longer borrowing the Human root session**; on restore, cwd is checked (both live and cold sessions), and a mismatch creates
  a new one; after creation, `bindHostSession` writes it back to this project's ledger, `attachSession` puts it in the workspace, and the title is
  "[project name] Wenyuan Pavilion · PMO". With no workspace, it directly returns `E_WORKSPACE_REQUIRED`;
- Lineage migration (`lib/ledger/fold.js`, `FOLD_STATE_VERSION` 4→5): when `team/host-bound` switches the PMO session, members with
  existing sessions are marked `routeStale` and rebuilt under the new PMO subtree on the next wakeup (otherwise `sendMessage` is
  rejected with UNAUTHORIZED);
- PMO speech (`lib/host/member-tools.js` `action=say`, project owner only): a main-stream milestone, optionally carrying `taskIds`
  as cards (`service.postStream` keeps only Tasks that actually exist);
- Wake prompts (`lib/host/waker.js`): Human messages are judged by the PMO — casual chat is answered with say and no card; work becomes a card and is announced with
  say; after the last card on the board is accepted, the PMO is woken to report (`wave_done`, with path/verification/card, no new work this turn);
  scheduled advancement first judges whether the goal is achieved; if so, say winds up without creating cards;
- No idle loops after goals are complete (`lib/ledger/fold.js` `pmoNews`, `FOLD_STATE_VERSION` 5→6): only Human events or a Task entering
  a terminal state count as new progress; once the PMO has been successfully woken to review the situation (pmo_continue / wave_done / human_message), it is consumed.
  Scheduled advancement on an empty board is allowed only with new progress, and the silent period logs `pmo.continue.quiet` once. r09 before the fix: after both projects
  finished, 35 minutes brought 8 advances / 40 meeting wakeups, the PMO repeatedly said "status unchanged", and wave_done and pmo_continue duplicated in the same second;
- Changing a model wakes only members with unfinished tasks in hand: idle members only record `routeStale` and are rebuilt at the next real wakeup (r08 fresh install,
  uniformly changing models idly activated 6 sessions);
- Tests: `node --test` **328 pass / 1 skip**; added `pmo-session` (4), `pmo-voice` (4), `pmo-quiet` (4),
  `host-agent` adds 2, `waker` adds 1.
- E2E (rc.1, isolated DSH_HOME, two projects in parallel with "3 / 2 sorts"): both PMO sessions are in their own workspaces,
  `workspace.json` has 7 sessions per workspace (6 members + PMO) with no cross-contamination; the sidebar has no "Ungrouped"; `route_changed` 0 times
  (0.4.89 fresh install in the same scenario: 6 times); the PMO creates a card and announces it in the main stream → reports artifacts and rerun results after acceptance → declares "no follow-up tasks",
  each project closes out with 1 card (0.4.89 with the same goal kept opening cards to 7 on its own).
  Rerun (including the silence fix, 25 minutes): per project human_message 1 → 1 card created → 1 wave_done report, then pmo_continue 0,
  meeting wakeups 0, E_STALE_REPLY 0, each diagnostic `pmo.continue.quiet` logged once, and the ledger stopped growing from 10:52.

Not covered: concurrent member replies in a meeting are still rejected with `E_STALE_REPLY` (after the silence fix, meetings no longer happen during wrap-up, but meetings in progress can still trigger it); rc.2+ `startActivation` parameter shape.

## 0.4.89 - 2026-11-14

**Bounded autonomy: after each Human action the team can autonomously continue at most `pmoMaxRounds` batches of tasks; heartbeats no longer mask stuck tasks (the second main cause of Issue #1)**

After a single "are you there", once the board emptied the PMO held a meeting every 10 minutes and invented the next batch of Tasks with no cap; after collecting results, the team lead
also kept creating cards on its own. Neither path was controlled, which was the other half of "7 hours / over two hundred subagents".

- Round definition (`lib/ledger/fold.js`, `FOLD_STATE_VERSION` 3→4, old checkpoints void and re-folded): one "round" =
  the new batch of Tasks members open after the board empties; PMO scheduled advancement and the team lead self-continuing share this definition. Any Human-authored event
  refills the budget; the Human's batch does not count as a round; only the Human refills the budget, members cannot refill it themselves;
- Gate (`lib/host/service.js`): when a member creates a card on an empty board and the budget is exhausted → `E_PMO_PAUSED`; PMO scheduled advancement
  checks the budget the same way (`pmoGate`). When exhausted, the ledger records `project/pmo-capped` and the main stream posts a milestone announcing the pause,
  once per budget, then silence. Human card creation is not limited;
- Config `pmoMaxRounds` (default 3, 0 = only the Human's batch);
- Heartbeat and inspection use separate clocks (`lib/host/pmo.js` `planTaskNudges`): the heartbeat checks whether the Thread is idle, while inspection (30 minutes)
  and escalation (60 minutes) check only whether Task status changes. Previously the executor's every heartbeat reply refreshed the only clock, so tasks stuck in
  in_progress would never escalate to the owner (measured 6 heartbeats per hour, endlessly);
- Tests: `node --test` **314 pass / 1 skip**; added `pmo-rounds` (6 cases: free batch, multiple cards in one batch not counted as a round,
  scheduled advancement and autonomous continuation sharing the budget, only the Human can refill, Human card creation unlimited, preserved across restart) and
  `pmo-nudges` (5 cases, including the r06 stuck scenario: 30-minute inspection, 60-minute escalation);
- E2E (rc.1, isolated DSH_HOME, cap 0): "are you there" → 1 card → accepted → PMO advancement blocked, main stream notified once,
  then 12 minutes with 0 wakeups, 0 new member cards, 0 rebuilds. Before the fix (only scheduled advancement gated), the team lead started 3 cards on its own 4 seconds after the pause
  and triggered 27 wakeups.

Not covered: "are you there" in the main stream is still forced into card creation by the wake prompt (conversation first, then cards); rc.2+ `startActivation` parameter shape.

## 0.4.88 - 2026-11-14

**Member wakeups go only through `subagents.sendMessage`, eradicating "wakeup means rebuild session" (one of the main causes of Issue #1)**

The old `wake()` cold-recovered offline members itself via `agents.resume()`, then used `sendMessage` for online members.
The recovery handle the plugin held was a write lease: on a member's second wakeup (the double wakeup from owner=assignee when creating a card, or a PMO nudge hitting a running turn),
the manager's cold recovery reported `NOT_RESUMABLE`; the Host took it as session corruption, aborted the turn, and rebuilt the member — the new session lost all context,
and the rebuilt session was rebuilt again by the next wakeup (200 rebuilds in 24h on the desktop field, 191 of them on rebuilt sessions).
`resumedHandles` is a Map created per runtime instance, always empty, so cleanup never took effect.

- `lib/runtime/member-runtime.js`: `wake()` has only one delivery path, `subagents.sendMessage` (official contract: the manager
  handles steering to running, starting idle, and cold-recovering offline subagents); online session delivery re-checks danger-full-access first;
  removed `activateDirect`, plugin-side `agents.resume`, and `trackHandle`;
- `index.js`: removed `resumedHandles` and its three dispose sites; automatic rebuild on `NOT_RESUMABLE` stays as a fallback within budget;
- Tests: `node --test` **303 pass / 1 skip**; added 3 regressions (does not call `agents.resume` even when available, cold → warm consecutive wakeups
  on the same session, explicit error when no subagent runtime), failing on 0.4.87;
- E2E (rc.1, isolated DSH_HOME): the team lead received 3 direct messages in a row; before the fix the session was rebuilt and lost memory, after the fix the session stayed the same and remembered the previous two replies;
  6 members at full capacity for 25 minutes: 64 wakeups, autoreseat / NOT_RESUMABLE / aborted turns all 0, session count constant at 7
  (before the fix, the same scenario had 14 sessions and 7 rebuilds in 40 minutes).

Not covered: unbounded PMO autonomous card creation; rc.2+ `startActivation` parameter shape.

## 0.4.73 - 2026-11-12

**Two fixes together: the block-scope defect that made skillopt_jobs crash on every run, and the failed terminal state not writing results.tsv**

Starting with the `reconcileWithLock` harvest block, the `skillopt_jobs` tool threw `ReferenceError: reconciledHere is not defined` on every run:
`const` was declared inside the `try` block while the check referenced it outside (the existing correct form in the same file's pmoTick branch hoists `let` beforehand; this deviated).
The tool stopped before the wrap-up loop, so the review-channel job's timeout/vote-collection branches never ran — jobs stayed in `judging` forever.

- `index.js`: the harvest loop changed to hoist `let reconciledHere = true` (following its own precedent at :889), restoring reachability of the in-flight skip criterion;
- Failed terminal states get rows: both fail branches in `job-runner.js` and the review-channel timeout/conflict branches in `index.js` now write `results.tsv` rows
  (same 10-column format, status=failed, note=reason, proposal_sha=- when there is no candidate) — previously only keep/revert wrote rows,
  so failed files on disk did not match the tsv row count (257-#60② checkpoint: header+1 row vs 3 files on disk);
- Tests: `node --test` **273 pass / 1 skip** (same as 0.4.72, zero regressions).

## 0.4.72 - 2026-11-12

**`bootstrap?project=<unknown id>` must return 404, not silently fall back to an active project**

After removing the archived project `prj_main`, a field test found: `GET /bootstrap?project=prj_main` returned 200 with the data of
**another project** — the route treated "the requested project was not found" as "no project specified". After deleting a project,
old links/bookmarks pointing at it would quietly show a different project, undetectable by the user.

- An explicitly passed project with no matching runtime returns `404 NOT_FOUND` (`project <id> not found`);
- Implicit requests without a `project` parameter behave unchanged (use the current/first project);
- Tests: `node --test` **273 pass / 1 skip** (management cases add HTTP assertions: unknown id → 404
  and `error.code = NOT_FOUND`).

## 0.4.71 - 2026-11-12

**A deleted default project is no longer silently resurrected**

Field: after removing `prj_main` from `projects.json` and restarting the plugin, it came back — `ProjectRegistry.load`
previously unshifted an entry "whenever the list lacks `prj_main`". So users could never delete this default project.

- The default project is seeded **only when there are no projects at all** (the first entry on fresh install); with other projects present, it is no longer conjured;
- When `activeProjectId` is missing, fall back to **the first real project** instead of hardcoding `prj_main`;
- Tests: `node --test` **273 pass / 1 skip** (adds 1 case: stays deleted after deletion; seeds the default project only for an empty list).

Note: this change supports "completely clearing the archived project `prj_main`" — before it, any deletion would be overwritten by the next
boot.

## 0.4.70 - 2026-11-12

**Wakeup failure classification extracted into a single implementation + archived projects no longer spam attach warnings**

0.4.69 wrote "write lease occupied" as a separate `wake.session-busy`, but the rebuild result already has
a `member.autoreseat` record, so that line is only for `full`-level diagnostics — by design, which also means it
should not be inlined in `index.js` with a regex check.

- Extracted `classifyWakeFailure(causeChain)` in `lib/runtime/wake-failure.js`: single implementation,
  unit-testable; only recognizes `active write handle`; other reasons (no continuation state / no preset
  projection / no cause) are all still `wake.fail`.
- Members of archived projects no longer attempt `workspace.attachSession`: the 2 old sessions of `prj_main` (archived) have cwd pointing at the old plugin data directory,
  so every boot necessarily produced a pair of `workspace.attach.fail`, while archived projects have no members working —
  such projects are handled by "change directory + rebuild sessions".
- Tests: `node --test` **272 pass / 1 skip** (adds 2 `wake-failure` cases: busy classification,
  other reasons not misjudged, including counterexamples with similar text like "write handle timeout").

## 0.4.69 - 2026-11-12

**`NOT_RESUMABLE` root cause confirmed: member session write handles were never released**

The cause field in 0.4.66 exposed the truth:

```json
{"ev":"wake.fail","code":"NOT_RESUMABLE",
 "message":"subagent \"330442f7-…\" is unavailable",
 "cause":"session \"330442f7-…\" is already owned by an active write handle"}
```

Chain: member turn ends → `sessions.get(childId)` cannot find the session → cold recovery → persistence finds the session **is still held by an active write handle** and refuses to issue a read lease → the outer layer folds it into `subagent "X" is unavailable` → the plugin rebuilds.

This is a **handle leak** on the Harness side (the session has been removed from the sessions service, but persistence's write lease was not released); the plugin cannot fix it directly, but we can stop treating it as an unknown failure:

- This reason is classified as `wake.session-busy` (without `.fail`, so the default release level no longer floods logs), with the rebuild path and context injection unchanged;
- Other reasons are still recorded as `wake.fail` with `code` / `cause` kept;
- Diagnostic probe conclusion: `persistence.stat` itself is normal (no `persistence.stat.fail`, no `service.missing.fail`), further confirming the problem is **write-lease occupation** rather than read capability.
- Tests: `node --test` **270 pass / 1 skip** (adds 1 case: handle occupation recognized, other reasons not misjudged).

## 0.4.68 - 2026-11-12

**Decisive probe: call the real `persistence.stat()` once after boot to expose the original error code**

Static analysis has narrowed `NOT_RESUMABLE` to the last possibility: the first real read in `sessionQuery.observeSession`, `persistence.stat(sessionId)`, throws, and the outer layer swallows it into `subagent "X" is unavailable`. Ruled out:

- Corrupted session file (frame-by-frame decompression: 87 events, descriptor `mode: "continuable"`);
- Directory key/file name not matching backend rules (recomputed with the backend's own `projectKey()`/`encodeSegment()`, exactly matching disk: `--E-works-il2c--` + `session.v4.jsonl.zstd`);
- Workspace not registered (all 7 member sessions are in `E:\works\il2c`'s `sessionIds`);
- Backend not mounted (`dsh-base` declared, host log `state: 'active'`).

- After boot completes, take any real session id from the ledger and call `persistence.stat()`:
  success writes `persistence.stat.ok` (`full` level), failure writes **`persistence.stat.fail`** (with `code`/`message`, visible at the default release level).
- Also fixed a startup regression I introduced: the probe initially referenced `booted` from the `ctx.effect` closure, which is a `ReferenceError` under the `apply` scope — the dry run immediately reported `boot.fail: booted is not defined`; changed to pass the session id as a parameter.
- Tests: `node --test` **269 pass / 1 skip**; dry runs verified both branches: `PROBE_STAT=ok` → `persistence.stat.ok`, `PROBE_STAT=fail` → `persistence.stat.fail` (the `.fail` line is persisted).

## 0.4.67 - 2026-11-12

**Startup probe: turn "key service missing" into one decidable line**

Continuing to trace `NOT_RESUMABLE`. Ruled-out hypotheses (all with evidence):

- Corrupted session file — frame-by-frame decompression of 87 events; `subagent/descriptor`'s `mode: "continuable"` is intact;
- Session not registered in workspace — all 7 member sessions are in `E:\works\il2c`'s `sessionIds`;
- Backend not mounted — `dsh-base`'s `cordis.patch.yml` declares `session-persistence-jsonl`, and host startup logs show `state: 'active'`.

The remaining suspicion focuses on **services unavailable at runtime**: `agents.resume` throws when `sessionPersistence` is missing
"cannot resume: session persistence is not configured", and `subagents.coldResume` directly returns `notFound` when the same
service is missing — both appear as the `subagent "X" is unavailable` we saw.

- At boot, probe `sessions` / `sessionPersistence` / `subagents` / `agents` / `workspaceRegistry`:
  if missing, write `service.missing.fail` (visible at the default release level); if all present, write `service.probe` (`full` level).
- Together with 0.4.66's `wake.fail.cause`, the next `NOT_RESUMABLE` will provide both the "service map" and
  "real error code/message", with no more guessing.
- Tests: `node --test` **269 pass / 1 skip**; dry runs show `service.probe` and
  `service.missing.fail` produced as expected (the fake ctx is necessarily missing them).

## 0.4.66 - 2026-11-12

**`wake.fail` carries the cause chain: the real reason for `NOT_RESUMABLE` is no longer swallowed**

Field review: all 118 `NOT_RESUMABLE` log entries over the past day said the same thing,
`subagent "X" is unavailable` — the outer error discarded the real reason (persistence cannot read the session /
descriptor not continuable / lineage check failed) attached to `cause`, making it impossible to locate. This round also confirmed
that these sessions themselves are healthy (after multi-frame zstd decompression, all 87 events and `subagent/descriptor`'s
`mode: "continuable"` are present), so the problem is in the outer read path, not the session content.

- Added `describeCauseChain()` in `lib/runtime/error-chain.js` (at most 4 levels, loop-safe,
  renders non-Error causes too), and the `wake.fail` line gains a `cause` field.
- Also verified and archived two "found but not defects":
  - `dispatch.fail` are all `thread.post E_STALE_REPLY` (the optimistic-concurrency guard rejects by design, and the hint allows direct action);
  - `workspace.attach.fail` dropped to zero after member session rebuilds (only 1 remains after restart, an old session from before the fix).
- Tests: `node --test` **269 pass / 1 skip** (adds 3 `error-chain` cases: chain with code,
  depth limit, loops and invalid causes).

## 0.4.65 - 2026-11-12

**Fix: rebuilt sessions still fall in the plugin data directory (the host session cwd is an old 11-09 value)**

After decompressing real session logs: of 34 new sessions in the last 3 hours, **30 had `cwd = %USERPROFILE%\.dsh\ai-team\default`** (the plugin data directory), and they were all child sessions of the same host session — that host was created on **2026-11-09**, and its recorded cwd was the old data directory. 0.4.43 fixed "use the project workspace when creating a new host", but **a persisted host is resumed on every boot, keeping the old cwd**, so all member child sessions inherited it; that is exactly the source of the hundreds of `workspace.attach.fail` per day.

- `ensureHostAgent`: after resume, compare `session.header.cwd` with the expected project workspace; if they differ, **dispose the old handle and create a new host** (path comparison ignores case and trailing separators).
- The failure line `host.resume.cwd-mismatch.fail` enters diagnostics (with `expectedCwd` / `actualCwd`), so the next boot can directly confirm whether it happens again.
- Side effects and self-healing path: after a new host's session id changes, existing members' next wakeup gets `NOT_RESUMABLE` → `member.autoreseat` rebuilds under the new host (an existing mechanism, no additional code needed).
- Also fixed a cleanup race in the `diag-sink` case (`rm` reported ENOTEMPTY while the diagnostic logger was still writing; changed to retry).
- Tests: `node --test` **266 pass / 1 skip** (adds 2 cases: a host with an old cwd is replaced and released; a matching cwd still resumes and case/trailing slash does not affect the decision).

## 0.4.64 - 2026-11-12

**No longer starting from zero after rebuild: cold-path prompts carry the current Task and recent conversation**

Field testing found `NOT_RESUMABLE` is **not** just a restart boundary: of 120 `wake.fail` today, 118 were this, occurring every hour from 00 to 11 (`thread_reply` 64, `pmo_heartbeat` 12, `pmo_meeting` 11...). Every failure rebuilds the member session = context reset, while the wake prompt had only one line of instruction, so members could only dig through `team` themselves.

- Added `describeTaskContext(state, taskId, { includeThread })` (`lib/host/waker.js`): renders from the ledger projection
  "[Current Task] #55 title [status]" + "[Recent conversation]" latest 3 (body truncated to 120 characters).
  **No new storage is added** — the data is already in `state.tasks` / `state.threads` / `state.members`.
- Only the cold path appends the conversation tail: when `member.sessionId` is not online (member's first activation, session not recoverable),
  `includeThread: true`; on the hot path the context is already in the session, and adding it just burns tokens.
- Rebuild prompts also reuse this context (the old wording "session upgraded… history migrated" changes to "session rebuilt…").
- Tests: `node --test` **264 pass / 1 skip** (adds 2 cases: the Task line is always present, the conversation tail only on the cold path;
  long conversations keep only the latest 3 with each line ≤130 characters).

## 0.4.63 - 2026-11-12

**Artifact wrap-up: README verification section and verification checklist version bump**

- README's "Verification" section was stuck at `node --test: 82 / 82` and referenced a `docs_check.mjs` that no longer exists.
  Changed to current facts: **262 pass / 1 skip**, dry runs on a copy of the real ledger, a checklist to verify after restart,
  per-file hash comparison of the npm artifact, and the two new observability capabilities from this round
  (`host.repair.ok` / `member.autoreseat`) and the diagnostic directory following `DSH_HOME`.
- README's first-use instructions are completed: the working directory editor pops up automatically with prefilled suggested values
  (config → current process directory → `~/works`), and a new project must specify a working directory.
- `docs/verification-checklist-after-restart` bumped to 0.4.63 and adds item 7, "Did self-healing and archive repair actually run?".
- No code changes.

## 0.4.62 - 2026-11-12

**Member session self-healing (`member.autoreseat`) enters the errors allowlist**

After the 0.4.61 field startup, the log had 2 `wake.fail` entries (`NOT_RESUMABLE`, `mem_lead`'s `pmo_escalate` and `mem_coder`'s `pmo_stall`) and corresponding probe lines, but **whether self-healing succeeded** was invisible — `member.autoreseat` only persisted at `full` level.

Verification: `mem_lead`'s session changed from `0089e9dd…` at failure to `ba86c955…`, showing self-healing did rebuild the session; but this "recovered" evidence was not visible at the default release level, and could only be inferred by comparing ids.

- `member.autoreseat` added to the `isErrorEvent` allowlist.
- Tests: `node --test` **262 pass / 1 skip** (`diaglog` 3 cases, adds assertions: self-healing lines are kept, normal progress lines are still filtered, preventing the `errors` level from degrading to `full`).

## 0.4.61 - 2026-11-12

**Diagnostic directory follows `DSH_HOME` + flushing a closed handle no longer reports an error**

0.4.60 field logs contained traces of tests (`E:/definitely-not-existing-dir-xyz`, `memberId: a1`, `boot.refused`): `defaultDiagDir()` used `homedir()`, while the plugin data directory used `dshHome()` (respecting `DSH_HOME`). So any isolated instance that points `DSH_HOME` at a temp directory (tests, temporary profiles) wrote diagnostic lines into **production logs**.

- `defaultDiagDir()` changes to `join(dshHome(), 'ai-team')`: behavior is unchanged when `DSH_HOME` is unset (still `~/.dsh/ai-team`), and when set it shares the data directory's source; blank values are treated as unset.
- `flush on a closed handle` is downgraded to `session.flush.skipped` (not an error event): after `turn/end` the handle is closed, so flush failure is normal, and recording it as `.fail` would make the default release logs look like they are always failing. Real flush failures are still `session.flush.fail`.
- Tests: `node --test` **261 pass / 1 skip** (adds 2 `diaglog` cases: `DSH_HOME` following and blank values, `session.flush.skipped` not in the error allowlist).

## 0.4.60 - 2026-11-12

**When `DSH_HOME` is relocated, the real profile directory must not become the suggested working directory**

In the 0.4.59 dry run (isolated instance pointing `DSH_HOME` at a temp directory), `suggested` reverted to
`%USERPROFILE%\.dsh\profiles\desktop`: now `dshHome()` points at the temp directory and no longer overrides the real
`~/.dsh`, so the desktop profile directory became a candidate again.
(Real machines are unaffected — 0.4.57 already returned `%USERPROFILE%` under the real `DSH_HOME`.)

- Exclusion roots change to deduplicated `[dshHome(), join(homedir(), '.dsh')]`, covering both relocation and real-machine scenarios.
- End-to-end reproduction of real-machine conditions (`cwd` = profile directory, `DSH_HOME` = temp directory): `suggested` =
  **`%USERPROFILE%\works`**.
- Tests: `node --test` **259 pass / 1 skip** (`default-workspace` 7 cases; adds a reverse assertion that "only excluding the relocated root still lets the
  real profile directory be selected", proving this test can really catch the defect).

## 0.4.59 - 2026-11-12

**Default working directory changes to the `~/works` subdirectory (no longer the home root)**

0.4.57 fixed the suggestion to the home directory `%USERPROFILE%` — the user ruled that out too: **the home root must not be used as a working directory; it must be a subdirectory under it** (`~/works`). Cross-platform behavior is decided by the caller's `homedir()` (Windows `USERPROFILE`, Linux/macOS `~`); this module only does `join`, without deciding the platform itself.

- Candidate order: config item → explicit cwd (must exist, not under `~/.dsh`, not a system directory) → **`join(homedir(), 'works')`**.
- `~/works` may not exist yet, and `project.workspace.update` accepts only existing directories: after boot resolves the suggestion, **create it** (on failure, no suggestion is given and startup is not blocked).
- Field test: `cwd=…\.dsh\profiles\desktop` → suggests `%USERPROFILE%\works`, not the home directory; created successfully.
- Tests: `node --test` **258 pass / 1 skip** (`default-workspace` 6 cases, adds "always a subdirectory of home, never the home root" and "no suggestion when home falls inside ~/.dsh").

## 0.4.58 - 2026-11-12

**Make "did archive repair run" decidable: `host.repair.ok` enters the errors allowlist**

After the 0.4.57 field startup, the diagnostic log (default release `errors` level) had **only** one `host.repair.deferred.fail` line (boot moment, `workspaceRegistry` not ready). Whether the repair ultimately succeeded was invisible at `errors` level — the success line was filtered by level, so this critical fix remained permanently "unknown whether effective".

- Added success line `host.repair.ok` (with `archived` count and first 5 sessionIds), registered in the `isErrorEvent` allowlist, **persisted at the default release level**.
- End-to-end verification (`.ptc/rounds/dryrun-real-ledger.mjs`, repository source + simulated registry ready + `diagLevel: errors`): the log had only `host.repair.ok` and `skillopt.skip.fail`, and `deferred.fail` was gone.
- Tests: `node --test` **257 pass / 1 skip** (adds 1 case: `isErrorEvent('host.repair.ok')` is true).

## 0.4.57 - 2026-11-12

**Fix the wrong default-directory suggestion exposed in 0.4.56 field runs: exclude all of `~/.dsh`**

After restart, `bootstrap.defaultWorkspace` returned `%USERPROFILE%\.dsh\profiles\desktop` — the desktop launcher's host process cwd is the profile directory, which is not the plugin data directory (`…\.dsh\ai-team\desktop`), so it passed 0.4.50's exclusion rule and was treated as the "suggested working directory". Using the profile directory as a project workspace is clearly wrong.

- `resolveDefaultWorkspace` adds `excludeRoots`; `boot` passes `[dshHome()]`, so the whole `~/.dsh` tree is no longer a suggested directory.
- Field test (real local paths): `cwd=…\.dsh\profiles\desktop` → suggestion falls back to `%USERPROFILE%`; without `excludeRoots` it still returns the profile directory (control).
- Tests: `node --test` **256 pass / 1 skip** (adds 1 case: profile directory skipped, empty returned when no usable directory exists under `~/.dsh`, explicit config rejected and subsequent candidates tried).

## 0.4.56 - 2026-11-12

**0.4.55 was blocked by npm staged review; release the same code under a new version number**

When first publishing 0.4.55, npm returned 409:

```
npm error 409 Conflict - Cannot publish over previously staged version "0.4.55".
```

That is, the line `+ @suifei/dsh-ai-team@0.4.55` only means "entered the staging queue", **not that it is listed**; the registry's `latest` stayed at 0.4.54 and the version endpoint returned 404. Future releases must be verified via the **version endpoint** (`/@scope%2Fname/<version>`), not by the `+` line.

- The content is identical to 0.4.55 (only the version number); no code changes.
- Also, this round did a dry-run verification with the **installed artifact** on a real ledger copy: `version=0.4.56`, both projects opened (23 / 54 tasks), `project.repair` reported `1..1208` with no gaps, and creating a project without a directory returned 400.

## 0.4.55 - 2026-11-12

**Batch 19: add end-to-end verification for "library failures enter diagnostics"**

After 0.4.54 introduced the shared failure sink, I only unit-tested the sink itself (mock sink) — I did not verify "once the plugin has installed the sink, does a real library failure get persisted?". This round fills that gap:

- Added `test/diag-sink.test.js`: seeds a **corrupted `projects.json`**, boots the plugin (real HTTP routes + real diag directory), and asserts that `registry.corrupt.fail` lines appear in the diagnostic JSONL with a `kept` path.
- **Control group verification**: temporarily replacing `installDiagSink(...)` with an empty implementation makes the case fail immediately (after waiting through retries it reports `registry.corrupt.fail must be persisted`); restoring it passes.
- Tests: `node --test` **255 pass / 1 skip**.

## 0.4.54 - 2026-11-12

**Batch 18: failures in library modules also enter the diagnostic log**

The 0.4.53 incident revealed a structural problem: library modules (`ledger` / `project-registry` / `host-agent` / `skill-provider` / `skillopt/jobs`) have no `diag` instance, so failures can only use `console.warn` — **not searchable in production**, and assertions cannot see them either.

- Added a shared failure sink: `installDiagSink()` + `reportFail(event, payload, consoleText)` (`lib/diaglog.js`). The plugin wires in the real diag at boot and unloads it at teardown (hot reload does not write to old instances).
- All 9 library-module `console.warn` calls now go through `reportFail`, with event names ending in `.fail` — the default release `errors` level keeps only `.fail` lines, so these failures **are now persisted**:
  - `registry.corrupt.fail` (corrupted projects.json renamed and kept)
  - `ledger.takeover.marker.fail`, `checkpoint.save.fail`
  - `host.unarchive.fail`, `host.model.persist.fail`
  - `skill.dropped.fail` (invalid frontmatter / invocation policy)
  - `job.file.unreadable.fail`, `job.overwrite.refused.fail`
- Index-layer `console.warn/error` stay as they are (19 places, each already next to a diag line).
- Tests: `node --test` **254 pass / 1 skip** (adds 1 case: shared sink writes, `.fail` naming, and no writes after unloading).

## 0.4.53 - 2026-11-12

**Fix a regression introduced in 0.4.52: PMO tick throws ReferenceError every round**

In 0.4.52's reconcile lock, the return value was assigned inside the `try` block (`const reconciled = ...`), while the "skip diagnostic" I added read it **outside** the `try/catch` — so every tick threw `ReferenceError: reconciled is not defined`, swallowed by the tick's outer `console.warn` into one log line: **the whole PMO dispatch and job harvest chain was down at the time**.

- Fix: hoist `let reconciled = true;` before `try`.
- **Added a guard**: `management` cases now capture `console.error` and `console.warn`, and after a normal flow no `[ai-team] … failed/error` is allowed. I made a control group for this guard: removing `let reconciled` makes the case fail immediately, and restoring it passes — the 0.4.52 bug was exactly an "all assertions green but logs reporting errors" escape.
- Tests: `node --test` **253 pass / 1 skip**.

## 0.4.52 - 2026-11-12

**Batch 17: project-level reconcile mutual exclusion + repair interval reporting**

- **Reconcile mutual exclusion per project**: the PMO tick and the `skillopt_jobs` tool harvest the same batch of jobs at the same time; both "read job state → write back", so concurrent runs let the later judgment overwrite the earlier result (`done` freezing and atomic writes are only fallbacks). Now a lock is taken per project directory, and the skipped side logs `skillopt.reconcile.skip` (`reason: in-flight`) instead of staying silent.
- **`ledger.repair()` reports the recovery interval**: returns `acceptedRange: { from, to }` and `seqGaps[]` (at most 20). A failed `appendMany` may leave a prefix on disk; saying "repaired" is not enough — operations needs to know up to which seq was accepted and whether there are gaps. The `project.repair` command passes this through.
- Tests: `node --test` **253 pass / 1 skip** (adds 1 case: `project.repair` on a healthy ledger returns no gaps).

## 0.4.51 - 2026-11-12

**Batch 16: unload gate (teardown no longer pierced by in-flight async chains)**

Async chains still in flight after plugin unload previously kept writing state:

- `ensureParent()` resolving a parent agent after unload: the handle stayed in the process and kept writing `team/host-bound` to every project ledger;
- activation completing after unload: `activations.set(...)` put the handle into an **already-cleared** table, and nobody disposed it;
- the 2s×30 retry window of archive repair kept running after unload and could recreate PMO timers after cleanup.

Now one `disposed` gate is used: teardown sets it in the first step; a late parent-agent handle is `dispose()`d immediately with `host.created.after-dispose`; a late activation is released immediately and returns 503 (`member.activated.after-dispose`); retry loops and timer creation check the gate first.

- Tests: `node --test` **252 pass / 1 skip** (this part is a defensive change with no new cases — no observable external behavior change; stated honestly in the report).

## 0.4.50 - 2026-11-12

**First use requires setting a directory first; creating a project requires specifying a directory**

Per the user's decision, reworked the default working directory product behavior (the 0.4.49 version "guessing a directory for the user" was wrong):

- **No longer auto-assigning a directory**. A fresh-install default project comes **without** a working directory; `bootstrap` returns
  `setupRequired: true` and `defaultWorkspace` (suggested value), and on first entry the client **automatically opens the
  working directory editor prefilled with the suggested value** — usable only after the user confirms.
- **Sources of the suggested value**: plugin config `defaultWorkspace` → host cwd → user home directory; excluding the plugin
  data directory and system directories (a desktop launcher's cwd may be the program directory). The logic is extracted to
  `lib/host/default-workspace.js` with independent tests.
- **Creating a project requires a working directory**: `project.create` rejects an empty directory at both the route and service layers
  (the route blocks first to avoid writing a registry record without a directory). Internal seeding (`payload.seed`)
  is the only exception — it first creates the "pending setup" default project, otherwise boot would be blocked by its own validation.
- **Registry and ledger stay in sync**: added `ProjectRegistry.setWorkspace`; at boot, old data where "the ledger has a
  directory but the index is empty" is back-filled (`project.activate` uses the index value to open a new runtime).
- Tests: `node --test` **252 pass / 1 skip** (adds 4 `default-workspace` cases; rewrites
  management cases to "first use → no directory → activation fail-closed → creating requires a directory";
  the remaining cases' `project.create` add real directories).

## 0.4.49 - 2026-11-12

**The default project must have a working directory + R-18 event history wiring**

User field testing pointed out two product defects:

1. **The fresh-install default project has no working directory**. `ProjectRegistry.load` synthesizing the default project only gave it a name, leaving `workspacePath` empty — member session cwd fell into the plugin data directory (`workspace attach` was rejected, and members actually worked in the ledger directory). Now:
   - the default project carries a default working directory at creation;
   - sources of the default directory, in order: **config item `defaultWorkspace`** → **host cwd** → **user home directory**, excluding plugin data directories and system directories (a desktop launcher's cwd may be the program directory);
   - upgrade path: still-blank projects (no tasks, no conversation) get the default directory automatically at startup; **old projects with content are left alone** — use "Change Directory" in the UI to set it;
   - `bootstrap` exposes `defaultWorkspace`, and the new-project dialog prefills from it (previously an empty input, so users had to type it themselves to create);
2. **R-18 task event history was never requested**: the client has an `openTaskEvents` function and a render block, but **no call sites**, so the endpoint sat idle on the host side. The Thread panel adds a "Task Event History" button (loaded on demand), clearing old data when switching tasks.

- Tests: `node --test` **247 pass / 1 skip** (updates 1 existing case: the default project must now have a working directory; activation fail-closed is verified on a new project without a directory; adds 1 R-18 wiring contract case).

## 0.4.48 - 2026-11-12

**Batch 15: review cards no longer have orphan windows + removing a piece of dead code**

- **Persist the job as soon as the card is created**: previously `startReview` (create card + deliver N review requests) only called `writeJob` after everything completed. If the process crashed after creating the card but before writing the job, the card existed but no job record referenced it — the vote-collection loop only recognizes jobs with `state === 'judging'`, so this card would stay pending forever, repeatedly waking the judge via the PMO. Now `startReview` accepts an `onCard(reviewTaskId)` callback called **before delivering requests**; the caller writes a job carrying `reviewTaskId`. If it crashes mid-way, the next round still reads the card id from the job, and the timeout terminal state closes it out.
- **Removed unreachable code**: the success branch of `skillopt_optimize` was immediately followed by a second `return [...]` (leftover from the first edit), which could never execute.
- Tests: `node --test` **246 pass / 1 skip** (adds 1 case: `onCard` must be called before any review request is delivered).

## 0.4.47 - 2026-11-12

**Batch 14: right-side hints are no longer lost**

- `rightNote` written by `sayRight` was rendered only when the Thread panel was open: messages such as handoff document paths, archive failures, and batch-cancel failure summaries **were effectively lost** when the panel was closed. Now the same sentence also pushes a toast (visible), and the right panel works as before.
- Tests: `node --test` **245 pass / 1 skip** (adds 1 structural contract case: `sayRight` must also call `pushToast`).

## 0.4.46 - 2026-11-12

**SDK conformance check (reading runtime contracts with cordis_inspect) + fixing preset-name resolution**

Using `cordis_inspect` to read host service signatures directly (more authoritative than docs), checked each API used in recent plugin changes:

| Call | Contract | Conclusion |
|---|---|---|
| `subagents.startActivation({ provider, label, request: { cwd, agentPreset, prompt, parent, agentOptions }, signal, delivery })` | `SubagentActivationSpec` / `SubagentStartRequest` | ✅ Matches |
| `subagents.sendMessage(parent, sessionId, content, { signal })` | `content: ContentBlock[]` | ✅ Matches (`wake` already constructs the content block array) |
| `agents.resume({ resumeSessionId, parentAgent, setup? })` | `ResumeAgentOptions` | ✅ Matches |
| after cold recovery, `handle.agent.followup(message)` | loop's `followup(input)` → `send(input,'next-turn',true)` | ✅ Exists (and is already guarded by `typeof`) |
| `workspace.attachSession(sessionId)` | `Workspace` method | ✅ Matches |
| `workspaceRegistry.resolveByPath / create` | same-named methods | ✅ Matches |
| `skills.registerProvider(factory)` → disposer | returns a disposer, no invalidate | ✅ Matches (converged on this in 0.4.36) |
| **`permissionPresets.list()`** | **does not exist**; the directory is `catalog()` → `{ options: [{ value, name }] }` | ❌ **0.4.30's "configurable preset name" never actually took effect** |

Fix: `resolveTeamPreset` now reads `catalog().options[].value` (`list()` remains as a compatibility fallback). It had always taken the fallback branch before, so when a deployment renamed `danger-full-access` it still threw and the guard still rejected every member tool call.

- Tests: `node --test` **244 pass / 1 skip**; the `permission-guard` fixture changes to the real `catalog()` contract.

## 0.4.45 - 2026-11-12

**Batch 13: retirement vs activation concurrency, job list read-back**

- **Retirement is not overwritten by activation failure**: when a member is retired while activation is in progress, `bindMemberSession` rejects with retired; an unconditional `failMember` in catch would rewrite retired as failed, even though retirement is terminal (afterward `member.bind` can still revive the member). Now failure is recorded only for members still on the roster, and the retirement case only keeps one `member.activate.aborted` diagnostic.
- **`skillopt_jobs` no longer prints the pre-call snapshot**: a job just judged keep/revert/done in this call still showed `judging` with no verdict in the output — the opposite of reality. Reads again before printing.
- Tests: `node --test` **244 pass / 1 skip** (the skipped case is a directory junction case that this sandbox cannot create, marked with `t.skip`).

## 0.4.44 - 2026-11-12

**Batch 12: report paths judged by realpath, wake dedup keys evicted per project**

- **Junctions can no longer bypass the workspace restriction**: `backfillHumanMentions` only did lexical containment checks, so a junction/symlink inside the workspace pointing outside was treated as "inside the workspace", effectively leaving a channel to "read any host file". Now both sides take `realpath` before comparing (falling back to lexical parsing only if unavailable).
- **Wake dedup keys evicted per project**: window eviction compared all keys against the **current project's** ledger watermark, so keys just created in projects with lower watermarks were deleted in bulk, and those wakeups were planned again.
- Tests: `node --test` **244 pass / 1 skip** (the skipped case is a junction case — this sandbox does not allow creating directory junctions; explicitly marked with `t.skip` rather than pretending it passed).

## 0.4.43 - 2026-11-12

**Fix: member session cwd falls in the plugin data directory (workspace attach fails)**

Symptom (measured on another machine with 0.4.39):

```
[ai-team] member session workspace attach failed: cannot attach session '04109981-…'
  to workspace 'D:\works\jsvm': its cwd resolves to 'C:\Users\…\.dsh\ai-team\default'
```

- **Root cause**: when the Host session (the member's parent session) was created, its `cwd` used `booted.dataDir` (the plugin data directory); members as child sessions inherited this cwd, so `workspace.attachSession` judged "session cwd is not in the target workspace" and rejected; members had in fact been working in the data directory all along.
- **Fix**: the Host session's `cwd` changes to **the current project's workspace** (`state.projects[active].workspacePath`), falling back to the data directory only when absent.
- **Diagnostics**: the attach-failure warning adds `projectId` and gives the repair action directly — `team member.reseat` (cwd does not change with attach, the session must be rebuilt) — otherwise the user only sees a warning line.
- Tests: `node --test` **244/244**.

## 0.4.42 - 2026-11-12

**Batch 11: checkpoint recovery usable, activation single-flight, PMO gates use real-time snapshots**

- **`recoverCheckpoint({save:true})` always threw**: recovery replays the projection to head, but writing still used the old state's watermark, so the new validation immediately judged `E_CHECKPOINT_STATE_MISMATCH` — this recovery branch had never been usable (also uncovered by tests; confirmed by probe). Now after replay, `lastSeq/lastHash` are aligned to head, and the returned state matches the watermark.
- **Activation single-flight actually works**: `prompt: await wakePrompt(...)` was written in `activateMember(...)`'s arguments; the await yielded before the single-flight table was registered, so two concurrent wakeup plans each started an activation (two child sessions). Changed to reserve synchronously first, then await inside.
- **PMO gates use real-time snapshots**: the `pmoAuto`/`archived`/`runState` gates read the project snapshot from **before** `await reconcileJobs`; if the Human disabled PMO or stopped the project during harvest, this tick still kept writing to the ledger. Now it re-reads after await.
- Tests: `node --test` **244/244** (adds 1 case: `recoverCheckpoint` can write the checkpoint it just replayed).

## 0.4.41 - 2026-11-12

**Batch 10: harvest idempotency, handle reclamation, atomic alias writes, automatic-answer boundaries**

- **Harvest is recoverable**: crashing between `applyLiveAtomically` and "write results/terminal state" previously made the next round judge live ≠ before as conflict — a successful `keep` was judged failed. Now it first checks "live already equals candidate" (`alreadyApplied`) for an idempotent finish, and records `decision/backup/applyingSince` in the job record before changing live.
- **Retirement/leaving reclaims cold-recovery handles**: `resumedHandles` and `activations` were registered separately, and previously only the latter was reclaimed, so cold-recovered member sessions stayed in the process forever.
- **Atomic writes for People Pool aliases**: write a temp file then rename; and **read failure no longer overwrites as an empty table** — on a corrupted file it returns 409 so the user fixes it first, instead of clearing existing aliases.
- **Automatic answering answers only decisions with questions**: escalation items generated by a member's fatal failure have no `questions`, and automatic answering would mark them `resolved` with a generic phrase, so the Human never sees the real failure.
- Tests: `node --test` **243/243** (adds 1 case).

## 0.4.40 - 2026-11-12

**Batch 9: dependency reachability, ledger repair entry, job state machine, unified vote parsing**

- **Dependencies cannot point to deleted cards**: deletion is a tombstone, while dependency checks only recognize `status === 'done'` — pointing at a deleted/cancelled card leaves the new card **permanently** blocked with no repair command. `task.create` now rejects such `blockedBy`.
- **`project.repair` command**: `ledger.repair()` previously had no production call site, so after poison the only option was restarting. Added a Human-only command returning `repair`/`repairs`/`events`/`stateLastSeq` and logging `ledger.repaired` diagnostics.
- **Three job state machine fixes**: ① `deps.vcs.backup` is not present on every adapter (git does not have it), and calling it blindly throws TypeError and leaves the job stuck until TTL; ② `plan.next` was computed before the switch, so writing back revived a job just judged dead into `judging`, and the next round wrote a false record from an unapplied candidate; ③ `rollback` unconditionally wrote the stale `before` back to live, overwriting manual edits made during review — now it first verifies live is still the candidate text.
- **Unified vote parsing**: the review channel used its own "first `{` to first `}`" regex, which counted template echoes as votes and discarded whole votes when the body contained `}`. Now it reuses the judge's balanced-scan parser and keeps `orderId`.
- Tests: `node --test` **242/242** (adds 4 cases).

## 0.4.39 - 2026-11-12

**Round 3 (adversarial re-review) regression fixes**

Three independent reviews raised 19 items on `b64b4ae..HEAD`; 10 have been fixed:

- **Projection version must increment**: I changed fold semantics (takeover no longer writes claimHistory, owner change syncs ownerId) without bumping `FOLD_STATE_VERSION`, so old checkpoints were trusted with zero-tail acceptance — after upgrade, "the former owner still passes isLead" and "the takeover successor is still excluded from acceptance candidates" were retained permanently. Now **v3**, old checkpoints are voided and re-folded.
- **repair fixed only segment files**: the facade `repair()` returned the writer result without re-folding state/events, so `state.lastSeq` stayed at the pre-repair watermark; after the next append, intermediate events never entered the projection, and zero-tail acceptance froze the gap. Now it re-reads from disk and rebuilds with `fold()`, also writing a checkpoint.
- **Migration gate**: previously it only judged by "the target has less data", so starting a CLI from `--profile ai-team` would move desktop's `ai-team/default` wholesale into that profile. Now **only** the `argv-path` source (desktop launcher) is allowed to trigger migration; `resolveProfile` returns the source too.
- **Migration rollback**: when the second rename fails, the target has already been moved away; the original implementation returned `kept` while the target disappeared, and the next boot rebuilt the registry from an empty directory. Now failure restores the target.
- **Author contract**: `bootstrap`'s `stream[].author` was sent as a string in the previous version, while the client reads `item.author.kind/.name` — authors still showed "—". Now it sends `{ id, kind, name }`.
- **PMO automatic answering enters the lock**: `autoAnswerDecision` reads head → allocates seq → appends; when concurrent with `thread.post`, the same seq is silently dropped by fold, so an explicit Human decision could be replaced by an automatic decision.
- **Card creation validation no longer causes false positives**: only validates an **explicitly passed** `ownerId`; the default owner (a retired Project owner) no longer blocks the entire workbench card-creation entry.
- **Dependency validation**: `blockedBy` uses `Object.hasOwn` (prototype-chain keys no longer count as "existing").
- **Decision terminal state** adds `done`.
- **Alias value tolerance**: non-string values in `people-aliases.json` no longer cause `/api/people` to return 500.
- **Judging jobs after migration**: `job.project` is an absolute path, so exact comparison after migration failed and these jobs were skipped forever; now matching falls back to project id.
- Tests: `node --test` **239/239** (adds 4 cases: source gate, migration rollback, alias tolerance, explicit owner validation).

## 0.4.38 - 2026-11-12

**Medium-risk batch 8: skill roots, decision serialization, failure-escalation deduplication**

- **Member skills are no longer silently absent**: `loadSkillContext` only looked for `skills/` under one root, while the caller passed the **project ledger directory**, which never has a `skills/` underneath. Now multiple roots are supported: workspace `.dsh/skills`, user `~/.dsh/skills`, and the plugin data directory in order.
- **Decision commands serialized**: `decision.request` / `decision.answer` now join `runExclusive` like task commands — `answerDecision` previously still did "read headSeq → allocate seq → append" outside the lock, and concurrent runs silently dropped the same seq in fold while both sides returned success.
- **Failure escalations are no longer swallowed by the member's own decisions**: the escalation item's dedup key used `ref.memberId`, while the field of the same name in `requestDecision` means "requester" — as long as a member had one pending decision of their own, their fatal failure would never generate an escalation item again. Now escalation items carry `ref.kind = 'member_failure'` + `ref.failedMemberId` and dedup by their own fields (old data is also handled compatibly).
- Tests: `node --test` **235/235** (adds 2 cases).

## 0.4.37 - 2026-11-12

**Medium-risk batch 7: review card closure, job terminal states, ghost members, retry budget**

- **All three review-card terminal states close out**: the success path used to close the review card, but the timeout and conflict failure paths did not — the card stayed pending forever, entered the PMO's active set, and was repeatedly woken by heartbeat/stall/escalate to the judge. Now closure is extracted into one `closeReviewCard` shared by all three paths.
- **done cannot be rolled back**: with concurrent vote collection/harvest, a later judgment could overwrite a done job as failed (afterward TTL and statistics follow the wrong state). `writeJob` now refuses to overwrite done with a non-done state.
- **Ghost members and ghost dependencies**: `task.create` previously did not validate `ownerId` / `assigneeId` / `blockedBy`; nonexistent ids were written directly into the projection with no repair command — a card stayed permanently under a nonexistent person, or permanently blocked by a nonexistent dependency. Now it goes through `requireMemberRef` (shared implementation with `taskCommand`).
- **Retry budget counted per request**: `retryDecision`'s `attempt` previously passed `member.attempts` (the member's **lifecycle** failure count), so route-change indexes were skipped and the budget was exhausted early by historical failures. Changed to consecutive failures per session + 10-minute window.
- Tests: `node --test` **233/233** (adds 3 cases).

## 0.4.36 - 2026-11-12

**Medium-risk batch 6: PMO tick crash, duplicate decisions, takeover not polluting acceptance eligibility, retirement terminal state**

- **PMO tick no longer throws TypeError every round**: `autoAnswerDecisions` returned the number `0` when the Human was missing, and the caller iterated it as an array, throwing TypeError; the whole tick was interrupted and repeated every round. Changed to return `[]`.
- **Duplicate decisions rejected**: `answerDecision` had no terminal-state precondition, so submitting again to a decision item already `resolved`/`dismissed`/`superseded` was accepted, writing duplicate Thread replies while ack still returned the old answer.
- **Takeover no longer pollutes acceptance eligibility** (INV-07): `task/taken-over` wrote the successor into `claimHistory`, and `isReviewCandidate` excludes people in `claimHistory` — so the successor was permanently ineligible to accept cards under their own name. Takeover facts are now recorded via the existing `takeoverHistory`.
- **Retirement is terminal**: `member.fail` and late `recordMemberFailure` no longer accept retired members (previously retired was rewritten as failed, after which `member.bind` could revive the member).
- **Removed dead code**: `installFileSkillProvider` handled the case "`registerProvider` may return invalidate", while the SDK contract only returns a disposer — that branch was unreachable and has been converged to the contract.
- Tests: `node --test` **231/231** (adds 3 cases; also updates 1 existing assertion per INV-07).

## 0.4.35 - 2026-11-12

**Medium-risk batch 5: namespace, poison recovery, majority vote, concurrent claims**

- **Profile namespace resolution**: the desktop launcher passes the profile directory as a **positional argument** (`… <dsh-root> …\.dsh\profiles\desktop …`), while the old parser recognized only `--profile <name>`, so the desktop profile's ledger all fell into `ai-team/default/`. Now `--profile x` / `--profile=x` / positional paths / `DSH_PROFILE` are all recognized.
- **One-time, reversible namespace migration**: fixing only the parser would leave existing data in `default/` (the team would vanish from the UI). At startup, if the old namespace has significantly more data than the target namespace, the old directory is renamed into place, and existing target content is renamed to `*.superseded-<ts>` and kept; no files are deleted.
- **A recovery path after poison**: a failed rollback marks the writer poisoned, with an error message suggesting "close and open it again", but no production call site called it. `repair()` now rebuilds from disk truth and then **removes poison** (returns `recoveredFromPoison`), without waiting for a restart.
- **Review re-judgment uses majority vote**: the review channel originally required **unanimous** votes, contrary to `decideByMajority`'s minimum-valid-votes contract — one missing vote meant waiting 30 minutes before judging failed. Now the threshold is "half the expected votes (rounded up)", and `required` is also based on expected votes (previously based on received votes, so 2/3 would degenerate to one vote deciding).
- **Task commands serialized**: `claim/submit/accept/...` and 12 other write commands were not inside `runExclusive`, so "read projection → judge → append" could pass concurrently on both sides, and the same member could hold two in_progress cards at once (breaking INV-05, and the projection would not self-heal).
- Tests: `node --test` **229/229** (adds 4 `namespace` cases, 1 poison recovery case, 1 majority-vote case, 1 concurrent-claim case; the concurrent one was confirmed with a control group that "reverting the fix makes it fail").

## 0.4.34 - 2026-11-12

**Person binding: merged rows show the target name**

- The People Pool aggregates the same person by name (same name across projects becomes one row); "person binding" merges **different names** together. The previous version had fixed normalization, but the merged row's name came from "the first member in iteration order" — after binding "Baili" to "Baiyan", the two rows did merge into one, but the displayed name was "Baili". Now merged rows always use the **alias target**: the row resulting from `X → Baiyan` is called "Baiyan", regardless of iteration order.
- Tests: `node --test` **222/222** (adds 1 case: the target name is still shown when the bound name sorts first).

## 0.4.33 - 2026-11-12

**Medium-risk batch 4: acceptance gates, permission lineage, skill filtering, atomic job writes**

- **Human acceptance must also pass the QA gate**: `accept`'s checklist validation previously ran only when `reviewer !== null` (an Agent), while the Human is the only reviewer in the UI — `qaRequired` cards could pass with zero checks, and unvalidated `checks` were written to `task.qaChecks` as-is. Now it applies to all reviewers; submitting checks without a checklist is rejected.
- **Changing the owner also changes permissions**: `project/owner-changed` updated only `ownerMemberId`, leaving `ownerId` at the original; `isLead` ORs the two, so the **former** owner kept lead permissions. Now both change together.
- **Skill catalog filters by `invocation.modelInvocable`**: `SkillSummary` keeps the switch under `invocation`, but it previously read the top-level field (always undefined), so skills with `disable-model-invocation` were still written into member prompts.
- **Atomic job file writes**: `writeJob` changed from bare `writeFileSync` to "write temp file + rename", so an interrupted process no longer leaves a half JSON file (a half file makes the next tick misjudge success as conflict failed).
- **Rubric counts no longer inflated by capture groups**: `String.match` with capture groups returns an array containing groups, so one hit was counted multiple times and dim3 scores were systematically inflated. Changed to `matchAll`, counting only full matches.
- Tests: `node --test` **221/221** (adds 5 cases in `test/audit-medium-batch.test.js`).

## 0.4.32 - 2026-11-12

**Medium-risk batch 3: frontend stream recovery, duplicate submission, person binding**

- **A broken stream no longer pretends to reconnect**: `EventSource` retries on its own only for transient failures; once judged dead (`readyState === CLOSED`, e.g. server 4xx/5xx), the browser stops trying while the UI still shows "reconnecting automatically…". Now the frontend rebuilds the event source with 2s→30s backoff, clears timers on unmount; on receiving a frame it clears the disconnection notice and shows recovery.
- **Duplicate submission**: sending and replying share one in-flight guard — rapid Ctrl/⌘+Enter or double-clicks no longer write two identical messages/replies.
- **Person binding really merges**: the UI submitted the "bind to whom" name as `personId`, while the aggregate bucket key is `name:<name>`, so the alias landed on `person:<name>`, the two rows never merged, yet the UI reported success. Now the server normalizes alias targets to `person:<id>` / `name:<name>`, aggregation also treats bare names as `name:`, and historical data files take effect without rewriting.
- Tests: `node --test` **216/216** (adds 3 `client-contract` structural contract cases, 2 people-alias cases).

## 0.4.31 - 2026-11-12

**Medium-risk batch 2: Host session recorded in ledger, report path discrimination, PMO decisions follow recommendations**

- **The Host session is now actually recorded**: `bindHostSession` existed but was called only on "first creation" — selecting an existing root session from `roots()` or switching the parent to another root session never wrote it, so `state.hostSessionId` stayed empty, archive repair sweep could not see it, and after a parent change `sendMessage`/cold recovery directly got `UNAUTHORIZED` with no self-healing. Now every time a Host is resolved it rebinds idempotently to the current state, leaving diagnostics on failure.
- **Report paths judged by existence**: a Thread often gives an example first and the real path later, and may append a template at the end. Now it prefers the one that **really exists**, falling back to "the last mention" only when none exist, no longer led astray by a trailing template or old draft.
- **PMO decisions follow the recommendation in the question**: an explicit `recommendation` first matches by option letter (`suggest A` ↔ `A. …`), then bidirectional containment; only when that fails does it fall back to keyword scoring. Previously keyword scoring could let "suggest A" be chosen as B.
- Tests: `node --test` **211/211**.

## 0.4.30 - 2026-11-12

**Medium-risk batch: wake path convergence and configurable permission preset**

- **Wakeups have only one source**: removed the second wakeup planning after an HTTP command returns — `dispatch`'s return value has only the projection, no events, so that path either computed no plan or woke repeatedly with different dedup keys than the ledger event path.
- **No more having people accept their own work**: `pmo/review` previously called **all** QA members, including the assignee who just delivered and anyone who had claimed this card; now excluded by `isReviewCandidate`.
- **Inbox wake branch fixed**: the ledger writes a flat payload (`itemId`/`memberId`/`ref`), but the waker read `payload.item`, so the branch never fired; notifications waiting for someone now actually wake the recipient.
- **Permission preset names no longer hardcoded**: `danger-full-access` is only a conventional preset name; when a deployment renames it, `set()` throws and the guard then rejects every member tool call. Now it resolves "conventional name → first full-access preset in the table", with both entry points (guard and member runtime) sharing one resolver.
- Tests: `node --test` **206/206**.

## 0.4.29 - 2026-11-12

**Round 2 audit batch 3: member wakeups and archive repair completed**

- **Second wakeup no longer loses context**: the AgentHandle from cold recovery is now remembered by the runtime itself; previously, after the session went live, the second wakeup fell back to `subagent.sendMessage`, the manager did another cold recovery and failed with `NOT_RESUMABLE`, triggering a forced rebuild at the upper layer and losing member history (fallback and cleanup now happen only when the handle is invalid).
- **Archive repair covers member sessions themselves**: the sweep previously handled only the host generation; when a member session was archived separately, that member stayed permanently `blocked` every turn. Now the member session itself is also a victim.
- **Roots() fast path also unarchives**: when the selected Human root session is archived, member lineage is permanently rejected by the gate, and the sweep could not see it because there was no hostSessionId.
- **Panel author name**: `bootstrap`'s stream projection adds `author` (the client reads `item.author`, while the ledger only has `authorId`), so the main conversation and Thread no longer always show "—".
- **Decision table section numbers**: recognizes Chinese numerals (the character for six), so a decision table written with a Chinese ordinal section heading (written as `## Six, …` in translation) no longer fails to parse questions.
- **Wake prompt truncation**: Human bodies in the Main stream are truncated to 2000 characters, so 1MB-scale pastes no longer enter the Project owner's context whole.
- Tests: `node --test` **203/203**.

## 0.4.28 - 2026-11-12

**Round 2 audit: 8 HIGH issues + workbench 409 fix**

- **Workbench unreachable (409)**: `bootstrap` once judged existence using the "filter out archived projects" list, so a project present in the ledger but archived was reported as `E_NOT_FOUND`, contradicting `board()`/`quadrants()`; when the current active project was archived, `booted.activeProjectId` still pointed at the archived ledger, and after refresh the workbench stayed on an error page. Now existence is judged on unfiltered records, archived projects return a read-only view; bootstrap without parameters uses "projects that actually exist in that runtime's ledger"; after archiving the active project it switches automatically to the registry's fallback; `ProjectRegistry.setActive` rejects archived projects.
- **Ledger**: the poison gate moved into the write queue — two batches concurrent in the same tick both passed the entry check, and after the first failed and poisoned it, the other still wrote duplicate seqs using the old head, leaving the ledger permanently unopenable; the `lock.takeover` marker now carries pid/startedAt and is reclaimable after 10s, and cleanup failures alert instead of staying silent.
- **Skill loading**: frontmatter is split by `\r\n|\r|\n`. Previously the last line of a CRLF file mismatched entirely (`\r` is a JS line terminator; `^…$` cannot cross it), and a SKILL.md whose description was at the end was discarded as "missing description" — including the bundled skillopt-sleep.
- **Command injection**: the SkillOpt gate adds `assertSafeProjectDir`; a model-controlled project must be a real existing absolute directory without shell metacharacters; `quoteArgv`'s double quotes alone cannot stop `$(...)`/backticks.
- **Project creation**: `project.create` validates the working directory before writing the registry, avoiding a project that cannot be opened causing a full 503 on the next boot; `project.activate` passes `workspacePath` through, otherwise the ledger writes it as empty and member activation permanently gets `E_WORKSPACE_REQUIRED`.
- **adopt gate**: lookup of keep records now covers the workspace and all runtime data directories (optimize writes to the latter; adopt previously checked only the former, so it was always rejected). The candidate sources of the engine staging and review channel pipelines are still different, failing closed and recorded as a design gap.
- **Packaging**: vendor glob narrowed to `*.py`, so `__pycache__/*.pyc` no longer enters the release package (142 → 113 files, 796 → 468 kB).
- Tests: `node --test` **200/200**.

## 0.4.27 - 2026-11-12

**Audit LOW wrap-up (195/195)**

- **Diagnostics distinguishable**: the member output probe success line is renamed `member.output.probe` (previously it shared `.fail` with exceptions, indistinguishable at errors level); three catches in the `request-error` chain add `*.fail` diagnostics (failure recording / route change / recovery).
- **Classification correctness**: `classifyLlmFailure` moves the 429 judgment before billing (rate limits with quota wording are no longer treated as fatal billing errors); `scoreSkillRubric` rejects `NaN` dim8; `formatRubric`'s weakest excludes dim8, matching `weakestDimension`.
- **Skill catalog**: `formatSkillCatalog` filters `modelInvocable === false` (skills forbidden from model invocation no longer enter member prompts); `skillProvider.get()` returns `undefined` on read failure instead of throwing and interrupting the turn; the disposer supports both function and control shapes and calls `invalidate`.
- **Ledger**: `_scan` detects duplicate event ids and refuses to load with `E_LEDGER_CORRUPT` (`duplicate-id`).
- **Command layer**: `bootstrap` reports `E_NOT_FOUND` for an unknown `projectId` (same rule as board/quadrants); `decision.answer` requires answers to cover all questions (unknown/missing both `E_INVALID_ARGUMENT`).
- **Lifecycle**: `roots()` prefers a real Human root session (no `parentSession`, not a subagent); after `member.retire`/`member.leave` succeed, resident activation handles are released; corrupted job files are kept with a warning.
- Tests: `node --test` **195/195** (+2: `resilience` 429/quota regression, `service` bootstrap+decision completeness).

## 0.4.26 - 2026-11-12

**Audit follow-up: MEDIUM/LOW three-batch cleanup (193/193)**

- **Ledger write safety**: when `_rollback` itself fails, set `E_LEDGER_POISONED` (requires close+open), so a handle with `fd=null` no longer keeps accepting work; segment numbers are derived from **max segment on disk + 1** (the old implementation reused an existing segment number → permanent `EEXIST`); an empty ledger no longer pre-creates a segment file (otherwise the empty segment was deleted as the tail and the first segment jumped to `000002`).
- **Command-layer input validation**: `member.add` validates id type/uniqueness and the status enum; `member.config.update` ignores a `policy` smuggled in the request (preventing self-widening the allowlist); `inbox.ack` validates ownership; `decision` writes to the projection; `project.create` validates that the working directory exists and rejects duplicate ids; `task.assign/reassign` validates that the target member exists and is not retired.
- **Paths and author identity**: `backfillHumanMentions` accepts only `.md` inside the working directory (`resolve+relative` containment check); `postStream` writes `kind` by actor (agent speech no longer masquerades as `human_message`).
- **Scheduling**: PMO tick deduplicates by Project (`pmoBusy` + `pmo.tick.skip`); `wakeKeys` judges the working directory before occupying the key (skips no longer permanently lose events); `waker` dedup keys append member and Project scope; `task/created` reads the task back from the projection by `payload.taskId`.
- **SkillOpt judgment quality**: majority vote requires more than half the valid votes (3→2, 5→3); `parseJudgeOutput` tries balanced-bracket objects one by one and takes the **last** legal conclusion (template echoes no longer lose votes); rubric dim6 gives a neutral score of "unverified" when there is no `resourcePaths`; the review-channel job adds a 30-minute fallback TTL.
- **Views and frontend**: `q4Limit` actually takes effect; weekly reports no longer count PMO automatic decisions as Human intervention; `findReportPath` supports forward slashes and paths with spaces/quotes; the `g`-prefix shortcuts are restored; Thread conflict detection reads `headSeq` and advances the baseline after sending; `loadPending` failure no longer masquerades as "nothing awaiting acceptance"; `loadRisks` no longer borrows people's loading state; the first SSE disconnect notice becomes visible.
- Tests: `node --test` **193/193** (+9: `judge-parse` 5, `weekly-report-path` 2, `ledger` 2).

## 0.4.25 - 2026-11-12

**Full code audit wrap-up: all 17 HIGH issues fixed**

- **Root cause of member turns permanently `blocked` (R6)**: `archived-session-gate` walks up subagent lineage, and the old version **archived** the Team Host to hide sessions — all members are its child sessions, so every turn was rejected before sending a model request (measured 453 blocked / 0 completed). `lib/runtime/host-agent.js` no longer archives the host; added `lib/runtime/host-repair.js` to unarchive the host and members' `parentSession` at boot and in `ensureParent`.
- **`team` invisible on the first turn**: visibility was originally judged by "is the requester a known member", while the member's `sessionId` is written only after `activate()` returns → the first model step always lacked `team` (43→44 tools). Changed to `when: () => booted !== null`; non-members are still rejected by the tool itself with `E_NOT_MEMBER`.
- **SkillOpt privilege surface**: added `lib/skillopt/tool-access.js` — `run/adopt/schedule/unschedule/optimize/jobs/judge` are allowed only for Team members or the Human facing root sessions, and one-shot subagent calls are always rejected.
- **SkillOpt persistence chain**: `apply-candidate` writes the job before changing live; before persisting keep/revert it compares sha (conflict → `failed`) + backup + `tmp+rename` atomic replacement; `results.tsv` adds a `proposal_sha` column, and keep at the adopt gate must be bound to this candidate.
- **Review vote ordering**: each vote carries `orderId`, votes are assigned by id, deduplicated, and the count is ≤ the request count; out-of-order/duplicate replies no longer shift or reverse keep/revert.
- **waker**: `task/created` reads the task back from the projection by `payload.taskId` (previously it read the nonexistent `payload.task`, so the path never woke); dedup keys append member and Project scope.
- **Other**: project archiving writes the registry too; cold wakeup resumes only once and delivers through the resumed agent (no second cold recovery causing `NOT_RESUMABLE` and lost history); the self-healing criterion uses structured error codes; `blocked`/`error` on `turn/end` are no longer silently dropped; `taskCard` adds `submission`/`completedAt`/`acceptedBy`.
- Tests: `node --test` **180/180** (adds `tool-access`, `host-repair`, `review-votes` suites).
- Audit report: `docs/audit-report-2026-11-12-full-code-audit.md`.

## 0.3.90 - 2026-11-12

**Darwin Phase 2 automatic hill-climbing loop (`skillopt_optimize`)**

- Each round: rubric diagnoses the largest weighted weakness → an independent generator produces a candidate (subagent, modifying only that dimension) → write → paired independent judge majority vote → keep retained / revert rolled back → append to results.tsv.
- Constraints: single-dimension change, 150% size cap, break when two consecutive rounds have all-slight/tie margins (HL-4: quit while ahead), roll back when the judge is unavailable (unverified changes are never kept).
- Versioned dual mode: when the project is a **clean git repository**, commit/revert (roll back with a new commit, not reset --hard); otherwise `.skillopt-sleep/backups/*.bak` file backup and restore.
- Results recorded in `<project>/.skillopt-sleep/results.tsv` (9 columns, matching the darwin format); keep/revert records `eval_mode=paired`.
- Tests: `test/skillopt-optimize.test.js` 9 items (weakness diagnosis and ties, plateau criterion, candidate validation, keep/revert/skip/rollback/cap, TSV 9 columns).


## 0.3.89 - 2026-11-12

**Fully aligned with darwin-skill v2.1 (9-dimension rubric + independent judge)**

- **9-dimension rubric (`skillopt_rubric`)**: structure 59 (Frontmatter 7 / workflow 12 / failure modes 12 / checkpoints 6 / specificity 18 / resources 4) + effectiveness 35 (architecture 12 / actual testing 23) + Meta 6 (counterexample blacklist) — static heuristic scoring with per-dimension evidence; **the absolute total score is explicitly marked TRIAGE-ONLY** (never used as keep/revert basis), and dim8 is marked dry-run when not actually measured.
- **Independent judge (`skillopt_judge`)**: paired same-judge comparison + A/B randomized blind review + odd N (default 3, configurable via `skilloptJudgeVotes`) majority vote (better≥worse→keep, including ties; no valid votes→inconclusive, may not adopt); the judge is a **one-shot independent subagent** (`subagents.startActivation`) with a clean context, preventing self-evaluation and self-modification.
- **Adopt verification gate**: `skillopt_adopt` is wrapped by `wrapToolsWithAdoptGate` — first read the staged candidate against the live baseline, then run the independent judge; on revert/inconclusive/unverifiable **refuse adopt** with a reason (unverified adopt is refused), and only keep passes to the engine.
- **Root-cause fix**: the plugin's `inject` adds `tools`/`shell` — previously, when the shell service was not ready, SkillOpt was silently skipped entirely (diag showed `hasShell:false`); the judge's `ensureParent` changed to a lazy reference (fixing TDZ `Cannot access before initialization`).
- **Tool output protocol fix**: `skillopt_rubric`/`skillopt_judge` render returns a content array (previously `content.some is not a function`).
- Tests: `test/darwin-alignment.test.js` 10 items (rubric strength/weakness comparison and weights summing to 100, A/B blind review and parsing, majority vote and ties, judge-runner subagent injection, adopt gate keep/revert/inconclusive/unverifiable, blocking only adopt without touching other tools).


## 0.3.86 - 2026-11-12

- **Skill evolution chain observability**: health adds `runtime.services` (tools.register / shell / list of registered skillopt_* tools); when SkillOpt registration conditions are unmet it logs a `skillopt.skip.fail` diagnostic — removing the blind spot of "silently not enabled" (previously only guessable from diag).
- Evidence: all 7 skillopt tools are registered locally, the Python 3.11 engine runs (`status` actually reports `nights so far: 0`); the skill evolution chain is **ready but has never run** (the default mock backend is the safe default).


## 0.3.84 - 2026-11-12

- **Automatic migration of old sessions (review fix)**: when a wakeup fails and the error indicates the subagent is unavailable (old-style member sessions created by agents.create, not in the subagent catalog), rebuild once in subagent form (reset session) and record a member.autoreseat diagnostic — so members are not silently un-woken after the refactor, and users do not need manual migration.


## 0.3.83 - 2026-11-12

- **People Pool model dropdown [object Object] fix**: elements of modelCatalog's providers[].models are {id,name} objects, while P2 previously concatenated them as strings. Changed to read {id,name} and use index mapping instead of string splitting (model display names may contain separators).
- Render E2E: the bootstrap fixture's models change to the real {id,name} shape; added an **[object Object] guard** (fails whenever any object is concatenated as a string into UI text) — similar data shape errors will be blocked before commit from now on.


## 0.3.82 - 2026-11-12

- **Member session form correction (replacing the header-gate approach of 0.3.78–0.3.81)**: members return to being managed by DSH **subagents** (subagents.startActivation, label/cwd/parent/delivery) — member sessions are registered in the subagent catalog, can be entered directly from DSH's "Managed Subagents" panel for conversation, **preserve context** (host parent→child delivery), and no longer appear in the workspace session list (consistent with real subagents).
- **Removed the project.chatGate feature** (command/fold/service gate/bootstrap field/client button and text/automatic rebuild convergence/chat-gate-sync module and tests) — the conversation entry is the host's Managed Subagents panel, no gating needed, and no longer at the cost of "rebuilding sessions".
- Direct messages remain the plugin-side channel that writes to the same session (available unconditionally); routingHint changes to point to "converse from the Managed Subagents panel".
- Contract test test/member-activation.test.js (activation/wakeup paths); historical member sessions need one "Reset Session" to rebuild in subagent form.


## 0.3.81 - 2026-11-12

- **Official material compliance review re-check**: the review agent's 7 medium / 6 low items were re-checked one by one against current source — locale coverage, hardcoded text, SSE clearing drafts, modal Escape/focus trap, toast literal colors, grid third column (actually an absolute overlay), SSE diagnostics, prj_main fallback **were all unsubstantiated or already fixed** (most were superseded by later fixes after the review — an example of why second-hand material must be verified); the only actionable item (unused PROJECT_ID constant in index.js) was deleted. Conclusion archived in docs/15.


## 0.3.80 - 2026-11-12

- **chatGate automatic convergence (UX consistency fix)**: toggling the switch no longer requires a manual "Reset Session" — the PMO inspection automatically rebuilds sessions for **idle** members (at most 2 per round, converging in about 1 minute; busy members apply after their turn ends, never interrupting work in progress); at boot it initializes from the ledger's current value, avoiding a full rebuild on restart. The command's returned note truthfully states "takes effect automatically + session memory will reset".
- planChatGateReseats pure function (optional rebuild plan) + 3 tests (idle/busy/cold/retired/limit).


## 0.3.79 - 2026-11-12

- **Human direct-chat gate wired into the project switch**: the member session header's parentSession is now decided by the project chatGate — open (default) omits parentSession (the host allows the Human to type directly in the DSH main UI); closed includes parentSession (the host rejects as subagent-owned). The gate only affects new/rebuilt sessions (headers are immutable); toggling the switch returns an explicit command note (existing members need "Reset Session"). 2 mapping tests (assertions for the two header variants open/closed).


## 0.3.78 - 2026-11-12

- **Key fix: root cause of member sessions being read-only to the Human**: beyond origin=subagent, the host's hasApiSessionSubagentOwner also treats sessions where "the header has parentSession and the parent owns the agent" as subagent-owned and rejects Human input. The plugin's direct mode set meta.parentSession when creating member sessions, causing all member sessions to be rejected. Now this header field is removed (driving uses agents.resume's parentAgent, not the header) — newly activated/reset member sessions accept direct input in the DSH main UI.
- Existing members must perform one "Reset Session" (reseat) for the new header to take effect.


## 0.3.77 - 2026-11-12

- **Direct Human conversation entry**: the member message header in the main conversation stream adds a "Direct Message" button (previously three steps: click name → profile panel → direct message); direct messages go straight to that member session's write channel.
- **routingHint text clarifies semantics**: direct writes to the native session are rejected by the host (not a switch issue); direct message input is written to the member session (same channel as team commands), and the member sees and replies in the same session on the next turn — addressing the user-observed session/agent-busy confusion.


## 0.3.76 - 2026-11-12

- **Fatal UI: project header button nesting fix (user-confirmed, left over from 0.3.70)**: the closing bracket of the Human conversation button had been moved to the end of the line, making the three following buttons its children (HTML forbids nested buttons; rendered as one large button wrapping everything). Fixed the closing position. Render E2E adds a **nested-button guard** (red-green verified: precise error when the bug is restored), so such structural errors are blocked before commit from now on.


## 0.3.75 - 2026-11-12

- **P17 People Pool person-binding UI restored**: the People Pool header's "Person Binding" form (source name → target person → bind, POST /ai-team/api/people-aliases) makes cross-project identity merging configurable (the host route was already ready; the UI was lost in a historical rollback).
- **P5a evidence conclusion**: direct-subagent address was verified from source as a channel for **reading** subagent session logs/history projections (kind:subagent validates with childSessionId), not a Human input delivery channel — native direct chat is a hard host boundary, finally confirmed unreachable; the equivalent channel is direct message passthrough.
- Render E2E #310 guard actually caught two newly introduced early-return-then-hooks during this work (already moved to the state section).


## 0.3.74 - 2026-11-12

- **P2 unified model configuration for People Pool**: a row-level "Configure Model Together" entry in the People Pool — after choosing an LLM endpoint, runs member.config.update for that member in **all projects** one by one (cross-project batch), saving per-project × per-member edits (the root fix entry for NO_ADAPTER / max_tokens overflow scenarios).
- **P5b working directory existence validation**: project.workspace.update validates that the directory really exists and is a directory (configuring a nonexistent directory makes member session cwd invalid and all turns fail — user-observed "working-directory does not exist").
- Regression tests: +2 host-level assertions (nonexistent directory → 409; archiving the last active project → 409).


## 0.3.73 - 2026-11-11

- **Project header switch ineffective fix**: bootstrap's projects[] lost chatGate/runState during registry remapping (button state always defaulted to "on", UI did not update after clicking); archive 409 fix: archive protection was judged inside the service (which only sees its own ledger, always the last project) → moved to the Host route layer using the registry's global list.


﻿# Changelog

## 0.3.72 - 2026-11-11

- Project header button bar layout fix: the path takes its own line, and the button row wraps automatically and is compact (6 controls overflowed and misaligned; confirmed by user screenshot).

## 0.3.71 — 2026-11-11

- **Fatal: workbench #310 crash fix (user-confirmed)**: useState for the batch-cancel busy flag was placed **after** the Workbench Skeleton early-return — the hooks count increased on loading→ready rerender, triggering React #310 white screen. Moved to the state section before the early-return. The render E2E React mock adds a **#310 guard**: hook count increasing across renders of the same component throws immediately (blocking such changes before merge, as with 0.3.69).

## 0.3.70 — 2026-11-11

- **Project global control: start / stop / handoff** (user request): new command `project.runState` (Human-only, recorded in the ledger) — **stop**: both PMO tick and event wake gates stop all dispatch (running subtasks complete naturally, direct messages still work); **start**: explicitly starting an empty project lifts the P1a waiting gate (the Human clicking start is the instruction), or a stopped project resumes work (takes effect on the next tick ≤60s). New command `project.handoff`: generates a **handoff document** in chronological order (Human instruction timeline + full task status/evidence/QA + Thread summary + takeover hints), writes it to the working directory `docs/HANDOFF-<timestamp>.md`, and records the path in the ledger. The project header adds "Project Running · On/Stopping" and "Generate Handoff Document" buttons (next to chatGate/archive). bootstrap exposes runState.

## 0.3.69 — 2026-11-11

User-confirmed issue batch (docs/phase1-2026-11-10/15-issue-list):

- **Empty projects are no longer auto-started by the PMO**: `pmo/continue` adds a gate — a project that has never had tasks waits for the Human's first instruction (new users are no longer auto-assigned cards after configuring the directory);
- **Batch cancel**: the "Team Activity" section adds a "Cancel All Pending (n)" button (per-card task.cancel + success/failure summary), avoiding opening cards one by one;
- **Session titles get a project prefix**: `[project name] member name (role)` — same-named members across projects can be distinguished in the DSH sidebar;
- **Project archiving (soft delete)**: new command `project.archive` (Human-only, recorded in the ledger) + an "Archive Project" button in the project header: bootstrap filters archived projects, while members' DSH sessions are unaffected; the last active project cannot be archived;
- See docs/phase1-2026-11-10/15 for the issue list and plans for P2 (People Pool batch model configuration) / P5 (direct-subagent evidence).

## 0.3.68 — 2026-11-11

- **Fatal: cancel-task dialog stuck fix (three user-confirmed issues)**: ① root cause was the `WorkbenchDialog` mount site **missing the `onDismiss` prop** — settle/cancel calling `onDismiss()` threw TypeError, `setDialog(null)` never ran, and the dialog stayed forever unclosable; ② "OK does nothing" was actually resolve having run (the task really was canceled in the background) but the close-dialog crash swallowed all feedback; ③ the "reason can be left empty" hint contradicted the disabled OK button, and the host domain layer's `cancelTask/reopenTask` also enforced `requireText(reason)` — three layers each doing their own thing. Fixed now: the mount site explicitly passes `onDismiss: () => setDialog(null)`; settle closes the dialog first then resolves (later async work no longer blocked); the dialog adds an `optional` semantic (reason-type input may be left empty); domain-layer cancel/reopen reasons change to `optionalText` (empty records as an empty string, overlong boundaries kept). Added 2 cancel/reason chain tests (138 total).

## 0.3.67 — 2026-11-11

- Review fix: PMO tick's prune array adds `pmoLastDispatch` — the redispatch-throttle clock entry is cleaned up along with the other four clocks after leaving the active set, eliminating gradual Map growth (closing the recurrence surface of the same class of issue as 0.3.57).

## 0.3.66 — 2026-11-11

- **Fast pending redispatch (user-observed startup waiting issue)**: evidence showed that the task/created event wakeup could be swallowed by delivery semantics when the responsible party was busy, and the ledger had no "turn ended/idle" event (member.status only writes on running/failed; idle was always a bootstrap display fallback) — the second hint for a pending card had to wait 10 minutes for heartbeat or 30 minutes for stall, exactly the root of "pending waits a long time to start". Now the PMO 60s tick adds a status-check fallback: pending and the responsible party **not running** → immediately `pmo/dispatch` to redispatch (at most once per minute, bucket participates in the dedupe key), compressing startup wait from at most 10 minutes to one tick; the prompt states "claim and advance; if no longer responsible, reassign it back". in_progress/done are not redispatched; retired/failed are not woken. Waker branch adds 3 new tests (136 total).

## 0.3.65 — 2026-11-11

- **Human↔member conversation gate (project-level switch)**: members' native sessions are driven by team routing, and the host guard (`session/agent-busy`) rejects direct input — this is core host behavior with no configuration surface. The plugin fills the experience gap with product channels:
  - New command `project.chatGate` (Human-only, ledger record `project/chat-gate`) toggles the project-level conversation gate: **on (default)** = the profile panel's direct message goes straight to the member's next turn (injected by the waker prompt, equivalent to native conversation); **off** = the direct message channel is disabled, and `member.message` is rejected with normal plain-language rejection (no event, no wakeup);
  - The project header adds a "Human Conversation · On/Off" toggle button (same interaction as the PMO switch);
  - The member profile's direct-message area adds a **persistent routing note** (explaining why native direct chat is rejected and directing to direct messages); when off, the input is disabled with a normal hint (replacing the host's black-toast error experience);
  - bootstrap exposes `chatGate` (default open, backward compatible with old ledgers, no stateVersion bump).
  - Tests: 2 new tests for gate enforcement/ledger record/Human-only/invalid values/bootstrap exposure (133 total).

## 0.3.64 — 2026-11-11

- **Risk list failure-line flood fix (root fix)**: 0.3.63's 240-character inline truncation still filled the whole card under real tool-call error strings (user screenshot). Changed to inline **only a human-readable category** (e.g. "Unknown failure"), with the full technical text moved to the hover title (click "Member Profile" for member details); management view information density returns to "scannable in one screen". Render E2E adds an anti-flood assertion: no UI children string may exceed 200 characters — long diagnostic text may only go in the title attribute; such regressions are blocked before commit from now on.

## 0.3.63 — 2026-11-11

- Fixed the risk list "Failed" entry staying forever: after a member recovers, `member/recovered` previously did not clear `lastFailure`, so one transient tool/LLM failure stayed pinned in the Human's risk list forever; fold now clears on recovery + the risk view is defensive for old ledgers (failures earlier than lastRecoveredAt are not counted);
- Failure messages stored in the ledger are truncated to 400 characters (3KB tool dumps no longer bombard the ledger and UI); frontend risk lines truncate to 240 + full text on hover;
- Field case: XuanCe's edit parameter JSON was truncated at 10:30, recovered three times from 08:26, yet the risk list still showed yesterday's text — after this version such transient failures drop out automatically.

## 0.3.62 — 2026-11-11

- **Fatal: workbench render crash fix**: the shorthand property `onOpenProfile` at the `StreamMessage` call site in the main conversation stream referenced an identifier that did not exist in Workbench scope (the correct target is the `openProfile` function), throwing `ReferenceError: onOpenProfile is not defined` on first render and white-screening the whole workbench. Changed to explicit `onOpenProfile: openProfile` (consistent with the MemberView call site). `node --check` does not report shorthand property syntax, so static checks have a blind spot;
- **Added headless render E2E** ([test/client.render.test.js](test/client.render.test.js)): a behavioral React mock (hooks cursor simulating call order, createElement evaluating function components immediately, class components using render(), mount-effect dedup) drives evaluation of the complete workbench tree (loading → bootstrap data → message stream/task cards/team pulse), asserting no reference errors throughout; red-green loop verified: reintroducing this bug reproduces `ReferenceError: onOpenProfile is not defined` exactly. Such bare-reference errors at render time are blocked before commit from now on.

## 0.3.61 — 2026-11-11

- Fixed the acceptance deadlock amplifier: the review nudge branch of `pending_acceptance` used `continue`, which skipped the 60-minute escalation, so QA was called every 10 minutes while the Thread-ruling executor was never woken; now acceptance stalling ≥60 minutes also triggers escalate (together with 085085d it also wakes the Project owner).

## 0.3.60 — 2026-11-11

Execution plan batch 2 (management-view algorithms and ledger tool surface, part T-201~T-210 of docs/phase1-2026-11-10/12-detailed-execution-plan):

- **R-07 risk list projection**: `riskView` (blocked tasks / failed members / overdue decisions, three categories, pure function with zero new events) + `GET /ai-team/api/risks`, 4 unit tests;
- **R-09 cross-project pending-acceptance queue**: `GET /ai-team/api/pending-acceptance` aggregate route + inbox page "Waiting for Your Acceptance" section (row jumps to task, irreversible badge);
- **R-10 member load**: `people-view` extends inProgress/pendingAcceptance/pending/blocked counts (dual responsibility positions owner/assignee), shown as badges on People Pool rows;
- **R-11 project weekly report dual interpretation**: `weeklyView` pure projection (positive = completed list/first-pass; negative = rework list/Human intervention) + `GET /projects/:id/weekly`;
- **R-15 ledger tool surface**: `lib/ledger/tools.js` (audit/stats/export self-contained export package) + `bin/ledger-tools.mjs` CLI (independent process verifying the hash chain; tampered ledger exits non-zero, tested); no gc/compaction (D1 ruling: append-only means history is immutable);
- **R-17 person alias keys**: `aggregatePeople` optional alias bucket (`people-aliases.json` view-layer binding) + `POST /api/people-aliases`;
- **R-18 task event history**: `GET /projects/:id/tasks/:taskId/events` read-only route + task detail "Task Event History" collapse (seq/type/time/actor suffix human-readable line);
- **R-04 addition**: task card irreversible "cannot be undone" badge (board/card views);
- **R-13 inbox aging**: decision items >24h warn left-edge bar, >72h error left-edge bar (pure frontend derivation).

## 0.3.59 — 2026-11-10

Execution plan batch 1 (P0 eight items) implemented (T-101~T-108 of docs/phase1-2026-11-10/12-detailed-execution-plan):

- **R-01 onboarding three steps**: empty project main conversation embeds a "set directory → meet members → first sentence" step checklist (checked when done, example sentences fill on click, direct button to set directory), replacing the bare empty state;
- **R-02 permission visibility**: member profile shows a persistent "Full permissions @ `<working directory>`" badge + plain-language explanation; the add-member form explains the same (showing the user the facts behind the guard);
- **R-03 unified find-a-person entry**: clicking a left-sidebar member row, the member name in the main conversation message header, and "Profile/Direct Message" in a People Pool row all open the member panel; direct messages still land in the native session;
- **R-04 humanizing failures and stalls**: failure categories mapped to user language (billing→insufficient balance, etc., 9 categories), rendered uniformly in inbox/People Pool; the top of the overview page adds team status sentences (quiet = healthy / in progress / needs your attention), distinguishing "legitimately idle" from "stalled"; the composer restricts only task mode without a directory, and discussion is fully allowed;
- **R-05 People Pool refresh**: header refresh button + auto reload when SSE changes while resident (event-driven, no timers), sequence guard prevents out-of-order updates;
- **R-06 decision follow-back**: decision forms add an optional note (written to Thread and decision archive with the answer); read decisions add "View Project Progress" — switch project, locate the first team message after the decision in the main conversation, and highlight its left edge (no scrolling, per spec #6);
- **R-07 risk list V1**: new projection `riskView` (blocked tasks / failed members / overdue decisions, three categories, pure function with zero new events) + `GET /ai-team/api/risks`; the top of the inbox page shows an associated section (row-level jumps: blocked task, failed member profile, overdue decision), 4 unit tests;
- **R-08 shortcut system**: `g i/b/p/c` prefix navigation, `/` focuses the composer, `?` opens the help overlay; bypasses while input is focused or in a modal stack, progressive enhancement.

## 0.3.58 — 2026-11-10

Review round (re-checking the code introduced by the previous three rounds of fixes against official docs, plus sweeping all corners); all findings from two parallel review reports were addressed:

- **Fixes**
  - [High · field reproduction] checkpoint race: the write queue only serialized batches themselves; batch B could commit before batch A's facade continuation advanced state — the old implementation persisted checkpoints by `writer.head`, saving "state behind lastSeq" checkpoints, and crash-reopen zero-tail acceptance **silently swallowed the projection**. Changed to persist by the fold's applied-prefix watermark (`state.lastSeq/lastHash`), with reopen tail replay self-consistent from watermark+1; added concurrent-batch trigger + crash-reopen regression tests ([test/checkpoint-race.test.js](test/checkpoint-race.test.js)).
  - [Fatal] two client regressions from this round: `inPeople` referenced before declaration (TDZ, workbench crashed on every render); `WorkbenchDialog` did not reset state after resolve (confirm/input dialogs stayed forever, blocking the whole page). Both fixed, plus initial focus on the confirm button and unified Enter submission across the three modes.
  - After `resumedHandles` changed Set→Map, the teardown iteration was not updated (cold-woken member handles were never disposed on unload) — changed to `values()`.
  - "People Pool" loading state misused a full-page Skeleton (a second workbench nested in the center column) — changed to row skeletons in the center area; People Pool fetch adds a sequence guard; failing to open a project shows a hint; inbox jump-to-task aborts when switching projects fails.
  - The wake path's `projectCwd` ledger-directory fallback is **fully removed** (`projectWorkspace` takes the project directory explicitly): projects without a directory are not woken (`wake.skip` recorded), activate is not fail-open — and a proper rebuild entry "Reset Session" is provided for historical stray sessions (such as mem_lead's e7575995) (release the old handle first, then rebuild in the working directory; workspace validation before handle release).
  - `failure-policy`: the fallback decision moves ahead of the retry budget (fallback routes are no longer unreachable forever when maxAttempts=1); `waker` does not automatically wake failed members (recovery goes through member.retry / Human retry, per the comment); the seq returned by `postStream` now uses ledger event seq (the old phantom counter was inconsistent with the projection under concurrency); bootstrap's selected thread and threads share the same 50-entry window (`entryTotal`); the three 'h1' ghost fallback ids are cleaned to `humanId()`.
- **Protocol conformance**
  - diag contract closed: dispatch pre-validation failures also record `dispatch.fail`; HTTP-layer failures uniformly record `route.reject` (the errors allowlist is no longer a dead key); activation refusal/rebuild records `activate.reject`/`member.reseat`; `activateProject` passes diag (self-built projects' ledger.open/checkpoint/repair lines are no longer missing).
  - skillopt adopt attribution gate adds manifest validation of the `.latest` pointer (stale pointers fall back by scan, accurate cause reporting).
  - people-view members with empty names become independent rows by id; failures field semantics documented (display criteria).
  - Client dead keys cleared another 5×2 (agents/boardAria/projectEmptyBody/actHandoff/teamPulseCount); CSS cleanup (.at-check same-name override changed to `.at-modal .at-check` scope, .at-withthread dead selector ×3, .at-composerbox dead class name, redundant breakpoint lines).

## 0.3.57 — 2026-11-10

Management-view information architecture (docs/11): first clarify boundary facts, then adjust presentation by "things by project, people and pending decisions globally", with no new domain data.

- **Boundary verification (evidence conclusion, written into docs/11 §1)**: board/status/main conversation/Thread/project members **were always per project** (each Project has one ledger and runtime); the "global" impression came from presentation misalignment — the first left-sidebar item was called "Project Overview" but only returned to the main conversation, the AGENTS area had no ownership label, and the inbox was cross-project aggregation.
- **People Pool (global layer, new)**: `GET /ai-team/api/people` (pure function `aggregatePeople` reuses each project's ledger projection, aggregating by name the same person's cross-project identity/status/failures/active task count) + left-sidebar "People" entry + people overview page (person cards expand "project × status", one-click jump to project). One agent covering N projects = N project identity rows, managed on one screen (the data structure already supported this: each project ledger binds one sessionId).
- **Presentation fixes**: the first left-sidebar item renamed "Conversation" (removing the name-reality mismatch); the AGENTS area labeled "Project Members".
- **Lightweight no-directory entry**: projects can be created without a working directory (set later); discussion and card creation are no longer blocked by the directory (the old implementation could not even send discussion); when member execution is needed, Host `member.activate` fail-closed returns `E_WORKSPACE_REQUIRED` — removing `projectCwd`'s ledger-directory fallback eliminates the hidden risk of agents working in the plugin data directory; cwd explicitly uses the project working directory; the client task mode prompts and offers one-click opening of directory settings when there is no directory.

## 0.3.56 — 2026-11-10

Follow-up round on leftovers: all five unfixed items are landed (argumentation / evaluation improvement / remediation / first-hand evidence improvement / scale optimization).

- **Checkpoint wiring (landed after argumentation)**: `openLedger` adds a `checkpoint` option and wires the existing 395-line checkpoint module (previously production dead code). Evidence (`.ptc/tools/bench-checkpoint.mjs`, a 20k-event synthetic ledger): boot dropped from 493ms to 205ms (**-58%**); 50k events 1147ms → 522ms (-54%); checkpoint size constant at 210KB. When the checkpoint is level, full readAll is skipped (the ledger event list is lazy and no longer resident with event count), and when a tail exists, one disk read replays the projection. Save cadence: boot landing + every 500 appends + mandatory before close (debounce minimum 50); primary corruption falls back to backup, then to full replay; save failures give visible warnings and never affect appends. `ProjectRuntime.open` enables it by default; `ledger.recovery` exposes the recovery method for diagnostics.
- **Projection caps (no growth over long iterations)**: `state.stream` caps at the latest 500 (new `streamTotal` exact count), and each Thread's entries cap at the latest 500 (headSeq stays monotonically exact); `FOLD_STATE_VERSION` bumps to 2. Full history remains replayable from ledger events. bootstrap further trims by window (stream 200, each thread 50, with `entryTotal`).
- **SSE frame coalescing**: multiple ledger events in the same Project within a 250ms window merge into one snapshot frame (previously each event fully recomputed board+quadrants and broadcast a full frame — quadratic amplification); the frame's event takes the window's last one, and the client rev guard makes it idempotent.
- **Right panel changed to a full-width overlay** (after evaluation): the original wide container was the third grid column (384px), so opening/closing the thread panel squeezed the center column and reflowed the whole column, violating global spec #6 "expanding a panel must not change reading state"; unified to absolute overlay (existing narrow-container behavior), zero reflow at any width, narrow-tier visuals unchanged.
- **All native prompt/confirm replaced** with the custom `WorkbenchDialog` (reusing ModalBack: Escape close + Tab focus trap): 5 places — leaving the team, reassignment (dropdown), cancel reason, reopen reason, delete confirmation; visually consistent with the host.
- **skillopt_adopt attribution gate (first-hand evidence)**: each engine run writes the backend used for validation into `staging/<ts>/diagnostics.json` (cycle.py); before adopt it reads this and fails closed — proposals verified with mock are refused from landing (scores are synthetic signals), missing diagnostics or backend field are also refused with a pointer to rerun. Real backends pass. `adoptGuardVerdict` is exportable for tests; added 5 unit tests.

## 0.3.55 — 2026-11-10

Fixes after a full plugin implementation review against official DSH plugin development materials (cordis-plugin-development / practices / each package README):

- **Fixes (behavior changes)**
  - "Convert to Task" is wired from a local fake action to the real ledger: right-panel Thread → `task.convert` (sourceEventIds=Thread entry event ids), jumping to an existing Task on conflict; removed embedded MOCK demo data and fallback fake feedback, and when bootstrap is unreachable it shows an honest error state + retry (the same capability no longer coexists in a simplified implementation);
  - LLM failure governance semantics corrected: rate_limit without fallback no longer immediately retries on the same route burning budget (terminal state left for the next wakeup); the fallback patch is persisted to the ledger and this round ends (live steps cannot get the new route; the old implementation still retried the failed model); patch/recovery/failure recording failures are no longer silent;
  - `member.distill`'s distillation constraint changed from the ineffective top-level `system` field to a system-role message (GenerateOptions has no such field; the original constraint was silently dropped);
  - Three "revival" channels for retired members are closed: member.bind / member.retry command-layer guards + fold projection defense for session-bound / retry-requested / recovered (retired must go through member.rejoin);
  - dispatch validates that the agent actor exists in the member table and is not retired, and the QA gate fails closed for an unfound reviewer;
  - The client's literal 'you' string check changes to structured ownerId/kind (host taskCard/bootstrap adds ownerId); refresh no longer overwrites the form being edited or QA checks; bootstrap concurrent responses guarded by order; wide/narrow container behavior unchanged;
  - Skill provider aligned with official dsh-skill-filesystem semantics: lenient boolean parsing for `disable-model-invocation`/`user-invocable` (invalid spelling drops the whole skill), description required, official rank (project 100/200, user 400, bundled 600), supports flat `<name>.md`;
  - AgentHandle produced by wake cold recovery enters the plugin's own cleanup (teardown no longer leaves member activations); wakeKeys evicted by seq watermark window, pmo clock table pruned as tasks go inactive; system event projectId passed by the caller (multi-project no longer misattached to keys[0]); corrupted projects.json preserves the original file before falling back to default; writer fsyncs the old segment before crossing segments, intra-batch dedup no longer full-copies; fold stream/thread ordered append replaces full sorting;
  - `member-tools` adds declaration for the `title` parameter that askHuman has always read (the original schema lacked this field and had additionalProperties:false, so titles could never be passed in).
- **Protocol compliance**
  - Added `lib/diaglog.js` (off/errors/full three levels, default release errors) + Config surface (diagLevel/diagLogDir/diagLogMaxBytes/skilloptBackend/skilloptTimeoutMs); dispatch entry/failure/duration, wake, PMO automatic decisions, member failures and recovery, boot, ledger repair all instrumented;
  - Skill provider registration location and rank aligned with official (bundled last, user directory overrides the bundled copy);
  - Plugin display metadata completed with `locale/en.json` + `locale/zh.json` (meta.title/description) and exported;
  - The `/ai-team/api/skills-debug` debug endpoint is gated by `DSH_AI_TEAM_TEST=1`;
  - Client locale dead keys/demo residual keys cleaned; four modals add Escape close and Tab focus trap; toast timers cleared on component unmount.

## 0.3.54 — 2026-11-10

- Default roster expanded to 6 Agents: added **Zhiwei (UX Designer)** — user experience first, researching the target product's UI/UE; **Guanlan (Business Analyst)** — insight into real needs from an operations/user perspective and proposing UX improvements;
- Existing projects automatically backfill missing core roles (no duplicates if the role exists; custom rosters are not overwritten);
- PMO meetings (pmo/continue) change from waking only the owner to **bringing in all Agent members**: the owner hosts, and other members join via pmo_meeting and speak in the Thread from their professional perspective.

## 0.3.53 — 2026-11-10

Fix three consecutive severe issues on fresh-environment installation:

- **`{{model}}` has no value**: member/host sessions only attached provider/model to live Agent options; after a process restart, restored sessions had neither, and prompt rendering failed. Now activation/wake/boot all write `model/selection` into the session log, so routing persists across restarts;
- **Plugin toggle breaks the host**: unload cleanup was fire-and-forget, so the old composition had not finished cleaning before the new one activated. Now the disposer fully waits for host/activation/ledger cleanup to finish and never throws;
- **Broken on first install**: synchronous exceptions in `boot()` or exceptions in skill provider/team tool registration made composition activation fail. Now all are downgraded to warnings, and plugin activation never fails.

## 0.3.52 — 2026-11-10

- bootstrap returns Thread mappings for all Tasks, fixing cards showing 6 replies while the right panel opened empty;
- The right-panel title changes to "Task Record", adding an expandable task detail (result definition, QA progress, update time);
- Right-panel "Agent Session" opens that Agent's DSH session directly, so full context is no longer duplicated in the plugin;
- The left-sidebar return label changes from "Conversation" to "Project Overview" to avoid confusion with task Threads.

## 0.3.51 — 2026-11-10

- Sync the session title once more after wakeup: cold sessions cannot be renamed before waking, so sync once more after they go live;
- Avoid QA/idle Agents keeping old task titles for a long time.

## 0.3.50 — 2026-11-10

- PMO automatic decisions cover `decision_required` without structured questions: advance along the highest-value path of the current Task/Thread and ack, no longer leaving it unread;
- The inbox no longer gets stuck because an Agent only sends decision_required without questions.

## 0.3.49 — 2026-11-10

- PMO syncs agent session titles to `Agent (role)` every minute, overriding historical task titles;
- When the title is already the target value, no title event is written, avoiding duplicate logs.

## 0.3.48 — 2026-11-10

- Reverted to "one persistent session per Agent": new Tasks reuse the original session instead of opening a new one per task;
- Session titles are fixed as `Agent (role)`; task names stay only in Task/Thread and no longer rename the session;
- The first activation sends identity/personality/core skill; subsequent wakeups send only Task increments and task boundaries;
- Fixed identity / skill catalog / core skill repeating in every task prompt;
- Task boundary hints require reading Task/Thread first, avoiding cross-task context pollution.

## 0.3.47 — 2026-11-10

- Fixed PMO review nudge using `member.qa` while real-ledger QA members were represented by role, so Baiyan was never woken;
- Unified to `isQaMember`, and added a test for role=QA Acceptor.

## 0.3.46 — 2026-11-10

- The acceptance nudge clock changes to Task submission time, so assignees continuing to talk in the Thread no longer mask QA silence;
- Fixed tasks staying pending_acceptance for a long time while QA received no nudge.

## 0.3.45 — 2026-11-10

- PMO adds acceptance nudges: when a QA Task enters pending_acceptance and remains unaccepted after 10 minutes, all QA members are woken automatically, requiring an independent rerun and accept/return;
- Covers the "executor has submitted, QA is silent" blockage, without pushing acceptance back to the Human.

## 0.3.44 — 2026-11-10

- PMO adds 60-minute escalation: when a Task remains incomplete after 60 minutes, wake the owner to evaluate splitting/adding people/narrowing scope/redefining acceptance, not just hurry progress;
- Escalation is separate from the 10-minute heartbeat and 30-minute stall, all executed by plugin algorithms.

## 0.3.43 — 2026-11-10

- PMO progress judgment uses the larger of Task last activity and Thread last reply, so an Agent making progress in the Thread is not misjudged as stalled;
- 10-minute heartbeat and 30-minute stall are mutually exclusive, no longer waking twice in the same tick;
- Heartbeat/stall are still executed entirely by plugin algorithms.

## 0.3.42 — 2026-11-10

- Wrote into the built-in ai-team-core skill and added tests: "PMO can only be executed by plugin algorithms; manual/external scripts must not direct it";
- User-reported issues must become plugin algorithms and tests, not manual nudges or renaming.

## 0.3.41 — 2026-11-10

- When an Agent switches to a new Task, start a **task-level session** titled `#N task name`; the same Task reuses the same session;
- No longer renames and reuses the old Task's session, reducing session mix-ups and meaningless titles;
- At startup, sync the session title of the active Task's assignee to the task name.

## 0.3.40 — 2026-11-10

- Agent session titles are named by the current Task (`#N task name`), no longer showing first-turn prompts like "You are XX (executor)";
- A member executes only one Task at a time, with the session reused and renamed per task, avoiding a new nameless session each round;
- At startup, sync the session title of the active Task's assignee to the task name.

## 0.3.39 — 2026-11-10

- PMO heartbeat: when an active Task has no Thread update for more than 10 minutes, wake the assignee and ask for a visible progress update (completion not required);
- If still no update at 30 minutes, escalate to a stall wakeup of owner+assignee;
- Solves the visibility issue of "Agent sessions are running but no progress shows in Task/Thread, looking idle".

## 0.3.38 — 2026-11-10

- PMO checks every 60s whether an active Task has had no update for more than 30 minutes; on timeout wake owner + assignee, asking to continue or report blockers, preventing tasks from silently stopping;
- bootstrap task card adds `updatedAt`, providing real activity time for stall detection and UI.

## 0.3.37 — 2026-11-10

- Default team adds Engineer Agent "Xuance" (mem_coder, role=Engineer); a new Project defaults to 4 Agents;
- PMO/QA can assign development tasks by specialty to executor/programming members to advance in parallel;
- The current project has reassigned T5 to Xuance, in parallel with Qinglan's T4.

## 0.3.36 — 2026-11-10

- Fixed bootstrap route overwriting projects and losing `pmoAuto`, which made the PMO switch bounce back to "on" after one click;
- Added integration assertion: projects[0].pmoAuto defaults to true;
- Policy unchanged: PMO is on by default and can be turned off in the Project header.

## 0.3.35 — 2026-11-10

- Built-in `ai-team-core` skill auto-injected into every Agent wake;
- Status change toast bubbles, member view recent Task status bubbles;
- PMO auto-advance prompt adds review meeting / brainstorming / deep research meeting requirements.

## 0.3.34 — 2026-11-10

- Added a Project-level PMO fully-automatic switch, on by default; when off, decisions return to the inbox;
- PMO checks every 60s: unread structured decisions are auto-decided by the highest-value suggestion, with no Human confirmation needed;
- With no active Task, automatically wake the Project owner to dispatch the next batch of Tasks, avoiding "everything done but stopped";
- PMO automatic decisions are written to the Task Thread with author=mem_pmo, and wake owner/assignee;
- The plugin adds status-change toast bubbles; the member view adds recent Task status bubbles;
- Built-in `ai-team-core` skill (single implementation, web evidence-gathering/proxy, lazy senior programmer, minimal dependencies, logging instrumentation), auto-injected into every Agent wake;
- The PMO continuation prompt requires a review/brainstorming/deep-research meeting first, then producing acceptance criteria and the next batch of Tasks.

## 0.3.33 — 2026-11-10

- The board's "Needs You" inbox count now counts real unread decision items, no longer limited to 5 Q1 items, and no longer mixes in progress reports;
- Consistent with the inbox and status Q1 count semantics.

## 0.3.32 — 2026-11-10

- The four-quadrant "Needs You" and the inbox use the same filter: pure progress reports no longer count in Q1;
- When the board's "Needs You" filter finds no Task but real inbox decisions exist, it shows "N items need your attention" with one-click inbox opening, instead of an empty task;
- The client side also filters Q1 from old bootstrap, eliminating the 3 fake to-dos in the screenshot without restarting the host.

## 0.3.31 — 2026-11-10

- Informational Thread reports ("progress record/note/Human decision received") no longer generate Human decision inbox items, avoiding "nothing to do after opening the Task";
- The inbox keeps only real questions: `askHuman`, the report's six questions, failures / needs decision;
- Similar `thread_mention` items in old ledgers are hidden in bootstrap/client and no longer count as "awaiting your action";
- After a real decision is submitted, it still writes back to the Thread automatically and wakes the owner, with no need for the Human to send another sentence.

## 0.3.30 — 2026-11-10

- Submitted decision items add "Decide Again": reuse the original six questions/options/recommendations to reopen an unread item, which can be adopted and then modified;
- The board's Completed section is expanded by default and sorted by Task number descending;
- Decision suggestions can be adopted individually or all at once.

## 0.3.29 — 2026-11-10

- The board's "Completed" is expanded by default, no longer collapsed under "Expand All";
- Board columns sort by Task number descending, showing the latest tasks first;
- Inbox decisions support per-item "Adopt" and "Adopt All Suggestions", with suggestions filled into the editable input box directly.

## 0.3.28 — 2026-11-10

- Inbox decision items add per-item "Adopt" and "Adopt All Suggestions"; suggestions are filled into the editable input box directly, no more manual copying;
- Submission still requires an answer to every question; after adopting, you can keep editing.

## 0.3.27 — 2026-11-10

- The main conversation's "Task" mode is split into title + acceptance criteria; Human's original words are no longer used directly as resultDefinition;
- When QA is enabled, each checklist line must be filled, otherwise submission is not allowed;
- Fixed the root causes in real projects #3/#4: duplicate creation, overly broad result definitions, empty QA checklists;
- The second duplicate Task opens the existing card instead of silently creating a new one.

## 0.3.26 — 2026-11-10

- Task creation adds duplicate protection: an active Task with the same title/resultDefinition/owner is rejected and the existing Task returned;
- When the main conversation's "Task" mode receives a duplicate error, it opens the existing Task automatically, no longer producing duplicate cards like #3/#4;
- Reject creation when `qaRequired=true` but there is no qaChecklist, avoiding un-acceptable cards like #4;
- A member with a `pending_acceptance` Task cannot claim the next one, preventing T2/T3 from starting before T1's acceptance;
- `team() accept` now passes through checks, and the QA Agent no longer needs to go through the Human API.

## 0.3.25 — 2026-11-10

- Inbox unread count is based on `state=unread`; after a decision is submitted, "awaiting your action" disappears immediately;
- Answered/dismissed report six-questions are not re-imported after restart;
- Inbox decision items show the asking member's name instead of `mem_*`.

## 0.3.24 — 2026-11-10

- Fixed the member `team` tool accept not passing through `checks`: agent QA acceptance with a checklist no longer returns E_INVALID_STATE;
- Added the `checks` schema and covered QA agent acceptance with a checklist in tests.

## 0.3.23 — 2026-11-10

- Report six-questions generates only one structured inbox item, no longer duplicated per Thread mention;
- Verified on a copy of the existing project ledger: 1 decision item, 6 questions, unread.

## 0.3.22 — 2026-11-10

- Report path extraction accepts only absolute paths without spaces, avoiding treating Thread narrative as a report path;
- Six-question import verified 6/6 on the existing report.

## 0.3.21 — 2026-11-10

- When opening a Project, if the Thread mentions the Human and a Markdown report path is registered, all questions are extracted from the report's "6. Questions requiring Human decisions" list;
- Existing projects do not need to be asked again: after upgrade and restart, the §6 six questions go directly into the inbox and can be filled and submitted item by item;
- Inbox decision titles show the question count (e.g. "Needs Human Decision · 6 questions").

## 0.3.20 — 2026-11-10

- Inbox decision items can be selected/filled and submitted directly; Human decisions write back to the Task Thread and wake the owner;
- The top "Awaiting your action" entry stays one-click reachable;
- After a decision is submitted the inbox state is resolved, no need to ack first and then reply.

## 0.3.19 — 2026-11-10

- Added `team askHuman`: the Agent must submit each Human decision question, option, and recommendation item by item;
- Inbox decision items expand questions/options/recommendations directly, no need to flip through the report or Thread;
- Added an "Awaiting your action · N" one-click entry at the top;
- Ordinary messages @Human in the Thread still automatically generate decision items.

## 0.3.18 — 2026-11-10

- When opening a Project, backfill existing Thread requests for the Human to decide into the inbox;
- Fixed the pre-upgrade issue of "waiting for a Human decision in the Thread but the inbox is empty".

## 0.3.17 — 2026-11-10

- When an Agent explicitly mentions the Human / asks you to decide in the Thread, automatically create a Human decision inbox item;
- Team activity counts change to a real status breakdown: in progress / pending / awaiting acceptance, no longer counting pending as "advancing";
- Inbox decision items keep the Thread title for easy identification.

## 0.3.16 — 2026-11-10

- Clicking a member name in the Agent list opens the real conversation directly;
- When there is no session, activate first, then open;
- If opening fails, fall back to the member profile, which provides "Direct Conversation" and "Their Tasks" buttons.

## 0.3.15 — 2026-11-10

- Member sessions attach automatically to the Project workspace, no longer scattered in DSH "Ungrouped";
- Task Thread adds a "Conversation" button that opens the assignee/owner's real Session directly;
- Member rows add a direct conversation button; clicking the name opens the member task view;
- Team activity is shown only when there is an active Task (or a brand-new project is just woken); completed projects no longer show "decomposing";
- `huashu-nuwa` is excluded from Team skill directory, prompt catalog, and notes loading.

## 0.3.14 — 2026-11-10

- Added "Team Activity" at the top of the main conversation: shows Tasks in progress, owners, and running members;
- Clicking a Task in team activity opens the Thread directly; with no Task it shows "members woken, decomposing";
- Solves the problem that after the Human sends a message the main conversation gives no feedback, and you have to go to the task board to find a Task.

## 0.3.13 — 2026-11-10

- Clicking a member name opens the member view: the list of tasks the member owns/executes + direct conversation + profile entry;
- Directory selection switches to `ctx.get('uiWorkspace').pickDirectory()`, fixing "the current host does not support directory selection";
- Canceling directory selection no longer falsely reports unsupported; manual path entry fallback is kept.

## 0.3.12 — 2026-11-10

- Clicking a member name directly opens that Agent's native DSH Session, where you can converse directly;
- Idle members without a session are activated first, then opened;
- "⋯" still opens the member profile, which also adds a "Direct Conversation" button.

## 0.3.11 — 2026-11-10

- Fixed idle default members not receiving the Main stream: when the owner has no session, activate it automatically first, then record `wake/delivered`;
- Project adds a working directory: the default project prompts on first entry, new projects require it, and member cwd uses the project directory;
- Multiple Projects are distinguished by name + workspacePath, showing each directory when switching;
- The `team` tool adds `members` (returning exact id/name/role); when creating a Task, ownerId/assigneeId are resolved and validated by id or name;
- The Main stream wake prompt injects the member id list, preventing models from treating pinyin names as ownerId.

## 0.3.10 — 2026-11-09

- Default members change to novel-style virtual names: Moyuan (PMO Lead) / Qinglan (Executor) / Baiyan (QA Acceptor);
- Old default names from 0.3.9 and earlier (Shenzhou / Linlan / Guqing) are upgraded automatically when opening a Project;
- Only exactly matching old default names are upgraded; user-customized names are not overwritten.

## 0.3.9 — 2026-11-09

- Icon changed to minimalist lines: double eaves + projecting eaves + columns + abyss water, unified for the sidebar and market icon;
- awesome-dsh-plugin category changed to `agi` (AGI architecture exploration).

## 0.3.8 — 2026-11-09

- Inbox "Conversation" returns to Wenyuan Pavilion's internal main conversation, no longer depending on the host `layout.selectPanel(conversation)`;
- Fixed the error message "spike: the host has no available layout…" when clicking Back in an empty inbox.

## 0.3.7 — 2026-11-09

- Sidebar PanelIcon actually uses the Wenyuan Pavilion seal icon (previously still a loop placeholder);
- The icon is synced to the npm package, README, and market entry.

## 0.3.6 — 2026-11-09

- New icon: double-eave pavilion + three-bay columns + abyss water pattern + vermilion seal, in ink blue / gold / vermilion;
- The desktop profile installs 0.3.6 from npm and loads it after restart.

## 0.3.5 — 2026-11-09

- New Project default members: Shenzhou (PMO Lead) / Linlan (Executor) / Guqing (QA Acceptor), all editable in member profiles;
- The default Lead becomes the Project owner, so a one-sentence kickoff can wake the team directly;
- Provider / Model changed to dropdowns reading DSH `llm.listProviders()` + `llm.listModels()`, no more manual id entry;
- Added `GET /ai-team/api/models` and `lib/host/model-catalog.js`;
- Default members are seeded only once when a Project has no Agents, without overwriting the user's existing roster.

## 0.3.4 — 2026-11-09

- README polish: branding, quick start, capability map, architecture diagram, API, verification evidence, documentation index;
- Published to npm / GitHub Releases, adding repository / homepage / keywords / LICENSE;
- The desktop profile changes to installing from npm.

## 0.3.3 — 2026-11-09

- Product display name changed to "Wenyuan Pavilion", chosen for its sense of collecting and preserving, collating, and compiling;
- Keeps the package name `@suifei/dsh-ai-team` and the internal Team domain object unchanged.

## 0.3.2 — 2026-11-09

- Product display name changed to "Three Departments", with the subtitle "Three Departments and Six Ministries";
- Fixed hot reload failing with `BOOT_FAILED / permission services are unavailable` when the permission service is not ready; Host explicitly injects `permissionPresets` and `sandboxPolicy`;
- Robust handling for empty four-quadrant items / null taskNumber / decision items without a taskId, avoiding click errors and `#null` text.

## 0.3.1 — 2026-11-09

- SkillOpt fully built-in: 7 `skillopt_*` tools, Python engine bootstrap, and the `skillopt-sleep` skill ship with the plugin instead of installing into the user's DSH;
- Cold recovery re-mounts the member preset, fixing `pwsh/read/write` tools disappearing after restart;
- Failed decisions automatically carry taskId; cross-Project inbox can open a Task in one click;
- Dual real-provider SSE: DeepSeek and Zhipu each with independent project buckets;
- 82 tests.

## 0.3.0 — 2026-11-09

- Concurrent ProjectRuntime: startup opens all Projects, each with its own ledger/Waker/SSE/Team tool routing;
- Cross-Project inbox: aggregation, project marker, per-project ack, switch project before opening a Task;
- V-10: added a mid-turn degradation E2E test hook for real turns (production 403); the guard repairs permissions before tool calls;
- billing/network: test-only `ai-team-fault` LLM adapter; the real Agent loop verifies 402 and ECONNRESET classification/recovery;
- Skills: added the `ai-team-files` provider, discovering `~/.dsh/skills` and project skills; four skills — nuwa/distilly/darwin/SkillOpt — installed and loaded by real members.

## 0.2.6 — 2026-11-09

- Pre-tool-call permission guard: if a managed member is downgraded mid-turn, repair to danger-full-access before the next tool step; if it cannot be fixed, reject;
- Non-member tool calls are unaffected;
- V-10 moved forward from "check only at activation" to every tool call.

## 0.2.5 — 2026-11-09

- Member config adds `preset`: `standard / ptc / minimal / cordis`, default `standard`;
- The profile drawer can choose a run recipe;
- At activation the corresponding preset is mounted; unknown recipes are rejected by validation.

## 0.2.4 — 2026-11-09

- Fixed member toolchain: mount the `standard` preset in `agents.create`'s setup, giving members full tools like pwsh/read/write/edit/skill;
- Real members use pwsh to write files, use skill to load DSH skills, and write results;
- Health check exposes `presets` and `skillsService`.

## 0.2.3 — 2026-11-09

- Member activation/wake injects a summary of DSH's `skills` directory (name/description/when to use, up to 12 entries);
- Full skill bodies are loaded on demand by the member's own `skill` tool;
- Keeps bounded injection of `<dataDir>/skills/<name>/SKILL.md`.

## 0.2.2 — 2026-11-09

- Multiple Projects with single-active switching: each Project has an independent ledger, with a `projects.json` index;
- Host `project.create` / `project.activate`;
- UI new-project dialog + project list switching;
- After switching, re-fetch bootstrap and reconnect SSE; unfinished Tasks are recovered by `team/startup`;
- Known limitation: only one Project runtime is open at a time; inactive projects do not wake concurrently.

## 0.2.1 — 2026-11-09

- QA checklist hard gate: `qaRequired` + `qaChecklist`; all must pass to accept.
- Startup recovery: `team/startup` recovers unfinished Tasks with no timers; real restart E2E passes.
- Extracted `ProjectRuntime` (default project behavior unchanged) in preparation for multiple Projects.
- Fixed the profile drawer white screen (selectedTask referenced before early-return / data null).
- Real browser verification of DM: `member.message` + wake, member session moves forward.

## 0.2.0 — 2026-11-09

M2.5 "Team Evolution" iteration.

### New

- Member profile: name / role / personality / profileVersion; editable by the Human; an empty personality is treated as "no change".
- Self-evolution: `team.evolve` allows only the Agent to change its own personality; a reflection wake triggers after acceptance; actually ran end to end and wrote `member/distilled`.
- Model distillation: `member.distill(mode:'model')` is a single-step Host call to `llm.stream`, no tools, fixed JSON schema; actually ran end to end.
- Talent pool: `member.leave` / `member.rejoin`, identity and session preserved; `member.takeover` takes over legacy Tasks, keeping claim/takeover history.
- QA: `qaRequired` hard gate, `qaChecklist` item-by-item pass, QA-priority automatic reviewer; real QA automatic acceptance.
- Notes/skills: `team.note` / `team.skill` / `team.recall`; `<dataDir>/skills/<name>/SKILL.md` loaded into the prompt within bounds.
- Direct messages: `member.message` wakes only the target member.
- Following: `task.follow`; after acceptance, generates `followed_task_update` for those still following.
- Inbox: real `data.inbox`, ack, open Task; failure recovery UI (change config + retry).
- Startup recovery: `team/startup` recovers unfinished Tasks, no timers; real restart E2E.
- Task action UI: cancel / reopen / delete / reassign; Thread reply/accept/return real commands.
- Install/uninstall/upgrade docs and profile isolation checks.

### Tests

- `node --test` 71/71.

### Known Limits

- Single machine, single Human; multiple Projects still center on the default Project.
- Skill files only enter the prompt; they are not executable tool registrations.
- External failure injection covers only real 401; billing/network injection still pending.
- Multiple Projects, V-10, and real uninstall/upgrade drills not completed.
