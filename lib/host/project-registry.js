/** Lightweight Project index. The ledger remains the source of truth for Project state. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_PROJECT_ID } from './project-runtime.js';
import { reportFail } from '../diaglog.js';

export class ProjectRegistry {
	constructor({ rootDir, projects, activeProjectId }) {
		this.rootDir = rootDir;
		this.projects = Array.isArray(projects) ? projects : [];
		this.activeProjectId = activeProjectId ?? DEFAULT_PROJECT_ID;
	}

	static load(rootDir, options = {}) {
		// A fresh install gets one default project; it must have a workspace directory, otherwise member sessions' cwd can only fall into
		// the plugin data directory (workspace attach is rejected and members work in the wrong directory).
		const defaultWorkspacePath = typeof options.defaultWorkspacePath === 'string' ? options.defaultWorkspacePath : '';
		mkdirSync(rootDir, { recursive: true });
		const file = join(rootDir, 'projects.json');
		let parsed;
		try {
			parsed = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
		} catch (error) {
			// A corrupt index must not silently vanish the user's project list:
			// keep the broken file for forensics, then fall back to the default.
			const kept = `${file}.corrupt-${Date.now()}`;
			try { renameSync(file, kept); } catch { /* rename is best-effort */ }
			reportFail('registry.corrupt.fail', { kept }, `[ai-team] projects.json was unreadable (${error?.message ?? error}); kept as ${kept}`);
			parsed = null;
		}
		// Seed the default project only when **there are no projects** (the first-run entry). Previously it was added whenever
		// `prj_main` was missing: deleting it silently resurrected it, so it could not really be deleted.
		const projects = Array.isArray(parsed?.projects) && parsed.projects.length > 0
			? parsed.projects.filter((project) => typeof project?.id === 'string' && project.id !== '')
			: [];
		if (projects.length === 0) projects.push({ id: DEFAULT_PROJECT_ID, name: 'My Project', createdAt: 0 });
		const active = projects.some((project) => project.id === parsed?.activeProjectId)
			? parsed.activeProjectId
			: projects[0].id;
		const registry = new ProjectRegistry({ rootDir, projects, activeProjectId: active });
		if (!existsSync(file)) registry.save();
		return registry;
	}

	get activeProject() {
		return this.projects.find((project) => project.id === this.activeProjectId) ?? this.projects[0];
	}

	list() {
		return this.projects.map(({ creationReceipt, ...project }) => ({ ...project, active: project.id === this.activeProjectId }));
	}

	findCreation(key) {
		return this.projects.find((project) => project.creationReceipt?.key === key);
	}

	/** Update a project's workspace directory (kept in sync with the ledger's project/workspace-changed). */
	setWorkspace(id, workspacePath) {
		const project = this.projects.find((entry) => entry.id === id);
		if (project === undefined) return false;
		const next = typeof workspacePath === 'string' ? workspacePath : '';
		if ((project.workspacePath ?? '') === next) return false;
		project.workspacePath = next;
		this.save();
		return true;
	}
	add({ id, name, createdAt, goal, workspacePath, creationReceipt }) {
		if (typeof id !== 'string' || id === '') throw new Error('project id is required');
		if (!this.projects.some((project) => project.id === id)) {
			this.projects.push({ id, name: name ?? id, goal: goal ?? '', workspacePath: workspacePath ?? '', createdAt: createdAt ?? Date.now(), ...(creationReceipt ? { creationReceipt } : {}) });
			try {
				this.save();
			} catch (error) {
				this.projects.pop();
				throw error;
			}
		}
		return this.projects.find((project) => project.id === id);
	}

	setActive(id) {
		const project = this.projects.find((entry) => entry.id === id);
		if (project === undefined) throw new Error(`unknown project: ${id}`);
		// An archived project must not become active: bootstrap treats the registry's active project as the "default project",
		// and pointing it at an archived/project without a ledger makes the workbench unreachable.
		if (project.archived === true) throw new Error(`project ${id} is archived`);
		this.activeProjectId = id;
		this.save();
	}

	/** Mirror a Project's archive flag into the global index (ledger stays the source of truth). */
	setArchived(id, archived) {
		const project = this.projects.find((entry) => entry.id === id);
		if (project === undefined) throw new Error(`unknown project: ${id}`);
		project.archived = archived === true;
		if (archived === true && this.activeProjectId === id) {
			const fallback = this.projects.find((entry) => entry.id !== id && entry.archived !== true);
			if (fallback !== undefined) this.activeProjectId = fallback.id;
		}
		this.save();
		return project;
	}

	save() {
		const file = join(this.rootDir, 'projects.json');
		const temp = `${file}.tmp`;
		writeFileSync(temp, JSON.stringify({
			activeProjectId: this.activeProjectId,
			projects: this.projects,
		}, null, 2), 'utf8');
		renameSync(temp, file);
	}
}
