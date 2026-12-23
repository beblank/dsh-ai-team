/**
 * The initial Wenyuan Pavilion roster. These are real Members in the Project ledger, not
 * UI placeholders: the Human can rename/re-role/re-model them, and the Lead is
 * the default Project owner so a one-line Main-stream request can start work.
 *
 * Seeded for a new Project before it is registered. On later boots the
 * user's roster is authoritative.
 *
 * The roster itself is configuration: a team under `teams/` that picks talents from
 * `talents/`, or a user team selected by the `teamPreset` setting (lib/domain/catalog.js).
 */

import { DEFAULT_TEAM, loadCatalog, resolveTeam } from '../domain/catalog.js';
import { blueprintMemberFields } from '../domain/team-blueprint.js';

/** Names shipped by 0.3.9 and earlier; only these exact pins are migrated. */
const LEGACY_DEFAULT_NAMES = Object.freeze({
	mem_lead: '\u6c88\u821f',
	mem_maker: '\u6797\u5c9a',
	mem_check: '\u987e\u6e05',
});

/** Members remember source team, talent (with version), duty, and skills: activation uses them to load role procedures and skills (lib/runtime/skill-loader.js). */
function teamFields(preset, member) {
	return {
		team: preset.id,
		talent: member.talent.id,
		talentVersion: member.talent.version,
		...(member.duty ? { duty: member.duty } : {}),
		...(member.skills?.length > 0 ? { skills: member.skills } : {}),
		...(member.avatar ? { avatar: member.avatar } : {}),
	};
}

function agentMembers(service) {
	return Object.values(service.state.members ?? {}).filter((member) => member.kind === 'agent');
}

async function upgradeLegacyDefaultNames(service, projectId, humanId, roster) {
	const renamed = [];
	for (const [memberId, legacyName] of Object.entries(LEGACY_DEFAULT_NAMES)) {
		const member = service.state.members?.[memberId];
		if (member === undefined || member.kind !== 'agent' || member.name !== legacyName) continue;
		const next = roster.find((entry) => entry.id === memberId);
		if (next === undefined) continue;
		await service.dispatch({
			type: 'member.profile.update',
			actor: { kind: 'human', memberId: humanId },
			projectId,
			payload: { memberId, name: next.name, reason: 'rename legacy default roster' },
		});
		renamed.push(memberId);
	}
	return renamed;
}

/**
 * Add the team's roster to an empty Project and make its lead the owner.
 * On an existing roster, exact legacy default names are upgraded and, for the bundled team, any
 * still-missing core-role member (UX/business) is appended; custom names, custom
 * roles and the user's own roster are never touched or duplicated.
 * @returns {Promise<{seeded: boolean, members: string[], renamed: string[]}>}
 */
export async function seedDefaultRoster(service, projectId, { humanId = 'mem_human', preset = resolveTeam(loadCatalog()), resumeInitialRoster = false } = {}) {
	const blueprint = service.state.projects?.[projectId]?.blueprint;
	if (blueprint) {
		const actor = { kind: 'human', memberId: humanId };
		const members = [];
		for (const role of blueprint.roles.filter((entry) => entry.v1)) {
			if (service.state.members?.[role.id]) continue;
			await service.dispatch({ type: 'member.add', actor, projectId, seedBlueprint: true,
				payload: blueprintMemberFields(role) });
			members.push(role.id);
		}
		const lead = blueprint.roles.find((role) => role.duty === 'lead');
		if (service.state.projects[projectId].ownerMemberId !== lead.id) {
			await service.dispatch({ type: 'project.owner.update', actor, projectId, seedBlueprint: true,
				payload: { ownerMemberId: lead.id, reason: 'seed blueprint roster' } });
		}
		return { seeded: members.length > 0, members, renamed: [] };
	}
	const { team } = preset;
	const roster = team.members;
	// A new unregistered project may fail midway through seeding; fill the gaps from the same confirmed roster.
	if (!resumeInitialRoster && agentMembers(service).length > 0) {
		const renamed = await upgradeLegacyDefaultNames(service, projectId, humanId, roster);
		// Filling missing roles is only a migration to add UX/business to older projects: do it only for the **built-in default team**, and only for projects already composed of that team
		// (older members with no recorded team, or members recorded as default). Since 0.4.124 there is more than one built-in team (science, game...),
		// so checking only source === 'bundled' would, after switching the configured team, stuff that team's roles into every existing project on restart.
		// User teams and other built-in teams are only for new projects and never change existing projects.
		// The default team synced from the online catalog is the same team as the built-in one (since 0.4.130) and is filled the same way; only a user-created team with the same name is excluded.
		if (preset.source === 'user' || preset.id !== DEFAULT_TEAM) return { seeded: false, members: [], renamed };
		if (agentMembers(service).some((member) => typeof member.team === 'string' && member.team !== DEFAULT_TEAM)) return { seeded: false, members: [], renamed };
		const added = [];
		const existingRoles = new Set(agentMembers(service).map((member) => member.role));
		const existingIds = new Set(Object.keys(service.state.members ?? {}));
		for (const member of roster) {
			if (existingIds.has(member.id)) continue;
			if (existingRoles.has(member.role)) continue;
			await service.dispatch({
				type: 'member.add',
				actor: { kind: 'human', memberId: humanId },
				projectId,
				payload: {
					id: member.id,
					name: member.name,
					role: member.role,
					personality: member.personality,
					...teamFields(preset, member),
					kind: 'agent',
					status: 'idle',
				},
			});
			existingIds.add(member.id);
			existingRoles.add(member.role);
			added.push(member.id);
		}
		return { seeded: false, members: added, renamed };
	}
	const added = [];
	for (const member of roster) {
		if (resumeInitialRoster && service.state.members?.[member.id]?.kind === 'agent') continue;
		await service.dispatch({
			type: 'member.add',
			actor: { kind: 'human', memberId: humanId },
			projectId,
			payload: {
				id: member.id,
				name: member.name,
				role: member.role,
				personality: member.personality,
				...teamFields(preset, member),
				kind: 'agent',
				status: 'idle',
			},
		});
		added.push(member.id);
	}
	const project = service.state.projects?.[projectId];
	const owner = project?.ownerMemberId ?? project?.ownerId;
	if (owner === humanId || owner === undefined || owner === null) {
		await service.dispatch({
			type: 'project.owner.update',
			actor: { kind: 'human', memberId: humanId },
			projectId,
			payload: { ownerMemberId: team.lead, reason: 'seed default roster' },
		});
	}
	return { seeded: added.length > 0, members: added, renamed: [] };
}
