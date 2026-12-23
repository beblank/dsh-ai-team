/**
 * Read-only people pool aggregation (11-Management view and information architecture §2): traverse each Project ledger's
 * members/tasks and group "the same person's identities across projects" into one row by name.
 * Produces no new data — input is the existing ledger projection, output is a pure view.
 *
 * Same name means same person: the default roster treats equal names as one person; custom members with equal names count as the same team identity (documented
 * in docs/11 §5). Optional `aliases` (name → personId view-layer binding, R-17) applies
 * on top of name aggregation.
 */

import { isTaskBlocked } from '../ledger/fold.js';

/** Archived history remains readable but does not join the daily people pool or batch operations. */
export function peopleProjectIsArchived(project, runtime) {
	return project?.archived === true || runtime.service?.state?.projects?.[runtime.id]?.status === 'archived';
}

const ACTIVE_TASK_STATUSES = new Set(['pending', 'in_progress', 'pending_acceptance']);

/**
 * @param {Array<{id:string,name:string,archived?:boolean}>} registryEntries
 * @param {Array<{id:string,service:{state:any}}>} runtimes
 * @param {{ aliases?: Record<string,string> }} [options]
 * @returns {Array<{name:string,role:string,projects:Array,failures:number,activeTasks:number}>}
 */
export function aggregatePeople(registryEntries, runtimes, options = {}) {
	const aliases = options.aliases ?? null;
	const people = new Map();
	// The aliases file is written manually/by older versions, so values are not necessarily strings: calling .startsWith directly makes /api/people return 500.
	const aliasOf = (name) => {
		const raw = aliases !== null && Object.prototype.hasOwnProperty.call(aliases, name) ? aliases[name] : null;
		return typeof raw === 'string' && raw !== '' ? raw : null;
	};
	const bucketOf = (name) => {
		// The alias target may be `person:<id>` (a real personId), `name:<name>`, or
		// a bare name in historical data. A bare name must normalize to `name:<name>` — otherwise "X → Baiyan"
		// makes X land on `person:Baiyan` while Baiyan itself is `name:Baiyan`, and the two rows never merge.
		const alias = aliasOf(name);
		if (alias === null) return `name:${name}`;
		if (alias.startsWith('person:') || alias.startsWith('name:')) return alias;
		return `name:${alias}`;
	};
	// The merged row must be named after the **target**. It is created from the first member in traversal order, so using
	// that member's original name would make "Baili → Baiyan" merge into one row displayed as "Baili".
	const displayNameOf = (name) => {
		const alias = aliasOf(name);
		return alias !== null && alias.startsWith('name:') ? alias.slice('name:'.length) : name;
	};
	for (const runtime of runtimes) {
		const project = registryEntries.find((entry) => entry.id === runtime.id);
		if (peopleProjectIsArchived(project, runtime)) continue;
		const projectName = project?.name ?? runtime.id;
		const state = runtime.service?.state;
		if (state === undefined || state === null) continue;
		// Active task counts for this project: accumulated by both owner/assignee responsibility slots, broken down by status
		// (R-10 member load: in progress / awaiting acceptance / blocked).
		const loadByMember = new Map();
		for (const task of Object.values(state.tasks ?? {})) {
			if (task.tombstone === true || !ACTIVE_TASK_STATUSES.has(task.status)) continue;
			const bucketKey = task.status === 'in_progress' ? 'inProgress'
				: task.status === 'pending_acceptance' ? 'pendingAcceptance'
				: 'pending';
			for (const memberId of [task.ownerId ?? task.accountableOwnerId, task.assigneeId]) {
				if (typeof memberId !== 'string' || memberId === '') continue;
				const load = loadByMember.get(memberId) ?? { activeTasks: 0, inProgress: 0, pendingAcceptance: 0, pending: 0, blocked: 0, taskIds: new Set() };
				// Legacy fields count by responsibility slot. The drill-down task list is deduplicated by in-project ID, including the same person as both owner and executor.
				if (task.id) load.taskIds.add(task.id);
				load.activeTasks += 1;
				if (bucketKey === 'inProgress') load.inProgress += 1;
				else if (bucketKey === 'pendingAcceptance') load.pendingAcceptance += 1;
				else load.pending += 1;
				if (isTaskBlocked(state, task) === true) load.blocked += 1;
				loadByMember.set(memberId, load);
			}
		}
		for (const member of Object.values(state.members ?? {})) {
			if (member.kind === 'human') continue;
			// Empty-string names do not get the ?? fallback (fold allows members with empty names; each empty name is its own row by id).
			const memberName = member.name || member.id;
			const bucket = bucketOf(memberName);
			const entry = people.get(bucket) ?? {
				name: displayNameOf(memberName),
				role: member.role ?? '',
				projects: [],
				failures: 0,
				activeTasks: 0,
			};
			if (entry.role === '' && member.role) entry.role = member.role;
			const load = loadByMember.get(member.id) ?? { activeTasks: 0, inProgress: 0, pendingAcceptance: 0, pending: 0, blocked: 0 };
			// The same person can have multiple memberIds in one project (e.g. a new session id after leaving and rejoining): merge into
			// one workload row; memberIds keeps all identity ids (the compatibility field memberId takes the first).
			const existingProjectRow = entry.projects.find((row) => row.projectId === runtime.id);
			if (existingProjectRow !== undefined) {
				for (const key of ['activeTasks', 'inProgress', 'pendingAcceptance', 'pending', 'blocked']) {
					existingProjectRow[key] = (existingProjectRow[key] ?? 0) + load[key];
				}
				existingProjectRow.status = member.status ?? existingProjectRow.status;
				existingProjectRow.sessionId = member.sessionId ?? existingProjectRow.sessionId;
				existingProjectRow.memberIds = [...new Set([...(existingProjectRow.memberIds ?? [existingProjectRow.memberId].filter(Boolean)), member.id])];
				existingProjectRow.activeTaskIds = [...new Set([...existingProjectRow.activeTaskIds, ...(load.taskIds ?? [])])];
				entry.failures += member.lastFailure !== undefined && member.lastFailure !== null ? 1 : 0;
				entry.activeTasks += load.activeTasks;
				people.set(bucket, entry);
				continue;
			}
			entry.projects.push({
				projectId: runtime.id,
				projectName,
				status: member.status ?? 'idle',
				sessionId: member.sessionId ?? null,
				memberIds: [member.id],
				talentPool: member.talentPool === true,
				attempts: member.attempts ?? 0,
				lastFailure: member.lastFailure ?? null,
				activeTaskIds: [...(load.taskIds ?? [])],
				activeTasks: load.activeTasks,
				inProgress: load.inProgress,
				pendingAcceptance: load.pendingAcceptance,
				pending: load.pending,
				blocked: load.blocked,
			});
			if (member.lastFailure !== undefined && member.lastFailure !== null) entry.failures += 1;
			entry.activeTasks += load.activeTasks;
			people.set(bucket, entry);
		}
	}
	return [...people.values()].sort((left, right) => left.name.localeCompare(right.name));
}
// Semantic note: failures counts "projects still carrying lastFailure" — member/recovered
// does not clear lastFailure (the latest failure is kept for display), so recovered members still count; this is a display
// definition, not a liveness check (liveness is decided by status).
