import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelUsage } from '../lib/host/model-usage.js';

test('direct model calls survive reload, include failed attempts and cache counts, and exclude request content', async t => {
	const directory = await mkdtemp(join(tmpdir(), 'dsh-meter-'));
	t.after(() => rm(directory, { recursive:true, force:true }));
	let clock = Date.now();
	const open = () => createModelUsage({ directory, now: () => clock });
	const request = { model:'test', provider:'local', messages:['must-never-store'] };
	const scope = { source:'pmo', projectId:'prj', taskId:'task' };
	const service = { async *stream(req) {
		assert.equal(req,request);
		clock += 100;
		yield {type:'usage',usage:{inputTokens:12, outputTokens:5, cacheReadTokens:3, totalTokens:20}};
		yield {type:'finish',reason:{kind:'stop'}};
	} };
	const llm = open().meter(service,scope);
	for await (const _ of llm.stream(request,'goal')) {}
	const failed = open().meter({async *stream() { throw Error('must-never-store'); }},scope);
	await assert.rejects(async()=>{for await (const _ of failed.stream(request,'decision')) {}},/must-never-store/);
	const { groups, recent } = await open().report();
	assert.deepEqual({...groups[0]}, {source:'pmo',calls:2,tokens:20,missing:1});
	assert.equal(recent[0].status,'error');
	assert.equal(recent[0].total,null);
	assert.equal(recent[1].task,'task');
	assert.equal(recent[1].cacheRead,3);
	assert.equal(recent[1].stage,'goal');
	assert.equal(recent[1].ms,100);
	assert.equal((await readFile(join(directory,'model-usage.sqlite'))).includes('must-never-store'),false);
	clock += 8*86400000;
	assert.equal((await open().report()).recent.length,0);
});

test('partial usage stays visible without inventing a total and a failed receipt prevents dispatch', async t => {
	const directory = await mkdtemp(join(tmpdir(), 'dsh-meter-'));
	t.after(() => rm(directory, { recursive:true, force:true }));
	let calls = 0;
	const service = { async *stream() {
		calls++;
		yield {type:'usage',usage:{inputTokens:12,outputTokens:5,cacheReadTokens:8,cacheWriteTokens:2}};
		yield {type:'finish',reason:{kind:'stop'}};
	} };
	async function send(store) {
		const llm = store.meter(service,{source:'manual'});
		for await (const _ of llm.stream({model:'test',provider:'local'})) {}
	}
	const store = createModelUsage({directory});
	await send(store);
	const {groups,recent} = await store.report();
	assert.equal(recent[0].total,null);
	assert.equal(recent[0].cacheWrite,2);
	assert.equal(groups[0].missing,1);
	const empty = store.meter({async *stream() {
		yield {type:'text-delta',text:'ok'};
		yield {type:'usage',usage:{totalTokens:0,inputTokens:0,outputTokens:0}};
		yield {type:'finish',reason:{kind:'stop'}};
	}}, {source:'manual'});
	for await (const _ of empty.stream({model:'test',provider:'local'})) {}
	const report = await store.report();
	assert.equal(report.groups[0].missing,2);
	assert.equal(report.recent[0].total,null);
	assert.equal(report.recent[0].input,null);
	const unavailable = createModelUsage({directory:join(directory,'model-usage.sqlite')});
	await assert.rejects(send(unavailable),/Cannot record/);
	assert.equal(calls,1);
});
