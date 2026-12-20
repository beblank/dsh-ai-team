import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemberStartQueue, withMemberStart } from '../lib/runtime/member-starts.js';

test('only waiting members of the current project appear, and cancellation removes them immediately', async t => {
	const { queue, tick } = harness(t);
	const release = await queue.enter('metadata');
	const first = queue.enter('start', undefined, { projectId:'a',memberId:'member',taskId:'task' });
	const controller = new AbortController();
	const other = queue.enter('restore', controller.signal, { projectId:'b',memberId:'member' });
	assert.deepEqual(queue.memberQueue('a'), [{ memberId:'member',taskId:'task',reason:'starting' }]);
	assert.deepEqual(queue.memberQueue('b'), [{ memberId:'member',taskId:null,reason:'starting' }]);
	controller.abort();
	await assert.rejects(other, { name:'AbortError' });
	assert.deepEqual(queue.memberQueue('b'), []);
	release();
	await tick(200);
	(await first)();
	assert.deepEqual(queue.memberQueue('a'), []);
});

function harness(t) {
	let clock = 0;
	const timers = new Set(), clients = new Set(), starts = [], slots = new Map(), logs = [];
	const queue = createMemberStartQueue({
		clients, now: () => clock, log: row => logs.push(row),
		setTimer(fn, ms) {
			const timer = { fn, at: clock + ms };
			timers.add(timer);
			return timer;
		},
		clearTimer: timer => timers.delete(timer),
	});
	t.after(() => queue.dispose());
	// Simulate a stalled event loop. All overdue callbacks see the actual wake time.
	async function tick(ms) {
		clock += ms;
		for (const timer of timers) if (timer.at <= clock) {
			timers.delete(timer);
			timer.fn();
		}
		await Promise.resolve();
	}
	function batch(...names) {
		return names.map(name => queue.enter().then(release => {
			if (release) {
				starts.push(name);
				slots.set(name, release);
			}
			return release;
		}));
	}
	function listen() {
		const frames = [];
		clients.add({ frames:true, res:{ write: frame => frames.push(frame) } });
		return index => {
			const match = /^event: session-frame\ndata: ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\n\n$/.exec(frames[index]);
			assert.ok(match, 'each frame contains one unquoted UUID and no user data');
			return match[1];
		};
	}
	return { queue, clients, logs, timers, tick, batch, starts, release: name => slots.get(name)(), listen };
}

test('two retiring members can finish tools queued behind them before either dispose resolves', async t => {
	const { queue, tick, logs } = harness(t);
	const events = [];
	const retire = id => withMemberStart(queue, 'retire', async () => {
		events.push('stop' + id);
		await withMemberStart(queue, 'skill', () => events.push('tool' + id));
		events.push('done' + id);
	}, { releaseOnStart:true });
	const stops = [retire(1),retire(2)];
	for (let n=0; n<10; n++) await tick(60);
	assert.deepEqual(logs.map(row=>row.kind),['retire','retire','skill','skill']);
	assert.deepEqual(events.filter(s=>s.startsWith('done')),['done1','done2']);
	await Promise.all(stops);
});

test('cancelled and stale handoffs cannot dispatch from a queued or just granted slot', async t => {
	const { queue, tick, logs } = harness(t);
	const issued = new AbortController(), waiting = new AbortController();
	const first = withMemberStart(queue,'handoff',()=>assert.fail(),issued);
	const other = withMemberStart(queue,'handoff',()=>assert.fail(),waiting);
	issued.abort();
	waiting.abort();
	await Promise.all([first,other].map(p=>assert.rejects(p,{name:'AbortError'})));
	const next = withMemberStart(queue,'parent',()=>42);
	await tick(60);
	assert.equal(await next,42);
	assert.deepEqual(logs.map(row=>row.kind),['parent']);
	await tick(60);
	const late = withMemberStart(queue,'wake',()=>assert.fail());
	queue.dispose();
	await assert.rejects(late,{code:'E_PROJECT_PAUSED'});
});

test('parallel batches share two FIFO slots, one stalled creation does not stop other members', async t => {
	const { batch, starts, release, tick } = harness(t);
	batch('a1','a2','a3');
	batch('b1','b2');
	await tick(59);
	assert.deepEqual(starts,['a1']);
	await tick(1);
	assert.deepEqual(starts,['a1','a2']);
	await tick(5000);
	assert.deepEqual(starts,['a1','a2'], 'slow starts do not time out or grant extra slots');
	release('a2');
	release('a2');
	await tick(5000);
	assert.deepEqual(starts,['a1','a2','a3'], 'duplicate release cannot free a second slot');
	release('a3');
	await tick(0);
	assert.deepEqual(starts,['a1','a2','a3','b1']);
	release('b1');
	await tick(400);
	assert.deepEqual(starts,['a1','a2','a3','b1','b2']);
	// Earlier model turns are still running. Only creation occupies a slot.
	release('b2');
	release('a1');
});

test('a large clock jump never drains overdue starts; observed cost slows then relaxes pacing', async t => {
	const { batch, starts, release, tick, logs } = harness(t);
	batch('a','b','c','d','e');
	await tick(0);
	release('a');
	await tick(10000);
	assert.deepEqual(starts,['a','b']);
	await tick(59);
	assert.equal(starts.length,2);
	await tick(1);
	assert.deepEqual(starts,['a','b','c']);
	await tick(1000);
	release('b');
	release('c');
	await tick(0);
	assert.deepEqual(starts,['a','b','c','d']);
	await tick(399);
	assert.equal(starts.length,4);
	await tick(1);
	assert.equal(starts.at(-1),'e');
	release('d');
	release('e');
	const recovered = logs.at(-1).interval;
	assert.ok(recovered >= 60 && recovered < 400);
	batch('f');
	await tick(recovered-1);
	assert.equal(starts.length,5);
	await tick(1);
	assert.equal(starts.at(-1),'f');
});

