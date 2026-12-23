/**
 * dsh-ai-team — Client half (M2.5 workbench).
 *
 * A three-pane project workbench rendered inside the DSH `main` slot:
 *   left  = page nav + Project tree + Agents
 *   center= project header + Main stream / Board / Situation tabs + composer
 *   right = Task Thread panel (discussion, acceptance, done receipt)
 *
 * UI references: docs/04 §4–§7/§10, docs/appendix/D §2–§3, docs/07 §4–§6.
 * The client reads `/ai-team/api/bootstrap` and the SSE change stream; every
 * write goes through `POST /ai-team/api/projects/:id/commands`. Without the
 * endpoint it shows an honest error state with retry — no embedded demo data.
 * The registration contract (`sidebar.panellist` id `ai-team`, `main` key
 * `ai-team`) is unchanged.
 *
 * Colors come from `--dsw-alias-*` only; radii/font steps from host tokens.
 */
window.__ModuleLoader__.load({
	id: '@beblank/dsh-ai-team-english',
	factory(require) {
		const React = require('react');
		// 0.2 shared components were exported by the host directly; 0.3 split them into the /client entry.
		let primitives;
		try { primitives = require('@deepseek-ai/dsh-client-ui-primitives/client'); }
		catch { primitives = require('@deepseek-ai/dsh-client-ui-primitives'); }
		const { Button, MarkdownText, Modal, StateDot, Tag, Tooltip, useModalLayer, modalSelector } = primitives;
		const h = React.createElement;
		// <form-controls>
		// The host Input wraps a span, and InlineEditor takes over Enter / Esc. Here keep the native
		// node and its ref, form constraints, and events; control appearance and state come from the host theme.
		const inputControl = props => h('input',props.type==='file' ? props : {...props,'data-at-control':
			props.type==='checkbox' || props.type==='radio' ? 'toggle' : 'input'});
		const areaControl = props => h('textarea',{...props,'data-at-control':'textarea'});
		const selectControl = (props,...options) => h('select',{...props,'data-at-control':'select'},...options);
		// </form-controls>
		const NS = 'agentTeam';
		const PKG = '@beblank/dsh-ai-team-english';
		const WEBSITE = 'https://suifei.github.io/dsh-ai-team/index.html';


		const zh = {
			acceptNextInput: 'Use next suggestion',
			followupAction: 'Engineering suggestions',
			engineeringPending: 'Evaluating engineering suggestions…',
			engineeringDuplicate: 'The suggestion matches the predicted message',
			engineeringEmpty: 'No engineering suggestion passed validation this turn',
			engineeringFailed: 'Evaluation did not finish. Refresh to retry',
			preferredAction: 'Recommended',
			chooseAction: 'Choose a suggestion to edit in the composer',
			refreshNextInput: 'Refresh with the model (may use tokens across multiple requests)',
			directUsage: 'Additional model usage · All sessions and projects in this profile · Last 7 days',
			directScope: 'Direct plugin calls are separate from project turns. The latest 100 calls are listed below. Missing usage is shown as —. Totals use the provider’s cache accounting.',
			directSummary: '{calls} calls · {tokens} known tokens · {missing} missing usage',
			directEmpty: 'No direct calls recorded in the last 7 days.', directUnavailable: 'Plugin usage records unavailable.',
			directSource: 'Source', directWhen: 'Time', directStatus: 'Result', directModel: 'Model', directMs: 'Time (ms)', directCache: 'Cache read',
			directInput: 'Uncached input', directWrite: 'Cache write',
			direct_catch_up:'Session open',direct_live:'Turn update',direct_manual:'Manual refresh',direct_pmo:'PMO advice',direct_board:'Member update',direct_distill:'Distillation',
			direct_prediction:'Prediction',direct_goal:'Goal',direct_decision:'Decision',direct_digest:'Digest',direct_review:'Review',direct_draft:'Draft',direct_assessment:'Assessment',direct_rule:'Project rules',
			preparingNextInput: 'Preparing a suggestion…',
			humanIntentReview:'Session review', intentChanges:'Revisions', intentLimits:'Constraints', intentOpen:'Unresolved', intentExtract:'Source excerpt',
			panel: 'Wenyuan Pavilion',
			sessionBoard: 'Open Wenyuan Pavilion board',
			sessionProjectBoard: 'Open board for {project}',
			back: 'Back',
			inbox: 'Inbox',
			board: 'All tasks',
			projects: 'Projects',
						main: 'Main',
			boardTab: 'Board',
			centerTab:'Task center', centerInput:'Find a task or tell the team what you need', centerFind:'Find', centerAgent:'Assignee', centerProgress:'Progress', centerReview:'Review', centerEvidence:'Evidence', centerPassed:'Passed first review', centerRepassed:'Passed re-review', centerFirst:'First review', centerRecheck:'Awaiting re-review', centerChanges:'Changes requested', centerDispatchHint:'No matching task. Send this request to the team.', centerSource:'Source instruction', centerRelated:'Related tasks', centerHistoryError:'Could not load the task history. Retry.',
			tabSituation: 'Overview',
			tabsAria: 'Project views',
			composer: 'Message the project lead, @ others to notify them too. Paste or drop images and files',
			attachAdd: 'Add images or files',
			attachRemove: 'Remove {name}',
			attachUploading: 'Attachments are still uploading; send again in a moment.',
			attachFailed: 'Upload of “{name}” failed: {message}',
			attachDrop: 'Drop to attach images or files',
			attachTaskMode: 'Attachments go with discussion messages; task mode sends none.',
			quickTask: 'Assign task', quickHelp: 'Describe the goal and acceptance criteria. The lead will break down and assign the work.',
			slotsTitle:'Concurrency and queue', slotsRunning:'Running', slotsAvailable:'Free', slotsQueued:'Queued', slotsUnknown:'Unknown',
			slotsLimit:'Effective limit', slotsHost:'Host limit', slotsConfigured:'Plugin setting', slotsFollow:'Follow host',
			slotsLive:'Includes all active child agents in this project, including leads and reviewers', slotsRecorded:'Based on the host limit', slotsDefault:'No live host data',
			slotsManual:'Custom limit', slotsApply:'Apply to all projects', slotsSaved:'Concurrency setting saved', slotsFailed:'Could not save. Check the DSH plugin settings and retry.',
			slotsHelp:'Each project has its own slots, capped by DSH. Lowering the limit keeps active agents running.', slotsExcess:'Above the host limit. At most {n} can run at once.',
			slotsEmpty:'No members queued', slotsCapacity:'Waiting for a slot', slotsInbox:'Waiting for delivery', slotsTree:'Waiting for the previous session to end', slotsStarting:'Starting',
			reviewLoad:'Awaiting review', reviewAssigned:'Assigned', reviewWaiting:'Waiting for a reviewer', reviewPeople:'Reviewers assigned: {n}', slotsMemberQueue:'Members queued',
			reviewAdd:'Add one QA reviewer', reviewRole:'Independent review', reviewHint:'{name} joins this project permanently and uses the default model in a separate session under the same concurrency limit.',
			reviewJoined:'{name} joined the project.', reviewChanged:'The queue or team changed. Check the latest status before retrying.',
			quickPrompt: 'Describe the goal and how to verify it. Paste screenshots or drop files. For example, fix export encoding and verify one English and one Chinese file.',
			quickAttach: 'Attach files', quickLimit: 'Up to {count} files, {size} MB each.',
			quickRejected: 'Files were not added. Remove this warning and choose again.', quickMissingReceipt: 'No receipt received. Try again.',
			quickManual: 'Create manually', quickManualHint: 'Specify the result and checklist in main chat.',
			quickSent: 'Sent to the team', quickWaiting: 'Waiting for a reply or task', quickTrack: 'View request',
			quickPaused: 'Project dispatch is paused.', quickResume: 'Resume dispatch', quickPilot: 'A pilot run is in progress.',
			quickPlanBusy: 'A plan is in progress. Your new request stays in drafts until you send it after the plan ends.',
			quickPrefix: 'New task: ', quickDraft: 'Draft saved', quickFailed: 'Remove failed uploads to attach them again.',
			mentionList: 'Mention a member',
			taskPlaceholder: 'Task title: what to do',
			taskDefinitionPlaceholder: 'Definition of done (required): how it is accepted, with what evidence',
			taskDefinitionAria: 'Definition of done',
			qaChecklistPlaceholder: 'QA checklist, one per line (required when QA is on)',
			qaChecklistAria: 'QA checklist',
			taskDefinitionRequired: 'Write the definition of done before creating a Task.',
			discuss: 'Discuss',
			taskMode: 'Task',
			send: 'Send',
			createTask: 'Create task',
			enterHint: 'Ctrl/⌘ + Enter to send',
			discussEnterHint: 'Enter to send · Shift+Enter for a new line',
			thread: 'Task record',
			closeThread: 'Close task record',
			threadChat: 'Agent session',
			taskDetail: 'Task details',
			centerAll:'All', centerSlice:'Filter tasks by status', centerFiltered:'No matching tasks in this filter', centerLinks:'Task links',
			centerReplies:'Replies {n}', centerInputs:'Sources {n}', centerDepends:'Prerequisites {n}', centerAfter:'Dependents {n}', centerChecks:'Acceptance checks',
			centerNoRecords:'No records in this category yet', centerUpdated:'Last updated', centerReviewer:'Reviewer', centerNotChecked:'Not checked',
			centerLatest:'Recently updated first',
			resultDefinition: 'Definition of done',
			qaProgress: 'QA {done}/{total}',
			updated: 'Updated',
			follow: 'Follow',
			unfollow: 'Unfollow',
			convert: 'Turn into task',
			you: 'You',
			reply: 'Ask about this task or tell the team what to do next…',
			replyHint: 'Will send on #{seq}',
			replyHintNew: 'Will start a new thread',
			owner: 'Owner',
			executor: 'Runs',
			unassigned: 'Unassigned',
			blocked: 'Blocked',
			dependsOn: 'depends on',
			centerList:'List', centerMap:'Dependencies', mapRoot:'Start', mapLayer:'Layer {n}', mapLoose:'Independent', mapUnknown:'Check dependencies',
			mapHint:'Drag to pan · Scroll to zoom · Amber arrows mean waiting', mapWaiting:'Waiting on', mapNext:'Downstream',
			mapKeys:'Arrow keys to pan, + and − to zoom, 0 to fit, 1 for actual size, Home to locate the current task. Select a number to inspect a prerequisite.',
			mapIn:'Zoom in', mapOut:'Zoom out', mapFit:'Fit view', mapLocate:'Locate current task', mapReset:'Actual size', mapOverview:'Click to zoom in at a point',
			mapMissing:'Missing prerequisite', mapCount:'{n} tasks', mapReplay:'Replay', replayBack:'Previous', replayNext:'Next',
			mapCompare:'Compare', mapPick:'Choose one more task to compare', mapClear:'End comparison', mapSummary:'Last submission', mapRemove:'Remove from comparison',
			replayNote:'Read-only milestones for this task. No tasks are run.', replayEmpty:'No recorded milestones yet', replayOriginal:'Open original record',
			replayReassigned:'Reassigned', replayReopened:'Reopened',
			replayCreated:'Created', replayClaimed:'Claimed', replaySubmitted:'Submitted', replayAccepted:'Accepted', replayReturned:'Returned', replayAll:'All records',
			replyCount: '{n} replies',
			stPending: 'To do',
			stInProgress: 'In progress',
			stPendingAcceptance: 'To accept',
			stHumanQa: 'Needs human review', humanQaHint: 'No eligible independent reviewer is available. Check the evidence yourself or add a qualified team member.',
			irreversibleHint: 'This action cannot be undone. You must check the evidence and confirm it yourself, even if you add a QA reviewer.',
			stDone: 'Done',
			stCancelled: 'Cancelled',
			agentRunning: 'Running',
			agentIdle: 'Idle',
			agentDefaultModel: 'Default model',
			agentFailure: 'LLM failure: {category} · attempt {n}',
			agentFailureShort: 'failed',
			agentProvisioning: 'Preparing memory',
			agentFailed: 'Failed',
			agentRetired: 'Retired',
			groupCreated: '{n} tasks created',
			groupBlocked: '{n} blocked',
			groupMore: 'Show {n} more',
			groupLess: 'Collapse {n}',
			fromDiscussion: 'Promoted from discussion',
			loading: 'Loading…',
			loadFailedTitle: 'Workbench unreachable',
			loadFailedBody: 'The bootstrap endpoint (/ai-team) cannot be reached; confirm the plugin is enabled and retry.',
			bootFailure503: 'Wenyuan Pavilion could not initialize. Check its startup error in the host log and retry.',
			bootConnection503: 'The host connection service is unavailable. Check that Wenyuan Pavilion is installed in desktop for the desktop app or web for the browser, then restart that host.',
			bootUnknown503: 'The host or Wenyuan Pavilion is unavailable. Check whether a DSH workspace or Settings opens, then retry.',
		streamDown: 'Live updates stopped; the view may lag while the stream reconnects…',
		heapPressure: 'Host memory is low. Dispatch and suggestions are on hold. Queued messages for running projects will resume when memory recovers.',
		teamPrompts: 'Team prompts', promptScope: 'Applies to all projects in this DSH profile starting next turn.',
		projectControls: 'Project actions',
		projectHelp: 'Action guide',
		prompt_report: 'Reports', prompt_engineering: 'Engineering', prompt_lead: 'PMO', prompt_executor: 'Execution', prompt_qa: 'Review', prompt_advice: 'Next steps', prompt_prediction: 'Next message',
		promptDefault: 'Default', promptCustom: 'Custom', promptReset: 'Restore default', promptDirty: 'Unsaved',
		promptHint_report: 'How the team explains progress and results', promptHint_engineering: 'How the team investigates problems and keeps the workspace clean',
		promptHint_lead: 'How the lead and PMO choose the next step', promptHint_executor: 'How contributors deliver their work',
		promptHint_qa: 'How reviewers verify deliverables', promptHint_advice: 'How chat and PMO weigh possible next steps', promptHint_prediction: 'How DSH predicts your next message',
		promptEmpty: 'Enter a prompt or restore the default.', promptError: 'Could not read or save prompts. Please try again.',
		streamUp: 'Live updates are back.',
			spike: 'AI Team',
			spikeTitle: 'Wenyuan Pavilion AI Team workbench: compile, collate, edit; direction, acceptance and ledger.',
			navAria: 'Page navigation',
			websiteGuide: 'Website & guide',
			menu: 'Menu',
			menuAria: 'Open the project and member menu',
			projectsAria: 'Projects',
			projectFind: 'Find a project by name', projectNoMatch: 'No matching projects',
			findOpen:'Quick find', findHint:'Project, #task, title, member or action',
			findTask:'Tasks', findMember:'Members', findPlace:'Shortcuts', findHere:'Current project',
			findNone:'No results. Try another keyword.', findKeys:'↑ ↓ Select  Enter Open  Esc Close',
			projectBasics: 'Project settings', projectGoalHint: 'What should the team deliver? You can also ask in the main chat later.',
			projectNameHint: 'Choose a recognizable name', projectOptional: 'Optional',
			agentsAria: 'Agents',
			streamAria: 'Main stream',
						situationAria: 'Project situation',
			threadAria: 'Task discussion',
			composerAria: 'Write a message',
			modeAria: 'Send mode',
			columnAria: '“{title}”, {n} items',
			emptyStreamTitle: 'Say what needs doing',
			emptyStreamBody: 'For example: fix the three failing regressions.',
			emptyStreamExample: 'Review the existing project materials, identify the most useful next step, and explain how to do it and verify the result.',
			fillExample: 'Use this example',
			emptyBoardTitle: 'No tasks yet',
			emptyBoardBody: 'Say it in the discussion, or turn a message into a task.',
			emptyBoardAction: 'Back to main',
			inboxTitle: 'Inbox',
			inboxGoal: 'Review messages and deliveries across projects, or check risks in this project',
			inboxNew:'Unread', inboxReviews:'Reviews', inboxRisk:'Project risks', inboxPast:'History',
			inboxNoReviews:'No deliveries awaiting review', inboxNoRisks:'No open risks in this project', inboxNoPast:'No past messages',
			inboxUnavailable:'Could not load this view. Try again.', inboxResolve:'Resolve decision',
			inboxEmptyTitle: 'Nothing needs you',
			inboxEmptyBody: 'Member failures, decisions and mentions land here.',
			inboxDecisionTitle: 'Decision required',
			inboxItemTitle: 'Inbox message',
			inboxCompletedTitle: 'Task completed: {title}',
			inboxOpenTask: 'Open Task',
			inboxOpenCard: 'Open #{number}',
			inboxOpenCardN: 'Open card {n}',
			inboxRecoverMember: 'Recover {name}',
			inboxStateRead: 'Read',
			inboxStateResolved: 'Handled',
			inboxStateDismissed: 'Dismissed',
			inboxStateSuperseded: 'Superseded',
			inboxAck: 'Acknowledge',
			inboxAcked: 'Marked handled.',
			decisionChoose: 'Choose…',
			decisionAnswer: 'Write your decision',
			decisionRecommend: 'Recommended',
			decisionAdopt: 'Adopt',
			decisionAdoptAll: 'Adopt all suggestions',
			decisionAdoptHint: 'Adopt a suggestion, then edit if needed',
			decisionReopen: 'Decide again',
			decisionReopenSuffix: 'review',
			decisionReopened: 'A new editable decision item is ready.',
			decisionSubmit: 'Submit decision',
			decisionSubmitted: 'Decision sent to the team.',
			inboxEmptyAction: 'Open the board',
			projectEmptyTitle: 'No projects yet',
			projectReloadHint: 'Reload the project list to select a project, set its workspace and assign tasks.',
						emptyColumn: 'None',
			expandDone: 'Show all',
			collapseDone: 'Collapse',
			threadEmptyTitle: 'No messages yet',
			threadEmptyBody: 'No task record yet. Reply below, or open the Agent session for full context.',
			acceptance: 'Acceptance',
			candidate: 'Candidate',
			acceptAssigned: '{name} is reviewing this task. You can also check the evidence and decide yourself.',
			irreversibleNote: 'This acceptance cannot be undone (merge, release, external delivery).',
			irreversibleCheck: 'I understand; this cannot be undone',
			acceptCta: 'Accept and mark done',
			acceptIrreversibleCta: 'Accept, no undo',
			requestChanges: 'Request changes',
			resultSummary: 'Result',
			evidence: 'Evidence',
			submissionAudit: 'Submission check',
			auditMatches: 'Claims match observations',
			noEvidence: 'No evidence yet',
			noSummary: 'The executor submitted no result summary',
			diff: 'Diff',
			noDiff: 'No diff provided',
			taskActions: 'Task actions',
			actCancel: 'Cancel task',
			actReopen: 'Reopen',
			actReassign: 'Reassign…',
			cancelPrompt: 'Cancellation reason (optional)',
			cancelDone: 'Cancelled #{n}.',
			reopenPrompt: 'Reopen reason (optional)',
			reopenDone: 'Reopened #{n}.',
			deleteConfirm: 'Only a never-claimed pending Task can be deleted; it becomes a tombstone. Continue?',
			deleteDone: 'Deleted #{n} (tombstone).',
			reassignPrompt: 'Reassign the accountable owner to (name):',
			reassignDone: 'Reassigned #{n} to {name}.',
			reassignNoTarget: 'No active member is available for reassignment.',
						actDelete: 'Delete',
			convertTitle: 'Turn into task',
			titleLabel: 'Title',
			convertNamePlaceholder: 'One line about what needs doing',
			convertDod: 'Definition of done',
			convertDodPlaceholder: 'What counts as done: a verifiable result or evidence',
			convertContext: 'Context: {m} messages from #{n}',
			convertCancel: 'Cancel',
			convertSubmit: 'Create task',
			convertDone: 'Created #{n} from this thread.',
			convertNoSource: 'This thread has no ledger messages to anchor; cannot convert.',
			conflictTitle: 'Your reply was based on an older thread and was returned',
			conflictNew: 'Thread is at #{head} ({n} new)',
			conflictContinue: 'Continue from latest',
			conflictContinued: 'Send baseline moved to #{head}.',
			replySent: 'Written to Thread #{seq}.',
			replyFailed: 'Reply failed: {message}',
			acceptNote: 'Workbench acceptance: Thread and evidence reviewed.',
			acceptDone: 'Accepted #{n}.',
			acceptFailed: 'Accept failed: {message}',
			changesNeedNote: 'Write the change request in the reply box first.',
			changesDone: 'Changes requested on #{n}.',
			changesFailed: 'Change request failed: {message}',
			followedTask: 'Following #{n}; written to the ledger.',
			unfollowedTask: 'Unfollowed #{n}; completion, blockage or decisions still appear on the board.',
			archivedNote: 'Archived projects are read-only; unarchive is not available yet.',
			agentOpen: 'Chat with {name}',
			moreActions: 'More actions',
			agentChat: 'Direct chat',
			memberOriginal: 'Open in DSH', memberEarlier: 'Load earlier messages', memberChatTab: 'Chat',
			memberDiscard: 'Discard unsaved profile changes and continue?',
			memberStart: 'Chat with {name}', memberStartHint: 'Ask a question or give instructions. Sending your message wakes this teammate.',
			memberEmpty: 'No visible messages in this session yet.', memberReadError: 'Could not load this conversation. Please retry.',
			memberFailed: 'This member is unavailable. Retry from their profile.', memberPaused: 'Project paused. Sending wakes only this member.',
			memberLimit: 'Messages cannot exceed 16,000 characters.', memberSettings: 'Manage member',
			memberDelivery_queued: 'Queued', memberDelivery_delivered: 'Delivered', memberDelivery_failed: 'Not delivered. Check member status before resending.',
			agentChatUnavailable: 'This host cannot open a Session.',
			memberTasks: 'Their tasks',
			memberNoTasks: 'No Task belongs to this member yet',
			memberNoTasksBody: 'Create or assign a Task in the Project and it appears here.',
			taskOwner: 'Owner',
			taskAssignee: 'Assignee',
			personCount: '{n} members',
			personWork: 'Active tasks for {name}',
			memberDetail: 'View tasks for {name}',
			teamPulseTitle: 'Team activity',
			teamPulseWorking: 'Members are working',
			teamPulseStarting: 'Work is in progress. New tasks will appear here.',
			memberShortcuts:'Working now', memberAll:'{n} members', memberOpenWork:'{n} open', memberSearch:'Search by name or role', memberEmpty:'No matching members',
			newProject: 'New project',
			addAgent: 'Add member',
			newProjectTitle: 'New project',
			blueprintMode: 'Start with a blueprint', blueprintPreset: 'Use a team preset', blueprintTitle: 'Pilot workflow',
			blueprintBusiness: 'What work do you do?', blueprintGoal: 'What do you want to achieve this month?',
			blueprintHumanWork: 'What are you good at and want to keep doing yourself?', blueprintHours: 'How many hours can you spend per week?',
			blueprintWork: 'What work would you hand off first?', blueprintKind: 'Choose a work category',
			blueprintManual: 'Minutes per manual run', blueprintFrequency: 'Runs per week',
			blueprintAddOption: 'Add a candidate with measured effort', blueprintRemoveOption: 'Remove candidate', blueprintPreview: 'Preview blueprint', blueprintEdit: 'Edit answers',
			blueprintConfirm: 'Confirm blueprint and create project', blueprintDocument: 'View blueprint and role prompts',
			blueprintSample: 'Text from a real sample', blueprintSampleHint: 'Provide one sample. Remove credentials and private information first.',
			blueprintStart: 'Confirm sample and dispatch', blueprintRunning: 'The pilot task is in progress. Find its draft, evidence and review on the task card.',
			blueprintMeasured: 'Estimated weekly savings of {minutes} minutes', blueprintHumanMinutes: 'Human minutes for this run, including preparation and review',
			blueprintMeasure: 'Confirm the draft and record time', blueprintExpand: 'Confirm adding independent QA',
			blueprintExpandHint: 'The draft met your needs and saved time. You can now hand review to a dedicated member.',
			blueprintRerun: 'Confirm rerun on the same sample', blueprintRerunHint: 'Test the new review handoff with the same sample, then compare it to the two-agent run.',
			blueprintImprove: 'The pilot saved no additional human time. Tune the workflow and rerun the same sample.',
			blueprintReviewGap: 'A person reviewed this run. Adjust the workflow and rerun the sample so the assigned reviewer can complete it.',
			blueprintAdjustment: 'What change will this run test?', blueprintComplete: 'Independent QA is working and took less human time than the two-agent pilot.',
			blueprintPaused: 'The project is stopped. Resume it to dispatch work.', blueprintDecision: 'View pending decisions',
			blueprintPmoHint: 'The project lead advances the pilot using samples and acceptance results. You approve external actions. Turn off to review decisions in your inbox.',
			blueprintPmoEnable: 'Turn on to let the lead advance the pilot using samples and acceptance results. You still approve external actions.',
			blueprintLeadContact: 'Contact the team lead in the project conversation.',
			blueprintProcessTitle: 'Pilot progress', blueprintPhaseSample: 'Sample', blueprintPhaseWork: 'Work', blueprintPhaseReview: 'Review', blueprintPhaseMeasure: 'Measure', blueprintPhaseExpand: 'QA rerun',
			blueprintSaveSample: 'Save sample and baseline', blueprintSaveAdjustment: 'Record change', blueprintSaveTime: 'Record actual time', blueprintViewRecord: 'View pilot record',
			blueprintSampleNeeded: 'A real sample and manual baseline are needed', blueprintPrepared: 'Sample and baseline recorded. Ready to dispatch.',
			blueprintWorkBy: 'Assigned to {name}', blueprintReviewBy: 'Waiting for {name} to review the checklist',
			blueprintActorFailed: '{name} has a session error. This stage is waiting for recovery.', blueprintViewMember: 'View member',
			blueprintDraftConfirmed: 'PMO confirmed the draft based on the review', blueprintTimeNeeded: 'Waiting for actual human time', blueprintTimeQueued: 'Actual time recorded. Waiting to assess savings.',
			blueprintTimeRecorded: 'Recorded {minutes} human minutes', blueprintBaselineProof: 'Manual baseline {minutes} min', blueprintReviewProof: '{done}/{total} checks passed',
			blueprintAutoAdvance: 'PMO will advance when the recorded evidence supports it', blueprintHumanAdvance: 'Waiting for you to confirm the next stage',
			projectName: 'Project name',
			projectGoal: 'Goal',
			goalList: 'Goals', goalFocus: 'Focus', goalQueue: 'Queued', goalAwait: 'Waiting for the lead to plan the work',
			flowPlan: 'Workflow', flowPreview: 'Preview steps', flowEdit: 'Edit text', flowStart: 'Create and start',
			flowGuide: 'Write the goal on the first line, then one deliverable per line. Preview to reorder steps and assign members.',
			flowExample: 'Improve registration\nDocument the failure and reproduction steps\nFix it and add regression tests\nVerify with a new account and attach the results',
			flowCheck: 'Add a goal of up to {title} characters and at least one step.', flowAssign: 'Choose a member',
			flowLimit: 'Split this workflow into at most {steps} steps of up to {result} characters each.', flowDuplicate: 'Two steps are identical. Give each one a distinct deliverable.',
			flowReview: 'Steps run in order by default. Only run independent steps in parallel if they edit different files. All steps in a group must pass review before the next group starts.',
			flowParallel: 'Parallel', flowTogether: 'Run steps {range} in parallel', flowSplit: 'Split before step {n}', flowNeed: 'Needs {n} members',
			flowWait: 'Wait for step {range} to pass', flowJoin: 'Join after steps {range} pass', flowConflict: 'Choose different members for parallel steps.',
			flowRunning: 'Running in parallel', flowReset: 'Steps changed. Review which steps can run in parallel again.',
			flowBusy: 'Preview now. Finish or cancel outstanding tasks before starting a new workflow.',
			flowPaused: 'Resume project dispatch before starting a workflow.', flowNoAgent: 'Add or restore an available team member first.', flowReady: 'Workflow created',
			flowUp: 'Move up', flowDown: 'Move down', flowSteps: 'Steps', flowRemove: 'Remove step',
			flowPrevious: 'Previous', flowNext: 'Next', flowCurrent: 'Current step',
			goalAdvice: 'PMO recommendation',
			goalBlocked: 'Blocked', goal_decision: 'Decision needed', goal_dependency: 'Waiting for task #', goal_failure: 'Member failed',
			goal_changes: 'Changes requested', goal_humanQa: 'Your review needed', goalUpdated: 'Goals updated',
			workspace: 'Workspace',
			workspaceUnset: 'This Project has no workspace yet',
			workspaceHint: 'Before assigning work, choose the project folder where the team will read and write files.',
			workspaceChangeHint: 'After moving the project or switching repositories, choose the folder for future tasks. Existing files stay in place.',
			workspaceChoose: 'Choose directory',
			workspaceChange: 'Change directory',
			backgroundWork: 'Background work',
			backgroundWorkHint: 'Schedule follow-ups, choose who handles them, or review long-term memory and pending notifications.',
			followups: 'Follow-ups',
			projectMemory: 'Project memory',
			notificationOutbox: 'Notification outbox',
			followupMember: 'Member',
			firstDue: 'First follow-up',
			repeatMinutes: 'Interval in minutes (blank for once)',
			recordId: 'Record ID',
			recordBody: 'Content',
			memoryInstruction: 'Instruction',
			memoryPreference: 'Preference',
			memoryProgress: 'Progress',
			memoryReference: 'Reference',
			noRecords: 'No records',
			deliveryPending: 'Pending delivery',
			deliveryDone: 'Delivered',
			recordCancelled: 'Cancelled',
			timerScheduled: 'Scheduled',
			timerDone: 'Wake delivered',
			nextDue: 'Next due',
			removeRecord: 'Remove',
			editRecord: 'Edit',
			stateOn: 'On', stateOff: 'Off', statePaused: 'Paused',
			compactLabel: 'Compact handoff',
			compactHint: 'Members start with acceptance notes and evidence links, then consult the originals as needed. Turn off for standard handoffs.',
			compactEnable: 'Turn on for long task chains. Members start with acceptance notes and evidence links and can still read the originals.',
			pmoLabel: 'PMO auto',
			pmoHint: 'The project lead makes routine decisions and assigns follow-up work. Turn off to review decisions in your inbox.',
			pmoEnable: 'Turn on to let the project lead make routine decisions and assign follow-up work without waiting for you at each step.',
			routingHint: 'Continue this member’s DSH conversation and view their tasks in the workspace.',
			runLabel: 'Project run',
			runStateHint: 'Click to pause automatic dispatch. Active turns can still finish and submit their results.',
			runResumeHint: 'Click to resume automatic dispatch and deliver outstanding task notifications that still apply.',
			runStarted: 'Project started: PMO begins at the next tick.',
			runStopped: 'Automatic dispatch paused. Active turns can finish and submit.',
			handoffBtn: 'Generate handoff doc',
			handoffHint: 'For handover or review, click to save a Markdown timeline of your instructions and tasks in the workspace docs/ folder.',
			handoffDone: 'Handoff document written: {path}',
			cancelAllPending: 'Cancel all pending ({n})',
			cancelAllHint: 'Batch-cancel every pending task (one by one, with a summary)',
			cancelAllDone: 'Batch cancel done: {done} ok, {failed} failed.',
			working: 'Working…',
			archiveProject: 'Archive project',
			archiveHint: 'When work is complete, confirm to remove this project from the workbench. Records and sessions remain. Keep at least one active project.',
			archiveConfirmTitle: 'Archive project',
			archiveConfirmBody: 'Archive "{name}" and remove it from the workbench? The ledger is kept and member DSH sessions are unaffected.',
			pmoEnabled: 'PMO auto enabled.',
			pmoDisabled: 'PMO auto disabled; decisions go back to the inbox.',
			notifyTaskCreated: 'New Task created',
			notifyTaskClaimed: 'Member claimed a Task',
			notifyTaskSubmitted: 'Task submitted for acceptance',
			notifyTaskAccepted: 'Task accepted',
			notifyTaskChanges: 'Task returned for changes',
			notifyThread: 'New Thread message',
			notifyInbox: 'New inbox item',
			notifyStream: 'New main-stream message',
			streamUnseen: '{count} new messages',
			notifyClose: 'Dismiss notification',
			workspaceRequired: 'Set the Project workspace first.',
			workspaceSaved: 'Project workspace saved.',
			workspaceDialogTitle: 'Set Project workspace',
			workspaceDialogHint: 'Members run Tasks in this directory; separate Projects use separate directories.',
			workspacePathPlaceholder: 'e.g. D:/work/my-project',
			workspacePickUnavailable: 'The host’s directory picker is unavailable for this form. Paste or enter the full path in the Workspace field.',
			workspacePickFailed: 'Could not open the directory picker. Retry, or paste or enter the full path in the Workspace field.',
			workspaceBrowseTitle: 'Browse workspace directories',
			workspaceBrowseHome: 'Home',
			workspaceBrowseParent: 'Parent directory',
			workspaceBrowseChoose: 'Use this directory',
			workspaceBrowseEmpty: 'This directory has no subdirectories.',
			workspaceBrowseTruncated: 'Only some directories were returned by the host.',
			workspaceBrowseError: 'Could not read the directory. {message}',
			workspaceNewFolder: 'New folder',
			workspaceFolderName: 'Folder name',
			workspaceCreateFolder: 'Create and use',
			workspaceCancelFolder: 'Cancel creation',
			workspaceCreateFolderError: 'Could not create the folder. {message}',
			workspaceSave: 'Save directory',
			projectCreate: 'Create project',
			projectStart:'Create and assign', projectOnly:'Create only', projectMore:'Name and team', projectIdea:'What should the team deliver?',
			projectIdeaHint:'For example, build a mobile booking page that shows completed reservations.',
			projectAutoName:'Named from your goal', projectResume:'Project created. Delivery is unconfirmed. Open Assign task to retry your saved request.',
			projectCreated: 'Created project {name}.',
			projectBackToStart:'Back to assignment', projectReadRetry:'Reload project',
			projectReadFailed:'Project “{name}” was created but could not be opened. Reloading will not create another project or repeat the assignment. {message}',
			projectStarted:'Created “{name}” and sent the first assignment.',
			projectCreateRetry:'Project creation could not be confirmed. Retry without changing the request to avoid creating a duplicate.',
			projectSwitched: 'Switched project.',
			addAgentTitle: 'Add member',
			memberName: 'Name',
			memberRole: 'Role',
			memberPrompt: 'Initial instruction (optional)',
			memberPromptHint: 'e.g. Task #1 is awaiting acceptance; read tasks and review it independently.',
			memberPreset: 'Recipe',
			presetStandard: 'Standard',
			presetPtc: 'PTC',
			presetMinimal: 'Minimal',
			presetCordis: 'Creative',
			memberProvider: 'Model provider',
			memberModel: 'Model',
	memberReasoning: 'Reasoning',
	memberReasoningDefault: 'Model default',
	memberReasoningNone: 'This model declares no reasoning levels; add reasoningEfforts for it in the DSH provider settings to enable this selector',
	memberReasoningError: 'Could not read reasoning levels: {message}',
	memberReasoningAsk: 'Pick a reasoning level for {model}',
			memberProviderDefault: 'Follow system default',
			memberModelDefault: 'Follow system default',
			memberNoProviders: 'DSH exposes no models yet',
			memberModelsLoading: 'Reading the DSH model directory…',
			memberModelsError: 'Could not read the DSH model directory; system default is still available.',
			memberNoModels: 'No models for this provider',
			memberOwner: 'Make Project owner',
			memberCreate: 'Create and activate',
			memberCopy: 'Duplicate member',
			memberCopyFrom: 'Copy of “{name}”: keeps role, personality, recipe, model, output limit and skills; notes, session and tasks stay with the original.',
			talentMarket: 'Talent market',
			talentCustom: 'Custom',
			talentSearch: 'Search name, role, skill…',
			talentAll: 'All',
			talentMatches: '{shown} of {all} talents', talentReset: 'Clear filters',
			talentHire: 'Hire',
			talentCreate: 'New talent',
			tcHint: 'Set the duty and personality, install a few skills, save a reusable talent.',
			tcName: 'Name', tcRole: 'Role', tcDuty: 'Duty', tcCategory: 'Category', tcTags: 'Tags', tcTagsHint: 'comma-separated', tcPersonality: 'Personality', tcPersonalityHint: 'how it works, its style',
			tcSkills: 'Skills', tcEmpty: 'No skills yet (optional)', tcAddExisting: 'From existing', tcWriteOwn: 'Write one', tcImport: 'Import .md', tcPick: 'Pick an existing skill…', tcAdd: 'Add', tcRemove: 'Remove',
			tcImportSkill: 'Import skill', tcImportSkillFiles: 'Import .md / ZIP / .skill', tcImportSkillType: 'Choose a .md, ZIP, or .skill file.',
			tcSkillName: 'Skill name (a-z, 0-9, -)', tcSkillBody: 'Skill body (SKILL.md)', tcSkillDup: 'That skill name is already staged', tcSave: 'Save as my talent', tcSaving: 'Saving…',
			tcHostAdd: 'Add DSH skill', tcHostPick: 'Choose an installed skill', tcHostEmpty: 'No installed skills to add', tcHostUnavailable: 'The DSH skill catalog is unavailable. Make sure the host skill service is running, then try again.',
			tcHostFolder: 'Import folder', tcHostArchive: 'Import ZIP / .skill', tcHostUserRoot: 'Skill packages will be installed in your DSH user skill directory.', tcHostProjectRoot: 'Skill packages will be installed in the member workspace’s DSH skill directory.',
			tcHostNoRoot: 'Set an existing workspace for the member or project in Wenyuan Pavilion.',
			tcHostFolderType: 'Choose a skill folder that contains SKILL.md.', tcHostArchiveType: 'Choose a .zip or .skill file.', tcHostPackLarge: 'This package exceeds the upload size limit. Reduce its size and try again.',
			tcHostImporting: 'Installing skill package…', tcHostImportFailed: 'Skill package import failed ({error})',
			tcHostConflict: '{name} is already installed or being imported. Choose it from the installed skills.', tcHostUnseen: 'DSH could not resolve {name} in the selected directory. Check for a skill with the same name and try again.',
			memberSaveAsTalent: 'Save as talent', tcFromMember: 'Saved from member “{name}”: its current role, duty, personality and skills are filled in; edit before saving.', tcModelKept: 'Keeps the model: {model}', tcMissing: 'These skills have no readable body and were left out: {skills}', tcDraftFailed: 'Could not read the member draft: {error}',
			teamManagement: 'Team management', teamManageGoal: 'Manage the current project’s members or prepare team presets for new projects.', teamActiveProject: 'Current project members', teamPickProject: 'Switch active project to manage its members', teamNoActiveProject: 'Select a project that is not archived.', teamPresets: 'Team presets', teamPresetHint: 'Presets are used for new projects and do not change existing projects.', teamNoPresets: 'No available team presets.',
			projectTeam: 'Team', teamCompose: 'Compose a new team', teamComposeTitle: 'Compose a team', teamComposeHint: 'Pick talents into a team: the same talent can be hired more than once; mark one as the lead (the new project owner).', teamName: 'Team name', teamDesc: 'Description', teamMembers: 'Members', teamPick: 'Pick from talents', teamAdd: 'Add', teamLead: 'Lead', teamEmptyPick: 'Nobody picked yet', teamSave: 'Save team', teamBack: 'Back', teamDelete: 'Delete this team', teamDeleteConfirm: 'Delete your team “{name}”? Its file is removed; projects already created from it and their members are unaffected.', teamLoadFailed: 'Could not load teams: {error}',
			talentEmpty: 'No talent matches.',
			talentLoading: 'Loading the talent market…',
			talentLoadFailed: 'Could not load the talent market: {error}',
			talentSkills: 'Skills: {skills}',
			talentUser: 'Custom',
			avatarTitle: 'Avatar', avatarGender: 'Gender', avatarAge: 'Age', avatarRace: 'Kind', avatarArt: 'Style', avatarHint: 'Drawn locally from the name (hash-avatar, kept at the latest npm release); renaming gives a new face with the same settings.',
			avatar_art_flat: 'Flat', avatar_art_pixel: 'Pixel', avatar_art_ink: 'Ink', avatar_art_comic: 'Comic', avatar_art_sketch: 'Sketch', avatar_art_neon: 'Neon', avatar_art_pop: 'Pop', avatar_art_mood: 'Mood', avatar_art_watercolor: 'Watercolor', avatar_art_glitch: 'Glitch', avatar_group_human: 'Human', avatar_group_fantasy: 'Fantasy', avatar_group_animal: 'Animal', avatar_group_scifi: 'Sci-fi', avatar_group_other: 'Other',
			avatar_male: 'Male', avatar_female: 'Female', avatar_neutral: 'Neutral', avatar_baby: 'Baby', avatar_teen: 'Teen', avatar_youth: 'Young', avatar_middle: 'Middle-aged', avatar_old: 'Senior', avatar_asian: 'Asian', avatar_white: 'White', avatar_black: 'Black', avatar_brown: 'Brown', avatar_auto: 'Any',
			profileTabBasic: 'Profile', profileTabModel: 'Model', profileTabSkills: 'Skills', profileTabCollab: 'Manage', profileNotes: 'Notes', profileNotesEmpty: 'No notes yet.', profileSkillsEmpty: 'No skills yet; add one by name below, or hire a talent that comes with skills.',
			teamPickDetail: 'Talent details', teamPickDetailEmpty: 'Pick a talent to see their details. Select Add to include them on the team.', teamLeadMark: 'Lead', projectTeamMembers: 'Team members · {n}',
			peopleModelBatch: 'Set model for many', peopleModelTitle: 'Set model', peopleModelHint: 'The selected members switch to this model in every project they are in; each can still be changed in its profile.', peopleModelPick: 'Apply to {n}', peopleModelAll: 'All', peopleModelNone: 'None', peopleModelApply: 'Apply', peopleModelNeed: 'Pick a model first', peopleModelDone: 'Set {model} for {people} members ({done} ok, {failed} failed).',
			talentOfficial: 'Online', catalogNone: 'Online catalog: not synced (using the built-in one)', catalogAt: 'Online catalog: v{version} · synced {time}', catalogSync: 'Sync online catalog', catalogSyncing: 'Syncing…', catalogSyncHint: 'Fetch the latest talents and teams from the official online catalog (npmmirror / jsDelivr); every file is verified, and a failed sync leaves the current one untouched. Your own and edited talents are not affected.', catalogUpdated: 'Synced to v{version} ({files} files).', catalogLatest: 'Already up to date (v{version}).', catalogFailed: 'Sync failed: {error}', catalogClear: 'Use built-in', catalogClearConfirm: 'Delete the local online catalog and go back to the built-in one? Your own and edited talents are not affected.',
			talentFork: 'Make editable', talentForkHint: 'Copy this built-in talent into your own copy (same id, shadows the built-in) so you can install and evolve its skills; hired members use the copy on their next activation.', talentForked: 'Edited', talentRestore: 'Restore built-in', talentRestoreConfirm: 'Delete your editable copy of “{name}” and restore the built-in? Skills installed or evolved in the copy are discarded.', skillEvolve: 'Evolve', skillEvolveHint: 'Have this member optimize the skill with SkillOpt: diagnose the weakest dimension, rewrite, blind review by the reviewer; kept if better, reverted if not.', skillEvolveSent: 'Asked {name} to evolve the skill “{skill}”.', skillEvolveForked: 'Built-in talent “{talent}” was copied into an editable copy, and {name} was asked to evolve the skill “{skill}”.', skillEvolveFailed: 'Could not start skill evolution: {error}',
			talentHint: 'Choose Hire to review the name, model and skills. The member joins the project after you confirm.',
			memberHireFrom: 'Hired from the talent market: “{name}” v{version}. Role, duty, personality and skills are filled in; edit before creating.',
			dutyLead: 'Lead',
			dutyQa: 'QA',
			dutyExecutor: 'Executor',
			memberAdding: 'Creating…',
			memberAdded: 'Member created and activated.',
			cancel: 'Cancel',
			dialogConfirm: 'OK',
			reseatSession: 'Reset session',
			reseatConfirm: 'This closes the member\'s old session and rebuilds a new one in the current project workspace (a session\'s cwd is pinned at creation and cannot be changed in place). Continue?',
			reseatDone: 'Session rebuilt in the current project workspace.',
			decisionNotePlaceholder: 'Extra note (optional, recorded on the thread)',
			decisionFollowUp: 'See project progress',
			followUpMissing: 'No new stream messages since that decision yet.',
			riskTitle: 'Risk list',
			riskBlocked: 'Blocked',
			riskStaleHours: 'pending {n}h',
			riskCounts: 'blocked {blocked} · failures {failures} · stale {stale}',
			followUpMissing: 'No new stream messages since that decision yet.',
			permissionBadge: 'full access',
			permissionNote: 'This member runs with full permissions, only inside this project\'s workspace. Create projects in trusted directories only.',
			obTitle: 'Three steps to start',
			obStep1: 'Choose a folder for the team’s files',
			obStep1Done: 'Workspace is ready',
			obStep2: 'Add project members', obTeamReady: 'Team members · {n}',
			obStep3: 'Describe the result you want in the box below',
			obExample: 'Fix the three failing regressions from this run',
			obFill: 'Use example',
			teamQuiet: 'Nothing needs your attention',
			teamBusy: 'In progress · {n}',
			teamNeedsYou: 'Needs you · {n}',
			teamBlocked: 'Waiting on dependencies · {n}',
			failureAuth: 'API key invalid or unauthorized',
			failureBilling: 'Insufficient balance or quota',
			failureRateLimit: 'Rate limited — too many requests',
			failureNetwork: 'Network connection failed',
			failureServer: 'Model server error',
			failureModelUnavailable: 'Requested model not found or unavailable',
			failureContextOverflow: 'Context exceeds the model window',
			failurePolicy: 'Content rejected by safety policy',
			failureUnknown: 'Unknown failure',
			failureSession: 'Session not resumable; auto-rebuild stopped (rebuild manually)',
			shortcutTitle: 'Keyboard shortcuts',
			shortcutInbox: 'Inbox',
			shortcutBoard: 'Task board',
			shortcutPeople: 'People across projects',
			shortcutFind: 'Quick find',
			shortcutHome: 'Conversation',
			shortcutComposer: 'Focus composer',
			shortcutClose: 'Close thread / overlay',
			close: 'Close',
			memberProfileTitle: 'Member profile',
			memberProfileTitleName: 'Member profile · {name}',
			memberProfileMeta: '{status} · profile v{version} · distill v{distill}',
			memberPersonality: 'Personality / working style',
			memberSkills: 'Skills',
			memberNotes: 'Recent notes',
			memberMaxTokens: 'Max tokens',
			qaRequired: 'Require QA review',
			qaChecklist: 'QA checklist',
			notePlaceholder: 'Add a note…',
			skillPlaceholder: 'Add a skill, e.g. nuwa-skill',
			messagePlaceholder: 'Message {name} directly…',
			addNote: 'Add note',
			addSkill: 'Add skill',
			retry: 'Retry',
			retried: 'Retried and re-activated.',
			save: 'Save',
			saving: 'Saving…',
			redistill: 'Re-distill',
			leaveTeam: 'Leave team',
			leaveConfirm: 'Leaving moves the member to the talent pool; unfinished tasks will be listed for takeover. Continue?',
			leftTeam: 'Moved to the talent pool; {n} unfinished task(s) await takeover.',
			leftTeamHanded: 'Moved to the talent pool; {n} unfinished task(s) handed to the successor.',
			successor: 'Hand leftover work to',
			noSuccessor: 'No successor now (leave it on the board)',
			recruited: 'Recruited from the talent pool.',
			talentPoolCount: 'Talent pool {n}',
			talentPool: 'Talent pool',
			recruit: 'Recruit',
			profileSaved: 'Profile saved; effective on the next wake.',
			profileDistilled: 'Re-distilled and recorded as a new version.',
			discussSent: 'Message saved. See its delivery status in the conversation.',
			submittedRefreshFailed: 'Submitted, but the workspace could not refresh. Refresh later without resending.',
			delivery_workspace: 'Waiting for a workspace. Delivery resumes when you save it.',
			delivery_queued: 'Sending to the project lead',
			delivery_delivered: 'Delivered to the project lead',
			delivery_memory: 'Delivery resumes when memory is available',
			delivery_paused: 'Delivery resumes when the project starts',
			delivery_capacity: 'Waiting for an available agent slot',
			delivery_retrying: 'Retrying automatically. Check the DSH default model and subagent service.',
			delivery_failed: 'Delivery failed. Check the lead and model settings before resending.',
			taskSent: 'Task created.',
			duplicateTask: 'An identical Task already exists (#{number}); opened it instead.',
			qaNeedsChecklist: 'A QA Task needs at least one checklist item.',
			sendFailed: 'Send failed: {message}',
			inboxUnread: 'Inbox, {n} unread',
			dismiss: 'Dismiss',
			crashTitle: 'Workbench failed to render',
			noProject: 'No project selected',
			projectBack:'Back to {name}', teamPeople:'Across projects', teamMembersTab:'Members',
			agentsScope: 'Project members',
			people: 'People',
			peopleTitle: 'People',
			peopleEmpty: 'No members yet; add them in a project.',
			peopleGoal: 'Members across projects, grouped by person: load, model and a jump to each project.',
			peopleProjects: '{n} project(s)',
			refresh: 'Refresh',
			peopleActiveTasks: '{n} active task(s)',
			peopleFailure: '{n} recent failure(s)',
			peopleOpenProject: 'Open project',
			peopleLoadFailed: 'Failed to load people: {message}',
			irreversibleBadge: 'no undo',
			pendingTitle: 'Awaiting your acceptance (across projects)',
			eventHistoryTitle: 'Task event history',
			markdownCopy: 'Copy',
			markdownCopied: 'Copied',
			markdownFootnotes: 'Footnotes',
			centerPreviousSubmission: 'Previous submission (by time)',
			centerReference: 'Referenced record',
			centerRecordDetail: 'View record details',
			centerSent:'Sent to the team. Continue here.', centerNew:'Start a new request', centerReviewTarget:'Include one task number awaiting review, e.g. “#2 review passed”.',
			centerCheck:'Check the following criteria, then enter “all items verified, review passed”.', centerIrreversible:'After verifying, append “confirm irreversible action” to the verdict.',
			centerReviewHint:'Enter “request changes,” followed by a reason, or “review passed”.',
			centerRuns:'Execution sessions',centerSharedRun:'Shared by multiple tasks',centerSessionGap:'Some original session records are unavailable.',
			centerReviewChanged:'The task changed while you were writing. Check the latest submission before sending your verdict.',
			centerDraftMoved:'Task changed. Your draft was not sent. Return to the original task or start with the intended task number (e.g. #2).',
			centerAnswer:'Enter an option, or start your own answer with “answer:”.',
			eventHistoryEmpty: 'No events linked to this task yet.',
			aliasTitle: 'Same-person binding',
			aliasSourcePlaceholder: 'Other name',
			aliasTargetPlaceholder: 'Merge into person',
			aliasBind: 'Bind',
			aliasHint: 'Bound names merge into one row in the people pool.',
			aliasRequired: 'Fill in the name to merge first.',
			aliasSaved: 'Merged "{name}" into "{person}".',
			teamBusyN: 'in progress ×{n}',
			pendingAcceptanceN: 'awaiting acceptance ×{n}',
			archivedCount: 'Archived {n}',
			personModelBtn: 'Set model',
			modelCatalogEmpty: 'The model catalog is empty: configure an LLM endpoint in DSH settings first.',
			q1Title: 'Needs you',
			q2Title: 'Team is doing',
			q3Title: 'Waiting / blocked',
			q4Title: 'Recently done',
			q1Def: 'What can only you do right now?',
			q2Def: 'What is the team moving forward?',
			q3Def: 'Where is it stuck, and on whom?',
			q4Def: 'What got done recently?',
			q1Empty: 'Nothing needs you',
			q2Empty: 'The team is idle',
			q3Empty: 'Nothing is stuck',
			q4Empty: 'Nothing completed yet',
			viewAll: 'View all',
			quadrantMeta: 'Host projection · event stream connected ({time})',
			overviewAccepted: 'Accepted in 7 days', overviewFirstPass: 'First-pass acceptance', overviewCycle: 'Median claim-to-accept time', overviewAttention: 'Needs your attention',
			qualityTitle: 'Delivery cost and review quality', qualityWeek: 'Last 7 days', qualityPrevious: 'Previous 7 days', qualityLifetime: 'All time', qualityPeriod: 'Reporting period',
			qualityInput: 'Uncached input tokens', qualityOutput: 'Output tokens', qualityWait: 'First review wait', qualityRework: 'Rework rate',
			noticesTitle: 'Task notices and subsequent actions', noticesCoverage: '{total} notices. Prior task known for {knownFocus}, including {crossCard} cross-task notices. {withAction} followed by a tool call on the target in the same session. Sessions unavailable for {missingSession}.', noticeFocus: 'Last task before notice', noticeTarget: 'Target task', noticeNext: 'First tool call on target', noticeDelay: 'Elapsed', noticeUnknown: 'Unobserved', noticeReadRule: 'Latest 20 deliveries. Calls include attempts. Several notices can precede the same action.',
			qualityTask: 'Accepted task', qualityMore: 'Show more tasks', qualityFail: 'Could not load delivery metrics',
			qualityCoverage: 'Mean across {n}/{total} accepted tasks with usage',
			qualityWaitSample: 'Median from first submission to verdict, {n}/{total} reviewed',
			qualityAttempts: '{n} returned / {total} submitted attempts, {pending} pending',
			qualitySources: 'Read {read} sessions including descendants, {missing} bindings missing, {failed} read failures. An additional {missingSteps} steps had no usage figures this period.',
			usageTitle: 'Project usage this period', usageScope: 'Scope', usageSteps: 'Metered steps', usageProject: 'Recorded project total', usageUnassigned: 'Of which unattributed',
			usageCached:'Cache hits',usageSum:'Total tokens',usageAfter:'After linked tasks passed',usageShared:'Shared across tasks (included in project total)',
			usageNoRef: 'No task reference found', usageMulti: 'Multiple tasks in the turn', usageUnknown: 'Task reference outside the project', usageEmpty: 'No metered usage recorded in this period.',
			usageIncomplete: 'No turn end recorded yet, pending attribution',
			usageTimeouts: '{n} timed-out requests are missing from the total. Check provider records for possible charges.',
			qualityOffline: 'Session storage unavailable. Task usage is unknown.', qualityDetails: 'Accepted task details · {n}',
			qualityRule: 'Usage through acceptance includes completed turns attributable to one task. A dash means no record.',
			noticeReason: 'Trigger', notice_thread_reply: 'Thread reply', notice_changes_requested: 'Changes requested', notice_review_requested: 'Review requested', notice_pmo_dispatch: 'Dispatch', noticeReleased: 'Prerequisite #{n} accepted', noticeBlocked: 'Waiting on prerequisites',
			qualityPartial: '{n} more steps without usage', qualityRange: 'Through {date}',
			overviewSample: '{n} recorded acceptances in 7 days', overviewMinutes: '{minutes} min', overviewDelivery: 'Delivery flow', overviewAsOf: 'Stats as of {time}',
			overviewCollaboration: 'AI collaboration', overviewDelivered: '{n} delivered', overviewReviewed: '{n} reviewed', overviewActive: '{n} assigned',
			overviewDaily: 'Accepted deliveries in the last 7 days', overviewDailyValue: '{n} accepted in the 24 hours before {date}', overviewSkills: 'Configured skills {skills}',
			overviewEvidence: 'Recent acceptance evidence', overviewEvidenceCount: '{n} evidence entries', overviewEmptyEvidence: 'Submitted evidence appears here when a task is accepted.',
			overviewAttentionTitle: 'Items to act on',
			overviewProgress: 'Progress', overviewQuality: 'Cost & quality', overviewProof: 'Evidence',
			q4Total: 'Recent {n} / {m} total',
			catReview: 'To accept',
			catIrreversible: 'Irreversible',
			catDecision: 'Decision',
			catOwnerBlocked: 'Owner action',
			catInProgress: 'In progress',
			catHandoff: 'Handoff pending',
			catBlocked: 'Blocked',
			catStalled: 'Stalled',
			catDone: 'Done',
			waitOn: 'waiting on {ref}',
			waitDependency: 'dependency unfinished',
			quadrantMissing: 'The Task behind this item is not in the current data.',
			filterLabel: 'Filter: {name}',
			filterClear: 'Clear filter',
			filterInboxExtra: '{n} inbox decision item(s) not on the board',
			filterInboxTitle: '{n} item(s) need you',
			filterInboxBody: 'These are inbox decisions, not Tasks; open the inbox to handle them.',
			filterInboxAction: 'Open inbox',
			filteredEmptyTitle: 'No tasks under this filter',
			filteredEmptyBody: 'Clear the filter to see all tasks.',
			itemCount: '{n} items',
			doneTitle: 'Completion',
			doneAt: 'Done at {time}',
			acceptedBy: 'Accepted by {name}',
			evidenceCount: '{n} evidence items',
			doneNoInfo: 'No completion details recorded',
			avatar_southasian: 'South Asian',
			avatar_seasian: 'Southeast Asian',
			avatar_mideast: 'Middle Eastern',
			avatar_latino: 'Latino',
			avatar_indigenous: 'Indigenous',
			avatar_pacific: 'Pacific Islander',
			avatar_elf: 'Elf',
			avatar_orc: 'Orc',
			avatar_goblin: 'Goblin',
			avatar_troll: 'Troll',
			avatar_vampire: 'Vampire',
			avatar_zombie: 'Zombie',
			avatar_mummy: 'Mummy',
			avatar_oni: 'Oni',
			avatar_tengu: 'Tengu',
			avatar_demon: 'Demon',
			avatar_angel: 'Angel',
			avatar_fairy: 'Fairy',
			avatar_mermaid: 'Mermaid',
			avatar_jinn: 'Jinn',
			avatar_dragon: 'Dragon',
			avatar_kitsune: 'Kitsune',
			avatar_qilin: 'Qilin',
			avatar_phoenix: 'Phoenix',
			avatar_unicorn: 'Unicorn',
			avatar_nian: 'Nian',
			avatar_tanuki: 'Tanuki',
			avatar_yeti: 'Yeti',
			avatar_werewolf: 'Werewolf',
			avatar_golem: 'Golem',
			avatar_ghost: 'Ghost',
			avatar_skeleton: 'Skeleton',
			avatar_slime: 'Slime',
			avatar_cat: 'Cat',
			avatar_dog: 'Dog',
			avatar_fox: 'Fox',
			avatar_wolf: 'Wolf',
			avatar_tiger: 'Tiger',
			avatar_lion: 'Lion',
			avatar_leopard: 'Leopard',
			avatar_panda: 'Panda',
			avatar_redpanda: 'Red Panda',
			avatar_bear: 'Bear',
			avatar_koala: 'Koala',
			avatar_raccoon: 'Raccoon',
			avatar_rabbit: 'Rabbit',
			avatar_mouse: 'Mouse',
			avatar_hamster: 'Hamster',
			avatar_hedgehog: 'Hedgehog',
			avatar_capybara: 'Capybara',
			avatar_monkey: 'Monkey',
			avatar_ox: 'Ox',
			avatar_horse: 'Horse',
			avatar_zebra: 'Zebra',
			avatar_giraffe: 'Giraffe',
			avatar_deer: 'Deer',
			avatar_goat: 'Goat',
			avatar_sheep: 'Sheep',
			avatar_pig: 'Pig',
			avatar_elephant: 'Elephant',
			avatar_snake: 'Snake',
			avatar_frog: 'Frog',
			avatar_octopus: 'Octopus',
			avatar_owl: 'Owl',
			avatar_penguin: 'Penguin',
			avatar_rooster: 'Rooster',
			avatar_chick: 'Chick',
			avatar_duck: 'Duck',
			avatar_parrot: 'Parrot',
			avatar_bee: 'Bee',
			avatar_cyborg: 'Cyborg',
			avatar_android: 'Android',
			avatar_hologram: 'Hologram',
			avatar_robot: 'Robot',
			avatar_ai: 'AI',
			avatar_alien: 'Alien',
			avatar_insectoid: 'Insectoid',
			avatar_mushroom: 'Mushroom',
			avatar_pumpkin: 'Pumpkin',
			avatar_snowman: 'Snowman',
			avatar_cactus: 'Cactus',
			avatar_star: 'Star',
			avatar_any: 'Random',
		};
		const en = {
			acceptNextInput: 'Use next suggestion',
			followupAction: 'Engineering suggestions',
			engineeringPending: 'Evaluating engineering suggestions…',
			engineeringDuplicate: 'The suggestion matches the predicted message',
			engineeringEmpty: 'No engineering suggestion passed validation this turn',
			engineeringFailed: 'Evaluation did not finish. Refresh to retry',
			preferredAction: 'Recommended',
			chooseAction: 'Choose a suggestion to edit in the composer',
			refreshNextInput: 'Refresh with the model (may use tokens across multiple requests)',
			directUsage: 'Additional model usage · All sessions and projects in this profile · Last 7 days',
			directScope: 'Direct plugin calls are separate from project turns. The latest 100 calls are listed below. Missing usage is shown as —. Totals use the provider’s cache accounting.',
			directSummary: '{calls} calls · {tokens} known tokens · {missing} missing usage',
			directEmpty: 'No direct calls recorded in the last 7 days.', directUnavailable: 'Plugin usage records unavailable.',
			directSource: 'Source', directWhen: 'Time', directStatus: 'Result', directModel: 'Model', directMs: 'Time (ms)', directCache: 'Cache read',
			directInput: 'Uncached input', directWrite: 'Cache write',
			direct_catch_up:'Session open',direct_live:'Turn update',direct_manual:'Manual refresh',direct_pmo:'PMO advice',direct_board:'Member update',direct_distill:'Distillation',
			direct_prediction:'Prediction',direct_goal:'Goal',direct_decision:'Decision',direct_digest:'Digest',direct_review:'Review',direct_draft:'Draft',direct_assessment:'Assessment',direct_rule:'Project rules',
			preparingNextInput: 'Preparing a suggestion…',
			humanIntentReview:'Session review', intentChanges:'Revisions', intentLimits:'Constraints', intentOpen:'Unresolved', intentExtract:'Source excerpt',
			panel: 'Wenyuan Pavilion',
			sessionBoard: 'Open Wenyuan Pavilion board',
			sessionProjectBoard: 'Open board for {project}',
			back: 'Back',
			inbox: 'Inbox',
			board: 'All tasks',
			projects: 'Projects',
						main: 'Main',
			boardTab: 'Board',
			centerTab:'Task center', centerInput:'Find a task or tell the team what you need', centerFind:'Find', centerAgent:'Assignee', centerProgress:'Progress', centerReview:'Review', centerEvidence:'Evidence', centerPassed:'Passed first review', centerRepassed:'Passed re-review', centerFirst:'First review', centerRecheck:'Awaiting re-review', centerChanges:'Changes requested', centerDispatchHint:'No matching task. Send this request to the team.', centerSource:'Source instruction', centerRelated:'Related tasks', centerHistoryError:'Could not load the task history. Retry.',
			tabSituation: 'Overview',
			tabsAria: 'Project views',
			composer: 'Message the project lead, @ others to notify them too. Paste or drop images and files',
			attachAdd: 'Add images or files',
			attachRemove: 'Remove {name}',
			attachUploading: 'Attachments are still uploading; send again in a moment.',
			attachFailed: 'Upload of “{name}” failed: {message}',
			attachDrop: 'Drop to attach images or files',
			attachTaskMode: 'Attachments go with discussion messages; task mode sends none.',
			quickTask: 'Assign task', quickHelp: 'Describe the goal and acceptance criteria. The lead will break down and assign the work.',
			slotsTitle:'Concurrency and queue', slotsRunning:'Running', slotsAvailable:'Free', slotsQueued:'Queued', slotsUnknown:'Unknown',
			slotsLimit:'Effective limit', slotsHost:'Host limit', slotsConfigured:'Plugin setting', slotsFollow:'Follow host',
			slotsLive:'Includes all active child agents in this project, including leads and reviewers', slotsRecorded:'Based on the host limit', slotsDefault:'No live host data',
			slotsManual:'Custom limit', slotsApply:'Apply to all projects', slotsSaved:'Concurrency setting saved', slotsFailed:'Could not save. Check the DSH plugin settings and retry.',
			slotsHelp:'Each project has its own slots, capped by DSH. Lowering the limit keeps active agents running.', slotsExcess:'Above the host limit. At most {n} can run at once.',
			slotsEmpty:'No members queued', slotsCapacity:'Waiting for a slot', slotsInbox:'Waiting for delivery', slotsTree:'Waiting for the previous session to end', slotsStarting:'Starting',
			reviewLoad:'Awaiting review', reviewAssigned:'Assigned', reviewWaiting:'Waiting for a reviewer', reviewPeople:'Reviewers assigned: {n}', slotsMemberQueue:'Members queued',
			reviewAdd:'Add one QA reviewer', reviewRole:'Independent review', reviewHint:'{name} joins this project permanently and uses the default model in a separate session under the same concurrency limit.',
			reviewJoined:'{name} joined the project.', reviewChanged:'The queue or team changed. Check the latest status before retrying.',
			quickPrompt: 'Describe the goal and how to verify it. Paste screenshots or drop files. For example, fix export encoding and verify one English and one Chinese file.',
			quickAttach: 'Attach files', quickLimit: 'Up to {count} files, {size} MB each.',
			quickRejected: 'Files were not added. Remove this warning and choose again.', quickMissingReceipt: 'No receipt received. Try again.',
			quickManual: 'Create manually', quickManualHint: 'Specify the result and checklist in main chat.',
			quickSent: 'Sent to the team', quickWaiting: 'Waiting for a reply or task', quickTrack: 'View request',
			quickPaused: 'Project dispatch is paused.', quickResume: 'Resume dispatch', quickPilot: 'A pilot run is in progress.',
			quickPlanBusy: 'A plan is in progress. Your new request stays in drafts until you send it after the plan ends.',
			quickPrefix: 'New task: ', quickDraft: 'Draft saved', quickFailed: 'Remove failed uploads to attach them again.',
			mentionList: 'Mention a member',
			taskPlaceholder: 'Task title: what to do',
			taskDefinitionPlaceholder: 'Definition of done (required): how it is accepted, with what evidence',
			taskDefinitionAria: 'Definition of done',
			qaChecklistPlaceholder: 'QA checklist, one per line (required when QA is on)',
			qaChecklistAria: 'QA checklist',
			taskDefinitionRequired: 'Write the definition of done before creating a Task.',
			discuss: 'Discuss',
			taskMode: 'Task',
			send: 'Send',
			createTask: 'Create task',
			enterHint: 'Ctrl/⌘ + Enter to send',
			discussEnterHint: 'Enter to send · Shift+Enter for a new line',
			thread: 'Task record',
			closeThread: 'Close task record',
			threadChat: 'Agent session',
			taskDetail: 'Task details',
			centerAll:'All', centerSlice:'Filter tasks by status', centerFiltered:'No matching tasks in this filter', centerLinks:'Task links',
			centerReplies:'Replies {n}', centerInputs:'Sources {n}', centerDepends:'Prerequisites {n}', centerAfter:'Dependents {n}', centerChecks:'Acceptance checks',
			centerNoRecords:'No records in this category yet', centerUpdated:'Last updated', centerReviewer:'Reviewer', centerNotChecked:'Not checked',
			centerLatest:'Recently updated first',
			resultDefinition: 'Definition of done',
			qaProgress: 'QA {done}/{total}',
			updated: 'Updated',
			follow: 'Follow',
			unfollow: 'Unfollow',
			convert: 'Turn into task',
			you: 'You',
			reply: 'Ask about this task or tell the team what to do next…',
			replyHint: 'Will send on #{seq}',
			replyHintNew: 'Will start a new thread',
			owner: 'Owner',
			executor: 'Runs',
			unassigned: 'Unassigned',
			blocked: 'Blocked',
			dependsOn: 'depends on',
			centerList:'List', centerMap:'Dependencies', mapRoot:'Start', mapLayer:'Layer {n}', mapLoose:'Independent', mapUnknown:'Check dependencies',
			mapHint:'Drag to pan · Scroll to zoom · Amber arrows mean waiting', mapWaiting:'Waiting on', mapNext:'Downstream',
			mapKeys:'Arrow keys to pan, + and − to zoom, 0 to fit, 1 for actual size, Home to locate the current task. Select a number to inspect a prerequisite.',
			mapIn:'Zoom in', mapOut:'Zoom out', mapFit:'Fit view', mapLocate:'Locate current task', mapReset:'Actual size', mapOverview:'Click to zoom in at a point',
			mapMissing:'Missing prerequisite', mapCount:'{n} tasks', mapReplay:'Replay', replayBack:'Previous', replayNext:'Next',
			mapCompare:'Compare', mapPick:'Choose one more task to compare', mapClear:'End comparison', mapSummary:'Last submission', mapRemove:'Remove from comparison',
			replayNote:'Read-only milestones for this task. No tasks are run.', replayEmpty:'No recorded milestones yet', replayOriginal:'Open original record',
			replayReassigned:'Reassigned', replayReopened:'Reopened',
			replayCreated:'Created', replayClaimed:'Claimed', replaySubmitted:'Submitted', replayAccepted:'Accepted', replayReturned:'Returned', replayAll:'All records',
			replyCount: '{n} replies',
			stPending: 'To do',
			stInProgress: 'In progress',
			stPendingAcceptance: 'To accept',
			stHumanQa: 'Needs human review', humanQaHint: 'No eligible independent reviewer is available. Check the evidence yourself or add a qualified team member.',
			irreversibleHint: 'This action cannot be undone. You must check the evidence and confirm it yourself, even if you add a QA reviewer.',
			stDone: 'Done',
			stCancelled: 'Cancelled',
			agentRunning: 'Running',
			agentIdle: 'Idle',
			agentDefaultModel: 'Default model',
			agentFailure: 'LLM failure: {category} · attempt {n}',
			agentFailureShort: 'failed',
			agentProvisioning: 'Preparing memory',
			agentFailed: 'Failed',
			agentRetired: 'Retired',
			groupCreated: '{n} tasks created',
			groupBlocked: '{n} blocked',
			groupMore: 'Show {n} more',
			groupLess: 'Collapse {n}',
			fromDiscussion: 'Promoted from discussion',
			loading: 'Loading…',
			loadFailedTitle: 'Workbench unreachable',
			loadFailedBody: 'The bootstrap endpoint (/ai-team) cannot be reached; confirm the plugin is enabled and retry.',
			bootFailure503: 'Wenyuan Pavilion could not initialize. Check its startup error in the host log and retry.',
			bootConnection503: 'The host connection service is unavailable. Check that Wenyuan Pavilion is installed in desktop for the desktop app or web for the browser, then restart that host.',
			bootUnknown503: 'The host or Wenyuan Pavilion is unavailable. Check whether a DSH workspace or Settings opens, then retry.',
		streamDown: 'Live updates stopped; the view may lag while the stream reconnects…',
		heapPressure: 'Host memory is low. Dispatch and suggestions are on hold. Queued messages for running projects will resume when memory recovers.',
		teamPrompts: 'Team prompts', promptScope: 'Applies to all projects in this DSH profile starting next turn.',
		projectControls: 'Project actions',
		projectHelp: 'Action guide',
		prompt_report: 'Reports', prompt_engineering: 'Engineering', prompt_lead: 'PMO', prompt_executor: 'Execution', prompt_qa: 'Review', prompt_advice: 'Next steps', prompt_prediction: 'Next message',
		promptDefault: 'Default', promptCustom: 'Custom', promptReset: 'Restore default', promptDirty: 'Unsaved',
		promptHint_report: 'How the team explains progress and results', promptHint_engineering: 'How the team investigates problems and keeps the workspace clean',
		promptHint_lead: 'How the lead and PMO choose the next step', promptHint_executor: 'How contributors deliver their work',
		promptHint_qa: 'How reviewers verify deliverables', promptHint_advice: 'How chat and PMO weigh possible next steps', promptHint_prediction: 'How DSH predicts your next message',
		promptEmpty: 'Enter a prompt or restore the default.', promptError: 'Could not read or save prompts. Please try again.',
		streamUp: 'Live updates are back.',
			spike: 'AI Team',
			spikeTitle: 'Wenyuan Pavilion AI Team workbench: compile, collate, edit; direction, acceptance and ledger.',
			navAria: 'Page navigation',
			websiteGuide: 'Website & guide',
			menu: 'Menu',
			menuAria: 'Open the project and member menu',
			projectsAria: 'Projects',
			projectFind: 'Find a project by name', projectNoMatch: 'No matching projects',
			findOpen:'Quick find', findHint:'Project, #task, title, member or action',
			findTask:'Tasks', findMember:'Members', findPlace:'Shortcuts', findHere:'Current project',
			findNone:'No results. Try another keyword.', findKeys:'↑ ↓ Select  Enter Open  Esc Close',
			projectBasics: 'Project settings', projectGoalHint: 'What should the team deliver? You can also ask in the main chat later.',
			projectNameHint: 'Choose a recognizable name', projectOptional: 'Optional',
			agentsAria: 'Agents',
			streamAria: 'Main stream',
						situationAria: 'Project situation',
			threadAria: 'Task discussion',
			composerAria: 'Write a message',
			modeAria: 'Send mode',
			columnAria: '“{title}”, {n} items',
			emptyStreamTitle: 'Say what needs doing',
			emptyStreamBody: 'For example: fix the three failing regressions.',
			emptyStreamExample: 'Review the existing project materials, identify the most useful next step, and explain how to do it and verify the result.',
			fillExample: 'Use this example',
			emptyBoardTitle: 'No tasks yet',
			emptyBoardBody: 'Say it in the discussion, or turn a message into a task.',
			emptyBoardAction: 'Back to main',
			inboxTitle: 'Inbox',
			inboxGoal: 'Review messages and deliveries across projects, or check risks in this project',
			inboxNew:'Unread', inboxReviews:'Reviews', inboxRisk:'Project risks', inboxPast:'History',
			inboxNoReviews:'No deliveries awaiting review', inboxNoRisks:'No open risks in this project', inboxNoPast:'No past messages',
			inboxUnavailable:'Could not load this view. Try again.', inboxResolve:'Resolve decision',
			inboxEmptyTitle: 'Nothing needs you',
			inboxEmptyBody: 'Member failures, decisions and mentions land here.',
			inboxDecisionTitle: 'Decision required',
			inboxItemTitle: 'Inbox message',
			inboxCompletedTitle: 'Task completed: {title}',
			inboxOpenTask: 'Open Task',
			inboxOpenCard: 'Open #{number}',
			inboxOpenCardN: 'Open card {n}',
			inboxRecoverMember: 'Recover {name}',
			inboxStateRead: 'Read',
			inboxStateResolved: 'Handled',
			inboxStateDismissed: 'Dismissed',
			inboxStateSuperseded: 'Superseded',
			inboxAck: 'Acknowledge',
			inboxAcked: 'Marked handled.',
			decisionChoose: 'Choose…',
			decisionAnswer: 'Write your decision',
			decisionRecommend: 'Recommended',
			decisionAdopt: 'Adopt',
			decisionAdoptAll: 'Adopt all suggestions',
			decisionAdoptHint: 'Adopt a suggestion, then edit if needed',
			decisionReopen: 'Decide again',
			decisionReopenSuffix: 'review',
			decisionReopened: 'A new editable decision item is ready.',
			decisionSubmit: 'Submit decision',
			decisionSubmitted: 'Decision sent to the team.',
			inboxEmptyAction: 'Open the board',
			projectEmptyTitle: 'No projects yet',
			projectReloadHint: 'Reload the project list to select a project, set its workspace and assign tasks.',
						emptyColumn: 'None',
			expandDone: 'Show all',
			collapseDone: 'Collapse',
			threadEmptyTitle: 'No messages yet',
			threadEmptyBody: 'No task record yet. Reply below, or open the Agent session for full context.',
			acceptance: 'Acceptance',
			candidate: 'Candidate',
			acceptAssigned: '{name} is reviewing this task. You can also check the evidence and decide yourself.',
			irreversibleNote: 'This acceptance cannot be undone (merge, release, external delivery).',
			irreversibleCheck: 'I understand; this cannot be undone',
			acceptCta: 'Accept and mark done',
			acceptIrreversibleCta: 'Accept, no undo',
			requestChanges: 'Request changes',
			resultSummary: 'Result',
			evidence: 'Evidence',
			submissionAudit: 'Submission check',
			auditMatches: 'Claims match observations',
			noEvidence: 'No evidence yet',
			noSummary: 'The executor submitted no result summary',
			diff: 'Diff',
			noDiff: 'No diff provided',
			taskActions: 'Task actions',
			actCancel: 'Cancel task',
			actReopen: 'Reopen',
			actReassign: 'Reassign…',
			cancelPrompt: 'Cancellation reason (optional)',
			cancelDone: 'Cancelled #{n}.',
			reopenPrompt: 'Reopen reason (optional)',
			reopenDone: 'Reopened #{n}.',
			deleteConfirm: 'Only a never-claimed pending Task can be deleted; it becomes a tombstone. Continue?',
			deleteDone: 'Deleted #{n} (tombstone).',
			reassignPrompt: 'Reassign the accountable owner to (name):',
			reassignDone: 'Reassigned #{n} to {name}.',
			reassignNoTarget: 'No active member is available for reassignment.',
						actDelete: 'Delete',
			convertTitle: 'Turn into task',
			titleLabel: 'Title',
			convertNamePlaceholder: 'One line about what needs doing',
			convertDod: 'Definition of done',
			convertDodPlaceholder: 'What counts as done: a verifiable result or evidence',
			convertContext: 'Context: {m} messages from #{n}',
			convertCancel: 'Cancel',
			convertSubmit: 'Create task',
			convertDone: 'Created #{n} from this thread.',
			convertNoSource: 'This thread has no ledger messages to anchor; cannot convert.',
			conflictTitle: 'Your reply was based on an older thread and was returned',
			conflictNew: 'Thread is at #{head} ({n} new)',
			conflictContinue: 'Continue from latest',
			conflictContinued: 'Send baseline moved to #{head}.',
			replySent: 'Written to Thread #{seq}.',
			replyFailed: 'Reply failed: {message}',
			acceptNote: 'Workbench acceptance: Thread and evidence reviewed.',
			acceptDone: 'Accepted #{n}.',
			acceptFailed: 'Accept failed: {message}',
			changesNeedNote: 'Write the change request in the reply box first.',
			changesDone: 'Changes requested on #{n}.',
			changesFailed: 'Change request failed: {message}',
			followedTask: 'Following #{n}; written to the ledger.',
			unfollowedTask: 'Unfollowed #{n}; completion, blockage or decisions still appear on the board.',
			archivedNote: 'Archived projects are read-only; unarchive is not available yet.',
			agentOpen: 'Chat with {name}',
			moreActions: 'More actions',
			agentChat: 'Direct chat',
			memberOriginal: 'Open in DSH', memberEarlier: 'Load earlier messages', memberChatTab: 'Chat',
			memberDiscard: 'Discard unsaved profile changes and continue?',
			memberStart: 'Chat with {name}', memberStartHint: 'Ask a question or give instructions. Sending your message wakes this teammate.',
			memberEmpty: 'No visible messages in this session yet.', memberReadError: 'Could not load this conversation. Please retry.',
			memberFailed: 'This member is unavailable. Retry from their profile.', memberPaused: 'Project paused. Sending wakes only this member.',
			memberLimit: 'Messages cannot exceed 16,000 characters.', memberSettings: 'Manage member',
			memberDelivery_queued: 'Queued', memberDelivery_delivered: 'Delivered', memberDelivery_failed: 'Not delivered. Check member status before resending.',
			agentChatUnavailable: 'This host cannot open a Session.',
			memberTasks: 'Their tasks',
			memberNoTasks: 'No Task belongs to this member yet',
			memberNoTasksBody: 'Create or assign a Task in the Project and it appears here.',
			taskOwner: 'Owner',
			taskAssignee: 'Assignee',
			personCount: '{n} members',
			personWork: 'Active tasks for {name}',
			memberDetail: 'View tasks for {name}',
			teamPulseTitle: 'Team activity',
			teamPulseWorking: 'Members are working',
			teamPulseStarting: 'Work is in progress. New tasks will appear here.',
			memberShortcuts:'Working now', memberAll:'{n} members', memberOpenWork:'{n} open', memberSearch:'Search by name or role', memberEmpty:'No matching members',
			newProject: 'New project',
			addAgent: 'Add member',
			newProjectTitle: 'New project',
			blueprintMode: 'Start with a blueprint', blueprintPreset: 'Use a team preset', blueprintTitle: 'Pilot workflow',
			blueprintBusiness: 'What work do you do?', blueprintGoal: 'What do you want to achieve this month?',
			blueprintHumanWork: 'What are you good at and want to keep doing yourself?', blueprintHours: 'How many hours can you spend per week?',
			blueprintWork: 'What work would you hand off first?', blueprintKind: 'Choose a work category',
			blueprintManual: 'Minutes per manual run', blueprintFrequency: 'Runs per week',
			blueprintAddOption: 'Add a candidate with measured effort', blueprintRemoveOption: 'Remove candidate', blueprintPreview: 'Preview blueprint', blueprintEdit: 'Edit answers',
			blueprintConfirm: 'Confirm blueprint and create project', blueprintDocument: 'View blueprint and role prompts',
			blueprintSample: 'Text from a real sample', blueprintSampleHint: 'Provide one sample. Remove credentials and private information first.',
			blueprintStart: 'Confirm sample and dispatch', blueprintRunning: 'The pilot task is in progress. Find its draft, evidence and review on the task card.',
			blueprintMeasured: 'Estimated weekly savings of {minutes} minutes', blueprintHumanMinutes: 'Human minutes for this run, including preparation and review',
			blueprintMeasure: 'Confirm the draft and record time', blueprintExpand: 'Confirm adding independent QA',
			blueprintExpandHint: 'The draft met your needs and saved time. You can now hand review to a dedicated member.',
			blueprintRerun: 'Confirm rerun on the same sample', blueprintRerunHint: 'Test the new review handoff with the same sample, then compare it to the two-agent run.',
			blueprintImprove: 'The pilot saved no additional human time. Tune the workflow and rerun the same sample.',
			blueprintReviewGap: 'A person reviewed this run. Adjust the workflow and rerun the sample so the assigned reviewer can complete it.',
			blueprintAdjustment: 'What change will this run test?', blueprintComplete: 'Independent QA is working and took less human time than the two-agent pilot.',
			blueprintPaused: 'The project is stopped. Resume it to dispatch work.', blueprintDecision: 'View pending decisions',
			blueprintPmoHint: 'The project lead advances the pilot using samples and acceptance results. You approve external actions. Turn off to review decisions in your inbox.',
			blueprintPmoEnable: 'Turn on to let the lead advance the pilot using samples and acceptance results. You still approve external actions.',
			blueprintLeadContact: 'Contact the team lead in the project conversation.',
			blueprintProcessTitle: 'Pilot progress', blueprintPhaseSample: 'Sample', blueprintPhaseWork: 'Work', blueprintPhaseReview: 'Review', blueprintPhaseMeasure: 'Measure', blueprintPhaseExpand: 'QA rerun',
			blueprintSaveSample: 'Save sample and baseline', blueprintSaveAdjustment: 'Record change', blueprintSaveTime: 'Record actual time', blueprintViewRecord: 'View pilot record',
			blueprintSampleNeeded: 'A real sample and manual baseline are needed', blueprintPrepared: 'Sample and baseline recorded. Ready to dispatch.',
			blueprintWorkBy: 'Assigned to {name}', blueprintReviewBy: 'Waiting for {name} to review the checklist',
			blueprintActorFailed: '{name} has a session error. This stage is waiting for recovery.', blueprintViewMember: 'View member',
			blueprintDraftConfirmed: 'PMO confirmed the draft based on the review', blueprintTimeNeeded: 'Waiting for actual human time', blueprintTimeQueued: 'Actual time recorded. Waiting to assess savings.',
			blueprintTimeRecorded: 'Recorded {minutes} human minutes', blueprintBaselineProof: 'Manual baseline {minutes} min', blueprintReviewProof: '{done}/{total} checks passed',
			blueprintAutoAdvance: 'PMO will advance when the recorded evidence supports it', blueprintHumanAdvance: 'Waiting for you to confirm the next stage',
			projectName: 'Project name',
			projectGoal: 'Goal',
			goalList: 'Goals', goalFocus: 'Focus', goalQueue: 'Queued', goalAwait: 'Waiting for the lead to plan the work',
			flowPlan: 'Workflow', flowPreview: 'Preview steps', flowEdit: 'Edit text', flowStart: 'Create and start',
			flowGuide: 'Write the goal on the first line, then one deliverable per line. Preview to reorder steps and assign members.',
			flowExample: 'Improve registration\nDocument the failure and reproduction steps\nFix it and add regression tests\nVerify with a new account and attach the results',
			flowCheck: 'Add a goal of up to {title} characters and at least one step.', flowAssign: 'Choose a member',
			flowLimit: 'Split this workflow into at most {steps} steps of up to {result} characters each.', flowDuplicate: 'Two steps are identical. Give each one a distinct deliverable.',
			flowReview: 'Steps run in order by default. Only run independent steps in parallel if they edit different files. All steps in a group must pass review before the next group starts.',
			flowParallel: 'Parallel', flowTogether: 'Run steps {range} in parallel', flowSplit: 'Split before step {n}', flowNeed: 'Needs {n} members',
			flowWait: 'Wait for step {range} to pass', flowJoin: 'Join after steps {range} pass', flowConflict: 'Choose different members for parallel steps.',
			flowRunning: 'Running in parallel', flowReset: 'Steps changed. Review which steps can run in parallel again.',
			flowBusy: 'Preview now. Finish or cancel outstanding tasks before starting a new workflow.',
			flowPaused: 'Resume project dispatch before starting a workflow.', flowNoAgent: 'Add or restore an available team member first.', flowReady: 'Workflow created',
			flowUp: 'Move up', flowDown: 'Move down', flowSteps: 'Steps', flowRemove: 'Remove step',
			flowPrevious: 'Previous', flowNext: 'Next', flowCurrent: 'Current step',
			goalAdvice: 'PMO recommendation',
			goalBlocked: 'Blocked', goal_decision: 'Decision needed', goal_dependency: 'Waiting for task #', goal_failure: 'Member failed',
			goal_changes: 'Changes requested', goal_humanQa: 'Your review needed', goalUpdated: 'Goals updated',
			workspace: 'Workspace',
			workspaceUnset: 'This Project has no workspace yet',
			workspaceHint: 'Before assigning work, choose the project folder where the team will read and write files.',
			workspaceChangeHint: 'After moving the project or switching repositories, choose the folder for future tasks. Existing files stay in place.',
			workspaceChoose: 'Choose directory',
			workspaceChange: 'Change directory',
			backgroundWork: 'Background work',
			backgroundWorkHint: 'Schedule follow-ups, choose who handles them, or review long-term memory and pending notifications.',
			followups: 'Follow-ups',
			projectMemory: 'Project memory',
			notificationOutbox: 'Notification outbox',
			followupMember: 'Member',
			firstDue: 'First follow-up',
			repeatMinutes: 'Interval in minutes (blank for once)',
			recordId: 'Record ID',
			recordBody: 'Content',
			memoryInstruction: 'Instruction',
			memoryPreference: 'Preference',
			memoryProgress: 'Progress',
			memoryReference: 'Reference',
			noRecords: 'No records',
			deliveryPending: 'Pending delivery',
			deliveryDone: 'Delivered',
			recordCancelled: 'Cancelled',
			timerScheduled: 'Scheduled',
			timerDone: 'Wake delivered',
			nextDue: 'Next due',
			removeRecord: 'Remove',
			editRecord: 'Edit',
			stateOn: 'On', stateOff: 'Off', statePaused: 'Paused',
			compactLabel: 'Compact handoff',
			compactHint: 'Members start with acceptance notes and evidence links, then consult the originals as needed. Turn off for standard handoffs.',
			compactEnable: 'Turn on for long task chains. Members start with acceptance notes and evidence links and can still read the originals.',
			pmoLabel: 'PMO auto',
			pmoHint: 'The project lead makes routine decisions and assigns follow-up work. Turn off to review decisions in your inbox.',
			pmoEnable: 'Turn on to let the project lead make routine decisions and assign follow-up work without waiting for you at each step.',
			routingHint: 'Continue this member’s DSH conversation and view their tasks in the workspace.',
			runLabel: 'Project run',
			runStateHint: 'Click to pause automatic dispatch. Active turns can still finish and submit their results.',
			runResumeHint: 'Click to resume automatic dispatch and deliver outstanding task notifications that still apply.',
			runStarted: 'Project started: PMO begins at the next tick.',
			runStopped: 'Automatic dispatch paused. Active turns can finish and submit.',
			handoffBtn: 'Generate handoff doc',
			handoffHint: 'For handover or review, click to save a Markdown timeline of your instructions and tasks in the workspace docs/ folder.',
			handoffDone: 'Handoff document written: {path}',
			cancelAllPending: 'Cancel all pending ({n})',
			cancelAllHint: 'Batch-cancel every pending task (one by one, with a summary)',
			cancelAllDone: 'Batch cancel done: {done} ok, {failed} failed.',
			working: 'Working…',
			archiveProject: 'Archive project',
			archiveHint: 'When work is complete, confirm to remove this project from the workbench. Records and sessions remain. Keep at least one active project.',
			archiveConfirmTitle: 'Archive project',
			archiveConfirmBody: 'Archive "{name}" and remove it from the workbench? The ledger is kept and member DSH sessions are unaffected.',
			pmoEnabled: 'PMO auto enabled.',
			pmoDisabled: 'PMO auto disabled; decisions go back to the inbox.',
			notifyTaskCreated: 'New Task created',
			notifyTaskClaimed: 'Member claimed a Task',
			notifyTaskSubmitted: 'Task submitted for acceptance',
			notifyTaskAccepted: 'Task accepted',
			notifyTaskChanges: 'Task returned for changes',
			notifyThread: 'New Thread message',
			notifyInbox: 'New inbox item',
			notifyStream: 'New main-stream message',
			streamUnseen: '{count} new messages',
			notifyClose: 'Dismiss notification',
			workspaceRequired: 'Set the Project workspace first.',
			workspaceSaved: 'Project workspace saved.',
			workspaceDialogTitle: 'Set Project workspace',
			workspaceDialogHint: 'Members run Tasks in this directory; separate Projects use separate directories.',
			workspacePathPlaceholder: 'e.g. D:/work/my-project',
			workspacePickUnavailable: 'The host’s directory picker is unavailable for this form. Paste or enter the full path in the Workspace field.',
			workspacePickFailed: 'Could not open the directory picker. Retry, or paste or enter the full path in the Workspace field.',
			workspaceBrowseTitle: 'Browse workspace directories',
			workspaceBrowseHome: 'Home',
			workspaceBrowseParent: 'Parent directory',
			workspaceBrowseChoose: 'Use this directory',
			workspaceBrowseEmpty: 'This directory has no subdirectories.',
			workspaceBrowseTruncated: 'Only some directories were returned by the host.',
			workspaceBrowseError: 'Could not read the directory. {message}',
			workspaceNewFolder: 'New folder',
			workspaceFolderName: 'Folder name',
			workspaceCreateFolder: 'Create and use',
			workspaceCancelFolder: 'Cancel creation',
			workspaceCreateFolderError: 'Could not create the folder. {message}',
			workspaceSave: 'Save directory',
			projectCreate: 'Create project',
			projectStart:'Create and assign', projectOnly:'Create only', projectMore:'Name and team', projectIdea:'What should the team deliver?',
			projectIdeaHint:'For example, build a mobile booking page that shows completed reservations.',
			projectAutoName:'Named from your goal', projectResume:'Project created. Delivery is unconfirmed. Open Assign task to retry your saved request.',
			projectCreated: 'Created project {name}.',
			projectBackToStart:'Back to assignment', projectReadRetry:'Reload project',
			projectReadFailed:'Project “{name}” was created but could not be opened. Reloading will not create another project or repeat the assignment. {message}',
			projectStarted:'Created “{name}” and sent the first assignment.',
			projectCreateRetry:'Project creation could not be confirmed. Retry without changing the request to avoid creating a duplicate.',
			projectSwitched: 'Switched project.',
			addAgentTitle: 'Add member',
			memberName: 'Name',
			memberRole: 'Role',
			memberPrompt: 'Initial instruction (optional)',
			memberPromptHint: 'e.g. Task #1 is awaiting acceptance; read tasks and review it independently.',
			memberPreset: 'Recipe',
			presetStandard: 'Standard',
			presetPtc: 'PTC',
			presetMinimal: 'Minimal',
			presetCordis: 'Creative',
			memberProvider: 'Model provider',
			memberModel: 'Model',
	memberReasoning: 'Reasoning',
	memberReasoningDefault: 'Model default',
	memberReasoningNone: 'This model declares no reasoning levels; add reasoningEfforts for it in the DSH provider settings to enable this selector',
	memberReasoningError: 'Could not read reasoning levels: {message}',
	memberReasoningAsk: 'Pick a reasoning level for {model}',
			memberProviderDefault: 'Follow system default',
			memberModelDefault: 'Follow system default',
			memberNoProviders: 'DSH exposes no models yet',
			memberModelsLoading: 'Reading the DSH model directory…',
			memberModelsError: 'Could not read the DSH model directory; system default is still available.',
			memberNoModels: 'No models for this provider',
			memberOwner: 'Make Project owner',
			memberCreate: 'Create and activate',
			memberCopy: 'Duplicate member',
			memberCopyFrom: 'Copy of “{name}”: keeps role, personality, recipe, model, output limit and skills; notes, session and tasks stay with the original.',
			talentMarket: 'Talent market',
			talentCustom: 'Custom',
			talentSearch: 'Search name, role, skill…',
			talentAll: 'All',
			talentMatches: '{shown} of {all} talents', talentReset: 'Clear filters',
			talentHire: 'Hire',
			talentCreate: 'New talent',
			tcHint: 'Set the duty and personality, install a few skills, save a reusable talent.',
			tcName: 'Name', tcRole: 'Role', tcDuty: 'Duty', tcCategory: 'Category', tcTags: 'Tags', tcTagsHint: 'comma-separated', tcPersonality: 'Personality', tcPersonalityHint: 'how it works, its style',
			tcSkills: 'Skills', tcEmpty: 'No skills yet (optional)', tcAddExisting: 'From existing', tcWriteOwn: 'Write one', tcImport: 'Import .md', tcPick: 'Pick an existing skill…', tcAdd: 'Add', tcRemove: 'Remove',
			tcImportSkill: 'Import skill', tcImportSkillFiles: 'Import .md / ZIP / .skill', tcImportSkillType: 'Choose a .md, ZIP, or .skill file.',
			tcSkillName: 'Skill name (a-z, 0-9, -)', tcSkillBody: 'Skill body (SKILL.md)', tcSkillDup: 'That skill name is already staged', tcSave: 'Save as my talent', tcSaving: 'Saving…',
			tcHostAdd: 'Add DSH skill', tcHostPick: 'Choose an installed skill', tcHostEmpty: 'No installed skills to add', tcHostUnavailable: 'The DSH skill catalog is unavailable. Make sure the host skill service is running, then try again.',
			tcHostFolder: 'Import folder', tcHostArchive: 'Import ZIP / .skill', tcHostUserRoot: 'Skill packages will be installed in your DSH user skill directory.', tcHostProjectRoot: 'Skill packages will be installed in the member workspace’s DSH skill directory.',
			tcHostNoRoot: 'Set an existing workspace for the member or project in Wenyuan Pavilion.',
			tcHostFolderType: 'Choose a skill folder that contains SKILL.md.', tcHostArchiveType: 'Choose a .zip or .skill file.', tcHostPackLarge: 'This package exceeds the upload size limit. Reduce its size and try again.',
			tcHostImporting: 'Installing skill package…', tcHostImportFailed: 'Skill package import failed ({error})',
			tcHostConflict: '{name} is already installed or being imported. Choose it from the installed skills.', tcHostUnseen: 'DSH could not resolve {name} in the selected directory. Check for a skill with the same name and try again.',
			memberSaveAsTalent: 'Save as talent', tcFromMember: 'Saved from member “{name}”: its current role, duty, personality and skills are filled in; edit before saving.', tcModelKept: 'Keeps the model: {model}', tcMissing: 'These skills have no readable body and were left out: {skills}', tcDraftFailed: 'Could not read the member draft: {error}',
			teamManagement: 'Team management', teamManageGoal: 'Manage the current project’s members or prepare team presets for new projects.', teamActiveProject: 'Current project members', teamPickProject: 'Switch active project to manage its members', teamNoActiveProject: 'Select a project that is not archived.', teamPresets: 'Team presets', teamPresetHint: 'Presets are used for new projects and do not change existing projects.', teamNoPresets: 'No available team presets.',
			projectTeam: 'Team', teamCompose: 'Compose a new team', teamComposeTitle: 'Compose a team', teamComposeHint: 'Pick talents into a team: the same talent can be hired more than once; mark one as the lead (the new project owner).', teamName: 'Team name', teamDesc: 'Description', teamMembers: 'Members', teamPick: 'Pick from talents', teamAdd: 'Add', teamLead: 'Lead', teamEmptyPick: 'Nobody picked yet', teamSave: 'Save team', teamBack: 'Back', teamDelete: 'Delete this team', teamDeleteConfirm: 'Delete your team “{name}”? Its file is removed; projects already created from it and their members are unaffected.', teamLoadFailed: 'Could not load teams: {error}',
			talentEmpty: 'No talent matches.',
			talentLoading: 'Loading the talent market…',
			talentLoadFailed: 'Could not load the talent market: {error}',
			talentSkills: 'Skills: {skills}',
			talentUser: 'Custom',
			avatarTitle: 'Avatar', avatarGender: 'Gender', avatarAge: 'Age', avatarRace: 'Kind', avatarArt: 'Style', avatarHint: 'Drawn locally from the name (hash-avatar, kept at the latest npm release); renaming gives a new face with the same settings.',
			avatar_art_flat: 'Flat', avatar_art_pixel: 'Pixel', avatar_art_ink: 'Ink', avatar_art_comic: 'Comic', avatar_art_sketch: 'Sketch', avatar_art_neon: 'Neon', avatar_art_pop: 'Pop', avatar_art_mood: 'Mood', avatar_art_watercolor: 'Watercolor', avatar_art_glitch: 'Glitch', avatar_group_human: 'Human', avatar_group_fantasy: 'Fantasy', avatar_group_animal: 'Animal', avatar_group_scifi: 'Sci-fi', avatar_group_other: 'Other',
			avatar_male: 'Male', avatar_female: 'Female', avatar_neutral: 'Neutral', avatar_baby: 'Baby', avatar_teen: 'Teen', avatar_youth: 'Young', avatar_middle: 'Middle-aged', avatar_old: 'Senior', avatar_asian: 'Asian', avatar_white: 'White', avatar_black: 'Black', avatar_brown: 'Brown', avatar_auto: 'Any',
			profileTabBasic: 'Profile', profileTabModel: 'Model', profileTabSkills: 'Skills', profileTabCollab: 'Manage', profileNotes: 'Notes', profileNotesEmpty: 'No notes yet.', profileSkillsEmpty: 'No skills yet; add one by name below, or hire a talent that comes with skills.',
			teamPickDetail: 'Talent details', teamPickDetailEmpty: 'Pick a talent to see their details. Select Add to include them on the team.', teamLeadMark: 'Lead', projectTeamMembers: 'Team members · {n}',
			peopleModelBatch: 'Set model for many', peopleModelTitle: 'Set model', peopleModelHint: 'The selected members switch to this model in every project they are in; each can still be changed in its profile.', peopleModelPick: 'Apply to {n}', peopleModelAll: 'All', peopleModelNone: 'None', peopleModelApply: 'Apply', peopleModelNeed: 'Pick a model first', peopleModelDone: 'Set {model} for {people} members ({done} ok, {failed} failed).',
			talentOfficial: 'Online', catalogNone: 'Online catalog: not synced (using the built-in one)', catalogAt: 'Online catalog: v{version} · synced {time}', catalogSync: 'Sync online catalog', catalogSyncing: 'Syncing…', catalogSyncHint: 'Fetch the latest talents and teams from the official online catalog (npmmirror / jsDelivr); every file is verified, and a failed sync leaves the current one untouched. Your own and edited talents are not affected.', catalogUpdated: 'Synced to v{version} ({files} files).', catalogLatest: 'Already up to date (v{version}).', catalogFailed: 'Sync failed: {error}', catalogClear: 'Use built-in', catalogClearConfirm: 'Delete the local online catalog and go back to the built-in one? Your own and edited talents are not affected.',
			talentFork: 'Make editable', talentForkHint: 'Copy this built-in talent into your own copy (same id, shadows the built-in) so you can install and evolve its skills; hired members use the copy on their next activation.', talentForked: 'Edited', talentRestore: 'Restore built-in', talentRestoreConfirm: 'Delete your editable copy of “{name}” and restore the built-in? Skills installed or evolved in the copy are discarded.', skillEvolve: 'Evolve', skillEvolveHint: 'Have this member optimize the skill with SkillOpt: diagnose the weakest dimension, rewrite, blind review by the reviewer; kept if better, reverted if not.', skillEvolveSent: 'Asked {name} to evolve the skill “{skill}”.', skillEvolveForked: 'Built-in talent “{talent}” was copied into an editable copy, and {name} was asked to evolve the skill “{skill}”.', skillEvolveFailed: 'Could not start skill evolution: {error}',
			talentHint: 'Choose Hire to review the name, model and skills. The member joins the project after you confirm.',
			memberHireFrom: 'Hired from the talent market: “{name}” v{version}. Role, duty, personality and skills are filled in; edit before creating.',
			dutyLead: 'Lead',
			dutyQa: 'QA',
			dutyExecutor: 'Executor',
			memberAdding: 'Creating…',
			memberAdded: 'Member created and activated.',
			cancel: 'Cancel',
			dialogConfirm: 'OK',
			reseatSession: 'Reset session',
			reseatConfirm: 'This closes the member\'s old session and rebuilds a new one in the current project workspace (a session\'s cwd is pinned at creation and cannot be changed in place). Continue?',
			reseatDone: 'Session rebuilt in the current project workspace.',
			decisionNotePlaceholder: 'Extra note (optional, recorded on the thread)',
			decisionFollowUp: 'See project progress',
			followUpMissing: 'No new stream messages since that decision yet.',
			riskTitle: 'Risk list',
			riskBlocked: 'Blocked',
			riskStaleHours: 'pending {n}h',
			riskCounts: 'blocked {blocked} · failures {failures} · stale {stale}',
			followUpMissing: 'No new stream messages since that decision yet.',
			permissionBadge: 'full access',
			permissionNote: 'This member runs with full permissions, only inside this project\'s workspace. Create projects in trusted directories only.',
			obTitle: 'Three steps to start',
			obStep1: 'Choose a folder for the team’s files',
			obStep1Done: 'Workspace is ready',
			obStep2: 'Add project members', obTeamReady: 'Team members · {n}',
			obStep3: 'Describe the result you want in the box below',
			obExample: 'Fix the three failing regressions from this run',
			obFill: 'Use example',
			teamQuiet: 'Nothing needs your attention',
			teamBusy: 'In progress · {n}',
			teamNeedsYou: 'Needs you · {n}',
			teamBlocked: 'Waiting on dependencies · {n}',
			failureAuth: 'API key invalid or unauthorized',
			failureBilling: 'Insufficient balance or quota',
			failureRateLimit: 'Rate limited — too many requests',
			failureNetwork: 'Network connection failed',
			failureServer: 'Model server error',
			failureModelUnavailable: 'Requested model not found or unavailable',
			failureContextOverflow: 'Context exceeds the model window',
			failurePolicy: 'Content rejected by safety policy',
			failureUnknown: 'Unknown failure',
			failureSession: 'Session not resumable; auto-rebuild stopped (rebuild manually)',
			shortcutTitle: 'Keyboard shortcuts',
			shortcutInbox: 'Inbox',
			shortcutBoard: 'Task board',
			shortcutPeople: 'People across projects',
			shortcutFind: 'Quick find',
			shortcutHome: 'Conversation',
			shortcutComposer: 'Focus composer',
			shortcutClose: 'Close thread / overlay',
			close: 'Close',
			memberProfileTitle: 'Member profile',
			memberProfileTitleName: 'Member profile · {name}',
			memberProfileMeta: '{status} · profile v{version} · distill v{distill}',
			memberPersonality: 'Personality / working style',
			memberSkills: 'Skills',
			memberNotes: 'Recent notes',
			memberMaxTokens: 'Max tokens',
			qaRequired: 'Require QA review',
			qaChecklist: 'QA checklist',
			notePlaceholder: 'Add a note…',
			skillPlaceholder: 'Add a skill, e.g. nuwa-skill',
			messagePlaceholder: 'Message {name} directly…',
			addNote: 'Add note',
			addSkill: 'Add skill',
			retry: 'Retry',
			retried: 'Retried and re-activated.',
			save: 'Save',
			saving: 'Saving…',
			redistill: 'Re-distill',
			leaveTeam: 'Leave team',
			leaveConfirm: 'Leaving moves the member to the talent pool; unfinished tasks will be listed for takeover. Continue?',
			leftTeam: 'Moved to the talent pool; {n} unfinished task(s) await takeover.',
			leftTeamHanded: 'Moved to the talent pool; {n} unfinished task(s) handed to the successor.',
			successor: 'Hand leftover work to',
			noSuccessor: 'No successor now (leave it on the board)',
			recruited: 'Recruited from the talent pool.',
			talentPoolCount: 'Talent pool {n}',
			talentPool: 'Talent pool',
			recruit: 'Recruit',
			profileSaved: 'Profile saved; effective on the next wake.',
			profileDistilled: 'Re-distilled and recorded as a new version.',
			discussSent: 'Message saved. See its delivery status in the conversation.',
			submittedRefreshFailed: 'Submitted, but the workspace could not refresh. Refresh later without resending.',
			delivery_workspace: 'Waiting for a workspace. Delivery resumes when you save it.',
			delivery_queued: 'Sending to the project lead',
			delivery_delivered: 'Delivered to the project lead',
			delivery_memory: 'Delivery resumes when memory is available',
			delivery_paused: 'Delivery resumes when the project starts',
			delivery_capacity: 'Waiting for an available agent slot',
			delivery_retrying: 'Retrying automatically. Check the DSH default model and subagent service.',
			delivery_failed: 'Delivery failed. Check the lead and model settings before resending.',
			taskSent: 'Task created.',
			duplicateTask: 'An identical Task already exists (#{number}); opened it instead.',
			qaNeedsChecklist: 'A QA Task needs at least one checklist item.',
			sendFailed: 'Send failed: {message}',
			inboxUnread: 'Inbox, {n} unread',
			dismiss: 'Dismiss',
			crashTitle: 'Workbench failed to render',
			noProject: 'No project selected',
			projectBack:'Back to {name}', teamPeople:'Across projects', teamMembersTab:'Members',
			agentsScope: 'Project members',
			people: 'People',
			peopleTitle: 'People',
			peopleEmpty: 'No members yet; add them in a project.',
			peopleGoal: 'Members across projects, grouped by person: load, model and a jump to each project.',
			peopleProjects: '{n} project(s)',
			refresh: 'Refresh',
			peopleActiveTasks: '{n} active task(s)',
			peopleFailure: '{n} recent failure(s)',
			peopleOpenProject: 'Open project',
			peopleLoadFailed: 'Failed to load people: {message}',
			irreversibleBadge: 'no undo',
			pendingTitle: 'Awaiting your acceptance (across projects)',
			eventHistoryTitle: 'Task event history',
			markdownCopy: 'Copy',
			markdownCopied: 'Copied',
			markdownFootnotes: 'Footnotes',
			centerPreviousSubmission: 'Previous submission (by time)',
			centerReference: 'Referenced record',
			centerRecordDetail: 'View record details',
			centerSent:'Sent to the team. Continue here.', centerNew:'Start a new request', centerReviewTarget:'Include one task number awaiting review, e.g. “#2 review passed”.',
			centerCheck:'Check the following criteria, then enter “all items verified, review passed”.', centerIrreversible:'After verifying, append “confirm irreversible action” to the verdict.',
			centerReviewHint:'Enter “request changes,” followed by a reason, or “review passed”.',
			centerRuns:'Execution sessions',centerSharedRun:'Shared by multiple tasks',centerSessionGap:'Some original session records are unavailable.',
			centerReviewChanged:'The task changed while you were writing. Check the latest submission before sending your verdict.',
			centerDraftMoved:'Task changed. Your draft was not sent. Return to the original task or start with the intended task number (e.g. #2).',
			centerAnswer:'Enter an option, or start your own answer with “answer:”.',
			eventHistoryEmpty: 'No events linked to this task yet.',
			aliasTitle: 'Same-person binding',
			aliasSourcePlaceholder: 'Other name',
			aliasTargetPlaceholder: 'Merge into person',
			aliasBind: 'Bind',
			aliasHint: 'Bound names merge into one row in the people pool.',
			aliasRequired: 'Fill in the name to merge first.',
			aliasSaved: 'Merged "{name}" into "{person}".',
			teamBusyN: 'in progress ×{n}',
			pendingAcceptanceN: 'awaiting acceptance ×{n}',
			archivedCount: 'Archived {n}',
			personModelBtn: 'Set model',
			modelCatalogEmpty: 'The model catalog is empty: configure an LLM endpoint in DSH settings first.',
			q1Title: 'Needs you',
			q2Title: 'Team is doing',
			q3Title: 'Waiting / blocked',
			q4Title: 'Recently done',
			q1Def: 'What can only you do right now?',
			q2Def: 'What is the team moving forward?',
			q3Def: 'Where is it stuck, and on whom?',
			q4Def: 'What got done recently?',
			q1Empty: 'Nothing needs you',
			q2Empty: 'The team is idle',
			q3Empty: 'Nothing is stuck',
			q4Empty: 'Nothing completed yet',
			viewAll: 'View all',
			quadrantMeta: 'Host projection · event stream connected ({time})',
			overviewAccepted: 'Accepted in 7 days', overviewFirstPass: 'First-pass acceptance', overviewCycle: 'Median claim-to-accept time', overviewAttention: 'Needs your attention',
			qualityTitle: 'Delivery cost and review quality', qualityWeek: 'Last 7 days', qualityPrevious: 'Previous 7 days', qualityLifetime: 'All time', qualityPeriod: 'Reporting period',
			qualityInput: 'Uncached input tokens', qualityOutput: 'Output tokens', qualityWait: 'First review wait', qualityRework: 'Rework rate',
			noticesTitle: 'Task notices and subsequent actions', noticesCoverage: '{total} notices. Prior task known for {knownFocus}, including {crossCard} cross-task notices. {withAction} followed by a tool call on the target in the same session. Sessions unavailable for {missingSession}.', noticeFocus: 'Last task before notice', noticeTarget: 'Target task', noticeNext: 'First tool call on target', noticeDelay: 'Elapsed', noticeUnknown: 'Unobserved', noticeReadRule: 'Latest 20 deliveries. Calls include attempts. Several notices can precede the same action.',
			qualityTask: 'Accepted task', qualityMore: 'Show more tasks', qualityFail: 'Could not load delivery metrics',
			qualityCoverage: 'Mean across {n}/{total} accepted tasks with usage',
			qualityWaitSample: 'Median from first submission to verdict, {n}/{total} reviewed',
			qualityAttempts: '{n} returned / {total} submitted attempts, {pending} pending',
			qualitySources: 'Read {read} sessions including descendants, {missing} bindings missing, {failed} read failures. An additional {missingSteps} steps had no usage figures this period.',
			usageTitle: 'Project usage this period', usageScope: 'Scope', usageSteps: 'Metered steps', usageProject: 'Recorded project total', usageUnassigned: 'Of which unattributed',
			usageCached:'Cache hits',usageSum:'Total tokens',usageAfter:'After linked tasks passed',usageShared:'Shared across tasks (included in project total)',
			usageNoRef: 'No task reference found', usageMulti: 'Multiple tasks in the turn', usageUnknown: 'Task reference outside the project', usageEmpty: 'No metered usage recorded in this period.',
			usageIncomplete: 'No turn end recorded yet, pending attribution',
			usageTimeouts: '{n} timed-out requests are missing from the total. Check provider records for possible charges.',
			qualityOffline: 'Session storage unavailable. Task usage is unknown.', qualityDetails: 'Accepted task details · {n}',
			qualityRule: 'Usage through acceptance includes completed turns attributable to one task. A dash means no record.',
			noticeReason: 'Trigger', notice_thread_reply: 'Thread reply', notice_changes_requested: 'Changes requested', notice_review_requested: 'Review requested', notice_pmo_dispatch: 'Dispatch', noticeReleased: 'Prerequisite #{n} accepted', noticeBlocked: 'Waiting on prerequisites',
			qualityPartial: '{n} more steps without usage', qualityRange: 'Through {date}',
			overviewSample: '{n} recorded acceptances in 7 days', overviewMinutes: '{minutes} min', overviewDelivery: 'Delivery flow', overviewAsOf: 'Stats as of {time}',
			overviewCollaboration: 'AI collaboration', overviewDelivered: '{n} delivered', overviewReviewed: '{n} reviewed', overviewActive: '{n} assigned',
			overviewDaily: 'Accepted deliveries in the last 7 days', overviewDailyValue: '{n} accepted in the 24 hours before {date}', overviewSkills: 'Configured skills {skills}',
			overviewEvidence: 'Recent acceptance evidence', overviewEvidenceCount: '{n} evidence entries', overviewEmptyEvidence: 'Submitted evidence appears here when a task is accepted.',
			overviewAttentionTitle: 'Items to act on',
			overviewProgress: 'Progress', overviewQuality: 'Cost & quality', overviewProof: 'Evidence',
			q4Total: 'Recent {n} / {m} total',
			catReview: 'To accept',
			catIrreversible: 'Irreversible',
			catDecision: 'Decision',
			catOwnerBlocked: 'Owner action',
			catInProgress: 'In progress',
			catHandoff: 'Handoff pending',
			catBlocked: 'Blocked',
			catStalled: 'Stalled',
			catDone: 'Done',
			waitOn: 'waiting on {ref}',
			waitDependency: 'dependency unfinished',
			quadrantMissing: 'The Task behind this item is not in the current data.',
			filterLabel: 'Filter: {name}',
			filterClear: 'Clear filter',
			filterInboxExtra: '{n} inbox decision item(s) not on the board',
			filterInboxTitle: '{n} item(s) need you',
			filterInboxBody: 'These are inbox decisions, not Tasks; open the inbox to handle them.',
			filterInboxAction: 'Open inbox',
			filteredEmptyTitle: 'No tasks under this filter',
			filteredEmptyBody: 'Clear the filter to see all tasks.',
			itemCount: '{n} items',
			doneTitle: 'Completion',
			doneAt: 'Done at {time}',
			acceptedBy: 'Accepted by {name}',
			evidenceCount: '{n} evidence items',
			doneNoInfo: 'No completion details recorded',
			avatar_southasian: 'South Asian',
			avatar_seasian: 'Southeast Asian',
			avatar_mideast: 'Middle Eastern',
			avatar_latino: 'Latino',
			avatar_indigenous: 'Indigenous',
			avatar_pacific: 'Pacific Islander',
			avatar_elf: 'Elf',
			avatar_orc: 'Orc',
			avatar_goblin: 'Goblin',
			avatar_troll: 'Troll',
			avatar_vampire: 'Vampire',
			avatar_zombie: 'Zombie',
			avatar_mummy: 'Mummy',
			avatar_oni: 'Oni',
			avatar_tengu: 'Tengu',
			avatar_demon: 'Demon',
			avatar_angel: 'Angel',
			avatar_fairy: 'Fairy',
			avatar_mermaid: 'Mermaid',
			avatar_jinn: 'Jinn',
			avatar_dragon: 'Dragon',
			avatar_kitsune: 'Kitsune',
			avatar_qilin: 'Qilin',
			avatar_phoenix: 'Phoenix',
			avatar_unicorn: 'Unicorn',
			avatar_nian: 'Nian',
			avatar_tanuki: 'Tanuki',
			avatar_yeti: 'Yeti',
			avatar_werewolf: 'Werewolf',
			avatar_golem: 'Golem',
			avatar_ghost: 'Ghost',
			avatar_skeleton: 'Skeleton',
			avatar_slime: 'Slime',
			avatar_cat: 'Cat',
			avatar_dog: 'Dog',
			avatar_fox: 'Fox',
			avatar_wolf: 'Wolf',
			avatar_tiger: 'Tiger',
			avatar_lion: 'Lion',
			avatar_leopard: 'Leopard',
			avatar_panda: 'Panda',
			avatar_redpanda: 'Red Panda',
			avatar_bear: 'Bear',
			avatar_koala: 'Koala',
			avatar_raccoon: 'Raccoon',
			avatar_rabbit: 'Rabbit',
			avatar_mouse: 'Mouse',
			avatar_hamster: 'Hamster',
			avatar_hedgehog: 'Hedgehog',
			avatar_capybara: 'Capybara',
			avatar_monkey: 'Monkey',
			avatar_ox: 'Ox',
			avatar_horse: 'Horse',
			avatar_zebra: 'Zebra',
			avatar_giraffe: 'Giraffe',
			avatar_deer: 'Deer',
			avatar_goat: 'Goat',
			avatar_sheep: 'Sheep',
			avatar_pig: 'Pig',
			avatar_elephant: 'Elephant',
			avatar_snake: 'Snake',
			avatar_frog: 'Frog',
			avatar_octopus: 'Octopus',
			avatar_owl: 'Owl',
			avatar_penguin: 'Penguin',
			avatar_rooster: 'Rooster',
			avatar_chick: 'Chick',
			avatar_duck: 'Duck',
			avatar_parrot: 'Parrot',
			avatar_bee: 'Bee',
			avatar_cyborg: 'Cyborg',
			avatar_android: 'Android',
			avatar_hologram: 'Hologram',
			avatar_robot: 'Robot',
			avatar_ai: 'AI',
			avatar_alien: 'Alien',
			avatar_insectoid: 'Insectoid',
			avatar_mushroom: 'Mushroom',
			avatar_pumpkin: 'Pumpkin',
			avatar_snowman: 'Snowman',
			avatar_cactus: 'Cactus',
			avatar_star: 'Star',
			avatar_any: 'Random',
		};

		const STATUS = {
			pending: { label: 'stPending', tone: 'idle' },
			in_progress: { label: 'stInProgress', tone: 'business' },
			pending_acceptance: { label: 'stPendingAcceptance', tone: 'warn' },
			done: { label: 'stDone', tone: 'success' },
			cancelled: { label: 'stCancelled', tone: 'muted' },
		};
		const AGENT_STATUS = {
			running: 'agentRunning',
			idle: 'agentIdle',
			provisioning: 'agentProvisioning',
			failed: 'agentFailed',
			retired: 'agentRetired',
		};
		const QUADRANTS = [
			{ key: 'q1', name: 'q1Title', def: 'q1Def', empty: 'q1Empty', tone: 'warn', icon: 'alert' },
			{ key: 'q2', name: 'q2Title', def: 'q2Def', empty: 'q2Empty', tone: 'business', icon: 'dot' },
			{ key: 'q3', name: 'q3Title', def: 'q3Def', empty: 'q3Empty', tone: 'warn', icon: 'block' },
			{ key: 'q4', name: 'q4Title', def: 'q4Def', empty: 'q4Empty', tone: 'success', icon: 'check' },
		];
		const CATEGORY_LABEL = {
			review: 'catReview',
			irreversible: 'catIrreversible',
			decision: 'catDecision',
			owner_blocked: 'catOwnerBlocked',
			in_progress: 'catInProgress',
			handoff: 'catHandoff',
			blocked: 'catBlocked',
			stalled: 'catStalled',
			done: 'catDone',
		};
		const PROJECT_TABS = [['main','main','chat'],['board','boardTab','board'],['center','centerTab','menu'],['situation','tabSituation','layers']];
		const TEAM_TABS = [['members','teamMembersTab','users'],['presets','teamPresets','layers'],['people','teamPeople','folder']];
		const cx = (...parts) => parts.filter(Boolean).join(' ');
		// R-04 failure humanization: translate ledger event language (member/llm-failed category) into
		// user language + fixed suggestion-action phrasing (who/what card is blocked/why/what you can do).
		const failKey = (category) => 'failure' + String(category ?? 'unknown')
			.split('_')
			.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
			.join('');
		const failureHuman = (t, category) => t(failKey(category ?? 'unknown'));
		// R-18 event history actor suffix.
		const actorSuffix = (actor) => actor?.kind === 'human' ? ' · Human'
			: actor?.kind === 'agent' ? ' · ' + (actor.memberId ?? 'Agent')
			: actor?.kind === 'system' ? ' · system'
			: '';
		/** Display text for inbox item states (the ledger uses read / resolved / dismissed / superseded); unknown states show as-is. */
		const INBOX_STATE_KEYS = { read: 'inboxStateRead', resolved: 'inboxStateResolved', done: 'inboxStateResolved', dismissed: 'inboxStateDismissed', superseded: 'inboxStateSuperseded' };
		const inboxStateLabel = (t, state) => (INBOX_STATE_KEYS[state] ? t(INBOX_STATE_KEYS[state]) : state);
		const tf = (t, key, vars) => String(t(key)).replace(/\{(\w+)\}/g, (match, name) => (
			vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
		));
		const taskNo = (task) => (task && task.number !== undefined && task.number !== null ? task.number : task?.id ?? '');
		// A discussion updates list position; it must not count as a task state change or acceptance time.
		const activityAt = task => Math.max(task.updatedAt ?? 0, task.lastReplyAt ?? 0, task.createdAt ?? 0);
		const recentFirst = (a,b) => activityAt(b)-activityAt(a) || (b.createdAt??0)-(a.createdAt??0) || (b.number??0)-(a.number??0);
		const projectLead = (members,project) => members.find(m=>m.id===(project?.ownerMemberId??project?.owner))
			?? (!project?.ownerMemberId && members.find(m=>m.name===project?.owner));
		const fmtTime = (at) => {
			if (!at) return '';
			const d = new Date(at);
			if (Number.isNaN(d.getTime())) return '';
			try { return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
		};
		const fmtDateTime = (at) => {
			if (!at) return '';
			const d = new Date(at);
			if (Number.isNaN(d.getTime())) return '';
			try { return d.toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
		};
		const iso = (at) => {
			if (!at) return undefined;
			const d = new Date(at);
			return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
		};
		const firstSentence = (text) => {
			const value = String(text ?? '').trim();
			const hit = value.match(/^[^!?\n]+/);
			return (hit ? hit[0] : value).trim();
		};
		const statusMeta = (status) => STATUS[status] ?? STATUS.pending;
		const agentFor = (data, name) => (data?.agents ?? []).find((agent) => agent.name === name) ?? null;
		const threadFor = (data, taskId) => {
			if (!data || !taskId) return null;
			if (data.threads && data.threads[taskId]) return data.threads[taskId];
			if (data.thread && data.thread.taskId === taskId) return data.thread;
			return null;
		};
		const isBlocked = (task) => task.blocked === true;
		const dependencyRefs = (task, tasks) => (task?.blockedBy ?? []).map((id) => {
			const dep = (tasks ?? []).find((item) => item.id === id);
			return '#' + taskNo(dep ?? { id });
		});
		const normalizePayload = (payload) => {
			if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
			return {
				...payload,
				projects: Array.isArray(payload.projects) ? payload.projects : [],
				agents: Array.isArray(payload.agents) ? payload.agents : [],
				stream: Array.isArray(payload.stream) ? payload.stream : [],
				tasks: Array.isArray(payload.tasks) ? payload.tasks : [],
				inbox: Array.isArray(payload.inbox) ? payload.inbox : [],
			};
		};

		function isInformationalInboxItem(item) {
			return item?.ref?.category === 'thread_mention'
				&& !(Array.isArray(item.ref?.questions) && item.ref.questions.length > 0);
		}

		/** The host computes quadrants; the client only renders them (single read model). */
		function deriveQuadrants(data) {
			return data?.quadrants ?? null;
		}

		// Drill-down reuses the host's category results; old hosts with preview only link known cards.
		function boardTasks(tasks, filter, quadrants) {
			if (filter === 'all') return tasks;
			if (Object.hasOwn(STATUS, filter)) return tasks.filter(task => task.status === filter);
			const block = quadrants?.[filter];
			const ids = new Set(block?.taskIds ?? block?.items?.filter(item => item.kind !== 'inbox').map(item => item.taskId));
			return tasks.filter(task => ids.has(task.id));
		}
		const hasQuadrantList = block => block?.count > 0 && (block.items?.length >= block.count
			|| (block.taskIds?.length ?? 0) + (block.inboxIds?.length ?? 0) >= block.count);
		function memberTasksFor(overview, memberId, key, day) {
			const groups = overview?.memberTasks?.[memberId];
			if (key === 'deliveries') return groups?.daily?.flat() ?? [];
			if (key === 'daily') return groups?.daily?.[day] ?? [];
			return groups?.[key] ?? [];
		}
		const taskMembers = task => [task.ownerId, task.assigneeId, task.reviewerId, task.reviewTargetId];
		const memberOfTask = (task, id) => id && taskMembers(task).includes(id);
		const reviewBucket = task => task.status !== 'pending_acceptance' ? null : task.needsHumanQa ? 'stHumanQa'
			: task.reviewTargetId ? 'reviewAssigned' : task.reviewQueued ? 'reviewWaiting' : null;
		const waitingForQa = task => reviewBucket(task)==='reviewWaiting' && task.qaRequired && !task.blueprintRun;
		function nextQa(agents) {
			const ids=new Set(agents.map(agent=>agent.id));
			const names=new Set(agents.map(agent=>String(agent.name ?? '').trim().toUpperCase()));
			let n=1;
			while (ids.has('mem_extra_qa_'+n) || names.has('QA-'+n)) n++;
			return {id:'mem_extra_qa_'+n,name:'QA-'+n};
		}
		const workOrder = ['in_progress', 'pending_acceptance', 'pending'];
		const openWork = task => workOrder.includes(task.status);
		// The active set is recomputed per refresh. Only a sample with a specified period keeps the task list from when it was fetched.
		function drillTasks(data, filter) {
			if (!filter) return null;
			if (filter.review) return data.tasks.filter(task=>reviewBucket(task)===filter.review).map(task=>task.id);
			if (filter.status) return boardTasks(data.tasks, filter.board, data.quadrants).filter(task => task.status === filter.status).map(task => task.id);
			if (filter.memberId) return memberTasksFor(data.overview, filter.memberId, filter.key, filter.day);
			if (filter.memberIds) return data.tasks.filter(task => ['pending','in_progress','pending_acceptance'].includes(task.status)
				&& [task.ownerId,task.assigneeId,task.reviewTargetId].some(id=>id && filter.memberIds.includes(id))).map(task => task.id);
			if (filter.metric) return data.overview?.metricTasks?.[filter.metric] ?? [];
			return filter.ids ?? [];
		}

		const CSS = `
			[data-at-control]:where(:not([data-at-control=toggle])) {
				box-sizing:border-box; min-width:0; max-width:100%; min-height:32px; padding:6px 9px;
				font:inherit; font-size:13px; line-height:18px; color:var(--dsw-alias-label-primary);
				background:var(--dsw-alias-bg-base); border:1px solid var(--dsw-alias-border-l2);
				border-radius:var(--dsw-radius-md); caret-color:var(--dsw-alias-state-business-primary);
			}
			[data-at-control=input], [data-at-control=textarea] { width:100%; }
			[data-at-control=textarea] { display:block; resize:vertical; }
			[data-at-control]::placeholder { color:var(--dsw-alias-label-tertiary); opacity:1; }
			[data-at-control=toggle] { accent-color:var(--dsw-alias-state-business-primary); }
			[data-at-control=select]:enabled, [data-at-control=toggle]:enabled { cursor:pointer; }
			[data-at-control=select] option { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); }
			[data-at-control=select] option:disabled { color:var(--dsw-alias-label-tertiary); }
			[data-at-control]:where(:enabled:hover) { border-color:var(--dsw-alias-border-l4); }
			[data-at-control]:where(:focus:not([data-at-control=toggle])) {
				border-color:var(--dsw-alias-state-business-primary); outline:none;
				box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent);
			}
			[data-at-control]:where(:user-invalid,[aria-invalid=true]) { border-color:var(--dsw-alias-state-error-primary); }
			[data-at-control]:where(:disabled) { cursor:not-allowed; color:var(--dsw-alias-label-tertiary); background:var(--dsw-alias-bg-layer-2); }
			@media (forced-colors:active) { [data-at-control]:focus { outline:2px solid Highlight; } }
			[data-composer-card]:has([contenteditable="true"]):has(.at-session-copy) [data-composer-placeholder] { visibility:hidden; }
			[data-composer-card]:not(:has([contenteditable="true"])) .at-session-ghost { display:none; }
			.at-session-ghost { position:absolute; z-index:1; inset:0; pointer-events:none; font:inherit; anchor-scope:--at-tools; --at-accent:var(--dsw-alias-state-business-primary); --at-tint:color-mix(in srgb,var(--at-accent) 10%,transparent); }
			.at-session-copy { position:absolute; inset:12px 14px auto; color:var(--dsw-alias-label-caption); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
			.at-session-tools,.at-intent-review { pointer-events:auto; color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l3,var(--dsw-alias-border-l2)); box-sizing:border-box; }
			.at-session-tools { anchor-name:--at-tools; position:absolute; top:-24px; inset-inline:0; margin-inline:auto; width:max-content; display:flex; align-items:center; gap:2px; padding:2px; border-radius:20px; box-shadow:var(--dsw-elevation-soft); opacity:.5; }
			.at-session-tools:is(:hover,:focus-within),.at-session-ghost:has(:popover-open) .at-session-tools { opacity:1; }
			.at-session-tools button,.at-intent-review header button { display:inline-flex; justify-content:center; align-items:center; gap:3px; height:28px; min-width:30px; padding:0 6px; border:none; border-radius:16px; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; font:600 12px/1 var(--dsw-font-family,sans-serif); }
			.at-session-tools kbd { font:inherit; }
			/* Keep the three tools centered when the optional Tab shortcut appears. */
			.at-session-tools .at-session-accept { position:absolute; right:calc(100% + 4px); width:max-content; background:var(--dsw-alias-bg-layer-2); border:inherit; box-shadow:inherit; }
			.at-session-tools .at-choices { width:42px; }
			.at-session-tools .at-choices:enabled,.at-session-tools [aria-busy=true],.at-intent-review header > svg { color:var(--at-accent); background:var(--at-tint); }
			.at-session-tools button:disabled { opacity:.36; cursor:default; }
			.at-session-tools button:enabled:is(:hover,:focus-visible),.at-intent-review header button:is(:hover,:focus-visible) { color:var(--at-accent); background:var(--dsw-alias-interactive-bg-hover); }
			.at-intent-review {
				position:fixed; position-anchor:--at-tools; inset:auto auto 20vh 12px; margin:0;
				left:clamp(12px,anchor(center,50vw) - 23rem,100vw - 46rem - 12px);
				--at-panel-height:clamp(48dvh,100dvh - 180px,72dvh);
				bottom:clamp(12px,calc(anchor(top,20vh) + 10px),100dvh - var(--at-panel-height) - 12px);
				width:min(46rem,100vw - 24px); max-height:var(--at-panel-height);
				overflow:auto; overscroll-behavior:contain; scroll-padding-top:60px; padding:0 clamp(10px,3vw,18px) 14px;
				border-radius:var(--dsw-radius-panel,18px); box-shadow:var(--dsw-elevation-prominent,0 12px 48px #0003);
				font:400 max(15px,var(--dsh-content-font-size,15px))/1.55 var(--dsw-font-family,sans-serif); white-space:normal; overflow-wrap:anywhere;
			}
			.at-intent-review::backdrop { background:rgb(0 0 0 / 12%); }
			.at-intent-review header { position:sticky; top:0; display:flex; gap:10px; align-items:center; padding:16px 0 12px; background:var(--dsw-alias-bg-layer-2); font-size:1.15em; }
			.at-intent-review header > svg { padding:6px; box-sizing:content-box; border-radius:var(--dsw-radius-md); }
			.at-intent-review header button { margin-left:auto; }
			.at-intent-review header strong { min-width:0; }
			.at-intent-review header > :is(svg,button) { flex:none; }
			.at-intent-review small { display:block; font-size:.88em; color:var(--dsw-alias-label-secondary); }
			.at-intent-review article,.at-engineering-choice { display:grid; box-sizing:border-box; width:100%; gap:5px; margin-top:12px; padding:14px 16px; border-radius:var(--dsw-radius-lg,12px); border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-specific-input-major); color:inherit; font:inherit; text-align:start; white-space:normal; overflow-wrap:anywhere; }
			.at-engineering-choice { grid-template-columns:minmax(0,1fr) auto; cursor:pointer; }
			.at-engineering-choice > svg { grid-area:1/2/4; align-self:center; color:var(--dsw-alias-label-caption); }
			.at-engineering-choice span { font-weight:550; }
			.at-engineering-choice:first-of-type { border-color:color-mix(in srgb,var(--at-accent) 42%,transparent); background:var(--at-tint); }
			.at-engineering-choice:first-of-type small:first-child { color:var(--at-accent); font-weight:600; }
			.at-engineering-choice:is(:hover,:focus-visible) { border-color:var(--at-accent); background:var(--dsw-alias-interactive-bg-hover); }
			@keyframes at-tools-spin { to { transform:rotate(360deg); } }
			@keyframes at-tools-ready { 50% { box-shadow:0 0 0 5px var(--at-tint); } }
			@media (prefers-reduced-motion:no-preference) {
				.at-session-tools { transition:opacity .15s ease; }
				.at-session-tools [aria-busy=true] svg { animation:at-tools-spin 1s linear infinite; }
				.at-session-tools .at-choices:enabled { animation:at-tools-ready .8s ease-out; }
				.at-intent-review:popover-open { animation:at-session-board-in .16s ease-out; }
			}
			.at-boardwrap.at-taskcenter { display:flex; flex-direction:column; gap:9px; padding:10px clamp(10px,1.8cqi,18px); }
			.at-taskcenter > :is(.at-centerbar,.at-slices,.at-scopebar) { flex:none; margin:0; }
			.at-centerbar { display:flex; align-items:center; gap:10px; min-width:0; }
			.at-centerbar .at-mapbar { margin:0; flex:none; }
			.at-centerbar .at-mode { white-space:nowrap; }
			.at-centerinput { position:relative; flex:1; min-width:0; display:flex; align-items:center; gap:6px; }
			.at-centerinput > svg { position:absolute; inset-inline-start:10px; color:var(--dsw-alias-label-tertiary); pointer-events:none; }
			.at-centerinput input { flex:1; width:0; padding:5px 10px 5px 32px; background:var(--dsw-alias-bg-layer-1); }
			.at-taskcenter > .at-filternote { flex:none; max-height:20cqb; overflow:auto; overflow-wrap:anywhere; font-size:12px; color:var(--dsw-alias-label-secondary); }
			.at-taskcenter > .at-filternote p { margin:2px 0; }
			.at-centerresults { flex:1; min-height:min(10rem,36cqb); overflow:auto; scrollbar-width:thin; }
			.at-slicepicker { display:none; }
			@container at-center (max-width:740px) {
				.at-centerbar { flex-wrap:wrap; gap:6px; }
				.at-centerinput { flex:1 0 100%; }
				.at-centerbar .at-mapbar { flex:1; }
				.at-centerbar .at-mode button { padding-inline:7px; }
				.at-slicepicker { display:block; min-height:32px; padding-inline:6px; background:var(--dsw-alias-bg-layer-1); font-size:12px; }
				.at-taskcenter > .at-slices,.at-centerbar .at-mapbar > [role=status] { display:none; }
			}
			.at-scopebar,.at-slices,.at-rowlinks,.at-taskroles { display:flex; align-items:center; flex-wrap:wrap; gap:6px; color:var(--dsw-alias-label-secondary); }
			.at-scopebar { justify-content:space-between; gap:6px; margin-bottom:10px; padding:6px 10px; font-size:12px; background:var(--at-wash); border-radius:var(--dsw-radius-md); overflow-wrap:anywhere; }
			.at-slices button { display:inline-flex; align-items:center; gap:6px; padding:5px 9px; font:inherit; font-size:12px; color:inherit; cursor:pointer; border-radius:var(--dsw-radius-md); border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); }
			.at-slices button span,.at-tabcount,.at-evidence-count { min-inline-size:1.6em; padding-inline:5px; text-align:center; border-radius:1em; background:var(--dsw-alias-interactive-bg-hover); font-variant-numeric:tabular-nums; }
			.at-slices [data-slice="done"] { --slice-color:var(--dsw-alias-state-success-primary); }
			.at-slices [data-slice="pending_acceptance"] { --slice-color:var(--dsw-alias-state-warn-primary); }
			.at-slices [data-slice="blocked"] { --slice-color:var(--dsw-alias-state-error-primary); }
			.at-slices button:enabled:is(:hover,[aria-pressed=true]) { color:var(--slice-color,var(--at-ink)); background:color-mix(in srgb,currentColor 9%,transparent); border-color:color-mix(in srgb,currentColor 36%,transparent); }
			.at-slices button:disabled { color:var(--dsw-alias-label-caption); cursor:default; }
			.at-slices [aria-pressed=true] { font-weight:600; }
			.at-centertable { width:100%; border-spacing:0; font:inherit; }
			.at-centertable th,.at-centertable td { padding:7px 8px; text-align:start; border-bottom:1px solid var(--dsw-alias-border-l1); overflow-wrap:anywhere; }
			.at-centertable th { position:sticky; top:0; z-index:1; font-size:12px; font-weight:500; color:var(--dsw-alias-label-secondary); background:var(--dsw-alias-bg-layer-2); }
			.at-centertable th:first-child { border-start-start-radius:var(--dsw-radius-md); }
			.at-centertable th:last-child { border-start-end-radius:var(--dsw-radius-md); }
			.at-centertable tbody tr:is(:hover,:focus-within) { background:var(--at-wash); }
			.at-centertable .at-rowtitle { font-weight:550; color:var(--dsw-alias-label-primary); }
			.at-centertable .at-rowtitle:hover { color:var(--at-ink); }
			.at-review-cell > div { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; font-size:12px; }
			.at-review-member { max-width:10rem; }
			.at-review-wait { color:var(--dsw-alias-label-secondary); }
			.at-rowlinks { gap:2px 10px; font-size:11px; }
			.at-rowlinks:not(:empty) { margin-top:3px; }
			.at-rowlinks .at-tasklink { color:inherit; display:inline-flex; align-items:center; gap:4px; }
			.at-rowlinks .at-tasklink:hover { color:var(--at-ink); }
			.at-taskroles { gap:6px 12px; font-size:12px; }
			.at-taskroles button { display:inline-flex; align-items:center; gap:4px; vertical-align:middle; }
			.at-taskchecks summary { cursor:pointer; font-size:12px; color:var(--at-ink); }
			.at-taskchecks > div { display:flex; gap:6px; padding:4px 0; overflow-wrap:anywhere; }
			.at-taskchecks [data-passed=true] span { color:var(--dsw-alias-state-success-primary); }
			.at-taskchecks [data-passed=false] span,.at-statusjump small { color:var(--dsw-alias-state-error-primary); }
			.at-centertable .at-evidence-count { padding:2px 9px; color:var(--at-ink); background:var(--at-wash); text-align:center; }
			@container at-center (min-width:621px) {
				.at-centertable th:first-child { width:42%; }
				.at-centertable th:not(:first-child) { white-space:nowrap; }
			}
			.at-tasklink { font:inherit; padding:0; color:var(--dsw-alias-link); border:0; background:transparent; text-align:start; cursor:pointer; }
			.at-memberlink { display:inline-flex; align-items:center; vertical-align:middle; gap:5px; min-width:0; max-width:100%; }
			.at-memberlink > span:last-child { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
			.at-mapbar,.at-nodehead,.at-nodefoot,.at-recordnav { display:flex; align-items:center; flex-wrap:wrap; gap:6px; font-size:12px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
			.at-mapbar { margin-block:12px; gap:10px; font-variant-numeric:tabular-nums; }
			.at-mapbar .at-mode button { min-height:30px; padding-inline:10px; font-size:12px; }
			.at-recordnav button[aria-pressed=true] { color:var(--dsw-alias-link); background:var(--dsw-alias-state-business-tertiary); }
			.at-comparison { display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr)); align-items:start; }
			.at-mapcanvas { flex:1; min-height:0; min-width:0; position:relative; overflow:clip; isolation:isolate; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-module-platform); container-type:inline-size; }
			.at-mapgrid { position:absolute; inset:0; overflow:clip; touch-action:none; overscroll-behavior:contain; user-select:none; cursor:grab; background-image:radial-gradient(var(--dsw-alias-border-l2) .9px,transparent 1px); }
			.at-mapgrid[data-overview=true] { cursor:zoom-in; }
			.at-mapgrid:active { cursor:grabbing; }
			.at-mapgrid:focus-visible { outline:2px solid var(--dsw-alias-link); outline-offset:-2px; }
			.at-mapscene,.at-mapwires { position:absolute; top:0; left:0; transform-origin:0 0; }
			.at-mapwires { width:100%; height:100%; pointer-events:none; color:var(--dsw-alias-state-business-primary); }
			.at-mapwires [data-wait=true] { color:var(--dsw-alias-state-warn-primary); }
			.at-mapwires [data-muted=true] { opacity:.18; }
			.at-mapwires [data-preview=done] { color:var(--dsw-alias-label-tertiary); }
			.at-maplane > h3 { position:absolute; margin:0; font-size:13px; font-weight:500; color:var(--dsw-alias-label-secondary); display:flex; gap:7px; align-items:center; white-space:nowrap; }
			.at-maplane > h3 svg { color:var(--dsw-alias-link); }
			.at-mapgrid .at-mapnode { position:absolute; box-sizing:border-box; grid-template-rows:22px 40px 22px 32px; gap:6px; padding:10px 12px; border-radius:var(--at-corner); box-shadow:var(--at-lift); }
			.at-mapgrid .at-mapnode[data-linked=true] { border-color:var(--dsw-alias-state-business-primary); }
			.at-mapgrid .at-mapnode .at-ct { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; line-height:20px; overflow:hidden; align-self:start; }
			.at-mapgrid .at-mapnode :is(.at-flow-link,.at-nodehead,.at-nodefoot) { flex-wrap:nowrap; white-space:nowrap; min-width:0; overflow:hidden; }
			.at-mapgrid .at-mapnode .at-nodefoot { grid-row:4; gap:8px; }
			.at-mapgrid .at-nodefoot > :first-child,.at-mapgrid .at-memberlink span:last-child { min-width:0; overflow:hidden; text-overflow:ellipsis; }
			.at-mapgrid .at-nodefoot > :not(:first-child) { flex:none; }
			.at-maptools,.at-maptip { position:absolute; z-index:1; max-width:calc(100% - 16px); display:flex; gap:4px; align-items:center; box-sizing:border-box; padding:5px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-1); border-radius:var(--dsw-radius-md); box-shadow:0 2px 8px var(--dsw-alias-border-l1); font-size:12px; color:var(--dsw-alias-label-secondary); }
			.at-maptools { inset:10px auto auto 10px; font-variant-numeric:tabular-nums; }
			.at-maptools button { border:0; background:transparent; border-radius:var(--dsw-radius-sm); font:inherit; color:var(--dsw-alias-label-primary); display:inline-flex; align-items:center; justify-content:center; gap:5px; min-width:30px; height:30px; padding:0 6px; cursor:pointer; white-space:nowrap; }
			.at-maptools button:hover { color:var(--dsw-alias-link); background:var(--dsw-alias-state-business-tertiary); }
			.at-maptools button:disabled { opacity:.4; cursor:default; }
			.at-maptools output { min-width:42px; text-align:center; }
			.at-maptools button[data-action=fit] { margin-left:4px; }
			.at-maptip { left:10px; bottom:10px; padding:5px 9px; line-height:18px; }
			.at-maptip:not([data-pick=true]) { pointer-events:none; }
			@container (max-width:450px) {
				.at-maptools button span { display:none; }
				.at-maptools { gap:1px; inset:8px auto auto 8px; flex-wrap:wrap; }
				.at-maptip { font-size:11px; left:8px; bottom:8px; }
			}
			.at-mapnode,.at-replay { display:grid; gap:8px; min-width:0; align-content:start; padding:12px; border-radius:var(--dsw-radius-sm); border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-base); overflow-wrap:anywhere; }
			.at-mapnode[data-wait=true] { border-inline-start:3px solid var(--dsw-alias-state-warn-primary); }
			.at-mapnode:is(:hover,:focus-within,[data-current=true]) { border-color:var(--dsw-alias-state-business-primary); }
			.at-mapnode[data-current=true],.at-comparison { background:var(--at-surface); }
			.at-mapgrid .at-mapnode[data-current=true] { box-shadow:0 0 0 3px var(--at-wash),var(--at-lift); }
			.at-mapnode .at-ct { text-align:start; padding:0; background:none; border:none; cursor:pointer; }
			.at-mapnode button:hover,.at-tasklink:hover { text-decoration:underline; text-underline-offset:2px; }
			.at-nodehead > :last-child,.at-nodefoot > :last-child,.at-mapbar > .at-tasklink { margin-inline-start:auto; }
			.at-nodefoot button { display:inline-flex; align-items:center; gap:4px; min-height:24px; min-width:0; overflow-wrap:anywhere; }
			.at-nodefoot .at-avatar { flex-shrink:0; }
			.at-mapnode .at-nodefoot { padding-top:6px; border-top:1px solid var(--dsw-alias-border-l1); gap:12px; }
			.at-mapnode .at-nodefoot > :first-child { margin-inline-end:auto; }
			.at-mapnode .at-nodefoot > :last-child { margin-inline-start:0; }
			.at-comparison { padding:10px; margin-block:8px; border-radius:var(--dsw-radius-md); }
			.at-comparison .at-kvbody { display:grid; gap:4px; line-height:1.5; font-size:12px; white-space:pre-wrap; }
			.at-comparison .at-kvlabel { color:var(--dsw-alias-label-secondary); }
			.at-comparison .at-kvbody > div { margin-bottom:6px; }
			.at-comparison .at-ct { display:block; }
			.at-comparison .at-tasklink { justify-self:start; }
			.at-relations { display:grid; gap:6px; margin-block:10px; }
			.at-relations .at-flow-link,.at-mapnode .at-flow-link { margin:0; font-size:12px; overflow-wrap:anywhere; }
			.at-flow-link button[data-wait=true] { padding-inline:5px; border-radius:var(--dsw-radius-xs); background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label); font-weight:600; }
			.at-recordnav { margin-block:8px; }
			.at-recordnav button { font:inherit; cursor:pointer; color:inherit; background:none; border:0; border-radius:var(--dsw-radius-sm); padding:5px 7px; }
			.at-recordnav button:last-child { margin-inline-start:auto; color:var(--dsw-alias-link); }
			.at-replaysteps { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,4.25rem),1fr)); gap:4px; }
			.at-replaysteps button { padding:5px 2px; background:none; border:none; border-top:3px solid var(--dsw-alias-border-l2); cursor:pointer; font:inherit; font-size:11px; color:var(--dsw-alias-label-secondary); }
			.at-replaysteps button[data-past=true] { border-color:var(--dsw-alias-state-business-primary); }
			.at-replaysteps button:is([aria-current=step],:hover) { color:var(--dsw-alias-link); background:var(--dsw-alias-state-business-tertiary); border-color:currentColor; }
			.at-replaysteps button[aria-current=step][data-kind=returned] { background:var(--dsw-alias-state-warn-tertiary); color:var(--dsw-alias-state-warn-label); }
			.at-replaysteps button[aria-current=step][data-kind=accepted] { background:var(--dsw-alias-state-success-tertiary); color:var(--dsw-alias-state-success-primary); }
			.at-replay .at-goal-pages { padding:0; border:none; }
			.at-replay p { margin:6px 0; line-height:1.6; white-space:pre-wrap; }
			.at-replay [data-activity=returned] { color:var(--dsw-alias-state-warn-label); }
			.at-replay [data-activity=accepted] { color:var(--dsw-alias-state-success-primary); }
			.at-historyitem { padding:6px 0; overflow-wrap:anywhere; }
			.at-historyitem[open] { padding:9px 11px; background:var(--dsw-alias-bg-layer-1); border-radius:var(--dsw-radius-md); box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1); }
			.at-kv.at-evidence-file { align-items:center; margin:6px 0; }
			.at-evidence-file > a { display:inline-flex; min-inline-size:0; align-items:center; gap:5px; padding:5px 9px; border-radius:var(--dsw-radius-sm); color:var(--at-ink); background:var(--at-wash); text-decoration:none; overflow-wrap:anywhere; }
			.at-evidence-file > a:is(:hover,:focus-visible) { text-decoration:underline; }
			.at-evidence-file > a svg { flex-shrink:0; }
			.at-evidence-file > details { min-inline-size:0; overflow-wrap:anywhere; }
			.at-evidence-file > details summary { cursor:pointer; font-size:11px; }
			.at-historyitem summary { cursor:pointer; }
			.at-historyitem summary .at-avatar { display:inline-flex; vertical-align:middle; margin-inline-end:4px; }
			.at-historyitem pre { white-space:pre-wrap; overflow-wrap:anywhere; }
			@container at-center (max-width:620px) {
				.at-centertable tr { display:flex; align-items:center; flex-wrap:wrap; gap:4px 12px; padding:10px 6px; border-bottom:1px solid var(--dsw-alias-border-l2); }
				.at-centertable th { position:absolute; clip-path:inset(100%); }
				.at-centertable td { padding:0; border:0; min-width:0; }
				.at-centertable td:first-child { flex:1 0 100%; }
				.at-centertable td[data-label] { display:flex; align-items:center; gap:4px; font-size:12px; }
				.at-centertable td[data-label]:not(:has(*)) { display:none; }
				.at-centertable td[data-label]:not(:nth-child(3))::before { content:attr(data-label); color:var(--dsw-alias-label-secondary); }
				.at-centertable tr[data-current] td:first-child { padding-inline-start:7px; }
			}
			.at-session-board {
				position: relative; flex: 0 0 auto; display: inline-grid; place-items: center;
				inline-size: 28px; block-size: 28px; padding: 0; border: 0;
				border-radius: var(--dsw-radius-sm, 6px); background: transparent;
				color: var(--dsw-alias-label-secondary); cursor: pointer;
			}
			.at-session-board:hover, .at-session-board:focus-visible {
				color: var(--dsw-alias-state-business-primary);
				background: var(--dsw-alias-interactive-bg-hover);
			}
			.at-session-board:focus-visible {
				outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: -2px;
			}
			.at-session-board svg { animation: at-session-board-in .18s ease-out; transition: transform .15s ease-out; }
			.at-session-board:hover svg, .at-session-board:focus-visible svg { transform: translateY(-1px); }
			.at-session-board[data-running]::after {
				content: ''; position: absolute; inset-block-start: 3px; inset-inline-end: 3px;
				inline-size: 5px; block-size: 5px; border-radius: 50%; pointer-events: none;
				background: var(--dsw-alias-state-business-primary); animation: at-session-board-pulse 1.8s ease-out infinite;
			}
			@keyframes at-session-board-in { from { opacity: 0; transform: translateY(2px); } }
			@keyframes at-session-board-pulse {
				0% { box-shadow: 0 0 0 0 var(--dsw-alias-state-business-primary); }
				65%, 100% { box-shadow: 0 0 0 4px transparent; }
			}
			/* DSH owns the title bar. Keep the workbench (including fixed panels) in its
			   own row below it. Only the free part of the strip can drag the window. */
			.at-window { display:contents; }
			html[data-platform="darwin"] :is([data-sidebar-collapsed], [data-sidebar-drawer]) .at-window {
				display:grid; height:100%; min-height:0; min-width:0;
				grid-template:var(--dsh-frame-top-clearance, 48px) minmax(0, 1fr) / minmax(0, 1fr);
			}
			html[data-platform="darwin"] :is([data-sidebar-collapsed], [data-sidebar-drawer]) .at-window::before {
				content:""; margin-inline-start:var(--dsh-frame-leading-clearance, 0px);
				-webkit-app-region:drag;
			}
			.at-root { height: 100%; min-width: 0; contain: layout; min-height: 0; display: flex; flex-direction: column; position: relative; overflow: hidden; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-family: var(--dsw-font-family); font-size: 13px; line-height: 21px; container: at-wb / size; }
			.at-root { --at-ink:var(--dsw-alias-state-business-primary); --at-wash:color-mix(in srgb,var(--at-ink) 8%,transparent);
				--at-surface:color-mix(in srgb,var(--at-ink) 3.5%,var(--dsw-alias-bg-base));
				--at-lift:0 1px 2px var(--dsw-alias-border-l1),0 4px 14px color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent);
				--at-corner:var(--dsw-radius-lg,12px);
			}
			.at-root *, .at-root *::before, .at-root *::after { box-sizing: border-box; }
			.at-toaststack { position: fixed; right: 18px; bottom: 18px; z-index: 60; display: flex; flex-direction: column; align-items: flex-end; gap: 7px; max-width: min(360px, calc(100% - 36px)); pointer-events: none; }
			.at-toast { pointer-events: auto; display: flex; align-items: center; gap: 8px; max-width: 100%; padding: 7px 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-elevation-panel, 0 8px 24px var(--dsw-alias-bg-mask-2)); color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; }
			.at-toasticon { display: inline-flex; color: var(--dsw-alias-state-business-primary); flex: 0 0 auto; }
			.at-toasttext { min-width: 0; overflow-wrap: anywhere; }
			.at-toastclose { border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 14px; line-height: 16px; cursor: pointer; padding: 0 2px; }
			.at-root :focus-visible:where(:not([data-at-control]),[data-at-control=toggle]) { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
			.at-top { position:relative; contain:layout; z-index:20; height:36px; flex:none; display:none; align-items:center; gap:8px; min-width:0; padding-inline:8px; border-bottom:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); }
			.at-brand { display:flex; align-items:center; gap:8px; min-height:34px; color:var(--dsw-alias-label-primary); font-size:14px; font-weight:600; white-space:nowrap; }
			.at-brand svg { color:var(--dsw-alias-label-primary-inverted); background:linear-gradient(145deg,color-mix(in srgb,var(--at-ink) 77%,var(--dsw-alias-bg-base)),var(--at-ink)); padding:3px; border-radius:var(--dsw-radius-md); box-shadow:var(--at-lift); flex:none; }
			.at-brand strong { font-size:15px; letter-spacing:.04em; }
			.at-left .at-brand { padding:2px 8px 10px; margin-block-end:4px; gap:10px; }
			.at-pending { margin-left: auto; height: 24px; padding: 0 8px; border: 1px solid var(--dsw-alias-state-warning-primary); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-state-warning-primary); font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; white-space: nowrap; }
			.at-mobile { display: none; min-width: 0; }
			.at-mobilesummary { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); color: var(--dsw-alias-label-secondary); font-size: 11px; cursor: pointer; list-style: none; }
			.at-mobilesummary::-webkit-details-marker { display: none; }
			.at-mobilepop { position: fixed; top: calc(100% + 6px); inset-inline-start: 8px; width: min(320px, calc(100% - 16px)); max-height: calc(100cqb - 56px); overflow-y: auto; overscroll-behavior: contain; overflow-x: hidden; padding: 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-elevation-panel, 0 8px 24px var(--dsw-alias-bg-mask-2)); }
			.at-mobile:not([open]) > .at-mobilepop { display: none; }
			.at-grid { flex: 1; min-height: 0; min-width: 0; position: relative; display: grid; grid-template-rows: minmax(0, 1fr); grid-template-columns: 248px minmax(0, 1fr); }
			.at-left { min-width: 0; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 10px 10px 14px; border-right: 1px solid var(--dsw-alias-border-l1); background: var(--at-surface); scrollbar-width: thin; scrollbar-color: var(--dsw-alias-scrollbar-bg-l1) transparent; }
			.at-center { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--dsw-alias-bg-base); container: at-center / size; }
			.at-taskstage { position: relative; flex: 1; display: flex; flex-direction: column; min-height: 0; min-width: 0; }
			.at-taskstage .at-taskcenter[hidden] { display:none; }
			/* Restrict the fixed layer's containing block to the content area under the tab, keeping the scroll position of the sidebar, project title, and list. */
			.at-detail-layer { position: absolute; inset: 0; z-index: 10; pointer-events: none; contain: layout; container: at-detail / size; }
			.at-right { position: fixed; inset: 0 0 0 auto; box-sizing: border-box; width: min(54%, 38rem); min-width: 0; min-height: 0; display: flex; flex-direction: column; pointer-events: auto; overflow: hidden; border-inline-start: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); box-shadow: var(--dsw-elevation-panel, 0 8px 24px var(--dsw-alias-bg-mask-2)); }
			.at-centertable tr[data-current] { background: var(--dsw-alias-interactive-bg-hover); }
			.at-centertable tr[data-current] td:first-child { box-shadow: inset 3px 0 var(--dsw-alias-link); }
			@container at-detail (max-width: 42rem) {
				.at-right { inset: auto 0 0; width: 100%; height: 68%; border-inline-start: 0; border-top: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px) var(--dsw-radius-md, 8px) 0 0; }
			}
			@container at-detail (max-width: 42rem) and (max-height: 32rem) {
				.at-right { height: 100%; }
			}
			.at-nav { display: flex; flex-direction: column; gap: 1px; }
			.at-navrow { width: 100%; min-height: 35px; display: flex; align-items: center; gap: 10px; padding: 0 8px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; line-height: 18px; text-align: left; cursor: pointer; }
			.at-navrow svg { width:16px; height:16px; color:inherit; }
			a.at-navrow { text-decoration:none; }
			.at-navrow:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
			.at-navrow.at-on,.at-prow.at-on { background:var(--dsw-alias-bg-layer-1); box-shadow:var(--at-lift); color:var(--dsw-alias-label-primary); font-weight:600; }
			.at-navrow.at-on svg { color:var(--at-ink); }
			.at-navrow[data-nav=inbox] .at-count { min-width:20px; line-height:20px; padding-inline:5px; background:var(--at-ink); color:var(--dsw-alias-label-primary-inverted); text-align:center; border-radius:999px; font-weight:600; }
			.at-count { margin-left: auto; color: var(--dsw-alias-label-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
			.at-h { display: flex; align-items: center; gap: 6px; min-height: 28px; padding: 16px 8px 6px; color: var(--dsw-alias-label-secondary); font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
			.at-h > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }


			.at-project-list { min-width:0; margin-block-start:10px; border-block-start:1px solid var(--dsw-alias-border-l1); }
			.at-project-list .at-h { padding-block:10px 6px; }
			.at-project-list .at-h .at-btn { margin-inline-start:auto; letter-spacing:normal; text-transform:none; }
			.at-project-list .at-find-open { width:100%; margin-block:3px 10px; min-height:32px; border-radius:var(--dsw-radius-md); justify-content:flex-start; color:var(--dsw-alias-label-secondary); }
			.at-find-open kbd { margin-inline-start:auto; border-radius:4px; font:inherit; font-size:10px; font-weight:500; padding:0 5px; line-height:18px; background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-secondary); }
			.at-find-open svg { color:var(--dsw-alias-label-tertiary); }
			.at-find-panel { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; }
			.at-find-panel .at-marketsearch { font-size:14px; padding:10px 12px; }
			.at-find-panel .at-mode { justify-self:start; flex-wrap:wrap; }
			.at-find-panel .at-mode button { min-height:28px; font-size:12px; }

			.at-find-results { min-height:5rem; max-height:min(23rem,43dvh); overflow:auto; scrollbar-width:thin; overscroll-behavior:contain; }
			.at-find-result { display:flex; align-items:center; width:100%; min-height:38px; gap:10px; border:0; padding:6px 10px; border-radius:var(--dsw-radius-sm); background:transparent; color:var(--dsw-alias-label-primary); text-align:start; font:inherit; font-size:13px; cursor:pointer; }
			.at-find-result > svg { color:var(--dsw-alias-label-tertiary); flex:none; }
			.at-find-result .at-find-title { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
			.at-find-result small { max-width:38%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
			.at-find-result small,.at-find-help { color:var(--dsw-alias-label-tertiary); font-size:11px; }
			.at-find-help { display:flex; justify-content:space-between; gap:6px; flex-wrap:wrap; border-block-start:1px solid var(--dsw-alias-border-l1); padding-top:8px; }
			.at-find-result:hover { background:var(--dsw-alias-interactive-bg-hover); }
			.at-find-result[aria-selected=true] { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-link); }
			.at-tree { display: flex; flex-direction: column; gap: 2px; }
			.at-prow { min-height: 34px; display: flex; align-items: center; gap: 10px; padding: 3px 9px; border-radius: var(--dsw-radius-md); color: var(--dsw-alias-label-secondary); font-size: 13px; font-weight: 450; line-height: 18px; cursor: pointer; }
			.at-prow > svg, .at-project-list summary svg { flex:none; color:var(--dsw-alias-label-tertiary); }
			.at-prow:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }

			.at-prow.at-on > svg { color:var(--dsw-alias-state-business-primary); }
			.at-prow.at-on > svg:first-child { fill:var(--at-wash); }
			.at-prowtitle { flex:1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-prow small { color:var(--dsw-alias-label-secondary); font-size:11px; font-weight:400; }
			.at-project-list summary { gap:6px; }
			.at-project-list details[open] > summary svg { transform:rotate(90deg); }
			.at-archived { margin-top: 4px; }
			.at-archived > summary { min-height: 28px; display: flex; align-items: center; padding: 0 8px; border-radius: var(--dsw-radius-sm); color: var(--dsw-alias-label-caption); font-size: 11px; cursor: pointer; list-style: none; }
			.at-archived > summary::-webkit-details-marker { display: none; }
			.at-archived > summary:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }

			.at-member-shortcuts .at-agentconfig > span:first-child { display:none; }
			.at-roster-tools { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
			.at-roster-tools h2 { margin:0 auto 0 0; }
			.at-roster-tools .at-roster-search { flex:1 1 12rem; max-width:21rem; min-width:0; }
			@container at-center (max-width:34rem) {
				.at-roster-tools .at-roster-search { order:1; flex-basis:100%; max-width:none; }
			}
			.at-roster { display:grid; gap:12px; grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr)); }
			.at-roster .at-agent { border:1px solid var(--dsw-alias-border-l1); border-radius:var(--at-corner); padding:10px 6px; box-shadow:var(--at-lift); background:var(--dsw-alias-bg-layer-1); }
			.at-roster .at-agent:is(:hover,:focus-within) { border-color:var(--at-ink); }
			.at-roster-presets .at-modalmeta { margin:0; }
			.at-agent { min-width:0; min-height: 44px; display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: var(--dsw-radius-sm); }
			.at-agent:hover { background: var(--dsw-alias-interactive-bg-hover); }
			.at-agent-session { align-items: stretch; gap: 0; padding: 0; }
			.at-agentmain { display: flex; flex: 1; min-width: 0; align-items: center; gap: 10px; padding: 4px 6px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
			.at-agentphoto { flex:none; position:relative; display:flex; }
			.at-agentphoto .at-dot { position:absolute; inset:auto -1px -1px auto; width:10px; height:10px; border-radius:50%; box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1); }
			.at-agentphoto .at-dot-provisioning { background:var(--dsw-alias-bg-layer-1); }
			.at-agentmain .at-agentname { cursor:inherit; font-weight:600; text-decoration:none; }
			.at-agentmain:hover .at-agentname { color:var(--at-ink); }
			.at-dot { flex: 0 0 auto; width: 6px; height: 6px; border-radius: 999px; background: var(--dsw-alias-state-idle-primary); }
			.at-dot-running { background: var(--dsw-alias-state-business-primary); }
			.at-dot-provisioning { background: transparent; border: 1.5px solid var(--dsw-alias-state-idle-primary); }
			.at-dot-failed { background: var(--dsw-alias-state-error-primary); }
			.at-dot-retired { background: var(--dsw-alias-label-caption); opacity: .5; }
			.at-agentmeta { min-width: 0; flex: 1; display: flex; flex-direction: column; }
			.at-agentname { align-self: flex-start; max-width: 100%; padding: 0; border: 0; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 18px; text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-agentname:hover { text-decoration: underline; }
			.at-agentrole { min-width: 0; color: var(--dsw-alias-label-caption); font-size: 11px; line-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-inboxlist { width:100%; flex:1; max-width:68rem; margin-inline:auto; display:flex; flex-direction:column; min-height:0; overflow-wrap:anywhere; }
			.at-inboxnav { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding:10px clamp(10px,2cqi,18px); }
			.at-inboxlist .at-stream { padding-top:2px; }
			.at-inboxpanel:not([hidden]) { display:grid; gap:10px; }
			.at-inboxpanel[hidden] { display:none; }
			.at-inboxlist .at-peoplesum { flex-wrap:wrap; padding:8px 0; }
			.at-inboxlist .at-peopleprojects { padding:0; }
			.at-inboxlist .at-peopleproject { padding:10px 12px; border:1px solid var(--dsw-alias-border-l1); }
			.at-inboxlist .at-peopleproject > .at-btn:first-of-type { margin-inline-start:auto; }
			.at-inboxlist .at-peopleprojectname { font-size:13px; font-weight:500; color:var(--dsw-alias-label-primary); }
			.at-inboxnotice { display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:8px; padding:24px; color:var(--dsw-alias-label-secondary); }
			@container at-center (max-width:600px) {
				.at-inboxnav .at-slices { gap:4px; }
				.at-inboxnav .at-slices button { padding:5px; gap:3px; }
				.at-inboxnav .at-slices button span { padding-inline:2px; min-inline-size:1.3em; }
			}
			.at-inboxitem { display:flex; flex-wrap:wrap; align-items:flex-start; gap:10px 14px; padding:12px 14px; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--at-corner); box-shadow:var(--at-lift); background:var(--dsw-alias-bg-layer-1); }
			.at-inboxitem.at-inboxdone { background:var(--dsw-alias-bg-layer-2); }
			.at-inboxdone .at-inboxtitle { color:var(--dsw-alias-label-secondary); font-weight:400; }
			.at-inboxitem.at-inboxstale { border-left: 2px solid var(--dsw-alias-state-warn-primary); }
			.at-inboxitem.at-inboxstale2 { border-left: 3px solid var(--dsw-alias-state-error-primary); }
			.at-inboxbody { min-width:0; flex:1 1 min(100%,22rem); }
			.at-inboxquestions { margin: 6px 0 2px; padding-left: 20px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 19px; }
			.at-inboxquestions li { margin: 3px 0; }
			.at-inboxquestion { display: block; color: var(--dsw-alias-label-primary); }
			.at-inboxoptions { display: block; color: var(--dsw-alias-label-tertiary); font-size: 11px; }
			.at-inboxrecommend { display: block; color: var(--dsw-alias-state-business-primary); font-size: 11px; }
			.at-decision { display: flex; flex-direction: column; gap: 8px; margin: 6px 0 4px; }
			.at-decisionhead { display: flex; flex-wrap:wrap; align-items: center; justify-content: space-between; gap: 8px; }
			.at-decisionhint { color: var(--dsw-alias-label-tertiary); font-size: 11px; }
			.at-decisionrecommend { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 3px; color: var(--dsw-alias-state-business-primary); font-size: 11px; }
			.at-adopt { flex: 0 0 auto; padding: 0; border: 0; background: transparent; color: var(--dsw-alias-state-business-primary); font: inherit; font-size: 11px; cursor: pointer; text-decoration: underline; }
			.at-decisionselect, .at-decisioninput { width:100%; margin-top:4px; padding:4px 6px; font-size:12px; }
			.at-decision .at-btn { align-self: flex-start; }
			.at-inboxtitle { color:var(--dsw-alias-label-primary); font-size:13px; font-weight:500; line-height:20px; }
			.at-inboxmeta { margin-top:4px; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
			.at-inboxstate { color:var(--dsw-alias-label-tertiary); font-size:11px; }
			.at-inboxactions { display:flex; flex-wrap:wrap; min-width:0; max-width:100%; align-items:center; gap:6px; }
			.at-inboxactions:empty { display:none; }
			.at-inboxactions .at-btn { max-width:100%; height:auto; min-height:30px; white-space:normal; overflow-wrap:anywhere; }
			.at-qacheck { display: inline-flex; align-items: center; gap: 4px; color: var(--dsw-alias-label-tertiary); font-size: 11px; white-space: nowrap; }
			.at-taskfields { display: flex; flex-direction: column; gap: 6px; padding: 0 10px 8px; }
			.at-taskdef, .at-taskqa { min-height:42px; padding:7px 8px; background:var(--dsw-alias-bg-layer-2); font-size:12px; }
			.at-qabadge { display: inline-flex; align-items: center; margin-left: 5px; padding: 0 5px; border: 1px solid var(--dsw-alias-state-business-primary); border-radius: 999px; color: var(--dsw-alias-state-business-primary); font-size: 9px; line-height: 15px; vertical-align: 1px; }
			.at-talented { opacity: 0.82; }
			.at-btn-small { min-height: 24px; padding: 0 8px; font-size: 11px; }
			.at-agentconfig { min-width:0; display:flex; gap:4px; align-items:center; color:var(--dsw-alias-label-tertiary); font-size:11px; line-height:16px; }
			.at-agentconfig > span:first-child { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
			.at-agentfail { flex: none; color: var(--dsw-alias-state-warn-primary); }
			.at-agentmore { flex: 0 0 auto; width: 34px; padding: 0 6px 0 0; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 13px; cursor: pointer; }
			.at-agentmore:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
			.at-teampulse { width:100%; margin:4px 0 10px; padding:10px 12px; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--at-corner); box-shadow:var(--at-lift); background:linear-gradient(var(--at-surface),var(--dsw-alias-bg-layer-1) 64px); }
			.at-teampulsehead { display:flex; flex-wrap:wrap; align-items:center; gap:6px 12px; margin-bottom:6px; }
			.at-teampulsetitle { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
			.at-teampulsecount { display:flex; flex-wrap:wrap; gap:4px 10px; margin-inline-end:auto; font-size:12px; color:var(--at-ink); }
			.at-teampulselist { display: flex; flex-direction: column; gap: 4px; }
			.at-teampulserow { display:flex; align-items:center; gap:10px; }
			.at-teampulsetask { display:flex; flex:1; min-width:0; align-items:center; gap:7px; padding:5px 6px; border:0; border-radius:var(--dsw-radius-sm); background:transparent; color:var(--dsw-alias-label-primary); font:inherit; text-align:start; cursor:pointer; }
			.at-teampulsetask:hover { background: var(--dsw-alias-interactive-bg-hover); }
			.at-teampulseno { flex: 0 0 auto; color: var(--dsw-alias-label-tertiary); font-size: 11px; font-variant-numeric: tabular-nums; }
			.at-teampulsetasktitle { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
			.at-teampulseowner { flex:0 0 min(30%,7rem); overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:12px; }
			.at-teampulsehint { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-agent-work { display:grid; align-content:center; gap:3px; padding-inline:6px; max-width:35%; font-size:12px; overflow-wrap:anywhere; border-radius:var(--dsw-radius-sm); }
			.at-agent-work > span:first-child { color:var(--dsw-alias-label-secondary); font-size:11px; }
			.at-agent-work > span.at-agentfail { color:var(--dsw-alias-state-error-primary); }
			.at-agent-work > span:last-child { display:inline-flex; align-items:center; gap:4px; }
			.at-agent-work:hover { background:var(--at-wash); }
			/* Keep the source panel and its draft, filters, and scroll position; restore the original node when returning. */
			.at-taskstage:has(> .at-memberview) > :not(.at-memberview,.at-detail-layer) { display: none; }
			.at-memberview { min-width:0; min-height:0; flex:1; display:flex; flex-direction:column; overflow-wrap:anywhere; }
			.at-memberviewhead { display:flex; align-items:center; flex-wrap:wrap; gap:10px; padding:12px clamp(12px,2cqi,24px); border-bottom:1px solid var(--dsw-alias-border-l1); }
			.at-memberviewhead .at-agentphoto { position:relative; flex:none; }
			.at-memberviewid { display:flex; flex-direction:column; min-width:0; flex:1; }
			.at-memberviewid strong,.at-memberviewid span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
			.at-memberviewid strong { font-size:15px; line-height:22px; }
			.at-memberviewid span { color:var(--dsw-alias-label-secondary); font-size:12px; line-height:18px; }
			.at-memberviewactions { display:flex; gap:6px; }
			.at-memberviewhead .at-btn { min-height:30px; }
			.at-memberviewhead .at-memberback { width:30px; padding:0; box-shadow:none; }
			.at-memberviewbody { width:100%; max-width:58rem; padding:16px; margin-inline:auto; min-height:0; overflow:auto; overscroll-behavior:contain; }
			.at-agent:has(.at-agentmain[aria-current=true]) { background:var(--at-wash); box-shadow:inset 2px 0 var(--at-ink); }
			.at-agentmain[aria-current=true] .at-agentname { color:var(--at-ink); }
			.at-memberchat { flex:1; display:flex; flex-direction:column; min-height:0; min-width:0; }
			.at-chatlog { min-height:0; flex:1; overflow:auto; overscroll-behavior:contain; overflow-anchor:none; padding:0 clamp(12px,3cqi,24px); }
			.at-chatlines,.at-memberchat .at-composerinner { max-width:52rem; margin-inline:auto; }
			.at-chatlines { min-height:100%; display:flex; flex-direction:column; padding-bottom:18px; }
			.at-chatbar { display:flex; align-items:center; justify-content:space-between; min-height:36px; }
			.at-chatbar .at-chatrefresh { color:var(--dsw-alias-label-tertiary); padding:6px; }
			.at-chatempty { margin:auto; padding-block:18px; display:grid; justify-items:center; gap:8px; color:var(--dsw-alias-label-secondary); font-size:13px; text-align:center; }
			.at-chatempty strong { font-size:18px; margin-top:6px; color:var(--dsw-alias-label-primary); }
			.at-chatrow { display:flex; align-items:flex-start; gap:12px; padding-block:12px; }
			.at-chatmine { justify-content:flex-end; }
			.at-chatcontent { min-width:0; }
			.at-chatmeta { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 8px; color:var(--dsw-alias-label-tertiary); font-size:11px; line-height:20px; margin-bottom:4px; }
			.at-chatmeta strong { color:var(--dsw-alias-label-primary); font-size:13px; font-weight:600; }
			.at-chatrow .at-msgt { max-width:100%; font-size:14px; line-height:1.75; color:var(--dsw-alias-label-primary); }
			.at-chatmine .at-chatcontent { max-width:86%; }
			.at-chatmine .at-chatmeta { justify-content:flex-end; }
			.at-chatmine .at-msgt { padding:10px 16px; background:var(--at-wash); border-radius:16px 4px 16px 16px; }
			.at-chatnotice { display:flex; justify-content:center; gap:6px; padding:4px 12px; color:var(--dsw-alias-label-secondary); font-size:12px; }
			.at-profileavatar summary { display:flex; align-items:center; cursor:pointer; gap:6px; color:var(--at-ink); font-size:12px; width:fit-content; }
			.at-profileavatar[open] summary { margin-bottom:8px; }
			.at-profile-tools .at-modalmeta { margin-inline-start:auto; }
			.at-modal.at-profile-editor { --at-modal-width:56rem; gap:10px 0; }
			.at-profile-editor .at-permbadge { justify-self:start; max-width:100%; }
			.at-profile-editor .at-profileavatar:not([open]) { justify-self:start; }
			.at-memberchat .at-send { order:1; margin-inline-start:auto; }
			.at-memberchat .at-send:enabled { background:var(--dsw-alias-state-business-primary); }
			.at-memberchat .at-barrow .at-hint { font-size:11px; }
			.at-memberchat .at-chatnotice.at-agentfail { color:var(--dsw-alias-state-error-primary); }
			@container at-center (max-width:46rem) {
				.at-memberviewactions .at-btn span { display:none; }
				.at-memberviewactions .at-btn { width:30px; padding:0; }
			}
			@container at-center (max-width:34rem) {
				.at-memberviewhead { gap:8px; padding:8px 12px; }
				.at-memberviewhead .at-membernav { order:1; flex-basis:100%; }
				.at-membernav button { flex:1; justify-content:center; }
				.at-chatmine .at-chatcontent { max-width:94%; }
			}
			.at-memberviewsub { display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:10px; }
			.at-memberviewsub button[aria-pressed=true] { color:var(--at-ink); border-color:currentColor; background:var(--at-wash); }
			.at-membertasklist { display: flex; flex-direction: column; gap: 6px; }
			.at-membertask { display:grid; grid-template-columns:auto minmax(0,1fr) auto auto; align-items:center; gap:5px 10px; padding:10px 12px; border:1px solid var(--dsw-alias-border-l1); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; text-align:start; cursor:pointer; }
			.at-membertask:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-interactive-bg-hover); }
			.at-membertaskno { flex: 0 0 auto; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; font-size: 11px; }
			.at-membertasktitle { overflow-wrap:anywhere; font-size:13px; }
			.at-membertaskmeta { color:var(--dsw-alias-label-tertiary); font-size:11px; }
			@container at-center (max-width:34rem) {
				.at-membertask { grid-template-columns:auto minmax(0,1fr) auto; }
				.at-membertaskmeta { grid-column:2 / -1; }
			}
			.at-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
			.at-chead { flex: 0 0 auto; padding: 14px 18px 0; min-width: 0; }
			.at-project-title { display:flex; flex-wrap:wrap; align-items:center; gap:8px; min-width:0; }
			.at-project-title .at-title { display:block; flex:none; max-inline-size:100%; font-size:clamp(16px,2cqi,18px); margin-inline-end:auto; }
			.at-workspace-back { display:inline-flex; align-items:center; gap:5px; min-height:30px; max-width:45%; min-width:0; padding-inline:8px; font:inherit; font-size:12px; color:var(--at-ink); border:0; border-radius:var(--dsw-radius-sm); background:var(--at-wash); cursor:pointer; }
			.at-workspace-back svg { flex:none; }
			.at-workspace-back span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
			.at-workspace-back:hover { background:var(--dsw-alias-state-business-tertiary); }
			.at-project-title .at-workspacepath { flex:1 1 0; border-inline-start:1px solid var(--dsw-alias-border-l2); padding-inline-start:12px; margin-inline-start:4px; }
			.at-project-title .at-project-controls { flex:none; gap:5px; min-height:32px; border-radius:var(--dsw-radius-md); }
			.at-concurrency { display:inline-flex; flex:none; align-items:center; gap:8px; padding:4px 10px; min-height:32px; font:inherit; font-size:12px; font-variant-numeric:tabular-nums; border:1px solid var(--dsw-alias-border-l2); border-radius:999px; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-secondary); cursor:pointer; }
			.at-concurrency:is(:hover,:focus-visible) { background:var(--dsw-alias-state-business-tertiary); border-color:var(--dsw-alias-state-business-primary); }
			.at-concurrency strong { color:var(--dsw-alias-link); }
			.at-capacity-ring { flex:none; color:var(--at-ink); transform:rotate(-90deg); }
			.at-capacity-ring circle:first-child { color:var(--dsw-alias-border-l2); }
			.at-concurrency-queue { background:var(--dsw-alias-interactive-bg-hover); padding:1px 6px; border-radius:999px; }
			.at-concurrency:not([data-queued="0"]) .at-concurrency-queue { background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-link); font-weight:600; }
			@container at-center (max-width:42rem) {
				.at-concurrency { order:1; flex:1 0 100%; box-sizing:border-box; min-width:0; flex-wrap:wrap; justify-content:center; gap:3px 9px; }
			}
			.at-concurrency-wait { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-state-warn-tertiary,var(--at-wash)); padding:1px 6px; border-radius:var(--dsw-radius-sm); }
			.at-concurrency-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; margin:0; font-size:12px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
			.at-concurrency-grid div { background:var(--dsw-alias-interactive-bg-hover); border-radius:var(--dsw-radius-md); padding:8px clamp(6px,1vw,12px); }
			.at-concurrency-grid dd { margin:3px 0 0; font-size:14px; font-weight:600; font-variant-numeric:tabular-nums; color:var(--dsw-alias-label-primary); }
			.at-concurrency-grid div:nth-child(-n+3) dd { font-size:19px; }
			.at-concurrency-grid div:first-child dd { color:var(--dsw-alias-link); }
			.at-concurrency-dialog .at-dialog-content > * { flex:none; }
			.at-concurrency-dialog p { margin-block:6px; font-size:12px; color:var(--dsw-alias-label-secondary); }
			.at-review-load { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; margin-block:10px; padding:12px; font-size:13px; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); }
			.at-review-load > div { display:flex; align-items:center; flex-wrap:wrap; gap:6px 12px; flex-basis:100%; font-variant-numeric:tabular-nums; }
			.at-review-load > div > span,.at-review-load small { color:var(--dsw-alias-label-secondary); }
			.at-review-load small { flex:1 1 14rem; font-size:12px; line-height:1.55; }
			.at-review-load [role=alert] { color:var(--dsw-alias-state-error-primary); overflow-wrap:anywhere; }
			.at-limitform { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-block:10px; padding:12px; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-md); }
			.at-limitform .at-mode button { padding:6px 9px; font-size:12px; }
			.at-limitform input { width:6em; min-height:30px; padding:4px 6px; }
			.at-limitform > .at-btn { margin-inline-start:auto; }
			.at-limitform small { flex-basis:100%; font-size:12px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
			.at-limitform [role=alert] { color:var(--dsw-alias-state-error-primary); }
			.at-concurrency-row { display:flex; flex-wrap:wrap; gap:6px 14px; align-items:center; padding:10px 0; border-top:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); font-size:13px; }
			.at-concurrency-row .at-tasklink { min-width:0; white-space:normal; overflow-wrap:anywhere; }
			.at-concurrency-task { flex:1 1 13rem; }
			.at-quick-trigger, .at-quick-dialog .at-send {
				flex:none; display:inline-flex; align-items:center; justify-content:center; gap:5px;
				background:var(--dsw-alias-state-business-primary); color:var(--dsw-alias-label-primary-inverted);
				border:1px solid transparent; border-radius:var(--dsw-radius-md); box-shadow:0 2px 5px color-mix(in srgb,var(--at-ink) 22%,transparent); min-height:32px; padding:5px 14px; cursor:pointer;
				font:inherit; font-size:13px; font-weight:600; line-height:20px; white-space:nowrap;
			}
			.at-quick-trigger:hover, .at-quick-dialog .at-send:enabled:hover { background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 88%,var(--dsw-alias-label-primary)); }
			.at-quick-trigger[data-draft]::after { content:""; inline-size:6px; block-size:6px; background:currentColor; border-radius:50%; }
			.at-quick-content { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; font-size:13px; line-height:1.55; }
			.at-quick-owner { display:inline-flex; gap:5px; align-items:center; max-width:100%; overflow-wrap:anywhere; }
			.at-quick-intro, .at-quick-more, .at-quick-receipt { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; color:var(--dsw-alias-label-secondary); }
			.at-quick-intro b { color:var(--dsw-alias-label-primary); overflow-wrap:anywhere; }
			.at-quick-dialog .at-composer { padding:0; }
			.at-quick-dialog .at-box { padding:12px; border-radius:var(--dsw-radius-panel,14px); background:var(--dsw-alias-bg-base); }
			.at-quick-dialog .at-box > textarea { min-height:min(7rem,26dvh); max-height:34dvh; font-size:14px; }
			.at-quick-dialog .at-attach { box-sizing:border-box; max-width:100%; }
			.at-quick-dialog .at-barrow { margin-top:12px; }
			.at-quick-dialog .at-attachbtn { gap:5px; padding-inline:10px; width:auto; height:32px; font:inherit; border-radius:999px; color:var(--dsw-alias-label-secondary); }
			.at-quick-dialog .at-send { order:1; margin-inline-start:auto; }
			.at-quick-dialog .at-hint { font-size:11px; }
			.at-quick-more { font-size:12px; }
			.at-quick-dialog [role=alert] { color:var(--dsw-alias-state-danger-primary); }
			.at-quick-receipt { border-radius:var(--dsw-radius-md); padding:10px 12px; background:var(--dsw-alias-state-business-tertiary); }
			.at-quick-receipt strong { color:var(--dsw-alias-state-business-primary); }
			.at-quick-receipt .at-tasklink { white-space:normal; text-align:start; overflow-wrap:anywhere; }
			@container at-center (max-width:25rem) {
				.at-quick-trigger { gap:3px; padding-inline:8px; }
				.at-project-controls .at-help-label,.at-tab svg { display:none; }
				.at-tabs { width:100%; gap:2px; }
				.at-tabs .at-tab { flex:1 1 auto; gap:3px; font-size:12px; padding-inline:4px; }
			}
			@media (prefers-reduced-motion:no-preference) {
				.at-quick-trigger, .at-quick-dialog .at-send { transition:transform .15s ease,background .15s ease; }
				.at-quick-trigger:active, .at-quick-dialog .at-send:enabled:active { transform:scale(.96); }
				.at-quick-receipt { animation:at-quick-in .2s ease-out; }
				@keyframes at-quick-in { from { opacity:0; transform:translateY(4px); } }
			}
			.at-project-dialog .at-workspacepath { white-space:normal; overflow-wrap:anywhere; padding-block-end:10px; }
			.at-action-row { display:flex; align-items:center; flex-wrap:wrap; gap:6px 16px; padding-block:12px; border-top:1px solid var(--dsw-alias-border-l1); }
			.at-action-row .at-project-action { flex:0 1 10rem; min-height:36px; white-space:normal; }
			.at-action-row .at-action-hint { flex:1 1 15rem; color:var(--dsw-alias-label-secondary); font-size:13px; line-height:1.6; }
			.at-title { display: flex; align-items: baseline; gap: 8px; min-width: 0; color: var(--dsw-alias-label-primary); font-size: 16px; font-weight: 600; line-height: 22px; letter-spacing: -.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-goal { min-width: 0; margin-top: 2px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-goalstrip { display:flex; align-items:center; gap:8px; min-width:0; margin-block:8px; }
			.at-goalstrip .at-goalbutton { flex:1; justify-content:flex-start; min-width:0; min-height:32px; gap:8px; overflow:hidden; white-space:nowrap; background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,transparent); }
			.at-goalstrip .at-goalbutton:hover { background:var(--dsw-alias-state-business-tertiary); }
			.at-goalstrip .at-goalbutton > svg { color:var(--dsw-alias-state-business-primary); }
			.at-goalstrip .at-flow-trigger { min-height:32px; flex:none; color:var(--dsw-alias-state-business-primary); }
			.at-progress { display:block; height:5px; width:clamp(3rem,8cqi,6rem); border-radius:5px; background:var(--dsw-alias-border-l2); overflow:hidden; }
			.at-progress > span { display:block; height:100%; border-radius:inherit; background:var(--dsw-alias-state-business-primary); }
			@container at-center (max-width:32rem) { .at-goalstrip .at-progress, .at-goalstrip .at-goalpreview { display:none; } }
			.at-goalbutton > :not(.at-goalpreview) { flex: none; white-space: nowrap; }
			.at-goalbutton .at-goalpreview { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
			[role=dialog].at-workbench-dialog { width: min(42rem, 100%); max-height: 100%; overflow-wrap: anywhere; }
			[role=dialog].at-project-dialog { width: min(38rem,100%); }
			.at-workbench-dialog .at-dialog-content { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
			.at-prompt-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
			.at-prompt-editor { display: grid; grid-template-columns: minmax(0,1fr); gap: 12px; }
			.at-prompt-editor .at-tcpick { margin: 0; }
			.at-prompt-editor .at-prompt-select { display: none; }
			@media (max-height: 35rem), (max-width: 23rem) {
				.at-prompt-editor { gap: 8px; }
				.at-prompt-editor .at-tcpick { display: none; }
				.at-prompt-editor .at-prompt-select { display: flex; }
				.at-prompt-editor .at-prompt-row label { font-size: 12px; }
			}
			.at-prompt-editor .at-field textarea { height:clamp(9em,34vh,22em); padding:10px 12px; line-height:1.7; }
			.at-prompt-editor label { color: var(--dsw-alias-label-secondary); font-size: 12px; }
			.at-goalmeta, .at-goalcard h3, .at-goalblock { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
			.at-goalmeta, .at-goalblock, .at-goalperson { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
			.at-goalmeta { justify-content: space-between; }
			.at-goal-pages { display:flex; align-items:center; flex-wrap:wrap; gap:6px; padding-block:8px; border-bottom:1px solid var(--dsw-alias-border-l1); }
			.at-goal-pages > span { margin-inline-end:auto; font-size:12px; color:var(--dsw-alias-label-secondary); font-variant-numeric:tabular-nums; }
			.at-goal-pages .at-btn { padding-inline:8px; }
			.at-goalcard { padding-top: 16px; }
			.at-goalcard + .at-goalcard { margin-top: 12px; border-top: 1px solid var(--dsw-alias-border-l1); }
			.at-goalcard h3 { color: var(--dsw-alias-label-primary); margin: 0 0 6px; font-size: 14px; line-height: 22px; font-weight: 500; }
			.at-goalcard .at-goalstep { width:100%; height:auto; min-height:42px; gap:8px; padding:8px; text-align:start; white-space:normal; }
			.at-goalstep[aria-current=step] { background:var(--dsw-alias-state-business-tertiary); }
			.at-goalstep .at-goalperson { display:inline-flex; vertical-align:middle; align-items:center; gap:4px; margin-inline-start:8px; }
			.at-flow-link { display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin-inline-start:8px; color:var(--dsw-alias-label-secondary); font:inherit; font-size:11px; line-height:20px; }
			.at-flow-link svg { color:var(--dsw-alias-state-business-primary); }
			.at-flow-heading { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:4px; }
			.at-flow-link button { background:none; border:none; padding:0; color:var(--dsw-alias-link); font:inherit; cursor:pointer; }
			.at-flow-editor { display:grid; gap:12px; min-width:0; color:var(--dsw-alias-label-primary); font-size:13px; line-height:1.6; }
			.at-flow-editor p { margin:0; color:var(--dsw-alias-label-secondary); }
			.at-flow-editor textarea { padding:8px; line-height:1.9; }
			.at-flow-node { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:10px; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); }
			.at-flow-node > strong { display:grid; place-items:center; min-width:26px; height:26px; border-radius:50%; font-variant-numeric:tabular-nums; background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); }
			.at-flow-stage { display:grid; min-width:0; gap:8px; }
			.at-flow-join, .at-flow-fork, .at-goal-running { display:flex; align-items:center; flex-wrap:wrap; gap:6px; font-size:12px; color:var(--dsw-alias-label-secondary); }
			.at-flow-join { margin-block-start:8px; }
			.at-flow-join .at-btn { margin-inline-start:auto; }
			.at-flow-stage .at-btn.at-flow-toggle { min-height:28px; padding:4px 8px; color:var(--dsw-alias-state-business-primary); white-space:normal; height:auto; }
			.at-flow-branches { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(15rem,100%),1fr)); gap:8px; min-width:0; }
			.at-flow-stage[data-parallel] .at-flow-branches { border-block:2px solid var(--dsw-alias-state-business-primary); padding-block:8px; }
			.at-flow-stage[data-parallel] .at-flow-node { align-content:start; min-width:0; background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 5%,transparent); }
			.at-flow-stage[data-parallel] .at-flow-node > span { flex-basis:calc(100% - 38px); }
			.at-flow-stage[data-parallel] .at-flow-tools { width:100%; }
			.at-flow-stage[data-parallel] .at-flow-tools select { flex:1; min-width:5em; }
			.at-flow-fork, .at-goal-running { color:var(--dsw-alias-state-business-primary); }
			.at-goal-running { margin-block-start:10px; }
			.at-goalstep[data-running=true] { border-inline-start:3px solid var(--dsw-alias-state-business-primary); }
			.at-flow-node > span { flex:1 1 12rem; min-width:0; overflow-wrap:anywhere; }
			.at-flow-tools, .at-flow-footer { display:flex; align-items:center; flex-wrap:wrap; gap:6px; min-width:0; }
			.at-flow-tools { margin-inline-start:auto; }
			.at-flow-tools select { max-width:min(10rem,100%); padding:5px; }
			.at-flow-tools .at-btn { min-width:32px; padding:4px; }
			.at-flow-footer { justify-content:flex-end; }
			.at-flow-editor [role=alert] { color:var(--dsw-alias-state-error-primary); }
			.at-flow-editor button:disabled { opacity:.48; cursor:default; }
			.at-goalstep .at-goaltitle { flex: 1; min-width: 0; overflow-wrap: anywhere; }
			.at-goalblock { margin-block:6px; padding:8px; background:var(--dsw-alias-bg-layer-2); border-inline-start:3px solid var(--dsw-alias-state-warning-primary); }
			.at-goaladvice { margin: 8px 10px; display: grid; justify-items: start; gap: 4px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
			.at-workspacebar { display:flex; align-items:center; gap:6px; margin-inline-start:auto; }
			.at-workspacebar .at-btn.at-project-action { font-size:12px; min-height:28px; box-shadow:none; }
			.at-workspacepath { flex: 1 1 100%; min-width: 0; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-btn.at-project-action { padding-inline:9px; font-weight:500; box-shadow:0 1px 2px var(--dsw-alias-border-l1); }
			.at-project-action svg { flex:none; color:var(--dsw-alias-label-secondary); }
			.at-project-action[aria-pressed=true] svg { color:var(--dsw-alias-state-business-primary); }
			.at-action-state { padding-inline:5px; border-radius:var(--dsw-radius-sm); font-size:11px; font-weight:600; color:var(--dsw-alias-label-secondary); background:var(--dsw-alias-interactive-bg-hover); }
			.at-project-action[aria-pressed=true] .at-action-state { background:var(--dsw-alias-state-success-tertiary); color:var(--dsw-alias-label-primary); }
			.at-btn.at-project-action:is(:hover,:focus-visible) { border-color:var(--dsw-alias-state-business-primary); background:var(--dsw-alias-state-business-tertiary); }
			.at-btn.at-project-action:active { box-shadow:none; transform:translateY(1px); }
			.at-workspacebtn { flex: 0 0 auto; padding: 2px 7px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; }
			.at-workspacebtn:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-tertiary); }
			.at-tabbar { display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px; margin-top:8px; border-bottom:1px solid var(--dsw-alias-border-l1); }
			.at-tabs { display:flex; flex-wrap:wrap; min-width:0; gap:4px; }
			.at-tab { min-height:36px; display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:0 11px; border:0; border-bottom:2px solid transparent; border-radius:var(--dsw-radius-md) var(--dsw-radius-md) 0 0; background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; font-size:13px; font-weight:500; cursor:pointer; }
			.at-tab:hover { color: var(--dsw-alias-label-primary); background:var(--dsw-alias-interactive-bg-hover); }
			.at-tab.at-on { color:var(--at-ink); font-weight:600; background:linear-gradient(transparent,var(--at-wash)); border-bottom-color:var(--at-ink); }
			.at-tab.at-on .at-tabcount { color:inherit; background:color-mix(in srgb,currentColor 12%,transparent); }
			.at-tabcount { color: var(--dsw-alias-label-caption); font-size: 11px; font-weight: 400; font-variant-numeric: tabular-nums; }
			.at-notewrap { flex: 0 0 auto; width: 100%; max-width: 760px; margin: 0 auto; padding: 8px 18px 0; }
			.at-note { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border-left: 2px solid var(--dsw-alias-state-business-primary); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
			.at-notetext { min-width: 0; flex: 1; overflow-wrap: anywhere; }
			.at-noteclose { flex: 0 0 auto; width: 24px; height: 24px; display: grid; place-items: center; margin: -4px -4px -4px 0; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
			.at-noteclose:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
			.at-banner { flex: 0 0 auto; margin: 8px 18px 0; padding: 6px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
			.at-banner b { color: var(--dsw-alias-state-warn-label); font-weight: 500; }
			.at-stream { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 16px 18px 8px; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-scrollbar-bg-l1) transparent; }
			.at-streaminner { width: 100%; max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
			.at-streamjumpanchor { position: relative; height: 0; }
			.at-streamjump { position: absolute; left: 50%; bottom: 8px; z-index: 5; transform: translateX(-50%); display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 18px; white-space: nowrap; cursor: pointer; box-shadow: var(--dsw-elevation-panel, 0 4px 12px var(--dsw-alias-bg-mask-2)); }
			.at-streamjump:hover { color: var(--dsw-alias-label-primary); }
			.at-msg { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
			.at-avatar { flex: 0 0 auto; width: 24px; height: 24px; display: grid; place-items: center; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-secondary); font-size: 10px; font-weight: 500; }
			.at-avatar.at-avatar-img { overflow: hidden; border-color: transparent; background: transparent; padding: 0; }
			.at-avatar.at-avatar-img img { display: block; width: 100%; height: 100%; border-radius: 999px; }
			.at-talenttop { display: flex; align-items: center; gap: 10px; min-width: 0; }
			.at-talenttop > .at-talenthead { flex: 1 1 auto; min-width: 0; }
			.at-avatarpick { display: flex; align-items: center; gap: 16px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
			.at-avatarpickrows { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
			.at-avatarpickrow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
			.at-avatarpickrow > .at-panetitle { width: 36px; flex: none; }
			.at-avatarselect { min-height:30px; min-width:min(120px,100%); padding:4px 8px; background:var(--dsw-alias-bg-layer-1); }
			.at-avatar-human { border-color: transparent; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-inverted); }
			.at-msgb { min-width: 0; flex: 1; }
			.at-msgh { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
			.at-msgh b { color: var(--dsw-alias-label-primary); font-weight: 500; }
			.at-role { color: var(--dsw-alias-label-caption); font-size: 11px; }
			.at-msgh time { color: var(--dsw-alias-label-caption); font-size: 11px; font-variant-numeric: tabular-nums; }
			.at-msgt { max-width: 66ch; margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 21px; }
			.at-message-body { min-width: 0; overflow-wrap: anywhere; }
			.at-message-body-plain { white-space: pre-wrap; }
			.at-message-body > div { min-width: 0; max-width: 100%; font: inherit; color: inherit; }
			.at-message-body > div > :first-child { margin-block-start: 0; }
			.at-message-body > div > :last-child { margin-block-end: 0; }
			.at-message-body :where(p, li) { white-space: pre-line; }
			.at-message-body :where(img, pre, :not(pre) > code) { max-width: 100%; }
			.at-msg-human .at-msgt { color: var(--dsw-alias-label-primary); }
			.at-group { min-width: 0; margin-top: 8px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); }
			.at-grouphead { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-groupicon { display: inline-flex; color: var(--dsw-alias-label-tertiary); }
			.at-grouptitle { color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 500; }
			.at-groupsummary { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-card { min-width: 0; display: flex; flex-direction: column; gap: 6px; cursor: pointer; }
			.at-card-rich { min-height: 96px; padding: 11px 13px; }
			.at-card-board { width: 100%; padding: 11px 13px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-1); }
			.at-card-compact { min-height: 40px; padding: 6px 10px; }
			.at-card:hover { background: var(--dsw-alias-interactive-bg-hover); }
			.at-card.at-sel { background: var(--dsw-alias-interactive-bg-hover); box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l4); }
			.at-card:focus-visible { outline-offset: -2px; }
			.at-group .at-card + .at-card { border-top: 1px solid var(--dsw-alias-border-l1); }
			.at-cardtop { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
			.at-origin { display: inline-flex; color: var(--dsw-alias-label-caption); }
			.at-num { color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 500; line-height: 18px; white-space: nowrap; font-variant-numeric: tabular-nums; }
			.at-pill { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 6px; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-tertiary); font-size: 11px; font-weight: 500; line-height: 16px; white-space: nowrap; }
			.at-pill-md { height: 24px; font-size: 12px; }
			.at-pill.at-tone-business { background: var(--dsw-alias-state-business-tertiary); color: var(--dsw-alias-state-business-primary); }
			.at-pill.at-tone-warn { padding-left: 4px; border-left: 2px solid var(--dsw-alias-state-warn-primary); background: var(--dsw-alias-state-warn-tertiary); color: var(--dsw-alias-state-warn-label); }
			.at-pill.at-tone-success { background: var(--dsw-alias-state-success-tertiary); color: var(--dsw-alias-state-success-primary); }
			.at-pill.at-tone-muted { border: 1px solid var(--dsw-alias-border-l3); background: transparent; color: var(--dsw-alias-label-caption); }
			.at-blocked { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 6px; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-state-warn-tertiary); color: var(--dsw-alias-state-warn-label); font-size: 11px; font-weight: 500; line-height: 16px; white-space: nowrap; }
			.at-dep { color: var(--dsw-alias-label-secondary); font-size: 11px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-replies { margin-left: auto; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; white-space: nowrap; font-variant-numeric: tabular-nums; }
			.at-ct { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 21px; overflow-wrap: anywhere; }
			.at-card-board .at-ct { font-size:13px; border:0; padding:0; text-align:start; background:transparent; cursor:pointer; }
			.at-card-board .at-tasklink:hover,.at-card-board .at-ct:hover,.at-overview-tile .at-tasklink:hover { text-decoration:underline; }
			.at-cs { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
			.at-cm { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-owner, .at-exec { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-sep { color: var(--dsw-alias-label-caption); }
			.at-miniavatar { width: 16px; height: 16px; display: inline-grid; place-items: center; margin-right: 4px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-secondary); font-size: 10px; vertical-align: -3px; }
			.at-follow { flex: 0 0 auto; min-height: 24px; display: inline-flex; align-items: center; gap: 4px; margin-left: auto; padding: 0 6px; border: 1px solid transparent; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; }
			.at-follow:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
			.at-follow.at-follow-on { color: var(--dsw-alias-state-business-primary); }
			.at-follow.at-follow-compact { padding: 0; width: 24px; justify-content: center; }
			.at-groupmore { width: 100%; display: flex; flex-direction: column; gap: 2px; padding: 6px 12px; border: 0; border-top: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11px; line-height: 16px; text-align: left; cursor: pointer; }
			.at-groupmore:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
			.at-morelabel { color: var(--dsw-alias-label-secondary); }
			.at-morelist { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-caption); }
			.at-composer { flex: 0 0 auto; padding: 8px 18px 14px; }
			.at-composerinner { width: 100%; max-width: 760px; margin: 0 auto; }
			#at-panel-main > .at-streaminner,
			#at-panel-main ~ .at-composer > .at-composerinner { max-width: none; }
			#at-panel-main .at-msg .at-msgt { max-width: 96ch; }
			.at-box { min-width: 0; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--at-corner); box-shadow:var(--at-lift); background: var(--dsw-alias-bg-layer-1); }
			.at-box:focus-within { border-color: var(--dsw-alias-state-business-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent); }
			.at-box.at-taskmode { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, var(--dsw-alias-border-l2)); }
			.at-box textarea { max-height: 60cqb; resize: vertical; }
			.at-box > textarea { min-height:38px; padding:2px; border:0; box-shadow:none; background:transparent; line-height:21px; }
			.at-barrow { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
			.at-box { position: relative; }
			.at-box.at-dropping { border-style: dashed; border-color: var(--dsw-alias-state-business-primary); }
			.at-drophint { position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center; border-radius: inherit; background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 88%, transparent); color: var(--dsw-alias-label-secondary); font-size: 12px; pointer-events: none; }
			.at-mentions { position: absolute; left: 8px; bottom: calc(100% + 4px); z-index: 3; min-width: min(180px, 100% - 16px); max-width: calc(100% - 16px); max-height: min(240px, 37cqb); overflow-y: auto; overscroll-behavior: contain; margin: 0; padding: 4px; list-style: none; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-elevation-panel); }
			.at-mention { display: flex; align-items: baseline; gap: 8px; padding: 5px 8px; border-radius: var(--dsw-radius-sm); font-size: 12px; cursor: pointer; }
			.at-mention span { min-width: 0; overflow: hidden; color: var(--dsw-alias-label-tertiary); text-overflow: ellipsis; white-space: nowrap; }
			.at-mention-on, .at-mention:hover { background: var(--dsw-alias-button-ghost-active-fill); }
			.at-attachrow, .at-msgfiles { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
			.at-attach, .at-msgfile { display: inline-flex; align-items: center; gap: 6px; max-width: 240px; min-height: 28px; padding: 3px 6px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); font-size: 11px; text-decoration: none; }
			.at-attach img { width: 28px; height: 28px; object-fit: cover; border-radius: 3px; }
			.at-attach-busy { opacity: .6; }
			.at-attach-error { border-color: var(--dsw-alias-state-danger-primary, #d33); }
			.at-attachname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-attachsize { flex: 0 0 auto; color: var(--dsw-alias-label-caption); }
			.at-attachx { flex: 0 0 auto; padding: 0 2px; border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
			.at-attachbtn { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 24px; padding: 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
			.at-attachbtn:hover { color: var(--dsw-alias-label-primary); }
			.at-msgimg { display: block; line-height: 0; }
			.at-msgimg img { max-width: min(320px, 100%); max-height: 240px; width: auto; height: auto; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); object-fit: contain; background: var(--dsw-alias-bg-base); }
			.at-mode { display:inline-flex; min-width:0; padding:3px; background:var(--dsw-alias-interactive-bg-hover); border-radius:var(--dsw-radius-md); }
			.at-mode button { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 0 8px; border: 0; border-radius:var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; }
			.at-mode button:enabled:hover { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-interactive-bg-hover); }
			.at-mode button[aria-pressed=true], .at-mode button[aria-pressed=true]:hover { color:var(--dsw-alias-label-primary); font-weight:600; background:var(--dsw-alias-bg-layer-1); box-shadow:var(--at-lift); }
			.at-mode button[aria-pressed=true] svg { color:var(--at-ink); }
			.at-hint { min-width: 0; color: var(--dsw-alias-label-caption); font-size: 10px; line-height: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-send { min-height: 28px; padding: 0 12px; border: 1px solid transparent; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-inverted); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; white-space: nowrap; }
			.at-send:hover { background: var(--dsw-alias-button-primary-hover); }
			.at-send:disabled { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-caption); cursor: not-allowed; }
			.at-boardwrap { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 12px 18px 16px; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-scrollbar-bg-l1) transparent; }
			.at-boardbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0 0 8px; padding: 6px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-filterchip { color: var(--dsw-alias-label-primary); font-weight: 500; }
			.at-filternote { color: var(--dsw-alias-label-caption); }
			.at-filterclear { margin-left: auto; }
			.at-board-lanes { display:flex; flex-direction:column; }
			.at-board-lanes > .at-boardbar { flex:none; }
			.at-board-switch { display:none; }
			.at-board { display:grid; flex:1; grid-template-columns:repeat(4,minmax(0,1fr)); grid-template-rows:minmax(0,1fr); gap:10px; align-items:start; min-width:0; min-height:0; }
			.at-col { --lane:var(--dsw-alias-label-tertiary); min-width:0; max-height:100%; display:flex; flex-direction:column; padding:6px; border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-module-platform); }
			.at-col-in_progress { --lane:var(--at-ink); }
			.at-col-pending_acceptance { --lane:var(--dsw-alias-state-warn-primary); }
			.at-col-done { --lane:var(--dsw-alias-state-success-primary); }
			.at-colhead { flex:none; min-height:34px; display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:0 4px 4px; }
			.at-coltitle { display:inline-flex; align-items:center; gap:6px; color:var(--dsw-alias-label-primary); font-size:13px; font-weight:600; line-height:18px; }
			.at-coltitle::before { content:""; width:7px; height:7px; border-radius:50%; background:var(--lane); }
			.at-colcount { min-width:22px; padding-inline:5px; border-radius:999px; background:color-mix(in srgb,var(--lane) 12%,transparent); color:var(--dsw-alias-label-secondary); font-size:12px; text-align:center; line-height:22px; font-variant-numeric:tabular-nums; }
			.at-colcount:hover { color:var(--at-ink); }
			.at-colcards { display:grid; grid-auto-rows:max-content; grid-template-columns:minmax(0,1fr); gap:8px; min-height:0; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; padding:2px; }
			.at-coltoggle { margin-left: auto; min-height: 24px; padding: 0 4px; border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap; }
			.at-coltoggle:hover { color: var(--dsw-alias-label-primary); }
			.at-colempty { padding: 4px; color: var(--dsw-alias-label-caption); font-size: 11px; line-height: 16px; }
			.at-situation { flex: 1; min-height: 0; min-width: 0; display:flex; flex-direction:column; padding:12px 18px 16px; }
			.at-situationinner { min-width:0; min-height:0; overflow:auto; overflow-anchor:none; scrollbar-width:thin; scrollbar-color:var(--dsw-alias-scrollbar-bg-l1) transparent; }
			.at-overview-toolbar { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 12px; padding-bottom:10px; }
			.at-overview-toolbar .at-mode { flex-wrap:wrap; }
			.at-overview-toolbar .at-mode button { flex:1 1 auto; justify-content:center; min-height:30px; font-size:12px; padding-inline:10px; }


			.at-overview-section { min-width:0; margin:0 0 12px; }
			.at-quality-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 10px; }
			.at-quality-details summary { cursor: pointer; }
			.at-quality-scroll { overflow-x: auto; max-width: 100%; }
			.at-quality-scroll table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
			.at-quality-scroll td, .at-quality-scroll th { text-align: end; padding: 6px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
			.at-quality-scroll th:first-child { text-align: start; }
			.at-quality-scroll small { display: block; color: var(--dsw-alias-label-caption); }
			.at-direct-usage { overflow-wrap: anywhere; }
			@container at-center (max-width: 60rem) {
				.at-direct-usage table, .at-direct-usage tbody { display: block; }
				.at-direct-usage thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
				.at-direct-usage tr { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); padding: 6px 0; border-bottom: 1px solid var(--dsw-alias-border-l2); }
				.at-direct-usage td { min-width: 0; text-align: start; border-bottom: 0; }
				.at-direct-usage td::before { content: attr(data-label); display: block; color: var(--dsw-alias-label-caption); font-size: .9em; }
			}
			.at-project-usage { margin-bottom: 12px; }
			.at-project-usage caption { text-align: start; font-weight: 600; padding: 4px 6px; }
			.at-project-usage .at-usage-reason th { padding-inline-start: 1.5em; font-weight: normal; }
			.at-project-usage .at-usage-session { background:var(--at-wash); font-variant-numeric:tabular-nums; }
			.at-project-usage .at-usage-session th { padding-inline-start:2em; font-weight:normal; }
			.at-direct-details .at-slices { margin-block:8px; }
			.at-overview-heading { margin: 0 0 6px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; font-weight: 600; }
			.at-overview-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; min-width:0; }
			@container at-center (max-width:40rem) {
				.at-overview-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
				.at-overview-toolbar .at-mode { width:100%; }
				.at-overview-toolbar .at-mode button { padding-inline:5px; }
			}
			@container at-center (max-width:23rem) {
				.at-overview-toolbar .at-mode button { flex-basis:50%; }
			}
			.at-overview-collaboration, .at-overview-evidence { grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); }
			.at-overview-tile { display: grid; align-content: start; gap: 4px; min-width: 0; padding: 9px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; text-align: start; }
			button.at-overview-tile { cursor: pointer; }
			button.at-overview-tile:hover { border-color: var(--dsw-alias-state-business-primary); }
			.at-overview-label, .at-overview-caption { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; overflow-wrap: anywhere; }
			.at-overview-value { font-size: 20px; line-height: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
			.at-overview-summary { gap:1px; border-radius:var(--at-corner); box-shadow:var(--at-lift); border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-border-l1); overflow:hidden; }
			.at-overview-summary .at-overview-tile { grid-template-rows:auto 1fr; gap:5px; padding:clamp(10px,1.5cqi,18px); border-radius:0; border:none; }
			.at-overview-summary button:is(:hover,:focus-visible) { background:var(--at-surface); outline-offset:-3px; }
			.at-overview-summary .at-overview-value { font-size:clamp(20px,2.25cqi,26px); line-height:1.3; letter-spacing:-.02em; }
			.at-overview-summary .at-overview-label { display:flex; gap:6px; align-items:center; font-size:12px; }
			.at-overview-summary button[data-overview-metric=attention] { background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,var(--dsw-alias-bg-layer-1)); }
			.at-overview-summary button .at-overview-label::after { content:"↗"; margin-inline-start:auto; color:var(--dsw-alias-link); }
			.at-overview-value { overflow-wrap:anywhere; }
			.at-overview-flow { --at-dot:var(--dsw-alias-label-tertiary); display:flex; align-items:center; gap:6px; padding-block:9px; position:relative; overflow:hidden; }
			.at-overview-flow::after { content:""; position:absolute; inset:auto auto 0 0; width:var(--at-share); height:3px; background:var(--at-dot); }
			.at-overview-flow::before { content:""; flex:none; width:7px; height:7px; background:var(--at-dot); border-radius:50%; }
			.at-overview-flow .at-overview-value { margin-inline-start:auto; font-size:14px; line-height:20px; }
			.at-overview-flow .at-overview-label { font-size:12px; }
			.at-overview-flow[data-status="in_progress"] { --at-dot: var(--dsw-alias-state-business-primary); }
			.at-overview-flow[data-status="pending_acceptance"] { --at-dot: var(--dsw-alias-state-warn-primary); }
			.at-overview-flow[data-status="done"] { --at-dot: var(--dsw-alias-state-success-primary); }
			.at-overview-cardtitle { color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; font-weight: 600; overflow-wrap: anywhere; }
			.at-overview-memberstats { display: flex; flex-wrap: wrap; gap: 2px 10px; }
			.at-overview-spark { height: 28px; margin: 4px 0 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); align-items: end; column-gap: 4px; list-style: none; padding: 0; }
			.at-overview-spark li { min-width: 0; min-height: 2px; border-radius: 2px 2px 0 0; background: var(--dsw-alias-border-l2); }
			.at-overview-spark li[data-count]:not([data-count="0"]) { background: var(--dsw-alias-state-business-primary); }
			.at-overview-spark li { position:relative; }
			.at-overview-spark button { position:absolute; inset:auto 0 0; height:28px; border:0; padding:0; background:transparent; cursor:pointer; }
			.at-overview-spark button:hover { outline:1px solid var(--dsw-alias-state-business-primary); }
			.at-overview-tile:disabled { cursor:default; }
			.at-overview-caption.at-overview-excerpt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
			.at-qmeta { display:flex; align-items:center; flex-wrap:wrap; gap:2px 10px; color:var(--dsw-alias-label-caption); font-size:11px; line-height:16px; }
			.at-qmeta > span:first-child { color:var(--dsw-alias-label-secondary); font-size:12px; }
			.at-qmeta > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-quadrants { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: stretch; min-width: 0; }
			.at-quad { --at-qaccent: var(--dsw-alias-state-business-primary); min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--at-corner); background:var(--dsw-alias-bg-layer-1); box-shadow:var(--at-lift); }
			.at-quad-q1 { --at-qaccent: var(--dsw-alias-state-warn-primary); }
			.at-quad-q2 { --at-qaccent: var(--dsw-alias-state-business-primary); }
			.at-quad-q3 { --at-qaccent: var(--dsw-alias-state-warn-primary); }
			.at-quad-q4 { --at-qaccent: var(--dsw-alias-state-success-primary); }
			.at-quadhead { display:flex; align-items:baseline; flex-wrap:wrap; gap:2px 8px; min-width:0; }
			.at-qname { color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 600; line-height: 18px; white-space: nowrap; }
			.at-qname::before { content:""; display:inline-block; width:4px; height:12px; margin-inline-end:7px; vertical-align:-1px; border-radius:4px; background:var(--at-qaccent); }
			.at-qcount { margin-left: auto; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
			.at-qdef { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-qtotal { color: var(--dsw-alias-label-caption); font-size: 10px; line-height: 16px; }
			.at-qlist { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
			.at-qitem { width: 100%; min-width: 0; display: flex; align-items: flex-start; gap: 6px; margin: 0 -4px; padding: 5px 4px; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; text-align: left; cursor: pointer; }
			.at-qitem:hover { background: var(--dsw-alias-interactive-bg-hover); }
			.at-qitem:focus-visible { outline-offset: -2px; }
			.at-qitemicon { flex: 0 0 auto; display: inline-flex; margin-top: 2px; color: var(--at-qaccent); }
			.at-qitembody { min-width:0; flex:1; display:flex; align-items:baseline; flex-wrap:wrap; gap:1px 8px; }
			.at-qtitle { min-width: 0; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-qitemmeta { min-width:0; margin-inline-start:auto; color:var(--dsw-alias-label-secondary); font-size:11px; line-height:16px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
			.at-qempty { padding: 4px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
			.at-qmore { min-height: 24px; padding: 0; border: 0; background: transparent; color: var(--dsw-alias-link); font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; }
			.at-qmore:hover { text-decoration: underline; }
			.at-qmore:disabled { color: var(--dsw-alias-label-caption); cursor: default; text-decoration: none; }
			.at-empty { display: flex; flex-direction: column; gap: 6px; justify-content: center; max-width: 520px; margin: 0 auto; padding: 24px; text-align: center; }
			.at-empty-compact { align-items: flex-start; margin: 0; padding: 12px; text-align: left; }
			.at-emptyicon { display: inline-flex; align-self: center; color: var(--dsw-alias-label-caption); }
			.at-empty-compact .at-emptyicon { align-self: flex-start; }
			.at-emptytitle { color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; line-height: 22px; }
			.at-emptybody { max-width: 46ch; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
			.at-empty .at-btn { align-self: center; margin-top: 8px; }
			.at-empty-compact .at-btn { align-self: flex-start; }
			.at-btn { min-height: 32px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 0 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-button-elevated-fill); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; white-space: nowrap; }
			.at-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
			.at-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-inverted); }
			.at-btn-primary:hover { background: var(--dsw-alias-button-primary-hover); }
			.at-btn:disabled { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-caption); cursor: not-allowed; }
			.at-btn-quiet { min-height: 28px; padding: 0 8px; border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 11px; }
			.at-btn-quiet:hover { background: var(--dsw-alias-interactive-bg-hover); }
			.at-rhead { flex: 0 0 auto; min-height: 44px; display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
			.at-rh { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
			.at-rhmeta { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-rhtitle { color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 500; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-rhead .at-follow { margin-left: 0; }
			.at-rbtn { min-height: 28px; display: inline-flex; align-items: center; justify-content: center; padding: 0 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 16px; white-space: nowrap; cursor: pointer; }
			.at-rbtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
			.at-iconbtn { width: 28px; padding: 0; }
			.at-rnote { flex: 0 0 auto; display: flex; align-items: flex-start; gap: 8px; margin: 8px 10px 0; padding: 6px 8px; border-left: 2px solid var(--dsw-alias-state-business-primary); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
			.at-rbody { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 0 14px 12px; scrollbar-width: thin; scrollbar-color: var(--dsw-alias-scrollbar-bg-l1) transparent; }
			.at-taskdetail { margin: 10px 0 4px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); }
			.at-taskdetailsum { padding: 8px 10px; cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 500; line-height: 18px; }
			.at-taskdetailbody { display: flex; flex-direction: column; gap: 6px; padding: 0 10px 10px; }
			.at-tmsgs { display: flex; flex-direction: column; }
			.at-tmsg { padding: 10px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); }
			.at-tmsg:last-child { border-bottom: 0; }
			.at-tmh { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; color: var(--dsw-alias-label-caption); font-size: 11px; line-height: 16px; }
			.at-tmh b { color: var(--dsw-alias-label-secondary); font-weight: 500; }
			.at-tseq { color: var(--dsw-alias-label-caption); font-variant-numeric: tabular-nums; }
			.at-tmt { max-width: 66ch; margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 21px; }
			.at-rfoot { flex: 0 0 auto; max-height: 52%; overflow: auto; overscroll-behavior: contain; padding: 8px 10px 10px; border-top: 1px solid var(--dsw-alias-border-l1); }
			.at-rbox textarea { min-height: 48px; }
			.at-conflict { margin: 8px 0; padding: 10px 12px; border-left: 2px solid var(--dsw-alias-state-warn-primary); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); }
			.at-conflicttitle { color: var(--dsw-alias-state-warn-label); font-size: 12px; font-weight: 500; line-height: 18px; }
			.at-conflictnew { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
			.at-conflictlist { margin: 4px 0 0; padding: 0; list-style: none; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 18px; }
			.at-conflictactions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
			.at-accept { margin: 12px 0 0; padding: 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); display: flex; flex-direction: column; gap: 12px; }
			.at-accepthead { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
			.at-accepttitle { color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; line-height: 22px; }
			.at-candidate { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-state-warn-tertiary); color: var(--dsw-alias-state-warn-label); font-size: 10px; line-height: 16px; white-space: nowrap; }
			.at-kv { display: flex; flex-wrap: wrap; gap: 4px 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
			.at-kvlabel { flex: 0 0 64px; color: var(--dsw-alias-label-caption); font-size: 11px; line-height: 18px; }
			.at-kvbody { min-width: 0; flex: 1 1 180px; }
			.at-evidence { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
			.at-evidence li { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; font-size: 12px; line-height: 18px; }
			.at-evidence code, .at-context code { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; padding: 1px 4px; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-markdown-code-block); color: var(--dsw-alias-label-secondary); font-family: var(--dsw-font-family); font-size: 11px; }
			.at-elig { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
			.at-irrev { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-state-warn-tertiary); color: var(--dsw-alias-state-warn-label); font-size: 11px; line-height: 16px; }
			.at-irrev p { margin: 0; }
			.at-check { display: flex; align-items: flex-start; gap: 8px; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; cursor: pointer; }
			.at-check input { flex: 0 0 auto; width: 16px; height: 16px; margin: 1px 0 0; accent-color: var(--dsw-alias-state-warn-primary); }
			.at-acceptactions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
			.at-actions { margin: 12px 0; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l1); }
			.at-actionhead { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; }
			.at-actiontitle { color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 500; line-height: 18px; }
			.at-actionrow { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
			.at-done { margin: 12px 0 0; padding: 12px; border-left: 2px solid var(--dsw-alias-state-success-primary); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); display: flex; flex-direction: column; gap: 4px; }
			.at-donehead { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-state-success-primary); font-size: 12px; font-weight: 500; line-height: 18px; }
			.at-donemeta { display: flex; flex-wrap: wrap; gap: 4px 10px; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-donetext { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
			.at-convert { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; overflow-wrap: anywhere; scroll-padding-bottom: 54px; padding: 14px 14px 0; display: flex; flex-direction: column; gap: 12px; }
			.at-converthead { color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; line-height: 22px; }
			.at-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-field select { width:100%; }
			.at-field textarea { min-height:64px; }
			.at-modelfields { display: flex; flex-direction: column; gap: 4px; }
			.at-fieldhint { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-fieldrow { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
			.at-modalback { position: fixed; inset: 0; z-index: 80; container: at-overlay / size; display: grid; grid-template: minmax(0,1fr) / minmax(0,1fr); place-items: center; padding: clamp(8px, 3cqi, 24px); background: var(--dsw-alias-bg-mask-2); }
			.at-modal { width: min(var(--at-modal-width, 28rem), 100%); height: auto; min-width: 0; min-height: 0; max-height: 100%; margin: 0; overflow: auto; overscroll-behavior: contain; overflow-wrap: anywhere; scroll-padding-block: 64px 16px; padding: 0 clamp(12px, 3cqi, 22px) 18px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-panel); background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-elevation-prominent); }
			.at-modaltitle { display: flex; align-items: center; gap: 6px; margin: 0 0 2px; font-size: 15px; font-weight: 600; color: var(--dsw-alias-label-primary); }
			.at-modaltitle svg, .at-btn svg, .at-talentduty svg, .at-mode button svg, .at-catalogstate svg { flex: none; }
			/* Limit line width by content; do not stretch short forms to fill the screen. */
			.at-modal.at-modal-form, .at-modal.at-hostskillpicker { --at-modal-width: 36rem; }
			.at-modal.at-modal-wide { --at-modal-width: 68rem; }
			.at-modal.at-blueprint-dialog, .at-modal.at-model-picker { --at-modal-width: 46rem; }
			.at-modal.at-blueprint-setup { --at-modal-width: 54rem; }
			.at-modal.at-directory-picker { --at-modal-width: 38rem; }
			.at-directory-nav { display: flex; flex-wrap: wrap; gap: 8px; }
			.at-directory-path { overflow-wrap: anywhere; }
			.at-directory-list { display: grid; gap: 4px; max-height: min(24rem, 48cqb); overflow: auto; overscroll-behavior: contain; }
			.at-directory-list .at-btn { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: start; }
			.at-blueprint-fields { display: grid; gap: 10px; min-width: 0; }
			.at-blueprint-fields fieldset { min-inline-size: 0; margin: 0; padding: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-sm); }
			.at-blueprint-fields p { margin: 0; overflow-wrap: anywhere; }
			.at-blueprint-doc { margin: 0; padding: 10px; min-width: 0; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
			.at-blueprint-process { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin: 10px clamp(10px, 2.5cqi, 18px) 0; padding: 8px 10px; min-width: 0; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); }
			.at-blueprint-process > * { min-width: 0; }
			.at-blueprint-process-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; }
			.at-blueprint-process-title { font-weight: 600; color: var(--dsw-alias-label-primary); }
			.at-blueprint-process-steps { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; list-style: none; margin: 0; padding: 0; }
			.at-blueprint-process-steps li { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border-top: 2px solid var(--dsw-alias-border-l2); padding-top: 3px; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 17px; }
			.at-blueprint-process-steps li[data-state="done"] { color: var(--dsw-alias-label-secondary); border-color: var(--dsw-alias-state-success-primary); }
			.at-blueprint-process-steps li[aria-current="step"] { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-state-business-primary); font-weight: 600; }
			.at-blueprint-process-next, .at-blueprint-process-evidence { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
			.at-blueprint-process-next { font-size: 12px; line-height: 19px; }
			.at-blueprint-process-evidence { min-height: 16px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
			/* All dialogs: the title bar is fixed at the top, action buttons at the top right; no scrolling to the bottom for buttons even with long content. */
			.at-modal { display: grid; grid-template-columns: minmax(0, 1fr) fit-content(65%); grid-auto-rows: max-content; align-content: start; column-gap: 0; row-gap: 12px; padding-top: 0; }
			.at-modal > * { grid-column: 1 / -1; min-width: 0; }
			.at-modal > .at-addtabs { justify-self: start; }
			.at-modal :is(input, select, textarea, button, pre) { min-width: 0; max-width: 100%; }
			.at-modal .at-btn { white-space: normal; overflow-wrap: anywhere; }
			.at-modal .at-profile-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
			.at-background form { display: grid; gap: 10px; }
			.at-background .at-actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; border: none; }
			.at-background .at-actions button[aria-pressed=true] { color: var(--dsw-alias-state-business-primary); border-color: currentColor; }
			.at-background ul { list-style: none; padding: 0; margin: 0; }
			.at-background li { padding: 8px 0; border-top: 1px solid var(--dsw-alias-border-l1); }
			.at-modal .at-addtabs { flex-wrap: wrap; max-width: 100%; padding: 2px; gap: 2px; border-radius: 8px; background: var(--dsw-alias-bg-base); }
			.at-modal .at-addtabs button { min-height: 28px; padding: 0 12px; border-radius: 6px; font-size: 12px; }
			.at-modal .at-addtabs button[aria-pressed="true"] { background: var(--dsw-alias-bg-layer-2); box-shadow: 0 0 0 1px var(--dsw-alias-border-l2); }
			.at-profilebasic { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 12px 16px; align-items: start; }
			.at-profilebasic textarea { min-height: clamp(8rem, 22cqb, 13rem); }
			.at-profilebasic .at-notesbox { max-height: 280px; }
			.at-checkcard { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); cursor: pointer; }
			.at-checkcard:has(input:checked) { border-color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 7%, transparent); }
			.at-checkcard input { flex:none; }
			.at-checkcard > span { display: flex; flex-direction: column; min-width: 0; font-size: 12px; line-height: 17px; }
			.at-checkcard small { color: var(--dsw-alias-label-tertiary); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-modal > .at-modaltitle { grid-column: 1; grid-row: 1; position: sticky; top: 0; z-index: 3; align-self: stretch; margin: 0; padding: 14px 0 10px; background: var(--dsw-alias-bg-layer-2); border-bottom: 1px solid var(--dsw-alias-border-l1); }
			.at-modal > .at-modalactions { grid-column: 2; grid-row: 1; position: sticky; top: 0; z-index: 3; align-self: stretch; align-items: center; margin: 0; padding: 8px 0 8px 12px; background: var(--dsw-alias-bg-layer-2); border-bottom: 1px solid var(--dsw-alias-border-l1); }
			.at-actsep { width: 1px; align-self: stretch; margin: 6px 2px; background: var(--dsw-alias-border-l2); }
			.at-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent); }
			.at-btn-danger:hover { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
			.at-btn-warn { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); }
			.at-btn-warn:hover { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }
			.at-btn-accent { color: var(--dsw-alias-state-business-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 45%, transparent); }
			.at-btn-accent:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent); }
			.at-fieldgrid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 12px; }
			.at-fieldgrid3 .at-modelfields, .at-fieldgrid3 .at-modelfields > .at-fieldrow { display: contents; }
			.at-fieldgrid3 .at-modelfields > :not(.at-fieldrow) { grid-column: 1 / -1; }
			.at-notesbox { max-height: 200px; overflow-y: auto; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }
			.at-split { display: grid; grid-template-columns: minmax(280px, 1fr) minmax(0, 1.7fr); gap: 16px; align-items: start; }
			.at-teamcomposer { display: grid; grid-template-columns: minmax(200px, 1fr) minmax(0, 1.4fr) minmax(240px, 1.1fr); gap: 14px; align-items: start; }
			.at-pane { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
			.at-panetitle { color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 600; }
			.at-panelist { display: flex; flex-direction: column; gap: 2px; max-height: min(28rem, 52cqb); overflow-y: auto; overscroll-behavior: contain; padding: 4px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; }
			.at-pickrow { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 6px 8px; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
			.at-pickrow:hover { background: var(--dsw-alias-interactive-bg-hover); }
			.at-pickrow[aria-selected="true"] { background: var(--dsw-alias-button-ghost-active-fill); }
			.at-pickrow > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-pickrole { color: var(--dsw-alias-label-tertiary); }
			.at-peoplegrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 10px; margin: 0 12px 12px; }
			.at-pcard { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
			.at-pcard.at-people-failed { border-color: var(--dsw-alias-state-error-primary); }
			.at-streamwide { max-width: 76rem; }
			.at-pcard .at-peoplebadges { margin-left: 0; }
			.at-pcardhead { display: flex; align-items: center; gap: 8px; min-width: 0; }
			.at-pcardfoot { display: flex; justify-content: flex-end; gap: 6px; margin-top: auto; }
			.at-peoplecheck { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr)); gap: 8px; }
			@container at-overlay (max-width: 54rem) { .at-split, .at-teamcomposer, .at-fieldgrid3, .at-profilebasic { grid-template-columns: minmax(0, 1fr); } }
			.at-addtabs { align-self: flex-start; }
			.at-tcskills { display: flex; flex-wrap: wrap; gap: 6px; }
			.at-tcskill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; background: rgba(127,127,127,0.15); font-size: 12px; }
			.at-tcskill button { border: 0; background: transparent; cursor: pointer; font-size: 14px; line-height: 1; color: inherit; padding: 0; }
			.at-tcpick { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
			.at-tcpanel { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
			.at-hostskillpicker .at-modalmeta, .at-hostskillpicker .at-modalerror { overflow-wrap: anywhere; }
			.at-teamrows { display: flex; flex-direction: column; gap: 6px; }
			.at-teamrow { display:grid; align-items:center; grid-template-columns:24px minmax(0,1fr) auto auto; gap:2px 8px; padding-block:6px; border-bottom:1px solid var(--dsw-alias-border-l1); }
			.at-teamrow > .at-modalmeta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-teamlead { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap; }
			.at-teampick { display: flex; flex-direction: column; gap: 4px; max-height: 240px; overflow-y: auto; }
			.at-teampickrow { display: flex; justify-content: space-between; align-items: center; gap: 8px; min-width: 0; }
			.at-teampickrow > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
			.at-new-project .at-split { gap:20px; }
			.at-modal.at-project-simple { --at-modal-width:36rem; row-gap:14px; }
			.at-project-intent { display:grid; gap:8px; }
			.at-project-intent strong { font-size:15px; font-weight:550; }
			.at-project-intent textarea { min-height:108px; padding:12px 14px; line-height:1.6; }
			.at-project-summary { display:grid; gap:4px; }
			.at-project-summary button { display:flex; align-items:center; min-width:0; gap:8px; padding:8px 4px; font:inherit; border:0; border-radius:var(--dsw-radius-sm); background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; text-align:start; }
			.at-project-summary button:hover { background:var(--dsw-alias-interactive-bg-hover); }
			.at-project-summary button svg { flex:none; color:var(--dsw-alias-label-tertiary); }
			.at-project-summary button span { flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
			.at-project-summary button small { color:var(--at-ink); }
			.at-project-start { display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
			.at-project-basics { gap:12px; padding:14px; border:1px solid var(--dsw-alias-border-l1); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); }
			.at-project-basics .at-field, .at-team-preview { color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.5; }
			.at-project-basics .at-panetitle, .at-preview-title strong { font-size:14px; color:var(--dsw-alias-label-primary); }
			.at-project-basics .at-inlineadd input { flex:1 1 9rem; width:auto; }
			.at-project-basics .at-inlineadd { flex-wrap:wrap; }
			.at-project-basics .at-tcpick { margin-top:0; }
			.at-preview-title, .at-market-line { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px 12px; overflow-wrap:anywhere; }
			.at-preview-title > span, .at-market-count { color:var(--dsw-alias-label-secondary); font-size:12px; font-variant-numeric:tabular-nums; }
			.at-team-preview .at-marketgrid { grid-template-columns:repeat(auto-fill,minmax(min(100%,14rem),1fr)); }
			.at-teamcomposer .at-pane { gap:10px; }
			.at-teamcomposer .at-panelist { border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-base); }
			.at-teamcomposer .at-pickrow[aria-selected=true] { color:var(--dsw-alias-state-business-primary); background:var(--dsw-alias-state-business-tertiary); }
			.at-teamrow > .at-modalmeta { grid-column:2; grid-row:2; }
			.at-teamrow > .at-teamlead { grid-column:3; grid-row:1; }
			.at-teamrow > .at-btn { grid-column:4; grid-row:1; }
			.at-market { display:grid; gap:10px; min-width:0; grid-template-columns:minmax(0,1fr); }
			.at-catalogstate { display:inline-flex; align-items:center; gap:5px; min-width:0; }
			.at-marketsearch { padding:8px 10px; font-size:12px; }
			.at-market-line .at-marketsearch { flex:1 1 14rem; }
			.at-marketcats { display:flex; flex-wrap:wrap; gap:6px; }
			.at-marketcat { min-height:28px; padding:3px 10px; border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; font-size:12px; cursor:pointer; }
			.at-marketcat:hover { background:var(--dsw-alias-interactive-bg-hover); }
			.at-marketcat[aria-pressed=true] { color:var(--dsw-alias-state-business-primary); border-color:currentColor; background:var(--dsw-alias-state-business-tertiary); font-weight:600; }
			.at-market-empty { padding:28px 12px; text-align:center; color:var(--dsw-alias-label-secondary); font-size:13px; }
			.at-marketgrid { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr)); gap:10px; }
			.at-talent { display:flex; flex-direction:column; gap:8px; min-width:0; padding:13px; border:1px solid var(--dsw-alias-border-l1); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-base); overflow-wrap:anywhere; }
			.at-talent:focus-within { border-color:var(--dsw-alias-state-business-primary); }
			.at-talenthead { display:flex; flex-wrap:wrap; align-items:center; gap:4px 6px; }
			.at-talentname { color:var(--dsw-alias-label-primary); font-size:14px; line-height:20px; font-weight:600; }
			.at-talentrole { color:var(--dsw-alias-label-secondary); font-size:12px; }
			.at-talentduty { display:inline-flex; align-items:center; gap:3px; padding:1px 6px; border-radius:var(--dsw-radius-xs); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); font-size:11px; line-height:16px; }
			.at-team-lead { color:var(--dsw-alias-state-business-primary); background:var(--dsw-alias-state-business-tertiary); }
			.at-talentdesc { color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.6; overflow-wrap:anywhere; }
			.at-talentfoot { display:flex; flex-direction:column; align-items:stretch; gap:8px; margin-top:auto; }
			.at-talentfoot .at-tcpick { justify-content:flex-end; margin-top:0; padding-top:9px; border-top:1px solid var(--dsw-alias-border-l1); }
			.at-talentfoot .at-btn-primary { margin-inline-start:auto; }
			.at-talentfoot .at-btn, .at-project-list .at-btn, .at-market .at-btn, .at-project-basics .at-btn { min-height:28px; padding:3px 9px; font-size:12px; }
			@container at-overlay (max-width: 30rem) {
				.at-new-project .at-split { gap:14px; }
				.at-project-basics { padding:10px; }
				.at-teamrow { grid-template-columns:24px minmax(0,1fr) auto; }
				.at-teamrow > .at-teamlead { grid-column:2; grid-row:3; }
				.at-teamrow > .at-btn { grid-column:3; }
				.at-market-line .at-marketsearch { flex-basis:100%; }
			}
			.at-modalmeta { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-modal .at-check { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
			.at-modal .at-check input { accent-color: var(--dsw-alias-state-business-primary); }
			.at-modalerror { color: var(--dsw-alias-state-error-primary); font-size: 11.5px; line-height: 16px; }
			.at-inlineadd { display: flex; align-items: center; gap: 6px; }
			.at-inlineadd input { flex:1; width:auto; }
			.at-modalactions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 2px; }
			.at-fieldrow .at-staticfield { min-width: 0; padding: 6px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
			.at-context { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
			.at-convertfoot { position: sticky; bottom: 0; padding-block: 8px; background: var(--dsw-alias-bg-layer-1); display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
			.at-skel { background: var(--dsw-alias-bg-skeleton); border-radius: var(--dsw-radius-sm); }
			.at-skel-line { height: 12px; margin-bottom: 8px; }
			.at-skel-title { height: 20px; width: 40%; margin: 4px 0 10px; }
			.at-skel-msg { height: 56px; margin-bottom: 12px; }
			.at-skel-card { height: 88px; margin-top: 12px; }
			.at-skel-agent { height: 40px; margin-bottom: 6px; }
			.at-skel-col { height: 120px; }
			.at-crash { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; color: var(--dsw-alias-state-error-primary); text-align: center; }
			.at-people { margin: 0 12px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); }
			.at-people-failed { border-color: var(--dsw-alias-state-error-primary); }
			.at-peoplesum { display: flex; align-items: center; gap: 8px; padding: 9px 10px; cursor: pointer; list-style: none; }
			.at-peoplesum::-webkit-details-marker { display: none; }
			.at-peoplename { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; }
			.at-people-role { color: var(--dsw-alias-label-tertiary); font-size: 11px; }
			.at-peoplebadges { margin-left: auto; color: var(--dsw-alias-label-caption); font-size: 11px; font-variant-numeric: tabular-nums; }
			.at-peopleprojects { display: flex; flex-direction: column; gap: 4px; padding: 0 10px 10px; }
			.at-peopleproject { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: 8px; padding: 6px 8px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); }
			.at-peopleprojectname { color: var(--dsw-alias-label-secondary); font-size: 12px; }
			.at-peoplestate { color: var(--dsw-alias-label-tertiary); font-size: 11px; }
			.at-peopletasks { margin-left: auto; color: var(--dsw-alias-label-caption); font-size: 11px; font-variant-numeric: tabular-nums; }
			.at-peoplefail { color: var(--dsw-alias-state-error-primary); font-size: 11px; }
			.at-onboard { margin-block-start:clamp(0px,4cqb,36px); padding:clamp(12px,3cqi,22px); border:1px solid var(--dsw-alias-border-l1); border-radius:var(--dsw-radius-md); background:var(--dsw-alias-bg-layer-1); }
			.at-onboardtitle { display:flex; align-items:center; gap:8px; margin:0 0 8px; color:var(--dsw-alias-label-primary); font-size:15px; font-weight:600; }
			.at-onboardtitle svg { color:var(--dsw-alias-state-business-primary); }
			.at-obstep { display:grid; grid-template-columns:22px minmax(0,1fr) auto; align-items:center; gap:8px 10px; min-height:50px; padding-block:9px; color:var(--dsw-alias-label-primary); font-size:13px; line-height:1.5; }
			.at-obstep + .at-obstep { border-top:1px solid var(--dsw-alias-border-l1); }
			@container at-center (min-width:48rem) {
				.at-onboard { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px 16px; }
				.at-onboardtitle { grid-column:1 / -1; }
				.at-obstep + .at-obstep { border-top:0; border-inline-start:1px solid var(--dsw-alias-border-l1); padding-inline-start:16px; }
			}
			.at-obstep.at-obdone { color:var(--dsw-alias-label-secondary); }
			.at-obmark { display:grid; place-items:center; width:22px; height:22px; border-radius:50%; background:var(--dsw-alias-state-business-tertiary); color:var(--dsw-alias-state-business-primary); font-size:12px; font-weight:600; }
			.at-obdone .at-obmark { background:var(--dsw-alias-state-success-tertiary); color:var(--dsw-alias-state-success-primary); }
			.at-oblabel { overflow-wrap:anywhere; }
			.at-obstep .at-btn { min-height:29px; max-inline-size:100%; white-space:normal; }
			@container at-center (max-width:28rem) or (min-width:48rem) {
				.at-obstep { grid-template-columns:22px minmax(0,1fr); align-content:start; }
				.at-obstep .at-btn { grid-column:2; justify-self:start; }
			}
			.at-peoplehead { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: 8px; margin: 0 12px 8px; }
			.at-aliasbox { margin: 0 12px 8px; border-bottom: 1px dashed var(--dsw-alias-border-l2); }
			.at-aliasrow { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 6px 0; }
			.at-aliasrow .at-decisioninput { flex: 1 1 120px; min-width: 90px; }
			.at-peoplecount { color: var(--dsw-alias-label-caption); font-size: 11px; margin-right: auto; }
			.at-permbadge { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-label); font-size: 10.5px; }
			.at-msg-highlight { border-left: 2px solid var(--dsw-alias-state-business-primary); padding-left: 10px; }
			.at-shortcuts { width: 100%; border-collapse: collapse; }
			.at-shortcuts td { padding: 4px 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
			.at-shortcuts kbd { display: inline-block; min-width: 34px; padding: 1px 6px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family); font-size: 11px; text-align: center; }
			.at-crashtitle { font-size: 14px; font-weight: 500; line-height: 22px; }
			.at-crashbody { max-width: 60ch; margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; }
			@container at-overlay (max-width: 36rem) {
				.at-modal:not(.at-project-simple) > .at-modaltitle { grid-column: 1 / -1; position: static; border: 0; padding-bottom: 0; }
				.at-modal:not(.at-project-simple) > .at-modalactions { grid-column: 1 / -1; grid-row: 2; padding: 6px 0; margin-top: -6px; gap: 6px; }
				.at-modal .at-addtabs button { padding-inline: 8px; }
				.at-modal .at-fieldrow { grid-template-columns: minmax(0,1fr); }
				.at-profile-tools .at-actsep { display: none; }
				.at-inlineadd { flex-wrap: wrap; }
				.at-inlineadd input { flex-basis: 9rem; }
				.at-teamrow { grid-template-columns: 24px minmax(0,1fr) auto; row-gap: 4px; }
				.at-teamrow .at-teamlead { grid-column: 2; }
				.at-teamrow + .at-teamrow { padding-top: 6px; border-top: 1px solid var(--dsw-alias-border-l1); }
				.at-teamrow > * { min-width: 0; }
			}
			@container at-center (max-width: 44rem) or (max-height: 34rem) {
				.at-workspacebar,.at-project-title .at-workspacepath { display:none; }
				.at-tab { padding-inline: clamp(4px, 2cqi, 10px); }
				.at-peoplehead { margin-inline: 0; }
				.at-peoplesum { flex-wrap: wrap; }
				.at-peopleproject { gap: 4px 8px; }
				.at-peopleprojectname { flex-basis: 100%; }
				.at-peoplegrid { margin-inline: 0; }
			}
			.at-composer .at-taskfields, .at-composer .at-attachrow { max-height: max(46px, 20cqb); overflow-y: auto; overscroll-behavior: contain; }
			.at-composer .at-taskfields textarea { flex: none; }
			.at-composer .at-box > textarea { max-height: max(42px, 52cqb - 90px); }
			.at-composer .at-box:is(.at-taskmode,:has(.at-attachrow)) > textarea { max-height: max(42px, 36cqb - 90px); }
			@container at-center (max-height: 30rem) {
				.at-chead { max-height: 36cqb; overflow: auto; overscroll-behavior: contain; }
				.at-taskstage .at-composer { padding-block: 4px 6px; }
				.at-composer .at-barrow { gap: 4px; }
				.at-composer #at-composer-keyboard-hint { display: none; }
				.at-tabbar { margin-top: 2px; }
				.at-tab { min-height: 28px; }
				.at-blueprint-process, .at-banner { max-height: 22cqb; overflow: auto; }
			}
			@container at-center (max-width: 759px) {
				.at-board-switch { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:4px; flex:none; margin-bottom:6px; }
				.at-board-switch button { display:flex; flex-wrap:wrap; gap:2px 4px; align-items:center; justify-content:center; min-height:32px; padding:4px; font:inherit; line-height:1.35; font-size:12px; background:var(--dsw-alias-bg-layer-1); border:1px solid var(--dsw-alias-border-l2); border-radius:var(--dsw-radius-sm); color:var(--dsw-alias-label-secondary); cursor:pointer; overflow-wrap:anywhere; }
				.at-board-switch button[aria-pressed=true] { color:var(--at-ink); background:var(--at-wash); border-color:currentColor; }
				.at-board { grid-template-columns:minmax(0,1fr); }
				.at-col:not([data-visible=true]) { display:none; }
			}
			@container at-center (max-width: 519px) {
				.at-quadrants { grid-template-columns: minmax(0, 1fr); }
			}
			@container at-wb (max-width: 1119px) {
				.at-grid { grid-template-columns: 200px minmax(0, 1fr); }
				.at-boardwrap { padding: 12px; }
				.at-board { gap: 8px; }
			}
			@container at-wb (max-width: 959px) {
				.at-grid { grid-template-columns: 200px minmax(0, 1fr); }
				.at-chead { padding: 10px 12px 0; }
				.at-stream { padding: 12px 12px 8px; }
				.at-notewrap { padding: 8px 12px 0; }
				.at-banner { margin: 8px 12px 0; }
				.at-composer { padding: 8px 12px 12px; }
				.at-situation { padding: 12px 12px 16px; }
			}
			@container at-wb (max-width: 719px) {
				.at-grid { grid-template-columns: minmax(0, 1fr); }
				.at-left { display: none; }
				.at-mobile { display: block; }
				.at-top { display:flex; }
				.at-agentmore, .at-agentname { min-height: 28px; }
				.at-quadrants { grid-template-columns: minmax(0, 1fr); }
			}
			@container at-detail (max-width: 420px) {
				.at-rh { flex-basis: 100%; }
				.at-rhead { flex-wrap: wrap; }
			}
			@media (pointer:coarse) {
				[data-at-control]:is(input,textarea,select):not([data-at-control=toggle]) { font-size:16px; }
			}
			@keyframes at-detail-enter { from { opacity:.45; transform:translateX(12px); } }
			@keyframes at-count-change { from { opacity:.35; transform:translateY(2px); } }
			@keyframes at-highlight { from { background:var(--dsw-alias-state-business-tertiary); } }
			@media (prefers-reduced-motion:no-preference) {
				.at-root :is(.at-agent,.at-prow,.at-card,.at-mapnode,.at-overview-tile,.at-tab,.at-btn,.at-navrow,.at-tasklink,.at-slices button,.at-recordnav button,.at-centertable tr), [data-at-control] {
					transition:background-color .15s ease,color .15s ease,border-color .15s ease,box-shadow .18s ease;
				}
				.at-root :is(button.at-overview-tile:enabled,.at-card-board,.at-mapnode):is(:hover,:focus-within) { box-shadow:0 3px 12px var(--dsw-alias-border-l1),inset 0 0 0 1px color-mix(in srgb,var(--at-ink) 34%,transparent); }
				.at-progress > span { transition:width .32s ease; }
				.at-capacity-ring circle { transition:stroke-dasharray .3s ease; }
				.at-right { animation:at-detail-enter .18s ease-out; }
				.at-memberview,.at-taskstage > [role=tabpanel],.at-tabcount,.at-slices button span,.at-historyitem[open] > p,.at-taskchecks[open] > div { animation:at-count-change .18s ease-out; }
				.at-statusjump,.at-replaysteps [aria-current=step],.at-historyitem[open] summary { animation:at-highlight .55s ease-out; }
			}
			@media (prefers-reduced-motion: reduce) {
				.at-session-board svg, .at-session-board[data-running]::after { animation: none; transition: none; }
				.at-session-board:hover svg, .at-session-board:focus-visible svg { transform: none; }
				.at-root *, .at-root *::before, .at-root *::after { transition-duration: .01ms !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; }
			}
		`;

		function Ico({ name, size = 14 }) {
			const common = {
				width: size,
				height: size,
				viewBox: '0 0 16 16',
				fill: 'none',
				stroke: 'currentColor',
				strokeWidth: 1.5,
				strokeLinecap: 'round',
				strokeLinejoin: 'round',
				'aria-hidden': 'true',
				focusable: 'false',
			};
			if (name === 'external') return h('svg',common,h('path',{d:'M9 2.5h4.5V7M13.5 2.5 7 9M6 3H3v10h10v-3'}));
			if (name === 'back') return h('svg', common, h('path', { d: 'M10 3 5 8l5 5' }));
			if (name === 'search') return h('svg', common, h('circle',{cx:6.75,cy:6.75,r:4.75}),h('path',{d:'m10.5 10.5 4 4'}));
			if (name === 'chat') return h('svg',common,h('path',{d:'M4 2.5h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7l-4 2.5v-2.8a2 2 0 0 1-1-1.7v-5a2 2 0 0 1 2-2ZM5 6h6M5 8.5h3'}));
			if (name === 'folder') return h('svg', common, h('path', { d: 'M1.5 4a1 1 0 0 1 1-1h4l1.5 2h5.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z' }));
			if (name === 'clock') return h('svg', common, h('circle', { cx:8, cy:8, r:6 }), h('path', { d:'M8 4.5V8l2.5 1.5' }));
			if (name === 'power') return h('svg', common, h('path', { d:'M8 1.5V8M4.5 3.5a6 6 0 1 0 7 0' }));
			if (name === 'archive') return h('svg', common, h('path', { d:'M1.5 2.5h13v3h-13ZM3 5.5v8h10v-8M6.5 8.5h3' }));
			if (name === 'help') return h('svg', common, h('circle', { cx:8, cy:8, r:6.5 }), h('path', { d:'M6 6a2 2 0 1 1 3 1.7Q8 8.3 8 9M8 11.5v.1' }));
			if (name === 'flow') return h('svg', common, h('path', { d:'M1.5 2h5v4h-5ZM9.5 10h5v4h-5ZM4 6v4a2 2 0 0 0 2 2h3.5M6.5 4H12v3' }));
			if (name === 'up') return h('svg', common, h('path', { d:'M8 13V3M3.5 7.5 8 3l4.5 4.5' }));
			if (name === 'inbox') return h('svg', common, h('path', { d: 'M2.5 9.5h3l1 1.5h3l1-1.5h3' }), h('path', { d: 'M2.5 9.5V4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v5' }));
			if (name === 'board') return h('svg', common, h('rect', { x: 2.5, y: 3.5, width: 11, height: 9, rx: 1.5 }), h('path', { d: 'M6 3.5v9M10 3.5v9' }));
			if (name === 'plus') return h('svg', common, h('path', { d: 'M8 3v10M3 8h10' }));
			if (name === 'minus') return h('svg', common, h('path', { d:'M3 8h10' }));
			if (name === 'fit') return h('svg', common, h('path', { d:'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4' }));
			if (name === 'locate') return h('svg', common, h('circle',{cx:8,cy:8,r:5}),h('path',{d:'M8 1v4m0 6v4M1 8h4m6 0h4'}));
			if (name === 'clip') return h('svg', common, h('path', { d: 'M10.5 5.5 6 10a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4L4 8a4.2 4.2 0 0 0 6 6l3.5-3.5' }));
			if (name === 'file') return h('svg', common, h('path', { d: 'M4 2.5h5l3 3v8H4Z' }), h('path', { d: 'M9 2.5v3h3' }));
			if (name === 'menu') return h('svg', common, h('path', { d: 'M3 4.5h10M3 8h10M3 11.5h10' }));
			if (name === 'bell') return h('svg', common, h('path', { d: 'M4.5 7a3.5 3.5 0 0 1 7 0v3l1 1.5h-9L4.5 10V7Z' }), h('path', { d: 'M6.5 13a1.5 1.5 0 0 0 3 0' }));
			if (name === 'bellOff') return h('svg', common, h('path', { d: 'M4.5 7a3.5 3.5 0 0 1 5.5-3' }), h('path', { d: 'M6.5 13a1.5 1.5 0 0 0 3 0' }), h('path', { d: 'M4.5 10l-1 1.5h9L11.5 10V8.5' }), h('path', { d: 'M3 3l10 10' }));
			if (name === 'convert') return h('svg', common, h('path', { d: 'M4 12 12 4M6.5 4H12v5.5' }));
			if (name === 'close') return h('svg', common, h('path', { d: 'M4 4l8 8M12 4l-8 8' }));
			if (name === 'reply') return h('svg', common, h('path', { d: 'M6 4 2.5 7.5 6 11' }), h('path', { d: 'M2.5 7.5h6a4 4 0 0 1 4 4v.5' }));
			if (name === 'block') return h('svg', common, h('circle', { cx: 8, cy: 8, r: 5.5 }), h('path', { d: 'M4.5 11.5l7-7' }));
			if (name === 'check') return h('svg', common, h('path', { d: 'M3 8.5l3 3 7-7' }));
			if (name === 'alert') return h('svg', common, h('path', { d: 'M8 2.5 14 13H2L8 2.5Z' }), h('path', { d: 'M8 6.5v3M8 11.5v.5' }));
			if (name === 'dot') return h('svg', common, h('circle', { cx: 8, cy: 8, r: 3.5, fill: 'currentColor', stroke: 'none' }));
			if (name === 'layers') return h('svg', common, h('path', { d: 'M8 2.5 14 6 8 9.5 2 6Z' }), h('path', { d: 'M2 9.5 8 13l6-3.5' }));
			if (name === 'chevron') return h('svg', common, h('path', { d: 'M6 3.5 10.5 8 6 12.5' }));
			if (name === 'down') return h('svg', common, h('path', { d: 'M8 3v10M3.5 8.5 8 13l4.5-4.5' }));
			if (name === 'sync') return h('svg', common, h('path', { d: 'M13 6.5A5 5 0 0 0 3.6 5' }), h('path', { d: 'M3.5 2.5V5H6' }), h('path', { d: 'M3 9.5A5 5 0 0 0 12.4 11' }), h('path', { d: 'M12.5 13.5V11H10' }));
			if (name === 'undo') return h('svg', common, h('path', { d: 'M5.5 3.5 2.5 6.5l3 3' }), h('path', { d: 'M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7' }));
			if (name === 'copy') return h('svg', common, h('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 }), h('path', { d: 'M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2' }));
			if (name === 'user') return h('svg', common, h('circle', { cx: 8, cy: 5.5, r: 2.8 }), h('path', { d: 'M2.5 13.5a5.5 5.5 0 0 1 11 0' }));
			if (name === 'userPlus') return h('svg', common, h('circle', { cx: 6.5, cy: 5.5, r: 2.6 }), h('path', { d: 'M1.5 13.5a5 5 0 0 1 10 0' }), h('path', { d: 'M12.5 4v4M10.5 6h4' }));
			if (name === 'users') return h('svg', common, h('circle', { cx: 6, cy: 5.5, r: 2.4 }), h('path', { d: 'M1.5 13.5a4.5 4.5 0 0 1 9 0' }), h('path', { d: 'M10 3.3a2.4 2.4 0 0 1 0 4.4M12 9.5a4.5 4.5 0 0 1 2.5 4' }));
			if (name === 'cloud') return h('svg', common, h('path', { d: 'M4.5 12.5h7a3 3 0 0 0 .4-6 4 4 0 0 0-7.7.9 2.6 2.6 0 0 0 .3 5.1Z' }));
			if (name === 'pen') return h('svg', common, h('path', { d: 'M10.5 3 13 5.5 6 12.5H3.5V10Z' }), h('path', { d: 'M9 4.5 11.5 7' }));
			if (name === 'spark') return h('svg', common, h('path', { d: 'M7 2.5 8.3 6.2 12 7.5 8.3 8.8 7 12.5 5.7 8.8 2 7.5 5.7 6.2Z' }), h('path', { d: 'M12.5 10.5v3M11 12h3' }));
			if (name === 'store') return h('svg', common, h('path', { d: 'M2.5 6 3.5 3h9l1 3' }), h('path', { d: 'M2.5 6a1.8 1.8 0 0 0 3.7 0 1.8 1.8 0 0 0 3.6 0 1.8 1.8 0 0 0 3.7 0' }), h('path', { d: 'M3.5 8v5.5h9V8' }));
			if (name === 'folderPlus') return h('svg', common, h('path', { d: 'M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z' }), h('path', { d: 'M8 7.5v3M6.5 9h3' }));
			if (name === 'loop') return h('svg', { width: 18, height: 18, viewBox: '0 0 32 32', fill: 'none', 'aria-hidden': 'true', focusable: 'false' }, h('rect', { x: 2.5, y: 5.5, width: 21, height: 21, rx: 6.5, stroke: 'currentColor', strokeWidth: 2.6 }), h('circle', { cx: 23.5, cy: 16, r: 4.8, fill: 'var(--dsw-alias-state-business-primary)' }));
			return null;
		}

		/** Icon + text (shared by buttons, titles, tags; icon is monochrome following text color). */
		function withIco(name, label, size = 13) {
			return [h(Ico, { key: 'i', name, size }), h('span', { key: 't' }, label)];
		}

		function StatusGlyph({ status }) {
			const common = { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' };
			if (status === 'done') return h('svg', common, h('path', { d: 'M2.5 6.2l2.3 2.3 4.7-4.7' }));
			if (status === 'cancelled') return h('svg', common, h('circle', { cx: 6, cy: 6, r: 4.2 }), h('path', { d: 'M3 9 9 3' }));
			if (status === 'pending') return h('svg', common, h('circle', { cx: 6, cy: 6, r: 4.2 }));
			if (status === 'pending_acceptance') return h('svg', common, h('circle', { cx: 6, cy: 6, r: 4.2, fill: 'currentColor', stroke: 'none' }));
			return h('svg', common, h('circle', { cx: 6, cy: 6, r: 4.2, fill: 'currentColor', stroke: 'none' }));
		}

		function StatusPill({ t, status, size, needsHumanQa }) {
			const meta = statusMeta(status);
			const label = t(needsHumanQa ? 'stHumanQa' : meta.label);
			return h('span', { className: cx('at-pill', 'at-tone-' + meta.tone, size === 'md' && 'at-pill-md'), 'aria-label': label, title: label },
				h(StatusGlyph, { status }),
				h('span', null, label));
		}

		/**
		 * Avatar: members/talent are drawn locally by the plugin by name (/ai-team/api/avatar.svg, parameters see lib/domain/avatar.js); Humans use initials.
		 * With only a name, find parameters from the current project member table (AVATAR_INDEX); if image loading fails fall back to initials.
		 */
		function Avatar({ name, human, avatar, seed, size = 24 }) {
			const [brokenUrl, setBrokenUrl] = React.useState('');
			const label = String(name ?? '?');
			const style = size === 24 ? undefined : { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.45) + 'px' };
			const known = human ? null : AVATAR_INDEX.get(label);
			const url = human ? '' : avatarUrl(seed ?? known?.seed ?? avatarSeed(label), avatar ?? known?.avatar ?? AVATAR_FALLBACK, size);
			if (human || url === brokenUrl) return h('span', { className: cx('at-avatar', human && 'at-avatar-human'), style, 'aria-hidden': 'true' }, label.slice(0, 1));
			return h('span', { className: 'at-avatar at-avatar-img', style, 'aria-hidden': 'true' },
				h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', onError: () => setBrokenUrl(url) }));
		}
		function MemberLink({t,name,avatar,human,size=18,label=name,className,onClick}) {
			return h('button',{type:'button',className:cx('at-tasklink at-memberlink',className),onClick,
				title:human ? name : tf(t,'memberDetail',{name})},
				h(Avatar,{name,avatar,human,size}),h('span',null,label));
		}

		/**
		 * Avatar parameter picker with live preview on the left. Gender and age are segmented buttons; race is a dropdown grouped by the library's GROUPS, art is a dropdown —
		 * values come from the currently loaded hash-avatar (/ai-team/api/avatar/meta); when a library-added value has no localized name, show the raw id.
		 * Shared by new talent, custom members, and member profiles.
		 */
		function AvatarPicker({ t, value, seed, onChange }) {
			const current = { ...AVATAR_PICK_DEFAULT, ...(value || {}) };
			const options = AVATAR_META.options;
			const set = (key, option) => onChange(avatarPickNext(current, key, option));
			const segmented = (key, label) => h('div', { key, className: 'at-avatarpickrow' },
				h('span', { className: 'at-panetitle' }, t(label)),
				h('div', { className: 'at-mode at-addtabs', role: 'group', 'aria-label': t(label) }, (key === 'gender' ? options.genders : options.ages).map((option) => h('button', {
					key: option,
					type: 'button',
					'aria-pressed': current[key] === option ? 'true' : 'false',
					onClick: () => set(key, option),
				}, avatarLabel(t, option)))));
			const groups = Object.entries(options.groups);
			return h('div', { className: 'at-avatarpick' },
				h(Avatar, { name: seed, seed, avatar: current, size: 72 }),
				h('div', { className: 'at-avatarpickrows' },
					segmented('gender', 'avatarGender'),
					segmented('age', 'avatarAge'),
					h('div', { className: 'at-avatarpickrow' },
						h('span', { className: 'at-panetitle' }, t('avatarRace')),
						selectControl({ className: 'at-avatarselect', 'aria-label': t('avatarRace'), value: current.race, onChange: (event) => set('race', event.target.value) },
							groups.length > 1
								? groups.map(([group, list]) => h('optgroup', { key: group, label: avatarLabel(t, group, 'avatar_group_') }, list.map((race) => h('option', { key: race, value: race }, avatarLabel(t, race)))))
								: options.races.map((race) => h('option', { key: race, value: race }, avatarLabel(t, race)))),
						options.arts.length > 1 ? h('span', { className: 'at-panetitle' }, t('avatarArt')) : null,
						options.arts.length > 1 ? selectControl({ className: 'at-avatarselect', 'aria-label': t('avatarArt'), value: current.art || options.arts[0], onChange: (event) => set('art', event.target.value) },
							options.arts.map((art) => h('option', { key: art, value: art }, avatarLabel(t, art, 'avatar_art_')))) : null),
					h('div', { className: 'at-modalmeta' }, t('avatarHint'))));
		}

		function FollowToggle({ t, taskNo: no, following, onToggle, compact }) {
			const label = following ? t('unfollow') : t('follow');
			return h('button', {
				className: cx('at-follow', following && 'at-follow-on', compact && 'at-follow-compact'),
				type: 'button',
				'aria-pressed': Boolean(following),
				'aria-label': label + ' #' + no,
				title: label,
				onClick: (event) => { event.stopPropagation(); onToggle(); },
				onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); },
			}, h(Ico, { name: following ? 'bell' : 'bellOff', size: 12 }), compact ? null : h('span', null, label));
		}

		function TaskCard({ t, card, tasks, variant, selected, following, onOpen, onToggleFollow, board }) {
			const meta = statusMeta(card.status);
			const no = taskNo(card);
			const blocked = isBlocked(card);
			const refs = dependencyRefs(card, tasks);
			const dependencies = refs.length ? t('dependsOn') + ' ' + refs.join(', ') : '';
			const fromDiscussion = Array.isArray(card.originRefs) && card.originRefs.length > 0;
			const owner = board?.agents.get(card.ownerId);
			const assignee = board?.agents.get(card.assigneeId);
			const same = owner && owner.id===assignee?.id;
			const ownerText = (same ? t('owner')+' / '+t('executor') : t('owner'))+' '+(owner?.name ?? card.owner ?? t('unassigned'));
			const execText = same ? '' : assignee || card.assignee ? t('executor')+' '+(assignee?.name ?? card.assignee) : owner || card.owner ? t('unassigned') : '';
			const identity = (agent, text, cls) => agent
				? h(MemberLink,{t,name:agent.name,size:16,label:text,className:cls,onClick:e=>board.onMember(agent,e)})
				: h('span', { className:cls }, text);
			const replyLabel = tf(t, 'replyCount', { n: card.replies ?? 0 });
			const time = fmtTime(card.updatedAt);
			const aria = [
				'Task #' + no,
				card.title,
				t(card.needsHumanQa ? 'stHumanQa' : meta.label),
				blocked ? t('blocked') : '',
				dependencies,
				ownerText,
				execText,
				replyLabel,
			].filter(Boolean).join(', ');
			const open = (event) => onOpen(card, event);
			const onKeyDown = (event) => {
				if (event.target !== event.currentTarget) return;
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					open(event);
					return;
				}
				if ((event.key === 'f' || event.key === 'F') && !event.ctrlKey && !event.metaKey && !event.altKey) {
					event.preventDefault();
					onToggleFollow(card);
				}
			};
			return h('div', {
				className: cx('at-card', 'at-card-' + variant, selected && 'at-sel'),
				role: board ? 'group' : 'button',
				tabIndex: board ? undefined : 0,
				'aria-label': aria,
				onClick: board ? e => { if (!e?.target?.closest?.('button')) open(e); } : open,
				onKeyDown: board ? undefined : onKeyDown,
			},
			h('div', { className: 'at-cardtop' },
				fromDiscussion ? h('span', { className: 'at-origin', title: t('fromDiscussion'), 'aria-hidden': 'true' }, h(Ico, { name: 'reply', size: 12 })) : null,
				h('span', { className: 'at-num' }, 'Task #' + no),
				h(StatusPill, { t, status: card.status, needsHumanQa: card.needsHumanQa }),
				card.irreversible ? h('span', { className: 'at-blocked', title: t('irreversibleBadge') }, t('irreversibleBadge')) : null,
				blocked ? h('span', { className: 'at-blocked' }, h(Ico, { name: 'block', size: 12 }), t('blocked')) : null,
				!board && dependencies ? h('span', { className: 'at-dep', title: dependencies }, dependencies) : null,
				h('span', { className: 'at-replies' }, board && card.replies > 0
					? h('button',{type:'button',className:'at-tasklink',onClick:open},replyLabel) : replyLabel, time ? ' · ' + time : ''),
			),
			board ? h('button', { className: 'at-ct',type:'button', title: card.title, onClick:open, onKeyDown }, card.title)
				: h('div', { className: 'at-ct', title: card.title }, card.title),
			board && dependencies ? h(TaskLinks,{t,task:card,byId:board.byId,onOpen}) : null,
			variant === 'rich' && card.summary ? h('div', { className: 'at-cs' }, card.summary) : null,
			h('div', { className: 'at-cm' },
				identity(owner, ownerText, 'at-owner'),
				execText ? h('span', { className: 'at-sep', 'aria-hidden': 'true' }, '·') : null,
				!execText ? null : !board && card.assignee ? h('span', {className:'at-exec'}, h('span',{className:'at-miniavatar','aria-hidden':'true'},String(card.assignee).slice(0,1)),execText)
					: identity(assignee, execText, 'at-exec'),
				board && card.evidenceCount > 0 ? h('button', { type:'button', className:'at-tasklink', onClick:e=>board.onEvidence(card, e) },
					tf(t,'overviewEvidenceCount',{n:card.evidenceCount})) : null,
				h(FollowToggle, { t, taskNo: no, following, onToggle: () => onToggleFollow(card), compact: variant === 'compact' }),
			));
		}

		function TaskGroup({ t, cards, tasks, selected, follows, onOpen, onToggleFollow }) {
			const [open, setOpen] = React.useState(false);
			if (!cards.length) return null;
			const first = cards[0];
			const rest = cards.slice(1);
			const counts = {};
			cards.forEach((card) => { counts[card.status] = (counts[card.status] ?? 0) + 1; });
			const parts = ['in_progress', 'pending_acceptance', 'pending', 'done']
				.filter((status) => counts[status])
				.map((status) => t(statusMeta(status).label) + ' ' + counts[status]);
			const blockedCount = cards.filter(isBlocked).length;
			const groupLabel = tf(t, 'groupCreated', { n: cards.length });
			const renderCard = (card) => h(TaskCard, {
				key: card.id,
				t,
				card,
				tasks,
				variant: 'rich',
				selected: selected === card.id,
				following: follows(card),
				onOpen,
				onToggleFollow,
			});
			return h('div', { className: 'at-group', role: 'group', 'aria-label': groupLabel },
				h('div', { className: 'at-grouphead' },
					h('span', { className: 'at-groupicon', 'aria-hidden': 'true' }, h(Ico, { name: 'layers' })),
					h('span', { className: 'at-grouptitle' }, groupLabel),
					h('span', { className: 'at-groupsummary' }, parts.join(' · ') + (blockedCount ? ' · ' + tf(t, 'groupBlocked', { n: blockedCount }) : '')),
				),
				renderCard(first),
				!open && rest.length ? h('button', { className: 'at-groupmore', type: 'button', 'aria-expanded': false, onClick: () => setOpen(true) },
					h('span', { className: 'at-morelabel' }, tf(t, 'groupMore', { n: rest.length })),
					h('span', { className: 'at-morelist' }, rest.slice(0, 3).map((card) => '#' + taskNo(card) + ' ' + firstSentence(card.title)).join(' · '))) : null,
				open ? rest.map(renderCard) : null,
				open && rest.length ? h('button', { className: 'at-groupmore', type: 'button', 'aria-expanded': true, onClick: () => setOpen(false) },
					h('span', { className: 'at-morelabel' }, tf(t, 'groupLess', { n: rest.length }))) : null,
			);
		}

		// All conversation surfaces pass the stored source to the host renderer.
		function MessageBody({ t, text, className }) {
			const copyLabel = t('markdownCopy');
			const copiedLabel = t('markdownCopied');
			const footnotes = t('markdownFootnotes');
			const labels = React.useMemo(() => ({ code: { copyLabel, copiedLabel }, footnotes }), [copyLabel, copiedLabel, footnotes]);
			if (!text) return null;
			return h('div', { className: cx('at-message-body', !MarkdownText && 'at-message-body-plain', className) },
				MarkdownText ? h(MarkdownText, { text, labels, variant: 'compact' }) : text);
		}

		function StreamMessage({ t, item, data, tasks, selected, follows, highlight, onOpenProfile, onChat, onOpen, onToggleFollow, onWorkspace }) {
			const author = item.author ?? {};
			// Structured decision: kind is the authoritative field; display-name fallback only for legacy ledger streams.
			const human = author.kind === 'human' || (author.kind === undefined && agentFor(data, author.name) === null && author.name === t('you'));
			const agent = agentFor(data, author.name);
			const cards = (item.taskIds ?? []).map((id) => tasks.find((task) => task.id === id)).filter(Boolean);
			return h('article', { className: cx('at-msg', human && 'at-msg-human', highlight && 'at-msg-highlight') },
				h(Avatar, { name: author.name ?? (human ? t('you') : '?'), human }),
				h('div', { className: 'at-msgb' },
					h('div', { className: 'at-msgh' },
						// The message author name opens the member profile; the adjacent "Direct chat" opens the session.
						agent ? h('button', { className: 'at-agentname', type: 'button', onClick: () => onOpenProfile(agent), title: agent.name }, author.name ?? '—')
							: h('b', null, author.name ?? '—'),
						agent ? h('span', { className: 'at-role' }, agent.role) : null,
						h('time', { dateTime: iso(item.at) }, fmtTime(item.at)),
						human && item.delivery ? h('span', { role: 'status' }, t('delivery_' + item.delivery)) : null,
						human && item.delivery === 'workspace' ? h('button', { className: 'at-workspacebtn', type: 'button', onClick: onWorkspace }, t('workspaceChoose')) : null,
						// Member conversation opens inside the workspace, preserving the main stream's reading position.
						agent && onChat ? h('button', { className: 'at-workspacebtn', type: 'button', title: t('routingHint'), onClick: () => onChat(agent) }, t('agentChat')) : null,
					),
					h(MessageBody, { t, className: 'at-msgt', text: item.body }),
					Array.isArray(item.attachments) && item.attachments.length > 0 ? h(MessageAttachments, { item }) : null,
					cards.length ? h(TaskGroup, { t, cards, tasks, selected, follows, onOpen, onToggleFollow }) : null,
				));
		}

		/** #65: images (thumbnail; click to view original) and files (click to download) in main-stream messages; read back by ledger seq + index. */
		function MessageAttachments({ item }) {
			const src = (index) => '/ai-team/api/attachments/content?' + new URLSearchParams({ project: item.projectId ?? '', seq: String(item.seq), index: String(index) }).toString();
			return h('div', { className: 'at-msgfiles' }, item.attachments.map((block, index) => block.type === 'image'
				? h('a', { key: index, className: 'at-msgimg', href: src(index), target: '_blank', rel: 'noopener', title: block.attachment?.name ?? '' },
					h('img', { src: src(index), alt: block.attachment?.name ?? '', loading: 'lazy', width: block.attachment?.width, height: block.attachment?.height }))
				: h('a', { key: index, className: 'at-msgfile', href: src(index), download: block.attachment?.name ?? 'file' },
					h(Ico, { name: 'file' }),
					h('span', { className: 'at-attachname' }, block.attachment?.name ?? 'file'),
					h('span', { className: 'at-attachsize' }, fmtBytes(block.attachment?.bytes)))));
		}

		function ToastStack({ t, toasts, onClose }) {
			if (toasts.length === 0) return null;
			return h('div', { className: 'at-toaststack', role: 'status', 'aria-live': 'polite' },
				toasts.map((toast) => h(ToastRow, { key: toast.id, toast, t, onClose })));
		}

		/** One toast row owning its own expiry timer (cleared on unmount). */
		function ToastRow({ t, toast, onClose }) {
			React.useEffect(() => {
				const timer = setTimeout(() => onClose(toast.id), 7000);
				return () => clearTimeout(timer);
			}, []);
			return h('div', { className: 'at-toast' },
				h('span', { className: 'at-toasticon', 'aria-hidden': 'true' }, h(Ico, { name: 'inbox', size: 13 })),
				h('span', { className: 'at-toasttext' }, toast.text),
				h('button', { className: 'at-toastclose', type: 'button', 'aria-label': t('notifyClose'), onClick: () => onClose(toast.id) }, '×'));
		}

		// Forms must stay inside the workbench container; keyboard, focus return, and stacked dialogs are all handled by DSH.
		function ModalBack({ onClose, busy = false, children }) {
			const layer = React.useRef(null);
			useModalLayer(layer, true, () => { if (!busy) onClose(); });
			return h('div', { className: 'at-modalback', ref: layer, tabIndex:-1 }, children);
		}

		function WorkspaceDirectoryBrowser({ t, service, initialPath, onPick, onClose }) {
			const [request, setRequest] = React.useState({ path: initialPath });
			const [listing, setListing] = React.useState(null);
			const [error, setError] = React.useState('');
			const [loading, setLoading] = React.useState(true);
			const [folderName, setFolderName] = React.useState(null);
			const [folderError, setFolderError] = React.useState('');
			const [creating, setCreating] = React.useState(false);
			const closeButton = React.useRef(null);
			const pendingFolder = React.useRef(null);
			React.useEffect(() => {
				const previous = document.activeElement;
				closeButton.current?.focus({ preventScroll: true });
				return () => {
					pendingFolder.current = null;
					previous?.focus?.({ preventScroll: true });
				};
			}, []);
			React.useEffect(() => {
				const controller = new AbortController();
				const { signal } = controller;
				const load = async () => {
					try {
						const result = await service.listDirectory(request.path, signal);
						if (!signal.aborted) setListing(result);
					} catch (cause) {
						if (!signal.aborted) setError(cause?.message ?? String(cause));
					} finally {
						if (!signal.aborted) setLoading(false);
					}
				};
				void load();
				return () => controller.abort();
			}, [request, service]);
			const browse = (path) => {
				setLoading(true);
				setError('');
				setFolderName(null);
				setFolderError('');
				setRequest({ path });
			};
			const canCreate = typeof service.createDirectory === 'function' && Boolean(listing?.path) && !loading && !error;
			const busy = loading || creating;
			const close = () => { if (!pendingFolder.current) onClose(); };
			const cancelFolder = () => {
				setFolderName(null);
				setFolderError('');
			};
			async function createFolder(event) {
				event.preventDefault();
				const name = folderName?.trim();
				if (!canCreate || !name || pendingFolder.current) return;
				const pending = {};
				pendingFolder.current = pending;
				setCreating(true);
				setFolderError('');
				try {
					const path = await service.createDirectory(listing.path, name);
					if (pendingFolder.current === pending) onPick(path);
				} catch (cause) {
					if (pendingFolder.current === pending) setFolderError(cause?.message ?? String(cause));
				} finally {
					if (pendingFolder.current === pending) {
						pendingFolder.current = null;
						setCreating(false);
					}
				}
			}
			const parentPath = listing?.crumbs?.at(-2)?.path;
			return h(ModalBack, { onClose: close },
				h('div', { className: 'at-modal at-directory-picker', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('workspaceBrowseTitle') },
					h('h2', { className: 'at-modaltitle' }, t('workspaceBrowseTitle')),
					h('div', { className: 'at-modalactions' },
						h('button', { ref: closeButton, className: 'at-btn', type: 'button', disabled: creating, onClick: close }, t('cancel')),
						h('button', { className: 'at-btn at-btn-primary', type: 'button', disabled: busy || !listing?.path || Boolean(error), onClick: () => onPick(listing.path) }, t('workspaceBrowseChoose'))),
					h('div', { className: 'at-directory-nav' },
						h('button', { className: 'at-btn', type: 'button', disabled: busy, onClick: () => browse(undefined) }, t('workspaceBrowseHome')),
						h('button', { className: 'at-btn', type: 'button', disabled: busy || !parentPath, onClick: () => browse(parentPath) }, t('workspaceBrowseParent')),
						canCreate && folderName === null ? h('button', { className: 'at-btn', type: 'button', onClick: () => setFolderName('') }, t('workspaceNewFolder')) : null),
					listing?.path ? h('div', { className: 'at-modalmeta at-directory-path' }, listing.path) : null,
					loading ? h('div', { className: 'at-modalmeta', role: 'status' }, t('loading')) : null,
					error ? h('div', { className: 'at-modalerror at-directory-path', role: 'alert' }, tf(t, 'workspaceBrowseError', { message: error })) : null,
					canCreate && folderName !== null ? h('form', { className: 'at-field', onSubmit: createFolder, 'aria-busy': creating },
						h('label', { className: 'at-field' }, t('workspaceFolderName'),
							inputControl({ autoFocus: true, value: folderName, disabled: creating, onChange: (event) => setFolderName(event.target.value) })),
						folderError ? h('div', { className: 'at-modalerror at-directory-path', role: 'alert' }, tf(t, 'workspaceCreateFolderError', { message: folderError })) : null,
						h('div', { className: 'at-modalactions' },
							h('button', { className: 'at-btn', type: 'button', disabled: creating, onClick: cancelFolder }, t('workspaceCancelFolder')),
							h('button', { className: 'at-btn at-btn-primary', type: 'submit', disabled: creating || !folderName.trim() }, t('workspaceCreateFolder')))) : null,
					h('div', { className: 'at-directory-list', 'aria-busy': loading },
						(listing?.entries ?? []).map(({ name, path }) =>
							h('button', { className: 'at-btn', key: path, title: name, type: 'button', disabled: busy, onClick: () => browse(path) }, name))),
					!loading && !error && listing?.entries?.length === 0 ? h('p', { className: 'at-modalmeta' }, t('workspaceBrowseEmpty')) : null,
					listing?.truncated ? h('p', { className: 'at-modalmeta' }, t('workspaceBrowseTruncated')) : null));
		}

		const emptyBlueprintOpportunity = () => ({ kind: '', work: '', minutes: '', perWeek: '' });
		const emptyBlueprintIntake = () => ({ business: '', humanWork: '', weeklyHours: '', opportunities: [emptyBlueprintOpportunity()] });

		function BlueprintIntake({ t, intake, onChange, useCases }) {
			const field = (label, value, update, options = {}) => h('label', { className: 'at-field' },
				h('span', null, t(label)), inputControl({ ...options, value, required: true, onChange: (event) => update(event.target.value) }));
			const set = (key, value) => onChange({ ...intake, [key]: value });
			const updateOpportunity = (index, key, value) => set('opportunities', intake.opportunities.map((item, i) => i === index ? { ...item, [key]: value } : item));
			return h('div', { className: 'at-blueprint-fields' },
				field('blueprintBusiness', intake.business, (value) => set('business', value), { maxLength: 240 }),
				field('blueprintHumanWork', intake.humanWork, (value) => set('humanWork', value), { maxLength: 240 }),
				field('blueprintHours', intake.weeklyHours, (value) => set('weeklyHours', value), { type: 'number', min: 0.1, max: 168, step: 'any' }),
				intake.opportunities.map((item, index) => h('fieldset', { key: index, className: 'at-pane' },
					h('legend', null, t(index === 0 ? 'blueprintWork' : 'blueprintAddOption')),
					h('label', { className: 'at-field' }, h('span', null, t('blueprintKind')),
						selectControl({ required: true, value: item.kind, onChange: (event) => updateOpportunity(index, 'kind', event.target.value) },
							h('option', { value: '' }, t('blueprintKind')),
							useCases.map((entry) => h('option', {
								key: entry.id, value: entry.id,
								disabled: intake.opportunities.some((other, i) => i !== index && other.kind === entry.id),
							}, entry.name)))),
					field('blueprintWork', item.work, (value) => updateOpportunity(index, 'work', value), { maxLength: 160 }),
					h('div', { className: 'at-fieldrow' },
						field('blueprintManual', item.minutes, (value) => updateOpportunity(index, 'minutes', value), { type: 'number', min: 0.1, step: 'any' }),
						field('blueprintFrequency', item.perWeek, (value) => updateOpportunity(index, 'perWeek', value), { type: 'number', min: 0.01, step: 'any' })),
				index > 0 ? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => set('opportunities', intake.opportunities.filter((_, i) => i !== index)) }, t('blueprintRemoveOption')) : null)),
				intake.opportunities.length < useCases.length ? h('button', {
					className: 'at-btn', type: 'button', onClick: () => set('opportunities', [...intake.opportunities, emptyBlueprintOpportunity()]),
				}, t('blueprintAddOption')) : null);
		}

		// A request stays attached to its stream event while the lead creates cards asynchronously.
		const quickLimits={count:10,size:50}; // Same caps as normalizeAttachments and the upload route.
		const isNewRequest=text=>/^(?:new task|new assignment)\s*[:]/i.test(text);
		const requestKey=prefix=>prefix+'-'+(globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
		function QuickDispatch({t,project,owner,tasks,stream,draft,blocked,update,onSend,onClose,onAttach,onRemove,onTrace,onTask,onOwner,onManual}) {
			const [busy,setBusy]=React.useState(false);
			const [error,setError]=React.useState('');
			const sending=React.useRef(false);
			const {text='',files=[],receipt}=draft ?? {};
			const replies=receipt ? stream.filter(item=>item.parentEventId===receipt.id) : [];
			const replyIds=new Set(replies.flatMap(item=>item.taskIds ?? []));
			const linked=receipt ? tasks.filter(task=>task.originRefs?.includes(receipt.id) || replyIds.has(task.id)) : [];
			const trace=receipt && (stream.find(item=>item.id===receipt.id) ?? replies.at(-1));
			const limits=tf(t,'quickLimit',quickLimits);
			const updateFiles=change=>update(prev=>({files:change(prev.files ?? []),correlationId:null}));
			const attach=items=>{
				if (sending.current) return;
				if (files.length+items.length>quickLimits.count || items.some(item=>item.size>quickLimits.size*1024*1024)) {
					const rejected={id:'att-limit',status:'error',name:t('quickRejected'),error:limits};
					updateFiles(list=>[...list.filter(item=>item.id!==rejected.id),rejected]);
					setError(limits);
					return;
				}
				setError('');
				onAttach(items,updateFiles);
			};
			async function submit() {
				if (sending.current || blocked || !text.trim() || files.some(file=>file.status!=='ready')) return;
				sending.current=true;
				setBusy(true);
				setError('');
				// Allow the same assignment to be retried verbatim when the HTTP receipt is lost. Change the key only after editing, adding/removing attachments, or receiving a receipt.
				const correlationId=draft.correlationId ?? requestKey('quick');
				update(()=>({correlationId}));
				try {
					const event=await onSend(text.trim(),files,correlationId);
					update(()=>({text:'',files:[],correlationId:null,receipt:{id:event.id,seq:event.seq,title:text.trim()}}));
				} catch (err) {
					setError(tf(t,'sendFailed',{message:err.message}));
				} finally {
					sending.current=false;
					setBusy(false);
				}
			}
			function leave(action) {
				if (sending.current) return;
				onClose();
				action?.();
			}
			return h(Modal,{open:true,title:t('quickTask'),closeLabel:t('close'),onClose:()=>leave(),
				className:'at-workbench-dialog at-quick-dialog',contentClassName:'at-dialog-content'},
				h('div',{className:'at-quick-content'},
				h('div',{className:'at-quick-intro'},h('b',null,project.name),
					owner?h('button',{type:'button',className:'at-tasklink at-quick-owner',title:t('memberProfileTitle'),onClick:()=>leave(onOwner)},
						h(Avatar,{name:owner.name,avatar:owner.avatar,size:20}),owner.name):null,t('quickHelp')),
				blocked ? h('div',{className:'at-quick-more',role:'status'},t(blocked.reason),
					blocked.action ? h('button',{type:'button',className:'at-tasklink',onClick:()=>leave(blocked.action)},t(blocked.label)) : null) : null,
				h(Composer,{t,mode:'quick',draft:text,disabled:busy,blocked:!!blocked,attachments:files,
					onDraft:value=>{update(()=>({text:value,correlationId:null}));setError('');},onSend:submit,onAttach:attach,
					onRemoveAttachment:id=>{onRemove(id,updateFiles);setError('');}}),
				error || files.some(file=>file.status==='error') ? h('div',{role:'alert'},error || t('quickFailed')) : null,
				h('div',{className:'at-quick-more'},
					onManual && (!blocked || blocked.reason==='quickPlanBusy') && !files.length ? h('button',{className:'at-tasklink',type:'button',disabled:busy,
						title:t('quickManualHint'),onClick:()=>leave(()=>onManual(text))},t('quickManual')) : null,
					h('span',{role:'status'},files.some(file=>file.status==='uploading') ? t('attachUploading') : limits)),
				receipt ? h('div',{className:'at-quick-receipt',role:'status',key:receipt.id},
					h('strong',null,t('quickSent')),h('span',{title:receipt.title},firstSentence(receipt.title)),
					!linked.length && !replies.length ? t(trace?.delivery && trace.delivery!=='delivered'?'delivery_'+trace.delivery:'quickWaiting') : null,
					linked.map(task=>h('button',{type:'button',key:task.id,className:'at-tasklink',onClick:()=>leave(()=>onTask(task.id))},
						'#'+taskNo(task)+' '+task.title+' · '+t(statusMeta(task.status).label))),
					trace ? h('button',{className:'at-tasklink',type:'button',onClick:()=>leave(()=>onTrace(trace.id))},t('quickTrack')) : null) : null));
		}

		const isConcurrency = stats => Number.isSafeInteger(stats?.running) && stats.running >= 0 && Array.isArray(stats.queue);

		// The native settings form owns persistence, permissions and revision checks.
		function ConcurrencySetting({ctx,t,hostLimit}) {
			const [form]=React.useState(()=>{
				try { return ctx?.get?.('configForms')?.get?.('ai-team'); } catch { return null; }
			});
			const [draft,setDraft]=React.useState(null);
			const [status,setStatus]=React.useState('');
			const [,refresh]=React.useState(0);
			React.useEffect(()=>form?.subscribe?.(()=>refresh(n=>n+1)),[form]);
			const state=form?.getSnapshot?.();
			const current=state?.value?.maxConcurrentAgents;
			if (!state?.writable || !Number.isSafeInteger(current) || typeof form.mutate!=='function') return null;
			const value=draft?.value ?? current;
			const follow=value===0, busy=status==='saving';
			const edit=value=>{ setDraft({value,revision:state.revision}); setStatus(''); };
			const valid=follow || (Number.isSafeInteger(Number(value)) && Number(value)>0);
			async function save(event) {
				event.preventDefault();
				if (!valid || busy || !draft || Number(value)===current) return;
				setStatus('saving');
				try {
					const ok=await form.mutate([{op:'set',path:['maxConcurrentAgents'],value:Number(value)}],draft.revision);
					setStatus(ok?'slotsSaved':'slotsFailed');
				} catch { setStatus('slotsFailed'); }
				setDraft(null);
			}
			return h('form',{className:'at-limitform','aria-label':t('slotsConfigured'),onSubmit:save},
				h('div',{className:'at-mode',role:'group','aria-label':t('slotsConfigured')},
					h('button',{type:'button',disabled:busy,'aria-pressed':follow,onClick:()=>edit(0)},t('slotsFollow')),
					h('button',{type:'button',disabled:busy,'aria-pressed':!follow,onClick:()=>{if(follow) edit(current || hostLimit || 1);}},t('slotsManual'))),
				!follow ? inputControl({type:'number',min:1,max:Number.MAX_SAFE_INTEGER,step:1,required:true,value,disabled:busy,
					'aria-label':t('slotsManual'),onChange:e=>edit(e.target.value)}) : null,
				h('button',{type:'submit',className:'at-btn at-btn-primary',disabled:busy || !valid || Number(value)===current},t('slotsApply')),
				h('small',null,t('slotsHelp'),hostLimit && Number(value)>hostLimit ? ' '+tf(t,'slotsExcess',{n:hostLimit}):null),
				status && !busy ? h('small',{role:status==='slotsFailed'?'alert':'status'},t(status)):null);
		}

		function Concurrency({t,ctx,projectId,feed,agents,tasks,onMember,onTask,onReview,onAddQa}) {
			const [openFor,setOpenFor] = React.useState(null);
			const [join,setJoin] = React.useState(null);
			const joining = React.useRef(null);
			const trigger = React.useRef(null);
			const [,refresh] = React.useState(0);
			// Redraw counts and queue separately, avoiding reloading the whole board every time a slot is freed.
			React.useLayoutEffect(()=>{
				const channel = feed.current;
				channel.notify = () => refresh(n=>n+1);
				return () => { channel.notify = null; };
			},[feed]);
			const {latest} = feed.current;
			if (latest?.projectId !== projectId || !isConcurrency(latest.stats)) return null;
			const {running,limit,available,queue,hostLimit,configuredLimit,source,paused} = latest.stats;
			const count = n => Number.isSafeInteger(n) && n >= 0 ? n : t('slotsUnknown');
			const rows = new Map();
			const reasons = {capacity:'slotsCapacity',inbox:'slotsInbox','stale-tree':'slotsTree',starting:'slotsStarting'};
			for (const item of queue) {
				if (typeof item?.memberId !== 'string' || !item.memberId) continue;
				if (!rows.has(item.memberId)) rows.set(item.memberId,{why:new Set(),ids:new Set()});
				const row = rows.get(item.memberId);
				row.why.add(t(Object.hasOwn(reasons,item.reason) ? reasons[item.reason] : 'slotsQueued'));
				if (typeof item.taskId === 'string' && item.taskId) row.ids.add(item.taskId);
			}
			const active = running + '/' + count(limit);
			const metrics = [['slotsRunning',active],['slotsAvailable',count(available)],['slotsQueued',rows.size],
				['slotsHost',count(hostLimit)],['slotsConfigured',configuredLimit == null ? t('slotsFollow') : count(configuredLimit)],['slotsLimit',count(limit)]];
			const detail = t(source==='host-live'?'slotsLive':source==='host'?'slotsRecorded':'slotsDefault');
			const waiting = tasks.filter(task=>reviewBucket(task)==='reviewWaiting').length;
			const summary = [t('slotsTitle'),...metrics.map(([key,value])=>t(key)+' '+value),detail,
				waiting>0 && t('reviewWaiting')+' '+waiting,paused && t('statePaused')].filter(Boolean).join(' · ');
			const close = () => setOpenFor(null);
			const open = openFor === projectId;
			const pending = open ? tasks.filter(task=>task.status==='pending_acceptance') : [];
			const counts = ['reviewAssigned','reviewWaiting','stHumanQa'].map(key=>[key,pending.filter(task=>reviewBucket(task)===key).length]);
			const reviewers = new Set(pending.map(task=>task.reviewTargetId).filter(Boolean)).size;
			const status = join?.projectId===projectId ? join : null;
			// The receipt may arrive after a roster refresh or be lost. In the same round the dialog retries only the first candidate.
			const joined = status && (status.added || agents.some(member=>member.id===status.candidate.id
				&& member.name===status.candidate.name && member.duty==='qa' && member.status!=='retired'));
			const candidate = pending.some(waitingForQa) && !joined ? status?.candidate ?? nextQa(agents) : null;
			async function addQa() {
				if (!candidate || joining.current) return;
				joining.current = candidate.id;
				setJoin({projectId,candidate,saving:true});
				try {
					await onAddQa(candidate);
					setJoin({projectId,candidate,added:true});
				} catch (error) {
					setJoin({projectId,candidate,error:error?.message ?? String(error)});
				} finally { joining.current=null; }
			}
			const drill = (fn,value) => { close(); fn(value,{currentTarget:trigger.current}); };
			return h(React.Fragment,null,
				h('button',{type:'button',className:'at-concurrency',ref:trigger,title:summary,'aria-label':summary,
					'aria-haspopup':'dialog','aria-expanded':open,'data-running':running,'data-limit':limit ?? 'unknown',
					'data-available':available ?? 'unknown','data-queued':rows.size,onClick:()=>{if (!joining.current) setJoin(null); setOpenFor(projectId);}},
					limit > 0 ? h('svg',{className:'at-capacity-ring','aria-hidden':true,width:16,height:16,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor',strokeWidth:2.5},
						h('circle',{cx:8,cy:8,r:6}),h('circle',{cx:8,cy:8,r:6,pathLength:100,strokeDasharray:Math.min(100,100*running/limit)+' 100'})) : null,
					h('strong',null,t('slotsRunning')+' '+active),h('span',null,t('slotsAvailable')+' '+count(available)),
					h('span',{className:'at-concurrency-queue'},t('slotsQueued')+' '+rows.size),
					waiting>0 ? h('span',{className:'at-concurrency-wait'},t('reviewWaiting')+' '+waiting) : null,
					h(Ico,{name:'chevron',size:13})),
				open ? h(Modal,{open,onClose:close,title:t('slotsTitle'),closeLabel:t('close'),
					className:'at-workbench-dialog at-concurrency-dialog',contentClassName:'at-dialog-content'},
					h('dl',{className:'at-concurrency-grid'},metrics.map(([key,value])=>h('div',{key},h('dt',null,t(key==='slotsQueued'?'slotsMemberQueue':key)),h('dd',null,value)))),
					h('p',{className:'at-action-hint'},detail,paused ? ' · '+t('statePaused') : null),
					pending.length || status ? h('section',{className:'at-review-load','aria-label':t('reviewLoad'),
						'data-reviewers':reviewers,'data-assigned':counts[0][1],'data-waiting':counts[1][1]},
						h('div',null,h('strong',null,t('reviewLoad')+' '+pending.length),h('span',null,tf(t,'reviewPeople',{n:reviewers})),
							counts.map(([key,n])=>n ? h('button',{key,type:'button',className:'at-tasklink','data-review':key,
								onClick:()=>drill(onReview,{review:key,label:t('reviewLoad')+' · '+t(key)})},t(key)+' '+n)
								: key!=='stHumanQa' ? h('span',{key},t(key)+' 0') : null)),
						joined ? h('span',{role:'status'},tf(t,'reviewJoined',status.candidate)) : null,
						candidate ? h(React.Fragment,null,
							h('small',{id:'at-review-hint'},tf(t,'reviewHint',candidate)),
							h('button',{type:'button',className:'at-btn at-btn-primary at-add-qa','aria-describedby':'at-review-hint',
								disabled:!!join?.saving,onClick:addQa},withIco('userPlus',t(status?.saving?'saving':'reviewAdd')))) : null,
						status?.error && !joined ? h('span',{role:'alert'},status.error) : null) : null,
					h(ConcurrencySetting,{ctx,t,hostLimit}),
					rows.size ? Array.from(rows,([id,{why,ids}])=>{
						const member = agents.find(a=>a.id===id);
						return h('div',{key:id,className:'at-concurrency-row','data-member':id},
							member ? h(MemberLink,{t,name:member.name,avatar:member.avatar,size:24,className:'at-concurrency-member',
								onClick:()=>drill(onMember,member)}) : id,
							h('span',null,[...why].join(' · ')),
							Array.from(ids,taskId=>{
								const task = tasks.find(card=>card.id===taskId);
								return task ? h('button',{key:taskId,type:'button',className:'at-tasklink at-concurrency-task',onClick:()=>drill(onTask,taskId)},
									'#'+taskNo(task)+' '+task.title) : h('span',{key:taskId},taskId);
							}));
					}) : h('p',null,t('slotsEmpty'))) : null);
		}

		function WorkspaceTabs({t,team=false,active,onSelect,count}) {
			const tabs = team ? TEAM_TABS : PROJECT_TABS;
			const keyDown = event=>{
				const index = tabs.findIndex(([id])=>id===active);
				const next = {Home:0,End:tabs.length-1,ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length}[event.key];
				if (!Number.isInteger(next)) return;
				event.preventDefault();
				onSelect(tabs[next][0]);
				event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
			};
			return h('div',{className:team?'at-tabs at-team-tabs':'at-tabs',role:'tablist',
				'aria-label':t(team?'teamManagement':'tabsAria'),onKeyDown:keyDown},
				tabs.map(([id,label,icon])=>h('button',{key:id,type:'button',role:'tab',className:cx('at-tab',active===id && 'at-on'),
					id:'at-tab-'+id,'aria-controls':'at-panel-'+id,'aria-selected':active===id,tabIndex:active===id?0:-1,
					[team?'data-section':'data-tab']:id,onClick:()=>onSelect(id)},
					h(Ico,{name:icon}),t(label),id==='board'?h('span',{className:'at-tabcount'},count):null)));
		}

		function ProjectHeader({ t, title, project, goal, actions, onDispatch, hasDraft, concurrency, tabs, back }) {
			const [open, setOpen] = React.useState(false);
			const [mutedTip, setMutedTip] = React.useState(null);
			const close = () => setOpen(false);
			// The host's hover and keyboard hints trigger independently; when switching input method, keep only the current button's hint.
			const muteOther = (event, selector) => {
				const other = event.currentTarget.parentElement.querySelector(selector);
				setMutedTip(other && other !== event.currentTarget ? other.dataset.action : null);
			};
			const renderAction = ({ icon, label, hint, pressed, off = 'stateOff', onClick }, detailed) => {
				const button = h('button', {
					key: icon, type: 'button', className: 'at-btn at-project-action',
					...(!detailed && Tooltip ? {
						'data-action':icon, onFocus:e=>muteOther(e,'button:hover'), onBlur:()=>setMutedTip(null),
						onPointerEnter:e=>muteOther(e,'button:focus-visible'), onPointerLeave:()=>setMutedTip(null),
					} : {}),
					'aria-pressed': pressed, 'aria-description': hint, title: !Tooltip && !detailed ? hint : undefined,
					onClick: () => { if (detailed) close(); onClick(); },
				}, withIco(icon, label, 15), pressed !== undefined ? h('span', { className:'at-action-state' }, t(pressed ? 'stateOn' : off)) : null);
				if (detailed) return h('div', { key:icon, className:'at-action-row' }, button, h('span', { className:'at-action-hint' }, hint));
				return Tooltip ? h(Tooltip, { key:icon, label:hint, disabled:mutedTip === icon, portal:true, side:'bottom', maxWidth:300, delayMs:250 }, button) : button;
			};
			const path = project && h('div', { className:'at-workspacepath', title:project.workspacePath || t('workspaceHint') },
				project.workspacePath ? t('workspace') + ': ' + project.workspacePath : t('workspaceUnset'));
			return h(React.Fragment, null,
				h('div', { className:'at-project-title' },
					back ? h('button',{type:'button',className:'at-workspace-back',title:back.title,'aria-label':back.title,onClick:back.onClick},
						h(Ico,{name:'back'}),h('span',null,back.name)) : null,
					h('div', { className:'at-title', title }, title), path, project && concurrency,
					project && onDispatch ? h('button',{type:'button',className:'at-quick-trigger','aria-haspopup':'dialog',
						'data-draft':hasDraft || undefined,title:t(hasDraft?'quickDraft':'quickHelp'),onClick:onDispatch},
						h(Ico,{name:'plus',size:16}),t('quickTask')) : null,
					project ? h(Button, { className:'at-project-controls', size:'sm', variant:'outline', 'aria-haspopup':'dialog',
						title:t('projectHelp'),'aria-label':t('projectControls'),onClick:e=>setOpen(e?.currentTarget?.closest('.at-chead')?.querySelector('.at-workspacebar')?.getClientRects().length ? 'extra' : 'all') },
						h(Ico, {name:'help'}), h('span', {className:'at-help-label'}, t('projectControls')),
						project.runState==='stopped' ? h(Tag,{tone:'warning'},t('statePaused')) : null) : null),
				goal,
				tabs ? h('div',{className:'at-tabbar'},tabs,project && h('div', {className:'at-workspacebar'},
					actions.filter(action=>action.pinned).map(action=>renderAction(action,false)))) : null,
				open && project ? h(Modal, {open:true, onClose:close, title:t('projectControls'), closeLabel:t('close'),
					className:'at-workbench-dialog at-project-dialog', contentClassName:'at-dialog-content'},
					path, actions.filter(action=>open!=='extra' || !action.pinned).map(action => renderAction(action, true))) : null);
		}

		function FlowEditor({ t, project, agents, options, active, onPlan, onClose }) {
			const [text, setText] = React.useState('');
			const [title, setTitle] = React.useState('');
			const [steps, setSteps] = React.useState([]);
			// Record only adjacent edges the user merged manually. Changing order or rewriting steps invalidates the old numbers.
			const [joined,setJoined] = React.useState([]);
			const [reset,setReset] = React.useState(false);
			const [preview, setPreview] = React.useState(false);
			const [error, setError] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const sending = React.useRef(false);
			const { limits, assignees } = options;
			const eligible = new Set(assignees);
			const members = agents.filter(a => eligible.has(a.id));
			const lead = projectLead(members,project);
			const reason = active ? 'flowBusy' : project.runState === 'stopped' ? 'flowPaused'
				: !project.workspacePath ? 'workspaceRequired' : !members.length ? 'flowNoAgent' : null;
			const stages=[];
			steps.forEach((_,i)=>{
				if (!joined.includes(i)) stages.push([]);
				stages.at(-1).push(i);
			});
			const range=group=>group.length===1 ? group[0]+1 : (group[0]+1)+'–'+(group.at(-1)+1);
			const conflict=stages.some(group=>new Set(group.map(i=>steps[i].assigneeId)).size!==group.length);
			const assigned = !conflict && steps.every(step => eligible.has(step.assigneeId));
			function revise(next) {
				if (joined.length && (steps.length!==next.length || steps.some((step,i)=>step.resultDefinition!==next[i].resultDefinition))) {
					setJoined([]);
					setReset(true);
				}
				setSteps(next);
				setError('');
			}
			function join(previous,group) {
				const ids=[...previous,...group];
				if (busy || ids.length>members.length) return;
				// Prefer keeping already distinct assignees; filling uses executor members first, then the lead or QA.
				const rank=m=>(m.duty==='qa'?3:m.id===lead?.id||m.duty==='lead'?2:m.duty==='executor'?0:1);
				const choices=members.slice().sort((a,b)=>rank(a)-rank(b));
				const used=new Set(), next=steps.slice();
				const missing=ids.filter(i=>{
					const id=steps[i].assigneeId;
					if (!eligible.has(id) || used.has(id)) return true;
					used.add(id);
					return false;
				});
				for (const i of missing) {
					const member=choices.find(m=>!used.has(m.id));
					used.add(member.id);
					next[i]={...steps[i],assigneeId:member.id};
				}
				setSteps(next);
				setJoined([...joined,group[0]]);
				setReset(false);
				setError('');
			}
			function review() {
				if (text.length > limits.bytes) { setError(tf(t,'flowLimit',limits)); return; }
				const [goal, ...lines] = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
				if (!goal || goal.length > limits.title || !lines.length) { setError(tf(t,'flowCheck',limits)); return; }
				if (lines.length > limits.steps || lines.some(line=>line.length > limits.result)) { setError(tf(t,'flowLimit',limits)); return; }
				if (new Set(lines).size !== lines.length) { setError(t('flowDuplicate')); return; }
				setTitle(goal);
				const fallback = lead?.id ?? (members.length === 1 ? members[0].id : '');
				const previous = new Map(steps.map(s=>[s.resultDefinition,s.assigneeId]));
				revise(lines.map(resultDefinition => ({
					title: resultDefinition.length > 80 ? resultDefinition.slice(0, 79) + '…' : resultDefinition,
					resultDefinition, assigneeId: previous.get(resultDefinition) ?? fallback,
				})));
				setPreview(true);
			}
			function move(index, delta) {
				const next = steps.slice();
				const [step] = next.splice(index, 1);
				if (delta) next.splice(index + delta, 0, step);
				revise(next);
			}
			async function start() {
				if (sending.current || reason || !assigned || !steps.length) return;
				sending.current = true;
				setBusy(true);
				try {
					// Global step numbers start at 1. Each group depends only on all steps of the previous group; purely serial keeps the old request format.
					const planned=joined.length ? stages.flatMap((group,index)=>{
						const after=(stages[index-1] ?? []).map(i=>i+1);
						return group.map(i=>({...steps[i],after}));
					}) : steps;
					await onPlan({ goals:[{title, steps:planned}] });
					onClose();
				} catch (err) {
					setError(err.message);
				} finally {
					sending.current = false;
					setBusy(false);
				}
			}
			return h(Modal, { open:true, onClose:()=>{ if (!sending.current) onClose(); }, title:t('flowPlan'), closeLabel:t('close'),
				className:'at-workbench-dialog at-flow-dialog', contentClassName:'at-dialog-content' },
				h('div', {className:'at-flow-editor'},
					h('p', null, t(preview ? 'flowReview' : 'flowGuide')),
					!preview ? areaControl({rows:6, value:text, 'aria-label':t('flowGuide'), placeholder:t('flowExample'),
						onChange:e=>{ setText(e.target.value); setError(''); }})
					: h('div', null,
						h('div', {className:'at-flow-heading'}, h('strong', null, title), h(Tag, {tone:'info'}, t('flowSteps') + ' · ' + steps.length)),
						reset ? h('p',{role:'status'},t('flowReset')) : null,
						stages.map((group,index)=>{
							const previous=stages[index-1];
							const total=(previous?.length ?? 0)+group.length;
							return h('section',{key:group[0],className:'at-flow-stage','data-parallel':group.length>1||undefined},
								previous ? h('div',{className:'at-flow-join'},
									h(Ico,{name:'down'}),
									h('span',null,tf(t,previous.length>1?'flowJoin':'flowWait',{range:range(previous)})),
									h('button',{type:'button',className:'at-btn at-flow-toggle',disabled:busy||total>members.length,
										onClick:()=>join(previous,group)},withIco('flow',total>members.length ? tf(t,'flowNeed',{n:total})
											:tf(t,'flowTogether',{range:range([...previous,...group])})))) : null,
								group.length>1 ? h('div',{className:'at-flow-fork'},h(Ico,{name:'flow'}),
									h('strong',null,t('flowParallel')+' · '+range(group)),
									group.slice(1).map(i=>h('button',{key:i,type:'button',className:'at-btn at-flow-split',disabled:busy,
										onClick:()=>{setJoined(joined.filter(n=>n!==i));setError('');}},tf(t,'flowSplit',{n:i+1})))) : null,
								h('div',{className:'at-flow-branches'},group.map(i=>stepNode(i,group))));
						}),
						conflict ? h('p',{role:'alert'},t('flowConflict')):null),
					reason ? h('p', {role:'status'}, t(reason)) : null,
					error ? h('p', {role:'alert'}, error) : null,
					h('div', {className:'at-flow-footer'},
						preview ? h('button', {type:'button', className:'at-btn', disabled:busy, onClick:()=>{
							setText([title, ...steps.map(s=>s.resultDefinition)].join('\n'));
							setPreview(false);
							setError('');
						}}, t('flowEdit')) : null,
						h('button', {type:'button', className:'at-btn at-btn-primary', disabled:busy || (preview && (!!reason || !assigned)),
							onClick:preview ? start : review}, withIco('flow', t(busy ? 'working' : preview ? 'flowStart' : 'flowPreview'))))));
			function stepNode(i,group) {
				const step=steps[i];
				const member = members.find(m => m.id === step.assigneeId);
				const tool = (icon, label, delta, disabled) => h('button', {
					type:'button', className:'at-btn', title:t(label), 'aria-label':t(label) + ' ' + (i+1),
					disabled:busy || disabled, onClick:()=>move(i, delta),
				}, h(Ico, {name:icon}));
				return h('div', {className:'at-flow-node',key:i},
					h('strong', null, String(i+1).padStart(2,'0')), h('span', null, step.resultDefinition),
					h('div', {className:'at-flow-tools'},
						member ? h(Avatar, {name:member.name, avatar:member.avatar, size:20}) : null,
						selectControl({value:member?.id ?? '', 'aria-label':t('taskAssignee') + ' ' + (i+1), disabled:busy,
							onChange:e=>revise(steps.map(s => s === step ? {...s, assigneeId:e.target.value} : s))},
							h('option', {value:'', disabled:true}, t('flowAssign')),
							members.map(m=>h('option', {key:m.id, value:m.id,disabled:group.some(j=>j!==i && steps[j].assigneeId===m.id)}, m.name))),
						tool('up','flowUp',-1,i===0), tool('down','flowDown',1,i===steps.length-1),
						tool('close','flowRemove',0,steps.length===1)));
			}
		}

		function GoalList({ t, progress, tasks, project, agents, planOptions, onTask, onPlan }) {
			const [offset, setOffset] = React.useState(null);
			const open = offset !== null;
			const [planning, setPlanning] = React.useState(false);
			const trigger = React.useRef(null);
			const close = () => setOffset(null);
			const { goals, completed, focus, updatedAt } = progress;
			const current = tasks.find(task => task.id === focus);
			const running = tasks.filter(task=>task.status==='in_progress');
			const count = completed + '/' + goals.length;
			const byId = open ? new Map(tasks.map(task => [task.id, task])) : null;
			// Mount only one page of steps and avatars per project. The first expansion keeps the item before the current step for verification.
			const pageSize = 24;
			const ids = open ? goals.flatMap(goal=>goal.taskIds) : [];
			const focusStart = focus ? Math.max(0,ids.indexOf(focus)-1) : Math.max(0,ids.length-pageSize);
			const first = ids.length <= pageSize ? 0 : offset === 'focus' || offset >= ids.length ? focusStart : offset;
			const end = Math.min(first + pageSize, ids.length);
			let groupEnd = 0;
			const meter = (done, total) => h('span', {className:'at-progress', 'aria-hidden':true},
				h('span', {style:{width:100 * done / total + '%'}}));
			const currentGoal = goals.find(g=>g.currentId && g.currentId===focus);
			const blockerLabel = blocker => t('goal_' + blocker.kind)
				+ (blocker.kind === 'dependency' ? blocker.detail : '');
			return h(React.Fragment, null,
				h('div', {className:'at-goalstrip'},
					h(Button, { size: 'sm', className: 'at-goalbutton', onClick: event => { trigger.current = event?.currentTarget; setOffset('focus'); }, 'aria-haspopup': 'dialog' },
						h(Ico, {name:'layers'}), h('span', null, t('goalList')), goals.length ? h(Tag, { tone: 'info' }, count) : null,
						currentGoal ? meter(currentGoal.done, currentGoal.taskIds.length) : goals.length ? meter(completed, goals.length) : null,
						currentGoal ? h('span', {className:'at-goalpreview'}, t('flowSteps') + ' ' + currentGoal.done + '/' + currentGoal.taskIds.length) : null,
						h('span', { className: 'at-goalpreview' }, running.length>1 ? t('flowRunning')+' · '+running.length+' · '+running.map(task=>'#'+taskNo(task)).join(' ')
							: current ? t('goalFocus') + ' #' + taskNo(current) + ' · ' + current.title : project.goal || project.name),
						currentGoal?.blocker ? h(Tag, {tone:'warning'}, blockerLabel(currentGoal.blocker)) : null),
					planOptions ? h(Button, {size:'sm', variant:'outline', className:'at-flow-trigger', 'aria-haspopup':'dialog', onClick:()=>setPlanning(true)},
						withIco('flow',t('flowPlan'),15)) : null),
				planning && planOptions ? h(FlowEditor, {t, project, agents, options:planOptions, active:!!focus, onPlan, onClose:()=>setPlanning(false)}) : null,
				open ? h(Modal, { open, onClose: close, closeLabel: t('close'), title: t('goalList') + (goals.length ? '  ' + count : ''),
					className: 'at-workbench-dialog at-goal-dialog', contentClassName: 'at-dialog-content' },
						h('div', { className: 'at-goalmeta' },
							h('span', null, project.goal || project.name),
							h('span', null, goals.length ? t('goalUpdated') + ' ' + fmtDateTime(updatedAt) : t('goalAwait'))),
						running.length>1 ? h('div',{className:'at-goal-running'},h(Ico,{name:'flow'}),
							h('strong',null,t('flowRunning')+' · '+running.length),
							running.map(task=>h('button',{key:task.id,type:'button',className:'at-tasklink',title:task.title,
								'aria-label':'#'+taskNo(task)+' '+task.title,onClick:()=>{close();onTask(task.id,{currentTarget:trigger.current});}},
								'#'+taskNo(task)+(task.assignee?' '+task.assignee:'')))) : null,
						ids.length > pageSize ? h('div', {className:'at-goal-pages'},
							h('span', null, t('flowSteps') + ' ' + (first+1) + '–' + end + ' / ' + ids.length),
							h('button', {type:'button', className:'at-btn', disabled:!first, onClick:()=>setOffset(Math.max(0,first-pageSize))}, t('flowPrevious')),
							focus ? h('button', {type:'button', className:'at-btn', onClick:()=>setOffset('focus')}, t('flowCurrent')) : null,
							h('button', {type:'button', className:'at-btn', disabled:end===ids.length, onClick:()=>setOffset(end)}, t('flowNext'))) : null,
						goals.map((goal, index) => {
							const start = groupEnd;
							groupEnd += goal.taskIds.length;
							if (groupEnd <= first || start >= end) return null;
							const active = !!focus && goal.currentId === focus;
							const blocker = goal.blocker;
							const status = goal.currentId ? (active ? 'goalFocus' : 'goalQueue') : (goal.cancelled ? 'stCancelled' : 'stDone');
							return h('section', { key: goal.taskIds[0], className: 'at-goalcard', 'data-focus': active },
								h('h3', null, '#' + (index + 1) + ' ' + goal.title,
									h(Tag, { tone: active ? 'info' : status === 'stDone' ? 'success' : 'neutral' }, t(status)),
									meter(goal.done, goal.taskIds.length), h(Tag, { tone: 'quiet' }, goal.done + '/' + goal.taskIds.length)),
								blocker ? h('div', { className: 'at-goalblock' },
									h(Tag, { tone: blocker.kind === 'failure' ? 'danger' : 'warning' }, t('goalBlocked')),
									blockerLabel(blocker) + (blocker.detail && blocker.kind !== 'dependency' ? ' · ' + blocker.detail : '')) : null,
								goal.taskIds.slice(Math.max(0,first-start),end-start).map(id => {
									const task = byId.get(id);
									if (!task) return null;
									const dot = task.status === 'done' ? 'done' : task.status === 'in_progress' ? 'ongoing' : task.needsHumanQa ? 'warning' : 'idle';
									return h('div', {key:id},
										h(TaskLinks, { t, task, byId, onOpen:dep=>{ close(); onTask(dep.id, {currentTarget:trigger.current}); } }),
										h(Button, { size: 'sm', variant: focus === id ? 'outline' : 'ghost', className: 'at-goalstep',
										'data-running': running.length>1 && task.status==='in_progress' || undefined,
										'aria-current': focus === id ? 'step' : undefined, title: task.resultDefinition,
										onClick: () => { close(); onTask(id, { currentTarget: trigger.current }); } },
										h(StateDot, { state: dot, appearance: 'step', size: 14 }),
										h('span', { className: 'at-goaltitle' }, '#' + taskNo(task) + ' ' + task.title,
											task.assignee ? h('span', { className: 'at-goalperson' }, h(Avatar, {name:task.assignee, size:18}), task.assignee) : null),
										h(Tag, { tone: dot === 'done' ? 'success' : dot === 'warning' ? 'warning' : focus === id ? 'info' : 'quiet' },
											task.status === 'done' ? fmtTime(task.completedAt ?? task.updatedAt) : t(task.blocked ? 'goalQueue' : statusMeta(task.status).label))));
								}),
								active && goal.advice ? h('div', { className: 'at-goaladvice' },
									h(Tag, { tone: 'info' }, t('goalAdvice')), h('span', null, goal.advice.text),
									goal.advice.why ? h('span', { className: 'at-goalperson' }, goal.advice.why) : null) : null);
						})) : null);
		}

		function BackgroundWorkDialog({ t, data, onCommand, onClose }) {
			const [tab, setTab] = React.useState('timers');
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState('');
			const rows = data.alwaysOn?.[tab] ?? [];
			const [editing, setEditing] = React.useState(null);
			const tabs = { timers: 'followups', memory: 'projectMemory', outbox: 'notificationOutbox' };
			const categories = { instruction: 'memoryInstruction', preference: 'memoryPreference', progress: 'memoryProgress', reference: 'memoryReference' };
			const labels = { scheduled: 'timerScheduled', pending: 'deliveryPending', delivered: 'deliveryDone', cancelled: 'recordCancelled', done: 'timerDone' };
			async function execute(action) {
				if (busy) return;
				setBusy(true);
				setError('');
				try { await action(); } catch (err) { setError(err.message); } finally { setBusy(false); }
			}
			const field = (label, input) => h('label', { className: 'at-field' }, h('span', null, t(label)), input);
			const writers = (data.members ?? []).filter(m => m.kind === 'agent' && !['retired', 'failed'].includes(m.status));
			const submit = (event) => {
				event.preventDefault();
				const form = event.currentTarget;
				const fields = Object.fromEntries(new FormData(form));
				void execute(async () => {
					const { id, body } = fields;
					if (tab === 'timers') {
						await onCommand('timer.schedule', { id, body, memberId: fields.memberId, dueAt: new Date(fields.dueAt).toISOString(), intervalMinutes: fields.interval ? Number(fields.interval) : null });
					} else if (tab === 'memory') {
						await onCommand('memory.save', { id, body, category: fields.category, expectedRevision: editing?.revision ?? 0 });
					} else {
						await onCommand('notification.queue', { id, body });
					}
					setEditing(null);
					form.reset();
				});
			};
			return h(ModalBack, { onClose, busy }, h('section', { className: 'at-modal at-modal-form at-background', role: 'dialog', 'aria-modal': true, 'aria-label': t('backgroundWork') },
				h('h2', { className: 'at-modaltitle' }, t('backgroundWork')),
				h('div', { className: 'at-actions' }, Object.entries(tabs).map(([key, label]) => h('button', { key, type: 'button', className: 'at-btn', disabled: busy, 'aria-pressed': key === tab, onClick: () => { setTab(key); setEditing(null); setError(''); } }, t(label)))),
				h('form', { key: tab + (editing?.id ?? ''), onSubmit: submit },
					field('recordId', inputControl({ name: 'id', defaultValue: editing?.id ?? '', readOnly: !!editing, required: true, pattern: '[a-zA-Z0-9][a-zA-Z0-9_.\\-]{0,79}', placeholder: 'release-review' })),
					tab === 'timers' ? h(React.Fragment, null,
						field('followupMember', selectControl({ name: 'memberId', required: true }, writers.map(m => h('option', { key: m.id, value: m.id }, m.name)))),
						field('firstDue', inputControl({ name: 'dueAt', type: 'datetime-local', required: true })),
						field('repeatMinutes', inputControl({ name: 'interval', type: 'number', min: 1, max: 525600 }))) : null,
					tab === 'memory' ? field('projectMemory', selectControl({ name: 'category', defaultValue: editing?.category ?? 'instruction' }, Object.entries(categories).map(([key, label]) => h('option', { key, value: key }, t(label))))) : null,
					field('recordBody', areaControl({ name: 'body', defaultValue: editing?.body ?? '', rows: 2, required: true, maxLength: 2000 })),
					h('button', { className: 'at-btn', disabled: busy, type: 'submit' }, t('save'))),
				error ? h('p', { role: 'alert' }, error) : null,
				h('ul', null, rows.length ? rows.map(row => h('li', { key: row.id },
					h('strong', null, row.id), ' · ', t(categories[row.category] ?? (row.pendingKey ? 'deliveryPending' : labels[row.status])), ' · ', row.body,
					tab === 'memory' ? h('button', { type: 'button', className: 'at-btn', disabled: busy, onClick: () => { setEditing(row); setError(''); } }, t('editRecord')) : null,
					row.nextDueAt != null ? h('div', null, t('nextDue') + ' ' + new Date(row.nextDueAt).toLocaleString()) : null,
					row.memberId ? h('small', null, (data.members ?? []).find(m => m.id === row.memberId)?.name ?? row.memberId) : null,
					tab === 'memory' || ['pending', 'scheduled'].includes(row.status) ? h('button', { type: 'button', className: 'at-btn', disabled: busy, onClick: () => void execute(() => onCommand({ timers: 'timer.cancel', memory: 'memory.forget', outbox: 'notification.cancel' }[tab], { id: row.id, expectedRevision: row.revision })) }, t(tab === 'memory' ? 'removeRecord' : 'cancel')) : null)) : h('li', null, t('noRecords'))),
				h('div', {className:'at-modalactions'}, h(Button, { type: 'button', variant:'outline', disabled: busy, onClick: onClose }, t('close')))));
		}

		function BlueprintRunDialog({ t, progress, pmoAuto, stopped, decisionPending, onClose, onCommand, onTask, onInbox }) {
			const [sample, setSample] = React.useState('');
			const [minutes, setMinutes] = React.useState('');
			const [humanMinutes, setHumanMinutes] = React.useState('');
			const [adjustment, setAdjustment] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState('');
			const submitting = React.useRef(false);
			const { stage, taskId, measurement, repeatsSample, samplePrepared, roleReviewed, confirmation } = progress;
			const start = ['sample', 'improve', 'rerun'].includes(stage);
			const collectSample = start && !samplePrepared && (!pmoAuto || stage !== 'rerun');
			const autoReview = pmoAuto && roleReviewed;
			const collectTime = stage === 'measure' && progress.humanMinutes === null;
			let action = null;
			if (start && !pmoAuto) action = { command: 'start', label: repeatsSample ? 'blueprintRerun' : 'blueprintStart' };
			if (collectSample && pmoAuto) action = { command: 'prepare', label: stage === 'improve' ? 'blueprintSaveAdjustment' : repeatsSample ? 'blueprintRerun' : 'blueprintSaveSample', evidenceOnly: true };
			if (stage === 'measure' && !autoReview) action = { command: 'measure', label: 'blueprintMeasure' };
			if (collectTime && autoReview) action = { command: 'recordTime', label: 'blueprintSaveTime', evidenceOnly: true };
			if (stage === 'expand' && !pmoAuto) action = { command: 'expand', label: 'blueprintExpand' };
			const disabled = busy || (!action?.evidenceOnly && (decisionPending || (start && stopped)));
			async function submit(event) {
				event.preventDefault();
				if (!action || submitting.current || disabled) return;
				submitting.current = true;
				setBusy(true);
				setError('');
				try {
					const input = { taskId };
					if (start) {
						if (collectSample) Object.assign(input, repeatsSample ? { adjustment: adjustment.trim() } : { sample: sample.trim(), manualMinutes: Number(minutes) });
					} else if (stage === 'measure') {
						if (collectTime) input.humanMinutes = Number(humanMinutes);
						if (!autoReview) input.confirmed = true;
					} else {
						input.confirmed = true;
					}
					await onCommand('project.blueprint.' + action.command, input);
					setSample('');
					setMinutes('');
					setAdjustment('');
					setHumanMinutes('');
				} catch (err) {
					setError(err?.message ?? String(err));
				} finally {
					submitting.current = false;
					setBusy(false);
				}
			}
			return h(ModalBack, { onClose: () => { if (!submitting.current) onClose(); } },
				h('form', { className: 'at-modal at-blueprint-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('blueprintTitle'), onSubmit: submit },
					h('h2', { className: 'at-modaltitle' }, t('blueprintTitle')),
					h('div', { className: 'at-modalactions' },
						h('button', { className: 'at-btn', type: 'button', disabled: busy, onClick: onClose }, t('close')),
						action ? h('button', { className: 'at-btn at-btn-primary', type: 'submit', disabled }, t(busy ? 'saving' : action.label)) : null),
					error ? h('div', { className: 'at-modalerror', role: 'alert' }, error) : null,
					h('div', { className: 'at-blueprint-fields' },
						decisionPending ? h('button', { className: 'at-btn', type: 'button', onClick: onInbox }, t('blueprintDecision')) : null,
						stopped && start ? h('p', { role: 'status' }, t('blueprintPaused')) : null,
						collectSample && !repeatsSample ? h('div', { className: 'at-blueprint-fields' },
							h('h3', { className: 'at-panetitle' }, 'START HERE FIRST'), h('p', null, progress.startHere),
							h('label', { className: 'at-field' }, t('blueprintManual'), inputControl({ type: 'number', min: 0.1, max: 10080, step: 'any', required: true, value: minutes, onChange: (event) => setMinutes(event.target.value) })),
							h('label', { className: 'at-field' }, t('blueprintSample'), areaControl({ required: true, maxLength: 8000, rows: 5, value: sample, placeholder: t('blueprintSampleHint'), onChange: (event) => setSample(event.target.value) }))) : null,
						start && samplePrepared ? h('p', { role: 'status' }, t('blueprintPrepared')) : null,
						stage === 'working' ? h('p', { role: 'status' }, t('blueprintRunning')) : null,
						confirmation ? h('p', { role: 'status' }, t('blueprintDraftConfirmed')) : null,
						collectTime ? h('label', { className: 'at-field' }, t('blueprintHumanMinutes'),
							inputControl({ type: 'number', min: 0, max: 10080, step: 'any', required: true, value: humanMinutes, onChange: (event) => setHumanMinutes(event.target.value) })) : null,
						stage === 'measure' && !collectTime ? h('p', null, tf(t, 'blueprintTimeRecorded', { minutes: progress.humanMinutes })) : null,
						measurement ? h('strong', null, tf(t, 'blueprintMeasured', { minutes: measurement.savedPerWeek })) : null,
						stage === 'expand' ? h('p', null, t(pmoAuto ? 'blueprintAutoAdvance' : 'blueprintExpandHint')) : null,
						start && repeatsSample ? h('div', { className: 'at-blueprint-fields' },
							h('p', null, t(stage === 'improve' ? (progress.needsRoleReview ? 'blueprintReviewGap' : 'blueprintImprove') : 'blueprintRerunHint')),
							collectSample ? h('label', { className: 'at-field' }, t('blueprintAdjustment'), areaControl({
								rows: 2, maxLength: 500, required: stage === 'improve', value: adjustment, onChange: (event) => setAdjustment(event.target.value),
							})) : null) : null,
						stage === 'complete' ? h('p', null, t('blueprintComplete')) : null,
						taskId ? h('button', { className: 'at-btn', type: 'button', onClick: () => onTask(taskId) }, t('taskDetail')) : null,
						h('details', null, h('summary', null, t('blueprintDocument')), h('pre', { className: 'at-blueprint-doc' }, progress.markdown)))));
		}

		const BLUEPRINT_PHASES = ['blueprintPhaseSample', 'blueprintPhaseWork', 'blueprintPhaseReview', 'blueprintPhaseMeasure', 'blueprintPhaseExpand'];

		function BlueprintProcess({ t, progress, task, agents, stopped, pmoAuto, decision, onManage, onTask, onInbox, onAgent }) {
			const { stage, samplePrepared, roleReviewed, confirmation, humanMinutes, manualMinutes } = progress;
			const reviewing = task?.status === 'pending_acceptance';
			const responsible = reviewing && Object.hasOwn(task,'reviewTargetId')
				? agents.find(agent=>agent.id===task.reviewTargetId)
				: reviewing && task.qaRequired ? agents.find(agent=>agent.qa)
				: agents.find(agent=>agent.id===(reviewing ? task?.ownerId : task?.assigneeId));
			let phase = 0;
			let next = t(samplePrepared ? 'blueprintPrepared' : progress.repeatsSample ? 'blueprintRerunHint' : 'blueprintSampleNeeded');
			let action = samplePrepared ? 'blueprintTitle' : progress.repeatsSample ? 'blueprintRerun' : 'blueprintSaveSample';
			let onAction = onManage;
			if (stage === 'working') {
				phase = reviewing ? 2 : 1;
				next = reviewing ? tf(t, 'blueprintReviewBy', { name: responsible?.name ?? task?.owner ?? t('owner') }) : tf(t, 'blueprintWorkBy', { name: task?.assignee ?? t('executor') });
				if (task?.needsHumanQa) next = t('stHumanQa');
				else if (task?.reviewQueued) next = t('reviewWaiting');
				action = 'taskDetail';
				onAction = onTask;
				if (responsible?.status === 'failed') {
					next = tf(t, 'blueprintActorFailed', { name: responsible.name });
					action = 'blueprintViewMember';
					onAction = () => onAgent(responsible);
				}
			} else if (stage === 'measure') {
				phase = 3;
				next = t(humanMinutes === null ? 'blueprintTimeNeeded' : 'blueprintTimeQueued');
				action = pmoAuto && roleReviewed ? (humanMinutes === null ? 'blueprintSaveTime' : 'blueprintViewRecord') : 'blueprintMeasure';
			} else if (stage === 'improve') {
				phase = 3;
				next = t(progress.needsRoleReview ? 'blueprintReviewGap' : 'blueprintImprove');
				action = 'blueprintSaveAdjustment';
			} else if (stage === 'expand' || stage === 'rerun') {
				phase = 4;
				next = t(pmoAuto ? 'blueprintAutoAdvance' : 'blueprintHumanAdvance');
				action = pmoAuto ? 'blueprintViewRecord' : stage === 'expand' ? 'blueprintExpand' : 'blueprintRerun';
			} else if (stage === 'complete') {
				phase = BLUEPRINT_PHASES.length;
				next = t('blueprintComplete');
				action = 'blueprintViewRecord';
			}
			if (task?.qaRequired && stage !== 'complete') phase = 4;
			if (stopped && stage !== 'complete') next = t('blueprintPaused');
			if (decision) {
				next = decision.ref?.title || t('blueprintDecision');
				action = 'blueprintDecision';
				onAction = onInbox;
			}
			const measured = progress.measurement ?? progress.v1Measurement;
			const evidence = [
				manualMinutes === null ? '' : tf(t, 'blueprintBaselineProof', { minutes: manualMinutes }),
				confirmation ? t('blueprintDraftConfirmed') : '',
				task?.qaChecklist?.length ? tf(t, 'blueprintReviewProof', { done: task.qaChecks?.length ?? 0, total: task.qaChecklist.length }) : '',
				measured ? tf(t, 'blueprintMeasured', { minutes: measured.savedPerWeek }) : '',
			].filter(Boolean).join(' · ');
			return h('section', { className: 'at-blueprint-process', 'aria-label': t('blueprintProcessTitle') },
				h('div', { className: 'at-blueprint-process-head' },
					h('strong', { className: 'at-blueprint-process-title' }, t('blueprintProcessTitle')),
					h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: onAction, 'data-blueprint-action': action }, t(action))),
				h('ol', { className: 'at-blueprint-process-steps' }, BLUEPRINT_PHASES.map((key, index) => h('li', {
					key, 'data-state': index < phase ? 'done' : 'planned', 'aria-current': index === phase ? 'step' : undefined,
				}, t(key)))),
				h('div', { 'aria-live': 'polite' },
					h('span', { className: 'at-blueprint-process-next', title: next }, next),
					h('small', { className: 'at-blueprint-process-evidence', title: evidence }, evidence)));
		}

		/**
		 * Self-drawn confirm/input dialog (replaces native confirm/prompt): confirm boolean,
		 * prompt text, choice options. Module-level component + caller-incremented key ensures each
		 * new dialog is rebuilt (input initial value takes effect).
		 */
		function WorkbenchDialog({ t, dialog, onDismiss }) {
			const [value, setValue] = React.useState(dialog.value ?? '');
			const settle = (result) => {
				// Close the dialog before resolve: follow-up async commands triggered by resolve must not block closing.
				onDismiss();
				dialog.resolve(result);
			};
			const cancel = () => settle(dialog.mode === 'confirm' ? false : null);
			const submit = () => settle(dialog.mode === 'confirm' ? true : value.trim());
			// optional semantics: reason-like input may be empty (placeholder already says "optional").
			const canSubmit = dialog.mode === 'confirm' || dialog.optional === true || value.trim() !== '';
			return h(ModalBack, { onClose: cancel },
				h('div', {
					className: 'at-modal',
					role: 'dialog',
					'aria-modal': 'true',
					'aria-label': dialog.title,
					onKeyDown: (event) => {
						// Unified across three modes: Enter=confirm (matching native prompt style).
						if (event.key === 'Enter' && !composingKey(event) && event.target.tagName === 'INPUT' && canSubmit) {
							event.preventDefault();
							submit();
						}
					},
				},
					h('h2', { className: 'at-modaltitle' }, dialog.title),
					dialog.body ? h('p', { className: 'at-modalmeta' }, dialog.body) : null,
					dialog.mode === 'prompt'
						? inputControl({
							value,
							onChange: (event) => setValue(event.target.value),
							placeholder: dialog.placeholder ?? '',
							'data-modal-autofocus': true,
						})
						: null,
					dialog.mode === 'choice'
						? selectControl({ value, onChange: (event) => setValue(event.target.value), 'data-modal-autofocus': true },
							(dialog.options ?? []).map((option) => h('option', { key: option, value: option }, option)))
						: null,
					h('div', { className: 'at-modalactions' },
						h('button', { className: 'at-btn', type: 'button', onClick: cancel }, t('cancel')),
						h('button', { className: 'at-btn at-btn-primary', type: 'button', onClick: submit, disabled: !canSubmit, autoFocus: dialog.mode === 'confirm' }, t('dialogConfirm')))));
		}

		function EmptyState({ t, icon, title, body, action, compact }) {
			return h('div', { className: cx('at-empty', compact && 'at-empty-compact'), role: 'status' },
				icon ? h('span', { className: 'at-emptyicon', 'aria-hidden': 'true' }, h(Ico, { name: icon, size: 28 })) : null,
				h('div', { className: 'at-emptytitle' }, title),
				body ? h('div', { className: 'at-emptybody' }, body) : null,
				action ? h('button', { className: 'at-btn', type: 'button', onClick: action.onClick }, action.label) : null);
		}

		const waitingOnDeps = task => isBlocked(task) && task.status !== 'cancelled' && task.status !== 'done';
		function TaskLinks({ t, task, byId, downstream, onOpen, limit }) {
			const ids = downstream ?? task.blockedBy;
			if (!ids?.length) return null;
			const waiting = !downstream && waitingOnDeps(task);
			const pending = id => waiting && byId.get(id)?.status !== 'done';
			return h('div', {className:'at-flow-link'}, h(Ico, {name:downstream?'up':'down'}),
				t(downstream?'mapNext':waiting && ids.every(pending)?'mapWaiting':'dependsOn'),
				ids.slice(0,limit).map(id=>{
					const dep = byId.get(id);
					if (!dep) return h('span',{key:id},t('mapMissing')+' · '+id);
					const label = (pending(id) ? t('mapWaiting')+' ' : '') + '#' + taskNo(dep) + ' ' + dep.title;
					return h('button',{key:id,type:'button','data-wait':pending(id),title:label,'aria-label':label,
						onClick:event=>onOpen(dep,event)},'#'+taskNo(dep));
				}),...(ids.length>limit?[h('button',{type:'button',title:t('taskDetail'),onClick:event=>onOpen(task,event)},'+'+(ids.length-limit))]:[]));
		}

		// Layer on the full project first, then filter. Branches with missing prerequisites or cycles stay in the check-needed area; do not infer they can start.
		function dependencyLayout(tasks) {
			const byId = new Map(tasks.map(task=>[task.id,task]));
			const outgoing = new Map(), degree = new Map(), level = new Map(), queue = [];
			for (const task of tasks) {
				const deps = task.blockedBy ?? [];
				degree.set(task.id,deps.length);
				if (!deps.length) queue.push(task.id);
				for (const id of deps) {
					if (!outgoing.has(id)) outgoing.set(id,[]);
					outgoing.get(id).push(task.id);
				}
			}
			// FIFO makes the last released edge come from the deepest prerequisite layer, avoiding recursive traversal of long chains.
			for (const id of queue) {
				const depth = level.get(id) ?? 1;
				level.set(id,depth);
				for (const next of outgoing.get(id) ?? []) {
					degree.set(next,degree.get(next)-1);
					if (!degree.get(next)) { level.set(next,depth+1); queue.push(next); }
				}
			}
			return {byId,outgoing,level};
		}

		// Fixed node size makes all edges and coordinates independent of the DOM. Even unmounted nodes can participate in layering, positioning, and thumbnails.
		const mapWidth=276, mapHeight=156, mapStepX=356, mapStepY=192;
		function mapScene(rows,{outgoing,level,byId}) {
			const layers=new Map(), positions=new Map(), edges=[];
			const layer=task=>!level.has(task.id) ? byId.size+1 :
				!task.blockedBy?.length && !outgoing.has(task.id) ? Infinity : level.get(task.id);
			for(const task of rows) {
				const key=layer(task);
				if(!layers.has(key)) layers.set(key,[]);
				layers.get(key).push(task);
			}
			let width=0,height=0;
			const lanes=[];
			for(const [key,cards] of [...layers].sort(([a],[b])=>a-b)) {
				const left=width, columns=key===Infinity ? Math.ceil(Math.sqrt(cards.length)) : 1;
				const points=cards.sort(recentFirst).map((task,index)=>{
					const x=left+(index%columns)*(mapWidth+24),y=44+Math.floor(index/columns)*mapStepY;
					const point={x,y,task};
					positions.set(task.id,point);
					height=Math.max(height,y+mapHeight);
					return point;
				});
				lanes.push({left,key,points});
				width+=mapStepX+(columns-1)*(mapWidth+24);
			}
			for(const b of positions.values()) {
				const ids=[...new Set(b.task.blockedBy)].filter(id=>positions.has(id));
				ids.forEach((id,i)=>{
					const a=positions.get(id),x=a.x+mapWidth,y=a.y+mapHeight/2;
					const to=b.y+18+(mapHeight-36)*(i+1)/(ids.length+1);
					const rail=a.y-16-(i%3)*5;
					// Cross-layer lines take the gaps between rows to avoid crossing intermediate cards. Cycles and self-dependencies keep their original direction.
					const curve=b.x-x===mapStepX-mapWidth
						? 'C'+(x+40)+' '+y+' '+(b.x-40)+' '+to+' '+(b.x-8)+' '+to
						: 'H'+(x+22)+'V'+rail+'H'+(b.x-22)+'V'+to;
					const d='M'+x+' '+y+curve+'H'+b.x+'m-8 -4 8 4 -8 4';
					edges.push({from:id,to:b.task.id,d,wait:waitingOnDeps(b.task)&&a.task.status!=='done'});
				});
			}
			return {width:Math.max(1,width-mapStepX+mapWidth),height:Math.max(1,height),lanes,positions,edges};
		}

		// Batch whole-graph paths by status; when zoomed below readable text, replace hundreds of interactive cards with vector color blocks.
		function mapPaths(scene,highlight,overview,current) {
			const groups=new Map();
			function add(key,d) {
				if(!groups.has(key)) groups.set(key,[]);
				groups.get(key).push(d);
			}
			for(const edge of scene.edges) {
				const muted=highlight && highlight!==edge.from && highlight!==edge.to;
				add((edge.wait?'wait':'link')+(muted?'-muted':''),edge.d);
			}
			if(overview) for(const {task,x,y} of scene.positions.values()) {
				const state=task.id===current?'current':waitingOnDeps(task)?'wait':task.status;
				add('preview-'+state,'M'+x+' '+y+'h'+mapWidth+'v'+mapHeight+'h-'+mapWidth+'Z');
			}
			return [...groups].map(([key,list])=>{
				const preview=key.startsWith('preview-');
				return h('path',{key,d:list.join(' '),'data-count':list.length,'data-wait':key.includes('wait'),
					'data-preview':preview?key.slice(8):undefined,'data-muted':key.endsWith('-muted'),
					fill:preview?'currentColor':'none',fillOpacity:key==='preview-current'?1:.46,
					stroke:'currentColor',strokeLinejoin:'round',strokeWidth:overview ? 1 : highlight?2.6:1.8,vectorEffect:'non-scaling-stroke'});
			});
		}

		function DependencyMap({ t, tasks, rows, selectedId, decisions, onOpen, onMember, anchor, onAnchor }) {
			const graph=React.useMemo(()=>dependencyLayout(tasks),[tasks]);
			const {byId}=graph;
			const scene=React.useMemo(()=>mapScene(rows,graph),[rows,graph]);
			const [second,setSecond]=React.useState(null);
			const [highlight,setHighlight]=React.useState(null);
			const picks=[byId.get(anchor),byId.get(second)].filter(Boolean);
			const close=()=>setSecond(null);
			const grid=React.useRef(null), drag=React.useRef({points:new Map()});
			const [size,setSize]=React.useState({width:1100,height:600});
			const [pose,setPose]=React.useState(null);
			const cx=size.width/2,cy=size.height/2+7;
			const fit={x:scene.width/2,y:scene.height/2,z:Math.min(1,Math.max(1,size.width-64)/scene.width,Math.max(1,size.height-126)/scene.height)};
			const current=scene.positions.get(selectedId) || scene.positions.get((rows.find(task=>task.status==='in_progress') ||
				rows.find(task=>task.status==='pending_acceptance') || rows[0])?.id);
			const locate=point=>point?{x:point.x+mapWidth/2,y:point.y+mapHeight/2,z:1}:fit;
			const initial=fit.z>=.62?fit:locate(current);
			const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
			function bound(view) {
				const z=clamp(view.z,Math.min(.25,fit.z),2.5);
				const dx=Math.max(0,cx-60)/z,dy=Math.max(0,cy-100)/z;
				return {z,x:clamp(view.x,-dx,scene.width+dx),y:clamp(view.y,-dy,scene.height+dy)};
			}
			const resolve=value=>bound(value==='fit'?fit:value??initial);
			const view=resolve(pose);
			const {z}=view,tx=cx-view.x*z,ty=cy-view.y*z;
			const overview=z<.48;
			// Keep graph coordinates under the pointer unchanged; drag/touch pinch/wheel share one coordinate transform.
			function change(factor,px=cx,py=cy,dx=0,dy=0) {
				setPose(prev=>{
					const old=resolve(prev),zoom=bound({...old,z:old.z*factor}).z;
					return bound({z:zoom,x:old.x+(px-cx)/old.z-(px+dx-cx)/zoom,
						y:old.y+(py-cy)/old.z-(py+dy-cy)/zoom});
				});
			}
			React.useLayoutEffect(()=>{
				const el=grid.current;
				if(!el) return;
				function resize() {
					const width=el.clientWidth,height=el.clientHeight;
					if(width && height) setSize(prev=>prev.width===width && prev.height===height ? prev : {width,height});
				}
				resize();
				if(typeof ResizeObserver!=='function') return;
				const observer=new ResizeObserver(resize);
				observer.observe(el);
				return ()=>observer.disconnect();
			},[!!rows.length]);
			React.useLayoutEffect(()=>{
				const el=grid.current;
				if(!el) return;
				function wheel(e) {
					e.preventDefault();
					const box=el.getBoundingClientRect(), unit=e.deltaMode===1?16:e.deltaMode===2?size.height:1;
					if(!e.ctrlKey && (e.shiftKey || e.deltaX)) change(1,cx,cy,-(e.deltaX||e.deltaY)*unit,e.shiftKey?0:-e.deltaY*unit);
					else change(Math.exp(clamp(-e.deltaY*unit*(e.ctrlKey ? .009 : .002),-.7,.7)),e.clientX-box.left,e.clientY-box.top);
				}
				el.addEventListener('wheel',wheel,{passive:false});
				return ()=>el.removeEventListener('wheel',wheel);
			},[size,scene,current]);
			function down(e) {
				if(e.button!==0 && e.button!==1) return;
				const {points}=drag.current;
				drag.current.moved=points.size>0;
				points.set(e.pointerId,{x:e.clientX,y:e.clientY});
				if(!e.target.closest('button')) e.currentTarget.focus({preventScroll:true});
				e.target.setPointerCapture(e.pointerId);
			}
			function move(e) {
				const {points}=drag.current, old=points.get(e.pointerId);
				if(!old) return;
				const dx=e.clientX-old.x,dy=e.clientY-old.y;
				if(!drag.current.moved && Math.hypot(dx,dy)<4) return;
				drag.current.moved=true;
				e.currentTarget.setPointerCapture(e.pointerId);
				points.set(e.pointerId,{x:e.clientX,y:e.clientY});
				const other=[...points.entries()].find(([id])=>id!==e.pointerId)?.[1];
				if(!other) change(1,cx,cy,dx,dy);
				else {
					const box=e.currentTarget.getBoundingClientRect();
					const ratio=Math.hypot(other.x-e.clientX,other.y-e.clientY)/Math.max(1,Math.hypot(other.x-old.x,other.y-old.y));
					change(ratio,(other.x+old.x)/2-box.left,(other.y+old.y)/2-box.top,dx/2,dy/2);
				}
			}
			const end=e=>drag.current.points.delete(e.pointerId);
			function keyDown(e) {
				if(e.altKey || e.metaKey || e.ctrlKey) return;
				const dirs={ArrowLeft:[96,0],ArrowRight:[-96,0],ArrowUp:[0,96],ArrowDown:[0,-96]};
				if(Object.hasOwn(dirs,e.key)) change(1,cx,cy,...dirs[e.key]);
				else if(e.key==='+' || e.key==='=') change(1.25);
				else if(e.key==='-') change(.8);
				else if(e.key==='0') setPose('fit');
				else if(e.key==='1') setPose({...view,z:1});
				else if(e.key==='Home') setPose(locate(current));
				else return;
				e.preventDefault();e.stopPropagation();
			}
			const visible=point=>tx+point.x*z<size.width+32 && ty+point.y*z<size.height+32 &&
				tx+(point.x+mapWidth)*z>-32 && ty+(point.y+mapHeight)*z>-32;
			const lit=!overview && scene.positions.has(highlight) && visible(scene.positions.get(highlight))?highlight:null;
			const paths=React.useMemo(()=>mapPaths(scene,lit,overview,current?.task.id),[scene,lit,overview,current]);
			function node(task,compare=false) {
				const point=scene.positions.get(task.id);
				const pinned = task.id===anchor;
				const decision = decisions.find(item=>item.ref?.taskId===task.id);
				const note = decision ? 'goal_decision' : task.status==='in_progress' && task.changesRequested ? 'goal_changes' : null;
				const open = (target,event,focus)=>{ setPose(view); if(compare) close(); onOpen(target,event,focus); };
				const linked = highlight && (highlight===task.id || task.blockedBy?.includes(highlight) || byId.get(highlight)?.blockedBy?.includes(task.id));
				return h('article',{key:task.id,className:'at-mapnode','data-current':!compare && (pinned || current?.task.id===task.id),
					style:compare?undefined:{left:point.x,top:point.y,width:mapWidth,height:mapHeight},
					'data-wait':waitingOnDeps(task),'data-task-id':compare?undefined:task.id,'data-linked':!compare && !!linked,
					onMouseEnter:()=>!compare && setHighlight(task.id),onMouseLeave:()=>setHighlight(null),
					onFocus:event=>{
						if(compare) return;
						setHighlight(task.id);
						if(event.target.matches(':focus-visible') && (point.x*z+tx<0 || point.y*z+ty<50 ||
							(point.x+mapWidth)*z+tx>size.width || (point.y+mapHeight)*z+ty>size.height-38)) setPose(locate(point));
					},onBlur:()=>setHighlight(null)},
					h('div',{className:'at-nodehead'},h('span',{className:'at-num'},'#'+taskNo(task)),
						note ? h(Tag,{tone:'warning'},t(note)) : null, h(StatusPill,{t,status:task.status,needsHumanQa:task.needsHumanQa})),
					h('button',{type:'button',className:'at-ct',title:task.title,onClick:e=>open(task,e)},task.title),
					h(TaskLinks,{t,task,byId,onOpen:open,limit:compare?undefined:3}),
					compare ? h('div',{className:'at-kvbody'},h('span',{className:'at-kvlabel'},t('resultDefinition')),h('div',null,task.resultDefinition || '—'),
						h('span',{className:'at-kvlabel'},t('mapSummary')),h('div',null,task.submission?.summary || t('noSummary')),
						h('button',{type:'button',className:'at-tasklink',onClick:e=>open(task,e,'evidence')},t('centerEvidence')+' · '+(task.evidenceCount??0)),
						task.submission?.evidence?.length ? h('span',null,task.submission.evidence[0].label) : null) : null,
					h('div',{className:'at-nodefoot'},
						task.assignee ? h(MemberLink,{t,name:task.assignee,human:task.assigneeId==='mem_human',
							onClick:e=>{close();onMember(task.assigneeId,e);}}) : h('span',null,t('unassigned')),
						!compare ? h('button',{type:'button',className:'at-tasklink','aria-pressed':pinned,
							onClick:()=>anchor && !pinned ? setSecond(task.id) : onAnchor(pinned?null:task.id)},withIco('board',t(pinned?'mapRemove':'mapCompare'))) : null,
						h('button',{type:'button',className:'at-tasklink',onClick:e=>open(task,e,'replay')},withIco('clock',t('mapReplay')))));
			}
			return h(React.Fragment,null,
				picks.length===2 ? h(Modal,{open:true,onClose:close,title:t('mapCompare')+'  #'+taskNo(picks[0])+' / #'+taskNo(picks[1]),
					closeLabel:t('close'),className:'at-workbench-dialog',contentClassName:'at-dialog-content'},
					h('div',{className:'at-comparison'},picks.map(task=>node(task,true)))) : null,
				rows.length ? h('section',{className:'at-mapcanvas','aria-label':t('centerMap')},
					h('div',{className:'at-mapgrid',ref:grid,tabIndex:0,role:'region','aria-label':t('mapHint')+' · '+t('mapKeys'),
						'data-overview':overview,'data-nodes':scene.positions.size,'data-edges':scene.edges.length,'data-zoom':z,
						style:{backgroundSize:Math.max(8,20*z)+'px '+Math.max(8,20*z)+'px',backgroundPosition:tx+'px '+ty+'px'},
						onKeyDown:keyDown,onPointerDown:down,onPointerMove:move,onPointerUp:end,onPointerCancel:end,
						onLostPointerCapture:e=>{if(e.target===e.currentTarget) end(e);},
						onClickCapture:e=>{
							if(e.detail && drag.current.moved) {e.preventDefault();e.stopPropagation();return;}
							if(overview) {
								const box=e.currentTarget.getBoundingClientRect();
								setPose({x:(e.clientX-box.left-tx)/z,y:(e.clientY-box.top-ty)/z,z:1});
							}
						}},
						h('svg',{className:'at-mapwires','aria-hidden':true,focusable:false},
							h('g',{transform:'translate('+tx+' '+ty+') scale('+z+')'},paths)),
						!overview ? h('div',{className:'at-mapscene',style:{transform:'translate('+tx+'px,'+ty+'px) scale('+z+')'}},
							scene.lanes.map(({left,key:k,points})=>{
								const cards=points.filter(visible);
								if(!cards.length) return null;
								return h('section',{key:k,className:'at-maplane','data-layer':k},
									h('h3',{style:{left,top:0}},h(Ico,{name:k===1 || k===Infinity?'layers':'flow'}),
										k===Infinity?t('mapLoose'):k>tasks.length?t('mapUnknown'):k===1?t('mapRoot'):tf(t,'mapLayer',{n:k}),
										h(Tag,{tone:'quiet'},points.length)),cards.map(({task})=>node(task)));
							})) : null),
					h('div',{className:'at-maptools',role:'group','aria-label':t('centerMap')},
						h('button',{type:'button','data-action':'out',title:t('mapOut')+' (−)','aria-label':t('mapOut'),disabled:z<=Math.min(.25,fit.z),onClick:()=>change(.8)},h(Ico,{name:'minus'})),
						h('output',null,z<.01?'<1%':Math.round(z*100)+'%'),
						h('button',{type:'button','data-action':'in',title:t('mapIn')+' (+)','aria-label':t('mapIn'),disabled:z>=2.5,onClick:()=>change(1.25)},h(Ico,{name:'plus'})),
						h('button',{type:'button','data-action':'fit',title:t('mapFit')+' (0)','aria-label':t('mapFit'),onClick:()=>setPose('fit')},h(Ico,{name:'fit'}),h('span',null,t('mapFit'))),
						h('button',{type:'button','data-action':'reset',title:t('mapReset')+' (1)','aria-label':t('mapReset'),onClick:()=>setPose({...view,z:1})},'1:1'),
						h('button',{type:'button','data-action':'locate',title:t('mapLocate')+' (Home)','aria-label':t('mapLocate'),onClick:()=>setPose(locate(current))},h(Ico,{name:'locate'}),h('span',null,t('mapLocate')))),
					h('div',{className:'at-maptip','data-pick':!!picks.length},picks.length ?
						[h('span',{key:'pin'},'#'+taskNo(picks[0])+' · '+t('mapPick')),
						h('button',{key:'clear',className:'at-tasklink',type:'button',onClick:()=>onAnchor(null)},t('mapClear'))]
						:t(overview?'mapOverview':'mapHint'))) : null);
		}

		function TaskCenter({ t, tasks, agents, stream, decisions, onAnswer, selectedId, onOpen:open, onSend, onMember, initialIds, initialLabel, onClear, hidden }) {
			const [query, setQuery] = React.useState('');
			const [slice,setSlice] = React.useState('all');
			const [map,setMap] = React.useState(false);
			const [anchor,setAnchor] = React.useState(null);
			const [context, setContext] = React.useState(null);
			const [receipt, setReceipt] = React.useState('');
			const [answers, setAnswers] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const sending = React.useRef(false);
			const draftRevisions = React.useRef(null);
			const draftTarget = React.useRef(null);
			// When jumping from details along dependencies, unnumbered follow-ups and acceptance should follow the current task.
			React.useEffect(()=>{
				if (!selectedId) return;
				setContext({ids:[selectedId],seq:0});
				setReceipt('');
				setAnswers(null);
			},[selectedId]);
			const text = query.trim().toLowerCase();
			const scoped = context ? tasks.filter(task => context.ids.includes(task.id) || task.originRefs?.includes(context.event)) : [];
			const scopeKey = JSON.stringify(scoped.length ? scoped.map(task=>task.id).sort() : context?.event ?? null);
			const numbered = [...text.matchAll(/[#](\d+)\b/g)].map(match => Number(match[1]));
			const newRequest = isNewRequest(text);
			const named = tasks.filter(task => numbered.length ? numbered.includes(Number(taskNo(task))) : task.title && text.includes(task.title.toLowerCase()));
			const targets = newRequest ? [] : numbered.length ? named : scoped.length ? scoped : named;
			const decision = decisions.find(item=>scoped.some(task=>task.id===item.ref?.taskId));
			const questions = decision?.ref?.questions?.length ? decision.ref.questions : [{id:'q1',text:decision?.ref?.title}];
			const prior = answers?.id===decision?.id ? answers?.values ?? [] : [];
			const question = questions[prior.length];
			const answer = decision && question && (/^(?:answer|reply)\s*[:]\s*(.+)$/i.exec(query.trim())?.[1]
				|| question.options?.find(option=>option===query.trim()));
			const latest = context && [...(stream ?? [])].reverse().find(entry =>
				entry.kind === 'milestone' && entry.seq > context.seq && ((context.event && entry.parentEventId===context.event)
					|| entry.taskIds?.some(id => scoped.some(task => task.id === id))));
			function reviewLabel(task) {
				if (task.status === 'done') return task.reviewRound > 1 ? 'centerRepassed' : 'centerPassed';
				if (task.status === 'pending_acceptance') return task.reviewRound ? 'centerRecheck' : 'centerFirst';
				return task.changesRequested ? 'centerChanges' : null;
			}
			const selection = initialIds && new Set(initialIds);
			const candidates = selection ? tasks.filter(task=>selection.has(task.id)) : tasks;
			const byId=new Map(tasks.map(task=>[task.id,task]));
			const downstream=new Map();
			for(const task of tasks)for(const id of task.blockedBy??[]){
				if(!downstream.has(id)) downstream.set(id,[]);
				downstream.get(id).push(task);
			}
			const matches=task=>!text || ['#'+taskNo(task),task.title,task.assignee,task.owner,task.acceptedBy,task.reviewTargetName,
				reviewBucket(task)==='reviewWaiting' && t('reviewWaiting'),t(statusMeta(task.status).label),
				reviewLabel(task) && t(reviewLabel(task))].some(value=>String(value??'').toLowerCase().includes(text));
			const found=candidates.filter(matches);
			const inSlice=(task,key)=>key==='all' || (key==='blocked'?task.blocked:task.status===key);
			const rows = slice==='all'?found:found.filter(task=>inSlice(task,slice));
			const slices = ['all',...Object.keys(STATUS),'blocked'].map(key=>({
				key, n:key==='all'?found.length:found.filter(task=>inSlice(task,key)).length,
				label:t(key==='all'?'centerAll':key==='blocked'?'blocked':STATUS[key].label),
			}));
			if(!map) rows.sort(recentFirst); // found is a filtered copy; keep original task order and flow arrangement.
			const outside=!!text && !rows.length && (found.length>0 || selection && tasks.some(matches));
			const clearFilters=()=>{setSlice('all');if(selection)onClear();};
			function links(task){
				const at=activityAt(task);
				const before=(task.blockedBy??[]).map(id=>byId.get(id)).filter(Boolean);
				const after=downstream.get(task.id)??[];
				const chip=(key,n,action,title)=>n>0?h('button',{key,type:'button',className:'at-tasklink',onClick:action,title},tf(t,key,{n})):null;
				const related=(key,list)=>chip(key,list.length,e=>{
					if(list.length===1)open(list[0],e);
					else open(task,e);
				},list.map(item=>'#'+taskNo(item)+' '+item.title).join('\n'));
				return h('div',{className:'at-rowlinks','aria-label':t('centerLinks')},
					chip('centerInputs',task.originRefs?.length,e=>open(task,e,'sources')),
					chip('centerReplies',task.replies,e=>open(task,e,'discussions')),
					related('centerDepends',before),related('centerAfter',after),
					at ? h('button',{type:'button',className:'at-tasklink at-rowtime',title:t('centerUpdated')+' · '+fmtDateTime(at),onClick:e=>open(task,e,'timeline')},
						h(Ico,{name:'clock',size:12}),fmtDateTime(at)) : null);
			}
			async function submit(event) {
				event.preventDefault();
				if (sending.current || !text) return;
				if(outside && !answer && !newRequest){clearFilters();return;}
				if (!answer && rows.length === 1) { open(rows[0], event); return; }
				if (!answer && rows.length > 1) return;
				// Version validation can only check the card content. After switching cards along dependencies, an old draft must not auto-apply to the new task.
				if (!newRequest && (answer || !numbered.length) && draftTarget.current?.scope!==scopeKey) {
					setReceipt(t('centerDraftMoved'));
					return;
				}
				sending.current = true;
				setBusy(true);
				try {
					if (answer) {
						const values = [...prior,{id:question.id,value:answer}];
						if (draftTarget.current?.decision!==decision.id) throw new Error(t('centerAnswer')+' '+question.text);
						if (values.length===questions.length) {
							await onAnswer(decision.id,values);
							setAnswers(null);
							setReceipt(t('decisionSubmitted'));
						} else setAnswers({id:decision.id,values});
						setQuery('');
						draftRevisions.current=null;
						return;
					}
					if (!newRequest && numbered.some(n=>!named.some(task=>Number(taskNo(task))===n))) throw new Error(t('quadrantMissing'));
					const result = await onSend(query.trim(), targets, newRequest ? null : context?.event,draftRevisions.current);
					if (result) {
						setContext({ids:targets.map(task=>task.id), event:result.event?.id, seq:result.event?.seq ?? 0});
						setReceipt(result.message || t('centerSent'));
						setQuery('');
						draftRevisions.current=null;
					}
				} catch (error) {
					setReceipt(error.message);
					draftRevisions.current = new Map(tasks.map(task=>[task.id,task.revision]));
				}
				finally { sending.current = false; setBusy(false); }
			}
			return h('div', { className:'at-boardwrap at-taskcenter', hidden, role:'tabpanel', id:'at-panel-center', 'aria-labelledby':'at-tab-center' },
				h('div',{className:'at-centerbar'},
				h('form', { className:'at-centerinput', onSubmit:submit },
					inputControl({ type:'search', value:query, disabled:busy, 'aria-label':t('centerInput'), placeholder:t('centerInput'), onChange:e=>{
						if (receipt===t('centerDraftMoved')) setReceipt('');
						if (!e.target.value.trim()) draftRevisions.current=null;
						else if (!draftRevisions.current) {
							draftRevisions.current=new Map(tasks.map(task=>[task.id,task.revision]));
							draftTarget.current={scope:scopeKey,decision:decision?.id};
						}
						setQuery(e.target.value);
					} }),
					h(Ico,{name:'search',size:15}),
					!text || rows.length > 1 && !answer ? null : h('button', { type:'submit', className:'at-btn', disabled:busy }, t(!answer && (rows.length || outside) ? 'centerFind' : 'send'))),
				h('div',{className:'at-mapbar'},
					h('span',{role:'status'},tf(t,'mapCount',{n:rows.length}),map?null:' · '+t('centerLatest')),
					h('div',{className:'at-mode',role:'group','aria-label':t('centerTab')},
						h('button',{type:'button','aria-pressed':!map,onClick:()=>setMap(false)},withIco('menu',t('centerList'))),
						h('button',{type:'button','aria-pressed':map,onClick:()=>setMap(true)},withIco('flow',t('centerMap'))))),
				selectControl({className:'at-slicepicker','aria-label':t('centerSlice'),value:slice,onChange:e=>setSlice(e.target.value)},
					slices.map(({key,label,n})=>h('option',{key,value:key,disabled:!n && key!==slice},label+' · '+n)))),
				h('div',{className:'at-slices',role:'group','aria-label':t('centerSlice')},
					slices.map(({key,n,label})=>h('button',{key,type:'button','data-slice':key,'aria-pressed':slice===key,disabled:slice!==key && !n,
						onClick:()=>setSlice(slice===key?'all':key)},label,h('span',{key:n},n)))),
				context || receipt ? h('div',{className:'at-filternote',role:'status'},
					scoped.map(task=>h('button',{key:task.id,type:'button',className:'at-tasklink',onClick:e=>open(task,e)},'#'+taskNo(task)+' '+task.title+' · '+t(statusMeta(task.status).label))),
					receipt, h(MessageBody, { t, text: latest?.body }),
					decision && question ? h('p',null,question.text,' ',(question.options??[]).join(' / '),' ',t('centerAnswer')) : null,
					scoped.length === 1 && scoped[0].status === 'pending_acceptance' ? h('p',null,t('centerReviewHint'),' ',(scoped[0].qaChecklist??[]).join(' · ')) : null,
					context ? h('button',{type:'button',className:'at-btn at-btn-quiet',onClick:()=>{setContext(null);setReceipt('');}},t('centerNew')) : null) : null,
				initialIds ? h('div',{className:'at-scopebar'},
					h('span',null,initialLabel||t('centerRelated'),' · ',tf(t,'mapCount',{n:candidates.length})),
					h('button',{type:'button',className:'at-tasklink',onClick:clearFilters},withIco('close',t('filterClear')))) : null,
				map ? h(DependencyMap,{key:slice+':'+text,t,tasks,rows,selectedId,decisions,onOpen:open,onMember,anchor:tasks.some(task=>task.id===anchor)?anchor:null,onAnchor:setAnchor}) :
				h('div',{className:'at-centerresults'},h('table', { className:'at-centertable' },
					h('thead', null, h('tr', null, ['taskDetail','centerAgent','centerProgress','centerReview','centerEvidence'].map(k=>h('th',{key:k,scope:'col'},t(k))))),
					h('tbody', null, rows.map(task => {
						const review = reviewLabel(task);
						const bucket=reviewBucket(task);
						const reviewer=bucket==='reviewAssigned' ? agents.find(person=>person.id===task.reviewTargetId) : null;
						const current = task.id === selectedId;
						return h('tr',{key:task.id,'data-current':current || undefined},h('td',null,
							h('button',{type:'button',className:'at-tasklink at-rowtitle','aria-expanded':current,'aria-controls':current ? 'at-task-inspector' : undefined,onClick:e=>open(task,e)},'#'+taskNo(task)+' '+task.title),links(task)),
							h('td',{'data-label':t('centerAgent')},task.assignee ? h(MemberLink,{t,name:task.assignee,size:20,human:task.assigneeId==='mem_human',onClick:e=>onMember(task.assigneeId,e)}) : '—'),
							h('td',{'data-label':t('centerProgress')},h('button',{type:'button',key:task.status,className:'at-tasklink at-statusjump',title:t('mapReplay'),onClick:e=>open(task,e,'replay')},
								h(StatusPill,{t,status:task.status,needsHumanQa:task.needsHumanQa}),task.blocked?h('small',null,t('blocked')):null)),
							h('td',{className:'at-review-cell','data-label':t('centerReview'),'data-reviewer':task.reviewTargetId??undefined},
								review ? h('div',null,
									reviewer ? h(MemberLink,{t,className:'at-review-member',name:reviewer.name,avatar:reviewer.avatar,size:20,onClick:e=>onMember(reviewer.id,e)})
										: bucket==='reviewAssigned' ? task.reviewTargetName : null,
									bucket==='reviewWaiting' ? h('span',{className:'at-review-wait'},t('reviewWaiting')) : null,
									h('button',{type:'button',className:'at-tasklink at-review-history',onClick:e=>open(task,e,'reviews')},t(review))) : '—'),
							h('td',{'data-label':t('centerEvidence')},task.evidenceCount?h('button',{type:'button',className:'at-tasklink at-evidence-count',title:t('centerEvidence'),onClick:e=>open(task,e,'evidence')},task.evidenceCount):'—'));
					})))),!rows.length ? h('p',{className:'at-filternote'},outside || !text && (initialIds || slice!=='all') ?
						[t('centerFiltered'),' ',h('button',{key:'clear',type:'button',className:'at-tasklink',onClick:clearFilters},t('filterClear'))] : t(text?'centerDispatchHint':'emptyBoardTitle')) : null);
		}
		function BoardColumn({ t, status, items, tasks, selected, follows, doneOpen, onToggleDone, onOpen, onToggleFollow, board }) {
			const meta = statusMeta(status);
			const isDone = status === 'done';
			const shown = isDone && !doneOpen ? [] : items;
			return h('section', { className: cx('at-col', 'at-col-' + status),id:'at-lane-'+status,'data-visible':board.lane===status,
				role: 'group', 'aria-label': tf(t, 'columnAria', { title: t(meta.label), n: items.length }) },
				h('div', { className: 'at-colhead' },
					h('span', { className: 'at-coltitle' }, t(meta.label)),
					items.length ? h('button', { type:'button',className:'at-colcount at-tasklink', 'aria-label':tf(t,'columnAria',{title:t(meta.label), n:items.length}),
						onClick: () => board.onStatus(status) }, items.length) : h('span',{className:'at-colcount'},0),
					isDone && items.length ? h('button', { className: 'at-coltoggle', type: 'button', 'aria-expanded': doneOpen, onClick: onToggleDone }, doneOpen ? t('collapseDone') : t('expandDone')) : null,
				),
				!items.length ? h('div', { className:'at-colempty' }, t('emptyColumn')) :
				shown.length ? h('div',{className:'at-colcards'},shown.map((card) => h(TaskCard, {
					key: card.id,
					t,
					card,
					tasks,
					variant: 'board',
					board,
					selected: selected === card.id,
					following: follows(card),
					onOpen,
					onToggleFollow,
				}))) : null);
		}

		function Board({ t, tasks, selected, follows, doneOpen, onToggleDone, onOpen, onToggleFollow, filter, onClearFilter, q1Extra, onBackMain, onOpenInbox, agents, onMember, onEvidence, onDrill, quadrants }) {
			const [choice,choose] = React.useState(null);
			const filtered = boardTasks(tasks, filter, quadrants)
				.slice()
				.sort((left, right) => (right.number ?? 0) - (left.number ?? 0));
			const filterName = filter === 'all' ? '' : t(STATUS[filter]?.label ?? QUADRANTS.find((quadrant) => quadrant.key === filter)?.name ?? 'q4Title');
			const lanes = ['pending','in_progress','pending_acceptance','done'].map(status=>({status,items:filtered.filter(task=>task.status===status)}));
			const board = {
				lane:choice?.filter===filter ? choice.status : lanes.find(row=>row.items.length)?.status ?? 'pending',
				agents: new Map(agents.map(agent=>[agent.id,agent])), byId:new Map(tasks.map(task=>[task.id,task])), onMember, onEvidence,
				onStatus:status => onDrill({status, board:filter, label:[filter !== status && filterName, t(statusMeta(status).label)].filter(Boolean).join(' · ')}),
			};
			const bar = filter === 'all' ? null : h('div', { className: 'at-boardbar', role: 'status' },
				h('span', { className: 'at-filterchip' }, tf(t, 'filterLabel', { name: filterName }) + ' · ' + tf(t, 'itemCount', { n: filtered.length })),
				filter === 'q1' && q1Extra > 0 ? h('button', { type:'button',className: 'at-filternote at-tasklink',onClick:onOpenInbox }, tf(t, 'filterInboxExtra', { n: q1Extra })) : null,
				h('button', { className: 'at-btn at-btn-quiet at-filterclear', type: 'button', onClick: onClearFilter }, t('filterClear')));
			if (!filtered.length) {
				return h('div', { className: 'at-boardwrap', role: 'tabpanel', id: 'at-panel-board', 'aria-labelledby': 'at-tab-board' },
					bar,
					filter === 'all'
						? h(EmptyState, {
							t,
							icon: 'board',
							title: t('emptyBoardTitle'),
							body: t('emptyBoardBody'),
							action: { label: t('emptyBoardAction'), onClick: onBackMain },
						})
						: filter === 'q1' && q1Extra > 0
							? h(EmptyState, {
								t,
								icon: 'inbox',
								title: tf(t, 'filterInboxTitle', { n: q1Extra }),
								body: t('filterInboxBody'),
								action: { label: t('filterInboxAction'), onClick: onOpenInbox },
							})
							: h(EmptyState, {
								t,
								icon: 'board',
								title: t('filteredEmptyTitle'),
								body: t('filteredEmptyBody'),
								action: { label: t('filterClear'), onClick: onClearFilter },
							}));
			}
			return h('div', { className: 'at-boardwrap at-board-lanes', role: 'tabpanel', id: 'at-panel-board', 'aria-labelledby': 'at-tab-board' },
				bar,
				h('div',{className:'at-board-switch',role:'group','aria-label':t('boardTab')},lanes.map(({status,items})=>
					h('button',{key:status,type:'button','data-lane':status,'aria-controls':'at-lane-'+status,'aria-pressed':board.lane===status,
						onClick:()=>{ choose({filter,status}); if(status==='done' && !doneOpen) onToggleDone(); }},
					t(statusMeta(status).label),h('b',null,items.length)))),
				h('div', { className: 'at-board' }, lanes.map(({status,items}) => h(BoardColumn, {
					key: status,
					t,
					status,
					items,
					board,
					tasks,
					selected,
					follows,
					doneOpen: doneOpen,
					onToggleDone,
					onOpen,
					onToggleFollow,
				}))));
		}

		// Index only the currently loaded snapshot. During a project switch, do not treat the previous project's tasks or members as current results.
		function QuickFind({ t, data, projectId, onClose, onProject, onInbox, onFindTab, onFindTask, onFindMember, onFindTeam, onFindDispatch }) {
			const [query, setQuery] = React.useState('');
			const [kind, setKind] = React.useState('all');
			const [cursor, setCursor] = React.useState(null);
			const [limit, setLimit] = React.useState(40);
			const input = React.useRef(null);
			const results = React.useRef(null);
			const local = projectId && data.project?.id === projectId && !data.project.archived;
			const needle = query.trim().toLowerCase();
			const filters = [['all','centerAll'], ['project','projects'], ...(local ? [['task','findTask'],['member','findMember']] : []), ['place','findPlace']];
			const selected = filters.some(([key])=>key===kind) ? kind : 'all';
			const items = [];
			const add = (group,id,title,icon,detail,open,alias='',agent) => {
				if (!open || (selected !== 'all' && group !== selected)) return;
				const name = title.toLowerCase();
				const extra = alias.toLowerCase();
				if (needle && !name.includes(needle) && !extra.includes(needle)) return;
				const score = !needle || name === needle || extra === needle ? 0 : name.startsWith(needle) || extra.startsWith(needle) ? 1 : 2;
				items.push({id,title,icon,detail,open,score,agent});
			};
			if (local) {
				add('place','action:dispatch',t('quickTask'),'plus',data.project.name,onFindDispatch);
				for (const [key,label,icon] of PROJECT_TABS) add('place','tab:'+key,t(label),icon,data.project.name,()=>onFindTab(key));
			}
			add('place','tab:inbox',t('inbox'),'inbox',t('findPlace'),onInbox);
			for (const [key,label,icon] of TEAM_TABS) add('place','team:'+key,t(label),icon,t('teamManagement'),()=>onFindTeam(key),t('teamManagement'));
			for (const project of data.projects) if (project.id && project.name && !project.archived) {
				add('project','project:'+project.id,project.name,'folder',t(project.id===projectId?'findHere':'projects'),()=>onProject(project));
			}
			if (local) {
				for (const agent of data.agents) if (agent.id && agent.name && agent.status!=='retired' && agent.kind!=='human') {
					add('member','member:'+agent.id,agent.name,'users',agent.role||t('findMember'),()=>onFindMember(agent),agent.role??'',agent);
				}
				for (const task of data.tasks) if (task.id && !task.tombstone) {
					const ref = '#'+taskNo(task);
					const label = task.title ?? '';
					add('task','task:'+task.id,ref+' '+label,'file',t(statusMeta(task.status).label),()=>onFindTask(task),needle.startsWith('#') ? ref : label);
				}
			}
			if (needle) items.sort((a,b)=>a.score-b.score);
			const active = Math.max(0,items.findIndex(item=>item.id===cursor));
			React.useLayoutEffect(()=>{
				if (!cursor) results.current?.scrollTo?.(0,0);
				else results.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});
			},[cursor,active,selected,query]);
			const reset = () => { setCursor(null); setLimit(40); };
			const choose = item => { if (item) { onClose(); item.open(); } };
			const keyDown = event => {
				if (event.defaultPrevented || event.nativeEvent?.isComposing || event.isComposing || event.keyCode===229 ||
					event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
				if (!['ArrowDown','ArrowUp','Enter','Escape'].includes(event.key)) return;
				event.preventDefault();
				event.stopPropagation();
				if (event.key==='Escape') return onClose();
				if (event.key==='Enter') return choose(items[active]);
				if (!items.length) return;
				const next = Math.min(items.length-1, Math.max(0,active+(event.key==='ArrowUp'?-1:1)));
				if (next>=limit) setLimit(next+40);
				setCursor(items[next].id);
			};
			return h(Modal,{open:true,onClose,title:t('findOpen'),closeLabel:t('close'),
				className:'at-workbench-dialog at-find-dialog',contentClassName:'at-dialog-content'},
				h('div',{className:'at-find-panel'},
					inputControl({className:'at-marketsearch at-find-input',type:'text',autoFocus:true,ref:input,value:query,
						role:'combobox','aria-autocomplete':'list','aria-controls':'at-find-list','aria-expanded':true,
						'aria-activedescendant':items.length ? 'at-find-row-'+active : undefined,'aria-label':t('findOpen'),
						placeholder:t(selected==='project'?'projectFind':'findHint'),autoComplete:'off',
						onChange:e=>{setQuery(e.target.value);reset();},onKeyDown:keyDown}),
					h('div',{className:'at-mode',role:'group','aria-label':t('findOpen')},filters.map(([key,label])=>
						h('button',{key,type:'button','aria-pressed':selected===key,'data-find-kind':key,
							onClick:()=>{setKind(key);reset();input.current?.focus();}},t(label)))),
					h('div',{className:'at-find-results',ref:results,id:'at-find-list',role:'listbox','aria-label':t('findOpen'),
						onScroll:e=>{const el=e.currentTarget;if (items.length>limit && el.scrollTop+el.clientHeight>=el.scrollHeight-64) setLimit(limit+40);}},
						items.slice(0,Math.max(limit,active+1)).map((item,index)=>h('button',{type:'button',role:'option',tabIndex:-1,
							id:'at-find-row-'+index,key:item.id,'data-find-id':item.id,className:'at-find-result','aria-selected':index===active,
							title:item.title+' · '+item.detail,onMouseDown:event=>event.preventDefault(),onClick:()=>choose(item)},
							item.agent ? h(Avatar,{name:item.agent.name,avatar:item.agent.avatar,size:20}) : h(Ico,{name:item.icon,size:17}),
							h('span',{className:'at-find-title'},item.title),h('small',null,item.detail))),
						!items.length ? h('div',{className:'at-colempty',role:'status'},t(selected==='project'?'projectNoMatch':'findNone')) : null),
					h('div',{className:'at-find-help'},h('span',{role:'status'},tf(t,'itemCount',{n:items.length})),h('span',null,t('findKeys')))));
		}

		function ProjectList({ t, projects, archived, activeId, onProject, onNewProject, onFindOpen }) {
			const row = project => h(ProjectRow, {
				key: project.id, t, project, active: !project.archived && project.id === activeId,
				onSelect:onProject,
			});
			return h('section', { className: 'at-project-list', 'aria-label': t('projectsAria') },
				h('div', { className: 'at-h' },
					h('span', null, t('projects')), h('span', null, projects.length),
					onNewProject ? h('button', { type: 'button', className: 'at-btn at-btn-small', 'aria-label': t('newProject'), onClick: onNewProject },
						withIco('folderPlus', t('newProject'), 13)) : null),
				onFindOpen ? h('button',{className:'at-btn at-find-open',type:'button','data-find-open':true,'aria-haspopup':'dialog',
					title:t('findHint'),onClick:onFindOpen},withIco('search',t('findOpen'),15),h('kbd',{'aria-hidden':true},'G F')) : null,
				projects.length ? h('div', { className:'at-tree', role:'tree', 'aria-label':t('projectsAria') }, projects.map(row))
					: h('div', { className:'at-colempty', role:'status' }, t('projectEmptyTitle')),
				archived.length ? h('details', { className:'at-archived' },
					h('summary', null, withIco('chevron', tf(t, 'archivedCount', { n: archived.length }), 12)),
					h('div', { className:'at-tree', role:'tree', 'aria-label':tf(t,'archivedCount',{n:archived.length}) }, archived.map(row))) : null);
		}

		function ProjectRow({ t, project, active, onSelect }) {
			const onKeyDown = (event) => {
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					onSelect(project);
					return;
				}
				if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
				event.preventDefault();
				const nodes = Array.from(event.currentTarget.parentElement.querySelectorAll('[role="treeitem"]'));
				const index = nodes.indexOf(event.currentTarget);
				const next = nodes[index + (event.key === 'ArrowDown' ? 1 : -1)];
				if (next) next.focus();
			};
			return h('div', {
				className: cx('at-prow', active && 'at-on'),
				role: 'treeitem',
				'aria-level': 1,
				'aria-selected': Boolean(active),
				tabIndex: 0,
				title: project.name,
				onClick: () => onSelect(project),
				onKeyDown,
			},
			h(Ico, { name: project.archived ? 'archive' : 'folder', size: 15 }),
			h('span', { className: 'at-prowtitle' }, project.name),
			!project.archived && project.runState === 'stopped' ? h('small', null, t('statePaused')) : null,
			active ? h(Ico, { name:'check', size:13 }) : null);
		}

		function AgentRow({ t, agent, selected, onAgentMore, onAgentChat, onMember, taskCount }) {
			const statusText = t(AGENT_STATUS[agent.status] ?? 'agentIdle');
			const config = agent.config ?? null;
			const model = config?.model ? config.model : t('agentDefaultModel');
			const context = Number.isFinite(config?.contextWindow) ? ' · ctx ' + Math.round(config.contextWindow / 1000) + 'k' : '';
			const version = Number.isFinite(agent.configVersion) && agent.configVersion > 0 ? ' · v' + agent.configVersion : '';
			const failure = agent.status === 'failed' ? (agent.lastFailure ?? null) : null;
			return h('div', { className: 'at-agent at-agent-session', role: 'listitem' },
				h('button', {
					className: 'at-agentmain',
					type: 'button',
					'aria-label': tf(t, 'agentOpen', { name: agent.name }),
					title: [tf(t,'agentOpen',{name:agent.name}),statusText,model+context+version].join(' · '),
					'aria-current': selected ? 'true' : undefined,
					onClick: (event) => onAgentChat(agent, event),
				},
					h('span',{className:'at-agentphoto'},h(Avatar, { name: agent.name, avatar:agent.avatar, size:onMember?38:30 }),
						h('span', { className: 'at-dot at-dot-' + (agent.status ?? 'idle'), 'aria-hidden': 'true' })),
					h('span', { className: 'at-agentmeta' },
						h('span', { className: 'at-agentname', title: agent.name }, agent.name),
						h('span', { className: 'at-agentrole', title: agent.role ?? '' },
							agent.role ?? '',
							agent.qa ? h('span', { className: 'at-qabadge' }, 'QA') : null),
						h('span', {
							className: 'at-agentconfig',
							title: [model + context + version, failure ? tf(t, 'agentFailure', { category: failure.category, n: failure.attempt }) : ''].filter(Boolean).join(' · '),
						},
							h('span', null, model + context + version),
							failure && !onMember ? h('span', { className: 'at-agentfail' }, t('agentFailureShort')) : null))),
				onMember ? h('button',{type:'button', className:'at-tasklink at-agent-work',onClick:e=>onMember(agent,e),
					'title':tf(t,'memberDetail',{name:agent.name}),'aria-label':tf(t,'memberDetail',{name:agent.name})+' · '+statusText+' · '+tf(t,'memberOpenWork',{n:taskCount})},
					h('span',{className:agent.status==='failed'?'at-agentfail':undefined},statusText),h('span',null,tf(t,'memberOpenWork',{n:taskCount})))
					: h('span', { className: 'at-sr' }, statusText),
				h('button', {
					className: 'at-agentmore',
					type: 'button',
					'aria-label': tf(t, 'memberProfileTitleName', { name: agent.name }),
					title: tf(t, 'memberProfileTitleName', { name: agent.name }),
					onClick: () => onAgentMore(agent),
				}, h(Ico, { name:'pen', size:14 })));
		}

		function AgentList({t,agents,tasks,activeId,onAgentChat,onAgentMore,onMember}) {
			const open = onMember ? tasks.filter(openWork) : [];
			return h('div',{className:onMember?'at-roster':'at-member-shortcuts',role:'list','aria-label':t(onMember?'agentsAria':'memberShortcuts')},
				agents.map(agent=>h(AgentRow,{key:agent.id,t,agent,selected:activeId===agent.id,onAgentChat,onAgentMore,onMember,
					taskCount:onMember ? open.filter(task=>memberOfTask(task,agent.id)).length : undefined})));
		}

		function TeamPulse({ t, agents, tasks, onOpen, onCancelAllPending, cancelBusy, onStatus, onMember }) {
			const active = tasks.filter(openWork).sort((a,b)=>workOrder.indexOf(a.status)-workOrder.indexOf(b.status) || recentFirst(a,b));
			if (!active.length && !agents.some(agent=>agent.status==='running')) return null;
			const pendingTasks = active.filter(task=>task.status==='pending');
			const counts = { in_progress: 0, pending: 0, pending_acceptance: 0 };
			for (const task of active) counts[task.status] += 1;
			const summary = Object.keys(counts).filter(status=>counts[status]).map(status =>
				h('button',{type:'button',key:status,className:'at-tasklink', onClick:()=>onStatus(status)},counts[status]+' '+t(statusMeta(status).label)));
			return h('section', { className: 'at-teampulse', 'aria-label': t('teamPulseTitle') },
				h('div', { className: 'at-teampulsehead' },
					h('span', { className: 'at-teampulsetitle' }, t('teamPulseTitle')),
					h('span', { className: 'at-teampulsecount' }, summary.length ? summary : t('teamPulseWorking')),
					// P1b: bulk cancel — the Human need not open each card (a confirmed cancellation experience pain point).
					pendingTasks.length > 0 && onCancelAllPending
						? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => onCancelAllPending(pendingTasks), disabled: cancelBusy === true, title: t('cancelAllHint') }, cancelBusy ? t('working') : tf(t, 'cancelAllPending', { n: pendingTasks.length }))
						: null),
				active.length
				? h('div', { className: 'at-teampulselist' }, active.slice(0,5).map(task=>{
					const member = agents.find(a=>a.id===(task.assigneeId ?? task.ownerId));
					return h('div',{key:task.id,className:'at-teampulserow'},
						h('button',{className:'at-teampulsetask',type:'button',onClick:event=>onOpen(task,event)},
							h('span',{className:'at-teampulseno'},'#'+taskNo(task)),
							h('span',{className:'at-teampulsetasktitle'},task.title),
							h(StatusPill,{t,status:task.status,needsHumanQa:task.needsHumanQa})),
						member ? h(MemberLink,{t,name:member.name,className:'at-teampulseowner',onClick:e=>onMember(member,e)})
							: h('span',{className:'at-teampulseowner'},task.assignee ?? task.owner ?? ''));
				})) : h('div', { className: 'at-teampulsehint' }, t('teamPulseStarting')));
		}

		function InboxDecision({ t, item, onSubmit }) {
			const questions = Array.isArray(item.ref?.questions) ? item.ref.questions : [];
			const [answers, setAnswers] = React.useState(() => questions.map(() => ''));
			const [note, setNote] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const setAnswer = (index, value) => setAnswers((prev) => prev.map((entry, i) => i === index ? value : entry));
			const recommendations = questions.map((question) => typeof question.recommendation === 'string' ? question.recommendation.trim() : '');
			const hasRecommendations = recommendations.some((value) => value !== '');
			const adoptAll = () => setAnswers((prev) => prev.map((entry, index) => recommendations[index] || entry));
			const complete = questions.every((question, index) => answers[index].trim() !== '');
			const submit = async () => {
				if (!complete || busy) return;
				setBusy(true);
				try {
					// R-06: optional supplementary note is archived with the decision in Thread/inbox.
					await onSubmit(item, questions.map((question, index) => ({ id: question.id, value: answers[index].trim() })), note.trim());
				} finally {
					setBusy(false);
				}
			};
			return h('div', { className: 'at-decision' },
				hasRecommendations ? h('div', { className: 'at-decisionhead' },
					h('span', { className: 'at-decisionhint' }, t('decisionAdoptHint')),
					h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: adoptAll }, t('decisionAdoptAll'))) : null,
				h('ol', { className: 'at-inboxquestions' }, questions.map((question, index) => h('li', { key: question.id ?? index },
					h('span', { className: 'at-inboxquestion' }, question.text),
					Array.isArray(question.options) && question.options.length
						? selectControl({ className: 'at-decisionselect', value: answers[index], onChange: (event) => setAnswer(index, event.target.value) },
							h('option', { value: '' }, t('decisionChoose')),
							question.options.map((option) => h('option', { key: option, value: option }, option)))
						: inputControl({ className: 'at-decisioninput', value: answers[index], placeholder: question.recommendation ?? t('decisionAnswer'), onChange: (event) => setAnswer(index, event.target.value) }),
					question.recommendation ? h('div', { className: 'at-decisionrecommend' },
						h('span', null, t('decisionRecommend') + ': ' + question.recommendation),
						h('button', { className: 'at-adopt', type: 'button', onClick: () => setAnswer(index, question.recommendation) }, t('decisionAdopt'))) : null))),
				areaControl({
					className: 'at-decisionnote',
					value: note,
					placeholder: t('decisionNotePlaceholder'),
					'aria-label': t('decisionNotePlaceholder'),
					onChange: (event) => setNote(event.target.value),
					rows: 2,
				}),
				h('button', { className: 'at-btn at-btn-primary at-btn-small', type: 'button', disabled: !complete || busy, onClick: submit }, busy ? t('saving') : t('decisionSubmit')));
		}

		/**
		 * People pool "Configure model": set one model for multiple selected members at once (across all projects they are in); the single-person entry uses this too (check just that one).
		 * Per-member settings in the profile remain as before.
		 */
		function PeopleModelDialog({ t, catalog, catalogError, people, initial, onApply, onClose }) {
			const [picked, setPicked] = React.useState(() => new Set(initial));
			const [provider, setProvider] = React.useState(catalog?.defaultModel?.provider ?? '');
			const [model, setModel] = React.useState(catalog?.defaultModel?.model ?? '');
			const [effort, setEffort] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const toggle = (name) => setPicked((prev) => { const next = new Set(prev); if (next.has(name)) next.delete(name); else next.add(name); return next; });
			const apply = async () => {
				if (busy || model === '' || picked.size === 0) return;
				setBusy(true);
				try { await onApply([...picked], { provider, model, ...(effort === '' ? {} : { reasoningEffort: effort }) }); } finally { setBusy(false); }
			};
			return h(ModalBack, { onClose, busy },
				h('div', { className: 'at-modal at-model-picker', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('peopleModelTitle') },
					h('h2', { className: 'at-modaltitle' }, withIco('layers', t('peopleModelTitle'), 16)),
					h('div', { className: 'at-modalactions' },
						h('button', { className: 'at-btn', type: 'button', onClick: onClose, disabled: busy }, withIco('close', t('cancel'))),
						h('button', { className: 'at-btn at-btn-primary', type: 'button', onClick: () => void apply(), disabled: busy || model === '' || picked.size === 0, title: model === '' ? t('peopleModelNeed') : '' }, withIco('check', busy ? t('saving') : tf(t, 'peopleModelPick', { n: picked.size })))),
					h('div', { className: 'at-modalmeta' }, t('peopleModelHint')),
					h('div', { className: 'at-fieldgrid3' },
						h(ModelFields, { t, catalog, provider, effort, onEffort: setEffort, model, onProvider: setProvider, onModel: setModel, error: catalogError })),
					h('div', { className: 'at-pane' },
						h('div', { className: 'at-tcpick' },
							h('span', { className: 'at-panetitle' }, t('peopleTitle') + ' · ' + picked.size + '/' + people.length),
							h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => setPicked(new Set(people.map((p) => p.name))) }, t('peopleModelAll')),
							h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => setPicked(new Set()) }, t('peopleModelNone'))),
						h('div', { className: 'at-peoplecheck' }, people.map((person) => h('label', { key: person.name, className: 'at-checkcard' },
							inputControl({ type: 'checkbox', checked: picked.has(person.name), onChange: () => toggle(person.name) }),
							h(Avatar, { name: person.name, human: false, size: 32 }),
							h('span', null, h('b', null, person.name + (person.role ? ' · ' + person.role : '')),
								h('small', null, (person.projects ?? []).map((row) => row.projectName).join(', ')))))))));
		}

		/**
		 * People pool overview (global layer, 11-Management view §2): aggregate identities across projects by "person".
		 * Data = GET /ai-team/api/people (read-only aggregation of each project ledger's members/tasks).
		 */
		function PeoplePage({ t, people, error, loading, onOpenProject, onRefresh, agents, projectId, onOpenPerson, onChatPerson, onWork, onConfigModel, onBindAlias, aliasDraft }) {
			const panel = {className:'at-stream',role:'tabpanel',id:'at-panel-people','aria-labelledby':'at-tab-people'};
			if (error) return h('div', panel,
				h('div', { className: 'at-streaminner',role:'alert' }, h(EmptyState, { t, icon: 'alert', title: t('peopleTitle'), body: tf(t, 'peopleLoadFailed', { message: error }),action:{label:t('retry'),onClick:onRefresh} })));
			// loading uses a center-region skeleton (in-flow rows), not a whole-page Skeleton — this component sits in
			// the at-center slot; a whole-page skeleton would nest a second workbench and interfere with container queries.
			if (loading && !people) {
				return h('div', { ...panel,'aria-busy':'true' },
					h('div', { className: 'at-streaminner' },
						h('div', { className: 'at-skel at-skel-line', style: { width: '40%' } }),
						h('div', { className: 'at-skel at-skel-line', style: { width: '70%' } }),
						h('div', { className: 'at-skel at-skel-line', style: { width: '55%' } })));
			}
			if (!people || people.length === 0) return h('div', panel,
				h('div', { className: 'at-streaminner' }, h(EmptyState, { t, icon: 'layers', title: t('peopleTitle'), body: t('peopleEmpty') })));
			return h('div', panel,
				h('div', { className: 'at-streaminner at-streamwide' },
					h('div', { className: 'at-peoplehead' },
						h('span', { className: 'at-peoplecount' }, loading ? t('loading') : tf(t, 'personCount', { n: people.length })),
						onConfigModel ? h('button', { className: 'at-btn at-btn-small at-btn-accent', type: 'button', onClick: () => onConfigModel(people.map((person) => person.name)) }, withIco('layers', t('peopleModelBatch'), 12)) : null,
						h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: onRefresh, disabled: loading }, withIco('sync', t('refresh'), 12))),
					onBindAlias ? h('details', { className: 'at-aliasbox' },
						h('summary', { className: 'at-peoplesum' }, h('span', { className: 'at-people-role' }, t('aliasTitle'))),
						h('div', { className: 'at-aliasrow' },
							inputControl({ className: 'at-decisioninput', value: aliasDraft?.name ?? '', placeholder: t('aliasSourcePlaceholder'), onChange: (event) => aliasDraft.onName(event.target.value) }),
							h('span', { className: 'at-people-role' }, '→'),
							inputControl({ className: 'at-decisioninput', value: aliasDraft?.target ?? '', placeholder: t('aliasTargetPlaceholder'), onChange: (event) => aliasDraft.onTarget(event.target.value) }),
							h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => onBindAlias(aliasDraft?.target ?? '') }, t('aliasBind'))),
						h('div', { className: 'at-modalmeta' }, t('aliasHint'))) : null,
					h('div', { className: 'at-peoplegrid' }, people.map((person) => {
						const load = row => row.activeTaskIds?.length ?? row.activeTasks;
						const badges = [
							tf(t, 'peopleProjects', { n: person.projects.length }),
							tf(t, 'peopleActiveTasks', { n: person.projects.reduce((total,row)=>total+load(row),0) }),
						];
						if (person.failures > 0) badges.push(tf(t, 'peopleFailure', { n: person.failures }));
						const local = person.projects.find(row=>row.projectId===projectId);
						const localMembers = !local ? [] : agents.filter(agent => local.memberIds?.includes(agent.id)
							?? (local.memberId ? local.memberId===agent.id : agent.name===person.name));
						const localHere = localMembers.length === 1 ? localMembers[0] : null;
						return h('div', { key: person.name, className: cx('at-pcard', person.failures > 0 && 'at-people-failed') },
							h('div', { className: 'at-pcardhead' },
								h(Avatar, { name: person.name, human: false, size: 40 }),
								h('span', { className: 'at-peoplename' }, person.name),
								person.role ? h('span', { className: 'at-people-role' }, person.role) : null),
							h('div', { className: 'at-peoplebadges' }, badges.join(' · ')),
							h('div', { className: 'at-peopleprojects' }, person.projects.map((row) => {
								const failed = row.lastFailure !== undefined && row.lastFailure !== null;
								const ids = row.memberIds ?? (row.memberId ? [row.memberId] : []);
								const single = ids.length === 1 && !row.talentPool;
								const count = load(row);
								return h('div', { key: row.projectId, className: 'at-peopleproject' },
									h('span', { className: 'at-peopleprojectname' }, row.projectName),
									row.talentPool
										? h('span', { className: 'at-peoplestate' }, t('talentPool'))
										: single ? h('button',{type:'button',className:'at-tasklink',disabled:loading,onClick:e=>onWork(person,row,ids,e)},
											t(AGENT_STATUS[row.status] ?? 'agentIdle'))
											: h('span', { className: 'at-peoplestate' }, t(AGENT_STATUS[row.status] ?? 'agentIdle')),
									h('span', { className: 'at-peopletasks' }, count > 0 && ids.length
										? h('button',{type:'button',className:'at-tasklink',disabled:loading,onClick:()=>onWork(person,row,ids)},tf(t,'peopleActiveTasks',{n:count}))
										: tf(t, 'peopleActiveTasks', { n: count })),
									failed ? h('span', { className: 'at-peoplefail', title: row.lastFailure.message ?? '' }, failureHuman(t, row.lastFailure.category)) : null,
									h('button', { className: 'at-btn at-btn-small at-iconbtn', type: 'button', title: t('peopleOpenProject'), 'aria-label': t('peopleOpenProject'), onClick: () => onOpenProject(row.projectId) }, h(Ico, { name: 'chevron', size: 12 })));
							})),
							h('div', { className: 'at-pcardfoot' },
								// R-03 unified entry: only within the current project can profile/direct message be opened directly (switch project first across projects).
								localHere ? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => onOpenPerson(localHere) }, withIco('user', t('memberProfileTitle'), 12)) : null,
								localHere && localHere.status !== 'retired' ? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => onChatPerson(localHere) }, withIco('reply', t('agentChat'), 12)) : null,
								onConfigModel ? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => onConfigModel([person.name]) }, withIco('layers', t('personModelBtn'), 12)) : null));
					}))));
		}

		/**
		 * R-01 onboarding three steps (embedded in the main stream of an empty project): set directory → meet members → first
		 * message. Completion state is stored in the session, not persisted (avoid new storage).
		 */
		function Onboarding({ t, project, agents, onSetWorkspace, onTeam, onAddAgent, onExample }) {
			const workspace = project?.workspacePath?.trim();
			const count = agents.filter(agent => agent.kind !== 'human' && agent.status !== 'retired').length;
			const step = (mark, done, label, action) => h('div', { className: cx('at-obstep', done && 'at-obdone') },
				h('span', { className: 'at-obmark', 'aria-hidden': 'true' }, done ? h(Ico, { name:'check', size:14 }) : mark),
				h('span', { className: 'at-oblabel' }, label),
				action ?? null);
			return h('div', { className: 'at-onboard', role: 'group', 'aria-label': t('obTitle') },
				h('h2', { className:'at-onboardtitle' }, withIco('flow', t('obTitle'), 17)),
				step('1', Boolean(workspace), t(workspace ? 'obStep1Done' : 'obStep1'),
					!workspace ? h('button', { className:'at-btn at-btn-small at-btn-primary', type:'button', onClick:onSetWorkspace }, withIco('folder', t('workspaceChoose'))) : null),
				step('2', count > 0, count ? tf(t,'obTeamReady',{ n:count }) : t('obStep2'),
					h('button', { className:cx('at-btn at-btn-small',workspace && !count && 'at-btn-primary'), type:'button', onClick:count ? onTeam : onAddAgent },
						withIco(count ? 'users' : 'userPlus', t(count ? 'teamManagement' : 'addAgent')))),
				step('3', false, t('obStep3'),
					h('button', { className:cx('at-btn at-btn-small',workspace && count > 0 && 'at-btn-primary'), type:'button', onClick:onExample }, withIco('pen', t('obFill')))));
		}

		// The ledger delivery seq may change before and after. Prefer the idempotency key of the same human message.
		const chatKey = row => row.correlationId ? 'direct:'+row.correlationId : 'session:'+row.seq;
		function MemberChat({ t, agent, projectId, drafts, runCommand, isCurrentProject, feed, paused, blocked }) {
			const key = JSON.stringify([projectId,agent.id]);
			const [history,setHistory] = React.useState(null);
			const [reading,setReading] = React.useState(false);
			const [failed,setFailed] = React.useState(false);
			const [draft,setDraft] = React.useState(()=>drafts.get(key) ?? {text:''});
			const box = React.useRef(null);
			const anchor = React.useRef(null);
			const rows = history?.messages ?? [];
			const follow = useFollowLatest({key:history?.sessionId,shown:true,count:rows.length-(history?.prepended ?? 0),
				tail:rows.length ? chatKey(rows[rows.length-1]) : ''});
			React.useLayoutEffect(()=>{
				const el = follow.ref.current;
				if (anchor.current && el) {
					el.scrollTop = anchor.current.top + el.scrollHeight - anchor.current.height;
					follow.onScroll({currentTarget:el});
				}
				anchor.current = null;
			},[history]);
			// Read only on the current member page. Background events merge into the next read, not interrupting a user paging.
			React.useEffect(()=>{
				const url = '/ai-team/api/projects/'+encodeURIComponent(projectId)+'/members/'+encodeURIComponent(agent.id)+'/history';
				const controller = new AbortController();
				let current = null, busy = false, again = false;
				async function read(before) {
					if (busy) { if (!before) again = true; return; }
					busy = true;
					setReading(true);
					try {
						const response = await fetch(url+(before?'?before='+encodeURIComponent(before):''),{
							headers:{accept:'application/json'},cache:'no-store',signal:controller.signal,
						});
						if (response.status===409 && before) { current=null; setHistory(null); again=true; return; }
						if (!response.ok) throw new Error('HTTP '+response.status);
						const next = await response.json();
						if (controller.signal.aborted) return;
						if (next.projectId!==projectId || next.memberId!==agent.id || !Array.isArray(next.messages)) throw new Error('history mismatch');
						if (current && next.sessionId===current.sessionId) {
							if (before) {
								const known = new Set(current.messages.map(chatKey));
								const older = next.messages.filter(row=>!known.has(chatKey(row)));
								const el = follow.ref.current;
								if (el) anchor.current = {top:el.scrollTop,height:el.scrollHeight};
								next.messages = older.concat(current.messages);
								next.prepended = (current.prepended ?? 0)+older.length;
							} else {
								const first = next.messages[0];
								const overlap = first ? current.messages.findIndex(row=>chatKey(row)===chatKey(first)) : -1;
								if (overlap>=0) {
									const visible = new Set(next.messages.map(chatKey));
									next.messages = current.messages.slice(0,overlap).filter(row=>!visible.has(chatKey(row))).concat(next.messages);
									next.prepended = current.prepended;
									next.nextBefore = current.nextBefore;
								}
							}
						}
						current = next;
						setHistory(next);
						setFailed(false);
					} catch {
						if (!controller.signal.aborted) setFailed(true);
					} finally {
						busy = false;
						if (!controller.signal.aborted) {
							if (again) { again=false; void read(); }
							else setReading(false);
						}
					}
				}
				feed.current = {read, box, notify(project,member){
					if (project!==projectId || member && member!==agent.id) return;
					setDraft(drafts.get(key) ?? {text:''});
					void read();
				}};
				void read();
				return ()=>{ controller.abort(); feed.current=null; };
			},[key,agent.sessionId]);

			const edit = text => {
				const value = {text};
				drafts.set(key,value);
				setDraft(value);
			};
			const tooLong = draft.text.trim().length>16000;
			async function send() {
				const body = draft.text.trim();
				if (!body || blocked || tooLong || drafts.get(key)?.busy || !isCurrentProject()) return;
				const correlationId = draft.correlationId ?? requestKey('direct');
				const request = {text:draft.text,correlationId,busy:true};
				drafts.set(key,request);
				setDraft(request);
				try {
					await runCommand('member.message',{memberId:agent.id,sessionId:history ? history.sessionId : agent.sessionId ?? null,
						body,direct:true},projectId,correlationId);
					drafts.delete(key);
				} catch (error) {
					drafts.set(key,{text:draft.text,correlationId,error:tf(t,'sendFailed',{message:error?.message ?? String(error)})});
				}
				// The receipt may arrive after switching members, returning to the workbench, or re-entering the same member.
				feed.current?.notify(projectId,agent.id);
				requestAnimationFrame(()=>{
					if (!document.querySelector(modalSelector) && document.activeElement===document.body) box.current?.focus({preventScroll:true});
				});
			}
			const error = draft.error || (tooLong ? t('memberLimit') : blocked);
			return h('section',{className:'at-memberchat','aria-label':tf(t,'agentOpen',{name:agent.name})},
				h('div',{className:'at-chatlog',ref:follow.ref,onScroll:follow.onScroll,role:'log','aria-busy':reading},
					h('div',{className:'at-chatlines'},
						h('div',{className:'at-chatbar'},
							h('span',null,history?.nextBefore ? h('button',{className:'at-tasklink at-chatolder',type:'button',disabled:reading,
								onClick:()=>feed.current?.read(history.nextBefore)},t('memberEarlier')) : null),
							h('button',{className:'at-tasklink at-chatrefresh',type:'button',disabled:reading,title:t('refresh'),'aria-label':t('refresh'),
								onClick:()=>feed.current?.read()},h(Ico,{name:'sync',size:14}))),
						!rows.length && !failed ? h('div',{className:'at-chatempty'},history ? [
							h(Avatar,{key:'avatar',name:agent.name,avatar:agent.avatar,size:56}),
							h('strong',{key:'name'},tf(t,'memberStart',{name:agent.name})),
							h('span',{key:'hint'},t(history.sessionId?'memberEmpty':'memberStartHint')),
						] : t('loading')) : null,
						rows.map(row=>{
							const human = row.role==='user';
							return h('article',{key:chatKey(row),className:cx('at-chatrow', human && 'at-chatmine')},
								human ? null : h(Avatar,{name:agent.name,avatar:agent.avatar,size:32}),
								h('div',{className:'at-chatcontent'},
									h('div',{className:'at-chatmeta'},
										h('strong',null,human ? t('you') : agent.name),
										h('time',{dateTime:iso(row.at)},fmtDateTime(row.at)),
										human && row.delivery ? h('span',{className:row.delivery==='failed'?'at-agentfail':undefined},t('memberDelivery_'+row.delivery)) : null),
									h(MessageBody, { t, className: 'at-msgt', text: row.text })));
						}))),
				h(JumpToLatest,{t,unseen:follow.unseen,onJump:follow.jump}),
				failed ? h('div',{className:'at-chatnotice',role:'alert'},t('memberReadError'),
					h('button',{className:'at-tasklink',type:'button',disabled:reading,onClick:()=>feed.current?.read()},t('retry'))) : null,
				error || paused ? h('div',{className:cx('at-chatnotice',error && 'at-agentfail'),role:error?'alert':'status'},error || t('memberPaused')) : null,
				h(Composer,{t,mode:'member',recipient:agent.name,draft:draft.text,inputRef:box,onDraft:edit,onSend:send,
					disabled:!!blocked || !!draft.busy,blocked:tooLong}));
		}

		function MemberView({ t, agent, tasks, project, page, onPage, chat, onBack, onOpenTask, onSession, onOpenProfile }) {
			const [status,setStatus] = React.useState('all');
			const filtered = tasks.filter(task=>status==='all' || task.status===status).sort(recentFirst);
			const roles = task => [task.ownerId===agent.id && t('taskOwner'),task.assigneeId===agent.id && t('taskAssignee'),
				(task.reviewTargetId===agent.id || task.reviewerId===agent.id) && t('centerReviewer')].filter(Boolean).join(' · ');
			const meta = [project?.name,agent.role,agent.qa && 'QA',t(AGENT_STATUS[agent.status] ?? 'agentIdle'),agent.config?.model].filter(Boolean).join(' · ');
			return h('div', { className: 'at-memberview' },
				h('div', { className: 'at-memberviewhead' },
					h('button', { className:'at-btn at-btn-small at-memberback',type:'button',autoFocus:page!=='chat' || !!chat.blocked,onClick:onBack,'aria-label':t('back'),title:t('back') },h(Ico,{name:'back'})),
					h('span',{className:'at-agentphoto'},h(Avatar,{name:agent.name,avatar:agent.avatar,size:36}),
						h('span',{className:'at-dot at-dot-'+(agent.status ?? 'idle'),'aria-hidden':'true'})),
					h('div', { className: 'at-memberviewid' },
						h('strong',{title:agent.name},agent.name),h('span',{title:meta},meta)),
					h('div',{className:'at-mode at-membernav',role:'group','aria-label':agent.name},
						[['chat','chat',t('memberChatTab')],['tasks','board',t('memberTasks')+' '+tasks.length]].map(([id,icon,name])=>
							h('button',{type:'button',key:id,'data-member-page':id,'aria-pressed':page===id,onClick:()=>onPage(id)},withIco(icon,name,14)))),
					h('div',{className:'at-memberviewactions'},
						h('button',{className:'at-btn at-btn-small at-memberprofile',type:'button',onClick:()=>onOpenProfile(agent),title:t('memberProfileTitle'),'aria-label':t('memberProfileTitle')},
							h(Ico,{name:'user'}),h('span',null,t('memberProfileTitle'))),
						agent.sessionId ? h('button',{className:'at-btn at-btn-small at-memberoriginal',type:'button',onClick:()=>onSession(agent.sessionId),title:t('memberOriginal'),'aria-label':t('memberOriginal')},
							h(Ico,{name:'external'}),h('span',null,t('memberOriginal'))) : null)),
				page==='chat' ? h(MemberChat,{key:agent.sessionId ?? '',t,agent,...chat}) :
				h('div', { className: 'at-memberviewbody' },
					h('div', { className:'at-memberviewsub',role:'group','aria-label':t('memberTasks') }, ['all',...Object.keys(STATUS)].map(key=>{
						const count = key==='all' ? tasks.length : tasks.filter(task=>task.status===key).length;
						if (!count && key!=='all' && status!==key) return null;
						return h('button',{key,type:'button', className:'at-btn at-btn-small','aria-pressed':status===key, onClick:()=>setStatus(key)},
							t(key==='all'?'memberTasks':statusMeta(key).label)+' · '+count);
					})),
					filtered.length
						? h('div', { className: 'at-membertasklist' }, filtered.map((task) => h('button', {
							key: task.id,
							className: 'at-membertask',
							type: 'button',
							onClick: event => onOpenTask(task, event),
						},
							h('span', { className: 'at-membertaskno' }, '#' + taskNo(task)),
							h('span', { className: 'at-membertasktitle' }, task.title),
							h(StatusPill, { t, status: task.status, needsHumanQa: task.needsHumanQa }),
							h('span', { className: 'at-membertaskmeta' }, roles(task)))))
						: status !== 'all' ? h('p',{className:'at-filternote'}, t('centerFiltered'))
						: h(EmptyState, { t, title: t('memberNoTasks'), body: t('memberNoTasksBody'), compact: true })));
		}

		function LeftPanel({ t, data, projectId, activeId, scope, inboxUnread, onInbox, teamActive, onTeam, onProject, onNewProject, onFindOpen, onAgentMore, onAgentChat }) {
			const projects = data.projects.filter((project) => !project.archived);
			// The full roster and talent pool belong only to team management. Inside a project, keep direct session access for members collaborating now.
			const local = scope==='project' && projectId && data.project?.id===projectId && !data.project.archived;
			const activeAgents = local ? data.agents.filter(agent=>agent.status!=='retired') : [];
			const involved = new Set();
			if (local) for (const task of data.tasks) {
				if (!openWork(task)) continue;
				for (const id of taskMembers(task)) if (id) involved.add(id);
			}
			const shortcuts = activeAgents.filter(agent=>involved.has(agent.id) || agent.status==='running' || agent.status==='failed')
				.sort((a,b)=>Number(b.status==='running')-Number(a.status==='running')).slice(0,3);
			const archived = data.projects.filter((project) => project.archived);
			return h('div', null,
				h('nav', { className: 'at-nav', 'aria-label': t('navAria') },
					h('button', {
						className: cx('at-navrow', scope === 'inbox' && 'at-on'),
						type: 'button','data-nav':'inbox',
						'aria-current': scope === 'inbox' ? 'page' : undefined,
						'aria-label': inboxUnread ? tf(t, 'inboxUnread', { n: inboxUnread }) : t('inbox'),
						onClick: onInbox,
					}, h(Ico, { name: 'inbox' }), h('span', null, t('inbox')), inboxUnread > 0 ? h('span', { className: 'at-count' }, inboxUnread > 99 ? '99+' : inboxUnread) : null),
					h('button', {
						className: cx('at-navrow at-members-all', teamActive && 'at-on'),
						type: 'button','data-nav':'team',
						'aria-current': teamActive ? 'page' : undefined,
						onClick: onTeam,
					}, h(Ico, { name: 'users' }), h('span', null, t('teamManagement')),
						local ? h('span',{className:'at-count'},tf(t,'memberAll',{n:activeAgents.length})) : null),
					h('a', { className:'at-navrow', 'data-nav':'website', href:WEBSITE, target:'_blank', rel:'noopener noreferrer' },
						h(Ico, { name:'external' }), h('span', null, t('websiteGuide'))),
				),
				h(ProjectList, { t, projects, archived, activeId:projectId, onProject, onNewProject, onFindOpen }),
				shortcuts.length ? h('div', { className:'at-h' }, t('memberShortcuts')) : null,
				shortcuts.length ? h(AgentList,{t,agents:shortcuts,activeId,onAgentMore,onAgentChat}) : null);
		}

		function PromptEditor({ t, onClose }) {
			const [current, select] = React.useState('report');
			const [settings, setSettings] = React.useState(null);
			const [edits, setEdits] = React.useState({});
			const [error, setError] = React.useState('');
			const [saving, setSaving] = React.useState(false);
			async function request(options) {
				const response = await fetch('/ai-team/api/prompts', options);
				const body = await response.json();
				if (!response.ok) throw new Error(body.error?.message || t('promptError'));
				return body;
			}
			React.useEffect(() => {
				let live = true;
				request().then(data => { if (live) setSettings(data); }, () => { if (live) setError(t('promptError')); });
				return () => { live = false; };
			}, []);
			const draft = key => edits[key] ?? settings.values[key];
			const keys = Object.keys(settings?.defaults ?? {});
			const changed = keys.filter(key => draft(key).trim() !== settings.values[key]);
			const invalid = changed.filter(key => !draft(key).trim());
			const edit = value => setEdits(previous => ({ ...previous, [current]: value }));
			async function save() {
				const changes = Object.fromEntries(changed.map(key => [key, draft(key).trim() === settings.defaults[key] ? null : draft(key).trim()]));
				setSaving(true);
				setError('');
				try {
					await request({method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({revision:settings.revision, changes})});
					onClose();
				} catch (failure) {
					setSaving(false);
					setError(failure.message || t('promptError'));
				}
			}
			const custom = settings && draft(current).trim() !== settings.defaults[current];
			return h(Modal, {open:true, onClose:() => { if (!saving) onClose(); }, closeLabel:t('close'),
				title:t('teamPrompts'), description:t('promptScope'), className:'at-workbench-dialog at-prompt-dialog', contentClassName:'at-dialog-content',
				footer:h(React.Fragment,null,
					h(Button,{disabled:saving, onClick:onClose},t('cancel')),
					h(Button,{variant:'primary', disabled:saving || !changed.length || !!invalid.length, onClick:save},t('save')))},
				settings ? h('div',{className:'at-prompt-editor'},
					h('div',{className:'at-field at-prompt-select'},
						selectControl({'aria-label':t('teamPrompts'),value:current,onChange:event=>select(event.target.value)},
							keys.map(key=>h('option',{key,value:key},t('prompt_'+key)+(changed.includes(key)?' •':''))))),
					h('div',{className:'at-tcpick', role:'group', 'aria-label':t('teamPrompts')},keys.map(key =>
						h(Button,{key, size:'sm', variant:key===current?'outline':'ghost', 'aria-pressed':key===current, onClick:()=>select(key)},
							t('prompt_'+key), changed.includes(key) ? ' •' : null))),
					h('div',{className:'at-prompt-row'},
						h('label',{htmlFor:'at-prompt-text'},t('promptHint_'+current)),
						h(Tag,{tone:changed.includes(current)?'info':'quiet'},t(changed.includes(current)?'promptDirty':custom?'promptCustom':'promptDefault'))),
					h('div',{className:'at-field'},areaControl({key:current,id:'at-prompt-text',value:draft(current),maxLength:settings.maxLength,
						disabled:saving,onChange:event=>edit(event.target.value)})),
					h('div',{className:'at-prompt-row'},
						h(Button,{size:'sm',disabled:saving || !custom,onClick:()=>edit(settings.defaults[current])},t('promptReset')),
						h('span',{className:'at-modalmeta'},draft(current).length+' / '+settings.maxLength)),
					invalid.length ? h('div',{role:'alert',className:'at-modalerror'},t('prompt_'+invalid[0])+' · '+t('promptEmpty')) : null
				) : !error ? h('span',{role:'status'},t('loading')) : null,
				error ? h('div',{role:'alert',className:'at-modalerror'},error) : null);
		}

		function TeamManagementPage({ t, section, project, agents, tasks, onMember, switching, onAdd, onAgent, onChat, onRecruit, teams, selectedTeam, onSelectTeam, error, onLoad, onCompose, onDelete }) {
			const [editingPrompts,setEditingPrompts] = React.useState(false);
			const [search,setSearch] = useProjectValue(project?.id,'');
			const active = agents.filter((agent) => agent.status !== 'retired');
			const query = search.trim().toLowerCase();
			const shown = query ? active.filter(agent=>[agent.name,agent.role,agent.qa?'QA':''].join(' ').toLowerCase().includes(query)) : active;
			const retired = agents.filter((agent) => agent.status === 'retired');
			return h('div', { key:section,className:'at-stream',role:'tabpanel',id:'at-panel-'+section,'aria-labelledby':'at-tab-'+section },
				h('div', { className: 'at-streaminner at-streamwide' },
					section==='members' ? h('section', { className: 'at-pane', 'aria-labelledby': 'at-team-members' },
						h('div', { className: 'at-roster-tools' },
							h('h2', { id: 'at-team-members', className: 'at-panetitle' }, t('teamActiveProject'),project && !switching ? ' · '+active.length : null),
							project && !switching && (active.length>6 || search) ? inputControl({className:'at-marketsearch at-roster-search',type:'search',
								value:search,placeholder:t('memberSearch'),'aria-label':t('memberSearch'),onChange:e=>setSearch(e.target.value)}) : null,
							h(Button, { size:'sm', variant:'outline', 'aria-haspopup':'dialog', onClick:()=>setEditingPrompts(true) },t('teamPrompts')),
							project && !switching ? h(Button, { size:'sm',onClick:onAdd }, withIco('plus',t('addAgent'),12)) : null),
						editingPrompts ? h(PromptEditor,{t,onClose:()=>setEditingPrompts(false)}) : null,
						switching || !project ? h('div', { className:'at-modalmeta', role:'status' },t(switching?'loading':'teamNoActiveProject')) : h(React.Fragment, null,
							shown.length ? h(AgentList,{t,agents:shown,tasks,onAgentMore:onAgent,onAgentChat:onChat,onMember})
								: h('div', { className: 'at-modalmeta', role:'status' }, t(query?'memberEmpty':'emptyColumn')),
							retired.length ? h('details', { className: 'at-archived' },
								h('summary', null, tf(t, 'talentPoolCount', { n: retired.length })),
								retired.map((agent) => h('div', { key: agent.id, className: 'at-agent at-talented' },
									h(Avatar,{name:agent.name,avatar:agent.avatar}),
									h('div', { className:'at-agentmeta' },h('strong',null,agent.name),h('span',{className:'at-agentrole'},agent.role,agent.qa?' · QA':null)),
									h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => onRecruit(agent) }, t('recruit'))))) : null)) :
					h('section', { className: 'at-pane at-roster-presets', 'aria-label':t('teamPresets') },
						h('div',{className:'at-modalmeta'},t('teamPresetHint')),
						h('div', { className: 'at-tcpick' },
							h('button', { className: 'at-btn at-btn-small at-btn-accent', type: 'button', onClick: onCompose }, withIco('users', t('teamCompose'), 12)),
							h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: onLoad }, withIco('sync', t('refresh'), 12)),
							selectedTeam?.source === 'user' ? h('button', { className: 'at-btn at-btn-small at-btn-danger', type: 'button', onClick: () => void onDelete(selectedTeam) }, withIco('close', t('teamDelete'), 12)) : null),
						error ? h('div', { className: 'at-modalerror', role: 'alert' }, error) : null,
						teams === null ? h('div', { className: 'at-modalmeta', role: 'status' }, t('talentLoading'))
							: teams.length ? h('label', { className: 'at-field' }, h('span', null, t('projectTeam')),
								selectControl({ value: selectedTeam?.id ?? '', onChange: (event) => onSelectTeam(event.target.value) },
									teams.map((team) => h('option', { key: team.id, value: team.id }, team.name + ' · ' + team.members.length)))) : h('div', { className: 'at-modalmeta' }, t('teamNoPresets')),
						h(TeamPreview, { t, team:selectedTeam }))));
		}

		function ConvertForm({ t, project, task, thread, title, dod, onTitle, onDod, onCancel, onSubmit }) {
			const valid = Boolean(title.trim() && dod.trim());
			const onKeyDown = (event) => {
				if (!composingKey(event) && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
					event.preventDefault();
					if (valid) onSubmit();
				}
			};
			return h('form', {
				className: 'at-convert',
				role: 'dialog',
				'aria-labelledby': 'at-convert-title',
				onSubmit: (event) => { event.preventDefault(); if (valid) onSubmit(); },
				onKeyDown,
			},
			h('div', { className: 'at-converthead', id: 'at-convert-title' }, t('convertTitle')),
			h('label', { className: 'at-field' },
				h('span', null, t('titleLabel')),
				inputControl({ value: title, maxLength: 80, autoFocus: true, placeholder: t('convertNamePlaceholder'), onChange: (event) => onTitle(event.target.value) })),
			h('div', { className: 'at-fieldrow' },
				h('div', { className: 'at-field' }, h('span', null, t('owner')), h('div', { className: 'at-staticfield', title: project?.owner ?? t('unassigned') }, project?.owner ?? t('unassigned'))),
				h('div', { className: 'at-field' }, h('span', null, t('executor')), h('div', { className: 'at-staticfield' }, t('unassigned')))),
			h('label', { className: 'at-field' },
				h('span', null, t('convertDod')),
				areaControl({ value: dod, rows: 3, placeholder: t('convertDodPlaceholder'), onChange: (event) => onDod(event.target.value) })),
			h('div', { className: 'at-context' }, tf(t, 'convertContext', { n: taskNo(task), m: thread?.entries?.length ?? 0 })),
			h('div', { className: 'at-convertfoot' },
				h('button', { className: 'at-btn', type: 'button', onClick: onCancel }, t('convertCancel')),
				h('button', { className: 'at-btn at-btn-primary', type: 'submit', disabled: !valid }, t('convertSubmit'))));
		}

		function AcceptancePanel({ t, task, checked, onChecked, checks, onCheck, onAccept, onChanges }) {
			const submission = task.submission ?? null;
			const evidence = Array.isArray(submission?.evidence) ? submission.evidence : [];
			const audit = task.verification;
			return h('section', { className: 'at-accept', 'aria-labelledby': 'at-accept-title' },
				h('div', { className: 'at-accepthead' },
					h('span', { className: 'at-accepttitle', id: 'at-accept-title' }, t('acceptance')),
					h('span', { className: 'at-candidate' }, t('candidate')),
					h(StatusPill, { t, status: 'pending_acceptance', needsHumanQa: task.needsHumanQa })),
				task.needsHumanQa ? h('p', { className: 'at-kvbody' }, t(task.irreversible ? 'irreversibleHint' : 'humanQaHint'))
					: task.reviewTargetName ? h('p', { className: 'at-elig' }, tf(t, 'acceptAssigned', { name: task.reviewTargetName }))
					: task.reviewQueued ? h('p', { className: 'at-elig' }, t('reviewWaiting')) : null,
				h('div', { className: 'at-kv' },
					h('span', { className: 'at-kvlabel' }, t('resultSummary')),
					h('div', { className: 'at-kvbody' }, submission?.summary ?? t('noSummary'))),
				h('div', { className: 'at-kv' },
					h('span', { className: 'at-kvlabel' }, t('evidence')),
					h('div', { className: 'at-kvbody' }, evidence.length
						? h('ul', { className: 'at-evidence' }, evidence.map((entry, index) => {
							const item = typeof entry === 'string' ? { label: entry, ref: '' } : entry;
							return h('li', { key: index }, h(Ico, { name: 'check', size: 12 }), h('span', null, item.label), item.ref ? h('code', null, item.ref) : null);
						}))
						: t('noEvidence'))),
				h('div', { className: 'at-kv' },
					h('span', { className: 'at-kvlabel' }, t('diff')),
					h('div', { className: 'at-kvbody' }, submission?.diffStat ?? t('noDiff'))),
				audit ? h('div', { className: 'at-kv' },
					h('span', { className: 'at-kvlabel' }, t('submissionAudit')),
					h('div', { className: 'at-kvbody' },
						audit.issues.length ? audit.issues.join(' · ') : t('auditMatches'),
						h('div', null, [
							...(audit.files ?? []).filter(item => item.changed).map(item => item.file),
							...(audit.head ? ['HEAD=' + audit.head.slice(0, 12)] : []),
							...(audit.reports ?? []).map(item => item.file + ' · SHA256 ' + item.sha256.slice(0, 12)),
							...(audit.run?.gates ?? []).map(gate => gate.name + '=' + (gate.actual ?? '?')),
							...(audit.run ? ['EXIT=' + (audit.run.exitCode ?? '?')] : []),
						].join(' · ')))) : null,
				Array.isArray(task.qaChecklist) && task.qaChecklist.length > 0 ? h('div', { className: 'at-kv' },
					h('span', { className: 'at-kvlabel' }, t('qaChecklist')),
					h('div', { className: 'at-kvbody' }, task.qaChecklist.map((item, index) => h('label', { key: index, className: 'at-check' },
						inputControl({
							type: 'checkbox',
							checked: checks?.[index]?.passed === true,
							onChange: (event) => onCheck(index, event.target.checked),
						}),
						h('span', null, item))))) : null,
				task.irreversible ? h('div', { className: 'at-irrev' },
					h('p', null, t('irreversibleNote')),
					h('label', { className: 'at-check' },
						inputControl({ type: 'checkbox', checked, onChange: (event) => onChecked(event.target.checked) }),
						h('span', null, t('irreversibleCheck')))) : null,
				h('div', { className: 'at-acceptactions' },
					h('button', { className: 'at-btn', type: 'button', onClick: onChanges }, t('requestChanges')),
					h('button', {
						className: 'at-btn at-btn-primary',
						type: 'button',
						disabled: Boolean((task.irreversible && !checked) || audit?.issues.length),
						onClick: onAccept,
					}, task.irreversible ? t('acceptIrreversibleCta') : t('acceptCta'))));
		}

		function ConflictBanner({ t, thread, baseSeq, headSeq, onContinue }) {
			const changes = Array.isArray(thread?.changes) ? thread.changes.slice(0, 5) : [];
			return h('div', { className: 'at-conflict', role: 'alert' },
				h('div', { className: 'at-conflicttitle' }, t('conflictTitle')),
				h('div', { className: 'at-conflictnew' }, tf(t, 'conflictNew', { head: headSeq, n: headSeq - baseSeq })),
				changes.length ? h('ul', { className: 'at-conflictlist' }, changes.map((change) => h('li', { key: (change.seq ?? '') + ':' + (change.what ?? '') }, (change.who ?? '—') + ' #' + (change.seq ?? '') + ' ' + (change.what ?? '')))) : null,
				h('div', { className: 'at-conflictactions' },
					h('button', { className: 'at-btn at-btn-quiet', type: 'button', onClick: onContinue }, t('conflictContinue'))));
		}

		function DoneSummary({ t, task }) {
			const time = fmtDateTime(task.completedAt ?? task.updatedAt);
			const evidence = task.evidenceCount ?? task.submission?.evidence?.length;
			return h('section', { className: 'at-done' },
				h('div', { className: 'at-donehead' }, h(Ico, { name: 'check', size: 14 }), h('span', null, t('doneTitle'))),
				h('div', { className: 'at-donemeta' },
					time ? h('span', null, tf(t, 'doneAt', { time })) : null,
					task.acceptedBy ? h('span', null, tf(t, 'acceptedBy', { name: task.acceptedBy })) : null,
					evidence !== undefined ? h('span', null, tf(t, 'evidenceCount', { n: evidence })) : null),
				!time && !task.acceptedBy && evidence === undefined ? h('div', { className: 'at-donemeta' }, t('doneNoInfo')) : null,
				task.submission?.summary ? h('p', { className: 'at-donetext' }, task.submission.summary) : null);
		}

		function TaskDetail({ t, task, onLoadEvents, onMember }) {
			const qa = Array.isArray(task.qaChecklist) ? task.qaChecklist : [];
			const checks = new Map((task.qaChecks??[]).map(item=>[item.item,item.passed]));
			const passed = qa.filter(item=>checks.get(item)===true).length;
			const roles = [['taskOwner',task.ownerId,task.owner],['centerAgent',task.assigneeId,task.assignee],
				task.status==='pending_acceptance'
					? ['centerReviewer',task.reviewTargetId,task.reviewTargetName ?? (reviewBucket(task)==='reviewWaiting' ? t('reviewWaiting') : null)]
					: ['centerReviewer',task.reviewerId,task.acceptedBy]];
			return h('details', { className: 'at-taskdetail', open: task.status !== 'done' },
				h('summary', { className: 'at-taskdetailsum' }, t('taskDetail')),
				h('div', { className: 'at-taskdetailbody' },
					h('div',{className:'at-taskroles'},roles.map(([role,id,name])=>name?h('span',{key:role},t(role),' ',
						id && id!=='mem_human' && onMember ? h(MemberLink,{t,name,onClick:e=>onMember(id,e)}) : name):null)),
					h('div', { className: 'at-kv' },
						h('span', { className: 'at-kvlabel' }, t('resultDefinition')),
						h('div', { className: 'at-kvbody' }, task.resultDefinition || t('noSummary'))),
					qa.length > 0 ? h('details', { className: 'at-taskchecks' },
						h('summary', null,t('qaChecklist'),' · ', tf(t, 'qaProgress', { done: passed, total: qa.length })),
						qa.map((item,i)=>h('div',{key:i,'data-passed':checks.get(item)},
							h('span',{title:checks.has(item)?undefined:t('centerNotChecked')},checks.has(item)?checks.get(item)?'✓':'✕':'○'),item)),
						onLoadEvents && checks.size ? h('button',{type:'button',className:'at-tasklink',onClick:()=>onLoadEvents(task.id,'reviews')},t('centerChecks')) : null) : null,
					h('div', { className: 'at-kv' },
						h('span', { className: 'at-kvlabel' }, t('updated')),
						activityAt(task) && onLoadEvents ? h('button',{type:'button',className:'at-tasklink',onClick:()=>onLoadEvents(task.id,'timeline')},fmtDateTime(activityAt(task))) : '—')));
		}

		function TaskRelations({ t, task, tasks, onOpen }) {
			const downstream = tasks.filter(row=>row.blockedBy?.includes(task.id)).map(row=>row.id);
			if (!task.blockedBy?.length && !downstream.length) return null;
			const byId = new Map(tasks.map(row=>[row.id,row]));
			return h('div',{className:'at-relations'},
				h(TaskLinks,{t,task,byId,onOpen}),h(TaskLinks,{t,task,byId,onOpen,downstream}));
		}

		function TaskReplay({t, steps, label, onLocate, renderEvidence, author}) {
			const [cursor,setCursor] = React.useState(null);
			if (!steps.length) return h('p',null,t('replayEmpty'));
			const pos = Math.min(cursor ?? steps.length-1,steps.length-1);
			const event = steps[pos];
			const start = Math.max(0,Math.min(pos-3,steps.length-6));
			return h('section',{className:'at-replay','aria-label':t('mapReplay')},
				h('div',{className:'at-goal-pages'},
					h('span',null,t('mapReplay')+' · '+(pos+1)+' / '+steps.length),
					h('button',{type:'button',className:'at-btn',disabled:pos===0,onClick:()=>setCursor(pos-1)},t('replayBack')),
					h('button',{type:'button',className:'at-btn',disabled:pos===steps.length-1,onClick:()=>setCursor(pos+1)},t('replayNext'))),
				h('div',{className:'at-replaysteps'},steps.slice(start,start+6).map((row,i)=>h('button',{
					key:start+i,type:'button','aria-current':start+i===pos?'step':undefined,'data-past':start+i<pos,'data-kind':row.activity,
					onClick:()=>setCursor(start+i),title:label(row)+' · #'+row.seq+' · '+fmtDateTime(row.at),
				},(start+i+1)+' '+label(row)))),
				h('div',{'aria-live':'polite','aria-atomic':true},
					h('div',{className:'at-nodehead'},
						author(event),h('strong',{'data-activity':event.activity},label(event)),h('time',null,fmtDateTime(event.at))),
					h(MessageBody, { t, text: event.text }), (event.evidence??[]).map(renderEvidence)),
				h('div',{className:'at-nodefoot'},t('replayNote'),
					h('button',{type:'button',className:'at-tasklink',onClick:()=>onLocate(event)},t('replayOriginal')+' #'+event.seq)));
		}

		function TaskRecords({t, task, history, onLoadEvents, onMember}) {
			const [filter,setFilter] = React.useState(history.focus ?? 'timeline');
			const [target,setTarget] = React.useState(null);
			const root = React.useRef(null);
			// A live board update should not remount the record reader or reset its filter.
			React.useEffect(()=>{
				if(history.revision===task.revision && history.replies===task.replies)return;
				const timer=setTimeout(()=>onLoadEvents(task.id,filter,true),180);
				return ()=>clearTimeout(timer);
			},[task.revision,task.replies]);
			React.useEffect(()=>{
				if (history.focus && history.focus!=='timeline') root.current?.querySelector('.at-recordnav')?.scrollIntoView({block:'nearest'});
			},[history.focus]);
			React.useEffect(() => {
				if (target===null || !root.current) return;
				const record=root.current.querySelectorAll('[data-event-id]')[target];
				if (record) { record.open=true; record.querySelector('summary')?.focus(); }
				setTarget(null);
			},[target]);
			// Batch changes may share one ledger ID. Replay locates the original row; ordinary references still look up by event ID.
			const locate = row=>{setFilter('timeline');setTarget(history.events.indexOf(row));};
			const labels = {'task/created':'replayCreated','task/claimed':'replayClaimed','task/reassigned':'replayReassigned',
				'task/reopened':'replayReopened','task/cancelled':'stCancelled',submitted:'replaySubmitted',accepted:'replayAccepted',returned:'replayReturned'};
			const label = row => t(labels[row.activity ?? row.type]);
			const author = row => {
				const id=row.actor?.memberId;
				if(!row.author)return null;
				return id && id!=='mem_human' && onMember
					? h(MemberLink,{t,name:row.author,size:20,onClick:e=>onMember(id,e)})
					: h('span',null,h(Avatar,{name:row.author,size:20,human:row.actor?.kind==='human'}),' ',row.author);
			};
			const relation = id => h('button',{key:id,type:'button',className:'at-tasklink',onClick:e=>history.openRelated(id,e)},
				t('centerRelated')+' #'+(history.numbers[id]??id));
			const renderEvidence = (item,index) => h('div',{key:index,className:'at-kv'+(item.url?' at-evidence-file':'')},
				item.url ? h('a',{href:item.url,target:'_blank',rel:'noopener noreferrer'},withIco('file',item.label)) :
					item.label!==item.ref ? h('span',null,item.label) : null,
				!item.ref ? null : item.url && /^sha256:/i.test(item.ref) ? h('details',null,h('summary',null,'SHA-256'),h('code',null,item.ref)) :
					/^https?:\/\//i.test(item.ref) ? h('a',{href:item.ref,target:'_blank',rel:'noopener noreferrer'},item.ref) :
					history.numbers[item.ref] ? relation(item.ref) :
					history.events.some(row=>row.id===item.ref) ? h('button',{type:'button',className:'at-tasklink',onClick:()=>locate(history.events.find(row=>row.id===item.ref))},t('centerReference')) : h('code',null,item.ref),
				(item.taskIds??[]).filter(id=>id!==task.id).map(relation));
			const groups = {
				timeline:history.events,
				sources:history.events.filter(event=>event.source),
				discussions:history.events.filter(event=>event.taskId===task.id && event.type==='thread/posted'),
				replay:history.events.filter(event=>event.taskId===task.id && labels[event.activity ?? event.type]),
				evidence:history.events.filter(event=>event.evidence?.length),
				reviews:history.events.filter(event=>event.taskId===task.id && (event.activity || event.type.startsWith('review/'))),
			};
			const shown=groups[filter]??groups.timeline;
			const sessions = new Set([...(history.runs??[]),...(history.actions??[])].map(row=>row.sessionId).filter(Boolean));
			return h('details', {className:'at-events',open:true,ref:root},
				h('summary',{className:'at-actiontitle'},t('eventHistoryTitle')+' · '+history.events.length),
				h('div',{className:'at-recordnav'},[['timeline','replayAll'],['sources','centerSource'],['discussions','discuss'],['replay','mapReplay'],['evidence','centerEvidence'],['reviews','centerReview']].map(([key,name])=>
					h('button',{key,type:'button','data-records':key,'aria-pressed':key===filter,onClick:()=>{if(key!==filter){history.onRecord(null,false);setFilter(key);}}},t(name),h('small',null,' ',groups[key].length))),
					h('button',{type:'button',onClick:()=>onLoadEvents(task.id,filter)},t('refresh'))),
				history.stale ? h('p',{role:'status'},t('centerHistoryError')):null,
				filter==='timeline' && sessions.size ? h('details',null,h('summary',null,t('centerRuns')+' · '+sessions.size),
					[...sessions].map(id=>h('div',{key:id},
						h('button',{type:'button',className:'at-tasklink',onClick:()=>history.openSession(id)},t('centerRuns')+' '+id),
						(history.actions??[]).filter(row=>row.sessionId===id).map((row,i)=>h('p',{key:i},fmtTime(row.at)+' · '+row.action)),
						(history.runs??[]).filter(row=>row.sessionId===id && row.taskRefCount>1).map((row,i)=>h('p',{key:i},fmtTime(row.at)+' · '+t('centerSharedRun')))))) : null,
				filter==='timeline' && history.incompleteSessions ? h('p',null,t('centerSessionGap')) : null,
				filter==='replay' ? h(TaskReplay,{t,steps:shown,label,onLocate:locate,renderEvidence,author}) :
				!shown.length ? h('p',null,t('centerNoRecords')) : shown.map((event,i)=>{
					const submitted = event.submissionId && history.events.find(row=>row.id===event.submissionId && row.activity==='submitted' && row.taskId===event.taskId);
					return h('details',{key:filter+'-'+event.seq+'-'+i,className:'at-historyitem','data-event-id':event.id,
						onToggle:e=>{ if(e.currentTarget===e.target) history.onRecord(event,e.currentTarget.open); }},
						h('summary', null, event.author ? h(Avatar,{name:event.author,size:20,human:event.actor?.kind==='human'}) : null,
							(event.author??'')+' · #'+event.seq+' '+(event.source?t('centerSource'):labels[event.activity ?? event.type]?label(event):event.type==='thread/posted'?t('notifyThread'):event.type)+' · '+fmtTime(event.at)),
						event.actor?.memberId && event.actor.kind!=='human' ? author(event) : null,
						h(MessageBody, { t, text: event.text }), (event.relatedTasks??[]).map(relation),
						(event.refs ?? []).map(id => {
							const record = history.events.find(row => row.id === id);
							return record ? h('button',{key:id,type:'button',className:'at-tasklink',onClick:()=>locate(record)},t('centerReference')+' #'+record.seq) : null;
						}),
						(event.qaChecks??[]).map((check,i)=>h('p',{key:'qa-'+i},check.passed?'✓ ':'✕ ',check.item)),
						(Array.isArray(event.questions)?event.questions:[]).map((q,i)=>h('p',{key:'q-'+i},q.text,' ',q.options?.join(' / '))),
						(event.verification?.run?.gates??[]).map((gate,i)=>h('p',{key:'gate-'+i},gate.name,' · ',gate.actual??t('centerNotChecked'))),
						(event.verification?.issues??[]).map((issue,i)=>h('p',{key:'issue-'+i},issue)),
						event.verification || event.questions || event.decision || event.qaChecks ? h('details', null,
							h('summary',null,t('centerRecordDetail')), h('pre',null,JSON.stringify({verification:event.verification,questions:event.questions,decision:event.decision,qaChecks:event.qaChecks},null,2))) : null,
						submitted ? h('button',{type:'button',className:'at-tasklink',onClick:()=>locate(submitted)},t(event.submissionInferred?'centerPreviousSubmission':'notifyTaskSubmitted')+' #'+submitted.seq) : null,
						(event.evidence??[]).map(renderEvidence));
				}));
		}
		function ThreadPanel({ t, task, tasks, onOpen, onMember, thread, project, following, onToggleFollow, onClose, onChat, converting, convert, reply, onReplyChange, onReplySend, replyBase, onContinue, note, onDismissNote, acceptChecked, onAcceptChecked, qaChecks, onQaCheck, onAccept, onChanges, actions, panelRef, replyRef, taskEventsData, onLoadEvents }) {
			const headSeq = thread?.headSeq ?? thread?.entries?.length ?? 0;
			const stale = replyBase !== null && replyBase !== undefined && headSeq > replyBase;
			const entries = Array.isArray(thread?.entries) ? thread.entries : [];
			// #33 task records also open at the latest reply; switching tasks resets, and new replies follow based on whether at bottom.
			const threadFollow = useFollowLatest({
				key: task.id,
				shown: !converting,
				count: entries.length,
				tail: entries.length > 0 ? String(entries[entries.length - 1]?.seq ?? '') + '|' + task.status : task.status,
			});
			useFitTextarea(replyRef, reply);
			return h('aside', { id:'at-task-inspector', className: 'at-right', role: 'complementary', 'aria-label': t('threadAria')+' #'+taskNo(task), tabIndex: -1, ref: panelRef },
				h('div', { className: 'at-rhead' },
					h('div', { className: 'at-rh' },
						h('div', { className: 'at-rhmeta', title: t('thread') + ' · #' + taskNo(task) }, t('thread') + ' · #' + taskNo(task)),
						h('div', { className: 'at-rhtitle', title: task.title }, task.title)),
					h(FollowToggle, { t, taskNo: taskNo(task), following, onToggle: onToggleFollow }),
					onChat ? h('button', { className: 'at-rbtn', type: 'button', onClick: onChat }, t('threadChat')) : null,
					h('button', { className: 'at-rbtn', type: 'button', 'aria-expanded': Boolean(converting), onClick: convert.onOpen }, t('convert')),
					h('button', { className: 'at-rbtn at-iconbtn', type: 'button', 'aria-label': t('closeThread'), title: t('closeThread'), onClick: onClose }, h(Ico, { name: 'close', size: 14 }))),
				note ? h('div', { className: 'at-rnote', role: 'status' },
					h('span', { className: 'at-notetext' }, note),
					h('button', { className: 'at-noteclose', type: 'button', 'aria-label': t('dismiss'), title: t('dismiss'), onClick: onDismissNote }, h(Ico, { name: 'close', size: 12 }))) : null,
				converting
					? h(ConvertForm, { t, project, task, thread, title: convert.title, dod: convert.dod, onTitle: convert.onTitle, onDod: convert.onDod, onCancel: convert.onCancel, onSubmit: convert.onSubmit })
					: h('div', { className: 'at-rbody', ref: threadFollow.ref, onScroll: threadFollow.onScroll },
						stale ? h(ConflictBanner, { t, thread, baseSeq: replyBase, headSeq, onContinue }) : null,
						task.status === 'done' ? h(DoneSummary, { t, task }) : null,
						h(TaskDetail, { t, task, onMember, onLoadEvents }),
						h(TaskRelations,{t,task,tasks,onOpen}),
						entries.length
							? h('div', { className: 'at-tmsgs' }, entries.map((message, index) => h('div', { key: message.seq ?? index, className: 'at-tmsg' },
								h('div', { className: 'at-tmh' },
									h(Avatar,{name:message.author, human:message.actorKind==='human', size:20}),
									h('b', null, message.author ?? '—'),
									h('span', { className: 'at-tseq' }, '#' + (message.seq ?? index + 1)),
									h('time', { dateTime: iso(message.at) }, fmtTime(message.at))),
								h(MessageBody, { t, className: 'at-tmt', text: message.body }))))
							: h(EmptyState, { t, compact: true, title: t('threadEmptyTitle'), body: t('threadEmptyBody') }),
						task.status === 'pending_acceptance' ? h(AcceptancePanel, {
							t,
							task,
							checked: acceptChecked,
							onChecked: onAcceptChecked,
							checks: qaChecks,
							onCheck: onQaCheck,
							onAccept,
							onChanges,
						}) : null,
						actions.length ? h('section', { className: 'at-actions', 'aria-label': t('taskActions') },
							h('div', { className: 'at-actionhead' },
								h('span', { className: 'at-actiontitle' }, t('taskActions'))),
							h('div', { className: 'at-actionrow' }, actions.map((action) => h('button', {
								key: action.label,
								className: 'at-btn at-btn-quiet',
								type: 'button',
								onClick: action.onClick,
							}, action.label)))) : null,
						// The board loads on demand; the task center directly locates the selected record. The record panel refreshes after loading.
						onLoadEvents && (taskEventsData?.taskId!==task.id || taskEventsData.error) ? h('div', { className: 'at-actionrow at-eventsopen' },
							h('button', {
								className: 'at-btn at-btn-quiet',
								type: 'button',
								onClick: () => onLoadEvents(task.id),
							}, t('eventHistoryTitle'))) : null,
						taskEventsData?.error && taskEventsData.taskId === task.id ? h('div',{role:'status'},t('centerHistoryError')) : null,
						taskEventsData && !taskEventsData.error && taskEventsData.taskId === task.id ? h(TaskRecords,{key:task.id+':'+taskEventsData.request,t,task,history:taskEventsData,onLoadEvents,onMember}) : null),
				!converting ? h(JumpToLatest, { t, unseen: threadFollow.unseen, onJump: threadFollow.jump }) : null,
				!converting ? h('div', { className: 'at-rfoot' },
					h('div', { className: 'at-box at-rbox' },
						areaControl({
							value: reply,
							rows: 2,
							ref: replyRef,
							onMouseUp: (event) => rememberTextareaDrag(event.currentTarget),
							placeholder: (taskEventsData?.taskId===task.id && taskEventsData.active ? t('centerReference')+' #'+taskEventsData.active.seq+' · ' : '')+t('reply'),
							'aria-label': t('reply'),
							onChange: (event) => onReplyChange(event.target.value),
							onKeyDown: (event) => {
								if (!composingKey(event) && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
									event.preventDefault();
									onReplySend();
								}
							},
						}),
						h('div', { className: 'at-barrow' },
							h('span', { className: 'at-hint' }, headSeq ? tf(t, 'replyHint', { seq: replyBase ?? headSeq }) : t('replyHintNew')),
							h('button', { className: 'at-send', type: 'button', disabled: !reply.trim(), onClick: onReplySend }, t('send'))))) : null);
		}

		function Composer({ t, mode, recipient, draft, definition, qaChecklist, disabled, blocked, qaRequired, onQaRequired, onDefinition, onQaChecklist, onMode, onDraft, onSend, inputRef, agents, attachments, onAttach, onRemoveAttachment, prediction, onPrediction }) {
			const pending = Array.isArray(attachments) ? attachments : [];
			const discuss = mode !== 'task';
			const quick = mode === 'quick';
			const direct = mode === 'member';
			const keyboardHint=direct?'at-member-keyboard-hint':quick?'at-quick-keyboard-hint':'at-composer-keyboard-hint';
			const ready = discuss && pending.some((item) => item.status === 'ready');
			const canSend = !disabled && !blocked && (draft.trim() !== '' || (!quick && ready))
				&& !(quick && pending.some(item=>item.status!=='ready'))
				&& !(mode === 'task' && (!draft.trim() || !definition.trim() || (qaRequired && !qaChecklist.trim())));
			const send = () => {
				if (!canSend) return;
				onSend();
			};
			const ownRef = React.useRef(null);
			const boxRef = inputRef ?? ownRef;
			const fileRef = React.useRef(null);
			const [mention, setMention] = React.useState(null);
			const [dragging, setDragging] = React.useState(false);
			const [dismissed,setDismissed] = React.useState(null);
			const hint = discuss && !draft && !pending.length && prediction?.id !== dismissed ? prediction?.text : '';
			useFitTextarea(boxRef, draft, !discuss || !!pending.length);
			const candidates = mention === null || !onMode ? [] : mentionCandidates(agents, mention.query);
			const track = (el) => {
				const found = el ? mentionQuery(el.value, el.selectionStart ?? el.value.length) : null;
				setMention(found === null ? null : { ...found, caret: el.selectionStart ?? el.value.length, index: 0 });
			};
			const pick = (agent) => {
				if (mention === null || !agent) return;
				const next = applyMention(draft, mention.start, mention.caret, agent.name);
				onDraft(next.text);
				setMention(null);
				const el = boxRef.current;
				if (el) requestAnimationFrame(() => { el.focus(); el.setSelectionRange(next.caret, next.caret); });
			};
			const attach = (files) => {
				const list = Array.from(files ?? []);
				if (!disabled && list.length > 0 && discuss && typeof onAttach === 'function') onAttach(list);
			};
			return h('div', { className: 'at-composer' },
				h('div', { className: 'at-composerinner' },
					h('div', {
						className: cx('at-box', mode === 'task' && 'at-taskmode', dragging && 'at-dropping'),
						onDragOver: (event) => { if (discuss && event.dataTransfer?.types?.includes?.('Files')) { event.preventDefault(); if (!direct) setDragging(true); } },
						onDragLeave: () => setDragging(false),
						onDrop: (event) => { setDragging(false); if (!discuss) return; event.preventDefault(); attach(event.dataTransfer?.files); },
					},
						dragging ? h('div', { className: 'at-drophint', 'aria-hidden': 'true' }, t('attachDrop')) : null,
						candidates.length > 0 ? h('ul', { className: 'at-mentions', role: 'listbox', 'aria-label': t('mentionList') },
							candidates.map((agent, index) => h('li', {
								key: agent.id,
								role: 'option',
								'aria-selected': index === mention.index,
								className: cx('at-mention', index === mention.index && 'at-mention-on'),
								onMouseDown: (event) => { event.preventDefault(); pick(agent); },
							}, h('b', null, '@' + agent.name), agent.role ? h('span', null, agent.role) : null))) : null,
						areaControl({
							ref: boxRef,
							onMouseUp: (event) => rememberTextareaDrag(event.currentTarget),
							value: draft,
							rows: 2,
							disabled,
							autoFocus: direct,
							placeholder: direct ? tf(t,'messagePlaceholder',{name:recipient}) : hint || t(quick?'quickPrompt':mode === 'task'?'taskPlaceholder':'composer'),
							'aria-label': direct ? tf(t,'agentOpen',{name:recipient}) : t(quick?'quickTask':'composerAria'),
							'data-modal-autofocus':quick || undefined,
							'aria-describedby': keyboardHint,
							onChange: (event) => {
								if (hint) onPrediction(prediction, false);
								if (prediction) setDismissed(prediction.id);
								onDraft(event.target.value);
								track(event.target);
							},
							onClick: (event) => track(event.currentTarget),
							onBlur: () => setMention(null),
							onPaste: (event) => {
								const files = Array.from(event.clipboardData?.files ?? []);
								if (files.length > 0 && discuss && !direct) { event.preventDefault(); attach(files); }
							},
							onKeyDown: (event) => {
								if (composingKey(event)) return;
								const modified = event.metaKey || event.ctrlKey;
								const plainEnter = event.key === 'Enter' && !modified && !event.shiftKey && !event.altKey;
								if (candidates.length > 0) {
									if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
										event.preventDefault();
										const step = event.key === 'ArrowDown' ? 1 : candidates.length - 1;
										setMention({ ...mention, index: (mention.index + step) % candidates.length });
										return;
									}
									if (plainEnter || event.key === 'Tab') {
										event.preventDefault();
										pick(candidates[mention.index] ?? candidates[0]);
										return;
									}
									if (event.key === 'Escape') { event.preventDefault(); setMention(null); return; }
								}
								if (hint && event.key === 'Tab' && !modified && !event.altKey && !event.shiftKey) {
									event.preventDefault(); setDismissed(prediction.id); onPrediction(prediction, true); onDraft(hint); return;
								}
								if ((modified && event.key === 'Enter') || (discuss && !quick && plainEnter)) {
									event.preventDefault();
									send();
								}
							},
						}),
						pending.length > 0 ? h('div', { className: 'at-attachrow' }, pending.map((item) => h('div', {
							key: item.id,
							className: cx('at-attach', item.status === 'error' && 'at-attach-error', item.status === 'uploading' && 'at-attach-busy'),
							title: item.status === 'error' ? item.error : item.name,
						},
							item.preview ? h('img', { src: item.preview, alt: item.name }) : h(Ico, { name: 'file' }),
							h('span', { className: 'at-attachname' }, item.name),
							item.size != null ? h('span', { className: 'at-attachsize' }, item.status === 'uploading' ? '…' : fmtBytes(item.size)) : null,
							h('button', { type: 'button', className: 'at-attachx', disabled:quick && disabled, 'aria-label': tf(t, 'attachRemove', { name: item.name }), onClick: () => onRemoveAttachment?.(item.id) }, '×')))) : null,
						pending.length > 0 && !discuss ? h('div', { className: 'at-hint' }, t('attachTaskMode')) : null,
						mode === 'task' ? h('div', { className: 'at-taskfields' },
							areaControl({
								className: 'at-taskdef',
								rows: 2,
								value: definition,
								disabled,
								placeholder: t('taskDefinitionPlaceholder'),
								'aria-label': t('taskDefinitionAria'),
								onChange: (event) => onDefinition(event.target.value),
							}),
							qaRequired ? areaControl({
								className: 'at-taskqa',
								rows: 2,
								value: qaChecklist,
								disabled,
								placeholder: t('qaChecklistPlaceholder'),
								'aria-label': t('qaChecklistAria'),
								onChange: (event) => onQaChecklist(event.target.value),
							}) : null) : null,
						h('div', { className: 'at-barrow' },
							h('button', { className: 'at-send', type: 'button', disabled: !canSend, onClick: send }, t(quick ? disabled?'working':'quickTask' : discuss?'send':'createTask')),
							onMode ? h('div', { className: 'at-mode', role: 'group', 'aria-label': t('modeAria') },
								h('button', { type: 'button', 'aria-pressed': mode === 'discuss', onClick: () => onMode('discuss') }, t('discuss')),
								h('button', { type: 'button', 'aria-pressed': mode === 'task', onClick: () => onMode('task') }, t('taskMode'))) : null,
							discuss && !direct ? h('button', { className: 'at-attachbtn', type: 'button', title: t('attachAdd'), 'aria-label': t('attachAdd'), disabled, onClick: () => fileRef.current?.click() }, h(Ico, { name: 'clip' }),quick?t('quickAttach'):null) : null,
							direct ? null : inputControl({ ref: fileRef, type: 'file', multiple: true, hidden: true, onChange: (event) => { attach(event.target.files); event.target.value = ''; } }),
							mode === 'task' ? h('label', { className: 'at-qacheck' },
								inputControl({ type: 'checkbox', checked: qaRequired, onChange: (event) => onQaRequired(event.target.checked) }),
								h('span', null, t('qaRequired'))) : null,
							h('span', { id: keyboardHint, className: 'at-hint' }, t(discuss && !quick ? 'discussEnterHint' : 'enterHint'))))));
		}

		function QuadrantCard({ t, meta, quadrant, tasks, items, count, onItem, onViewAll }) {
			const shown = (Array.isArray(items) ? items : []).slice(0, 5);
			const canList = hasQuadrantList(meta);
			const title = t(quadrant.name);
			return h('section', { className: cx('at-quad', 'at-quad-' + quadrant.key), role: 'group', 'aria-label': title + ', ' + tf(t, 'itemCount', { n: count }) },
				h('div', { className: 'at-quadhead' },
					h('span', { className: 'at-qname' }, title),
					h('span', { className: 'at-qdef' }, t(quadrant.def)),
					canList ? h('button',{type:'button',className:'at-qcount at-tasklink', 'aria-label':title + ' · ' + t('viewAll') + ' · ' + count, onClick:()=>onViewAll(quadrant.key)},t('viewAll') + ' · ' + count)
						: h('span', { className: 'at-qcount' }, count)),
				quadrant.key === 'q4' && meta && meta.total > meta.count ? h('div', { className: 'at-qtotal' }, tf(t, 'q4Total', { n: meta.count, m: meta.total })) : null,
				shown.length
					? h('div', { className: 'at-qlist' }, shown.map((item) => {
						const blocked = dependencyRefs(item, tasks);
						const category = t(CATEGORY_LABEL[item.category] ?? 'catBlocked');
						const parts = [category];
						if (quadrant.key === 'q3') {
							if (blocked.length) parts.push(tf(t, 'waitOn', { ref: blocked.join(', ') }));
							else if (item.handoffTo) parts.push(tf(t, 'waitOn', { ref: '@' + item.handoffTo }));
							else parts.push(t('waitDependency'));
						} else if (quadrant.key === 'q4') {
							if (item.doneAt) parts.push(fmtTime(item.doneAt));
							if (item.acceptedBy) parts.push(tf(t, 'acceptedBy', { name: item.acceptedBy }));
						} else if (item.assigneeName) {
							parts.push(item.assigneeName);
						} else if (item.ownerName) {
							parts.push(item.ownerName);
						}
						const hasNumber = Number.isFinite(item.taskNumber);
						const itemTitle = (hasNumber ? '#' + item.taskNumber + ' ' : '') + (item.title ?? '');
						const onKeyDown = (event) => {
							if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
							event.preventDefault();
							const nodes = Array.from(event.currentTarget.parentElement.querySelectorAll('[data-qitem]'));
							const index = nodes.indexOf(event.currentTarget);
							const next = nodes[index + (event.key === 'ArrowDown' ? 1 : -1)];
							if (next) next.focus();
						};
						return h('button', {
							key: item.id,
							className: 'at-qitem',
							type: 'button',
							'data-qitem': 'true',
							title: [itemTitle,...parts].join(' · '),
							onClick: (event) => onItem(item, event),
							onKeyDown,
						},
						h('span', { className: 'at-qitemicon', 'aria-hidden': 'true' }, h(Ico, { name: quadrant.icon, size: 12 })),
						h('span', { className: 'at-qitembody' },
							h('span', { className: 'at-qtitle' }, itemTitle),
							h('span', { className: 'at-qitemmeta' }, parts.join(' · '))));
					}))
					: h('div', { className: 'at-qempty' }, t(quadrant.empty)));
		}

		function ProjectUsage({ t, usage, numeric, taskLink, onSession }) {
			const [scope,setScope]=React.useState(null);
			if (!usage) return h('p', { className: 'at-overview-caption' }, t('usageEmpty'));
			const reasonLabels = { noTaskReference: 'usageNoRef', multipleTasks: 'usageMulti', unknownTask: 'usageUnknown', incomplete: 'usageIncomplete' };
			const rows = [
				['usageProject', usage.project,'project'],
				['usageUnassigned', usage.unassigned,'unassigned'],
				...Object.entries(reasonLabels).filter(([reason]) => usage.reasons[reason]).map(([reason, label]) => [label, usage.reasons[reason],reason]),
				...(usage.afterAcceptance ? [['usageAfter',usage.afterAcceptance,'afterAcceptance']] : []),
			];
			const value = (label, group, unit) => {
				const count = numeric(group[unit]);
				if (label !== 'usageUnassigned' || !Number.isFinite(group[unit]) || !(usage.project[unit] > 0)) return count;
				return count + ' (' + (100 * group[unit] / usage.project[unit]).toFixed(1) + '%)';
			};
			return h('div', { className: 'at-quality-scroll at-project-usage' }, h('table', null,
				h('caption', null, t('usageTitle')),
				h('thead', null, h('tr', null, ['usageScope', 'usageSteps', 'qualityInput', 'qualityOutput','usageCached','usageSum'].map(key => h('th', { key, scope: 'col' }, t(key))))),
				h('tbody', null, rows.flatMap(([label, group, key], i) => {
					const sessions=usage.bySession?.[key]??[];
					const expanded=scope===key;
					const cells=row=>['steps','input','output','cached','total'].map(unit=>h('td',{key:unit},
						row===group && ['input','output'].includes(unit)?value(label,row,unit):numeric(row[unit])));
					const summary=h('tr',{key,className:i>1?'at-usage-reason':undefined},
						h('th',{scope:'row'},sessions.length ? h('button',{type:'button',className:'at-tasklink','aria-expanded':expanded,
							'data-usage':key,onClick:()=>setScope(expanded?null:key)},expanded?'▾ ':'▸ ',t(label),' · ',sessions.length) : t(label)),cells(group));
					return expanded ? [summary,...sessions.map(row=>h('tr',{key:key+':'+row.sessionId,className:'at-usage-session'},
						h('th',{scope:'row'},h('button',{type:'button',className:'at-tasklink',title:row.sessionId,
							onClick:()=>onSession(row.sessionId)},t('centerRuns'),' · ',row.sessionId.slice(0,8))),cells(row)))] : [summary];
				}))),
				usage.shared?.length ? h('details',{className:'at-quality-details'},h('summary',null,t('usageShared')),
					usage.shared.map(group=>h('p',{key:group.taskIds.join(',')},numeric(group.total)+' Token · ',
						group.taskIds.map(id=>h('span',{key:id},taskLink(id,id),' '))))) : null);
		}

		function DirectUsage({ t, usage, numeric, onSession, projectId, taskLink }) {
			const [source,setSource]=React.useState(null);
			if (usage === undefined) return null;
			if (!usage) return h('p', { className:'at-overview-caption' }, t('directUnavailable'));
			const label = key => t('direct_' + key);
			const columns = ['directWhen','directSource','directModel','directInput','qualityOutput','directCache','directWrite','Token','directMs','directStatus'];
			const header = key => key === 'Token' ? key : t(key);
			const cell = (key, value, title) => h('td', { key, title, 'data-label':header(key) }, value);
			const summary = group => tf(t, 'directSummary', { ...group, tokens:numeric(group.tokens) });
			const total = usage.groups.reduce((sum, row) => ({
				calls:sum.calls + row.calls, tokens:row.tokens == null ? sum.tokens : (sum.tokens ?? 0) + row.tokens, missing:sum.missing + row.missing,
			}), { calls:0, tokens:null, missing:0 });
			const recent=source?usage.recent.filter(row=>row.source===source):usage.recent;
			return h('details', { className:'at-quality-details at-direct-details' },
				h('summary', null, t('directUsage'), ' · ', total.calls ? summary(total) : t('directEmpty')),
				h('p', { className:'at-overview-caption' }, t('directScope')),
				h('div',{className:'at-slices'},usage.groups.map(group=>h('button',{key:group.source,type:'button',
					'aria-pressed':source===group.source,onClick:()=>setSource(source===group.source?null:group.source)},
					label(group.source),' · ',summary(group)))),
				recent.length ? h('div', { className:'at-quality-scroll at-direct-usage' }, h('table', null,
					h('thead', null, h('tr', null, ...columns.map(key => h('th', { key, scope:'col' }, header(key))))),
					h('tbody', null, recent.map(row => h('tr', { key:row.id },
						cell('directWhen', row.session ? h('button',{type:'button',className:'at-tasklink',title:t('centerRuns')+' · '+row.session,
							onClick:()=>onSession(row.session)},new Date(row.at).toLocaleString()) : new Date(row.at).toLocaleString()),
						cell('directSource', h('span',null,row.source === row.stage ? label(row.source) : label(row.source) + ' · ' + label(row.stage),
							row.task && row.project===projectId ? taskLink(row.task,' ↗ '+t('taskDetail')) : null),
							[row.project,row.task,row.session].filter(Boolean).join(' / ')),
						cell('directModel', row.model, row.provider),
						cell('directInput', numeric(row.input)), cell('qualityOutput', numeric(row.output)),
						cell('directCache', numeric(row.cacheRead)), cell('directWrite', numeric(row.cacheWrite)),
						cell('Token', numeric(row.total)), cell('directMs', numeric(row.ms)), cell('directStatus', row.status)))))) : h('p',null,t('centerNoRecords')));
		}

		function DeliveryQuality({ t, projectId, tasks, onSample, onTask, onSession }) {
			const [data, setData] = React.useState(null);
			const [revision, setRevision] = React.useState(0);
			const [period, setPeriod] = React.useState('week');
			const [limit, setLimit] = React.useState(20);
			React.useEffect(() => {
				const controller = new AbortController();
				setData(null);
				fetch('/ai-team/api/projects/' + encodeURIComponent(projectId) + '/delivery-quality', {
					signal: controller.signal, headers: { accept: 'application/json' }, cache: 'no-store',
				}).then(response => {
					if (!response.ok) throw Error(String(response.status));
					return response.json();
				}).then(body => { if (!controller.signal.aborted) setData(body); })
					.catch(() => { if (!controller.signal.aborted) setData(false); });
				return () => controller.abort();
			}, [projectId, revision]);
			const stats = data?.[period];
			const taskIds = new Set(tasks.map(task=>task.id));
			const taskLink = (id,text) => taskIds.has(id)
				? h('button',{type:'button',className:'at-tasklink',onClick:e=>onTask(id,e)},text) : text;
			const numeric = value => value == null ? '—' : Math.round(value).toLocaleString();
			const minutes = ms => ms == null ? '—' : tf(t, 'overviewMinutes', { minutes: Number((ms / 60000).toFixed(1)) });
			const coverage = stats && tf(t, 'qualityCoverage', { n: stats.covered, total: stats.accepted });
			const metrics = stats && [
				['qualityInput', numeric(stats.inputPerTask), coverage, 'usage'],
				['qualityOutput', numeric(stats.outputPerTask), coverage, 'usage'],
				['qualityWait', minutes(stats.firstWaitMs), tf(t, 'qualityWaitSample', { n: stats.firstReviewed, total: stats.firstSubmitted }), 'wait'],
				['qualityRework', stats.reworkRate == null ? '—' : (100 * stats.reworkRate).toFixed(1) + '%', tf(t, 'qualityAttempts', { n: stats.returned, total: stats.submitted, pending: stats.pending }), 'rework'],
			];
			return h('section', { className: 'at-overview-section', 'aria-labelledby': 'at-quality-title' },
				h('div', { className: 'at-quality-head' },
					h('h2', { className: 'at-overview-heading', id: 'at-quality-title' }, t('qualityTitle')),
					selectControl({ value: period, 'aria-label': t('qualityPeriod'), onChange: event => { setPeriod(event.target.value); setLimit(20); } },
						[['week','qualityWeek'], ['previous','qualityPrevious'], ['lifetime','qualityLifetime']].map(([value, label]) => h('option', { key: value, value }, t(label)))),
					h('button', { className: 'at-qmore', type: 'button', disabled: data === null, onClick: () => setRevision(n => n + 1) }, t(data === false ? 'retry' : 'refresh'))),
				stats ? h(React.Fragment, null,
					h('div', { className: 'at-overview-grid' }, metrics.map(([key, value, caption, sample]) =>
						h('button', { type:'button', className:'at-overview-tile', key, disabled:!stats.metricTasks?.[sample]?.some(id=>taskIds.has(id)),
							onClick:()=>onSample(stats.metricTasks[sample], t(key) + ' · ' + t({week:'qualityWeek',previous:'qualityPrevious',lifetime:'qualityLifetime'}[period])) }, h('span', { className: 'at-overview-label' }, t(key)),
							h('strong', { className: 'at-overview-value' }, value), h('span', { className: 'at-overview-caption' }, caption)))),
					h('p', { className: 'at-overview-caption' }, tf(t, 'qualityRange', { date: new Date(stats.end).toLocaleString() }), ' · ',
						data.sessions.available ? tf(t, 'qualitySources', { ...data.sessions, missingSteps: numeric(stats.missingUsageSteps) }) : t('qualityOffline')),
					stats.missingTimeouts > 0 ? h('p', { className: 'at-overview-caption' }, tf(t,'usageTimeouts',{n:numeric(stats.missingTimeouts)})) : null,
					data.sessions.available && stats.usage !== undefined ? h(ProjectUsage, { key:period, t, usage:stats.usage, numeric, taskLink, onSession }) : null,
					h(DirectUsage, { t, usage:data.directUsage, numeric, projectId, taskLink, onSession }),
					stats.notices?.total ? h('details', { className: 'at-quality-details' },
						h('summary', null, t('noticesTitle')),
						h('p', { className: 'at-overview-caption' }, tf(t, 'noticesCoverage', stats.notices), ' ', t('noticeReadRule')),
						h('div', { className: 'at-quality-scroll' }, h('table', null,
							h('thead', null, h('tr', null, ['noticeFocus','noticeTarget','noticeReason','noticeNext','noticeDelay'].map(k => h('th', { key: k, scope: 'col' }, t(k))))),
							h('tbody', null, stats.notices.recent.map(row => h('tr', { key: row.seq },
								h('td', null, row.lastTaskId ? taskLink(row.lastTaskId,row.lastTaskNumber != null ? '#' + row.lastTaskNumber : row.lastTaskId) : t('noticeUnknown')),
								h('th', { scope: 'row' }, taskLink(row.taskId,row.number != null ? '#' + row.number : row.taskId)),
								h('td', null, t('notice_' + row.reason), row.unblockedBy ? h('small', null, taskLink(row.unblockedBy,tf(t, 'noticeReleased', { n: row.unblockedNumber ?? row.unblockedBy }))) : row.dependenciesDone === false ? h('small', null, t('noticeBlocked')) : null),
								h('td', null, row.firstAction?.action ?? t('noticeUnknown')), h('td', null, minutes(row.firstAction ? row.firstAction.at - row.at : null)))))))) : null,
					h('details', { key: period, className: 'at-quality-details' },
						h('summary', null, tf(t, 'qualityDetails', { n: stats.accepted })), h('p', { className: 'at-overview-caption' }, t('qualityRule')),
						stats.rows.length ? h('div', { className: 'at-quality-scroll' }, h('table', null,
							h('thead', null, h('tr', null, ['qualityTask','qualityInput','qualityOutput','qualityWait','qualityRework'].map(k => h('th', { key: k, scope: 'col' }, t(k))))),
							h('tbody', null, stats.rows.slice(0, limit).map(row => h('tr', { key: row.id },
								h('th', { scope: 'row' }, taskLink(row.id,(row.number == null ? '' : '#' + row.number + ' ') + row.title),
									row.missingSteps ? h('small', null, tf(t, 'qualityPartial', { n: row.missingSteps })) : null),
								h('td', null, numeric(row.input)), h('td', null, numeric(row.output)), h('td', null, minutes(row.firstWaitMs)), h('td', null, row.submissions ? Math.round(100 * row.returns / row.submissions) + '% (' + row.returns + '/' + row.submissions + ')' : '—')))))) : null,
						stats.rows.length > limit ? h('button', { className: 'at-qmore', type: 'button', onClick: () => setLimit(n => n + 20) }, t('qualityMore')) : null))
					: h('p', { role: 'status', className: 'at-overview-caption' }, t(data === false ? 'qualityFail' : 'loading')));
		}

		function ProjectOverview({ t, view, overview, counts, quadrants, tasks, agents, onViewAll, onTask, onAgent, onDrill }) {
			const taskById = new Map(tasks.map((task) => [task.id, task]));
			if (view === 'progress') {
			const metrics = [
				{ key: 'accepted', label: 'overviewAccepted', value: overview.accepted },
				{ key: 'firstPass', label: 'overviewFirstPass', value: overview.sampleSize ? Math.round(100 * overview.firstPass / overview.sampleSize) + '%' : '—', samples: overview.sampleSize },
				{ key: 'cycle', label: 'overviewCycle', value: overview.medianMinutes === null ? '—' : tf(t, 'overviewMinutes', { minutes: overview.medianMinutes }), samples: overview.cycleSamples },
				{ key: 'attention', label: 'overviewAttention', value: quadrants.q1.count, onClick: hasQuadrantList(quadrants.q1) ? () => onViewAll('q1') : null },
			];
			const flow = [['pending', counts.todo], ['in_progress', counts.in_progress], ['pending_acceptance', counts.pending_acceptance], ['done', counts.done]];
			const flowTotal = flow.reduce((sum,[,n])=>sum+n,0);
			for (const metric of metrics) if (overview.metricTasks?.[metric.key]?.some(id=>taskById.has(id))) {
				metric.onClick = () => onDrill({metric:metric.key,label:t(metric.label)});
			}
			return h(React.Fragment, null,
				h('div', { className: 'at-overview-section at-overview-grid at-overview-summary', 'aria-label': t('tabSituation') }, metrics.map((metric) =>
					h(metric.onClick ? 'button' : 'div', { key: metric.key, className: 'at-overview-tile', 'data-overview-metric': metric.key,
						...(metric.onClick ? { type: 'button', onClick: metric.onClick } : {}),
					}, h('span', { className: 'at-overview-label' }, t(metric.label)), h('strong', { className: 'at-overview-value' }, metric.value),
						metric.samples !== undefined ? h('span', { className: 'at-overview-caption' }, tf(t, 'overviewSample', { n: metric.samples })) : null))),
				h('section', { className: 'at-overview-section at-overview-grid at-overview-stages', 'aria-label': t('overviewDelivery') },
					flow.map(([status, count]) => h('button', {
						key: status, type: 'button', className: 'at-overview-tile at-overview-flow', 'data-status': status, style:{'--at-share':(flowTotal ? 100*count/flowTotal : 0)+'%'}, disabled: !count, onClick: () => onViewAll(status),
					}, h('span', { className: 'at-overview-label' }, t(statusMeta(status).label)), h('strong', { className: 'at-overview-value' }, count)))));
			}
			if (view === 'collaboration') {
				const members = new Map(agents.map((agent) => [agent.id, agent]));
				const collaboration = overview.collaboration ?? [];
				const peak = Math.max(1, ...collaboration.flatMap((row) => row.daily ?? []));
				return h('section', { className: 'at-overview-section', 'aria-labelledby': 'at-overview-collaboration' },
					h('h2', { className: 'at-overview-heading', id: 'at-overview-collaboration' }, t('overviewDaily')),
					h('div', { className: 'at-overview-grid at-overview-collaboration' }, collaboration.map((row) => {
						const agent = members.get(row.memberId);
						if (!agent) return null;
						const skills = (agent.skills ?? []).join(', ');
						const drill = (key, label, scope, day) => memberTasksFor(overview,agent.id,key,day).some(id=>taskById.has(id))
							? { type:'button', className:'at-tasklink', 'aria-label':agent.name + ' · ' + label,
								onClick:()=>onDrill({memberId:agent.id, key, day, label:agent.name+' · '+scope}) } : null;
						return h('div', { key: agent.id, className: 'at-overview-tile' },
							h(MemberLink,{t,name:agent.name,size:20,className:'at-overview-cardtitle',onClick:event=>onAgent(agent,event)}),
							agent.role && agent.role !== agent.name ? h('span', { className: 'at-overview-caption' }, agent.role) : null,
							h('span', { className: 'at-overview-caption at-overview-memberstats' },
								[['active','overviewActive'],['deliveries','overviewDelivered'],['reviews','overviewReviewed']].map(([key,name])=>{
									const text = tf(t,name,{n:row[key]});
									const props = drill(key,text,tf(t,name,{n:''}).trim());
									return h(props?'button':'span',{key,...props},text);
								})),
							h('ol', { className: 'at-overview-spark', 'aria-label': t('overviewDaily') }, (row.daily ?? []).map((count, index) => {
								const at = overview.dayEnds?.[index];
								if (!Number.isFinite(at)) return null;
								const date = new Date(at).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
								const label = tf(t, 'overviewDailyValue', { date, n: count });
								const props = drill('daily',label,date+' · '+tf(t,'overviewDelivered',{n:''}).trim(),index);
								return h('li', { key: index, title: label, 'aria-label': label, 'data-count': count, style: { height: (100 * count / peak) + '%' } },
									props ? h('button',props) : null);
							})),
							skills ? h('span', { className: 'at-overview-caption at-overview-excerpt', title: skills }, tf(t, 'overviewSkills', { skills })) : null);
					})));
			}
			const evidence = (overview.evidenceTaskIds ?? []).map((id) => taskById.get(id)).filter(Boolean);
			return h('section', { className: 'at-overview-section', 'aria-labelledby': 'at-overview-evidence' },
					h('h2', { className: 'at-overview-heading', id: 'at-overview-evidence' }, t('overviewEvidence')),
					evidence.length ? h('div', { className: 'at-overview-grid at-overview-evidence' }, evidence.map((task) => {
						const entry = task.submission?.evidence?.find((item) => item.label?.trim() || item.ref?.trim());
						const excerpt = entry?.label?.trim() || entry?.ref?.trim();
						const meta = [task.acceptedBy ? tf(t, 'acceptedBy', { name: task.acceptedBy }) : '', tf(t, 'overviewEvidenceCount', { n: task.evidenceCount })].filter(Boolean);
						return h('button', { key: task.id, type: 'button', className: 'at-overview-tile', onClick: (event) => onTask(task, event) },
							h('span', { className: 'at-overview-cardtitle' }, '#' + (task.number ?? task.id) + ' ' + task.title),
							h('span', { className: 'at-overview-caption at-overview-excerpt' }, excerpt?.slice(0, 240)),
							h('span', { className: 'at-overview-caption' }, meta.join(' · ')));
					})) : h('div', { className: 'at-overview-caption' }, t('overviewEmptyEvidence')));
		}

		function Situation({ t, projectId, quadrants, tasks, overview, counts, agents, onItem, onViewAll, onTask, onAgent, onDrill, onSession }) {
			const [selected, select] = React.useState('progress');
			if (!quadrants) {
				return h('div', { className: 'at-situation', role: 'tabpanel', id: 'at-panel-situation', 'aria-labelledby': 'at-tab-situation' },
					h('div', { className: 'at-situationinner' },
						h(EmptyState, { t, icon: 'dot', title: t('situationAria'), body: '' })));
			}
			// Blocked does not necessarily need a human release. The same card may also have related pending questions.
			const mood = [
				quadrants.q1.count > 0 && tf(t, 'teamNeedsYou', { n: quadrants.q1.count }),
				quadrants.q3.count > 0 && tf(t, 'teamBlocked', { n: quadrants.q3.count }),
			].filter(Boolean).join(' · ') || (quadrants.q2.count > 0
					? tf(t, 'teamBusy', { n: quadrants.q2.count })
					: t('teamQuiet'));
			const views = [['progress','overviewProgress','flow']];
			if (overview?.collaboration?.some(row=>agents.some(agent=>agent.id===row.memberId))) views.push(['collaboration','overviewCollaboration','users']);
			if (overview) views.push(['evidence','overviewProof','file']);
			if (projectId) views.push(['quality','overviewQuality','layers']);
			const view = views.some(([key])=>key===selected) ? selected : 'progress';
			return h('div', { className: 'at-situation', role: 'tabpanel', id: 'at-panel-situation', 'aria-labelledby': 'at-tab-situation' },
				h('div', { className:'at-overview-toolbar' },
					views.length > 1 ? h('div', { role:'group', className:'at-mode', 'aria-label':t('tabSituation') },
						views.map(([key,label,icon])=>h('button',{key,type:'button','data-overview-view':key,'aria-pressed':key===view,
							onClick:()=>select(key)},withIco(icon,t(label))))) : null,
					view === 'progress' ? h('div', { className:'at-qmeta' }, h('span',null,mood),
						h('span',null,tf(t,'overviewAsOf',{time:fmtTime(quadrants.generatedAt)}))) : null),
				h('div', { key:view, className: 'at-situationinner' },
					view === 'quality'
						? h(DeliveryQuality, { key: projectId, t, projectId, tasks, onSession, onTask:(taskId,e)=>onItem({taskId},e), onSample:(ids,label)=>onDrill({ids,label}) })
						: overview && (counts || view !== 'progress') ? h(ProjectOverview, { t, view, overview, counts, quadrants, tasks, agents, onViewAll, onTask, onAgent, onDrill }) : null,
					view === 'progress' ? h('div', { className: 'at-quadrants', role:'group', 'aria-label':t('overviewAttentionTitle') }, QUADRANTS.map((quadrant) => {
						const block = quadrants[quadrant.key] ?? { count: 0, items: [] };
						return h(QuadrantCard, {
							key: quadrant.key,
							t,
							meta: block,
							quadrant,
							tasks,
							items: Array.isArray(block.items) ? block.items : [],
							count: block.count ?? (block.items?.length ?? 0),
							onItem,
							onViewAll,
						});
					})) : null));
		}

		function Skeleton({ t }) {
			return h('div', { className: 'at-root', 'aria-busy': 'true' },
				h('div', { className: 'at-top' },
					h('span', { className: 'at-brand' }, t('panel')),
					h('span', { className: 'at-spike' }, t('spike')),
					h('span', { className: 'at-sr', role: 'status' }, t('loading'))),
				h('div', { className: 'at-grid' },
					h('aside', { className: 'at-left' }, [0, 1, 2, 3, 4, 5].map((index) => h('div', { key: index, className: 'at-skel at-skel-line' }))),
					h('main', { className: 'at-center' },
						h('div', { className: 'at-chead' }, h('div', { className: 'at-skel at-skel-title' })),
						h('div', { className: 'at-stream' },
							h('div', { className: 'at-streaminner' },
								h('div', { className: 'at-skel at-skel-msg' }),
								h('div', { className: 'at-skel at-skel-msg' }),
								h('div', { className: 'at-skel at-skel-card' }))))));
		}

		class Boundary extends React.Component {
			constructor(props) { super(props); this.state = { error: null }; }
			static getDerivedStateFromError(error) { return { error }; }
			render() {
				if (this.state.error === null) return this.props.children;
				const t = typeof this.props.t === 'function' ? this.props.t : (key) => key;
				return h('div', { className: 'at-crash', role: 'alert' },
					h('div', { className: 'at-crashtitle' }, t('crashTitle')),
					h('pre', { className: 'at-crashbody' }, String(this.state.error?.message ?? this.state.error)),
					h('button', { className: 'at-btn at-btn-primary', type: 'button', onClick: () => this.setState({ error: null }) }, t('retry')));
			}
		}

		const DUTY_LABEL = { lead: 'dutyLead', qa: 'dutyQa', executor: 'dutyExecutor' };
		function TeamPreview({ t, team }) {
			if (!team) return null;
			return h('div', { className:'at-pane at-team-preview' },
				h('div', { className:'at-preview-title', title:teamMembersLine(team) },
					h('strong', null, team.name), h('span', null, tf(t,'projectTeamMembers',{n:team.members.length}))),
				team.description ? h('div', { className:'at-talentdesc' }, team.description) : null,
				h('div', { className:'at-marketgrid', role:'list', 'aria-label':t('teamMembers') },
					team.members.map(member => h('div', { key:member.id, className:'at-talent', role:'listitem' },
						h(TalentInfo, { t, talent:member, lead:member.id === team.lead })))));
		}
		/** Talent / team member card body (shared by talent market, team intro, new-project team members). */
		function TalentInfo({ t, talent, lead, full }) {
			const duty = DUTY_LABEL[talent.duty] && t(DUTY_LABEL[talent.duty]);
			const badge = talent.forked ? withIco('pen', t('talentForked'), 10)
				: talent.source === 'user' ? withIco('user', t('talentUser'), 10)
					: talent.source === 'official' ? withIco('cloud', t('talentOfficial'), 10) : null;
			return [
				h('div', { key: 'head', className: 'at-talenttop' },
				h(Avatar, { name: talent.name, seed: avatarSeed(talent.name), avatar: talent.avatar ?? AVATAR_FALLBACK, size: 40 }),
				h('div', { className: 'at-talenthead' },
					h('span', { className: 'at-talentname' }, talent.name),
					talent.role && talent.role !== talent.name && talent.role !== duty ? h('span', { className: 'at-talentrole' }, talent.role) : null,
					duty && !(lead && talent.duty === 'lead') && duty !== talent.name ? h('span', { className: 'at-talentduty' }, duty) : null,
					lead ? h('span', { className: 'at-talentduty at-team-lead' }, withIco('check', t('teamLeadMark'), 10)) : null,
					badge ? h('span', { className: 'at-talentduty' }, badge) : null)),
				talent.description ? h('div', { key: 'desc', className: 'at-talentdesc' }, talent.description) : null,
				full && talent.personality ? h('div', { key: 'pers', className: 'at-modalmeta' }, talent.personality) : null,
				talent.skills?.length ? h('div', { key: 'skills', className:'at-modalmeta at-talent-skills' }, tf(t, 'talentSkills', { skills: talent.skills.join(', ') })) : null,
			];
		}
		/** "Add Member" dialog talent market page: categories, search, cards; clicking "Recruit" prefills the form from the talent. */
		function TalentMarket({ t, talents, error, query, onQuery, category, onCategory, onHire, onFork, onRestore, onCancel, catalog, catalogBusy, catalogNote, onSync, onClear }) {
			const categories = [...new Set((talents ?? []).map(talent => talent.category).filter(Boolean))];
			const active = categories.includes(category) ? category : '';
			const shown = filterTalents(talents, query, active);
			// Fragment: the button bar hangs directly under the dialog, placed top-right by the dialog's title bar.
			return h(React.Fragment, null,
				h('div', { className: 'at-modalactions' },
					onSync && catalog && onClear ? h('button', { type: 'button', className: 'at-btn', disabled: catalogBusy, onClick: onClear }, withIco('undo', t('catalogClear'))) : null,
					onSync ? h('button', { type: 'button', className: 'at-btn at-btn-accent', title: t('catalogSyncHint'), disabled: catalogBusy, onClick: onSync }, withIco('sync', catalogBusy ? t('catalogSyncing') : t('catalogSync'))) : null,
					h('span', { className: 'at-actsep', 'aria-hidden': 'true' }),
					h('button', { className: 'at-btn', type: 'button', onClick: onCancel }, withIco('close', t('cancel')))),
				h('div', { className:'at-market' },
					h('div', { className:'at-market-line' },
						h('span', { className:'at-talentdesc' }, t('talentHint')),
						onSync ? h('span', { className:'at-modalmeta at-catalogstate', role:'status' }, h(Ico, { name:'cloud',size:13 }),
							(catalog ? tf(t, 'catalogAt', { version: catalog.version, time: catalog.syncedAt ? new Date(catalog.syncedAt).toLocaleString() : '' }) : t('catalogNone')) + (catalogNote ? ' · ' + catalogNote : '')) : null),
					h('div', { className:'at-market-line' },
						inputControl({ className: 'at-marketsearch', type: 'search', value: query, placeholder: t('talentSearch'), 'aria-label': t('talentSearch'), onChange: (event) => onQuery(event.target.value),
							onKeyDown:event=>{ if (event.key === 'Enter') event.preventDefault(); }, 'data-modal-autofocus': true }),
						talents ? h('span', { className:'at-market-count', role:'status' }, tf(t,'talentMatches',{shown:shown.length, all:talents.length})) : null,
						active || query ? h('button', { type:'button', className:'at-btn at-btn-small', onClick:()=>{ onQuery(''); onCategory(''); } }, withIco('close',t('talentReset'),12)) : null),
				categories.length > 1 ? h('div', { className: 'at-marketcats', role: 'group', 'aria-label': t('talentMarket') },
					['', ...categories].map((name) => h('button', {
						key: name || '*',
						type: 'button',
						className: 'at-marketcat',
						'aria-pressed': active === name ? 'true' : 'false',
						onClick: () => onCategory(name),
					}, name || t('talentAll')))) : null),
				error ? h('div', { className: 'at-modalerror', role: 'alert' }, tf(t, 'talentLoadFailed', { error })) : null,
				talents === null ? h('div', { className: 'at-modalmeta' }, t('talentLoading'))
					: shown.length === 0 && !error ? h('div', { className:'at-market-empty', role:'status' }, t('talentEmpty'))
						: !shown.length ? null
						: h('div', { className: 'at-marketgrid', role: 'list', 'aria-label': t('talentMarket') }, shown.map((talent) => h('div', { key: talent.id, className: 'at-talent', role: 'listitem' },
							h(TalentInfo, { t, talent }),
							h('div', { className: 'at-talentfoot' },
								h('span', { className: 'at-modalmeta' }, [...new Set([talent.category, ...(talent.tags ?? [])].filter(Boolean))].join(' · ')),
								h('span', { className: 'at-tcpick' },
									talent.source !== 'user' && onFork ? h('button', { type: 'button', className: 'at-btn at-btn-small', title: t('talentForkHint'), onClick: () => onFork(talent) }, withIco('copy', t('talentFork'), 12)) : null,
									talent.forked && onRestore ? h('button', { type: 'button', className: 'at-btn at-btn-small', onClick: () => onRestore(talent) }, withIco('undo', t('talentRestore'), 12)) : null,
									h('button', { type: 'button', className: 'at-btn at-btn-small at-btn-primary', onClick: () => onHire(talent) }, withIco('userPlus', t('talentHire'), 12))))))));
		}
		// <host-skill-import>
		const SKILL_PACK_LIMIT = 64 * 1024 * 1024;
		function hostSkillCatalogPath(projectId, memberId) {
			const params = new URLSearchParams();
			if (projectId) params.set('project', projectId);
			if (memberId) params.set('member', memberId);
			return '/ai-team/api/host-skills' + (params.size ? '?' + params : '');
		}
		function skillImportKind(file) {
			const name = file?.name ?? '';
			if (/\.(zip|skill)$/i.test(name)) return 'archive';
			if (/\.md$/i.test(name) || /^text\/(markdown|plain)$/.test(file?.type ?? '')) return 'markdown';
			return null;
		}
		function readSkillFileBase64(file) {
			return new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.onerror = () => reject(reader.error);
				reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
				reader.readAsDataURL(file);
			});
		}
		async function skillPackRequest(mode, files) {
			const payload = {};
			if (mode === 'folder') {
				if (files.some((file) => !file.webkitRelativePath)) throw new Error('tcHostFolderType');
				payload.files = files.map((file) => ({ path: file.webkitRelativePath, contentBase64: '' }));
			} else {
				if (skillImportKind(files[0]) !== 'archive') throw new Error('tcHostArchiveType');
				payload.zipBase64 = '';
			}
			const metadataBytes = new TextEncoder().encode(JSON.stringify(payload)).length;
			const contentBytes = files.reduce((sum, file) => sum + Math.ceil(file.size / 3) * 4, 0);
			if (metadataBytes + contentBytes > SKILL_PACK_LIMIT) throw new Error('tcHostPackLarge');
			if (mode === 'folder') {
				for (const [index, file] of files.entries()) payload.files[index].contentBase64 = await readSkillFileBase64(file);
			} else {
				payload.zipBase64 = await readSkillFileBase64(files[0]);
			}
			return JSON.stringify(payload);
		}
		// </host-skill-import>

		/** Shared skill entry for talent and members. Assign only after the host installs it and confirms DSH can call it. */
		function HostSkillPicker({ t, projectId, memberId, selectedNames = [], disabled, onChoose, onImportMarkdown }) {
			const [open, setOpen] = React.useState(false);
			const [catalog, setCatalog] = React.useState(null);
			const [selected, setSelected] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const [progress, setProgress] = React.useState('');
			const [error, setError] = React.useState('');
			const trigger = React.useRef(null);
			const folderInput = React.useRef(null);
			const fileInput = React.useRef(null);
			const active = React.useRef(null);
			const path = hostSkillCatalogPath(projectId, memberId);
			async function readCatalog(signal) {
				const response = await fetch(path, { signal, headers: { accept: 'application/json' }, cache: 'no-store' });
				const body = await response.json().catch(() => null);
				if (!response.ok || !Array.isArray(body?.skills)) throw new Error('tcHostUnavailable');
				return body;
			}
			React.useEffect(() => {
				if (!open) return;
				const controller = new AbortController();
				const { signal } = controller;
				active.current = controller;
				readCatalog(signal).then((body) => {
					if (!signal.aborted) setCatalog(body);
				}).catch(() => {
					if (!signal.aborted) setCatalog(false);
				});
				return () => { controller.abort(); active.current = null; };
			}, [open, path]);
			const choices = (catalog?.skills ?? []).filter((skill) => !selectedNames.includes(skill.name));
			const choice = choices.find((skill) => skill.name === selected);
			const canImportPack = Boolean(catalog?.targetRoot);
			const importHint = catalog && !canImportPack ? 'tcHostNoRoot' : '';
			const title = t(onImportMarkdown ? 'tcImportSkill' : 'tcHostAdd');
			const fileLabel = t(onImportMarkdown ? (canImportPack ? 'tcImportSkillFiles' : 'tcImport') : 'tcHostArchive');
			const fileAccept = [onImportMarkdown && '.md,text/markdown,text/plain', canImportPack && '.zip,.skill,application/zip'].filter(Boolean).join(',');
			function show() {
				setCatalog(null);
				setSelected('');
				setError('');
				setOpen(true);
			}
			function dismiss() {
				setOpen(false);
				trigger.current?.focus({ preventScroll: true });
			}
			async function choose(name) {
				if (selectedNames.includes(name) || await onChoose(name) === false) throw new Error(t('tcSkillDup'));
			}
			async function perform(action) {
				const signal = active.current?.signal;
				if (busy || !signal) return;
				setBusy(true);
				setError('');
				try {
					if (await action(signal) === false) throw new Error(t('tcSkillDup'));
					if (!signal.aborted) dismiss();
				} catch (err) {
					const message = err?.message || String(err);
					if (!signal.aborted) setError(message.startsWith('tcHost') ? t(message) : message);
				} finally {
					if (!signal.aborted) { setBusy(false); setProgress(''); }
				}
			}
			function importSelected(event, isFolder) {
				const files = Array.from(event.target.files ?? []);
				event.target.value = '';
				if (!files.length) return;
				const mode = isFolder ? 'folder' : skillImportKind(files[0]);
				if (mode === 'markdown' && onImportMarkdown) {
					void perform(() => onImportMarkdown(files[0]));
					return;
				}
				if (mode !== 'folder' && mode !== 'archive') {
					setError(t(onImportMarkdown ? 'tcImportSkillType' : 'tcHostArchiveType'));
					return;
				}
				if (!canImportPack) {
					setError(t(importHint || 'tcHostUnavailable'));
					return;
				}
				void perform(async (signal) => {
					setProgress('tcHostImporting');
					const body = await skillPackRequest(mode, files);
					const response = await fetch(path, {
						method: 'POST', signal, headers: { 'content-type': 'application/json', accept: 'application/json' }, body,
					});
					const result = await response.json().catch(() => null);
					const failure = result?.error;
					const name = failure?.details?.name;
					if (response.status === 413) throw new Error('tcHostPackLarge');
					if (failure?.code === 'E_SKILL_WORKSPACE_REQUIRED') throw new Error('tcHostNoRoot');
					if (failure?.code === 'E_SKILL_EXISTS' && name) {
						const refreshed = await readCatalog(signal).catch(() => null);
						if (refreshed && !signal.aborted) setCatalog(refreshed);
						throw new Error(tf(t, 'tcHostConflict', { name }));
					}
					if (failure?.code === 'E_SKILL_NOT_VISIBLE' && name) throw new Error(tf(t, 'tcHostUnseen', { name }));
					if (!response.ok || typeof result?.skill?.name !== 'string' || !result.skill.name) {
						throw new Error(tf(t, 'tcHostImportFailed', { error: failure?.message || 'HTTP ' + response.status }));
					}
					if (!selectedNames.includes(result.skill.name)) await choose(result.skill.name);
				});
			}
			const close = () => { if (!busy) dismiss(); };
			return h(React.Fragment, null,
				h('button', { ref: trigger, type: 'button', className: 'at-btn', disabled, 'aria-haspopup': 'dialog', onClick: show }, withIco('plus', title)),
				open ? h(ModalBack, { onClose: close }, h('div', { className: 'at-modal at-hostskillpicker', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
					h('h2', { className: 'at-modaltitle' }, title),
					h('div', { className: 'at-modalactions' }, h('button', { type: 'button', className: 'at-btn', onClick: close, disabled: busy, 'data-modal-autofocus': true }, withIco('close', t('cancel')))),
					catalog === null ? h('div', { className: 'at-modalmeta', role: 'status' }, t('loading'))
						: catalog === false ? h('div', { className: 'at-modalerror', role: 'alert' }, t('tcHostUnavailable'))
							: h('div', { className: 'at-field' },
								selectControl({ value: selected, 'aria-label': t('tcHostPick'), onChange: (event) => setSelected(event.target.value), disabled: busy || !choices.length },
									h('option', { value: '' }, t(choices.length ? 'tcHostPick' : 'tcHostEmpty')),
									choices.map((skill) => h('option', { key: skill.name, value: skill.name }, skill.name))),
								choice?.description ? h('div', { className: 'at-modalmeta' }, choice.description) : null,
								h('div', { className: 'at-tcpick' }, h('button', { type: 'button', className: 'at-btn at-btn-primary', disabled: !choice || busy, onClick: () => void perform(() => choose(choice.name)) }, t('tcAdd')))),
					importHint ? h('div', { className: 'at-modalmeta' }, t(importHint)) : null,
					fileAccept ? h('div', { className: 'at-field' },
						canImportPack ? h('div', { className: 'at-modalmeta' }, t(catalog.workspace ? 'tcHostProjectRoot' : 'tcHostUserRoot')) : null,
						canImportPack ? inputControl({ ref: folderInput, type: 'file', webkitdirectory: '', multiple: true, hidden: true, 'aria-label': t('tcHostFolder'), onChange: (event) => importSelected(event, true) }) : null,
						inputControl({ ref: fileInput, type: 'file', accept: fileAccept, hidden: true, 'aria-label': fileLabel, onChange: (event) => importSelected(event, false) }),
						h('div', { className: 'at-tcpick' },
							h('button', { type: 'button', className: 'at-btn', disabled: busy, onClick: () => fileInput.current?.click() }, fileLabel),
							canImportPack ? h('button', { type: 'button', className: 'at-btn', disabled: busy, onClick: () => folderInput.current?.click() }, withIco('folderPlus', t('tcHostFolder'))) : null)) : null,
					progress ? h('div', { className: 'at-modalmeta', role: 'status' }, t(progress)) : null,
					error ? h('div', { className: 'at-modalerror', role: 'alert' }, error) : null)) : null);
		}
		function TalentCreator({ t, initial, onSaved, onCancel }) {
			const seed = initial && initial.draft ? talentCreatorInit(initial) : null;
			const [form, setForm] = React.useState(() => (seed ? seed.form : blankTalentForm()));
			const [pending, setPending] = React.useState(() => (seed ? seed.pending : []));
			const [installable, setInstallable] = React.useState([]);
			const [pick, setPick] = React.useState('');
			const [pickFrom, setPickFrom] = React.useState('');
			const [skName, setSkName] = React.useState('');
			const [skBody, setSkBody] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState('');
			const savedId = React.useRef('');
			const writtenSkills = React.useRef(new WeakSet());
			const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));
			React.useEffect(() => {
				let live = true;
				fetch('/ai-team/api/skills-install', { headers: { accept: 'application/json' } })
					.then((r) => r.json()).then((b) => { if (live) setInstallable(Array.isArray(b && b.skills) ? b.skills : []); })
					.catch(() => {});
				return () => { live = false; };
			}, []);
			function stage(skill) {
				if (pending.some((x) => x.name === skill.name)) { setError(t('tcSkillDup')); return false; }
				setPending((pp) => [...pp, skill]); setError(''); return true;
			}
			function addExisting() {
				const sep = String(pickFrom).indexOf('::'); if (sep < 0) return;
				const talent = pickFrom.slice(0, sep); const name = pickFrom.slice(sep + 2);
				if (stage({ name, kind: 'fork', fromTalent: talent, fromSkill: name })) { setPick(''); setPickFrom(''); }
			}
			function addWritten() {
				const name = skName.trim(); if (!name) return;
				if (stage({ name, kind: 'write', markdown: skBody })) { setPick(''); setSkName(''); setSkBody(''); }
			}
			async function importMarkdown(file) {
				const name = (file.name.replace(/\.md$/i, '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 64)) || 'skill';
				const markdown = await new Promise((resolve, reject) => {
					const reader = new FileReader();
					reader.onerror = () => reject(reader.error);
					reader.onload = () => resolve(String(reader.result ?? ''));
					reader.readAsText(file);
				});
				return stage({ name, kind: 'write', markdown });
			}
			async function save() {
				if (!form.name.trim() || busy) return;
				setBusy(true); setError('');
				try {
					const res = await fetch('/ai-team/api/talents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
						...talentFormToBody(form),
						...(seed?.model ? { model: seed.model } : {}),
						...(savedId.current ? { id: savedId.current, overwrite: true } : {}),
						skills: pending.filter((sk) => sk.kind === 'host' || writtenSkills.current.has(sk)).map((sk) => sk.name),
					}) });
					const body = await res.json().catch(() => null);
					if (!res.ok) throw new Error((body && body.error && body.error.message) || ('HTTP ' + res.status));
					savedId.current = body.talent.id;
					for (const sk of pending) {
						if (sk.kind === 'host' || writtenSkills.current.has(sk)) continue;
						const payload = sk.kind === 'fork' ? { name: sk.name, fromTalent: sk.fromTalent, fromSkill: sk.fromSkill } : sk.kind === 'member' ? { name: sk.name, fromProject: sk.fromProject, fromMember: sk.fromMember } : { name: sk.name, markdown: sk.markdown };
						const r2 = await fetch('/ai-team/api/talents/' + encodeURIComponent(savedId.current) + '/skills', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
						const b2 = await r2.json().catch(() => null);
						if (!r2.ok) throw new Error(((b2 && b2.error && b2.error.message) || ('HTTP ' + r2.status)) + ' (' + sk.name + ')');
						writtenSkills.current.add(sk);
					}
					onSaved();
				} catch (err) {
					setError((err && err.message) || String(err));
				} finally {
					setBusy(false);
				}
			}
			return h(React.Fragment, null,
				h('div', { className: 'at-modalmeta' }, t('tcHint')),
				initial && initial.error ? h('div', { className: 'at-modalerror', role: 'alert' }, initial.error) : null,
				seed ? h('div', { className: 'at-modalmeta' }, tf(t, 'tcFromMember', { name: seed.sourceName })) : null,
				seed && seed.model ? h('div', { className: 'at-modalmeta' }, tf(t, 'tcModelKept', { model: [seed.model.provider, seed.model.model].filter(Boolean).join(' / ') })) : null,
				seed && seed.missing.length ? h('div', { className: 'at-modalmeta' }, tf(t, 'tcMissing', { skills: seed.missing.join(', ') })) : null,
				h('div', { className: 'at-fieldgrid3' },
					h('label', { className: 'at-field' }, h('span', null, t('tcName')), inputControl({ value: form.name, onChange: set('name'), 'data-modal-autofocus': true })),
					h('label', { className: 'at-field' }, h('span', null, t('tcRole')), inputControl({ value: form.role, onChange: set('role') })),
					h('label', { className: 'at-field' }, h('span', null, t('tcDuty')), selectControl({ value: form.duty, onChange: set('duty') }, ['executor', 'qa', 'lead'].map((d) => h('option', { key: d, value: d }, t(DUTY_LABEL[d]))))),
					h('label', { className: 'at-field' }, h('span', null, t('tcCategory')), inputControl({ value: form.category, onChange: set('category') })),
					h('label', { className: 'at-field' }, h('span', null, t('tcTags')), inputControl({ value: form.tags, onChange: set('tags'), placeholder: t('tcTagsHint') }))),
				h('div', { className: 'at-field' }, h('span', null, t('avatarTitle')),
					h(AvatarPicker, { t, value: form.avatar, seed: avatarSeed(form.name), onChange: (avatar) => setForm((prev) => ({ ...prev, avatar })) })),
				h('label', { className: 'at-field' }, h('span', null, t('tcPersonality')), areaControl({ value: form.personality, onChange: set('personality'), placeholder: t('tcPersonalityHint') })),
				h('div', { className: 'at-field' }, h('span', null, t('tcSkills')),
					pending.length === 0 ? h('div', { className: 'at-modalmeta' }, t('tcEmpty')) : h('div', { className: 'at-tcskills' }, pending.map((sk) => h('span', { key: sk.name, className: 'at-tcskill' }, sk.name, h('button', { type: 'button', 'aria-label': t('tcRemove'), onClick: () => setPending((pp) => pp.filter((x) => x.name !== sk.name)) }, '×')))),
					h('div', { className: 'at-tcpick' },
						h(HostSkillPicker, { t, selectedNames: pending.map((skill) => skill.name), disabled: busy, onChoose: (name) => stage({ name, kind: 'host' }), onImportMarkdown: importMarkdown }),
						h('button', { type: 'button', className: 'at-btn', onClick: () => setPick(pick === 'existing' ? '' : 'existing') }, withIco('store', t('tcAddExisting'))),
						h('button', { type: 'button', className: 'at-btn', onClick: () => setPick(pick === 'write' ? '' : 'write') }, withIco('pen', t('tcWriteOwn')))),
					pick === 'existing' ? h('div', { className: 'at-tcpanel' }, selectControl({ value: pickFrom, onChange: (e) => setPickFrom(e.target.value) }, h('option', { value: '' }, t('tcPick')), installable.map((sk) => h('option', { key: sk.talent + '::' + sk.name, value: sk.talent + '::' + sk.name }, sk.name + ' — ' + sk.talentName))), h('button', { type: 'button', className: 'at-btn at-btn-primary', onClick: addExisting }, t('tcAdd'))) : null,
					pick === 'write' ? h('div', { className: 'at-tcpanel' }, inputControl({ value: skName, placeholder: t('tcSkillName'), onChange: (e) => setSkName(e.target.value) }), areaControl({ value: skBody, placeholder: t('tcSkillBody'), onChange: (e) => setSkBody(e.target.value) }), h('button', { type: 'button', className: 'at-btn at-btn-primary', onClick: addWritten }, t('tcAdd'))) : null),
				error ? h('div', { className: 'at-modalerror', role: 'alert' }, error) : null,
				h('div', { className: 'at-modalactions' },
					h('button', { type: 'button', className: 'at-btn', onClick: onCancel }, withIco('close', t('cancel'))),
					h('button', { type: 'button', className: 'at-btn at-btn-primary', disabled: !form.name.trim() || busy, onClick: save }, withIco('check', busy ? t('tcSaving') : t('tcSave')))));
		}
		function TeamComposer({ t, talents, onSaved, onCancel }) {
			const [draft, setDraft] = React.useState({ name: '', description: '', members: [], lead: 0 });
			const [query, setQuery] = React.useState('');
			const [focus, setFocus] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState('');
			const shown = filterTalents(talents, query, '');
			const byId = (id) => (talents || []).find((x) => x.id === id);
			const focused = byId(focus) || shown[0] || null;
			function add(talent) { setDraft((d) => ({ ...d, members: [...d.members, { talent: talent.id, name: '' }] })); }
			function remove(index) { setDraft((d) => ({ ...d, members: d.members.filter((_, i) => i !== index), lead: d.lead === index ? 0 : d.lead > index ? d.lead - 1 : d.lead })); }
			function rename(index, name) { setDraft((d) => ({ ...d, members: d.members.map((m, i) => (i === index ? { ...m, name } : m)) })); }
			async function save() {
				const body = teamDraftToBody(draft);
				if (!body.name || body.members.length === 0 || busy) return;
				setBusy(true); setError('');
				try {
					const res = await fetch('/ai-team/api/teams', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
					const out = await res.json().catch(() => null);
					if (!res.ok) throw new Error((out && out.error && out.error.message) || ('HTTP ' + res.status));
					onSaved(out.team);
				} catch (err) {
					setError((err && err.message) || String(err));
				} finally {
					setBusy(false);
				}
			}
			// Three columns: talent list → selected talent summary (join) → formed team (rename, set lead, remove). Buttons at the dialog top right.
			return h(ModalBack, { onClose: onCancel, busy },
				h('div', { className: 'at-modal at-modal-wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('teamComposeTitle') },
					h('h2', { className: 'at-modaltitle' }, withIco('users', t('teamComposeTitle'), 16)),
					h('div', { className: 'at-modalactions' },
						h('button', { type: 'button', className: 'at-btn', disabled: busy, onClick: onCancel }, withIco('back', t('teamBack'))),
						h('button', { type: 'button', className: 'at-btn at-btn-primary', disabled: busy || !draft.name.trim() || draft.members.length === 0, onClick: save }, withIco('check', busy ? t('saving') : t('teamSave')))),
					h('div', { className: 'at-modalmeta' }, t('teamComposeHint')),
					h('div', { className: 'at-fieldrow' },
						h('label', { className: 'at-field' }, h('span', null, t('teamName')), inputControl({ value: draft.name, onChange: (e) => setDraft({ ...draft, name: e.target.value }), 'data-modal-autofocus': true })),
						h('label', { className: 'at-field' }, h('span', null, t('teamDesc')), inputControl({ value: draft.description, onChange: (e) => setDraft({ ...draft, description: e.target.value }) }))),
					error ? h('div', { className: 'at-modalerror', role: 'alert' }, error) : null,
					h('div', { className: 'at-teamcomposer' },
						h('div', { className: 'at-pane' },
							h('div', { className: 'at-panetitle' }, t('teamPick')),
							inputControl({ className: 'at-marketsearch', type: 'search', value: query, placeholder: t('talentSearch'), 'aria-label': t('talentSearch'), onChange: (e) => setQuery(e.target.value) }),
							talents === null ? h('div', { className: 'at-modalmeta' }, t('talentLoading')) : h('div', { className: 'at-panelist', role: 'listbox', 'aria-label': t('teamPick') }, shown.map((talent) => h('button', {
								key: talent.id,
								type: 'button',
								role: 'option',
								className: 'at-pickrow',
								'aria-selected': focused && focused.id === talent.id ? 'true' : 'false',
								onClick: () => setFocus(talent.id),
								onDoubleClick: () => add(talent),
							}, h('span', { className: 'at-talenttop' }, h(Avatar, { name: talent.name, seed: avatarSeed(talent.name), avatar: talent.avatar, size: 22 }), h('span', null, talent.name, ' ', h('span', { className: 'at-pickrole' }, talent.role))), talent.duty ? h('span', { className: 'at-pickrole' }, t(DUTY_LABEL[talent.duty])) : null)))),
						h('div', { className: 'at-pane' },
							h('div', { className: 'at-panetitle' }, t('teamPickDetail')),
							focused ? h('div', { className: 'at-talent' },
								h(TalentInfo, { t, talent: focused, full: true }),
								h('div', { className: 'at-talentfoot' },
									h('span', { className: 'at-modalmeta' }, [focused.category, ...(focused.tags ?? [])].filter(Boolean).join(' · ')),
									h('span', { className: 'at-tcpick' }, h('button', { type: 'button', className: 'at-btn at-btn-small at-btn-primary', onClick: () => add(focused) }, withIco('plus', t('teamAdd'), 12)))))
								: h('div', { className: 'at-modalmeta' }, t('teamPickDetailEmpty'))),
						h('div', { className: 'at-pane' },
							h('div', { className: 'at-panetitle' }, t('teamMembers') + ' · ' + draft.members.length),
							draft.members.length === 0 ? h('div', { className: 'at-modalmeta' }, t('teamEmptyPick')) : h('div', { className: 'at-teamrows' }, draft.members.map((m, i) => {
								const talent = byId(m.talent) || { name: m.talent, role: '' };
								return h('div', { key: i, className: 'at-teamrow' },
									h(Avatar, { name: m.name || talent.name, seed: avatarSeed(m.name || talent.name), avatar: talent.avatar, size: 24 }),
									inputControl({ value: m.name, placeholder: talent.name, 'aria-label': t('teamName'), onChange: (e) => rename(i, e.target.value), onFocus: () => setFocus(m.talent) }),
									h('span', { className: 'at-modalmeta' }, talent.role),
									h('label', { className: 'at-teamlead' }, inputControl({ type: 'radio', name: 'team-lead', checked: draft.lead === i, onChange: () => setDraft({ ...draft, lead: i }) }), t('teamLead')),
									h('button', { type: 'button', className: 'at-btn at-btn-small at-iconbtn', 'aria-label': t('tcRemove'), title: t('tcRemove'), onClick: () => remove(i) }, h(Ico, { name: 'close', size: 12 })));
							}))))));
		}
		function ModelFields({ t, catalog, provider, model, effort, onEffort, onProvider, onModel, error }) {
			const providers = Array.isArray(catalog?.providers) ? catalog.providers.slice() : [];
			// Reasoning effort resolves on demand per "provider + model": different models support different tiers, and the host may switch adapters at any time,
			// so a hardcoded tier table will inevitably drift. "Not found" (service/adapter error) and "model has no tiers"
			// are shown separately; the former must not make the user think the model lacks reasoning.
			const [efforts, setEfforts] = React.useState(null);
			const [effortsError, setEffortsError] = React.useState('');
			const [effortsLoading, setEffortsLoading] = React.useState(false);
			React.useEffect(() => {
				let alive = true;
				const routeProvider = provider.trim();
				const routeModel = model.trim();
				if (routeProvider === '' || routeModel === '') {
					setEfforts(null);
					setEffortsError('');
					setEffortsLoading(false);
					return () => { alive = false; };
				}
				setEffortsLoading(true);
				const query = '?provider=' + encodeURIComponent(routeProvider) + '&model=' + encodeURIComponent(routeModel);
				fetch('/ai-team/api/model-efforts' + query, { headers: { accept: 'application/json' } })
					.then(async (response) => {
						const body = await response.json().catch(() => null);
						if (!response.ok) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
						return body;
					})
					.then((body) => {
						if (!alive) return;
						// The endpoint uses ok:false to mean "not found": do not treat it as "the model has no tiers", or the user
						// would think the model lacks reasoning while the adapter simply did not answer.
						if (body !== null && typeof body === 'object' && body.ok === false) {
							throw new Error(body?.error?.message ?? t('memberReasoningError'));
						}
						setEfforts({ efforts: Array.isArray(body?.efforts) ? body.efforts : [], defaultEffort: body?.defaultEffort ?? null });
						setEffortsError('');
					})
					.catch((cause) => {
						if (!alive) return;
						setEfforts({ efforts: [], defaultEffort: null });
						setEffortsError(cause?.message ?? String(cause));
					})
					.finally(() => { if (alive) setEffortsLoading(false); });
				return () => { alive = false; };
			}, [provider, model]);
			const availableEfforts = Array.isArray(efforts?.efforts) ? efforts.efforts : [];
			const effortOptions = availableEfforts.slice();
			// Keep a tier already in the ledger that is missing from the current list (model changed / host changed tiers) to avoid silent rewriting.
			if (typeof effort === 'string' && effort !== '' && !effortOptions.some((entry) => entry.id === effort)) {
				effortOptions.push({ id: effort, name: effort });
			}
			const effortHint = effortsError
				? tf(t, 'memberReasoningError', { message: effortsError })
				: efforts !== null && availableEfforts.length === 0 && effortsLoading === false
					? t('memberReasoningNone')
					: '';
			if (provider !== '' && !providers.some((entry) => entry.id === provider)) {
				providers.unshift({ id: provider, name: provider, models: model === '' ? [] : [{ id: model, name: model }], modelCount: model === '' ? 0 : 1 });
			}
			const selected = providers.find((entry) => entry.id === provider);
			const models = Array.isArray(selected?.models) ? selected.models.slice() : [];
			if (model !== '' && !models.some((entry) => entry.id === model)) models.unshift({ id: model, name: model });
			const fallbackProvider = catalog?.defaultModel?.provider ?? '';
			const fallbackModel = catalog?.defaultModel?.model ?? '';
			const chooseProvider = (event) => {
				const next = event.target.value;
				onProvider(next);
				if (next === '') {
					onModel('');
					return;
				}
				if (fallbackProvider === next && fallbackModel !== '') {
					onModel(fallbackModel);
					return;
				}
				const entry = providers.find((candidate) => candidate.id === next);
				onModel(entry?.models?.[0]?.id ?? '');
			};
			const hint = error
				? error
				: catalog === null
					? t('memberModelsLoading')
					: providers.length === 0
						? t('memberNoProviders')
						: provider !== '' && models.length === 0
							? t('memberNoModels')
							: '';
			return h('div', { className: 'at-modelfields' },
				h('div', { className: 'at-fieldrow' },
					h('label', { className: 'at-field' }, h('span', null, t('memberProvider')),
						selectControl({ value: provider, onChange: chooseProvider },
							h('option', { value: '' }, t('memberProviderDefault')),
							providers.map((entry) => h('option', { key: entry.id, value: entry.id }, entry.name + (entry.modelCount ? ' · ' + entry.modelCount : ''))),
						)
					),
					h('label', { className: 'at-field' }, h('span', null, t('memberModel')),
						selectControl({
							value: model,
							disabled: provider === '' || models.length === 0,
							onChange: (event) => onModel(event.target.value),
						},
							h('option', { value: '' }, t('memberModelDefault')),
							models.map((entry) => h('option', { key: entry.id, value: entry.id }, entry.name === entry.id ? entry.id : entry.name + ' · ' + entry.id)),
						)
					),
					h('label', { className: 'at-field' }, h('span', null, t('memberReasoning')),
						selectControl({
							value: typeof effort === 'string' ? effort : '',
							disabled: provider === '' || model === '' || effortsLoading,
							onChange: (event) => onEffort(event.target.value),
						},
							h('option', { value: '' }, t('memberReasoningDefault')),
							effortOptions.map((entry) => h('option', { key: entry.id, value: entry.id }, entry.name === entry.id ? entry.id : entry.name + ' · ' + entry.id)),
						)
					)
				),
				hint ? h('div', { className: 'at-fieldhint' }, hint) : null,
				effortHint ? h('div', { className: 'at-fieldhint' }, effortHint) : null);
		}

		// <stream-follow>
		/**
		 * Main-stream "follow latest" rule (#33: opening main stream always stayed at the oldest message and needed manual scrolling to the bottom).
		 * Only reads/writes the passed element's scrollTop/scrollHeight/clientHeight, not DOM structure, for unit tests.
		 *   - after opening main stream / switching projects (reset) stick to bottom; keep sticking when content arrives late or grows;
		 *   - a user near the bottom (≤ threshold) counts as following, and new messages auto-stick;
		 *   - after the user scrolls up do not move their position (data refresh must not change user scroll), only accumulate unread count,
		 *     with the "↓ N new messages" button (jump) returning to the bottom.
		 */
		function createStreamFollower({ threshold = 48 } = {}) {
			let pinned = true;
			let unseen = 0;
			let count = null;
			const distance = (el) => el.scrollHeight - el.scrollTop - el.clientHeight;
			const bottom = (el) => Math.max(0, el.scrollHeight - el.clientHeight);
			return {
				reset() { pinned = true; unseen = 0; count = null; },
				onScroll(el) {
					pinned = distance(el) <= threshold;
					if (pinned) unseen = 0;
					return unseen;
				},
				/** Called after message count or content changes; returns { scrollTo: number|null, unseen }. */
				onContent(el, nextCount) {
					const grown = count === null ? 0 : Math.max(0, nextCount - count);
					count = nextCount;
					if (pinned) { unseen = 0; return { scrollTo: bottom(el), unseen }; }
					unseen += grown;
					return { scrollTo: null, unseen };
				},
				/** Called when layout grows (card expands, font arrives late): stick only when following. */
				onResize(el) { return pinned ? bottom(el) : null; },
				jump(el) { pinned = true; unseen = 0; return bottom(el); },
				get pinned() { return pinned; },
			};
		}
		// </stream-follow>

		// <textarea-fit>
		/**
		 * Composer grows with content (#65: the input showed only one or two lines; long text was neither fully visible nor resizable).
		 *   - height = max(content height, user-dragged height), capped at maxHeight, scrollbar only beyond that;
		 *   - if the user dragged the bottom-right corner (differs from last auto-fit), record it as the floor and keep it after clearing/sending;
		 * Reads/writes only the passed element's style/dataset/scrollHeight/offsetHeight for unit tests.
		 */
		function fitTextarea(el, maxHeight) {
			if (el === null || el === undefined || el.style === undefined) return null;
			const floor = Number(el.dataset?.userHeight) || 0;
			el.style.height = 'auto';
			const want = Math.max(el.scrollHeight, floor);
			const height = Math.min(want, maxHeight);
			el.style.height = height + 'px';
			el.style.overflowY = want > maxHeight ? 'auto' : 'hidden';
			if (el.dataset) el.dataset.fitHeight = String(height);
			return height;
		}
		/** Called at drag end: height differs from auto-fit = user manually adjusted; record as the floor. */
		function rememberTextareaDrag(el) {
			if (el === null || el === undefined || !el.dataset) return null;
			const fitted = Number(el.dataset.fitHeight) || 0;
			if (Math.abs(el.offsetHeight - fitted) <= 2) return null;
			el.dataset.userHeight = String(el.offsetHeight);
			return el.offsetHeight;
		}
		// </textarea-fit>

		// The composer follows the actual panel. Resizing the host split also changes wrapping and required height.
		function useFitTextarea(ref, value, hasExtras) {
			function fit() {
				const el = ref?.current;
				const panel = el?.closest?.('.at-right,.at-center');
				if (!el || (panel && !el.clientWidth)) return;
				const height = panel?.clientHeight || globalThis.innerHeight || 800;
				const cap = panel?.classList.contains('at-right') ? 0.30 : 0.45;
				const cssLimit = panel && Number.parseFloat(getComputedStyle(el).maxHeight);
				fitTextarea(el, Math.min(cssLimit || Infinity, Math.max(48, Math.floor(height * cap))));
			}
			React.useLayoutEffect(fit, [ref, value, hasExtras]);
			React.useLayoutEffect(() => {
				const panel = ref?.current?.closest?.('.at-right,.at-center');
				if (!panel || typeof ResizeObserver !== 'function') return;
				const observer = new ResizeObserver(fit);
				observer.observe(panel);
				return () => observer.disconnect();
			}, [ref]);
		}

		// <member-copy>
		// Avatar: the plugin draws locally by name (@suifei/hash-avatar latest fetched from npm at runtime); talent and members hired by original name have the same face.
		const AVATAR_ROUTE = '/ai-team/api/avatar.svg';
		/** Values recognized before the library reports (same as BASE_OPTIONS in lib/domain/avatar.js). */
		const AVATAR_BASE_OPTIONS = { genders: ['male', 'female', 'neutral'], ages: ['baby', 'teen', 'youth', 'middle', 'old'], races: ['asian', 'white', 'black', 'brown', 'auto'], groups: { human: ['asian', 'white', 'black', 'brown', 'auto'] }, arts: ['flat'] };
		/** Current avatar library: version goes into the image URL (version change = URL change, old cache does not block new images); allowed values feed the picker. Filled by /ai-team/api/avatar/meta. */
		const AVATAR_META = { version: '', options: AVATAR_BASE_OPTIONS };
		function setAvatarMeta(body) {
			const o = body && body.options;
			const list = (value, fallback) => (Array.isArray(value) && value.length > 0 ? value.filter((x) => typeof x === 'string') : fallback);
			const groups = o && o.groups && typeof o.groups === 'object' ? Object.fromEntries(Object.entries(o.groups).filter(([, v]) => Array.isArray(v) && v.length > 0)) : {};
			AVATAR_META.version = body && typeof body.version === 'string' ? body.version : '';
			AVATAR_META.options = o ? { genders: list(o.genders, AVATAR_BASE_OPTIONS.genders), ages: list(o.ages, AVATAR_BASE_OPTIONS.ages), races: list(o.races, AVATAR_BASE_OPTIONS.races), groups: Object.keys(groups).length > 0 ? groups : AVATAR_BASE_OPTIONS.groups, arts: list(o.arts, AVATAR_BASE_OPTIONS.arts) } : AVATAR_BASE_OPTIONS;
			return AVATAR_META;
		}
		/** Option display name: translation if available, otherwise the raw id for library-added values with no name yet. */
		function avatarLabel(t, key, prefix = 'avatar_') {
			const text = typeof t === 'function' ? t(prefix + key) : '';
			return typeof text === 'string' && text !== '' && !text.endsWith(prefix + key) ? text : key;
		}
		/** New parameters after picking; if art goes back to the library's first (default flat), omit it from parameters. */
		function avatarPickNext(current, key, option) {
			const next = { ...current, [key]: option };
			if (key === 'art' && option === AVATAR_META.options.arts[0]) delete next.art;
			return next;
		}
		/** Members with no avatar set and no source talent found: Asian, youth, unspecified gender. */
		const AVATAR_FALLBACK = { gender: 'neutral', age: 'youth', race: 'asian' };
		/** Initial options on self-creation: Asian, youth, male. */
		const AVATAR_PICK_DEFAULT = { gender: 'male', age: 'youth', race: 'asian' };
		/** Current project member name → { seed, avatar }, for places that only have a name (messages, people pool). */
		const AVATAR_INDEX = new Map();
		/** The avatar seed is the name: talent and members hired by original name share the same face; renaming changes the face, parameters stay. */
		function avatarSeed(name) {
			return String(name ?? '').trim() || '?';
		}
		function avatarUrl(seed, avatar, size) {
			const o = AVATAR_META.options;
			const lists = { gender: o.genders, age: o.ages, race: o.races };
			const pick = (key) => (lists[key].includes(avatar && avatar[key]) ? avatar[key] : AVATAR_FALLBACK[key]);
			const px = Math.max(16, Math.min(1024, Math.round((Number(size) || 24) * 2)));
			const art = avatar && o.arts.includes(avatar.art) && avatar.art !== o.arts[0] ? '&art=' + avatar.art : '';
			const version = AVATAR_META.version ? '&v=' + encodeURIComponent(AVATAR_META.version) : '';
			return AVATAR_ROUTE + '?name=' + encodeURIComponent(String(seed ?? '')) + '&gender=' + pick('gender') + '&age=' + pick('age') + '&race=' + pick('race') + art + '&size=' + px + version;
		}
		/** Member avatar parameters: self-set > source talent > default (lead uses middle age). */
		function memberAvatarOf(agent, talents) {
			if (agent && agent.avatar) return agent.avatar;
			const talent = (Array.isArray(talents) ? talents : []).find((x) => x && x.id === (agent && agent.talent));
			if (talent && talent.avatar) return talent.avatar;
			return { ...AVATAR_FALLBACK, age: agent && agent.duty === 'lead' ? 'middle' : AVATAR_FALLBACK.age };
		}
		function rememberAvatars(agents, talents) {
			AVATAR_INDEX.clear();
			for (const agent of Array.isArray(agents) ? agents : []) {
				if (agent && agent.kind !== 'human' && agent.name) AVATAR_INDEX.set(agent.name, { seed: avatarSeed(agent.name), avatar: memberAvatarOf(agent, talents) });
			}
		}
		/**
		 * Copy member (#65: wanting two "Xuance" to write code together required manually refilling everything).
		 * Keep role, personality, run config, model, output limit, and skills; no notes, sessions, or tasks (those are the original member's own history).
		 * Name = original name without trailing digits + smallest free number: Xuance → Xuance2, copying Xuance2 → Xuance3.
		 */
		function copyMemberDraft(source, takenNames) {
			const taken = new Set((Array.isArray(takenNames) ? takenNames : []).map((name) => String(name ?? '').trim()));
			const base = String(source?.name ?? '').trim().replace(/\s*\d+$/, '') || 'agent';
			let n = 2;
			while (taken.has(base + n)) n += 1;
			const config = source?.config ?? {};
			const maxTokens = Number(config.maxTokens);
			return {
				name: base + n,
				role: typeof source?.role === 'string' ? source.role : '',
				personality: typeof source?.personality === 'string' ? source.personality : '',
				preset: config.preset ?? source?.preset ?? 'standard',
				provider: config.provider ?? '',
				model: config.model ?? '',
				reasoningEffort: config.reasoningEffort ?? '',
				maxTokens: Number.isSafeInteger(maxTokens) && maxTokens > 0 ? maxTokens : null,
				skills: (Array.isArray(source?.skills) ? source.skills : []).filter((skill) => typeof skill === 'string' && skill.trim() !== ''),
				sourceName: String(source?.name ?? ''),
				avatar: source?.avatar ?? null,
			};
		}
		/**
		 * Talent market "Recruit": prefill the add-member form from the talent (same draft shape as copy member); append a number if the name is taken;
		 * record source talent and version, duty, written to the ledger with member.add.
		 */
		function hireTalentDraft(talent, takenNames) {
			const taken = new Set((Array.isArray(takenNames) ? takenNames : []).map((name) => String(name ?? '').trim()));
			const base = String(talent?.name ?? '').trim() || 'agent';
			let name = base;
			for (let n = 2; taken.has(name); n += 1) name = base + n;
			const model = talent?.model ?? {};
			return {
				name,
				role: typeof talent?.role === 'string' ? talent.role : '',
				personality: typeof talent?.personality === 'string' ? talent.personality : '',
				preset: 'standard',
				provider: model.provider ?? '',
				model: model.model ?? '',
				reasoningEffort: model.reasoningEffort ?? '',
				maxTokens: null,
				skills: (Array.isArray(talent?.skills) ? talent.skills : []).filter((skill) => typeof skill === 'string' && skill.trim() !== ''),
				sourceName: base,
				talent: { id: String(talent?.id ?? ''), version: String(talent?.version ?? '') },
				duty: ['lead', 'qa', 'executor'].includes(talent?.duty) ? talent.duty : null,
				avatar: talent?.avatar ?? null,
			};
		}
		/** Talent market filter: exact category match; keyword searched in name, role, category, tags, description, skills (case-insensitive). */
		function filterTalents(talents, query, category) {
			const q = String(query ?? '').trim().toLowerCase();
			return (Array.isArray(talents) ? talents : []).filter((talent) => {
				if (category && talent.category !== category) return false;
				if (q === '') return true;
				return [talent.name, talent.role, talent.category, talent.description, ...(talent.tags ?? []), ...(talent.skills ?? [])]
					.some((field) => String(field ?? '').toLowerCase().includes(q));
			});
		}
		function blankTalentForm() {
			return { name: '', role: '', duty: 'executor', category: '', tags: '', personality: '', avatar: { ...AVATAR_PICK_DEFAULT } };
		}
		/** New talent form → POST /api/talents request body: tags split by comma/ideographic comma/whitespace, duty only one of three. */
		function talentFormToBody(form) {
			const tags = String((form && form.tags) || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
			return {
				name: String((form && form.name) || '').trim(),
				role: String((form && form.role) || '').trim(),
				duty: ['lead', 'qa', 'executor'].includes(form && form.duty) ? form.duty : 'executor',
				category: String((form && form.category) || '').trim(),
				tags,
				personality: String((form && form.personality) || '').trim(),
				...(form && form.avatar ? { avatar: form.avatar } : {}),
			};
		}
		/**
		 * "Save as talent": keep host skill references, stash skills that can be copied from the member, list skills not found separately.
		 */
		function talentCreatorInit(initial) {
			const draft = (initial && initial.draft) || {};
			const skills = Array.isArray(draft.skills) ? draft.skills : [];
			return {
				form: { name: String(draft.name || ''), role: String(draft.role || ''), duty: ['lead', 'qa', 'executor'].includes(draft.duty) ? draft.duty : 'executor', category: String(draft.category || ''), tags: (Array.isArray(draft.tags) ? draft.tags : []).join(', '), personality: String(draft.personality || ''), avatar: draft.avatar ? { ...draft.avatar } : { ...AVATAR_PICK_DEFAULT } },
				pending: skills.filter((x) => x && x.found).map((x) => x.host === true
					? { name: x.name, kind: 'host' }
					: { name: x.name, kind: 'member', fromProject: initial.projectId, fromMember: initial.memberId }),
				missing: skills.filter((x) => x && !x.found).map((x) => x.name),
				model: draft.model && (draft.model.provider || draft.model.model) ? draft.model : null,
				sourceName: String(draft.name || ''),
			};
		}
		/** Team draft → POST /api/teams request body: members carry only talent id and (changed) name; lead is an index, out of range falls back to the first. */
		function teamDraftToBody(draft) {
			const members = (Array.isArray(draft && draft.members) ? draft.members : []).filter((m) => m && m.talent).map((m) => (String(m.name || '').trim() ? { talent: m.talent, name: String(m.name).trim() } : { talent: m.talent }));
			const lead = Number.isInteger(draft && draft.lead) && draft.lead >= 0 && draft.lead < members.length ? draft.lead : 0;
			return { name: String((draft && draft.name) || '').trim(), description: String((draft && draft.description) || '').trim(), members, lead };
		}
		/** One-line team summary: lead marked with a star, the rest listed by name. */
		function teamMembersLine(team) {
			return (Array.isArray(team && team.members) ? team.members : []).map((m) => (m.id === team.lead ? '★' : '') + m.name + (m.role ? '·' + m.role : '')).join(', ');
		}
		// </member-copy>

		// <composer-rich>
		function composingKey(event) {
			return event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229;
		}
		/**
		 * @ and attachments in the composer (#65). Pure functions for unit tests; the server recognizes @ with the same roster rule (rich-message.js).
		 * mentionQuery: when there is no whitespace from the nearest @ before the caret to the caret and no more than 16 chars, returns { start, query }.
		 */
		function mentionQuery(text, caret) {
			const before = String(text ?? '').slice(0, caret);
			const at = before.lastIndexOf('@');
			if (at === -1) return null;
			const query = before.slice(at + 1);
			if (/\s/.test(query) || query.length > 16) return null;
			return { start: at, query };
		}
		/** Active agents whose name starts with query first, then contains it; at most 8. */
		function mentionCandidates(agents, query) {
			const q = String(query ?? '').toLowerCase();
			const active = (Array.isArray(agents) ? agents : []).filter((agent) => agent?.status !== 'retired' && typeof agent?.name === 'string' && agent.name !== '');
			const starts = active.filter((agent) => agent.name.toLowerCase().startsWith(q));
			const contains = active.filter((agent) => !agent.name.toLowerCase().startsWith(q) && agent.name.toLowerCase().includes(q));
			return [...starts, ...contains].slice(0, 8);
		}
		/** Replace start..caret with "@name ", returning new text and new caret. */
		function applyMention(text, start, caret, name) {
			const value = String(text ?? '');
			const inserted = '@' + name + ' ';
			return { text: value.slice(0, start) + inserted + value.slice(caret), caret: start + inserted.length };
		}
		const ATTACH_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
		/** Browser File → upload kind: the four image types the host accepts go as image (normalized, shown to the model); everything else goes verbatim as a file. */
		function attachmentKind(file) {
			return ATTACH_IMAGE_TYPES.includes(file?.type) ? 'image' : 'file';
		}
		function fmtBytes(bytes) {
			const n = Number(bytes) || 0;
			if (n < 1024) return n + ' B';
			if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + ' KB';
			return (n / 1024 / 1024).toFixed(1) + ' MB';
		}
		// </composer-rich>

		/**
		 * React wiring for "follow latest" scroll containers (shared by main stream and task records).
		 *   key   change resets and sticks to bottom (switch project/tab/task);
		 *   shown measure size only when the container is present;
		 *   count/tail item count and the last item's identity; on change, stick or accumulate unread based on follower.
		 * Use only useLayoutEffect: size reads/writes must finish before paint to avoid flashing to top then jumping to bottom.
		 */
		function useFollowLatest({ key, shown, count, tail }) {
			const ref = React.useRef(null);
			const followerRef = React.useRef(null);
			if (followerRef.current === null) followerRef.current = createStreamFollower();
			const [unseen, setUnseen] = React.useState(0);
			React.useLayoutEffect(() => {
				followerRef.current.reset();
				setUnseen(0);
			}, [key]);
			React.useLayoutEffect(() => {
				const el = ref.current;
				if (!shown || el === null || el === undefined) return;
				const step = followerRef.current.onContent(el, count);
				if (step.scrollTo !== null) el.scrollTop = step.scrollTo;
				setUnseen(step.unseen);
			}, [key, shown, count, tail]);
			React.useLayoutEffect(() => {
				const el = ref.current;
				if (!shown || el === null || el === undefined || typeof ResizeObserver !== 'function') return undefined;
				// Observe each direct child block: the container's own height is fixed; content growth (card expand, font late) shows only on children.
				const observer = new ResizeObserver(() => {
					const to = followerRef.current.onResize(el);
					if (to !== null) el.scrollTop = to;
				});
				for (const child of Array.from(el.children ?? [])) observer.observe(child);
				return () => observer.disconnect();
			}, [key, shown, count]);
			return {
				ref,
				unseen,
				onScroll: (event) => setUnseen(followerRef.current.onScroll(event.currentTarget)),
				jump: () => {
					const el = ref.current;
					if (el !== null && el !== undefined) el.scrollTop = followerRef.current.jump(el);
					setUnseen(0);
				},
			};
		}

		/** "↓ N new messages": zero-height anchor + absolutely positioned button, out of flow, changing no scroll position. */
		function JumpToLatest({ t, unseen, onJump }) {
			if (!(unseen > 0)) return null;
			return h('div', { className: 'at-streamjumpanchor' },
				h('button', { className: 'at-streamjump', type: 'button', onClick: onJump },
					h(Ico, { name: 'down', size: 12 }), tf(t, 'streamUnseen', { count: unseen })));
		}

		async function bootstrapResponseError(response, t) {
			const label = 'HTTP ' + response.status + ' for /ai-team/api/bootstrap';
			if (response.status !== 503) return new Error(label);
			let code;
			try { code = (await response.json())?.error?.code; } catch {}
			if (code === 'BOOT_FAILED') return new Error(label + ' (' + code + '). ' + t('bootFailure503'));
			if (code === 'E_TRUST_FENCE_UNAVAILABLE') return new Error(label + ' (' + code + '). ' + t('bootConnection503'));
			return new Error(label + '. ' + t('bootUnknown503'));
		}

		// Async upload and assignment receipts use the project at initiation; never write A's draft to currently open B.
		function useProjectValue(projectId, initial) {
			const [values, setValues] = React.useState({});
			const read = all => Object.hasOwn(all, projectId) ? all[projectId] : initial;
			return [read(values), (change,target=projectId) => setValues(prev => ({
				...prev, [target]: typeof change === 'function' ? change(Object.hasOwn(prev,target)?prev[target]:initial) : change,
			}))];
		}

		// Each edit has an independent snapshot. Even after deleting and re-entering the same text, an old receipt can only clean the original draft.
		function useProjectDraft(projectId) {
			const [snapshot, set] = useProjectValue(projectId, null);
			return [snapshot?.text ?? '', text => set({ text }), () => set(current => current === snapshot ? null : current)];
		}

		function Workbench({ t, ctx, initialBoardProject = '' }) {
			const [phase, setPhase] = React.useState('loading');
			const [data, setData] = React.useState(null);
			const [loadError, setLoadError] = React.useState('');
			const [projectId, setProjectId] = React.useState(initialBoardProject);
			const [scope, setScope] = React.useState('project');
			const [tab, setTab] = React.useState(initialBoardProject ? 'board' : 'main');
			const [selected, setSelected] = React.useState('');
			const [threadOpen, setThreadOpen] = React.useState(false);
			const [draftMode, setMode] = useProjectValue(projectId, 'discuss');
			const [qaTask, setQaTask] = useProjectValue(projectId, false);
			const [taskDefinition, setTaskDefinition, clearSentDefinition] = useProjectDraft(projectId);
			const [qaChecklistText, setQaChecklistText, clearSentChecklist] = useProjectDraft(projectId);
			const [draft, setDraft, clearSentDraft] = useProjectDraft(projectId);
			const [note, setNote] = React.useState('');
			const [toasts, setToasts] = React.useState([]);
			const [rightNote, setRightNote] = React.useState('');
			const [replies,setReplies] = React.useState({});
			const replyKey = JSON.stringify([projectId,selected]);
			const reply = replies[replyKey]?.text ?? '';
			function setReply(text,base=replyBase) {
				setReplies(prev=>{
					const next = {...prev};
					if (text) next[replyKey] = {text,base};
					else delete next[replyKey];
					return next;
				});
			}
			const [follows, setFollows] = React.useState({});
			const [doneOpen, setDoneOpen] = React.useState(true);
			const [boardFilter, setBoardFilter] = React.useState('all');
			const [converting, setConverting] = React.useState(false);
			const [cTitle, setCTitle] = React.useState('');
			const [cDod, setCDod] = React.useState('');
			const [reviewDraft, setReviewDraft] = React.useState(null);
			const [addOpen, setAddOpen] = React.useState(false);
			const [mCopy, setMCopy] = React.useState(null);
			// Talent market ("Add Member" dialog first page): recruitable talent, filters, and current page.
			const [mTab, setMTab] = React.useState('market');
			const [talents, setTalents] = React.useState(null);
			// When avatar library meta arrives, redraw (image URL includes library version, picker switches to library allowed values).
			const [, setAvatarRev] = React.useState(0);
			const [talentError, setTalentError] = React.useState('');
			const [catalogInfo, setCatalogInfo] = React.useState(null);
			const [catalogBusy, setCatalogBusy] = React.useState(false);
			const [catalogNote, setCatalogNote] = React.useState('');
			const [talentQuery, setTalentQuery] = React.useState('');
			const [talentCategory, setTalentCategory] = React.useState('');
			// "Save as talent": member draft (server-generated), prefilled into the new talent page.
			const [talentInit, setTalentInit] = React.useState(null);
			const [mName, setMName] = React.useState('');
			const [mRole, setMRole] = React.useState('');
			const [mAvatar, setMAvatar] = React.useState(null);
			const [mPrompt, setMPrompt] = React.useState('');
			const [mProvider, setMProvider] = React.useState('');
			const [mEffort, setMEffort] = React.useState('');
			const [mModel, setMModel] = React.useState('');
			const [modelCatalog, setModelCatalog] = React.useState(null);
			const [modelCatalogError, setModelCatalogError] = React.useState('');
			const [mOwner, setMOwner] = React.useState(false);
			const [mBusy, setMBusy] = React.useState(false);
			const [mError, setMError] = React.useState('');
			const [profile, setProfile] = React.useState(null);
			const profileAgent = profile?.projectId===projectId && data?.project?.id===projectId ? profile.agent : null;
			// Different projects can reuse the same member id. Async receipts from an old dialog can only update the profile that was opened.
			function setProfileAgent(agent) {
				setProfile(current=>{
					if (!current || current.token!==profile?.token) return current;
					return agent ? {...current,agent} : null;
				});
			}
			const [pName, setPName] = React.useState('');
			const [pRole, setPRole] = React.useState('');
			const [pAvatar, setPAvatar] = React.useState(null);
			const [pPersonality, setPPersonality] = React.useState('');
			const [pPreset, setPPreset] = React.useState('standard');
			const [pProvider, setPProvider] = React.useState('');
			const [pModel, setPModel] = React.useState('');
			const [pMaxTokens, setPMaxTokens] = React.useState('');
			const [pEffort, setPEffort] = React.useState('');
			const [pNote, setPNote] = React.useState('');
			const [pSkill, setPSkill] = React.useState('');
			const memberFeed = React.useRef(null);
			const memberDrafts = React.useRef(new Map());
			const [pEvolve, setPEvolve] = React.useState('');
			const [pTab, setPTab] = React.useState('basic');
			// People pool "Configure model" dialog: selected member names (null = closed).
			const [peopleModel, setPeopleModel] = React.useState(null);
			const [newOpen, setNewOpen] = React.useState(false);
			const [nAdvanced,setNAdvanced] = React.useState(false);
			const [nName, setNName] = React.useState('');
			const [nGoal, setNGoal] = React.useState('');
			const suggestedName=Array.from(firstSentence(nGoal)).slice(0,32).join('');
			const projectName=nName.trim() || suggestedName;
			const [nWorkspace, setNWorkspace] = React.useState('');
			// New-project team picker (2d): team list, selected team, team panel.
			const [teamList, setTeamList] = React.useState(null);
			const [nTeam, setNTeam] = React.useState('');
			const defaultTeam = React.useRef('');
			const [teamLoadError, setTeamLoadError] = React.useState('');
			const [teamComposeOpen, setTeamComposeOpen] = React.useState(false);
			const [teamSwitching, setTeamSwitching] = React.useState(false);
			const projectSwitchRef = React.useRef(false);
			const teamLoadSeqRef = React.useRef(0);
			const selectedTeam = (teamList || []).find((entry) => !entry.broken && entry.id === nTeam) || null;
			const [workspaceOpen, setWorkspaceOpen] = React.useState(false);
			const [workspaceDraft, setWorkspaceDraft] = React.useState('');
			const [workspaceError, setWorkspaceError] = React.useState('');
			const [workspaceBusy, setWorkspaceBusy] = React.useState(false);
			const [workspacePicker, setWorkspacePicker] = React.useState(null);
			const workspacePickRequest = React.useRef(0);
			React.useEffect(() => {
				setWorkspacePicker((picker) => (picker && (picker.form === 'new' ? !newOpen : !workspaceOpen) ? null : picker));
				return () => { workspacePickRequest.current += 1; };
			}, [newOpen, workspaceOpen]);
			const [memberView, setMemberView] = React.useState(null);
			// People pool (global layer): fetch the aggregated view once when entering that scope.
			const [peopleData, setPeopleData] = React.useState(null);
			const [peopleError, setPeopleError] = React.useState('');
			const [peopleLoading, setPeopleLoading] = React.useState(false);
			// People pool fetch counter: concurrent/out-of-order responses only honor the latest.
			const peopleSeqRef = React.useRef(0);
			// Risk list (R-07): fetch the current project's three risk kinds when entering inbox.
			const [riskSnapshot, setRiskSnapshot] = React.useState(null);
			const risksData = riskSnapshot?.projectId === projectId ? riskSnapshot?.risks : null;
			// R-18 task event history.
			const [taskEventsData, setTaskEventsData] = React.useState(null);
			const riskSeqRef = React.useRef(0);
			// R-18 task event history (read-only).
			function openTaskEvents(taskId, focus = 'timeline', background = false) {
				const seq = ++historyRequest.current;
				const task=data?.tasks?.find(row=>row.id===taskId);
				fetch(`/ai-team/api/projects/${encodeURIComponent(projectId || '')}/tasks/${encodeURIComponent(taskId)}/events`, { headers: { accept: 'application/json' } })
					.then(async (response) => {
						const payload = await response.json().catch(() => null);
						if (!response.ok) throw new Error(payload?.error?.message ?? ('HTTP ' + response.status));
						if(seq!==historyRequest.current)return;
						setTaskEventsData(previous=>{
							if(background && (previous?.taskId!==taskId || previous.projectId!==projectId))return previous;
							return {...(background?previous:{projectId,taskId,focus,request:seq}),revision:task?.revision,replies:task?.replies,stale:false,
								events:payload.events??[],runs:payload.runs??[],actions:payload.actions??[],incompleteSessions:payload.incompleteSessions};
						});
					})
					.catch(() => { if(seq===historyRequest.current) setTaskEventsData(previous=>background?
						previous?.taskId===taskId && previous.projectId===projectId ? {...previous,stale:true}:previous :{projectId,taskId,error:true}); });
			}
			// R-09 cross-project pending-acceptance queue.
			const [pendingRows, setPendingRows] = React.useState(null);
			const pendingSeqRef = React.useRef(0);
			const [inboxSection,setInboxSection] = React.useState('unread');
			// Fetch failure and "truly no pending acceptance" must be distinguishable (the old implementation wrote failure as an empty array).
			const [pendingError, setPendingError] = React.useState('');
			function loadPending() {
				const seq=++pendingSeqRef.current;
				fetch('/ai-team/api/pending-acceptance', { headers: { accept: 'application/json' } })
					.then(async (response) => {
						const payload = await response.json().catch(() => null);
						if (seq!==pendingSeqRef.current) return;
						if (!response.ok) throw new Error(payload?.error?.message ?? ('HTTP ' + response.status));
						setPendingRows(Array.isArray(payload?.rows) ? payload.rows : []);
						setPendingError('');
					})
					.catch((error) => { if (seq===pendingSeqRef.current) setPendingError(error?.message ?? String(error)); });
			}
			function loadRisks(target = projectId) {
				const seq = ++riskSeqRef.current;
				fetch('/ai-team/api/risks' + (target ? '?project=' + encodeURIComponent(target) : ''), { headers: { accept: 'application/json' } })
					.then(async (response) => {
						const payload = await response.json().catch(() => null);
						if (!response.ok) throw new Error(payload?.error?.message ?? ('HTTP ' + response.status));
						if (seq !== riskSeqRef.current) return;
						setRiskSnapshot({projectId:payload?.projectId ?? target, risks:payload?.risks});
					})
					.catch(() => { if (seq === riskSeqRef.current) setRiskSnapshot({projectId:target,error:true}); });
			}
			// Latest scope mirror: SSE callbacks cannot get the latest value in the effect closure.
			const scopeRef = React.useRef(scope);
			// SSE stream-down one-time notice: show once, reset after recovery.
			const streamDownRef = React.useRef(false);
			// Send in-flight guard: double-clicking or pressing Ctrl+Enter repeatedly would submit the same message/reply twice.
			const sendingRef = React.useRef(false);
			scopeRef.current = scope;
			const [nBusy, setNBusy] = React.useState(false);
			const [nBlueprintMode, setNBlueprintMode] = React.useState(false);
			const [nIntake, setNIntake] = React.useState(emptyBlueprintIntake);
			const [blueprintOptions, setBlueprintOptions] = React.useState([]);
			const [blueprintPreview, setBlueprintPreview] = React.useState(null);
			const [backgroundProject, setBackgroundProject] = React.useState('');
			const [blueprintOpen, setBlueprintOpen] = React.useState('');
			const newProjectBusy = React.useRef(false);
			const creationRequest = React.useRef(null);
			const [createdProject,setCreatedProject] = React.useState(null);
			const [nError, setNError] = React.useState('');
			const [pSuccessor, setPSuccessor] = React.useState('');
			const [pBusy, setPBusy] = React.useState(false);
			const [pError, setPError] = React.useState('');
			const [replyBase, setReplyBase] = React.useState(null);
			// R-06 decision feedback highlight: the stream message id pointed to in the main stream.
			const [streamHighlight, setStreamHighlight] = React.useState(null);
			// P1b bulk-cancel busy flag — must be before the Skeleton early-return
			// (React hook counts must be constant between renders, else #310).
			const [cancelAllBusy, setCancelAllBusy] = React.useState(false);
			// P17 person alias binding input (same as above: hooks before early-return).
			const [aliasName, setAliasName] = React.useState('');
			const [aliasTarget, setAliasTarget] = React.useState('');
			// Self-drawn confirm/input dialog (replaces native prompt/confirm, consistent with host look).
			// dialog: { mode: 'confirm'|'prompt'|'choice', title, body, placeholder,
			//           value, options, resolve } — resolve(false|null|string).
			const [dialog, setDialog] = React.useState(null);
			const dialogSeqRef = React.useRef(0);
			// Increment key on each new dialog: WorkbenchDialog mounts as a new instance,
			// so the input's initial value (useState initial) takes effect.
			const askConfirm = (title, body) => new Promise((resolve) => {
				dialogSeqRef.current += 1;
				setDialog({ mode: 'confirm', title, body, resolve });
			});
			const askPrompt = (title, { placeholder = '', value = '', options = null, optional = false } = {}) => new Promise((resolve) => {
				dialogSeqRef.current += 1;
				setDialog({
					mode: options === null ? 'prompt' : 'choice',
					title,
					placeholder,
					value: value ?? (options && options.length > 0 ? options[0] : ''),
					options,
					optional,
					resolve,
				});
			});
			const rightRef = React.useRef(null);
			const replyRef = React.useRef(null);
			const triggerRef = React.useRef(null);
			const mobileRef = React.useRef(null);
			const [menuOpen,setMenuOpen] = React.useState(false);
			// #33 main-stream follow latest (useFollowLatest / createStreamFollower).
			const streamItems = Array.isArray(data?.stream) ? data.stream : [];
			const mainFollow = useFollowLatest({
				key: projectId + '|' + scope + '|' + tab,
				shown: scope === 'project' && tab === 'main' && data !== null,
				count: streamItems.length,
				tail: streamItems.length > 0 ? streamItems[streamItems.length - 1]?.id ?? '' : '',
			});
			const streamRef = mainFollow.ref;
			const streamUnseen = mainFollow.unseen;
			const onStreamScroll = mainFollow.onScroll;
			const jumpToLatest = mainFollow.jump;
			// R-08 shortcuts: composer focus handle + `?` help overlay toggle.
			const composerInputRef = React.useRef(null);
			const [pendingFiles, setPendingFiles] = useProjectValue(projectId, []);
			const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
			const [findOpen,setFindOpen] = React.useState(false);
			const gPrefixRef = React.useRef(0);
			// Latest-data mirror for effects that must react to `selected` alone,
			// and a monotonically increasing load sequence so a stale bootstrap
			// response can never overwrite a newer one.
			const dataRef = React.useRef(null);
			const loadSeqRef = React.useRef(0);
			const concurrencyFeed = React.useRef({});
			const applyData = (next) => {
				// Concurrent frames delivered during loading are newer than the same bootstrap snapshot; they must not go backward with board reread.
				const {latest} = concurrencyFeed.current;
				if (latest?.seq !== loadSeqRef.current || latest?.projectId !== next.project?.id) {
					concurrencyFeed.current.latest = {projectId:next.project?.id,stats:next.concurrency};
				}
				if (dataRef.current?.project?.id !== next.project?.id) setProfile(null);
				dataRef.current = next;
				setData(next);
				// First use: when the default project has no workspace, the plugin is not fully usable — open the "workspace
				// directory" editor directly and prefill the host-suggested directory; continue only after user confirmation.
				if (next?.setupRequired === true && next?.project?.workspacePath === '') {
					setWorkspaceDraft(next.defaultWorkspace ?? '');
					setWorkspaceError('');
					setWorkspaceOpen(true);
				}
			};

			React.useEffect(() => {
				let alive = true;
				const controller = typeof AbortController === 'function' ? new AbortController() : null;
				// The package is @beblank/dsh-ai-team-english; the Host prefix is /ai-team.
				// Avatar parameters come from the member's source talent: fetch the talent list when entering the workbench (switching projects) (old members with no avatar set rely on it).
				void loadTalents();
				// Avatar library version and allowed values (on first start the server waits for the library download, up to 15 seconds).
				void loadAvatarMeta();
				const query = projectId ? '?project=' + encodeURIComponent(projectId) : '';
				async function load() {
					const seq = ++loadSeqRef.current;
					let lastError = null;
					try {
						const response = await fetch('/ai-team/api/bootstrap' + query, {
							headers: { accept: 'application/json' },
							signal: controller ? controller.signal : undefined,
						});
						if (!response.ok) throw await bootstrapResponseError(response, t);
						const next = normalizePayload(await response.json());
						if (!next) throw new Error('invalid bootstrap payload');
						if (!alive || seq !== loadSeqRef.current) return;
						if (!dataRef.current && initialBoardProject && !next.projects.some((project) => project.id === initialBoardProject)) {
							throw new Error(t('archivedNote'));
						}
						applyData(next);
						setLoadError('');
						setPhase('ready');
						return;
					} catch (error) {
						lastError = error;
						if (!alive || (controller && controller.signal.aborted)) return;
					}
					if (seq !== loadSeqRef.current) return;
					// First load: an honest error state with retry. Refresh failure:
					// keep the current data, only record the diagnostic.
					if (dataRef.current === null) {
						console.error(PKG + ': bootstrap unavailable', lastError);
						setLoadError(lastError?.message ?? String(lastError ?? 'unknown'));
						setPhase('error');
					} else {
						console.error(PKG + ': bootstrap refresh failed, keeping current data', lastError);
					}
				}
				load();
				// Event-driven refresh only; the Host sends one frame per command and
				// no heartbeat/timer. A project is required — no magic fallback id here.
				// EventSource auto-reconnects only on **transient** failures; once judged dead (readyState
				// CLOSED, e.g. server returned 4xx/5xx), it will not retry and the UI stays forever on the false promise
				// "reconnecting automatically…". Here we take over rebuilding ourselves and clear the notice after recovery.
				let source = null;
				let retryTimer = null;
				let retryDelay = 2000;
				const pendingFrames = new Set();
				const flushHidden = () => {
					if (document.hidden) for (const ack of pendingFrames) ack();
				};
				document.addEventListener?.('visibilitychange', flushHidden);
				const openStream = () => {
					if (!alive || typeof EventSource !== 'function' || !projectId) return;
					source = new EventSource('/ai-team/api/projects/' + encodeURIComponent(projectId) + '/events?frames=1');
					const stream = source;
					stream.addEventListener('concurrency', raw => {
						if (!alive || source !== stream) return;
						let stats;
						try { stats = JSON.parse(raw.data); } catch { return; }
						if (!isConcurrency(stats)) return;
						concurrencyFeed.current.latest = {projectId,stats,seq:loadSeqRef.current};
						concurrencyFeed.current.notify?.();
					});
					// New member sessions make the host refresh the sidebar synchronously. Report paint progress only at startup; background windows do not wait for animation frames.
					source.addEventListener('session-frame', ({data:id}) => {
						if (!alive) return;
						const ack = () => {
							if (pendingFrames.delete(ack)) void fetch('/ai-team/api/session-frame', {
								method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({id}),
							}).catch(()=>{});
						};
						pendingFrames.add(ack);
						if (document.hidden) ack();
						else requestAnimationFrame(()=>requestAnimationFrame(()=>{
							if (typeof requestIdleCallback === 'function') requestIdleCallback(ack, {timeout:3000});
							else ack();
						}));
					});
					source.addEventListener('member-history', raw => {
						if (!alive || stream !== source) return;
						try { memberFeed.current?.notify(projectId, JSON.parse(raw.data).memberId); }
						catch (error) { console.error(PKG + ': malformed member frame', error); }
					});
					source.addEventListener('ready', () => {
						if (alive && stream === source) memberFeed.current?.notify(projectId);
					});
					source.addEventListener('change', (raw) => {
						// A late event from the previous project must not supersede the switch request.
						if (!alive || projectSwitchRef.current || dataRef.current?.project?.id!==projectId) return;
						retryDelay = 2000;
						if (streamDownRef.current) {
							streamDownRef.current = false;
							// Clear the stream-down notice after recovery; otherwise "reconnecting automatically" stays forever.
							say('');
							pushToast(t('streamUp'));
						}
						try {
							const frame = JSON.parse(raw.data);
							pushToast(notificationText(frame?.event));
						} catch (error) {
							console.error(PKG + ': malformed SSE frame', error);
						}
						// R-05: while the people pool is resident, any team change triggers a refetch (no timer,
						// event-driven refresh — matching the host SSE frame-coalescing cadence).
						if (scopeRef.current === 'people') loadPeople();
						if (scopeRef.current === 'inbox') { loadPending(); loadRisks(projectId); }
						load();
					});
					source.addEventListener('error', () => {
						if (!alive) return;
						pendingFrames.clear();
						console.error(PKG + ': event stream unavailable');
						if (!streamDownRef.current) {
							streamDownRef.current = true;
							say(t('streamDown'));
						}
						// While CONNECTING the browser retries itself, leave it; CLOSED means it gave up,
						// and we must rebuild with backoff, or it never recovers.
						if (source !== null && source.readyState === 2) {
							try { source.close(); } catch { /* already closed */ }
							source = null;
							if (retryTimer === null) {
								const delay = retryDelay;
								retryDelay = Math.min(retryDelay * 2, 30000);
								retryTimer = setTimeout(() => { retryTimer = null; openStream(); }, delay);
							}
						}
					});
				};
				openStream();
				return () => {
					alive = false;
					document.removeEventListener?.('visibilitychange', flushHidden);
					pendingFrames.clear();
					if (controller) controller.abort();
					if (retryTimer !== null) clearTimeout(retryTimer);
					if (source) source.close();
				};
			}, [projectId]);

			React.useEffect(() => {
				let alive = true;
				fetch('/ai-team/api/models', { headers: { accept: 'application/json' } })
					.then(async (response) => {
						const body = await response.json().catch(() => null);
						if (!response.ok) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
						return body;
					})
					.then((body) => {
						if (!alive) return;
						setModelCatalog({
							defaultModel: body?.defaultModel ?? null,
							providers: Array.isArray(body?.providers) ? body.providers : [],
						});
						if (body?.ok === false) setModelCatalogError(body?.error?.message ?? t('memberModelsError'));
					})
					.catch((error) => {
						if (alive) setModelCatalogError(error?.message ?? t('memberModelsError'));
					});
				return () => { alive = false; };
			}, []);

			React.useEffect(() => {
				if (!data) return;
				if (!data.projects.some((project) => project.id === projectId)) {
					const active = data.projects.find((project) => project.active);
					setProjectId(active?.id ?? data.projects[0]?.id ?? '');
				}
				if (selected && !data.tasks.some((task) => task.id === selected)) {
					setThreadOpen(false);
					setSelected(data.tasks[0]?.id ?? '');
				}
				if (!selected && data.tasks[0]) setSelected(data.tasks[0].id);
			}, [data, projectId, selected]);

			// Reset panel edit state when switching cards. A delivered version change of the same card does not affect the reply draft.
			React.useEffect(() => {
				const current = dataRef.current;
				const thread = threadFor(current, selected);
				// The host projection has no baseSeq: read headSeq. Otherwise ConflictBanner never appears.
				setReplyBase(replies[replyKey]?.base ?? thread?.headSeq ?? null);
				setReviewDraft(null);
				setConverting(false);
				setCTitle('');
				setCDod('');
				setRightNote('');
				// Clear the previous task's event history when switching tasks, to avoid mixing them up (R-18). Put it in the existing
				// effect rather than adding a new one: hook order changes would break headless render fixtures.
				setTaskEventsData(prev=>prev?.projectId===projectId && prev.taskId===selected ? prev : null);
			}, [selected,projectId]);

			React.useEffect(() => {
				if (!threadOpen) return;
				const node = rightRef.current;
				if (node && typeof node.focus === 'function') node.focus({ preventScroll: true });
			}, [threadOpen, selected]);

			function restoreFocus(node) {
				const focus = () => { if (node?.isConnected) node.focus({ preventScroll: true }); };
				if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus); else focus();
			}
			function closeThread() {
				setThreadOpen(false);
				setConverting(false);
				setRightNote('');
				restoreFocus(triggerRef.current);
				triggerRef.current = null;
			}

			React.useEffect(() => {
				if (!threadOpen && !memberView) return undefined;
				const onKey = (event) => {
					if (event.key !== 'Escape' || composingKey(event)) return;
					// Host overlays handle Escape first (defaultPrevented); don't swallow.
					if (event.defaultPrevented) return;
					// The plugin's own modals (confirm/form) are higher: yield and close the modal first.
					if (document.querySelector(modalSelector)) return;
					event.preventDefault();
					event.stopPropagation();
					if (!threadOpen) { closeMemberView(); return; }
					if (converting) { setConverting(false); return; }
					closeThread();
				};
				window.addEventListener('keydown', onKey);
				return () => window.removeEventListener('keydown', onKey);
			}, [threadOpen, converting, memberView]);

			// R-08 shortcut system (progressive enhancement): `g` prefix navigation (i inbox / b board /
			// p people / c chat), `/` focuses composer, `?` help overlay. Rules:
			// ① bypass when focus is in an input control; ② yield when the modal stack is non-empty; ③ sequence window 600ms.
			React.useEffect(() => {
				const outsideMenu = event => {
					const menu = mobileRef.current;
					if (menu?.open && !menu.contains(event.target)) closeMobile();
				};
				const onKey = (event) => {
					if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.target?.isContentEditable) return;
					const tag = document.activeElement?.tagName;
					if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
					if (document.querySelector(modalSelector)) return;
					if (event.key === '/') {
						event.preventDefault();
						event.stopPropagation();
						(memberFeed.current?.box.current ?? composerInputRef.current)?.focus?.();
						return;
					}
					if (event.key === '?') {
						event.preventDefault();
						event.stopPropagation();
						setShortcutsOpen(true);
						return;
					}
					// g prefix: first record the timestamp on g and return; dispatch only on the next key.
					// The old implementation wrote these two actions after the same `key !== 'g'` check,
					// so i/b/p/c were never reached (g prefix navigation was entirely broken).
					const key = event.key.toLowerCase();
					if (key === 'g') {
						gPrefixRef.current = Date.now();
						return;
					}
					if (Date.now() - gPrefixRef.current > 600) return;
					gPrefixRef.current = 0;
					if (key === 'i') { event.preventDefault(); switchInbox(); }
					else if (key === 'f') { event.preventDefault(); closeMobile(); setFindOpen(true); }
					else if (key === 'b') { event.preventDefault(); switchBoard(); }
					else if (key === 'p') { event.preventDefault(); selectTeamTab('people'); }
					else if (key === 'c') { event.preventDefault(); goConversation(); }
				};
				window.addEventListener('keydown', onKey);
				window.addEventListener('pointerdown', outsideMenu, true);
				return () => {
					window.removeEventListener('keydown', onKey);
					window.removeEventListener('pointerdown', outsideMenu, true);
				};
			}, []);

			const historyRequest = React.useRef(0);
			const [predictionUsed,setPredictionUsed] = useProjectValue(projectId, null);
			const [quickFor,setQuickFor]=React.useState('');
			const [quickDraft,setQuickDraft]=useProjectValue(projectId, {});
			const previews=React.useRef(new Set());
			React.useEffect(()=>()=>{for(const url of previews.current) URL.revokeObjectURL?.(url);},[]);
			React.useEffect(()=>{if (scope!=='project' || quickFor!==projectId) setQuickFor('');},[projectId,scope]);
			const [centerFilter,setCenterFilter] = React.useState(null);
			const [decisionFilter, setDecisionFilter] = React.useState(null);
			const activeReply = React.useRef(null);
			// Closing the panel keeps the selected card. If collapsed and reopened while waiting, it must continue its own latest reply.
			activeReply.current = replyKey;
			if (phase === 'error' && !data) {
				return h('div', { className: 'at-root', role: 'alert' },
					h('div', { className: 'at-empty' },
						h('span', { className: 'at-emptyicon', 'aria-hidden': 'true' }, h(Ico, { name: 'alert', size: 28 })),
						h('div', { className: 'at-emptytitle' }, t('loadFailedTitle')),
						h('div', { className: 'at-emptybody' }, loadError || t('loadFailedBody')),
						h('button', { className: 'at-btn', type: 'button', onClick: () => { setPhase('loading'); location.reload(); } }, t('retry'))));
			}
			if (phase === 'loading' || !data) return h(Skeleton, { t });

			const projectRecord = data.projects.find((item) => item.id === projectId) ?? data.projects[0] ?? null;
			const project = projectRecord === null ? null : {
				...projectRecord,
				workspacePath: projectRecord.workspacePath || (data.project?.id === projectRecord.id ? data.project.workspacePath ?? '' : ''),
			};
			const blueprintProgress = data.project?.id === project?.id ? data.blueprint ?? null : null;
			const mode = blueprintProgress ? 'discuss' : draftMode;
			const tasks = data.tasks;
			const blueprintTask = blueprintProgress ? tasks.find((task) => task.id === blueprintProgress.taskId) : null;
			const blueprintDecisions = blueprintProgress ? data.inbox.filter((item) => item.projectId === project.id
				&& item.ref?.blueprintDecision === true && item.ref.taskId === blueprintProgress.taskId
				&& (item.state === 'unread' || item.state === 'read')) : [];
			const blueprintDecision = blueprintDecisions.find((item) => item.ref.humanOnly) ?? blueprintDecisions[0];
			const boardTaskCount = tasks.filter((task) => ['pending', 'in_progress', 'pending_acceptance', 'done'].includes(task.status)).length;
			const selectedTask = tasks.find((task) => task.id === selected) ?? (!selected ? tasks[0] : null) ?? null;
			// Return and resubmit may merge into one refresh. Rendering and submission use only this version's checks and do not wait for the effect reset.
			const reviewKey = JSON.stringify([projectId, selectedTask?.id, selectedTask?.revision]);
			const reviewFor = draft => draft?.key === reviewKey ? draft : {
				key: reviewKey, confirmed: false,
				checks: (selectedTask?.qaChecklist ?? []).map(item => ({ item, passed: false })),
			};
			const { confirmed: acceptChecked, checks: qaChecks } = reviewFor(reviewDraft);
			const thread = threadFor(data, selectedTask?.id);
			const quadrants = deriveQuadrants(data);
			// P1b: bulk cancel all pending (per-card task.cancel, Human-only; aggregate results).
			async function cancelAllPending(pendingTasks) {
				if (!Array.isArray(pendingTasks) || pendingTasks.length === 0) return;
				setCancelAllBusy(true);
				let done = 0; let failed = 0;
				try {
					for (const task of pendingTasks) {
						try {
							await runCommand('task.cancel', { taskId: task.id, expectedRevision: task.revision, reason: t('cancelAllHint') });
							done += 1;
						} catch { failed += 1; }
					}
					sayRight(tf(t, 'cancelAllDone', { done, failed }));
					await reloadData();
				} finally {
					setCancelAllBusy(false);
				}
			}
			async function archiveCurrentProject() {
				if (!project) return;
				const answer = await askConfirm(t('archiveConfirmTitle'), tf(t, 'archiveConfirmBody', { name: project.name }));
				if (answer !== true) return;
				try {
					await runCommand('project.archive', { archived: true });
					say(t('archiveDone'));
					await reloadData();
				} catch (error) {
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			// P17: people pool person binding (merge another name into someone) — host route
			// POST /ai-team/api/people-aliases; after binding, aggregation merges by personId.
			function bindAlias(personName) {
				const other = aliasName.trim();
				const target = (personName ?? aliasTarget).trim();
				if (!other || !target || other === target) { say(t('aliasRequired')); return; }
				fetch('/ai-team/api/people-aliases', {
					method: 'POST',
					headers: { 'content-type': 'application/json', accept: 'application/json' },
					body: JSON.stringify({ name: other, personId: target }),
				}).then(async (response) => {
					const payload = await response.json().catch(() => null);
					if (!response.ok) throw new Error(payload?.error?.message ?? ('HTTP ' + response.status));
					say(tf(t, 'aliasSaved', { name: other, person: target }));
					setAliasName('');
					loadPeople();
				}).catch((error) => sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) })));
			}
			// P2: people pool configure model — for each selected member, in every project they are in, call member.config.update (batch; single-person uses this too).
			// Per-member settings in the profile are preserved and unaffected (they can be changed individually later).
			function configPersonModel(names) {
				if (!Array.isArray(names) || names.length === 0) return;
				setPeopleModel(names);
			}
			async function applyPeopleModel(names, patch) {
				const chosen = new Set(names);
				let done = 0; let failed = 0;
				for (const person of peopleData ?? []) {
					if (!chosen.has(person.name)) continue;
					for (const row of person.projects ?? []) {
						for (const memberId of Array.isArray(row.memberIds) ? row.memberIds : []) {
							try {
								await runCommand('member.config.update', { memberId, patch, reason: 'people pool model' }, row.projectId);
								done += 1;
							} catch {
								failed += 1;
							}
						}
					}
				}
				setPeopleModel(null);
				sayRight(tf(t, 'peopleModelDone', { people: chosen.size, model: patch.model, done, failed }));
				await reloadData();
				loadPeople();
			}
			// P6: project run state (start/stop) + handoff document write.
			const runStopped = (project?.runState ?? 'running') === 'stopped';
			async function toggleRunState() {
				try {
					await runCommand('project.runState', { runState: runStopped ? 'running' : 'stopped' });
					say(runStopped ? t('runStarted') : t('runStopped'));
					await reloadData();
				} catch (error) {
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function makeHandoff() {
				if (!project) return;
				try {
					const result = await runCommand('project.handoff', {});
					sayRight(tf(t, 'handoffDone', { path: result.filePath ?? '' }));
				} catch (error) {
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			const inboxItems = (data.inbox ?? []).filter((item) => !isInformationalInboxItem(item));
			// R-13 aging tiers (pure frontend derivation): decision items >24h darker, >72h error color.
			const inboxAge = (item) => {
				if (item.state !== 'unread') return '';
				const created = item.createdAt ?? 0;
				if (!Number.isFinite(created) || created <= 0) return '';
				const age = Date.now() - created;
				return age > 72 * 60 * 60 * 1000 ? 'at-inboxstale2' : age > 24 * 60 * 60 * 1000 ? 'at-inboxstale' : '';
			};
			const inboxUnread = inboxItems.filter((item) => item.state === 'unread').length;
			const decisionIds = new Set(quadrants?.q1?.inboxIds ?? quadrants?.q1?.items?.filter(item=>item.kind==='inbox').map(item=>item.id));
			const projectDecisions = inboxItems.filter(item => (item.projectId ?? projectId) === projectId && decisionIds.has(item.id));
			const decisionScope = decisionFilter?.projectId === projectId ? decisionFilter : null;
			const visibleInbox = !decisionScope ? inboxItems.filter(item=>item.state==='unread') : decisionScope.id
				? projectDecisions.filter(item => item.id === decisionScope.id) : projectDecisions;
			const riskTotal = risksData ? risksData.counts.blocked + risksData.counts.failures + risksData.counts.staleDecisions : null;
			const riskError = riskSnapshot?.projectId===projectId && riskSnapshot.error;
			const inboxPane = decisionScope ? 'unread' : inboxSection;
			const centerScope = centerFilter?.projectId === projectId ? centerFilter : null;
			const threadHead = thread?.headSeq ?? thread?.entries?.length ?? 0;
			const followingOf = (card) => (Object.prototype.hasOwnProperty.call(follows, card.id) ? follows[card.id] : Boolean(card.following));

			function say(text) { setNote(text); }
			async function openRecordedSession(id) {
				try {
					const service=ctx?.get?.('uiWorkspace')??ctx?.uiWorkspace;
					if(service?.openSession){await service.openSession(id);return;}
				} catch { /* An archived or removed session may no longer open. */ }
				say(t('agentChatUnavailable'));
			}
			function sayRight(text) {
				setRightNote(text);
				// Right-side hints are visible only when the Thread panel is open: handoff document path, archive failure, bulk cancel
				// summary messages are lost when the panel is closed. Send the same sentence through a toast so the user sees it.
				try { pushToast(String(text ?? '')); } catch { /* toast is best effort */ }
			}
			function pushToast(text) {
				if (!text) return;
				const id = Date.now() + ':' + Math.random().toString(36).slice(2, 6);
				setToasts(prev => [...prev.filter(toast=>toast.text!==text).slice(-2), { id, text }]);
				setTimeout(() => setToasts((prev) => prev.filter((toast) => toast.id !== id)), 7000);
			}
			function notificationText(event) {
				if (!event) return '';
				switch (event.type) {
					case 'task/created': return t('notifyTaskCreated');
					case 'task/claimed': return t('notifyTaskClaimed');
					case 'task/submitted': return t('notifyTaskSubmitted');
					case 'task/accepted': return t('notifyTaskAccepted');
					case 'task/changes-requested': return t('notifyTaskChanges');
					case 'thread/posted': return t('notifyThread');
					case 'inbox/item-created': return t('notifyInbox');
					case 'stream/posted': return t('notifyStream');
					default: return '';
				}
			}
			async function toggleFollow(card) {
				if (!card) return;
				const next = !followingOf(card);
				const text = next ? tf(t, 'followedTask', { n: taskNo(card) }) : tf(t, 'unfollowedTask', { n: taskNo(card) });
				try {
					await runCommand('task.follow', { taskId: card.id, following: next });
					setFollows((prev) => ({ ...prev, [card.id]: next }));
					if (threadOpen && selectedTask && selectedTask.id === card.id) sayRight(text); else say(text);
					await reloadData();
				} catch (error) {
					if (threadOpen && selectedTask && selectedTask.id === card.id) sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
					else say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			function openTask(card, event) {
				if (!card) return;
				const trigger = event?.currentTarget;
				if (!threadOpen || (trigger && !rightRef.current?.contains?.(trigger))) triggerRef.current = trigger ?? null;
				setSelected(card.id);
				setThreadOpen(true);
				setRightNote('');
			}
			function openTaskById(taskId, event) {
				if (typeof taskId !== 'string' || taskId === '') { say(t('quadrantMissing')); return; }
				const card = (Array.isArray(tasks) ? tasks : []).find((item) => item.id === taskId);
				if (!card) { say(t('quadrantMissing')); return; }
				openTask(card, event);
			}
			function openQuadrantItem(item, event) {
				if (!item) return;
				if (item.kind === 'inbox') {
					if (projectDecisions.some(entry => entry.id === item.id)) showDecisions(item.id);
					else say(t('quadrantMissing'));
					return;
				}
				if (item.taskId) {
					openTaskById(item.taskId, event);
					return;
				}
				say(t('quadrantMissing'));
			}
			function drill(filter) {
				setCenterFilter({projectId, ...filter});
				selectTab('center');
			}
			function openEvidence(task, event) {
				openTask(task, event);
				openTaskEvents(task.id, 'evidence');
			}
			function viewQuadrant(key) {
				if (key === 'q1' && projectDecisions.length && !boardTasks(tasks,key,quadrants).length) {
					showDecisions();
					return;
				}
				setBoardFilter(key);
				selectTab('board');
				if (key === 'q4' || key === 'done') setDoneOpen(true);
			}
			function goConversation() {
				closeMobile();
				setMemberView(null);
				setScope('project');
				setTab('main');
				setThreadOpen(false);
				setNote('');
			}
			function closeMobile() {
				const node = mobileRef.current;
				if (node) node.open = false;
			}
			function showDecisions(id) {
				setDecisionFilter({projectId,id});
				setMemberView(null);
				setThreadOpen(false);
				setScope('inbox');
				setNote('');
			}
			function switchInbox() {
				closeMobile();
				setDecisionFilter(null);
				setInboxSection('unread');
				setMemberView(null);
				setScope('inbox');
				setThreadOpen(false);
				setNote('');
				loadPending();
				loadRisks(dataRef.current?.project?.id);
			}
			function selectTeamTab(section) {
				closeMobile();
				setMemberView(null);
				setScope(section==='members'?'team':section);
				setThreadOpen(false);
				setNote('');
				if (section==='presets') void loadTeams(nTeam);
				if (section==='people') loadPeople();
			}
			function openTeam() {
				selectTeamTab('members');
			}
			function returnToProject() {
				closeMobile();
				setThreadOpen(false);
				setScope('project');
				selectTab(tab);
			}
			function openTeamComposer() {
				setTeamComposeOpen(true);
				void loadTalents();
			}
			// R-05: reusable fetch (shared by the header refresh button and toast trigger), with a sequence guard against out-of-order responses.
			function loadPeople() {
				const seq = ++peopleSeqRef.current;
				setPeopleLoading(true);
				setPeopleError('');
				fetch('/ai-team/api/people', { headers: { accept: 'application/json' } })
					.then(async (response) => {
						const payload = await response.json().catch(() => null);
						if (!response.ok) throw new Error(payload?.error?.message ?? ('HTTP ' + response.status));
						if (seq !== peopleSeqRef.current) return;
						setPeopleData(Array.isArray(payload?.people) ? payload.people : []);
					})
					.catch((error) => {
						if (seq === peopleSeqRef.current) setPeopleError(error?.message ?? String(error));
					})
					.finally(() => {
						if (seq === peopleSeqRef.current) setPeopleLoading(false);
					});
			}
			function switchBoard() {
				closeMobile();
				setMemberView(null);
				setThreadOpen(false);
				setScope('project');
				setTab('board');
				setBoardFilter('all');
				setNote('');
			}
			async function switchProject(next, nextScope = 'project') {
				closeMobile();
				if (next.id === projectId && scope === nextScope) return true;
				if (projectSwitchRef.current) return false;
				projectSwitchRef.current = true;
				if (nextScope === 'team') setTeamSwitching(true);
				try {
					await runCommand('project.activate', { projectId: next.id }, projectId || next.id);
					if (nextScope === 'project' || scopeRef.current === nextScope) setScope(nextScope);
					setTab('main');
					setMemberView(null);
					setBoardFilter('all');
					setCenterFilter(null);
					setDecisionFilter(null);
					setThreadOpen(false);
					await reloadData(next.id,true);
					if (nextScope === 'inbox' && scopeRef.current === 'inbox') loadRisks(next.id);
					say(next.archived ? t('archivedNote') : t('projectSwitched'));
					return true;
				} catch (error) {
					say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
					return false;
				} finally {
					projectSwitchRef.current = false;
					if (nextScope === 'team') setTeamSwitching(false);
				}
			}
			function openNewProject() {
				setCreatedProject(null);
				setNAdvanced(false);
				setNName('');
				setNGoal('');
				// The default workspace comes from the host (same source as the fresh-install default project): leaving it empty would make a new project have no
				// workspace, so members could only run in the plugin data directory and workspace attach would also be rejected.
				setNWorkspace(data?.defaultWorkspace ?? '');
				setNError('');
				setNTeam('');
				setNBlueprintMode(false);
				setNIntake(emptyBlueprintIntake());
				setBlueprintPreview(null);
				setTeamComposeOpen(false);
				void loadTeams();
				setNewOpen(true);
			}
			async function toggleCompactHandoff() {
				if (!project) return;
				try {
					await runCommand('project.handoff.update', { compactHandoff: project.compactHandoff !== true }, project.id);
					await reloadData();
				} catch (error) {
					say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function togglePmo() {
				if (!project) return;
				try {
					await runCommand('project.pmo.update', { pmoAuto: project.pmoAuto === false }, project.id);
					say(project.pmoAuto === false ? t('pmoEnabled') : t('pmoDisabled'));
					await reloadData();
				} catch (error) {
					say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function pickWorkspacePath() {
				const service = ctx?.get?.('uiWorkspace') ?? ctx?.uiWorkspace;
				if (typeof service?.pickDirectory === 'function') {
					try {
						return { path: await service.pickDirectory() };
					} catch (error) {
						// Harness rc.5 retains only the message from the native pick RPC failure.
						const unavailable = (error?.code ?? error?.rpcError?.code) === 'directory-picker/unavailable'
							|| error?.message === 'directory picker failed: directoryPicker.pick needs the native capability; the composed picker serves "browse"';
						if (!unavailable) {
							console.warn('[ai-team] directory picker failed', error);
							return { error: 'failed' };
						}
					}
				}
				return typeof service?.listDirectory === 'function' ? { browse: service } : { error: 'unavailable' };
			}
			async function applyWorkspacePick(form, draft, setPath, setError) {
				const request = ++workspacePickRequest.current;
				const picked = await pickWorkspacePath();
				if (workspacePickRequest.current !== request) return;
				const unavailable = t('workspacePickUnavailable');
				const failed = t('workspacePickFailed');
				const onPick = (path) => {
					setPath(path);
					setError((previous) => previous === unavailable || previous === failed ? '' : previous);
				};
				if (picked.browse) {
					setWorkspacePicker({ form, service: picked.browse, initialPath: draft.trim() || undefined, onPick });
				} else if (picked.path) {
					onPick(picked.path);
				} else if (picked.error) {
					setError(picked.error === 'unavailable' ? unavailable : failed);
				}
			}
			async function pickNewWorkspace() {
				await applyWorkspacePick('new', nWorkspace, setNWorkspace, setNError);
			}
			function openWorkspaceEditor() {
				setWorkspaceDraft(project?.workspacePath ?? '');
				setWorkspaceError('');
				setWorkspaceOpen(true);
			}
			async function pickProjectWorkspace() {
				await applyWorkspacePick('edit', workspaceDraft, setWorkspaceDraft, setWorkspaceError);
			}
			async function saveWorkspace() {
				if (!project || workspaceBusy || !workspaceDraft.trim()) return;
				setWorkspaceBusy(true);
				setWorkspaceError('');
				try {
					await runCommand('project.workspace.update', { workspacePath: workspaceDraft.trim() }, project.id);
					setWorkspaceOpen(false);
					say(t('workspaceSaved'));
					await reloadData();
				} catch (error) {
					setWorkspaceError(error?.message ?? String(error));
				} finally {
					setWorkspaceBusy(false);
				}
			}
			/** Fetch the team list each time the new-project dialog opens: a just-formed team or just-changed team.yml is immediately selectable. Empty select means use the default team from settings. */
			async function loadTeams(select) {
				const seq = ++teamLoadSeqRef.current;
				setTeamLoadError('');
				try {
					const response = await fetch('/ai-team/api/teams', { headers: { accept: 'application/json' } });
					const body = await response.json().catch(() => null);
					if (!response.ok) throw new Error((body && body.error && body.error.message) || ('HTTP ' + response.status));
					if (seq !== teamLoadSeqRef.current) return;
					setTeamList(Array.isArray(body && body.teams) ? body.teams : []);
					setBlueprintOptions(Array.isArray(body?.blueprintUseCases) ? body.blueprintUseCases : []);
					const available = Array.isArray(body?.teams) ? body.teams.filter((entry) => !entry.broken) : [];
					defaultTeam.current = body?.defaultTeam || 'default';
					const wanted = select || defaultTeam.current;
					setNTeam(available.some((team) => team.id === wanted) ? wanted : available[0]?.id ?? '');
				} catch (error) {
					if (seq !== teamLoadSeqRef.current) return;
					setTeamList([]);
					setTeamLoadError(tf(t, 'teamLoadFailed', { error: (error && error.message) || String(error) }));
				}
			}
			async function removeTeam(team, onError = setNError) {
				if (team.source !== 'user') return;
				if (!(await askConfirm(t('teamDelete'), tf(t, 'teamDeleteConfirm', { name: team.name })))) return;
				try {
					const response = await fetch('/ai-team/api/teams/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: team.id }) });
					const body = await response.json().catch(() => null);
					if (!response.ok) throw new Error((body && body.error && body.error.message) || ('HTTP ' + response.status));
					await loadTeams();
				} catch (error) {
					onError((error && error.message) || String(error));
				}
			}
			function projectStartActions() {
				const disabled=nBusy || !projectName || !nWorkspace.trim();
				return [
					h('button',{key:'create',className:'at-btn',type:'button',disabled,onClick:()=>createProject()},t('projectOnly')),
					h('button',{key:'start',className:'at-btn at-btn-primary',type:'submit',disabled:disabled||!nGoal.trim()},withIco('up',t(nBusy?'saving':'projectStart'))),
				];
			}
			async function createProject(kickoff=false) {
				if (newProjectBusy.current || projectSwitchRef.current) return;
				if (!createdProject && (!projectName || !nWorkspace.trim() || kickoff && (!nGoal.trim() || nBlueprintMode))) return;
				newProjectBusy.current = true;
				setNBusy(true);
				setNError('');
				try {
					if (createdProject) return await openCreatedProject(createdProject);
					const input = { name:projectName, goal: nGoal.trim(), workspacePath: nWorkspace.trim() };
					if (nBlueprintMode) {
						input.blueprint = {
							...nIntake,
							weeklyHours: Number(nIntake.weeklyHours),
							opportunities: nIntake.opportunities.map((item) => ({ ...item, minutes: Number(item.minutes), perWeek: Number(item.perWeek) })),
						};
						if (!blueprintPreview) {
							setBlueprintPreview(await runCommand('project.blueprint.preview', input));
							return;
						}
						input.blueprintId = blueprintPreview.id;
						input.blueprintFingerprint = blueprintPreview.fingerprint;
					} else if (nTeam && nTeam!==defaultTeam.current) {
						// Loading the default team after an early submit must not change the retry key.
						input.team = nTeam;
					}
					const signature=JSON.stringify(input);
					if (creationRequest.current?.signature!==signature) creationRequest.current={signature,key:requestKey('project')};
					const result = await runCommand('project.create', input, projectId, creationRequest.current.key);
					const next = result?.project;
					if (!next?.id) throw new Error(t('projectCreateRetry'));
					creationRequest.current=null;
					let notice=tf(t, 'projectCreated', { name: next.name });
					if (kickoff) {
						// Reuse the ordinary dispatch receipt. If only the response was lost,
						// retry the same request in this project without creating a second one.
						const correlationId='quick-'+next.id;
						try {
							const event=await dispatchQuick(input.goal, [], correlationId, next.id);
							setQuickDraft({receipt:{id:event.id,seq:event.seq,title:input.goal}},next.id);
							notice=tf(t,'projectStarted',{name:next.name});
						}
						catch {
							setQuickDraft({text:input.goal,correlationId},next.id);
							notice=t('projectResume');
						}
					}
					await openCreatedProject({next,notice,blueprint:nBlueprintMode});
				} catch (error) {
					setNError(creationRequest.current && !error?.code ? t('projectCreateRetry') : error?.message ?? String(error));
				} finally {
					newProjectBusy.current = false;
					setNBusy(false);
				}
			}
			async function openCreatedProject(created) {
				const {next,notice,blueprint}=created;
				projectSwitchRef.current=true;
				try {
					await reloadData(next.id,true);
					setCreatedProject(null);
					setNewOpen(false);
					goConversation();
					setCenterFilter(null);
					if (blueprint) setBlueprintOpen(next.id);
					say(notice);
				} catch (error) {
					setCreatedProject(created);
					setNError(tf(t,'projectReadFailed',{name:next.name,message:error.message}));
				} finally {
					projectSwitchRef.current=false;
				}
			}
			function selectTab(next) {
				if ((next !== tab || memberView) && threadOpen) { setThreadOpen(false); setConverting(false); }
				setMemberView(null);
				setTab(next);
				setNote('');
			}
			async function reloadData(forProject = projectId,switching=false) {
				if (!switching && (projectSwitchRef.current || forProject && forProject!==dataRef.current?.project?.id)) return;
				const seq = ++loadSeqRef.current;
				const query = forProject ? '?project=' + encodeURIComponent(forProject) : '';
				const response = await fetch('/ai-team/api/bootstrap' + query, { headers: { accept: 'application/json' } });
				if (!response.ok) throw new Error('HTTP ' + response.status);
				const next = normalizePayload(await response.json());
				// A stale response (superseded by a newer load) must not land.
				if (switching && (seq!==loadSeqRef.current || next?.project?.id!==forProject || !next.projects.some(p=>p.id===forProject))) {
					throw new Error(t('loadFailedBody'));
				}
				if (next && seq === loadSeqRef.current) {
					applyData(next);
					if (switching) setProjectId(forProject);
				}
			}
			async function runCommand(type, payload, targetProject = projectId, correlationId) {
				if (!targetProject) throw new Error(t('noProject'));
				const response = await fetch('/ai-team/api/projects/' + encodeURIComponent(targetProject) + '/commands', {
					method: 'POST',
					headers: { 'content-type': 'application/json', accept: 'application/json' },
					body: JSON.stringify({ type, payload, correlationId }),
				});
				const body = await response.json().catch(() => null);
				if (!response.ok) {
					const error = new Error(body?.error?.message ?? ('HTTP ' + response.status));
					error.code = body?.error?.code;
					error.details = body?.error?.details;
					throw error;
				}
				return body;
			}
			function openAddAgent() {
				const defaults = modelCatalog?.defaultModel ?? data?.runtime?.defaultModel ?? {};
				setMName('');
				setMRole('');
				setMPrompt('');
				setMProvider(defaults.provider ?? '');
				setMModel(defaults.model ?? '');
				setMEffort(defaults.reasoningEffort ?? '');
				setMOwner((data?.agents ?? []).length === 0);
				setMAvatar({ ...AVATAR_PICK_DEFAULT });
				setMCopy(null);
				setMError('');
				setMTab('market');
				setTalentInit(null);
				setTalentQuery('');
				setTalentCategory('');
				setAddOpen(true);
				setCatalogNote('');
				loadTalents();
				loadCatalogInfo();
			}
			/** Fetch each time the dialog opens: a just-changed talent.yml is visible immediately. */
			async function loadAvatarMeta() {
				try {
					const response = await fetch('/ai-team/api/avatar/meta?wait=15000', { headers: { accept: 'application/json' } });
					const body = await response.json().catch(() => null);
					if (!response.ok || !body) return;
					setAvatarMeta(body);
					setAvatarRev((n) => n + 1);
				} catch {
					// If unavailable, use the default allowed values; images still load by name, falling back to initials.
				}
			}
			async function loadTalents() {
				setTalentError('');
				try {
					const response = await fetch('/ai-team/api/talents', { headers: { accept: 'application/json' } });
					const body = await response.json().catch(() => null);
					if (!response.ok) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
					setTalents(Array.isArray(body?.talents) ? body.talents : []);
				} catch (error) {
					setTalents([]);
					setTalentError(error?.message ?? String(error));
				}
			}
			/** Step 3: local status of the online catalog (version, sync time). */
			async function loadCatalogInfo() {
				try {
					const response = await fetch('/ai-team/api/catalog', { headers: { accept: 'application/json' } });
					const body = await response.json().catch(() => null);
					if (response.ok) setCatalogInfo(body?.official ?? null);
				} catch {}
			}
			/** Sync the official online catalog: reread the talent list after success; keep existing on failure and show the reason. */
			async function syncCatalog() {
				setCatalogBusy(true);
				setCatalogNote('');
				try {
					const response = await fetch('/ai-team/api/catalog/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
					const body = await response.json().catch(() => null);
					if (body && 'official' in body) setCatalogInfo(body.official ?? null);
					if (!response.ok) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
					setCatalogNote(body.updated ? tf(t, 'catalogUpdated', { version: body.version, files: body.files }) : tf(t, 'catalogLatest', { version: body.version }));
					await loadTalents();
				} catch (error) {
					setCatalogNote(tf(t, 'catalogFailed', { error: error?.message ?? String(error) }));
				} finally {
					setCatalogBusy(false);
				}
			}
			async function clearCatalog() {
				if (!(await askConfirm(t('catalogClear'), t('catalogClearConfirm')))) return;
				setCatalogBusy(true);
				try {
					await fetch('/ai-team/api/catalog/clear', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
					setCatalogInfo(null);
					setCatalogNote('');
					await loadTalents();
				} catch (error) {
					setCatalogNote(tf(t, 'catalogFailed', { error: error?.message ?? String(error) }));
				} finally {
					setCatalogBusy(false);
				}
			}
			/** 2c: fork a built-in talent into an editable copy (same id shadows the built-in; hired members read the copy on next activation). */
			async function forkTalent(talent) {
				try {
					const response = await fetch('/ai-team/api/talents/' + encodeURIComponent(talent.id) + '/fork', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
					const body = await response.json().catch(() => null);
					if (!response.ok) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
					await loadTalents();
				} catch (error) {
					setTalentError(error?.message ?? String(error));
				}
			}
			/** Delete the editable copy and restore the built-in (skills changed in the copy are discarded too). */
			async function restoreTalent(talent) {
				if (!(await askConfirm(t('talentRestore'), tf(t, 'talentRestoreConfirm', { name: talent.name })))) return;
				try {
					const response = await fetch('/ai-team/api/talents/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: talent.id }) });
					const body = await response.json().catch(() => null);
					if (!response.ok) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
					await loadTalents();
				} catch (error) {
					setTalentError(error?.message ?? String(error));
				}
			}
			/** 2c: skill "evolve" — the server forks the talent first if needed, then privately messages the member to optimize this skill in two SkillOpt steps. */
			async function evolveSkill(agent, name) {
				setPEvolve('');
				try {
					const response = await fetch('/ai-team/api/projects/' + encodeURIComponent(projectId) + '/members/' + encodeURIComponent(agent.id) + '/skills/evolve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
					const body = await response.json().catch(() => null);
					if (!response.ok) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
					setPEvolve(tf(t, body.forked ? 'skillEvolveForked' : 'skillEvolveSent', { name: agent.name, skill: body.skill, talent: body.talent || '' }));
				} catch (error) {
					setPEvolve(tf(t, 'skillEvolveFailed', { error: error?.message ?? String(error) }));
				}
			}
			/** Recruit: prefill the form from the talent and switch to the custom page so the Human can rename, change model, then confirm. */
			function hireTalent(talent) {
				const draft = hireTalentDraft(talent, (data?.agents ?? []).map((agent) => agent.name));
				const defaults = modelCatalog?.defaultModel ?? data?.runtime?.defaultModel ?? {};
				setMName(draft.name);
				setMRole(draft.role);
				setMProvider(draft.provider || defaults.provider || '');
				setMModel(draft.model || defaults.model || '');
				setMEffort(draft.reasoningEffort || defaults.reasoningEffort || '');
				setMAvatar(draft.avatar ? { ...draft.avatar } : { ...AVATAR_PICK_DEFAULT });
				setMCopy(draft);
				setMError('');
				setMTab('custom');
			}
			/** #65: "Copy member" from member profile — prefill the add form from the original member; personality/config/limit/skills are written with creation. */
			function openCopyAgent(source) {
				const draft = copyMemberDraft(source, (data?.agents ?? []).map((agent) => agent.name));
				setMName(draft.name);
				setMRole(draft.role);
				setMPrompt('');
				setMProvider(draft.provider);
				setMModel(draft.model);
				setMEffort(draft.reasoningEffort);
				setMOwner(false);
				setMAvatar({ ...memberAvatarOf(source, talents) });
				setMCopy(draft);
				setMError('');
				setAddOpen(true);
			}
			/** Save as talent: fetch the server draft (duty by identity, marks skills with no body), prefill on the "New talent" page. */
			async function openSaveAsTalent(source) {
				try {
					const response = await fetch('/ai-team/api/projects/' + encodeURIComponent(projectId) + '/members/' + encodeURIComponent(source.id) + '/talent-draft', { headers: { accept: 'application/json' } });
					const body = await response.json().catch(() => null);
					if (!response.ok) throw new Error((body && body.error && body.error.message) || ('HTTP ' + response.status));
					setTalentInit(body);
				} catch (error) {
					setTalentInit({ error: tf(t, 'tcDraftFailed', { error: (error && error.message) || String(error) }) });
				}
				setMCopy(null);
				setMTab('create');
				setAddOpen(true);
				loadTalents();
			}
			async function addQa(candidate) {
				const current=dataRef.current;
				if (projectSwitchRef.current || current?.project?.id!==projectId) throw new Error(t('projectSwitched'));
				if (!current.tasks.some(waitingForQa) || nextQa(current.agents).id!==candidate.id) throw new Error(t('reviewChanged'));
				try {
					const result=await runCommand('member.add',{id:candidate.id,name:candidate.name,role:t('reviewRole'),kind:'agent',duty:'qa'},projectId);
					if (result?.member?.id!==candidate.id) throw new Error(t('reviewChanged'));
				} finally {
					// Reread the roster even after disconnect, to avoid resending the same operation as another member.
					await reloadData(projectId).catch(error=>say(error.message));
				}
			}
			async function createAgent() {
				if (!mName.trim() || mBusy) return;
				setMBusy(true);
				setMError('');
				try {
					const added = await runCommand('member.add', {
						name: mName.trim(),
						role: mRole.trim(),
						kind: 'agent',
						status: 'provisioning',
						...(mCopy?.personality ? { personality: mCopy.personality } : {}),
						...(mCopy?.talent?.id ? { talent: mCopy.talent.id, talentVersion: mCopy.talent.version } : {}),
						...(mCopy?.duty ? { duty: mCopy.duty } : {}),
						...(mAvatar ? { avatar: mAvatar } : {}),
					});
					const memberId = added.member.id;
					const patch = {
						...(mProvider.trim() ? { provider: mProvider.trim() } : {}),
						...(mModel.trim() ? { model: mModel.trim() } : {}),
						...(mEffort.trim() ? { reasoningEffort: mEffort.trim() } : {}),
						...(mCopy && mCopy.preset !== 'standard' ? { preset: mCopy.preset } : {}),
						...(mCopy?.maxTokens ? { maxTokens: mCopy.maxTokens } : {}),
					};
					if (Object.keys(patch).length > 0) {
						await runCommand('member.config.update', {
							memberId,
							patch,
							reason: mCopy?.talent ? 'workbench hire talent' : mCopy ? 'workbench copy member' : 'workbench add member',
						});
					}
					for (const skill of mCopy?.skills ?? []) {
						await runCommand('member.skill', { memberId, name: skill });
					}
					await runCommand('member.activate', {
						memberId,
						prompt: mPrompt.trim() || (mOwner
							? 'You are the Project owner. Wait for Human Main stream messages; when received, use the team tool create to open cards and advance. Do not modify unrelated files.'
							: 'You have joined AI Team. Wait for Team events; first read tasks/inbox, then act. Do not modify unrelated files.'),
					});
					if (mOwner) {
						await runCommand('project.owner.update', { ownerMemberId: memberId, reason: 'workbench add member' });
					}
					setAddOpen(false);
					say(t('memberAdded'));
					await reloadData();
				} catch (error) {
					setMError(error?.message ?? String(error));
				} finally {
					setMBusy(false);
				}
			}
			function openMemberView(agent, event, target = projectId, page = 'tasks') {
				if (!isCurrentProject(target)) return;
				closeMobile();
				setMemberView({ projectId:target, id: agent.id, page, trigger: event?.currentTarget ?? memberView?.trigger });
				setThreadOpen(false);
				setNote('');
			}
			function closeMemberView() {
				restoreFocus(memberView?.trigger);
				setMemberView(null);
				setThreadOpen(false);
			}
			function openAgentChat(agent, event) {
				openMemberView(agent, event, projectId, 'chat');
			}
			function openTaskAgentChat(task) {
				const memberId = task?.assigneeId ?? task?.ownerId;
				const agent = data.agents.find((candidate) => candidate.id === memberId) ?? null;
				if (agent === null) {
					say(t('agentChatUnavailable'));
					return;
				}
				void openAgentChat(agent);
			}
			function openProfile(agent) {
				if (!isCurrentProject()) return;
				setProfile({projectId,agent,token:Symbol()});
				setPEvolve('');
				setPTab('basic');
				setPName(agent.name ?? '');
				setPRole(agent.role ?? '');
				setPAvatar({ ...memberAvatarOf(agent, talents) });
				setPPersonality(agent.personality ?? '');
				setPPreset(agent.preset ?? agent.config?.preset ?? 'standard');
				setPProvider(agent.config?.provider ?? '');
				setPModel(agent.config?.model ?? '');
				setPMaxTokens(agent.config?.maxTokens ?? '');
				setPEffort(agent.config?.reasoningEffort ?? '');
				setPNote('');
				setPSkill('');
				const successor = (data?.agents ?? []).find((candidate) => candidate.id !== agent.id && candidate.status !== 'retired');
				setPSuccessor(successor?.id ?? '');
				setPError('');
			}
			async function profilePage(page) {
				if (!profileAgent || !isCurrentProject()) return;
				const a=profileAgent, c=a.config ?? {};
				const edited = pName!==(a.name ?? '') || pRole!==(a.role ?? '') || pPersonality!==(a.personality ?? '') ||
					pPreset!==(c.preset ?? a.preset ?? 'standard') || pProvider!==(c.provider ?? '') || pModel!==(c.model ?? '') ||
					String(pMaxTokens)!==String(c.maxTokens ?? '') || pEffort!==(c.reasoningEffort ?? '') || pNote.trim() || pSkill.trim() ||
					Object.entries(pAvatar ?? {}).some(([key,value])=>memberAvatarOf(a,talents)?.[key]!==value);
				if (edited && !await askConfirm(t('memberProfileTitle'), t('memberDiscard'))) return;
				setProfileAgent(null);
				openMemberView(a, undefined, projectId, page);
			}
			async function saveProfile() {
				if (!profileAgent || pBusy || !isCurrentProject()) return;
				setPBusy(true);
				setPError('');
				try {
					await runCommand('member.profile.update', {
						memberId: profileAgent.id,
						name: pName.trim(),
						role: pRole.trim(),
						personality: pPersonality,
						...(pAvatar ? { avatar: pAvatar } : {}),
						reason: 'workbench profile',
					});
					const config = profileAgent.config ?? {};
					const patch = {};
					if (pPreset !== (config.preset ?? profileAgent.preset ?? 'standard')) patch.preset = pPreset;
					if (pProvider.trim() !== (config.provider ?? '')) patch.provider = pProvider.trim();
					if (pModel.trim() !== (config.model ?? '')) patch.model = pModel.trim();
					// Empty string = follow model default; explicitly writing null is the only way to truly clear an old tier in the ledger.
					const nextEffort = pEffort.trim();
					if (nextEffort !== (config.reasoningEffort ?? '')) patch.reasoningEffort = nextEffort === '' ? null : nextEffort;
					const maxTokens = Number(pMaxTokens);
					if (Number.isSafeInteger(maxTokens) && maxTokens > 0 && maxTokens !== config.maxTokens) patch.maxTokens = maxTokens;
					if (Object.keys(patch).length > 0) {
						await runCommand('member.config.update', {
							memberId: profileAgent.id,
							patch,
							reason: 'workbench config',
						});
					}
					setProfileAgent(null);
					say(t('profileSaved'));
					await reloadData();
				} catch (error) {
					setPError(error?.message ?? String(error));
				} finally {
					setPBusy(false);
				}
			}
			async function addNote() {
				if (!profileAgent || !pNote.trim() || !isCurrentProject()) return;
				try {
					const result = await runCommand('member.note', { memberId: profileAgent.id, text: pNote.trim() });
					if (!isCurrentProject()) return;
					setPNote(text=>text===pNote ? '' : text);
					setProfileAgent(result.member);
					await reloadData();
				} catch (error) {
					if (isCurrentProject()) setPError(error?.message ?? String(error));
				}
			}
			async function addSkill(name) {
				const memberId = profileAgent?.id;
				name = name.trim();
				if (!memberId || !name || !isCurrentProject()) return false;
				setPError('');
				const result = await runCommand('member.skill', { memberId, name });
				setProfileAgent(result.member);
				void reloadData().catch((error) => setPError(error?.message ?? String(error)));
				return true;
			}
			async function addTypedSkill() {
				if (pBusy) return;
				setPBusy(true);
				try {
					if (await addSkill(pSkill)) setPSkill('');
				} catch (error) {
					setPError(error?.message ?? String(error));
				} finally {
					setPBusy(false);
				}
			}
			async function retryProfile() {
				if (!profileAgent || pBusy) return;
				setPBusy(true);
				setPError('');
				try {
					await runCommand('member.retry', { memberId: profileAgent.id });
					const result = await runCommand('member.activate', {
						memberId: profileAgent.id,
						prompt: 'You have been retried. First read tasks/inbox and continue unfinished work; do not modify unrelated files.',
					});
					setProfileAgent(result.member);
					say(t('retried'));
					await reloadData();
				} catch (error) {
					setPError(error?.message ?? String(error));
				} finally {
					setPBusy(false);
				}
			}
			// Session rebuild (reseat): the old session's cwd is pinned at creation (historical ledger-directory fallback
			// or members whose project directory was set after creation), and resume does not override it; force rebuild puts the new session
			// in the current project workspace.
			async function reseatProfile() {
				if (!profileAgent || pBusy) return;
				if (!(await askConfirm(t('reseatSession'), t('reseatConfirm')))) return;
				setPBusy(true);
				setPError('');
				try {
					const result = await runCommand('member.activate', {
						memberId: profileAgent.id,
						force: true,
						prompt: 'Your session has been rebuilt in the current project workspace. First read tasks/inbox and the project brief, then continue unfinished work; do not modify unrelated files.',
					});
					setProfileAgent(result.member);
					say(t('reseatDone'));
					await reloadData();
				} catch (error) {
					setPError(error?.message ?? String(error));
				} finally {
					setPBusy(false);
				}
			}
			async function distillProfile() {
				if (!profileAgent || pBusy) return;
				setPBusy(true);
				setPError('');
				try {
					const result = await runCommand('member.distill', {
						memberId: profileAgent.id,
						mode: 'model',
						reason: 'workbench re-distill',
					});
					setPPersonality(result.member.personality);
					setProfileAgent(result.member);
					say(t('profileDistilled'));
					await reloadData();
				} catch (error) {
					setPError(error?.message ?? String(error));
				} finally {
					setPBusy(false);
				}
			}
			async function leaveProfile() {
				if (!profileAgent || pBusy) return;
				if (!(await askConfirm(t('leaveTeam'), t('leaveConfirm')))) return;
				setPBusy(true);
				setPError('');
				try {
					const result = await runCommand('member.leave', { memberId: profileAgent.id, reason: 'workbench leave' });
					const unfinished = result.unfinishedTasks ?? [];
					let handed = 0;
					if (pSuccessor && unfinished.length > 0) {
						const taken = await runCommand('member.takeover', {
							fromMemberId: profileAgent.id,
							toMemberId: pSuccessor,
							reason: 'workbench successor',
						});
						handed = taken.tasks?.length ?? 0;
					}
					setProfileAgent(null);
					say(handed > 0 ? tf(t, 'leftTeamHanded', { n: handed }) : tf(t, 'leftTeam', { n: unfinished.length }));
					await reloadData();
				} catch (error) {
					setPError(error?.message ?? String(error));
				} finally {
					setPBusy(false);
				}
			}
			async function recruit(agent) {
				try {
					await runCommand('member.rejoin', { memberId: agent.id, reason: 'workbench recruit' });
					await runCommand('member.activate', {
						memberId: agent.id,
						prompt: 'You have returned to the team from the talent pool. First read tasks/inbox; if there is leftover work, the Human/new owner decides whether to take it over. Do not modify unrelated files.',
					});
					say(t('recruited'));
					await reloadData();
				} catch (error) {
					say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			/**
			 * Staffing advice involves several cards and people: one button per card (with card number), and a "Recover" button for each stalled member (opens the member profile window, where "Retry" is),
			 * instead of only one "Open Task" button for the first card. Old entries without card numbers are written by sequence.
			 */
			function staffingAdviceActions(item) {
				const ids = Array.isArray(item.ref?.taskIds) && item.ref.taskIds.length ? item.ref.taskIds : item.ref?.taskId ? [item.ref.taskId] : [];
				const numbers = item.ref?.taskNumbers ?? {};
				const here = !item.projectId || item.projectId === projectId;
				const cards = ids.slice(0, 5).map((taskId, index) => {
					const number = numbers[taskId] ?? (here ? tasks.find((task) => task.id === taskId)?.number : undefined);
					return h('button', { key: taskId, className: 'at-btn at-btn-small', type: 'button', onClick: () => openInboxTask({ ...item, ref: { ...item.ref, taskId } }) },
						number ? tf(t, 'inboxOpenCard', { number }) : tf(t, 'inboxOpenCardN', { n: index + 1 }));
				});
				const people = (item.ref?.action === 'recover' && here ? item.ref.memberIds ?? [] : [])
					.map((memberId) => data.agents.find((agent) => agent.id === memberId))
					.filter(Boolean)
					.map((agent) => h('button', { key: agent.id, className: 'at-btn at-btn-small at-btn-warn', type: 'button', onClick: () => openProfile(agent) }, tf(t, 'inboxRecoverMember', { name: agent.name })));
				return [...people, ...cards];
			}
			async function openInboxTask(item) {
				const target = item.projectId ?? projectId;
				const id = item.ref?.taskId;
				if (!id) { say(t('quadrantMissing')); return; }
				if (target !== projectId) {
					const switched = await switchProject({ id: item.projectId, name: item.projectName }, 'inbox');
					// Abort on switch failure (including project.activate rejected): do not point selected at
					// a task card that does not exist in this project (otherwise the effect would wrongly open the first card).
					if (!switched) return;
				}
				const current = dataRef.current;
				const card = current?.project?.id === target && current.tasks.find(task => task.id === id);
				if (!card) { say(t('quadrantMissing')); return; }
				if (scopeRef.current === 'inbox') openTask(card);
			}
			async function answerDecision(item, answers, note) {
				try {
					await runCommand('decision.answer', { itemId: item.id, answers, ...(note ? { note } : {}) }, item.projectId ?? projectId);
					say(t('decisionSubmitted'));
					await reloadData();
				} catch (error) {
					say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			// R-06 decision feedback: switch to the project containing the decision → main stream → highlight the first non-Human
			// message after the decision (the team's next action). Do not scroll (global spec #6); only a left-edge emphasis bar.
			async function followUpDecision(item) {
				if (item.projectId && item.projectId !== projectId) {
					const switched = await switchProject({ id: item.projectId, name: item.projectName });
					if (!switched) return;
				}
				setScope('project');
				setTab('main');
				setMemberView(null);
				setThreadOpen(false);
				const anchorAt = item.ackedAt ?? item.updatedAt ?? item.createdAt ?? 0;
				const current=dataRef.current;
				if (current?.project?.id!==(item.projectId ?? projectId)) return;
				const hit = current.stream.find((entry) => (entry.at ?? 0) >= anchorAt && entry.author?.kind !== 'human');
				setStreamHighlight(hit?.id ?? null);
			}
			async function reopenDecision(item) {
				try {
					await runCommand('decision.request', {
						title: (item.ref?.title || t('inboxDecisionTitle')) + ' · ' + t('decisionReopenSuffix'),
						questions: item.ref?.questions ?? [],
						taskId: item.ref?.taskId ?? null,
						source: item.ref?.source ?? 'reopen',
					}, item.projectId ?? projectId);
					say(t('decisionReopened'));
					await reloadData();
				} catch (error) {
					say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function ackInbox(item) {
				try {
					await runCommand('inbox.ack', { itemId: item.id, disposition: 'read' }, item.projectId ?? projectId);
					say(t('inboxAcked'));
					await reloadData();
				} catch (error) {
					say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			/** #65: selected/pasted/dropped files upload immediately into DSH attachment storage; sending carries only already-uploaded blocks. */
			function attachFiles(files,change=setPendingFiles) {
				for (const file of files) {
					const id = 'att-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
					const kind = attachmentKind(file);
					const preview = kind === 'image' && typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
					const name = file.name || (kind === 'image' ? 'image' : 'file');
					if (preview) previews.current.add(preview);
					change((list) => [...list, { id, kind, name, size: file.size, preview, status: 'uploading', block: null, error: '' }]);
					const query = new URLSearchParams({ kind, name, ...(kind === 'image' ? { type: file.type } : {}) });
					fetch('/ai-team/api/attachments?' + query.toString(), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file })
						.then(async (response) => {
							const body = await response.json().catch(() => null);
							if (!response.ok || !body?.block) throw new Error(body?.error?.message ?? ('HTTP ' + response.status));
							change((list) => list.map((item) => item.id === id ? { ...item, status: 'ready', block: body.block } : item));
						})
						.catch((error) => {
							const message = error?.message ?? String(error);
							change((list) => list.map((item) => item.id === id ? { ...item, status: 'error', error: message } : item));
							if (change===setPendingFiles && isCurrentProject()) say(tf(t, 'attachFailed', { name, message }));
						});
				}
			}
			function releasePreview(item) {
				if (item?.preview && previews.current.delete(item.preview)) URL.revokeObjectURL?.(item.preview);
			}
			function removeAttachment(id,change=setPendingFiles) {
				change((list) => {
					const gone = list.find((item) => item.id === id);
					releasePreview(gone);
					return list.filter((item) => item.id !== id);
				});
			}
			function updateQuick(change) {
				setQuickDraft(prev=>({...prev,...change(prev)}));
			}
			async function dispatchQuick(text,files,correlationId,target=projectId) {
				if (target===projectId && (projectSwitchRef.current || dataRef.current?.project?.id!==projectId)) throw new Error(t('projectSwitched'));
				const body=isNewRequest(text)?text:t('quickPrefix')+text;
				const blocks=files.map(file=>file.block);
				const result=await runCommand('stream.post',{body,taskIds:[],...(blocks.length?{attachments:blocks}:{})},target,correlationId);
				if (!result?.event?.id) throw new Error(t('quickMissingReceipt'));
				files.forEach(releasePreview);
				if (dataRef.current?.project?.id===target) void reloadData(target).catch(error=>say(error.message));
				return result.event;
			}
			function isCurrentProject(target = projectId) {
				return !projectSwitchRef.current && dataRef.current?.project?.id === target;
			}
			function refreshAfterSubmit() {
				// The command already succeeded; a refresh failure must not trigger resend or block the next input.
				void reloadData().catch(() => { if (isCurrentProject()) pushToast(t('submittedRefreshFailed')); });
			}
			async function send() {
				if (!isCurrentProject()) return;
				const text = draft.trim();
				const withFiles = mode !== 'task' && pendingFiles.some((item) => item.status === 'ready');
				if (!text && !withFiles) return;
				if (mode !== 'task' && pendingFiles.some((item) => item.status === 'uploading')) { say(t('attachUploading')); return; }
				if (sendingRef.current) return;
				sendingRef.current = true;
				try {
					await sendOnce(text);
				} finally {
					sendingRef.current = false;
				}
			}
			async function sendOnce(text) {
				// Discussion can queue first; after saving the directory, the host re-delivers the original message.
				if (!project?.workspacePath && mode === 'task') {
					say(t('workspaceRequired'));
					openWorkspaceEditor();
					return;
				}
				try {
					if (mode === 'task') {
						const definition = taskDefinition.trim();
						const checklist = qaChecklistText.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
						if (definition === '') { say(t('taskDefinitionRequired')); return; }
						if (qaTask && checklist.length === 0) { say(t('qaNeedsChecklist')); return; }
						await runCommand('task.create', {
							title: text,
							resultDefinition: definition,
							qaRequired: qaTask,
							...(qaTask ? { qaChecklist: checklist } : {}),
						});
						clearSentDefinition();
						if (qaTask) clearSentChecklist();
					} else {
						const sentFiles = pendingFiles.filter(item => item.status === 'ready');
						const blocks = sentFiles.map(item => item.block);
						const feedback = predictionUsed;
						await runCommand('stream.post', { body: text, ...(feedback?.predictionId === data.nextInput?.id ? feedback : {}), ...(blocks.length > 0 ? { attachments: blocks } : {}) });
						setPredictionUsed(current => current === feedback ? null : current);
						sentFiles.forEach(releasePreview);
						setPendingFiles(list => list.filter(item => !sentFiles.includes(item)));
					}
					clearSentDraft();
					if (!isCurrentProject()) return;
					say(mode === 'task' ? t('taskSent') : t('discussSent'));
					refreshAfterSubmit();
				} catch (error) {
					if (!isCurrentProject()) return;
					if (error?.code === 'E_CONFLICT' && error.details?.taskId) {
						setSelected(error.details.taskId);
						setThreadOpen(true);
						say(tf(t, 'duplicateTask', { number: error.details.number ?? '' }));
					} else if (error?.message?.includes('qaChecklist')) {
						say(t('qaNeedsChecklist'));
					} else {
						say(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
					}
				}
			}
			function finishReply(message, seq) {
				setReplies(prev => {
					const current = prev[replyKey];
					if (!current) return prev;
					const next = { ...prev };
					if (current === replies[replyKey]) delete next[replyKey];
					else if (Number.isSafeInteger(seq) && seq > (current.base ?? 0)) next[replyKey] = { ...current, base: seq };
					return next;
				});
				if (!isCurrentProject()) return;
				if (activeReply.current === replyKey) {
					if (Number.isSafeInteger(seq)) setReplyBase(base => Math.max(base ?? 0, seq));
					sayRight(message);
				}
				refreshAfterSubmit();
			}
			async function sendReply() {
				const text = reply.trim();
				if (!text || !selectedTask || !isCurrentProject()) return;
				// Share the same in-flight guard with sending: pressing Ctrl+Enter repeatedly writes two identical replies.
				if (sendingRef.current) return;
				sendingRef.current = true;
				try {
					const result = await runCommand('thread.post', {
						taskId: selectedTask.id,
						baseSeq: replyBase ?? threadHead ?? 0,
						requestTeam: true,
						...(taskEventsData?.projectId===projectId && taskEventsData.taskId===selectedTask.id && taskEventsData.active ? {refs:[taskEventsData.active.id]} : {}),
						body: text,
					});
					const seq = result?.entry?.seq;
					finishReply(tf(t, 'replySent', { seq: seq ?? '' }), seq);
				} catch (error) {
					if (isCurrentProject() && activeReply.current === replyKey) sayRight(tf(t, 'replyFailed', { message: error?.message ?? String(error) }));
				} finally {
					sendingRef.current = false;
				}
			}
			function openConvert() {
				if (converting) { setConverting(false); return; }
				if (!selectedTask) return;
				if (!cTitle.trim()) {
					const source = thread?.entries?.[0]?.body ?? selectedTask.title;
					setCTitle(firstSentence(source).slice(0, 40));
				}
				setConverting(true);
			}
			async function submitConvert() {
				if (!selectedTask || !cTitle.trim() || !cDod.trim()) return;
				// FR-049 trigger ②: the whole Thread converts, anchored on the
				// ledger event ids of its entries (dedupe + audit by the Host).
				const sources = (thread?.entries ?? []).map((entry) => entry.eventId).filter(Boolean);
				if (sources.length === 0) { sayRight(t('convertNoSource')); return; }
				try {
					const result = await runCommand('task.convert', {
						sourceEventIds: sources,
						title: cTitle.trim(),
						doneCriteria: cDod.trim(),
					});
					setConverting(false);
					setCTitle('');
					setCDod('');
					sayRight(tf(t, 'convertDone', { n: taskNo(result.task) }));
					await reloadData();
				} catch (error) {
					if (error?.details?.taskId) {
						const card = tasks.find((task) => task.id === error.details.taskId);
						if (card) openTaskById(card.id);
					}
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function acceptTask() {
				if (!selectedTask) return;
				try {
					await runCommand('task.accept', {
						taskId: selectedTask.id,
						expectedRevision: selectedTask.revision,
						note: t('acceptNote'),
						confirmed: acceptChecked,
						checks: qaChecks,
					});
					sayRight(tf(t, 'acceptDone', { n: taskNo(selectedTask) }));
					await reloadData();
				} catch (error) {
					sayRight(tf(t, 'acceptFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function requestChanges() {
				if (!selectedTask || !isCurrentProject() || sendingRef.current) return;
				const note = reply.trim();
				if (!note) {
					sayRight(t('changesNeedNote'));
					return;
				}
				sendingRef.current = true;
				try {
					await runCommand('task.request_changes', {
						taskId: selectedTask.id,
						expectedRevision: selectedTask.revision,
						note,
					});
					finishReply(tf(t, 'changesDone', { n: taskNo(selectedTask) }));
				} catch (error) {
					if (isCurrentProject() && activeReply.current === replyKey) sayRight(tf(t, 'changesFailed', { message: error?.message ?? String(error) }));
				} finally {
					sendingRef.current = false;
				}
			}
			async function reassignSelected() {
				if (!selectedTask) return;
				const options = (data?.agents ?? []).filter((agent) => agent.status !== 'retired');
				if (options.length === 0) {
					sayRight(t('reassignNoTarget'));
					return;
				}
				const answer = await askPrompt(t('reassignPrompt'), {
					options: options.map((agent) => agent.name),
					value: options[0].name,
				});
				if (answer === null) return;
				const target = options.find((agent) => agent.name === answer.trim() || agent.id === answer.trim());
				if (target === undefined) {
					sayRight(t('reassignNoTarget'));
					return;
				}
				try {
					await runCommand('task.reassign', {
						taskId: selectedTask.id,
						expectedRevision: selectedTask.revision,
						ownerId: target.id,
						reason: 'workbench reassign',
					});
					sayRight(tf(t, 'reassignDone', { n: taskNo(selectedTask), name: target.name }));
					await reloadData();
				} catch (error) {
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function cancelSelected() {
				if (!selectedTask) return;
				const reason = await askPrompt(t('cancelPrompt'), { optional: true });
				if (reason === null) return;
				try {
					await runCommand('task.cancel', { taskId: selectedTask.id, expectedRevision: selectedTask.revision, reason });
					sayRight(tf(t, 'cancelDone', { n: taskNo(selectedTask) }));
					await reloadData();
				} catch (error) {
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function reopenSelected() {
				if (!selectedTask) return;
				const reason = await askPrompt(t('reopenPrompt'), { optional: true });
				if (reason === null) return;
				try {
					await runCommand('task.reopen', { taskId: selectedTask.id, expectedRevision: selectedTask.revision, reason });
					sayRight(tf(t, 'reopenDone', { n: taskNo(selectedTask) }));
					await reloadData();
				} catch (error) {
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			async function deleteSelected() {
				if (!selectedTask) return;
				if (!(await askConfirm(t('actDelete'), t('deleteConfirm')))) return;
				try {
					await runCommand('task.delete', { taskId: selectedTask.id, expectedRevision: selectedTask.revision });
					sayRight(tf(t, 'deleteDone', { n: taskNo(selectedTask) }));
					await reloadData();
				} catch (error) {
					sayRight(tf(t, 'sendFailed', { message: error?.message ?? String(error) }));
				}
			}
			function continueFromLatest() {
				const latest = threadHead;
				if (reply) setReply(reply,latest);
				setReplyBase(latest);
				sayRight(tf(t, 'conflictContinued', { head: latest }));
			}

			const actions = [];
			if (selectedTask) {
				const status = selectedTask.status;
				if (status !== 'done' && status !== 'cancelled') actions.push({ label: t('actCancel'), onClick: cancelSelected });
				if (status === 'done' || status === 'pending_acceptance') actions.push({ label: t('actReopen'), onClick: reopenSelected });
				if (status !== 'done' && status !== 'cancelled') actions.push({ label: t('actReassign'), onClick: reassignSelected });
				if (status === 'pending' && !selectedTask.assignee && !selectedTask.replies) actions.push({ label: t('actDelete'), onClick: deleteSelected });
			}

			const inInbox = scope === 'inbox';
			const inPeople = scope === 'people';
			const inTeam = scope === 'team' || scope==='presets';
			const teamSection = scope==='team' ? 'members' : scope;
			const teamProject = project && project.id === projectId && data.project?.id === projectId && !project.archived ? project : null;
			const quickOwner=projectLead(data.agents,project);
			const quickBlock=blueprintProgress ? {reason:'quickPilot',label:'blueprintViewRecord',action:()=>setBlueprintOpen(projectId)}
				: runStopped ? {reason:'quickPaused',label:'quickResume',action:toggleRunState}
				: !project?.workspacePath ? {reason:'workspaceRequired',label:'workspaceChoose',action:openWorkspaceEditor}
				: quickOwner?.status==='failed' ? {reason:'delivery_failed',label:'memberProfileTitle',action:()=>openProfile(quickOwner)}
				: quickOwner?.status==='retired' || !data.agents.some(a=>a.status!=='retired') ? {reason:'flowNoAgent',label:'addAgent',action:openAddAgent}
				: data.heapPressure ? {reason:'heapPressure'}
				: data.planOptions?.active && !quickDraft?.correlationId ? {reason:'quickPlanBusy', label:'taskDetail',
					action:data.goalProgress?.focus ? ()=>openTaskById(data.goalProgress.focus) : null} : null;
			const memberViewAgent = memberView?.projectId===projectId && data.project?.id===projectId ? data.agents.find((agent) => agent.id === memberView.id) : null;
			const memberViewTasks = memberViewAgent ? tasks.filter(task=>memberOfTask(task,memberViewAgent.id)) : [];
			const headerTitle = inTeam || inPeople ? t('teamManagement') : inInbox ? t('inboxTitle') : project?.name ?? t('noProject');
			// Places with only a name (messages, people pool, batch config) look up member avatar parameters in this table.
			rememberAvatars(data?.agents, talents);
			const headerGoal = inTeam ? '' : inPeople ? t('peopleGoal') : inInbox ? t('inboxGoal') : (project?.goal ?? '');
			const unread = inboxUnread > 99 ? '99+' : inboxUnread;

			const leftProps = {
				t,
				data,
				projectId,
				scope,
				inboxUnread,
				onInbox: switchInbox,
				onTeam: openTeam,
				onFindOpen:()=>{ closeMobile(); setFindOpen(true); },
				onFindTab:id=>{ closeMobile(); setScope('project'); selectTab(id); setThreadOpen(false); },
				onFindTask:card=>{ closeMobile(); setScope('project'); setMemberView(null); openTask(card); openTaskEvents(card.id); },
				onFindMember:agent=>{ setScope('project'); openMemberView(agent); },
				onFindTeam:selectTeamTab,
				onFindDispatch:teamProject ? ()=>{ returnToProject(); setQuickFor(projectId); } : null,
				teamActive: inTeam || inPeople,
				onProject: next=>next.id===projectId ? returnToProject() :
					switchProject(next, scope==='team' && !next.archived ? 'team' : 'project'),
				onNewProject: projectId ? () => { closeMobile(); openNewProject(); } : null,
				onAgentMore: (agent) => { closeMobile(); openProfile(agent); },
				onAgentChat: openAgentChat, activeId:memberViewAgent?.id,
			};

			function renderInbox() {
				const sections = [
					['unread','inboxNew',inboxUnread],
					['reviews','inboxReviews',pendingError?'!':pendingRows?.length],
					['risks','inboxRisk',riskError?'!':riskTotal],
					['history','inboxPast',inboxItems.length-inboxUnread],
				];
				const entry = item => h('div', { key: (item.projectId ?? projectId)+':'+item.id, className: cx('at-inboxitem', inboxAge(item), item.state !== 'unread' && 'at-inboxdone') },
					h('div', { className: 'at-inboxbody' },
						h('div', { className: 'at-inboxtitle' },
							item.type === 'decision_required'
								? (item.ref?.title || t('inboxDecisionTitle'))
								: item.type === 'followed_task_update'
									? tf(t, 'inboxCompletedTitle', { title: item.ref?.title ?? item.ref?.taskId ?? '' })
									: t('inboxItemTitle')),
						Array.isArray(item.ref?.questions) && item.ref.questions.length
							? item.state === 'unread'
								? h(InboxDecision, { t, item, onSubmit: (target, answers, note) => answerDecision(target, answers, note) })
								: h('ol', { className: 'at-inboxquestions' }, item.ref.questions.map((question, index) => h('li', { key: question.id ?? index },
									h('span', { className: 'at-inboxquestion' }, question.text),
									Array.isArray(question.options) && question.options.length
										? h('span', { className: 'at-inboxoptions' }, question.options.join(' / '))
										: null,
									question.recommendation ? h('span', { className: 'at-inboxrecommend' }, t('decisionRecommend') + ': ' + question.recommendation) : null)))
							: null,
						h('div', { className: 'at-inboxmeta' },
							item.projectName ? item.projectName + ' · ' : '',
							item.ref?.category
								? failureHuman(t, item.ref.category) + ' · '
								: '',
							item.ref?.memberName ?? (item.ref?.memberId ? item.ref.memberId : ''),
							' · ',
							fmtTime(item.createdAt)),
						item.state !== 'unread' ? h('div', { className: 'at-inboxstate' }, inboxStateLabel(t, item.state)) : null),
					h('div', { className: 'at-inboxactions' },
						item.ref?.kind === 'staffing_advice'
							? staffingAdviceActions(item)
							: item.ref?.taskId ? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => openInboxTask(item) }, t('inboxOpenTask')) : null,
						item.type === 'decision_required' && item.state !== 'unread' && Array.isArray(item.ref?.questions) && item.ref.questions.length
							? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => reopenDecision(item) }, t('decisionReopen'))
							: null,
						// R-06 decision feedback: after handling, return to the project scene to see the team's next action.
						item.state !== 'unread' ? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => { void followUpDecision(item); } }, t('decisionFollowUp')) : null,
						item.state === 'unread' && !(item.type === 'decision_required' && Array.isArray(item.ref?.questions) && item.ref.questions.length)
							? h('button', { className: 'at-btn at-btn-small at-btn-primary', type: 'button', onClick: () => ackInbox(item) }, t('inboxAck'))
							: null));
				const notice = (key,retry) => h('div',{className:'at-inboxnotice',role:'status'},t(key),
					retry ? h('button',{className:'at-btn at-btn-small',type:'button',onClick:retry},t('retry')) : null);
				function otherSection() {
					if (inboxPane==='history') {
						const past = inboxItems.filter(item=>item.state!=='unread');
						return past.length ? past.map(entry) : notice('inboxNoPast');
					}
					if (inboxPane==='reviews') {
						if (pendingError) return notice('inboxUnavailable',loadPending);
						if (!pendingRows?.length) return notice(pendingRows?'inboxNoReviews':'loading');
						return h('section', null,
					h('div', { className: 'at-peoplesum' },
						h('span', { className: 'at-peoplename' }, t('pendingTitle')),
						h('span', { className: 'at-peoplebadges' }, tf(t, 'peopleProjects', { n: new Set(pendingRows.map((row) => row.projectId)).size }))),
					h('div', { className: 'at-peopleprojects' },
						pendingRows.map((row) => h('div', { key: row.taskId + ':' + row.projectId, className: 'at-peopleproject' },
							h('span', { className: 'at-peopleprojectname' }, '#' + (row.taskNumber ?? row.taskId) + ' ' + row.title),
							row.category === 'irreversible' ? h('span', { className: 'at-peoplefail' }, t('irreversibleBadge')) : null,
							h('span', { className: 'at-peoplestate' }, row.projectName),
							h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => openInboxTask({ ref: { taskId: row.taskId }, projectId: row.projectId }) }, t('inboxOpenTask'))))));
					}
					if (riskError) return notice('inboxUnavailable',()=>loadRisks());
					if (!riskTotal) return notice(risksData?'inboxNoRisks':'loading');
					return h('section', null,
					h('div', { className: 'at-peoplesum' },
						h('span', { className: 'at-peoplename' }, t('riskTitle')),
						h('span', { className: 'at-peoplebadges' }, tf(t, 'riskCounts', {
							blocked: risksData.counts.blocked,
							failures: risksData.counts.failures,
							stale: risksData.counts.staleDecisions,
						}))),
					h('div', { className: 'at-peopleprojects' },
						risksData.blocked.map((row) => h('div', { key: 'b' + row.taskId, className: 'at-peopleproject' },
							h('span', { className: 'at-peopleprojectname' }, '#' + (row.taskNumber ?? row.taskId) + ' ' + row.title),
							h('span', { className: 'at-peoplestate' }, t('riskBlocked')),
							h('span', { className: 'at-peoplefail' }, t('dependsOn') + ' ' + row.blockedBy.map((id) => '#' + id).join(', ')),
							h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => openInboxTask({ ref: { taskId: row.taskId }, projectId: projectId }) }, t('inboxOpenTask')))),
						risksData.failures.map((row) => h('div', { key: 'f' + row.memberId, className: 'at-peopleproject' },
							h('span', { className: 'at-peopleprojectname' }, row.name),
							h('span', { className: 'at-peoplefail', title: row.message ?? '' }, failureHuman(t, row.category ?? 'unknown')),
							h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => {
								const agent = data.agents.find((candidate) => row.memberId ? candidate.id === row.memberId : candidate.name === row.name);
								if (agent) { closeMobile(); openProfile(agent); } else say(t('quadrantMissing'));
							} }, t('memberProfileTitle')))),
						risksData.staleDecisions.map((row) => h('div', { key: 's' + row.itemId, className: 'at-peopleproject' },
							h('span', { className: 'at-peopleprojectname' }, row.title),
							h('span', { className: 'at-peoplefail' }, tf(t, 'riskStaleHours', { n: row.waitingHours })),
							projectDecisions.some(item=>item.id===row.itemId) ? h('button', { className:'at-btn at-btn-small',type:'button',onClick:()=>showDecisions(row.itemId) }, t('inboxResolve')) : null,
						row.taskId ? h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: () => openInboxTask({ ref: { taskId: row.taskId }, projectId: projectId }) }, t('inboxOpenTask')) : null))));
				}
				return h('section',{className:'at-inboxlist','aria-label':t('inboxTitle')},
					h('div',{className:'at-inboxnav'},decisionScope
						? h('div', {className:'at-boardbar'},h('span',{className:'at-filterchip'},project?.name+' · '+tf(t,'itemCount',{n:visibleInbox.length})),
							h('button',{type:'button',className:'at-tasklink',onClick:switchInbox},t('filterClear')))
						: h('div',{className:'at-slices',role:'group','aria-label':t('inboxTitle')},sections.map(([key,label,count])=>
							h('button',{key,type:'button','data-inbox':key,'aria-pressed':key===inboxPane,onClick:()=>setInboxSection(key)},
								t(label),h('span',null,count??'…'))))),
					h('div',{className:'at-stream'},
						// Keep unsent answers and focus context when inspecting a risk or delivery.
						h('div',{className:'at-inboxpanel',hidden:inboxPane!=='unread'},
							visibleInbox.length ? visibleInbox.map(entry) : decisionScope ? notice('centerFiltered') :
							h(EmptyState,{t,icon:'inbox',title:t('inboxEmptyTitle'),body:t('inboxEmptyBody'),
								action:{label:t('inboxEmptyAction'),onClick:switchBoard}})),
						inboxPane==='unread'?null:h('div',{className:'at-inboxpanel',key:inboxPane},otherSection())));
			}
			const workspacePanel = scope === 'project' && !project
				? h(EmptyState, { t, icon:'folder', title:t('projectEmptyTitle'), body:t('projectReloadHint'),
					action:{ label:withIco('sync', t('refresh')), onClick:()=>void reloadData('').catch(error=>say(error.message)) } })
				: inTeam
				? h(TeamManagementPage, {
					t, section:teamSection,project:teamProject,agents:teamProject ? data.agents : [],
					tasks, onMember:openMemberView,switching:teamSwitching,
					onAdd: openAddAgent, onAgent: openProfile, onChat: openAgentChat, onRecruit: recruit,
					teams: teamList?.filter((entry) => !entry.broken) ?? null, selectedTeam, error: teamLoadError, onSelectTeam: setNTeam,
					onLoad: () => void loadTeams(nTeam), onCompose: openTeamComposer, onDelete: (team) => removeTeam(team, setTeamLoadError),
				})
				: inPeople
				? h(PeoplePage, {
					t,
					people: peopleData,
					error: peopleError,
					loading: peopleLoading,
					onRefresh: loadPeople,
					agents:data.agents, projectId, onOpenPerson:openProfile, onChatPerson:openAgentChat,
					onWork:async (person,row,memberIds,event)=>{
						const next = data.projects.find(p=>p.id===row.projectId && !p.archived);
						if (!next) { say(t('quadrantMissing')); return; }
						const trigger = event?.currentTarget;
						if (next.id !== projectId && !await switchProject(next,'people')) return;
						const current = dataRef.current;
						if (current?.project?.id !== next.id || scopeRef.current!=='people') return;
						if (event) {
							const agent = current.agents.find(a=>a.id===memberIds[0]);
							if (agent) openMemberView(agent,{currentTarget:trigger},next.id);
							else say(t('quadrantMissing'));
							return;
						}
						setScope('project');
						drill({projectId:next.id,memberIds,label:tf(t,'personWork',{name:person.name})});
					},
					onOpenProject: (targetId) => {
						const target = data.projects.find((project) => project.id === targetId);
						if (target) void switchProject(target);
						else say(t('quadrantMissing'));
					},
					onConfigModel: configPersonModel,
					onBindAlias: bindAlias,
					aliasDraft: { name: aliasName, target: aliasTarget, onName: setAliasName, onTarget: setAliasTarget },
				})
				: inInbox ? renderInbox() : null;
			// Keep the search draft, table position and canvas transform across management visits.
			const body = project && tab === 'center' ? h(TaskCenter, { key:projectId, hidden:scope!=='project', t, tasks, agents:data.agents, stream:data.stream, selectedId:scope==='project' && threadOpen ? selected : null, onOpen:(task,event,focus)=>{ openTask(task,event); openTaskEvents(task.id,focus); },
					decisions:inboxItems.filter(item=>item.requiresDecision && ['read','unread'].includes(item.state) && (!item.projectId || item.projectId===projectId)),
					onAnswer:async (itemId,answers)=>{await runCommand('decision.answer',{itemId,answers});await reloadData();},
					initialIds:drillTasks(data,centerScope), initialLabel:centerScope?.label, onClear:()=>setCenterFilter(null),
					onMember:(id,event)=>{const member=data.agents.find(a=>a.id===id); if(member) openMemberView(member,event); else setCenterFilter({projectId,ids:tasks.filter(x=>memberOfTask(x,id)).map(x=>x.id)});},
					onSend:async (body,targets,parentEventId,draftRevisions)=>{
						const taskIds = targets.map(task=>task.id);
						const verdict = body.replace(/^#\d+\s*/,'').trim();
						const changes = /^(?:request changes)\s*[,:]\s*\S/i.test(verdict);
						const accept = /^(?:(?:all items verified)[, ]+)?(?:review passed)(?:[, ]+(?:confirm irreversible action))?[.!]?$/i.exec(verdict);
						let result;
						if (changes || accept) {
							const task = targets.length === 1 && targets[0];
							if (!task || task.status !== 'pending_acceptance') throw new Error(t('centerReviewTarget'));
							if (draftRevisions?.get(task.id)!==task.revision) throw new Error(t('centerReviewChanged'));
							if (accept && task.qaChecklist?.length && !accept[1]) throw new Error(t('centerCheck')+' '+task.qaChecklist.join(' · '));
							if (accept && task.irreversible && !accept[2]) throw new Error(t('centerIrreversible'));
							const review = {taskId:task.id,expectedRevision:task.revision,note:body};
							if (accept) {
								review.confirmed = Boolean(accept[2]);
								review.checks = (task.qaChecklist ?? []).map(item=>({item,passed:true}));
							}
							result = await runCommand(accept?'task.accept':'task.request_changes',review);
							result.message = tf(t,accept?'acceptDone':'changesDone',{n:taskNo(task)});
						} else {
							result = await runCommand('stream.post',{body,taskIds,...(parentEventId?{parentEventId}:{})});
						}
						void reloadData().catch(error=>say(error.message));
						return result;
					} })
				: workspacePanel ? null : tab === 'board'
					? h(Board, {
						t,
						tasks,
						selected,
						follows: followingOf,
						doneOpen,
						onToggleDone: () => setDoneOpen((value) => !value),
						onOpen: openTask,
						onToggleFollow: toggleFollow,
						filter: boardFilter,
						onClearFilter: () => setBoardFilter('all'),
						q1Extra:projectDecisions.length,
						onOpenInbox: () => showDecisions(),
						onBackMain: () => setTab('main'),
						agents:data.agents, onMember:openMemberView, onEvidence:openEvidence, onDrill:drill, quadrants,
					})
					: tab === 'situation'
						? h(Situation, { key:project?.id, t, projectId: project?.id, quadrants, tasks, overview: data.overview, counts: data.board?.counts, agents: data.agents,
							onItem: openQuadrantItem, onViewAll: viewQuadrant, onTask: openEvidence, onAgent: openMemberView, onDrill:drill, onSession:openRecordedSession })
						: h(React.Fragment, null, h('div', { className: 'at-stream', role: 'tabpanel', id: 'at-panel-main', 'aria-labelledby': 'at-tab-main', ref: streamRef, onScroll: onStreamScroll },
							h('div', { className: 'at-streaminner', role: 'log', 'aria-live': 'polite', 'aria-label': t('streamAria') },
								blueprintProgress ? null : h(TeamPulse, { t, agents: data.agents, tasks, onOpen: openTask, onCancelAllPending: cancelAllPending, cancelBusy: cancelAllBusy, onStatus:viewQuadrant, onMember:openMemberView }),
								data.stream.length
									? data.stream.map((item) => h(StreamMessage, {
										key: item.id,
										onWorkspace: openWorkspaceEditor,
										t,
										item,
										data,
										tasks,
										selected,
										follows: followingOf,
										highlight: streamHighlight === item.id,
										onOpenProfile: openProfile,
										onChat: (agent) => { closeMobile(); void openAgentChat(agent); },
										onOpen: openTask,
										onToggleFollow: toggleFollow,
									}))
									: h(Onboarding, {
										t,
										project,
										agents: data.agents,
										onSetWorkspace: openWorkspaceEditor,
										onTeam: openTeam,
										onAddAgent: openAddAgent,
										onExample: () => {
											const example = t('emptyStreamExample');
											if (!draft.endsWith(example)) setDraft(draft.trim() ? draft + '\n' + example : example);
											requestAnimationFrame(() => composerInputRef.current?.focus({ preventScroll:true }));
										},
									}))),
							h(JumpToLatest, { t, unseen: streamUnseen, onJump: jumpToLatest }));

			return h('div', { className: 'at-root', role: 'region', 'aria-label': t('panel') },
				h('div', { className: 'at-top' },
					h('details', { className: 'at-mobile', ref: mobileRef, onToggle:e=>{
						if (e.target === e.currentTarget) setMenuOpen(e.currentTarget.open);
					}, onKeyDown: event => {
						if (event.key !== 'Escape' || !event.currentTarget.open) return;
						event.preventDefault();
						event.stopPropagation();
						closeMobile();
						event.currentTarget.querySelector('summary')?.focus();
					} },
						h('summary', { className: 'at-mobilesummary', 'aria-label': t('menuAria') }, h(Ico, { name: 'menu', size: 14 }), h('span', null, t('menu'))),
						menuOpen ? h('div', { className: 'at-mobilepop' }, h(LeftPanel, leftProps)) : null),
					h('span', { className:'at-brand' },t('panel')),
					inboxUnread > 0 ? h('button', { className: 'at-pending', type: 'button', onClick: switchInbox,
						'aria-label': tf(t, 'inboxUnread', { n: inboxUnread }) }, t('inboxNew') + ' · ' + unread) : null),
				h(ToastStack, { t, toasts, onClose: (id) => setToasts((prev) => prev.filter((toast) => toast.id !== id)) }),
				findOpen ? h(QuickFind,{...leftProps,key:projectId,onClose:()=>setFindOpen(false)}) : null,
				teamProject && quickFor===projectId && scope==='project' ? h(QuickDispatch,{
					key:projectId,t,project:teamProject,owner:quickOwner,onOwner:()=>openProfile(quickOwner),tasks,stream:data.stream,blocked:quickBlock,
					draft:quickDraft,update:updateQuick,onClose:()=>setQuickFor(''),onSend:dispatchQuick,
					onAttach:attachFiles,onRemove:removeAttachment,onTask:openTaskById,
					onTrace:id=>{
						goConversation();
						setStreamHighlight(id);
						requestAnimationFrame(()=>streamRef.current?.querySelector('.at-msg-highlight')?.scrollIntoView({block:'nearest'}));
					},
					onManual:!draft && !pendingFiles.length && !taskDefinition && !qaChecklistText ? text=>{
						goConversation();
						setMode('task');
						setDraft(text);
						updateQuick(()=>({text:'',correlationId:null}));
						requestAnimationFrame(()=>composerInputRef.current?.focus({preventScroll:true}));
					}:null,
				}):null,
				h('div', { className: cx('at-grid', threadOpen && selectedTask && 'at-withthread') },
					h('aside', { className: 'at-left', role: 'region', 'aria-label': t('projectsAria') },
						h('div',{className:'at-brand'},h(PavilionMark,{size:28}),h('strong',null,t('panel'))),
						h(LeftPanel,leftProps)),
					h('main', { className: 'at-center' },
						data.heapPressure ? h('div', { className: 'at-banner', role: 'status' }, h('b', null, t('heapPressure'))) : null,
						memberViewAgent ? null : h('header', { className: 'at-chead' },
							h(ProjectHeader, {
								key:project?.id, t, title:headerTitle, project:scope==='project' ? project : null,
								back:scope!=='project' && project ? {name:project.name,title:tf(t,'projectBack',{name:project.name}),onClick:returnToProject} : null,
								tabs:inTeam || inPeople ? h(WorkspaceTabs,{t,team:true,active:teamSection,onSelect:selectTeamTab})
									: scope==='project' && project ? h(WorkspaceTabs,{t,active:tab,count:boardTaskCount,onSelect:next=>{
										if (next==='center') setCenterFilter(null);
										selectTab(next);
									}}) : null,
								concurrency:scope==='project' && teamProject ? h(Concurrency, {t,ctx,projectId,feed:concurrencyFeed,agents:data.agents,tasks,
									onMember:openMemberView,onTask:openTaskById,onReview:drill,onAddQa:addQa}) : null,
								onDispatch:teamProject?()=>setQuickFor(projectId):null,
								hasDraft:!!(quickDraft?.text || quickDraft?.files?.length),
								goal:teamProject && data.goalProgress && !inInbox && !inPeople && !inTeam
									? h(GoalList, { key: teamProject.id, t, progress: data.goalProgress, tasks, project: teamProject, agents:data.agents, planOptions:data.planOptions, onTask: openTaskById,
										onPlan:async payload=>{
											await runCommand('project.plan', payload, teamProject.id);
											say(t('flowReady'));
											void reloadData().catch(error=>say(error.message));
										} })
									: headerGoal ? h('div', { className: 'at-goal', title: headerGoal }, headerGoal) : null,
								actions: project && [
									{ icon:'folder', label:t(project.workspacePath ? 'workspaceChange' : 'workspaceChoose'),
										hint:t(project.workspacePath ? 'workspaceChangeHint' : 'workspaceHint'), onClick:openWorkspaceEditor },
									{ icon:'spark', pinned:true, label:t('pmoLabel'), pressed:project.pmoAuto !== false, onClick:togglePmo,
										hint:t(blueprintProgress ? (project.pmoAuto === false ? 'blueprintPmoEnable' : 'blueprintPmoHint')
											: (project.pmoAuto === false ? 'pmoEnable' : 'pmoHint')) },
									{ icon:'layers', label:t('compactLabel'), pressed:project.compactHandoff === true,
										hint:t(project.compactHandoff ? 'compactHint' : 'compactEnable'), onClick:toggleCompactHandoff },
									{ icon:'clock', label:t('backgroundWork'), hint:t('backgroundWorkHint'), onClick:()=>setBackgroundProject(project.id) },
									{ icon:'power', pinned:true, label:t('runLabel'), pressed:!runStopped, off:'statePaused',
										hint:t(runStopped ? 'runResumeHint' : 'runStateHint'), onClick:toggleRunState },
									{ icon:'file', label:t('handoffBtn'), hint:t(project.workspacePath ? 'handoffHint' : 'workspaceRequired'), onClick:makeHandoff },
									{ icon:'archive', label:t('archiveProject'), hint:t('archiveHint'), onClick:archiveCurrentProject },
								],
							})),
						blueprintProgress && scope === 'project' && !memberViewAgent ? h(BlueprintProcess, {
							t, progress: blueprintProgress, task: blueprintTask, agents: data.agents, stopped: runStopped,
							pmoAuto: project.pmoAuto !== false, decision: blueprintDecision,
							onManage: () => setBlueprintOpen(project.id), onTask: (event) => openTask(blueprintTask, event), onInbox: switchInbox, onAgent: openProfile,
						}) : null,
						note ? h('div', { className: 'at-notewrap' },
							h('div', { className: 'at-note', role: 'status' },
								h('span', { className: 'at-notetext' }, note),
								h('button', { className: 'at-noteclose', type: 'button', 'aria-label': t('dismiss'), title: t('dismiss'), onClick: () => setNote('') }, h(Ico, { name: 'close', size: 12 })))) : null,
						h('div', {className:'at-taskstage'}, body, workspacePanel,
						memberViewAgent ? h(MemberView, {
							key:projectId+':'+memberViewAgent.id, t, agent: memberViewAgent, tasks: memberViewTasks, onBack: closeMemberView,
							project, page:memberView.page, onPage:page=>setMemberView(view=>view && {...view,page}),
							onOpenTask:openTask, onOpenProfile:openProfile, onSession:openRecordedSession,
							chat:{ projectId, feed:memberFeed, drafts:memberDrafts.current, runCommand, isCurrentProject, paused:runStopped,
								blocked:blueprintProgress && memberViewAgent.duty!=='lead' ? t('blueprintLeadContact')
									: memberViewAgent.status==='failed' ? t('memberFailed') : !project?.workspacePath ? t('workspaceRequired') : '' },
						}) : null,
						project && scope === 'project' && tab === 'main' && !memberViewAgent ? h(Composer, {
							key:projectId,
							t,
							mode,
							draft,
							// R-04: missing directory restricts only "task" mode (execution needs a workspace); discussion can still send;
							// the input itself is not disabled, keeping the lightweight entry usable.
							disabled: mode === 'task' && (!project || !project.workspacePath),
							qaRequired: qaTask,
							definition: taskDefinition,
							qaChecklist: qaChecklistText,
							onQaRequired: setQaTask,
							onDefinition: setTaskDefinition,
							onQaChecklist: setQaChecklistText,
							onMode: blueprintProgress ? null : setMode,
							prediction: data.nextInput,
							onPrediction: (p,adopted)=>setPredictionUsed({predictionId:p.id,predictionAdopted:adopted}),
							onDraft: setDraft,
							onSend: send,
							inputRef: composerInputRef,
							agents: (data?.agents ?? []).filter((agent) => agent.status !== 'retired'),
							attachments: pendingFiles,
							onAttach: attachFiles,
							onRemoveAttachment: removeAttachment,
						}) : null,
					threadOpen && selectedTask ? h('div', {className:'at-detail-layer'}, h(ThreadPanel, {
						t,
						task: selectedTask,
						tasks, onOpen:openTask,
						thread,
						project,
						following: followingOf(selectedTask),
						onToggleFollow: () => toggleFollow(selectedTask),
						onClose: closeThread,
						onChat: () => openTaskAgentChat(selectedTask),
						converting,
						convert: {
							onOpen: openConvert,
							title: cTitle,
							dod: cDod,
							onTitle: setCTitle,
							onDod: setCDod,
							onCancel: () => setConverting(false),
							onSubmit: submitConvert,
						},
						reply,
						onReplyChange: setReply,
						onReplySend: sendReply,
						replyBase,
						onContinue: continueFromLatest,
						note: rightNote,
						onDismissNote: () => setRightNote(''),
						acceptChecked,
						onAcceptChecked: confirmed => setReviewDraft(prev => ({ ...reviewFor(prev), confirmed })),
						qaChecks,
						onQaCheck: (index, passed) => setReviewDraft(prev => {
							const review = reviewFor(prev);
							return { ...review, checks: review.checks.map((entry, i) => i === index ? { ...entry, passed } : entry) };
						}),
						onAccept: acceptTask,
						onChanges: requestChanges,
						actions,
						panelRef: rightRef,
						replyRef,
						taskEventsData: taskEventsData?.projectId === projectId ? {...taskEventsData,openRelated:openTaskById,numbers:Object.fromEntries(tasks.map(task=>[task.id,task.number])),
							openSession:openRecordedSession,
							onRecord:(record,open)=>setTaskEventsData(previous=>{
								if(previous?.taskId!==selectedTask.id || previous.projectId!==projectId) return previous;
								if(!record) return {...previous,active:null};
								if(!previous.events?.includes(record)) return previous;
								if(!open && previous.active?.id!==record.id) return previous;
								return {...previous,active:open?{id:record.id,seq:record.seq}:null};
							})} : null,
						onLoadEvents: openTaskEvents,
						onMember:(id,event)=>{
							const member=data.agents.find(row=>row.id===id);
							if(!member){sayRight(t('quadrantMissing'));return;}
							setThreadOpen(false);
							openMemberView(member,event);
						},
					})) : null)),
					addOpen ? h(ModalBack, { busy: mBusy, onClose: () => setAddOpen(false) },
						h('form', {
							className: 'at-modal at-modal-wide',
							role: 'dialog',
							'aria-modal': 'true',
							'aria-label': t('addAgentTitle'),
							onSubmit: (event) => { event.preventDefault(); createAgent(); },
						},
							h('h2', { className: 'at-modaltitle' }, withIco(mCopy && !mCopy.talent ? 'copy' : 'userPlus', mCopy && !mCopy.talent ? t('memberCopy') : t('addAgentTitle'), 16)),
							mCopy && !mCopy.talent ? null : h('div', { className: 'at-mode at-addtabs', role: 'group', 'aria-label': t('addAgentTitle') },
								h('button', { type: 'button', 'aria-pressed': mTab === 'market' ? 'true' : 'false', onClick: () => setMTab('market') }, withIco('store', t('talentMarket'), 12)),
								h('button', { type: 'button', 'aria-pressed': mTab === 'custom' ? 'true' : 'false', onClick: () => setMTab('custom') }, withIco('pen', t('talentCustom'), 12)),
								h('button', { type: 'button', 'aria-pressed': mTab === 'create' ? 'true' : 'false', onClick: () => setMTab('create') }, withIco('plus', t('talentCreate'), 12))),
							mTab === 'market' && !(mCopy && !mCopy.talent) ? h(TalentMarket, {
								t,
								talents,
								error: talentError,
								query: talentQuery,
								onQuery: setTalentQuery,
								category: talentCategory,
								onCategory: setTalentCategory,
								onHire: hireTalent,
								onFork: (talent) => void forkTalent(talent),
								onRestore: (talent) => void restoreTalent(talent),
								catalog: catalogInfo,
								catalogBusy,
								catalogNote,
								onSync: () => void syncCatalog(),
								onClear: () => void clearCatalog(),
								onCancel: () => setAddOpen(false),
							}) : mTab === 'create' && !(mCopy && !mCopy.talent) ? h(TalentCreator, { key: talentInit && talentInit.memberId ? 'm:' + talentInit.memberId : 'blank', t, initial: talentInit, onSaved: () => { loadTalents(); setTalentInit(null); setMTab('market'); }, onCancel: () => { setAddOpen(false); setTalentInit(null); } }) : [
							mCopy?.talent ? h('div', { key: 'from', className: 'at-modalmeta' }, tf(t, 'memberHireFrom', { name: mCopy.sourceName, version: mCopy.talent.version })) : null,
							mCopy && !mCopy.talent ? h('div', { key: 'from', className: 'at-modalmeta' }, tf(t, 'memberCopyFrom', { name: mCopy.sourceName })) : null,
							h('div', { key: 'nr', className: 'at-fieldrow' },
								h('label', { className: 'at-field' }, h('span', null, t('memberName')),
									inputControl({ value: mName, onChange: (event) => setMName(event.target.value), 'data-modal-autofocus': true })),
								h('label', { className: 'at-field' }, h('span', null, t('memberRole')),
									inputControl({ value: mRole, onChange: (event) => setMRole(event.target.value) }))),
							h(AvatarPicker, { key: 'av', t, value: mAvatar, seed: avatarSeed(mName), onChange: setMAvatar }),
							h('label', { key: 'prompt', className: 'at-field' }, h('span', null, t('memberPrompt')),
								areaControl({
									value: mPrompt,
									onChange: (event) => setMPrompt(event.target.value),
									placeholder: t('memberPromptHint'),
								})),
							h('div', { key: 'model', className: 'at-fieldgrid3' }, h(ModelFields, {
								t,
								catalog: modelCatalog,
								provider: mProvider,
								effort: mEffort,
								onEffort: setMEffort,
								model: mModel,
								onProvider: setMProvider,
								onModel: setMModel,
								error: modelCatalogError,
							})),
							h('label', { key: 'owner', className: 'at-check' },
								inputControl({ type: 'checkbox', checked: mOwner, onChange: (event) => setMOwner(event.target.checked) }),
								h('span', null, t('memberOwner'))),
							h('div', { key: 'perm', className: 'at-modalmeta' }, t('permissionNote')),
							mError ? h('div', { key: 'err', className: 'at-modalerror', role: 'alert' }, mError) : null,
							h('div', { key: 'actions', className: 'at-modalactions' },
								h('button', { className: 'at-btn', type: 'button', onClick: () => setAddOpen(false), disabled: mBusy }, withIco('close', t('cancel'))),
								h('button', { className: 'at-btn at-btn-primary', type: 'submit', disabled: mBusy || !mName.trim() }, withIco('userPlus', mBusy ? t('memberAdding') : t('memberCreate'))))])) : null,
					profileAgent ? h(ModalBack, { busy: pBusy, onClose: () => setProfileAgent(null) },
						h('form', {
							className: 'at-modal at-profile-editor',
							role: 'dialog',
							'aria-modal': 'true',
							'aria-label': t('memberProfileTitle'),
							onSubmit: (event) => { event.preventDefault(); saveProfile(); },
						},
							h('h2', { className: 'at-modaltitle' }, h(Avatar, { name: profileAgent.name, avatar:pAvatar, size: 32 }), tf(t, 'memberProfileTitleName', { name: profileAgent.name })),
							h('div', { className: 'at-profile-tools' },
								h('button', { className: 'at-btn at-btn-small at-btn-accent', type: 'button', disabled: pBusy, onClick: () => profilePage('chat') }, withIco('chat', t('agentChat'), 14)),
								h('button', { className: 'at-btn at-btn-small', type: 'button', disabled: pBusy, onClick: () => profilePage('tasks') }, withIco('board', t('memberTasks'), 14)),
								profileAgent.status === 'failed' ? h('button', { className: 'at-btn at-btn-small at-btn-warn', type: 'button', onClick: retryProfile, disabled: pBusy }, withIco('sync', t('retry'), 12)) : null,
								h('span', { className:'at-modalmeta' }, tf(t, 'memberProfileMeta', {
									status:t(AGENT_STATUS[profileAgent.status] ?? 'agentIdle'),
									version:profileAgent.profileVersion ?? 1, distill:profileAgent.distillVersion ?? 0,
								}))),
							h('div', { className: 'at-modalactions' },
								h('button', { className: 'at-btn', type: 'button', onClick: () => setProfileAgent(null), disabled: pBusy }, withIco('close', t('cancel'))),
								h('button', { className: 'at-btn at-btn-primary', type: 'submit', disabled: pBusy || !pName.trim() }, withIco('check', pBusy ? t('saving') : t('save')))),
							// R-02 permission visibility: show the user the runtime facts behind the guard (P6 honest boundary).
							h('div', { className: 'at-permbadge', title: t('permissionNote') },
								t('permissionBadge') + ' @ ' + (project?.workspacePath || '—')),
							pError ? h('div', { className: 'at-modalerror', role: 'alert' }, pError) : null,
							// Like system settings: tabs by purpose, one page for one kind of setting.
							h('div', { className: 'at-mode at-addtabs', role: 'tablist', 'aria-label': t('memberProfileTitle') },
								[['basic', 'user', 'profileTabBasic'], ['model', 'layers', 'profileTabModel'], ['skills', 'spark', 'profileTabSkills'], ['collab', 'reply', 'profileTabCollab']].map(([id, icon, key]) => h('button', {
									key: id,
									type: 'button',
									role: 'tab',
									'aria-selected': pTab === id ? 'true' : 'false',
									'aria-pressed': pTab === id ? 'true' : 'false',
									onClick: () => setPTab(id),
								}, withIco(icon, t(key), 12)))),
							pTab === 'basic' ? [
								h('details',{key:'av',className:'at-profileavatar'},
									h('summary',null,withIco('pen',t('avatarTitle'),12)),
									h(AvatarPicker, { key: 'av', t, value: pAvatar, seed: avatarSeed(pName.trim() || profileAgent.name), onChange: setPAvatar })),
								h('div', { key: 'nr', className: 'at-fieldrow' },
									h('label', { className: 'at-field' }, h('span', null, t('memberName')),
										inputControl({ value: pName, onChange: (event) => setPName(event.target.value), 'data-modal-autofocus': true })),
									h('label', { className: 'at-field' }, h('span', null, t('memberRole')),
										inputControl({ value: pRole, onChange: (event) => setPRole(event.target.value) }))),
								h('div', { key: 'pn', className: 'at-profilebasic' },
									h('label', { className: 'at-field' }, h('span', null, t('memberPersonality')),
										areaControl({ value: pPersonality, rows: 12, onChange: (event) => setPPersonality(event.target.value) })),
									h('div', { className: 'at-field' }, h('span', null, t('profileNotes')),
										h('div', { className: 'at-inlineadd' },
											inputControl({ value: pNote, onChange: (event) => setPNote(event.target.value), placeholder: t('notePlaceholder') }),
											h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: addNote, disabled: !pNote.trim() }, withIco('plus', t('addNote'), 12))),
										profileAgent.notes?.length ? h('div', { className: 'at-notesbox' }, profileAgent.notes.slice(-3).reverse().join('\n\n')) : h('div', { className: 'at-modalmeta' }, t('profileNotesEmpty')))),
							] : null,
							pTab === 'model' ? h('div', { className: 'at-fieldgrid3' },
								h('label', { className: 'at-field' }, h('span', null, t('memberPreset')),
									selectControl({ value: pPreset, onChange: (event) => setPPreset(event.target.value) },
										h('option', { value: 'standard' }, t('presetStandard')),
										h('option', { value: 'ptc' }, t('presetPtc')),
										h('option', { value: 'minimal' }, t('presetMinimal')),
										h('option', { value: 'cordis' }, t('presetCordis')))),
								h('label', { className: 'at-field' }, h('span', null, t('memberMaxTokens')),
									inputControl({ value: pMaxTokens, onChange: (event) => setPMaxTokens(event.target.value), inputMode: 'numeric' })),
								h('span', { 'aria-hidden': 'true' }),
								h(ModelFields, {
									t,
									catalog: modelCatalog,
									provider: pProvider,
									effort: pEffort,
									onEffort: setPEffort,
									model: pModel,
									onProvider: setPProvider,
									onModel: setPModel,
									error: modelCatalogError,
								})) : null,
							pTab === 'skills' ? [
								profileAgent.skills?.length
									? h('div', { key: 'list', className: 'at-tcskills', 'aria-label': t('memberSkills') },
										profileAgent.skills.map((name) => h('span', { key: name, className: 'at-tcskill' }, name,
											h('button', { type: 'button', className: 'at-btn at-btn-small', title: t('skillEvolveHint'), onClick: () => void evolveSkill(profileAgent, name) }, withIco('spark', t('skillEvolve'), 12)))))
									: h('div', { key: 'none', className: 'at-modalmeta' }, t('profileSkillsEmpty')),
								pEvolve ? h('div', { key: 'ev', className: 'at-modalmeta', role: 'status' }, pEvolve) : null,
								h('div', { key: 'dsh-' + projectId + '/' + profileAgent.id, className: 'at-tcpick' },
									h(HostSkillPicker, { t, projectId, memberId: profileAgent.id, selectedNames: profileAgent.skills, disabled: pBusy, onChoose: addSkill })),
								h('div', { key: 'add', className: 'at-inlineadd' },
									inputControl({ value: pSkill, onChange: (event) => setPSkill(event.target.value), placeholder: t('skillPlaceholder') }),
									h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: addTypedSkill, disabled: pBusy || !pSkill.trim() }, withIco('plus', t('addSkill'), 12))),
							] : null,
							pTab === 'collab' ? [
								h('label', { key: 'succ', className: 'at-field' }, h('span', null, t('successor')),
									selectControl({
										value: pSuccessor,
										onChange: (event) => setPSuccessor(event.target.value),
									},
										h('option', { value: '' }, t('noSuccessor')),
										(data?.agents ?? []).filter((candidate) => candidate.id !== profileAgent.id && candidate.status !== 'retired')
											.map((candidate) => h('option', { key: candidate.id, value: candidate.id }, candidate.name + (candidate.qa ? ' · QA' : ''))))),
								h('div',{key:'manage',className:'at-profile-tools',role:'group','aria-label':t('memberSettings')},
									h('button', { className: 'at-btn at-btn-small at-btn-accent', type: 'button', onClick: () => { const source = profileAgent; setProfileAgent(null); openCopyAgent(source); }, disabled: pBusy }, withIco('copy', t('memberCopy'), 12)),
									h('button', { className: 'at-btn at-btn-small at-btn-accent', type: 'button', onClick: () => { const source = profileAgent; setProfileAgent(null); void openSaveAsTalent(source); }, disabled: pBusy }, withIco('store', t('memberSaveAsTalent'), 12)),
									profileAgent.sessionId ? h('button', { className: 'at-btn at-btn-small at-btn-warn', type: 'button', title: t('reseatConfirm'), onClick: reseatProfile, disabled: pBusy }, withIco('undo', t('reseatSession'), 12)) : null,
									h('button', { className: 'at-btn at-btn-small at-btn-warn', type: 'button', onClick: distillProfile, disabled: pBusy }, withIco('spark', t('redistill'), 12)),
									h('button', { className: 'at-btn at-btn-small at-btn-danger', type: 'button', onClick: leaveProfile, disabled: pBusy }, withIco('block', t('leaveTeam'), 12))),
								h('div', { key: 'hint', className: 'at-modalmeta' }, t('routingHint')),
							] : null)) : null,
					workspaceOpen ? h(ModalBack, { busy: workspaceBusy, onClose: () => setWorkspaceOpen(false) },
						h('form', {
							className: 'at-modal at-modal-form',
							role: 'dialog',
							'aria-modal': 'true',
							'aria-label': t('workspaceDialogTitle'),
							onSubmit: (event) => { event.preventDefault(); saveWorkspace(); },
						},
							h('h2', { className: 'at-modaltitle' }, t('workspaceDialogTitle')),
							h('p', { className: 'at-modalmeta' }, t('workspaceDialogHint')),
							h('label', { className: 'at-field' }, h('span', null, t('workspace')),
								h('div', { className: 'at-inlineadd' },
									inputControl({ value: workspaceDraft, onChange: (event) => setWorkspaceDraft(event.target.value), placeholder: data?.workspaceExample ?? t('workspacePathPlaceholder'), 'data-modal-autofocus': true }),
									h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: pickProjectWorkspace }, t('workspaceChoose')))),
							workspaceError ? h('div', { className: 'at-modalerror', role: 'alert' }, workspaceError) : null,
							h('div', { className: 'at-modalactions' },
								h('button', { className: 'at-btn', type: 'button', onClick: () => setWorkspaceOpen(false), disabled: workspaceBusy }, t('cancel')),
								h('button', { className: 'at-btn at-btn-primary', type: 'submit', disabled: workspaceBusy || !workspaceDraft.trim() }, workspaceBusy ? t('saving') : t('workspaceSave'))))) : null,
					newOpen ? h(ModalBack, { onClose: () => { if (!newProjectBusy.current) setNewOpen(false); } },
						h('form', {
							className: cx('at-modal at-new-project',nAdvanced?'at-modal-wide':'at-project-simple', nBlueprintMode && 'at-blueprint-setup'),
							role: 'dialog',
							'aria-modal': 'true',
							'aria-label': t('newProjectTitle'),
							onSubmit: (event) => { event.preventDefault(); return createProject(!nBlueprintMode); },
						},
							h('h2', { className: 'at-modaltitle' }, withIco('folderPlus', t('newProjectTitle'), 16)),
							h('div', { className: 'at-modalactions' },
								h('button', { className: 'at-btn', type: 'button', onClick: () => setNewOpen(false), disabled: nBusy }, withIco('close', t(createdProject?'close':'cancel'))),
								createdProject ? h('button',{type:'submit',className:'at-btn at-btn-primary',disabled:nBusy},withIco('sync',t('projectReadRetry'))) :
								nAdvanced ? h(React.Fragment,null,
									!blueprintPreview ? h('button',{className:'at-btn',type:'button',disabled:nBusy,onClick:()=>{setNAdvanced(false);setNBlueprintMode(false);setNError('');}},withIco('back',t('projectBackToStart'))) :
										h('button', { className: 'at-btn', type: 'button', disabled: nBusy, onClick: () => { setBlueprintPreview(null); setNError(''); } }, t('blueprintEdit')),
									nBlueprintMode ? h('button', { className: 'at-btn at-btn-primary', type: 'submit', disabled: nBusy || !projectName || !nWorkspace.trim() || blueprintOptions.length === 0 },
										withIco('check', t(nBusy ? 'saving' : blueprintPreview ? 'blueprintConfirm' : 'blueprintPreview'))) : projectStartActions()) : null),
							nError ? h('div', { className: 'at-modalerror', role: 'alert' }, nError) : null,
							createdProject ? h('p', {role:'status'},createdProject.notice) : !nAdvanced ? h(React.Fragment,null,
								h('label',{className:'at-project-intent'},h('strong',null,t('projectIdea')),
									areaControl({value:nGoal,rows:3,required:true,'data-modal-autofocus':true,placeholder:t('projectIdeaHint'),disabled:nBusy,
										onChange:event=>setNGoal(event.target.value),onKeyDown:event=>{
											if (event.key==='Enter' && (event.ctrlKey||event.metaKey) && !event.nativeEvent?.isComposing) { event.preventDefault(); void createProject(true); }
										}})),
								h('div',{className:'at-project-summary'},
									h('button',{type:'button',title:nWorkspace,disabled:nBusy,onClick:pickNewWorkspace},
										h(Ico,{name:'folder'}),h('span',null,nWorkspace||t('workspaceRequired')),h('small',null,t('workspaceChoose'))),
									h('button',{type:'button',disabled:nBusy,onClick:()=>setNAdvanced(true)},
										h(Ico,{name:'users'}),h('span',null,[projectName||t('projectAutoName'),selectedTeam?.name].filter(Boolean).join(' · ')),
										h('small',null,t('projectMore')),h(Ico,{name:'chevron',size:12}))),
								teamLoadError ? h('div',{className:'at-modalerror',role:'alert'},teamLoadError) : null,
								h('div',{className:'at-project-start'},projectStartActions())) : h(React.Fragment,null,
							blueprintPreview ? h('pre', { className: 'at-blueprint-doc' }, blueprintPreview.markdown) : h('div', { className: 'at-mode at-addtabs', role: 'group', 'aria-label': t('projectTeam') },
								h('button', { type: 'button', disabled: nBusy, 'aria-pressed': !nBlueprintMode, onClick: () => { setNBlueprintMode(false); setNError(''); } }, withIco('users', t('blueprintPreset'))),
								h('button', { type: 'button', disabled: nBusy, 'aria-pressed': nBlueprintMode, onClick: () => { setNBlueprintMode(true); setNError(''); } }, withIco('flow', t('blueprintMode')))),
							blueprintPreview ? null : h('div', { className: 'at-split' },
								h('section', { className:'at-pane at-project-basics', 'aria-label':t('projectBasics') },
									h('strong', { className:'at-panetitle' }, t('projectBasics')),
									h('label', { className: 'at-field' }, h('span', null, t('projectName')),
										inputControl({ value: nName, required:!suggestedName, placeholder:suggestedName || t('projectNameHint'), onChange: (event) => setNName(event.target.value), 'data-modal-autofocus': true })),
									h('div', { className: 'at-field' }, h('label', { htmlFor:'at-new-workspace' }, t('workspace')),
										h('div', { className: 'at-inlineadd' },
											inputControl({ id:'at-new-workspace', value: nWorkspace, required:true, onChange: (event) => setNWorkspace(event.target.value), placeholder: data?.workspaceExample ?? t('workspacePathPlaceholder') }),
											h('button', { className: 'at-btn at-btn-small', type: 'button', onClick: pickNewWorkspace }, withIco('folder', t('workspaceChoose'), 12)))),
									h('label', { className: 'at-field' }, h('span', null, t(nBlueprintMode ? 'blueprintGoal' : 'projectGoal'),
										nBlueprintMode ? null : h('span', { className:'at-fieldhint' }, ' · ' + t('projectOptional'))),
										areaControl({ value: nGoal, rows: 3, required: nBlueprintMode, placeholder:nBlueprintMode ? undefined : t('projectGoalHint'), maxLength: nBlueprintMode ? 500 : undefined, onChange: (event) => setNGoal(event.target.value) })),
									nBlueprintMode ? null : h('label', { className: 'at-field' }, h('span', null, t('projectTeam')),
										teamList === null ? h('div', { className: 'at-modalmeta' }, t('talentLoading'))
											: selectControl({ value: nTeam, onChange: (event) => setNTeam(event.target.value) }, teamList.filter((entry) => !entry.broken).map((entry) => h('option', { key: entry.id, value: entry.id }, entry.name + ' (' + entry.members.length + ')' + (entry.source === 'user' ? ' · ' + t('talentUser') : ''))))),
									teamLoadError ? h('div', { className: 'at-modalerror', role: 'alert' }, teamLoadError) : null,
									nBlueprintMode ? null : h('div', { className: 'at-tcpick' },
										h('button', { className: 'at-btn at-btn-small at-btn-accent', type: 'button', onClick: openTeamComposer }, withIco('users', t('teamCompose'), 12)),
										selectedTeam && selectedTeam.source === 'user' ? h('button', { className: 'at-btn at-btn-small at-btn-danger', type: 'button', onClick: () => void removeTeam(selectedTeam) }, withIco('close', t('teamDelete'), 12)) : null)),
								// Right column: member cards of the selected team (name, role, duty, description, skills; lead marked).
								nBlueprintMode ? h(BlueprintIntake, { t, intake: nIntake, onChange: setNIntake, useCases: blueprintOptions })
									: h(TeamPreview, { t, team:selectedTeam }))))) : null,
					project && backgroundProject === project.id ? h(BackgroundWorkDialog, {
						t, data, onClose: () => setBackgroundProject(''), onCommand: async (type, payload) => { await runCommand(type, payload, project.id); await reloadData(); },
					}) : null,
					blueprintProgress && blueprintOpen === project?.id ? h(BlueprintRunDialog, {
						key: project.id, t, progress: blueprintProgress, stopped: runStopped, pmoAuto: project.pmoAuto !== false,
						decisionPending: Boolean(blueprintDecision),
						onClose: () => setBlueprintOpen(''),
						onCommand: async (type, payload) => { await runCommand(type, payload, project.id); await reloadData(project.id); },
						onTask: (taskId) => { setBlueprintOpen(''); openTaskById(taskId); },
						onInbox: () => { setBlueprintOpen(''); switchInbox(); },
					}) : null,
					teamComposeOpen ? h(TeamComposer, { t, talents, onSaved: (team) => { setTeamComposeOpen(false); void loadTeams(team && team.id); }, onCancel: () => setTeamComposeOpen(false) }) : null,
					peopleModel ? h(PeopleModelDialog, { t, catalog: modelCatalog, catalogError: modelCatalogError, people: peopleData ?? [], initial: peopleModel, onApply: applyPeopleModel, onClose: () => setPeopleModel(null) }) : null,
					workspacePicker && (workspacePicker.form === 'new' ? newOpen : workspaceOpen) ? h(WorkspaceDirectoryBrowser, {
						t, service: workspacePicker.service, initialPath: workspacePicker.initialPath,
						onPick: (path) => { workspacePicker.onPick(path); setWorkspacePicker(null); },
						onClose: () => setWorkspacePicker(null),
					}) : null,
					dialog ? h(WorkbenchDialog, { key: dialogSeqRef.current, t, dialog, onDismiss: () => setDialog(null) }) : null,
					shortcutsOpen ? h(ModalBack, { onClose: () => setShortcutsOpen(false) },
						h('div', { className: 'at-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('shortcutTitle') },
							h('h2', { className: 'at-modaltitle' }, t('shortcutTitle')),
							h('table', { className: 'at-shortcuts' },
								h('tbody', null,
									[['g f','shortcutFind'], ['g i', 'shortcutInbox'], ['g b', 'shortcutBoard'], ['g p', 'shortcutPeople'], ['g c', 'shortcutHome'], ['/', 'shortcutComposer'], ['Esc', 'shortcutClose']].map(([keys, key]) => h('tr', { key: keys },
										h('td', null, h('kbd', null, keys)),
										h('td', null, t(key)))))),
							h('div', { className: 'at-modalactions' },
								h('button', { className: 'at-btn', type: 'button', onClick: () => setShortcutsOpen(false) }, t('close'))))) : null));
		}

		function PavilionMark({ size = 18 }) {
			return h('svg', {
				width: size,
				height: size,
				viewBox: '0 0 24 24',
				fill: 'none',
				stroke: 'currentColor',
				strokeWidth: 1.8,
				strokeLinecap: 'round',
				strokeLinejoin: 'round',
				'aria-hidden': 'true',
				focusable: 'false',
			},
				h('path', { d: 'M5 8l7-4 7 4' }),
				h('path', { d: 'M7 11h10' }),
				h('path', { d: 'M4 14h16' }),
				h('path', { d: 'M9 14v3' }),
				h('path', { d: 'M15 14v3' }),
				h('path', { d: 'M4 20c2.5-1.5 5.5-1.5 8 0s5.5 1.5 8 0' }));
		}

		function PanelIcon() {
			return h('span', { style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'inherit' } }, h(PavilionMark, { size: 18 }));
		}

		const suggestionSlot='conversation.input.placeholder';
		function SessionSuggestion({sessionId,useSession,useInput,inputActions,t,slots}) {
			const loaded = useSession(s=>s.openState==='open' && !s.removed);
			const hasContent = useSession(s=>!s.blank);
			const busy = useSession(s=>!!(s.running || s.awaitingFirstTurn || s.pendingSubmissions.length));
			const opening = React.useRef(true);
			const previousBusy = React.useRef(null);
			React.useEffect(()=>{
				if (!loaded) return;
				if (previousBusy.current!==null && previousBusy.current!==busy) opening.current=false;
				previousBusy.current=busy;
			},[loaded,busy]);
			const empty = useInput(s => s.phase === 'plain' && !s.draft && !s.attachmentIds.length && !s.occurrences.length);
			const plain = useInput(s=>s.phase==='plain');
			const revision = useInput(s => s.draftRev);
			const initialRevision = React.useRef(null);
			const compact = !empty && plain && opening.current && (initialRevision.current===null || revision===initialRevision.current);
			const [hint,setHint] = React.useState(null);
			const [pending,setPending] = React.useState(false);
			const copy = React.useRef(null);
			const dismissed = React.useRef(null);
			const reviewPanel=React.useRef(null);
			const choicesPanel=React.useRef(null);
			const [committed,setCommitted]=React.useState(0);
			const [visible,setVisible]=React.useState(()=>!document.hidden);
			React.useEffect(()=>{
				const changed=()=>setVisible(!document.hidden);
				document.addEventListener?.('visibilitychange',changed);
				return ()=>document.removeEventListener?.('visibilitychange',changed);
			},[]);
			const manualRefresh=React.useRef(false);
			React.useEffect(()=>{
				if(!visible || !loaded || typeof EventSource==='undefined')return;
				const stream=new EventSource('/ai-team/api/session-next-input?session='+encodeURIComponent(sessionId)+'&watch=1');
				// On reconnect, also catch a turn that finished while the stream was down.
				let connected=false;
				stream.onopen=()=>{
					if(connected || !opening.current)setCommitted(n=>n+1);
					connected=true;
				};
				stream.onmessage=()=>setCommitted(n=>n+1);
				return ()=>stream.close();
			},[sessionId,loaded,visible]);
			React.useEffect(()=>{
				setHint(null);
				setPending(false);
				const historical=opening.current;
				const manual=manualRefresh.current;
				manualRefresh.current=false;
				if (!visible || !loaded || !hasContent || (!empty && !compact) || (busy && !historical && !manual)) return;
				if (initialRevision.current===null) initialRevision.current=revision;
				const controller = new AbortController();
				const span = inputActions.captureInsertion();
				setPending(true);
				let timer;
				async function load(attempt,first=true) {
					try {
						const response=await fetch('/ai-team/api/session-next-input?session='+encodeURIComponent(sessionId)+'&trigger=open'+(first?'&phase=first':'')+(first && (manual || !historical)?'&sync=1':'')+(manual?'&history=full':''),{
							headers:{accept:'application/json'},cache:'no-store',signal:controller.signal,
						});
						const value=response.ok ? await response.json() : null;
						if (controller.signal.aborted) return;
						if ((value?.text || value?.followups?.length || value?.engineering) && value.seq!==dismissed.current)
							setHint({text:value.text,seq:value.seq,revision,span,busy,review:value.review,followups:value.followups,reasons:value.reasons,
								refining:value.refining,status:value.engineering?.status});
						else if (attempt<2 && (value?.retryAfterMs || response.status>=500)) {
							timer=setTimeout(()=>load(attempt+1,first),500*(attempt+1));
							return;
						}
						else setHint(null);
						setPending(false);
						if(first && value?.refining && dismissed.current!==value.seq)void load(0,false);
					} catch {
						if (controller.signal.aborted) return;
						if (attempt<2) timer=setTimeout(()=>load(attempt+1,first),500*(attempt+1));
						else {
							if(!first)setHint(current=>current?.refining?{...current,refining:false,status:'decision-error'}:current);
							setPending(false);
						}
					}
				}
				load(0);
				return ()=>{controller.abort();clearTimeout(timer);};
			},[sessionId,loaded,hasContent,busy,empty,compact,revision,inputActions,committed,visible]);
			const shown = loaded && hasContent && (empty || compact) && hint?.busy===busy && hint.revision===revision ? hint : null;
			// The overlay owns the only request. DSH elects the inline text only for
			// editable, empty composers, and unmounts it to show its queue/lock hint.
			const nativeText=slots && !compact ? shown?.text : null;
			const [nativeCopy,setNativeCopy]=React.useState(null);
			React.useLayoutEffect(()=>{
				if (!nativeText) return;
				return slots.register({
					name:suggestionSlot,
					select:owner=>owner.sessionId===sessionId?nativeText:null,
				},({matched})=>h('span',{ref:setNativeCopy},matched));
			},[slots,sessionId,nativeText]);
			const accept = React.useCallback((text=shown?.text)=>{
				if (!shown || !text) return false;
				if (nativeText && (!nativeCopy?.isConnected || nativeCopy.textContent!==nativeText)) return false;
				const span=compact?{...shown.span,start:shown.span.end}:shown.span;
				if (!inputActions.insertText(text,span)) return false;
				dismissed.current=shown.seq;
				setHint(null);
				return true;
			},[shown,compact,inputActions,nativeText,nativeCopy]);
			React.useLayoutEffect(()=>{
				if (!shown?.text || compact) return;
				const ghost=slots?nativeCopy:copy.current;
				const card=ghost?.closest('[data-composer-card]');
				if (!card) return;
				let size;
				if (!slots) {
					const overlay=ghost.closest('[data-composer-overlay]');
					const placeholder=card.querySelector('[data-composer-placeholder]');
					if (!overlay || !placeholder) return;
					function align() {
						const from=overlay.getBoundingClientRect();
						const to=placeholder.getBoundingClientRect();
						ghost.style.inset=(to.top-from.top)+'px '+(from.right-to.right)+'px auto '+(to.left-from.left)+'px';
					}
					align();
					size=new ResizeObserver(align);
					size.observe(card);
					size.observe(placeholder);
				}
				function key(event) {
					if (event.key!=='Tab' || event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
						|| event.isComposing || !event.target.closest?.('[contenteditable="true"]')) return;
					if (accept()) {event.preventDefault();event.stopPropagation();}
				}
				card.addEventListener('keydown',key,true);
				return ()=>{size?.disconnect();card.removeEventListener('keydown',key,true);};
			},[shown,compact,accept,slots,nativeCopy]);
			if (nativeText && !nativeCopy) return null;
			if (!shown && !(loaded && hasContent && empty)) return null;
			const count=shown?.followups?.length || 0;
			const evaluating=!!shown?.refining;
			const hintKey=count?'followupAction':evaluating?'engineeringPending':shown?.status==='duplicate'?'engineeringDuplicate':
				['decision-timeout','decision-error'].includes(shown?.status)?'engineeringFailed':shown?.status?'engineeringEmpty':'followupAction';
			const review=!compact && shown?.review?.phases?.length ? shown.review : null;
			const keepFocus=e=>e.preventDefault();
			function openPanel(ref,event) {
				const node=ref.current;
				if (!node) return;
				node.showPopover({source:event.currentTarget});
				node.scrollTop=0;
				// When opened by keyboard go straight to the preferred action; when opened by mouse keep the input caret position.
				if (event.detail===0) (node.querySelector('.at-engineering-choice') ?? node.querySelector('button'))?.focus({preventScroll:true});
			}
			function panel(ref,label,icon,...children) {
				return h('section',{ref,popover:'auto',role:'dialog',className:'at-intent-review','aria-label':t(label)},
					h('header',null,h(Ico,{name:icon,size:20}),h('strong',null,t(label)),
						h('button',{type:'button','aria-label':t('close'),onClick:()=>ref.current?.hidePopover()},h(Ico,{name:'close',size:18}))),
					...children);
			}
			return h('div',{className:'at-session-ghost',role:shown?undefined:'status'},
				!slots && !compact && shown?.text?h('span',{className:'at-session-copy',ref:copy},shown.text):null,
				h('div',{className:'at-session-tools'},
					shown?.text?h('button',{type:'button',className:'at-session-accept',title:t('acceptNextInput')+' · '+shown.text,
						'aria-label':t('acceptNextInput')+' · '+shown.text,onMouseDown:keepFocus,onClick:()=>accept()},
						h('span',{'aria-hidden':true},'↳'),compact?null:h('kbd',{'aria-hidden':true},'Tab')):null,
					h('button',{type:'button',className:'at-choices',disabled:!count,title:t(hintKey),'aria-busy':evaluating,
						'aria-label':t(hintKey)+(count?' · '+count:''),'aria-haspopup':'dialog',
						onMouseDown:keepFocus,onClick:event=>openPanel(choicesPanel,event)},h(Ico,{name:'spark',size:18}),count||null),
					h('button',{type:'button',disabled:!review,title:t('humanIntentReview'),'aria-label':t('humanIntentReview'),
						'aria-haspopup':'dialog',onMouseDown:keepFocus,onClick:event=>openPanel(reviewPanel,event)},h(Ico,{name:'file',size:17})),
					h('button',{type:'button',title:t(pending?'preparingNextInput':'refreshNextInput'),'aria-busy':pending,
						'aria-label':t('refreshNextInput'),onMouseDown:keepFocus,onClick:()=>{
							dismissed.current=null;
							manualRefresh.current=true;
							setCommitted(n=>n+1);
						}},h(Ico,{name:'sync',size:16}))),
				count?panel(choicesPanel,'followupAction','spark',h('small',null,t('chooseAction')),
					...shown.followups.map((text,i)=>h('button',{key:text,type:'button',className:'at-engineering-choice',
						onMouseDown:keepFocus,onClick:()=>{if(accept(text))choicesPanel.current?.hidePopover();}},
						h('small',null,!i && count>1?t('preferredAction'):'#'+(i+1)),
						h('span',null,text),shown.reasons?.[i]?h('small',null,shown.reasons[i]):null,h(Ico,{name:'chevron',size:16})))):null,
				review?panel(reviewPanel,'humanIntentReview','file',review.objective?h('p',null,review.objective):null,
					...review.phases.map((p,i)=>h('article',{key:i},
						h('small',null,(p.extract?t('intentExtract')+' · ':'')+'#'+p.start+(p.start===p.end?'':' – #'+p.end)),
						h('div',null,p.goal),...Object.entries({constraints:'intentLimits',changes:'intentChanges',unresolved:'intentOpen'}).filter(([k])=>p[k]).map(([k,label])=>h('div',{key:k},h('strong',null,t(label)+' '),p[k])),
						p.quote?h('q',null,p.quote):null))):null);
		}

		function SessionBoardShortcut({ sessionId, useSession, t, openBoard }) {
			const running = useSession((snapshot) => snapshot.running);
			const [target, setTarget] = React.useState(null);
			React.useEffect(() => {
				if (!sessionId) return;
				const controller = new AbortController();
				fetch('/ai-team/api/session-project?session=' + encodeURIComponent(sessionId), {
					headers: { accept: 'application/json' },
					signal: controller.signal,
				})
					.then((response) => response.ok ? response.json() : null)
					.then((project) => {
						if (!controller.signal.aborted) setTarget(project?.projectId ? { ...project, sessionId } : null);
					})
					.catch((error) => {
						if (!controller.signal.aborted) console.error(PKG + ': session board lookup failed', error);
					});
				return () => controller.abort();
			}, [sessionId]);
			if (!target || target.sessionId !== sessionId) return null;
			const label = target.projectName ? tf(t, 'sessionProjectBoard', { project: target.projectName }) : t('sessionBoard');
			return h('button', {
				className: 'at-session-board',
				type: 'button',
				title: label,
				'aria-label': label,
				'data-running': running || undefined,
				onClick: () => openBoard(target.projectId),
			}, h(PavilionMark, { size: 18 }));
		}

		function apply(ctx) {
			ctx.effect(() => {
				const tag = document.createElement('style');
				tag.dataset.plugin = PKG;
				tag.textContent = CSS;
				document.head.append(tag);
				return () => tag.remove();
			}, `${PKG}: styles`);
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${PKG}: locale`);
			const t = ctx.locale.bind(NS);
			// The host switches panels by main slot key; the jump intent is consumed once when the workbench mounts.
			let boardEntry = null;
			const layout = () => ctx.get?.('layout');
			const openBoard = (projectId) => {
				const entry = { projectId };
				boardEntry = entry;
				try {
					layout().selectPanel('ai-team');
				} catch (error) {
					if (boardEntry === entry) boardEntry = null;
					console.error(PKG + ': opening session board failed', error);
				}
			};
			function TeamPanel() {
				const [entry] = React.useState(() => boardEntry);
				React.useEffect(() => {
					if (entry === boardEntry) boardEntry = null;
				}, [entry]);
				return h('div', { className: 'at-window' },
					h(Boundary, { t }, h(Workbench, { t, ctx, initialBoardProject: entry?.projectId })));
			}
			ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
				name: 'sidebar.panellist', id: 'ai-team', order: 25, label: () => ctx.locale.bind(NS)('panel'),
			}, PanelIcon));
			ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'ai-team' }, () => h(TeamPanel)));
			ctx.slots.inject('conversation.input.overlay', () => {
				const slots=ctx.slots.spec?.(suggestionSlot)?.kind==='chain'?ctx.slots:null;
				return ctx.slots.register({
					name:'conversation.input.overlay',id:'ai-team-next-input',order:10,
				}, props=>props.sessionId && h(SessionSuggestion,{...props,key:props.sessionId,t,slots}));
			});
			ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
				name: 'conversation.session.header.actions', id: 'ai-team-board', order: 25,
			}, (props) => typeof layout()?.selectPanel === 'function' && h(SessionBoardShortcut, { ...props, t, openBoard })));
		}

		return { inject: ['slots', 'locale'], apply };
	},
});
