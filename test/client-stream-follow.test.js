import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// #33: opening the main conversation always stayed at the oldest message, requiring a manual scroll to the bottom. client.js is a single browser file,
// so the follow algorithm is unit-tested by extracting it via the <stream-follow> marker (the same source the UI uses).
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const block = source.slice(source.indexOf('// <stream-follow>'), source.indexOf('// </stream-follow>'));
const inVm = vm.runInNewContext(`${block}\ncreateStreamFollower`);
// Objects created in the vm have a prototype from another realm; convert to local-realm objects before deepEqual.
const plain = (value) => JSON.parse(JSON.stringify(value));
const createStreamFollower = (...args) => {
	const follower = inVm(...args);
	return {
		reset: () => follower.reset(),
		onScroll: (el) => follower.onScroll(el),
		onContent: (el, count) => plain(follower.onContent(el, count)),
		onResize: (el) => follower.onResize(el),
		jump: (el) => follower.jump(el),
		get pinned() { return follower.pinned; },
	};
};

const box = (scrollHeight, clientHeight = 400, scrollTop = 0) => ({ scrollHeight, clientHeight, scrollTop });

test('opening the main stream lands on the latest message, also when content arrives late', () => {
	const follow = createStreamFollower();
	const el = box(400);
	assert.deepEqual(follow.onContent(el, 0), { scrollTo: 0, unseen: 0 });
	el.scrollHeight = 5000; // the whole history renders at once after bootstrap returns
	assert.deepEqual(follow.onContent(el, 40), { scrollTo: 4600, unseen: 0 });
	el.scrollTop = 4600;
	el.scrollHeight = 5300; // cards/fonts arrive late and increase the height
	assert.equal(follow.onResize(el), 4900);
});

test('a reader at the bottom follows new messages; one who scrolled up keeps the position and sees an unseen count', () => {
	const follow = createStreamFollower();
	const el = box(5000);
	follow.onContent(el, 40);
	el.scrollTop = 4570; // 30px from the bottom: still counts as following
	assert.equal(follow.onScroll(el), 0);
	el.scrollHeight = 5200;
	assert.equal(follow.onContent(el, 41).scrollTo, 4800);

	el.scrollTop = 1200; // scrolled up to read history
	follow.onScroll(el);
	assert.equal(follow.pinned, false);
	el.scrollHeight = 5500;
	assert.deepEqual(follow.onContent(el, 43), { scrollTo: null, unseen: 2 });
	assert.equal(follow.onResize(el), null, 'a layout change never moves a reader who scrolled up');
	assert.deepEqual(follow.onContent(el, 43), { scrollTo: null, unseen: 2 }, 'a refresh without new messages adds nothing');

	assert.equal(follow.jump(el), 5100);
	assert.equal(follow.pinned, true);
	assert.deepEqual(follow.onContent(el, 43), { scrollTo: 5100, unseen: 0 });
});

test('scrolling back to the bottom clears the unseen count; switching project or tab starts at the latest again', () => {
	const follow = createStreamFollower();
	const el = box(5000);
	follow.onContent(el, 10);
	el.scrollTop = 100;
	follow.onScroll(el);
	follow.onContent(el, 12);
	el.scrollTop = 4600;
	assert.equal(follow.onScroll(el), 0);

	el.scrollTop = 100;
	follow.onScroll(el);
	follow.reset();
	el.scrollHeight = 3000;
	assert.deepEqual(follow.onContent(el, 7), { scrollTo: 2600, unseen: 0 }, 'the first content of a new project is not counted as unseen');
});

test('the main stream panel is wired to the follower and the jump button stays out of the document flow', () => {
	assert.match(source, /className: 'at-stream', role: 'tabpanel', id: 'at-panel-main'[^)]*ref: streamRef, onScroll: onStreamScroll/);
	assert.match(source, /\.at-streamjumpanchor \{ position: relative; height: 0; \}/);
	assert.match(source, /\.at-streamjump \{ position: absolute;/);
	assert.match(source, /streamUnseen: '\{count\} new messages'/);
});

test('#33 the task thread panel follows the latest entry through the same hook as the main stream', () => {
	// Real run: the main conversation was pinned to the bottom, but opening the task record (right Thread panel) still showed the top completion info.
	assert.match(source, /className: 'at-rbody', ref: threadFollow\.ref, onScroll: threadFollow\.onScroll/);
	assert.match(source, /const threadFollow = useFollowLatest\(\{\s*key: task\.id,/);
	assert.match(source, /const mainFollow = useFollowLatest\(\{/);
	assert.equal(source.match(/createStreamFollower\(\)/g)?.length, 1, 'one follower factory call site: inside useFollowLatest');
	assert.match(source, /h\(JumpToLatest, \{ t, unseen: threadFollow\.unseen, onJump: threadFollow\.jump \}\)[^\n]*\r?\n\s*!converting \? h\('div', \{ className: 'at-rfoot' \}/, 'jump button sits between the thread and the reply box');
});