test('each slot needs its own complete set of UI acknowledgments, in any order, exactly once', async t => {
	const { queue, batch, starts, release, tick, listen } = harness(t);
	const left = listen(), right = listen();
	batch('a','b','c','d');
	await tick(60);
	release('a');
	release('b');
	const ids = [left(0),right(0),left(1),right(1)];
	assert.equal(new Set(ids).size,4);
	await tick(400);
	assert.equal(queue.acknowledge('unknown'),false);
	assert.equal(queue.acknowledge(right(1)),true);
	assert.equal(queue.acknowledge(left(0)),true);
	assert.equal(queue.acknowledge(right(1)),false);
	await tick(0);
	assert.deepEqual(starts,['a','b']);
	assert.equal(queue.acknowledge(left(1)),true);
	assert.equal(queue.acknowledge(left(1)),false);
	await tick(400);
	assert.deepEqual(starts,['a','b'],'an earlier unpainted session still keeps the renderer busy');
	assert.equal(queue.acknowledge(right(0)),true);
	await tick(0);
	assert.deepEqual(starts,['a','b','c']);
	await tick(400);
	assert.deepEqual(starts,['a','b','c','d']);
	for (const id of ids) assert.equal(queue.acknowledge(id),false);
});

test('a missing frame times out after five seconds and late replies cannot release another member', async t => {
	const { queue, batch, starts, release, tick, listen, logs } = harness(t);
	const left = listen(), right = listen();
	batch('a','b','c','d');
	await tick(60);
	release('a');
	assert.equal(queue.acknowledge(left(0)),true);
	await tick(4999);
	assert.deepEqual(starts,['a','b']);
	await tick(1);
	assert.deepEqual(starts,['a','b','c']);
	assert.equal(logs.at(-1).timedOut,true);
	assert.equal(logs.at(-1).frameMs,5000);
	assert.equal(queue.acknowledge(right(0)),false);
	await tick(2000);
	assert.equal(starts.length,3);
});

test('disconnect releases both slots for that connection only, ignoring late frames', async t => {
	const { queue, clients, batch, starts, release, tick, listen, timers } = harness(t);
	const left = listen(), right = listen();
	const [gone] = clients;
	batch('a','b','c');
	await tick(60);
	release('a');
	release('b');
	assert.equal(queue.acknowledge(right(0)),true);
	queue.disconnect(gone);
	queue.disconnect(gone);
	await tick(400);
	assert.equal(timers.size,1);
	assert.equal(queue.acknowledge(left(0)),false);
	assert.equal(queue.acknowledge(left(1)),false);
	assert.deepEqual(starts,['a','b']);
	assert.equal(queue.acknowledge(right(1)),true);
	await tick(0);
	assert.deepEqual(starts,['a','b','c']);
	assert.equal(timers.size,0);
});

test('timeouts back off only the stalled connection, then probe it again', async t => {
	const { queue, batch, starts, release, tick, listen, timers } = harness(t);
	const live = listen(), stalled = listen();
	batch('a','b','c');
	await tick(0);
	release('a');
	assert.equal(queue.acknowledge(live(0)),true);
	await tick(5000);
	assert.equal(queue.acknowledge(stalled(0)),false);
	release('b');
	assert.equal(queue.acknowledge(live(1)),true);
	await tick(400);
	assert.deepEqual(starts,['a','b','c'],'healthy clients still acknowledge without another timeout');
	await tick(30000);
	release('c');
	assert.equal(queue.acknowledge(live(2)),true);
	assert.equal(timers.size,1);
	assert.equal(queue.acknowledge(stalled(1)),true);
	assert.equal(timers.size,0);
});

test('legacy, closed and broken SSE streams never hold a slot', async t => {
	const { clients, batch, starts, release, tick, timers } = harness(t);
	let writes = 0;
	const write = () => { writes++; throw Error('disconnected'); };
	clients.add({res:{write}});
	clients.add({frames:true,res:{write,writableEnded:true}});
	clients.add({frames:true,res:{write,destroyed:true}});
	clients.add({frames:true,res:{write}});
	batch('a','b','c');
	await tick(60);
	release('a');
	await tick(60);
	assert.deepEqual(starts,['a','b','c']);
	assert.equal(writes,1);
	assert.equal(timers.size,0);
});

test('dispose clears pacing and frame timers, releases waiters and refuses further work', async t => {
	const { queue, listen, batch, starts, release, tick, timers } = harness(t);
	const frame = listen();
	const [first,...waiting] = batch('a','b','c');
	await tick(0);
	release('a');
	assert.equal(timers.size,2);
	queue.dispose();
	queue.dispose();
	assert.equal(timers.size,0);
	assert.equal(queue.acknowledge(frame(0)),false);
	assert.deepEqual(await Promise.all(waiting),[null,null]);
	assert.equal(await queue.enter(),null);
	(await first)();
	await tick(5000);
	assert.deepEqual(starts,['a']);
	assert.equal(timers.size,0);
});

test('an in-flight start finishing after disposal does not request frames or arm a timeout', async t => {
	const { queue, clients, timers } = harness(t);
	const writes = [];
	clients.add({frames:true,res:{write: value=>writes.push(value)}});
	const release = await queue.enter();
	queue.dispose();
	release();
	assert.deepEqual(writes,[]);
	assert.equal(timers.size,0);
});
