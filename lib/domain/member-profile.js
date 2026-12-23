/** Member profile semantics shared by the ledger, service, Waker and UI. */

const QA_PATTERN = /(^|[^a-z])(qa|quality|test|verification)([^a-z]|$)/i;
const REVIEW_PATTERN = /review/i;

export function isQaMember(member) {
	// Members with duty qa in the team (fact-checking, peer review) are also reviewers: checking only role names would miss them,
	// and acceptance reminders would go to the lead instead.
	if (member?.duty === 'qa') return true;
	return typeof member?.role === 'string' && QA_PATTERN.test(member.role);
}

export function isReviewerMember(member) {
	return isQaMember(member) || (typeof member?.role === 'string' && REVIEW_PATTERN.test(member.role));
}

/**
 * Maximum length of a member's working personality (characters).
 *
 * Real il2c ledger: evolve only grew after retrospection — Xuance went from 58 to 2386 characters, Moyuan 41 → 1604, Review Officer 1601,
 * entries piled up single-card lessons and wait rules like "no writes while waiting for votes" and "freeze the tree while awaiting review", all injected on every activation.
 * A personality is "ways of working that apply to most tasks", not an incident log.
 */
export const PERSONALITY_LIMIT = 600;

/**
 * The single validation before evolve / distill writes: trim, non-empty, within the limit.
 * @returns {{ ok: true, personality: string } | { ok: false, reason: string }}
 */
export function checkPersonality(value) {
	const personality = typeof value === 'string' ? value.trim() : '';
	if (personality === '') return { ok: false, reason: 'personality is required' };
	if (personality.length > PERSONALITY_LIMIT) {
		return {
			ok: false,
			reason: `personality is ${personality.length} characters; the limit is ${PERSONALITY_LIMIT}. Rewrite the whole personality instead of appending: merge overlapping items, keep only ways of working that apply to most future tasks, drop single-task lessons and waiting/freeze rules, write in plain English.`,
		};
	}
	return { ok: true, personality };
}

/** Prompt prefix that makes a member's name/role/personality effective on wake. */
export function memberIdentity(member) {
	if (member === undefined || member === null) return '';
	const parts = [`You are ${member.name ?? member.id} (${member.role || 'Team member'}).`];
	if (typeof member.personality === 'string' && member.personality.trim() !== '') {
		parts.push(`Your personality and ways of working: ${member.personality.trim()}`);
	}
	if (Array.isArray(member.skills) && member.skills.length > 0) {
		parts.push(`Your skills: ${member.skills.join(', ')}`);
	}
	if (Array.isArray(member.notes) && member.notes.length > 0) {
		parts.push(`Your recent notes: ${member.notes.slice(-5).join('; ')}`);
	}
	if (isQaMember(member)) parts.push('You hold QA duty: independently rerun gates and check evidence first, then decide whether to accept.');
	return parts.join('\n');
}

/** Unfinished work a leaving member leaves behind. */
export function unfinishedTasksFor(state, memberId) {
	return Object.values(state.tasks ?? {}).filter((task) => {
		if (task.tombstone === true || ['done', 'cancelled', 'deleted'].includes(task.status)) return false;
		return task.ownerId === memberId || task.assigneeId === memberId;
	});
}

/**
 * Pick an Agent eligible to review this task: not the assignee, never claimed,
 * active, QA first, then any reviewer-role member, then any other Agent.
 *
 * The rule itself lives in `policy.js` (single implementation for ledger,
 * views and Waker); this re-export keeps the historical import path stable.
 */
export { eligibleReviewers } from './policy.js';
