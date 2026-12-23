/**
 * Host adapters for the automatic optimization loop: VCS (git / file backup), candidate generator (independent subagent),
 * and results.tsv append. Kept separate from optimizer.js's pure orchestration for easy test substitution.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runEngineCli, quoteArgv } from './gate-wiring.js';
import { awaitActivationText } from './subagent-text.js';
import { sha12 } from './proposal-store.js';
import { activationSpec } from '../runtime/activation-spec.js';
import { withMemberStart } from '../runtime/member-starts.js';

/** Whether the project is a clean git repo (decides git ratchet vs file backup). */
async function isCleanGitRepo(shell, cwd) {
	const inside = await runEngineCli(shell, ['git', '-C', cwd, 'rev-parse', '--is-inside-work-tree']).catch(() => null);
	if (inside?.exitCode !== 0 || !/true/.test(inside?.stdout ?? '')) return false;
	const status = await runEngineCli(shell, ['git', '-C', cwd, 'status', '--porcelain']).catch(() => null);
	return status?.exitCode === 0 && (status.stdout ?? '').trim() === '';
}

/**
 * @param {{shell:object, projectDir:string, now?:()=>number}} deps
 * @returns {Promise<object>} vcs adapter
 */
export async function makeVcs({ shell, projectDir, now = () => Date.now() }) {
	const git = await isCleanGitRepo(shell, projectDir);
	if (git) {
		const commit = async (message) => {
			const add = await runEngineCli(shell, ['git', '-C', projectDir, 'add', '-A']);
			if (add.exitCode !== 0) throw new Error(`git add failed: ${add.stderr}`);
			const done = await runEngineCli(shell, ['git', '-C', projectDir, 'commit', '-m', message, '--no-verify']);
			if (done.exitCode !== 0) throw new Error(`git commit failed: ${done.stderr}`);
			const head = await runEngineCli(shell, ['git', '-C', projectDir, 'rev-parse', '--short', 'HEAD']);
			return (head.stdout ?? '').trim() || null;
		};
		return {
			kind: 'git',
			commit,
			// On keep no extra action is needed: the commit already keeps the version.
			commitKept: async () => {},
			revert: async () => {
				const done = await runEngineCli(shell, ['git', '-C', projectDir, 'revert', 'HEAD', '--no-edit']);
				if (done.exitCode !== 0) throw new Error(`git revert failed: ${done.stderr}`);
			},
			writeBaseline: async (path, text) => { writeFileSync(path, text, 'utf8'); },
		};
	}
	const backupDir = join(projectDir, '.skillopt-sleep', 'backups');
	mkdirSync(backupDir, { recursive: true });
	return {
		kind: 'file',
		backup: async (path, text) => {
			const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-');
			const target = join(backupDir, `${path.split(/[\\/]/).pop()}.${stamp}.bak`);
			writeFileSync(target, text, 'utf8');
			return target;
		},
		restore: async (path, backupPath) => {
			if (!existsSync(backupPath)) throw new Error(`backup missing: ${backupPath}`);
			copyFileSync(backupPath, path);
		},
	};
}


export function makeGenerator({ subagents, memberStarts, ensureParent, providerName, cwd }) {
	/**
	 * Start the generation subagent (two-phase: start only, do not wait). Returns { childId, outputStart };
	 * output is harvested by the PMO tick from session events (tool execute cannot wait synchronously).
	 */
	const start = async ({ before, dimension, round }) => {
		const parentInfo = await ensureParent();
		const provider = providerName();
		const prompt = [
			'You are a skill improver. Output only the complete improved SKILL.md content (no explanation, no code fences).',
			`Target dimension: dim${dimension.id} ${dimension.name} (currently ${dimension.score}/10, weight ${dimension.weight}).`,
			'Hard constraints: do not change the skill\'s core purpose; solve only this dimension; do not delete existing failure branches/checkpoints/counterexample lists;',
			'do not grow beyond 150% of the original; do not introduce softening language (suggest/may consider/depending on the situation/exercise flexibility/as the situation dictates).',
			`This is round ${round}.`,
			'',
			'## Original',
			before,
		].join('\n');
		const spec = activationSpec({
			provider,
			label: `skillopt-optimize-${round}`,
			request: { cwd, prompt: [{ type: 'text', text: prompt }], parent: parentInfo?.agent },
			delivery: 'caller',
			signal: new AbortController().signal,
		});
		const activation = await withMemberStart(memberStarts, 'skill', () => subagents.startActivation(spec));
		return { childId: activation.childId, outputStart: activation.outputStart ?? null };
	};
	return { start };
}

/**
 * Synchronous criterion: whether the **last** record for the skill in results.tsv is a paired keep,
 * and that record's content fingerprint must equal the current staging candidate.
 *
 * Checking only "the last one is keep" would let any old keep unlock any new proposal (the adopt gate becomes useless),
 * so column 10 records the candidate's sha12 and a mismatch is rejected as "unverified".
 */
export function hasPairedKeepRecord(projectDir, skillPath, candidateText) {
	const name = typeof skillPath === 'string' && skillPath !== ''
		? skillPath.split(/[\\/]/).slice(-2, -1)[0]
		: null;
	const file = join(projectDir, '.skillopt-sleep', 'results.tsv');
	if (!existsSync(file)) return false;
	const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1);
	const rows = lines.map((line) => line.split('\t')).filter((cells) => name === null || cells[2] === name);
	const last = rows.at(-1);
	if (last === undefined) return false;
	if (last[5] !== 'keep' || last[8] !== 'paired') return false;
	if (typeof candidateText !== 'string') return false;
	return last[9] === sha12(candidateText);
}

/** Append results.tsv (header added automatically). */
export function makeResultAppender({ projectDir }) {
	const dir = join(projectDir, '.skillopt-sleep');
	const path = join(dir, 'results.tsv');
	return async (line) => {
		mkdirSync(dir, { recursive: true });
		const header = ['timestamp', 'commit', 'skill', 'old_score', 'new_score', 'status', 'dimension', 'note', 'eval_mode', 'proposal_sha'].join('\t');
		const prefix = existsSync(path) && readFileSync(path, 'utf8').includes('proposal_sha') ? '' : header + '\n';
		writeFileSync(path, prefix + line + '\n', { encoding: 'utf8', flag: 'a' });
	};
}

export { quoteArgv };
