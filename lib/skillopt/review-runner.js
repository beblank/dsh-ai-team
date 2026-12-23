/**
 * Review execution: deliver A/B blind reviews to the **dedicated reviewer member** and collect votes from replies in the review card's thread.
 *
 * Channel rationale: `member.message` (Human→member) writes to the ledger and triggers the waker to wake the member,
 * an existing, long-running plugin channel (thousands of wake.delivered). The reviewer is asked to
 * send one JSON line to the review card with the team tool in its reply; the plugin reads `state.threads[taskId]`
 * entries to get the verdict, **without relying on one-shot subagent output**.
 */
import { REVIEWER_NAME, REVIEWER_ROLE, buildReviewRequest, decideReviewVotes, reviewVoteCount } from './reviewer.js';
import { parseJudgeOutput } from './judge.js';

const REVIEW_TASK_PREFIX = 'skillopt-review';

/** Find/create the dedicated reviewer member in the project. Returns the member projection. */
export async function ensureReviewer({ service, projectRuntime, actor }) {
	const members = Object.values(service.state.members ?? {});
	const existing = members.find((member) => member.kind === 'agent' && (member.role === REVIEWER_ROLE || member.name === REVIEWER_NAME));
	if (existing !== undefined) return existing;
	const created = await service.addMember(
		{ actor, projectId: projectRuntime.id },
		{
			name: REVIEWER_NAME,
			kind: 'agent',
			role: REVIEWER_ROLE,
			personality: 'You only do independent blind review: compare two versions by the Darwin 9-dimension rubric and output one JSON verdict line; take no tasks and change no files.',
			status: 'idle',
		},
	);
	return created?.member ?? service.state.members?.[created?.member?.id ?? ''];
}

/** Create the review card (task) and deliver N blind-review requests to the reviewer member. */
export async function startReview({ service, projectRuntime, job, actor, votes, onCard = null }) {
	const reviewer = await ensureReviewer({ service, projectRuntime, actor });
	if (reviewer === undefined || reviewer === null) throw new Error('reviewer member unavailable');
	const count = reviewVoteCount(votes ?? 3);
	const taskTitle = `${REVIEW_TASK_PREFIX} ${job.id}`;
	const created = await service.dispatch({
		type: 'task.create',
		payload: {
			title: taskTitle,
			description: `Darwin paired review for ${job.skillName ?? job.skillPath} (job ${job.id})`,
			ownerId: reviewer.id,
			// Review card acceptance criterion: one JSON verdict line (better/margin/reason).
			resultDefinition: 'Reply with one JSON line (better=A|B|tie, margin=clear|slight, reason=one-sentence justification) and modify no files.',
			kind: 'review',
		},
		actor,
		projectId: projectRuntime.id,
	});
	const reviewTaskId = created?.task?.id ?? created?.id ?? null;
	if (typeof reviewTaskId !== 'string') throw new Error('review card creation failed');
	// Hand the card id back to the caller to persist as soon as the card is created: if the process crashes while delivering review requests,
	// the caller already has the card id, so the later timeout terminal state can close it out instead of leaving an orphan card.
	if (typeof onCard === 'function') await onCard(reviewTaskId);
	const orders = [];
	for (let index = 0; index < count; index++) {
		const order = Math.random() < 0.5 ? 'ab' : 'ba';
		// Each vote carries an independent orderId: delivery order is unrelated to reply order, and only the id maps a vote back to
		// its A/B order; otherwise one out-of-order/duplicate reply shifts every vote and can even flip keep/revert.
		const orderId = `v${index + 1}`;
		const body = buildReviewRequest({ before: job.before, after: job.candidate, order, jobId: job.id, taskId: reviewTaskId, baseSeq: 0, orderId });
		await service.dispatch({
			type: 'member.message',
			payload: { memberId: reviewer.id, body },
			actor,
			projectId: projectRuntime.id,
		});
		orders.push({ orderId, order, aIsAfter: order === 'ba' });
	}
	return { reviewTaskId, reviewerId: reviewer.id, orders };
}

/** Collect votes and decide by majority. */
export function collectReview({ service, job }) {
	const thread = service.state.threads?.[job.reviewTaskId];
	const entries = Array.isArray(thread?.entries) ? thread.entries : [];
	const reviewerId = job.reviewerId;
	const orders = Array.isArray(job.reviewOrders) ? job.reviewOrders : [];
	const byOrderId = new Map(orders.filter((order) => typeof order?.orderId === 'string').map((order) => [order.orderId, order]));
	const used = new Set();
	const votes = [];
	for (const entry of entries) {
		if (votes.length >= orders.length) break;
		if (entry?.authorId !== reviewerId) continue;
		// Reuse judge's tolerant parser: a homegrown "first { to first }" regex would count template echoes
		// as votes and drop an entire vote when the body contains }.
		const parsed = parseJudgeOutput(entry.body);
		if (parsed === null || (parsed.better !== 'A' && parsed.better !== 'B' && parsed.better !== 'tie')) continue;
		let order = typeof parsed.orderId === 'string' ? byOrderId.get(parsed.orderId) : undefined;
		// Older jobs' orders have no orderId: keep the positional-alignment compatibility path, still bounded by the vote cap.
		if (order === undefined && typeof parsed.orderId !== 'string' && byOrderId.size === 0) {
			order = orders[votes.length];
		}
		if (order === undefined) continue;
		const key = order.orderId ?? `#${votes.length}`;
		if (used.has(key)) continue; // a duplicate reply for the same vote is counted once
		used.add(key);
		votes.push({
			better: parsed.better,
			margin: parsed.margin === 'clear' ? 'clear' : 'slight',
			reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 300) : '',
			aIsAfter: order?.aIsAfter === true,
		});
	}
	return { votes, decision: decideReviewVotes(votes, orders.length), expected: orders.length };
}
