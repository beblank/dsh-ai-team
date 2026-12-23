import test from 'node:test';
import assert from 'node:assert/strict';
import { watchHeap } from '../lib/runtime/heap-guard.js';
import { isErrorEvent } from '../lib/diaglog.js';

test('V8 heap is judged against the host limit, spikes are filtered, and it auto-recovers only after sustained low water', t => {
	let used = 0;
	const changes = [], rows = [];
	const heap = watchHeap({ read: () => ({ used_heap_size: used, heap_size_limit: 1000 }),
		diag: {append: row => rows.push(row)}, onChange: active => changes.push(active) });
	t.after(()=>heap.dispose());
	function sample(...values) { for (used of values) heap.sample(); }
	const first = heap.signal;
	sample(750,740,849);
	assert.equal(heap.active,false);
	sample(750,930,610,600,600,601,590,600);
	assert.equal(heap.active,true);
	assert.equal(first.aborted,true);
	sample(600);
	assert.equal(heap.active,false);
	assert.equal(heap.signal.aborted,false);
	sample(850);
	assert.deepEqual(changes,[true,false,true]);
	assert.deepEqual(rows.map(row=>row.ev),['heap.pressure','heap.recovered','heap.pressure']);
	assert.ok(rows.every(row=>row.limit===1000 && isErrorEvent(row.ev)));
});
