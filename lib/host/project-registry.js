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
		// 初装时会给一个默认项目；它必须有工作目录，否则成员会话的 cwd 只能落到
		// 插件数据目录（workspace attach 会被拒，成员也在错误目录里干活）。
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
		// 默认项目只在**一个项目都没有**时播种（初装的第一入口）。此前只要列表里
		// 缺少 `prj_main` 就补一条：用户把它删掉后会被静默复活，等于删不掉。
		const projects = Array.isArray(parsed?.projects) && parsed.projects.length > 0
			? parsed.projects.filter((project) => typeof project?.id === 'string' && project.id !== '')
			: [];
		if (projects.length === 0) projects.push({ id: DEFAULT_PROJECT_ID, name: '我的项目', createdAt: 0 });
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

	/** 更新某个项目的工作目录（与账本的 project/workspace-changed 保持同步）。 */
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
		// 归档项目不能成为 active：registry 的 active 会被 bootstrap 当作「默认项目」，
		// 指向一个已归档/无账本的项目会让工作台直接不可达。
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
