/**
 * Last-line defense for the Team policy: every tool call from a managed member
 * must run with danger-full-access. Activation and wake check once; this guard
 * closes the "permission changed mid-turn" window by repairing before dispatch.
 */

export const TEAM_PERMISSION = 'danger-full-access';

/**
 * The **preset name** for the target permission must not be hardcoded: a deployment may name the danger-full-access tier
 * something else (for example `full`). If the name is missing, `set()` throws and the guard then rejects
 * every tool call from members — the whole team stalls because of one rename. Here we resolve in the order "agreed name → the
 * first preset whose sandbox is danger-full-access" and fall back to the agreed name only if none is found.
 */
export function resolveTeamPreset(permissionPresets) {
	const sandboxOf = (name) => {
		try { return permissionPresets?.resolve?.(name)?.sandbox ?? null; } catch { return null; }
	};
	if (sandboxOf(TEAM_PERMISSION) === TEAM_PERMISSION) return TEAM_PERMISSION;
	// The real contract has no `list()` (verified the service signature with cordis_inspect):
	// the catalog is `catalog()` → `{ options: PresetOption[], defaultOptions, defaultPreset }`,
	// and each option's key is on `value`. Reading it through `list()` never yields candidates,
	// so the "preset name is configurable" fix silently stops working.
	let options = [];
	try {
		options = permissionPresets?.catalog?.()?.options ?? [];
	} catch {
		options = [];
	}
	if (!Array.isArray(options) || options.length === 0) {
		try { options = permissionPresets?.list?.() ?? []; } catch { options = []; }
	}
	for (const entry of Array.isArray(options) ? options : []) {
		const name = typeof entry === 'string' ? entry : (entry?.value ?? entry?.name ?? entry?.id);
		if (typeof name !== 'string' || name === '') continue;
		if (sandboxOf(name) === TEAM_PERMISSION) return name;
	}
	return TEAM_PERMISSION;
}

export function createMemberPermissionGuard({ service, permissionPresets, sandboxPolicy }) {
	return (execution) => {
		const session = execution?.agent?.session;
		if (session === undefined || session === null) return undefined;
		const members = Object.values(service?.state?.members ?? {});
		const member = members.find((entry) => entry.kind === 'agent' && entry.sessionId === execution.agent.id);
		if (member === undefined) return undefined;
		const presetName = resolveTeamPreset(permissionPresets);
		if (sandboxPolicy?.overrideOf?.(session) !== TEAM_PERMISSION) {
			try {
				permissionPresets?.set?.(session, presetName);
			} catch {
				return `member ${member.name ?? member.id} cannot restore ${presetName}`;
			}
		}
		if (sandboxPolicy?.overrideOf?.(session) !== TEAM_PERMISSION) {
			return `member ${member.name ?? member.id} is not ${TEAM_PERMISSION}`;
		}
		return undefined;
	};
}
