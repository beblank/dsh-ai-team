import { isQaMember, isReviewerMember } from '../domain/member-profile.js';
import { DUTIES, procedureText } from '../domain/catalog.js';

/**
 * Role procedures are assembled by **duty**: lead/PMO gets the delivery/coordination procedure (only asks whether everything is done and hands off to the next), QA gets the verification procedure, and everyone else gets the executor procedure.
 * The procedure bodies belong to the team (`teams/<team>/skills/`, see lib/domain/catalog.js); this only decides the duty.
 *
 * Real case (2026-11-13): `ai-team-core` was rewritten in second person as "You are this session's review and navigation PMO,
 * read-only, write no code", but it was injected into **all members** — execution members received "you write no code".
 * So dispatch by member identity here; anyone without an identity (ordinary executor) gets the executor procedure.
 */

const LEAD_PATTERN = /project lead|project owner|PMO|lead|owner/i;

/** The three procedures of the built-in default team (including front-matter). */
export const CORE_SKILL_TEXT = procedureText(null, 'lead');
export const EXECUTOR_SKILL_TEXT = procedureText(null, 'executor');
export const QA_SKILL_TEXT = procedureText(null, 'qa');

export const SKILL_KINDS = DUTIES;

/**
 * Decide which role procedure to assemble for a member.
 *
 * Priority: project lead (ledger ownerMemberId) → duty stated in team config → lead/PMO in the role name
 * → QA role → executor. Identity only; never the task.
 *
 * @param {{id?: string, role?: string, duty?: string|null}|null|undefined} member
 * @param {{ownerId?: string}|null|undefined} context project lead id
 * @returns {'lead'|'qa'|'executor'}
 */
export function skillKindForMember(member, context = {}) {
	const ownerId = typeof context?.ownerId === 'string' ? context.ownerId : '';
	if (ownerId !== '' && member?.id === ownerId) return 'lead';
	if (DUTIES.includes(member?.duty)) return member.duty;
	const role = typeof member?.role === 'string' ? member.role : '';
	if (LEAD_PATTERN.test(role)) return 'lead';
	if (isQaMember(member) || isReviewerMember(member)) return 'qa';
	return 'executor';
}

/** Get the procedure body by duty (including front-matter; the caller strips it); use the team's procedures when a team is given. */
export function coreSkillTextFor(kind, preset = null) {
	return procedureText(preset, kind);
}
