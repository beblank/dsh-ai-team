/**
 * One Project runtime: its own ledger, TeamService and optional SSE/waker hooks.
 *
 * A Project is the isolation boundary required by the ledger writer: every
 * ledger event must carry exactly this Project's id. ProjectRuntime wraps the
 * default Project first, so multiple runtimes can be mounted later without
 * changing the single-project behaviour.
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { FOLD_STATE_VERSION, GOAL_PLAN_EVENT } from '../ledger/fold.js';
import { openLedger } from '../ledger/writer.js';
import { seedDefaultRoster } from './default-roster.js';
import { TeamService } from './service.js';

export const DEFAULT_PROJECT_ID = 'prj_main';
export const HUMAN_ID = 'mem_human';

export class ProjectRuntime {
	constructor({ id, rootDir, dir, ledger, service }) {
		this.id = id;
		this.rootDir = rootDir;
		this.dir = dir;
		this.ledger = ledger;
		this.service = service;
	}

	static async open({ rootDir, persistence, projectId = DEFAULT_PROJECT_ID, now = undefined, seed = true, projectName = 'My Project', projectGoal = 'Hand work to the team', workspacePath = '', diag = null, pmoMaxRounds = undefined, teamPreset = null, resumeInitialRoster = false, blueprint = null, pmoAuto = true }) {
		const dir = join(rootDir, 'projects', projectId);
		mkdirSync(dir, { recursive: true });
		const ledger = openLedger({
			dir,
			projectId,
			fsync: true,
			// Checkpoint wiring: boot resumes the tail from the projection floor and skips a full fold; every 500
			// appends and before close it flushes to disk, bounding the crash window (the ledger itself is unaffected).
			checkpoint: { stateVersion: FOLD_STATE_VERSION, saveEvery: 500 },
		});
		const service = new TeamService({ ledger, now, diag, pmoMaxRounds, persistence });
		const runtime = new ProjectRuntime({ id: projectId, rootDir, dir, ledger, service });

		const recovery = ledger.recovery;
		if (recovery !== null && recovery !== undefined) {
			diag?.append({
				ev: 'ledger.checkpoint',
				projectId,
				source: recovery.source,
				fromSeq: recovery.fromSeq,
				errors: recovery.errors?.length ?? 0,
				saved: recovery.saved ?? null,
			});
		}

		const repairs = ledger.opened?.repairs ?? (ledger.opened?.repair ? [ledger.opened.repair] : []);
		if (repairs.length > 0) {
			diag?.append({ ev: 'ledger.repair', projectId, repairs });
			await ledger.append({
				type: 'ledger/repaired',
				payload: { repairs },
				actor: { kind: 'system' },
				projectId,
			});
		}
		diag?.append({
			ev: 'ledger.open',
			projectId,
			events: ledger.headSeq,
			head: ledger.head.seq,
			segments: ledger.opened?.segments ?? null,
		});

		if (seed) {
			try {
				const state = service.state;
				if (state.members?.[HUMAN_ID] === undefined) {
					await service.dispatch({
						type: 'member.add',
						actor: { kind: 'human', memberId: HUMAN_ID },
						projectId,
						payload: { id: HUMAN_ID, name: 'You', kind: 'human', role: 'Human' },
					});
				}
				if (state.projects?.[projectId] === undefined) {
					await service.dispatch({
						type: 'project.create',
						actor: { kind: 'human', memberId: HUMAN_ID },
						projectId,
						// Seeding is an internal path: it may first create a default project with a "workspace to be set", then
						// update it with project.workspace.update after the user chooses a directory in the first-run guide.
						payload: { id: projectId, name: projectName, goal: projectGoal, workspacePath, seed: true, blueprint, pmoAuto },
					});
				}
				await seedDefaultRoster(service, projectId, { humanId: HUMAN_ID, resumeInitialRoster, ...(teamPreset ? { preset: teamPreset } : {}) });
				await service.backfillHumanMentions(state.projects?.[projectId]?.workspacePath ?? '');
			} catch (error) {
				runtime.close();
				throw error;
			}
		}
		return runtime;
	}

	firstTaskEvent() {
		return this.ledger.events.find(({ type, correlationId }) => (type === 'task/created' || type === GOAL_PLAN_EVENT) && correlationId === this.id);
	}

	async seedFirstTask(goals) {
		// When project registration fails, keep the tasks from this confirmation that are already on disk.
		const existing = this.firstTaskEvent();
		if (existing) return existing;
		await this.service.dispatch({
			type: 'project.plan', actor: { kind: 'human', memberId: HUMAN_ID },
			projectId: this.id, correlationId: this.id, payload: { goals },
		});
		return this.firstTaskEvent();
	}

	close() {
		try {
			this.ledger?.close?.();
		} catch {
			/* already closed */
		}
	}
}
