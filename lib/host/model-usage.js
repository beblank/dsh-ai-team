import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Direct LLM streams do not create DSH Agent steps. Keep their usage separate
// from the delivery totals. Never persist prompts, model output or credentials.
const DAY = 86400000;
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;

export function createModelUsage({ directory, log, now = Date.now }) {
	async function access(fn) {
		let db;
		try {
			const { DatabaseSync } = await import('node:sqlite');
			mkdirSync(directory, { recursive: true });
			db = new DatabaseSync(join(directory, 'model-usage.sqlite'));
			db.exec(`PRAGMA busy_timeout=1000;
				CREATE TABLE IF NOT EXISTS calls (
					id INTEGER PRIMARY KEY, at INTEGER, source TEXT, stage TEXT, provider TEXT, model TEXT,
					session TEXT, project TEXT, task TEXT, status TEXT, ms INTEGER, total INTEGER,
					input INTEGER, output INTEGER, cacheRead INTEGER, cacheWrite INTEGER
				);
				CREATE INDEX IF NOT EXISTS calls_at ON calls(at)`);
			return fn(db);
		} catch (error) {
			log?.({ ev: 'usage.store.fail', code: error.code });
			return null;
		} finally { db?.close(); }
	}

	function meter(llm, { source, sessionId, projectId, taskId }) {
		if (!llm?.stream) return llm;
		return {
			resolveModelInfo: llm.resolveModelInfo?.bind(llm),
			async *stream(request, stage = source) {
				const at = now();
				const id = await access(db => {
					db.prepare('DELETE FROM calls WHERE at < ?').run(at - 30 * DAY);
					return db.prepare(`INSERT INTO calls(at,source,stage,provider,model,session,project,task,status)
						VALUES (?,?,?,?,?,?,?,?,'pending')`).run(at, source, stage, request.provider, request.model,
						sessionId ?? null, projectId ?? null, taskId ?? null).lastInsertRowid;
				});
				// Optional requests must leave a durable receipt before touching the provider.
				if (id == null) throw new Error('Cannot record plugin model usage');
				let usage, status = 'incomplete';
				try {
					for await (const chunk of llm.stream(request)) {
						if (chunk.usage) usage = chunk.usage;
						if (chunk.type === 'finish') status = chunk.reason?.kind ?? 'finish';
						yield chunk;
					}
				} catch (error) {
					status = 'error';
					throw error;
				} finally {
					if (request.signal?.aborted && status !== 'stop') status = 'aborted';
					const ms = now() - at;
					// Some adapters supply an all-zero placeholder for streams without usage.
					if (usage?.totalTokens === 0 && !usage.inputTokens && !usage.outputTokens &&
						!usage.cacheReadTokens && !usage.cacheWriteTokens) usage = undefined;
					const input = count(usage?.inputTokens), output = count(usage?.outputTokens);
					const read = count(usage?.cacheReadTokens), write = count(usage?.cacheWriteTokens);
					// DSH omits the aggregate when unavailable or inconsistent. Input alone excludes cache.
					const total = count(usage?.totalTokens);
					await access(db => db.prepare(`UPDATE calls SET status=?,ms=?,total=?,input=?,output=?,
						cacheRead=?,cacheWrite=? WHERE id=?`).run(status, ms, total, input, output, read, write, id));
					log?.({ ev: 'usage.direct', id, source, stage, ms, total, status });
				}
			},
		};
	}

	// Separate from project totals: ordinary sessions have no project binding.
	function report() {
		const since = now() - 7 * DAY;
		return access(db => ({
			since,
			groups: db.prepare(`SELECT source, COUNT(*) AS calls, SUM(total) AS tokens, COUNT(*)-COUNT(total) AS missing
				FROM calls WHERE at>=? GROUP BY source ORDER BY calls DESC`).all(since),
			recent: db.prepare('SELECT * FROM calls WHERE at>=? ORDER BY id DESC LIMIT 100').all(since),
		}));
	}
	return { meter, report };
}
