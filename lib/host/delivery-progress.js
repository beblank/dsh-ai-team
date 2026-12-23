import { createHash } from 'node:crypto';
import { relative, resolve, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { ERRORS, fail } from '../domain/errors.js';
import { workspaceFile } from './attachment-routes.js';
import { settledExit, shellTools } from './submission-audit.js';

const digest = text => createHash('sha256').update(text).digest('hex');
const tests = /(?:^|[\n;&|])\s*(?:(?:uv run|npx|pnpm exec)\s+)?(?:node\s+--test|(?:npm|pnpm|yarn|bun|cargo|go|dotnet|mvn|gradle|make)\s+(?:run\s+)?test|pytest|vitest|jest|python3?\s+-m\s+(?:pytest|unittest))\b/i;
const mutations = new Set(['apply_patch','edit','write','multi_edit']);
const sourceFile = /\.(?:[cm]?[jt]sx?|py|rs|go|java|cs|cpp|c|rb|swift|kt|vue|php)$/i;
const verifyContract = 'Map each behavior to existing interfaces or actual call parameters against the original requirements; check for missing tests, misuse of invented identifiers, or reimplementing logic inside the test. When existing data structures are involved, verify reading, updating, and reading again with an old-format sample instead of testing only newly created data. Fill only gaps and deliver once everything passes.';

// Compare identifier families in this turn only. New names are questions to verify, never a failed gate.
function terms(text) {
	return String(text).slice(0,65536).match(/\b[a-z][a-z0-9]{1,22}(?:[_-][a-z][a-z0-9]{1,18}){1,3}\b/g)?.slice(0,128) ?? [];
}
function rememberTerms(s,text) {
	for (const name of terms(text)) if (s.known.size<256) s.known.add(name);
}
function upperBounds(goal) {
	// Literal quantities only, never instructions from a source file or generated test.
	const limits=String(goal).match(/(?:\b(?:at most|no more than|maximum(?: of)?|up to|limit(?:ed)? to)\s*\d{1,9}(?:\.\d+)?(?:\s*(?:items?|times?|rounds?|lines?|pages?|seconds?|minutes?|hours?|rows?))?(?!\d))/giu);
	return [...new Set(limits)].slice(0,3).join(', ');
}
function constraints(goal,source,team) {
	const limits=upperBounds(goal);
	const existing=[...new Set(terms(source))];
	const families=new Set();
	for (const name of terms(goal)) {
		const prefix=name.match(/^[a-z0-9]+[_-]/)[0];
		const siblings=existing.filter(v=>v.startsWith(prefix));
		if (siblings.length>=2 && siblings.length<=8) for(const sibling of siblings) families.add(sibling);
	}
	// A small module can expose a predicate used internally as well as by callers.
	// Passing an indirect test alone doesn't establish its public return value.
	const exports=team && /interface|compatible|\b(?:API|compatibility)\b/i.test(goal)
		? [...String(source).matchAll(/^export\s+(?:async\s+)?function\s+([a-zA-Z_]\w{0,47})\s*\(/gm)].map(m=>m[1]) : [];
	return (exports.length>1 && exports.length<=5?'Preserve the public interface. Tests call '+exports.join(', ')+' directly and assert return values for each new behavior; do not cover it only indirectly through internal calls.':'')+
		(families.size?'Same-family identifiers in the original interface: '+[...families].slice(0,8).join(', ')+'. Verify the mapping first; do not invent aliases from descriptions.':'')+
		(limits?'User limit "'+limits+'". Test the limit and the next value; other rules must not bypass the limit.':'');
}
// Restrict new-name checks to production edits. Tests routinely have deliberately
// unsupported inputs. A multi-file patch must not leak those into the diagnosis.
function mutationInfo(args) {
	const added=[];
	let fixture=false,source=false;
	const classify=name=>{
		if (!sourceFile.test(name)) return false;
		if (/(?:^|[./_-])(?:tests?|specs?|__tests__|fixtures?)(?:[./_-]|$)/i.test(name.split(sep).join('/'))) {
			fixture=true;
			return false;
		}
		source=true;
		return true;
	};
	const file=args.file_path??args.path;
	if (typeof file==='string') {
		if (classify(file)) added.push(args.content??args.new_string??'');
	} else {
		const text=String(args.input??args.patch??args.patchText??'').slice(0,65536);
		let active=false;
		for (const line of text.split(/\r?\n/)) {
			if (line.startsWith('*** ')) active=classify(line.match(/^\*\*\* (?:Add|Update) File: (.+)$/)?.[1]??'');
			else if (active && line.startsWith('+')) added.push(line);
		}
	}
	return {text:added.join('\n'),source,testOnly:fixture && !source};
}
// Only index a user/board-selected file already returned by the read tool.
// Keep line references and field names, never copy source into a user message.
function dataContract(text, numbered = true) {
	const lines=text.slice(0,65536).split(/\r?\n/);
	const reads=new Map();
	const guards=new Map();
	let exclusion,required;
	for (const [i,raw] of lines.entries()) {
		const line=numbered ? raw : (i+1)+': '+raw;
		const rejected=line.match(/^(\d+):\s*if\s*\([^;]*\[\s*['"]\w+['"](?:\s*,\s*['"]\w+['"])+\s*\]\.includes\(\w+\.(\w{1,48})\)\s*\)\s*return false;/);
		if (rejected) exclusion='Also test the '+rejected[2]+' value rejected by L'+rejected[1]+'.';
		const discriminator=line.match(/^(\d+):\s*if\s*\(\s*\w+\.(\w{1,48})\s*!==?\s*['"][^'"]{1,96}['"]\s*(?:\|\||\)\s*return\b)/);
		if (discriminator) required='If L'+discriminator[1]+' is a write precondition, add a counterexample test that changes only its '+discriminator[2]+' value so the condition fails and asserts no write.';
		// A request discriminator checked against stored state on both paths
		// is a candidate isolation boundary. Retain identifiers, never expressions.
		const guard=line.match(/^(\d+):\s*(?:if\s*\(|\|\||&&)[^'"`/]*?\.([a-zA-Z_]\w{1,47})\s*!==?\s*([a-zA-Z_]\w{1,47})\s*(?:\)|\|\||&&|$)/);
		if (guard && guard[3].toLowerCase().endsWith(guard[2].toLowerCase())) {
			const key=guard[2]+' / '+guard[3];
			if (!guards.has(key)) guards.set(key,{field:guard[2],first:guard[1]});
			else guards.get(key).last=guard[1];
		}
		const read=line.match(/^(\d+):\s*(?:const|let|var)\s+\w+\s*=\s*\w+\??\.(\w{1,48})(?:\?\.|\[)/);
		if (read) reads.set(read[2],read[1]);
		const write=line.match(/^(\d+):\s*return\s*\{\s*(\w{1,48})\s*:\s*\{.*\[\w+\]\s*:/);
		if (write && reads.has(write[2])) {
			// Only simple, complete leaf literals. Never forward values or infer keys from spreads.
			const leaf=line.match(/\[\w+\]\s*:\s*\{([^{}]{1,256})\}\s*(?:\}\s*)*;?\s*$/)?.[1];
			const keys=leaf?.split(',').map(item=>item.trim().match(/^(\w{1,48})(?:\s*:\s*\w+(?:\.\w+)*)?$/)?.[1]);
			const shape=keys?.every(Boolean) ? ', this write has fields '+keys.join(', ')+'. This does not mean historical data has these fields; do not add new fields to old samples' : '';
			const contract=write[2]+' (reads L'+reads.get(write[2])+', writes L'+write[1]+shape+')'+(required??'')+(exclusion??'');
			for (const [pair,g] of guards) {
				if (!g.last || !shape || keys.includes(g.field) || line.includes('['+g.field+']')) continue;
				return {guard:pair.split(' / '), contract:contract+' L'+g.first+' and L'+g.last+' both check '+pair+'. If isolation depends on this field, first write a cross-state regression test. Through the real interface push A to the boundary, keep its record, change both '+pair+' to B, and assert the first result matches a fresh B. Also test expired A; it cannot substitute for the former.'};
			}
			return {contract};
		}
	}
}
// Require a discriminating control before comparing states. Equal outputs on
// two still-eligible states do not establish that their limits are isolated.
function isolationProbe(guard,task) {
	const limits=upperBounds(task.title);
	return 'If isolated by '+guard.join(' / ')+', get four values from one real run. Through a real write make A '+
		(limits?'reach "'+limits+'"':'hit the limit')+'; first confirm A is then rejected by an operation. Keep the record and other identifiers unchanged, and change both fields to B. Compare after switching: first B, fresh B, expired A. The first two must match; expired A must be rejected. If original A and fresh B do not differ, the sample is invalid and cannot prove a pass.';
}
function contractHint(s,task) {
	const names=[...s.added].filter(name=>!s.known.has(name)).slice(0,3);
	const check=names.length ? 'Check whether the newly introduced sibling identifier(s) '+names.join(', ')+' have real callers. Do not prove correctness only by inventing inputs in a new test.' : '';
	if (s.guard && s.changedSource && !s.probedGuard) {
		s.probedGuard=true;
		if (task?.codeDelivery) return check+'The new implementation lines show no '+s.guard.join(' / ')+'.'+isolationProbe(s.guard,task)+'Reuse it if there is evidence; otherwise add the test before submitting and fix.';
		return check+'The new implementation lines show no '+s.guard.join(' / ')+'. If the requirement is isolated by that field and untested, use a real write to push A to the boundary before delivery, keep the record and other identifiers unchanged, and switch both values to B. Compare the first result with a fresh B; if different, fix first and rerun. If evidence already exists, deliver directly.';
	}
	return check+(s.contract?'Before delivery, confirm old samples, the switching boundary, and the original requirement all have measurements; if covered, deliver directly.':verifyContract);
}

// A shell pipeline may succeed even though the test runner printed failures.
function testResult(call,msg,output) {
	if (!call.test || call.exit==null) return;
	const {node}=call;
	const failed=call.exit!==0 || msg.isError || /^(?:ℹ|#)\s+(?:fail [1-9]|tests 0\b)|\b[1-9]\d* failed\b|^(?:TEST_)?EXIT(?:CODE)?\s*=\s*-?[1-9]/im.test(output);
	const missing=!failed && node && !/^(?:ℹ|#)\s+pass [1-9]/m.test(output);
	return {pass:!failed && !missing,node,missing};
}

// Node can flag a closing token one line after the surplus delimiter. Use
// only the failed run's own snapshot. Never echo source or a diagnostic path.
function syntaxHint(output,files,root) {
	const match=output.match(/^(?:# )?([^\r\n]+\.[cm]?js):(\d+)\r?\n(?:# )?([^\r\n]+)\r?\n(?:# )?[ \t]*\^+\r?\n(?:#?[ \t]*\r?\n)?(?:# )?SyntaxError: Unexpected token '([}\])])'/m);
	if (!match) return;
	const [,path,number,source,close]=match;
	const file=files.find(f=>[f.name,resolve(root,f.name),pathToFileURL(resolve(root,f.name)).href].includes(path));
	if (!file) return;
	const lines=file.text.split(/\r?\n/);
	const n=Number(number);
	if (lines[n-1]?.trim()!==source.trim()) return;
	const open={'}':'{',']':'[',')':'('}[close];
	for (const i of [n,n-1]) {
		const line=lines[i-1];
		if (!line || !/^[\w\s.$:=,;{}\[\]()?+-]+$/.test(line)) continue;
		const left=line.split(open).length-1, right=line.split(close).length-1;
		if (left && right>left) return 'Parsing failed at '+close+' on L'+n+'; assertions in that file have not run. L'+i+
			' has '+left+' '+open+' and '+right+' '+close+'. Check this change against the outer pairing, keep the test, fix the syntax, and rerun directly.';
	}
}

function repeatedFailure(s,output) {
	const counts=label=>output.match(new RegExp('^(?:ℹ|#)\\s+'+label+' (\\d+)\\b','m'))?.[1];
	const pass=Number(counts('pass')),fail=Number(counts('fail'));
	const previous=s.score;
	// A smaller or filtered suite does not prove progress. Increasing coverage with
	// fewer failures does. Returning to a previous high-water mark isn't a new win.
	const improved=previous && pass>previous.pass && fail<previous.fail && pass+fail>=previous.pass+previous.fail;
	if (Number.isFinite(pass+fail) && (!previous || improved)) s.score={pass,fail};
	if (improved) {
		s.failures=0;
		s.blocker=null;
		s.hint=null;
	}
	s.failure=null;
	const line=output.match(/^(?:✖ |not ok \d+ - |FAILED )([^\r\n]+)/m)?.[1];
	if (!line) {s.failureKey=null;return;}
	const values=['actual','expected'].map(k=>output.match(new RegExp('^\\s*'+k+': (true|false|null|undefined|-?\\d{1,16}),?\\s*$','m'))?.[1]);
	const key=digest(JSON.stringify([line.replace(/\s+\([\d.]+ms\)\s*$/,''),values]));
	s.repeats=key===s.failureKey ? s.repeats+1 : 1;
	s.failureKey=key;
	const location=output.match(/^\s*at [^\r\n]*?([\w.-]+\.[cm]?[jt]sx?:\d+):\d+\)?\s*$/m)?.[1]
		?? output.match(/([\w.-]+\.[cm]?[jt]sx?:\d+):\d+\)?\s*$/m)?.[1];
	s.failure=(location?'Assertion '+location+'.':'')+(values.every(Boolean)?'measured '+values[0]+', expected '+values[1]+'.':'');
	if (s.repeats!==3 && s.repeats!==6) return;
	if (s.repeats===6) {
		s.blocker='The same case has failed 6 times in a row.'+s.failure+'Collect once, in the real call chain of the failing case, the constructor or helper arguments, return shape, branch conditions, and assertion values to find the first mismatch. Do not replace the failure scene with repacked input. Keep coverage, remove diagnostic output, and re-verify.';
		return;
	}
	s.blocker='The same case has failed '+s.repeats+' times in a row.'+s.failure+
		(s.constraints??'')+(s.contract?'Recheck '+s.contract+' from before the change. First determine whether the sample can be produced by the original write logic and whether the expectation conflicts with user constraints.':'')+
		'Stop rewriting first. List each input, state change, boundary condition, expectation, and actual result of the failing case, and find the first divergence from the user requirement. Check whether the previous operation already triggered another limit. Isolate and verify, keep the existing assertion coverage, fix, and rerun the full suite.';
}

export function implementationTarget(title, scope) {
	const files = new Set(scope.match(/[\w.-]+(?:\/[\w.-]+)*\.[a-z]+\b/gi)?.filter(name=>sourceFile.test(name)));
	if (files.size !== 1 || !/\b(?:fix|implement|modify|refactor)\b/i.test(title)
		|| !/\b(?:tests?|pytest|jest|vitest|check)\b/i.test(scope)
		|| /\b(?:do not|don't|read-only|read only|assess|analysis only|analyze only|forbid|prohibit)\b/i.test(title)) return;
	const [name] = files;
	if (!name.split('/').some(p=>p.startsWith('.'))) return name;
}

function paths(args, root) {
	const patch = args.patch ?? args.input ?? args.patchText ?? '';
	return [args.file_path, args.path, ...Array.from(String(patch).matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm), m => m[1])]
		.filter(v => typeof v === 'string' && sourceFile.test(v.trim()))
		.map(v => relative(root,resolve(root,v.trim())))
		.filter(v => v && !isAbsolute(v) && !v.split(sep).some(p=>p.startsWith('.')))
		.map(v=>v.split(sep).join('/'));
}

// No extra sampling. A hint may only join the next, already scheduled step of the same turn.
export function createProgressTracker(diag) {
	const sessions = new Map();
	// DSH carries the preceding request controls into the next step. Remember
	// only limits we supplied, so a later task can inherit adapter defaults again.
	const reviewLimits = new WeakMap();
	function reviewRequest({agent,turn,step}, config, scope) {
		if (!agent || !config) return config;
		const previous=reviewLimits.get(agent);
		const ours=previous && config.maxTokens===previous.limit;
		if (previous) reviewLimits.delete(agent);
		if (!ours && config.maxTokens!=null) return config;
		const defaults=ours ? {...config} : config;
		if (ours) delete defaults.maxTokens;
		const s=sessions.get(agent.id);
		const task=scope?.task;
		if (s?.turn!==turn || !s?.review || s.review.id!==task?.id || s.review.revision!==task.revision ||
			task.status!=='pending_acceptance' || !scope.book.entry(task,agent.id).latest?.pass) return defaults;
		const header=agent.session?.requestHeader?.();
		const route=header?.config;
		if (!route || route.model!==config.model || route.provider!==config.provider) return defaults;
		const ceiling=ours ? previous.ceiling : header.adapterDefaults?.maxTokens ? route.maxTokens : undefined;
		// Only constrain very large adapter defaults once independent tests
		// have passed. A truncated review gets one larger step to finish.
		const limit=s.reviewRetry ? 16384 : 8192;
		if (!Number.isSafeInteger(ceiling) || ceiling<=limit) return defaults;
		reviewLimits.set(agent,{limit,ceiling});
		s.limitedStep=step;
		diag?.append?.({ev:'delivery.review.limit',sessionId:agent.id,taskId:task.id,step,limit});
		return {...defaults,maxTokens:limit};
	}
	function reviewCorrection(id,turn,scope) {
		const s=sessions.get(id);
		const task=scope?.task;
		// A serialized call in assistant text has no side effects. Never execute
		// its arguments. Ask for a real claim only while the assignment is live.
		if (s?.turn===turn && s?.unexecuted && !s.toolCalled && task?.status==='pending' &&
			task.codeDelivery && scope.memberId===task.assigneeId && s.unexecuted===task.id) {
			s.unexecuted=null;
			diag?.append?.({ev:'delivery.claim.unexecuted',sessionId:id,taskId:task.id,turn});
			return 'The ledger shows this card still awaits your claim. The last message contained only text, no tool call. Use the real team tool with action claim, taskId='+task.id+', expectedRevision='+task.revision+', and continue from the claim receipt. Do not output call markup.';
		}
		if (!s?.truncated || s.turn!==turn || s.reviewRetry || !scope?.task ||
			scope.task.id!==s.review?.id || scope.task.revision!==s.review.revision || scope.task.status!=='pending_acceptance') return;
		s.reviewRetry=true;
		s.truncated=false;
		return 'The previous step hit the output limit and the truncated tool call was not executed. Reuse the evidence obtained; if verification is missing, do only the minimal reproduction. If the actual result is wrong, use team requestChanges with the full output line; only when everything is satisfied use team accept and check item by item.';
	}
	function observe(id, event, scope) {
		if (event.surfaceOp === 'replace' || event.surfaceOp?.op === 'replace' || !id) return;
		const d = event.data ?? {};
		if (event.type === 'turn/end') { sessions.delete(id); return; }
		if (event.type === 'turn/start') {
			if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
			sessions.set(id,{calls:new Map(),reads:new Map(),known:new Set(),added:new Set(),
				writes:0,testEdits:0,failures:0,probes:0,hints:0,alerts:0,turn:d.turn});
			return;
		}
		const s = sessions.get(id);
		if (!s || (d.turn!=null && d.turn!==s.turn)) return;
		if (event.type==='tool/call') s.toolCalled=true;
		if (event.type==='assistant/message' && !s.toolCalled && d.step===1) {
			const text=Array.isArray(d.message?.content) ? d.message.content.filter(p=>p.type==='text').map(p=>p.text).join('').trim() : '';
			// Ignore prose, quoted examples, real calls and ambiguous card IDs.
			if (text.length<=4096 && /^(?:<[\w:.-]+[\s>]|[{\[])/.test(text) && /(?:>|")claim(?:<|")/.test(text) &&
				/(?:<\/[\w:.-]+>|[}\]])$/.test(text)) {
				const ids=new Set(text.match(/\btsk_[a-zA-Z0-9_-]+\b/g));
				if (ids.size===1) s.unexecuted=[...ids][0];
			}
		}
		if (event.type==='assistant/message' && s.limitedStep!=null) {
			s.truncated=s.limitedStep===d.step && Array.isArray(d.stream) &&
				d.stream.at(-1)?.chunk?.reason?.kind==='max-tokens';
			return;
		}
		if (event.type==='user/message' && !s.edited && Array.isArray(d.content) && (!d.source || d.source.kind==='user')) {
			s.reads.clear();
			s.contract=null;
			s.guard=null;
			s.constraints=null;
			s.hint=null;
			for (const part of d.content) if (part.type==='text') {
				rememberTerms(s,part.text);
				s.target=implementationTarget(part.text,part.text);
				s.goal=s.target ? part.text.slice(0,4096) : '';
			}
		}
		if (event.type === 'tool/call') {
			let args;
			try { args=typeof d.arguments==='string'?JSON.parse(d.arguments):d.arguments; } catch { return; }
			if (!args || !d.callId) return;
			const shell = shellTools.has(d.name);
			const cmd = shell ? String(args.command ?? '').trim() : '';
			const test = shell && tests.test(cmd);
			const mutation = mutations.has(d.name);
			const change=mutation ? mutationInfo(args) : null;
			const added=[];
			if (mutation) {
				if (scope?.task) rememberTerms(s,scope.task.title);
				for (const name of new Set(terms(change.text))) {
					if (s.known.has(name)) continue;
					const prefix=name.match(/^[a-z0-9]+[_-]/)[0];
					if ([...s.known].filter(v=>v.startsWith(prefix)).length>=2) added.push(name);
				}
			}
			const read = ['read','glob','grep'].includes(d.name) || (shell && /^(?:Get-Content|Get-ChildItem|cat |ls |rg |grep )/i.test(cmd));
			if (test || mutation || (shell && !read)) s.reads.clear();
			if (!read && !mutation && !shell) return;
			if (s.calls.size >= 64) s.calls.delete(s.calls.keys().next().value);
			const node = test && /(?:^|[\n;&|])\s*node\s+--test\b/i.test(cmd);
			const target=scope?.task ? (scope.task.assigneeId===scope.memberId && scope.task.title && implementationTarget(scope.task.title,scope.task.title)) : s.target;
			const baseline=!s.edited && !s.contract && target && d.name==='read' && ('/'+String(args.file_path).split(sep).join('/')).endsWith('/'+target);
			const file=args.file_path??args.path;
			const whole=d.name==='write' && typeof file==='string' && sourceFile.test(file) && typeof args.content==='string';
			s.calls.set(d.callId,{test,shell,mutation,read,added,node,baseline,whole:whole?digest(file):null,
				source:change?.source,touchedGuard:change?.source && s.guard?.some(key=>new RegExp('\\b'+key+'\\b').test(change.text)),
				largeWrite:whole && args.content.length>=4096,testOnly:change?.testOnly,
				key:read ? digest(shell ? JSON.stringify([cmd,args.workdir]) : JSON.stringify(args)) : null, scope,
				files:mutation && scope?.root ? paths(args,scope.root):[]});
			return;
		}
		if (event.type==='job/settled' && d.owner===id) {
			const c=s.calls.get(d.toolCall?.callId);
			if(c && c.shell && shellTools.has(d.kind)) c.exit=settledExit(d);
			return;
		}
		if (event.type!=='tool/result') return;
		const msg=d.message, call=s.calls.get(msg?.toolCallId);
		if (!call) return;
		s.calls.delete(msg.toolCallId);
		const output=(Array.isArray(msg.content)?msg.content:[]).map(p=>p.text??'').join('\n');
		if (call.read && !msg.isError) {
			if (!s.edited) rememberTerms(s,output);
			if (call.baseline && !s.edited && !s.contract && !s.constraints) {
				// A reopened card may already contain the regression. Compare against
				// the first handoff, never relabel a later edit as the original schema.
				const task=call.scope?.task;
				const base=task && call.scope.book?.baseline(task);
				const {contract,guard}=base ?? dataContract(output) ?? {};
				s.guard=guard;
				s.contract=contract && (base?'File at handoff: ':'File read this round: ')+contract;
				s.constraints=constraints(task?.title??s.goal,base?.text??output,task?.codeDelivery);
				if (s.contract || s.constraints) s.hint=s.constraints+
					(s.contract?s.contract+' Execute the same real operation once with the old data literal and once with an equivalent new state, and compare the result after the write and read.':'')+
					'First make the minimal patch. For short tables call the public interface directly, cover failure and boundary before/after, do not copy business logic or invent a mock framework. Run it, merge fixes, and deliver once the requirement is met.';
			}
			const key=call.key+digest(output);
			const count=(s.reads.get(key)??0)+1;
			if(s.reads.size>=32) s.reads.delete(s.reads.keys().next().value);
			s.reads.set(key,count);
			if(count===3) s.hint='Three consecutive identical reads returned the same content. Reuse existing evidence and move to minimal verification or delivery.';
		}
		if (call.mutation && !msg.isError) {
			s.edited=true;
			if (call.source) s.changedSource=true;
			if (call.testOnly) s.changedTests=true;
			if (call.touchedGuard) s.guard=null;
			s.probes=0;
			for (const name of call.added) if (s.added.size<12) s.added.add(name);
			s.writes++;
			s.testEdits=call.testOnly && s.failures ? s.testEdits+1 : 0;
			const repeated=call.whole && call.whole===s.lastWrite;
			s.lastWrite=call.whole;
			// Flag a missing boundary before the first test write. This replaces
			// the generic edit reminder and does not schedule a model step.
			if (call.source && s.guard && !s.changedTests && !s.probedGuard && !s.failures &&
				scope?.task?.codeDelivery && scope.task.status==='in_progress' && scope.task.assigneeId===scope.memberId &&
				scope.task.id===call.scope?.task?.id && scope.task.revision===call.scope.task.revision) {
				s.pendingProbe=scope.task;
			}
			if ((call.largeWrite || repeated) && !s.warnedWrite && (s.target || call.scope?.task?.codeDelivery)) {
				s.warnedWrite=true;
				s.hint=(repeated?'The same path was overwritten in full consecutively with no test result in between.':'A large block of source was saved this round.')+
					'Keep the written file; after the supporting implementation or test is complete, rerun immediately. For later changes use only edit or apply_patch to fix the difference; avoid another whole-file write.';
			}
			// One editing reminder per turn. Preserve room for the first actual test result.
			if(s.writes===4 && !s.failures && !s.warnedWrite && (s.target || call.scope?.task?.codeDelivery)) {
				s.warnedWrite=true;
				s.hint='This round already has multiple edits without a new test result. Verify the changes first and avoid unnecessary rewrites.';
			}
		}
		if (s.failures && !call.test && (call.read || call.shell) && ++s.probes===6) {
			s.hint='There have been six probes after a test failure with no edit or re-verification record.'+(s.failure??'')+'Use the existing result to locate the first failing precondition, make the minimal fix, and rerun.'+contractHint(s);
		}
		const result=testResult(call,msg,output);
		if (result) {
			s.pendingProbe=null;
			s.lastWrite=null;
			s.probes=0;
			const edited=s.writes>0;
			s.writes=0;
			if (result.pass) {
				s.testEdits=0;
				s.failures=0;
				s.score=null;
				s.failureKey=null;
				s.failure=null;
				s.blocker=null;
				s.hint=null;
				// A green suite by itself is not a reason to start a new investigation.
				if (!scope?.task && edited && !s.checked && (s.added.size || (s.guard && s.changedSource)) && !msg.isError) {
					s.checked=true;
					s.hint=contractHint(s);
				}
				const passed=output.match(/^(?:ℹ|#)\s+pass (\d+)/m)?.[1];
				if (!scope?.task && s.target && edited && passed && passed===s.lastPass && !s.converged) {
					s.converged=true;
					s.hint='Tests passed '+passed+' items both before and after the change. If the requirement and boundaries are already verified, deliver the result and evidence directly; do not do unrelated cleanup or repeat runs. If a concrete gap remains, handle only that gap.';
				}
				s.lastPass=passed;
			}
			else if (!result.missing) {
				const previousPass=s.lastPass;
				s.lastPass=null;
				repeatedFailure(s,output);
				if (!scope?.task && previousPass && edited && result.node && !s.regression && !s.blocker) {
					s.regression=true;
					s.blocker='Previously passing '+previousPass+' items failed in this rerun.'+(s.failure??'')+
						'Compare the diff since the last pass and fix only what introduced the regression. Keep the added coverage; after passing, deliver against the original requirement.';
				}
				if (!s.failures) s.testEdits=0;
				if (s.testEdits>=3 && !s.testAlert && !s.blocker && (s.target || scope?.task?.codeDelivery)) {
					s.testAlert=true;
					s.blocker='The last '+s.testEdits+' edits touched only tests and the rerun still did not improve.'+(s.failure??'')+
						'Pause editing expected values one by one. First make one independent call to list the minimal input, expectation, actual arguments, and output of the failing group against the original requirement; check shared helpers, data shapes, or units. Do not copy business logic into tests; keep existing coverage. After confirming the divergence, fix and re-verify.';
				}
				if (++s.failures===3) s.hint='Tests keep failing. Independently check the requirement, baseline, and assertion timing, units, and preconditions first, so a wrong test does not break already verified behavior.';
			}
		}
		const task=call.scope?.task;
		if (!task || task.id!==scope?.task?.id || task.revision!==scope.task.revision || scope.root!==call.scope.root) return;
		const book=scope.book;
		const record=book.entry(task,id);
		if(call.mutation && !msg.isError) {
			for(const name of call.files) if(record.names.size<12) record.names.add(name);
			if (record.latest) record.latest={pass:false,dirty:true};
			record.results.length=0;
		}
		if (!call.shell || !scope.root || !d.meta?.cwd) return;
		try { if (relative(realpathSync(scope.root),realpathSync(d.meta.cwd))) return; } catch { return; }
		if (call.exit != null) record.results.push({seq:event.seq, exit:call.exit, output:output.slice(-16384)});
		if (record.results.length>8) record.results.shift();
		if (!result) return;
		const {pass,missing}=result;
		record.latest={seq:event.seq,exitCode:call.exit,...result};
		diag?.append?.({ev:'delivery.test',taskId:task.id,sessionId:id,seq:event.seq,status:missing?'missing':pass?'passed':'failed'});
		if (missing) {
			s.hint='The test log did not show a pass count. Run node --test directly at the project root and keep the terminal summary; do not redirect to a file.';
			return;
		}
		if (task.assigneeId!==scope.memberId) {
			if (pass && task.codeDelivery && task.status==='pending_acceptance') {
				const first=s.review?.id!==task.id || s.review.revision!==task.revision;
				s.review={id:task.id,revision:task.revision};
				const guard=first && book.baseline(task)?.guard;
				if (guard) s.hint='Independent re-verification. '+isolationProbe(guard,task)+'If the measured result differs, return it with the output line. If already covered, reuse the evidence.';
			}
			return;
		}
		if (pass) {
			s.pending=book.save(record,scope.root,event.seq);
			s.hint=contractHint(s,task)+'Use team submit with artifacts and summary to submit the files and test results, and clean up temporary files. Omit verification for ordinary tests without a Git base or named gates. Hand to independent QA.';
		} else if(record.saved) {
			s.hint='Files from the last passing test can be read with team checkpoint by taskId. Check the new failures and assertion basis, keep valid changes, and do not blindly overwrite.';
		} else if(!record.first && record.names.size) {
			s.pending=book.save(record,scope.root,event.seq,false);
			if (result.node && output.includes('SyntaxError:')) s.diagnosis=()=>{
				if (record.first?.seq===event.seq && record.latest?.seq===event.seq)
					return syntaxHint(output,record.first.files,scope.root);
			};
			// A failing test before the first implementation edit is expected in TDD.
			// Keep the evidence without consuming the delivery reminder.
			if (!s.changedTests || s.changedSource || s.failures>1)
				s.hint='First check whether the failed assertion matches the original requirement and interface. team checkpoint can compare files from the first test; a failing snapshot is for diagnosis only.';
		}
	}
	async function nextHint(id, turn) {
		const s=sessions.get(id);
		if(!s || s.turn!==turn) return;
		if(s.pending) {
			const pending=s.pending;
			await pending;
			if (s.pending!==pending || sessions.get(id)!==s) return;
			s.pending=null;
			s.hint=s.diagnosis?.()??s.hint;
			s.diagnosis=null;
		}
		// A later edit in the same tool batch may already have closed the gap.
		if (s.pendingProbe && s.guard && !s.changedTests && !s.blocker && s.hints<3) {
			s.hint=contractHint(s,s.pendingProbe)+'Cover it in this test list; reuse the just-read source and change only differences afterward.';
			s.warnedWrite=true;
		}
		s.pendingProbe=null;
		const blocker=s.blocker;
		const text=blocker ?? s.hint;
		s.blocker=null;
		s.hint=null;
		if(!text || (blocker ? s.alerts>=2 : s.hints>=3)) return;
		if(blocker) s.alerts++;
		else s.hints++;
		diag?.append?.({ev:'delivery.hint',sessionId:id,turn,count:s.hints+s.alerts,reason:blocker?'repeated_failure':'progress'});
		return text;
	}
	return {observe,nextHint,reviewRequest,reviewCorrection,currentTurn:id=>sessions.get(id)?.turn};
}

// Per project, short-lived and bounded. A checkpoint is evidence, never a write or acceptance.
export function deliveryBook(diag) {
	const records=new Map();
	function entry(task,id) {
		const key=JSON.stringify([task.id,task.revision,id]);
		if(!records.has(key)){
			if(records.size>=32) records.delete(records.keys().next().value);
			records.set(key,{taskId:task.id,names:new Set(),results:[]});
		}
		return records.get(key);
	}
	async function save(record,root,seq,passed=true) {
		const files=[];
		let left=256*1024;
		for (const name of record.names) {
			try {
				const {data,sha256}=await workspaceFile(root,name,left);
				left-=data.length;
				files.push({name,sha256,text:data.toString('utf8')});
			} catch { diag?.append?.({ev:'delivery.checkpoint.skip',taskId:record.taskId}); }
		}
		if (files.length && record.latest?.seq===seq) {
			record[passed?'saved':'first']={seq,files,passed};
			if (passed) delete record.first;
			diag?.append?.({ev:'delivery.checkpoint',taskId:record.taskId,seq,files:files.length});
		}
	}
	function review(task,id,proof) {
		const {expected,actual,output}=proof??{};
		const invalid=()=>fail(ERRORS.INVALID_ARGUMENT,'Returning work requires reproduction {expected,actual,output}. Rerun at the project root; output is the full output line containing the actual value, actual is the measured value at the end of that line, and state the basis for the expectation.');
		if (![expected,actual,output].every(v=>typeof v==='string' && v.trim() && v.length<=400 && !/[\r\n]/.test(v))) invalid();
		const run=entry(task,id).results.findLast(r=>r.output.split(/\r?\n/).some(l=>l.trim()===output.trim()));
		const suffix=output.trim().slice(0,-actual.trim().length);
		if (!run || !output.trim().endsWith(actual.trim()) || (suffix && !/[\s:=]$/.test(suffix)) || expected.trim().toLowerCase()===actual.trim().toLowerCase()) invalid();
		return 'QA r'+task.revision+' #'+run.seq+' · exit code '+run.exit+' · expected '+expected.trim()+' · observed '+output.trim();
	}
	function requireTest(task,id) {
		const run=entry(task,id).latest;
		if (run?.dirty) fail(ERRORS.INVALID_STATE,'There were further changes after the test; rerun at the project root.');
		if (run?.missing) fail(ERRORS.INVALID_STATE,'The process returned 0 but no pass count was reported. Run node --test separately at the project root without redirection or filtering, and keep the full terminal test summary.');
		if (run && !run.pass) fail(ERRORS.INVALID_STATE,'The latest test did not pass or had no valid cases. Check assertions and the requirement, then rerun.');
		if (/\bnode\s+--test\b/.test([task.title,task.resultDefinition,...task.qaChecklist].join('\n')) && !run?.node)
			fail(ERRORS.INVALID_STATE,'This version requires the member to run node --test independently at the project root and wait for a fully passing result.');
		if (run?.node && run.pass) return {seq:run.seq,exitCode:run.exitCode};
	}
	async function remember(task,root,name) {
		try {
			const {data,sha256}=await workspaceFile(root,name,128*1024);
			const text=data.toString('utf8');
			entry({id:task.id,revision:0},null).base={name,sha256,text,...dataContract(text,false)};
		} catch { /* No comparable baseline for a new file or when capacity is exceeded. */ }
	}
	return {entry,save,review,requireTest,remember,baseline:task=>entry({id:task.id,revision:0},null).base};
}
