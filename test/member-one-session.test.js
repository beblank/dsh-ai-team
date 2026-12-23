import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../lib/ledger/writer.js';
import { TeamService } from '../lib/host/service.js';
import { FAILURE_CATEGORY } from '../lib/runtime/failure-policy.js';

// One session per member (official contract: a resumable subagent is created only at the first startActivation; afterwards always
// subagents.sendMessage; offline recovery is cold-started by the host). When the original session cannot resume, the plugin does not create a new subagent,
// but marks the member failed and gives the Human a decision item (host.test covers the "does not create" half).

const human = { kind: 'human', memberId: 'h1' };

test('an unresumable session stops the member and asks Human; rebinding keeps the same session', async () => {
	assert.equal(FAILURE_CATEGORY.SESSION, 'session');
	const root = await mkdtemp(join(tmpdir(), 'ai-team-one-session-'));
	const ledger = openLedger({ dir: join(root, 'ledger'), projectId: 'prj_s', fsync: false });
	const service = new TeamService({ ledger });
	try {
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'h1', name: 'Human', kind: 'human' } });
		await service.dispatch({ type: 'member.add', actor: human, payload: { id: 'a1', name: 'Xuance', kind: 'agent' } });
		await service.dispatch({ type: 'project.create', actor: human, payload: { workspacePath: process.cwd(), name: 'S', ownerId: 'a1' } });
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'a1', sessionId: 's-1' } });

		const result = await service.recordMemberFailure('a1', { category: 'session', code: 'NOT_RESUMABLE', message: 'not resumable' }, 'prj_s');
		assert.equal(service.state.members.a1.status, 'failed', 'the waker stops waking it: no loop');
		assert.equal(service.state.members.a1.sessionId, 's-1', 'its one session is kept');
		assert.equal(result.inboxItem?.memberId, 'h1', 'Human gets a decision item');
		assert.equal(result.inboxItem.ref.kind, 'member_failure');
		assert.equal(result.inboxItem.ref.category, 'session');

		// The same failure does not spam decision items.
		const again = await service.recordMemberFailure('a1', { category: 'session', code: 'NOT_RESUMABLE', message: 'not resumable' }, 'prj_s');
		assert.equal(again.inboxItem, null);

		// Human chooses to reuse: rebinding the same session returns it to running without creating a new session.
		await service.dispatch({ type: 'member.bind', actor: human, payload: { memberId: 'a1', sessionId: 's-1' } });
		assert.equal(service.state.members.a1.status, 'running');
		assert.equal(service.state.members.a1.sessionId, 's-1');
	} finally {
		ledger.close();
		await rm(root, { recursive: true, force: true });
	}
});
