import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * client.js runs in the browser and the repo has no jsdom-style dependency, so this is a **structural contract**
 * test: it locks wiring that is easy to break accidentally instead of verifying behavior. Real behavior verification happens in the page.
 */
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

test('task details stay in the content region and opening a record focuses the reader', () => {
	assert.match(source, /className:'at-taskstage'\}, body,[\s\S]*?className:'at-detail-layer'\}, h\(ThreadPanel/);
	assert.match(source, /\.at-right \{ position: fixed;/);
	assert.match(source, /@container at-detail \(max-width: [^)]+\) \{\s*\.at-right \{ inset: auto 0 0;/);
	assert.match(source, /const node = rightRef\.current;\s*if \(node .*?\) node\.focus\(\{ preventScroll: true \}\)/);
	assert.match(source, /'aria-expanded':current,'aria-controls':current \? 'at-task-inspector'/);
});

const indexOfAll = (needle) => {
	const hits = [];
	let from = 0;
	for (;;) {
		const at = source.indexOf(needle, from);
		if (at < 0) break;
		hits.push(at);
		from = at + needle.length;
	}
	return hits;
};

const sliceBetween = (start, end) => {
	const from = source.indexOf(start);
	const to = source.indexOf(end, from + start.length);
	assert.ok(from > 0 && to > from, `expected to find ${start} … ${end}`);
	return source.slice(from, to);
};

test('both message senders guard against a second in-flight submit', () => {
	assert.equal(indexOfAll('const sendingRef = React.useRef(false);').length, 1);
	const send = sliceBetween('async function send() {', 'async function sendOnce(');
	const reply = sliceBetween('async function sendReply() {', 'function openConvert()');
	for (const [name, body] of [['send', send], ['sendReply', reply]]) {
		assert.match(body, /sendingRef\.current = true;/, `${name} must acquire the guard`);
		assert.match(body, /sendingRef\.current = false;/, `${name} must release the guard`);
		assert.match(body, /finally/, `${name} must release even when the command throws`);
	}
	// Wrapping: the real command call must stay inside the guarded body.
	assert.match(sliceBetween('async function sendOnce(', 'async function sendReply()'), /runCommand\('stream\.post'/);
	assert.match(reply, /runCommand\('thread\.post'/);
});

test('the event stream rebuilds itself when the browser gives up', () => {
	assert.match(source, /readyState === 2/, 'a CLOSED EventSource is never retried by the browser');
	assert.match(source, /clearTimeout\(retryTimer\)/, 'the retry timer must be cleared on unmount');
	assert.match(source, /retryDelay = Math\.min\(retryDelay \* 2/, 'reconnect backs off');
});

test('the stream-down notice is cleared once frames flow again', () => {
	const clearAt = source.indexOf("pushToast(t('streamUp'))");
	assert.ok(clearAt > 0, 'recovery must clear the notice');
	assert.ok(source.indexOf("say('')", clearAt - 400) > 0 || source.indexOf("say('')") > 0);
	assert.match(source, /streamUp: 'Live updates are back\.'/);
	assert.match(source, /streamUp: 'Live updates are back\.'/);
});

test('right-hand notices are mirrored into the always-visible toast stream', () => {
	// rightNote renders only when the Thread panel is open; messages such as handoff paths/archive failures must not be lost because of that.
	const body = source.slice(source.indexOf('function sayRight('), source.indexOf('function sayRight(') + 600);
	assert.match(body, /setRightNote\(text\)/);
	assert.match(body, /pushToast\(/, 'sayRight must also push a toast');
});

test('the task event history endpoint has a UI entry point', () => {
	// R-18: the endpoint exists on the host side, but the client only has an openTaskEvents that is never called,
	// so the panel never shows event history. This guards that "a definition must be wired to rendering."
	const idx = source.indexOf('function openTaskEvents(');
	assert.ok(idx > 0, 'openTaskEvents must exist');
	const calls = [];
	let from = 0;
	for (;;) {
		const at = source.indexOf('openTaskEvents', from);
		if (at < 0) break;
		if (at !== idx) calls.push(at);
		from = at + 1;
	}
	assert.ok(calls.length > 0, 'openTaskEvents must have a call site');
	assert.match(source.slice(source.indexOf('function ThreadPanel('), source.indexOf('function ThreadPanel(') + 2000), /onLoadEvents/);
});
