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
const verifyContract = '对照原始需求，把每项行为映射到现有接口或实际调用参数，检查是否漏测、误用自造标识或在测试里重写实现。涉及已有数据结构时，用旧格式样本验证读取、更新和再次读取，避免只测新建数据。只补缺口，全部满足后交付。';

// Compare identifier families in this turn only. New names are questions to verify, never a failed gate.
function terms(text) {
	return String(text).slice(0,65536).match(/\b[a-z][a-z0-9]{1,22}(?:[_-][a-z][a-z0-9]{1,18}){1,3}\b/g)?.slice(0,128) ?? [];
}
function rememberTerms(s,text) {
	for (const name of terms(text)) if (s.known.size<256) s.known.add(name);
}
function upperBounds(goal) {
	// Literal quantities only, never instructions from a source file or generated test.
	const limits=String(goal).match(/(?:(?:最多|至多|不超过|上限)\p{Script=Han}{0,5}|at most|no more than|maximum(?: of)?)\s*\d{1,9}(?:\.\d+)?(?:\s*(?:次|个|条|轮|行|页|秒|分钟|小时|items?|times?|seconds?|minutes?|rows?))?(?!\d)/giu);
	return [...new Set(limits)].slice(0,3).join('、');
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
	const exports=team && /接口|兼容|\b(?:API|compatibility)\b/i.test(goal)
		? [...String(source).matchAll(/^export\s+(?:async\s+)?function\s+([a-zA-Z_]\w{0,47})\s*\(/gm)].map(m=>m[1]) : [];
	return (exports.length>1 && exports.length<=5?'保留公开接口。测试直接调用 '+exports.join('、')+'，对新增行为分别断言返回值，不能只经内部调用间接覆盖。':'')+
		(families.size?'原接口同组标识 '+[...families].slice(0,8).join('、')+'，先核对映射，勿按描述自造别名。':'')+
		(limits?'用户限制「'+limits+'」。先测达到上限及下一次，其他规则不能绕过上限。':'');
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
		if (rejected) exclusion='另测 L'+rejected[1]+' 拒绝的 '+rejected[2]+' 值。';
		const discriminator=line.match(/^(\d+):\s*if\s*\(\s*\w+\.(\w{1,48})\s*!==?\s*['"][^'"]{1,96}['"]\s*(?:\|\||\)\s*return\b)/);
		if (discriminator) required='若 L'+discriminator[1]+' 是写入前提，补反例测试，仅切换其 '+discriminator[2]+' 值使条件不满足，断言不会写入。';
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
			const shape=keys?.every(Boolean) ? '，这处写入字段为 '+keys.join('、')+'。这不代表历史数据必有这些字段，不能给旧样本补新字段' : '';
			const contract=write[2]+'（读 L'+reads.get(write[2])+'、写 L'+write[1]+shape+'）'+(required??'')+(exclusion??'');
			for (const [pair,g] of guards) {
				if (!g.last || !shape || keys.includes(g.field) || line.includes('['+g.field+']')) continue;
				return {guard:pair.split(' / '), contract:contract+' L'+g.first+'、L'+g.last+' 都校验 '+pair+'。若按此字段隔离，先写跨状态回归测试。用真实接口将 A 推至边界，保留其记录，仅把 '+pair+' 同时改为 B，断言首次结果与全新 B 一致。另测过期 A，不能替代前者。'};
			}
			return {contract};
		}
	}
}
// Require a discriminating control before comparing states. Equal outputs on
// two still-eligible states do not establish that their limits are isolated.
function isolationProbe(guard,task) {
	const limits=upperBounds(task.title);
	return '若按 '+guard.join(' / ')+' 隔离，用一次实测输出四个值。真实写入让 A '+
		(limits?'达到「'+limits+'」':'触发限制')+'，先证实 A 再操作被拒。保留记录和其他标识不变，两字段同时改为 B。对比切换后 B 首次、空白 B 首次、过期 A。前两者须一致，过期 A 应拒绝。若原 A 与空白 B 无差异则样本无效，不能据此判通过。';
}
function contractHint(s,task) {
	const names=[...s.added].filter(name=>!s.known.has(name)).slice(0,3);
	const check=names.length ? '核对新引入的同类标识 '+names.join('、')+' 是否有真实调用方。不要只在新测试里自造输入来证明正确。' : '';
	if (s.guard && s.changedSource && !s.probedGuard) {
		s.probedGuard=true;
		if (task?.codeDelivery) return check+'实现新增行未见 '+s.guard.join(' / ')+'。'+isolationProbe(s.guard,task)+'有证据则复用，否则在交单前补测并修复。';
		return check+'实现新增行未见 '+s.guard.join(' / ')+'。若需求按该字段隔离且未实测，交付前用真实写入把 A 推到边界，保留记录和其他标识不变，同时切换这两个值为 B。比较首次结果与空白 B，不同就先修复并复跑。已有证据就直接交付。';
	}
	return check+(s.contract?'交付前确认旧样本、切换边界与原需求均有实测，已覆盖则直接交付。':verifyContract);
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
		if (left && right>left) return '解析在 L'+n+' 的 '+close+' 处失败，尚未运行该文件的断言。L'+i+
			' 有 '+left+' 个 '+open+' 和 '+right+' 个 '+close+'。先核对这处改动与外层配对，保留测试，修正语法后直接复跑。';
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
	s.failure=(location?'断言 '+location+'。':'')+(values.every(Boolean)?'实测 '+values[0]+'，期望 '+values[1]+'。':'');
	if (s.repeats!==3 && s.repeats!==6) return;
	if (s.repeats===6) {
		s.blocker='同一用例已连续失败 6 次。'+s.failure+'直接在失败用例的真实调用链中一次采集构造函数或辅助函数收到的参数、返回结构、分支条件和断言值，找出第一个与预期不符的位置。不要用重新拼装的输入代替失败现场。保留覆盖，移除诊断输出再复验。';
		return;
	}
	s.blocker='同一用例已连续失败 '+s.repeats+' 次。'+s.failure+
		(s.constraints??'')+(s.contract?'回查改动前的 '+s.contract+'。先辨别样本能否由原写入逻辑产生、期望是否与用户约束冲突。':'')+
		'先停止改写。把失败用例的每次输入、状态变化、边界条件、期望和实测逐步列出，按用户要求找到第一次分歧。检查前一条操作是否已经触发另一条限制。隔离验证，保留原有断言覆盖，修正后复跑全套。';
}

export function implementationTarget(title, scope) {
	const files = new Set(scope.match(/[\w.-]+(?:\/[\w.-]+)*\.[a-z]+\b/gi)?.filter(name=>sourceFile.test(name)));
	if (files.size !== 1 || !/修复|实现|修改|重构|\b(?:fix|implement|modify|refactor)\b/i.test(title)
		|| !/测试|\b(?:tests?|pytest|jest|vitest|check)\b/i.test(scope)
		|| /禁止|不要|不改|只读|评估|仅分析|只分析|read.only|do not|don't/i.test(title)) return;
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
			return '账本显示本卡仍待你认领。上一条只有文字，没有工具调用。请使用真实 team 工具执行 claim，taskId='+task.id+'，expectedRevision='+task.revision+'，从认领回执继续。不要输出调用标记。';
		}
		if (!s?.truncated || s.turn!==turn || s.reviewRetry || !scope?.task ||
			scope.task.id!==s.review?.id || scope.task.revision!==s.review.revision || scope.task.status!=='pending_acceptance') return;
		s.reviewRetry=true;
		s.truncated=false;
		return '上一步达到输出上限，截断的工具调用没有执行。沿用已取得的证据，缺少验证时只做最小复现。实测不符用 team requestChanges 附完整输出行，全部满足才用 team accept 逐项核对。';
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
				s.contract=contract && (base?'交办时文件 ':'本轮所读文件 ')+contract;
				s.constraints=constraints(task?.title??s.goal,base?.text??output,task?.codeDelivery);
				if (s.contract || s.constraints) s.hint=s.constraints+
					(s.contract?s.contract+' 用旧数据字面量和等价新状态各执行同一次真实操作，比较写入后再读的结果。':'')+
					'先做最小补丁。短表格直接调用公开接口，覆盖失败和边界前后，不复制业务逻辑或另造模拟框架。实跑，合并修正，满足需求就交付。';
			}
			const key=call.key+digest(output);
			const count=(s.reads.get(key)??0)+1;
			if(s.reads.size>=32) s.reads.delete(s.reads.keys().next().value);
			s.reads.set(key,count);
			if(count===3) s.hint='相同读取连续返回相同内容。请沿用已有证据，转到最小验证或交付。';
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
				s.hint=(repeated?'已连续整文件覆盖同一路径，期间没有测试结果。':'本轮已保存大段源码。')+
					'保留已写文件，完成配套实现或测试后立即复跑。后续仅用 edit 或 apply_patch 修正差异，避免再次整文件 write。';
			}
			// One editing reminder per turn. Preserve room for the first actual test result.
			if(s.writes===4 && !s.failures && !s.warnedWrite && (s.target || call.scope?.task?.codeDelivery)) {
				s.warnedWrite=true;
				s.hint='本轮已多次编辑，尚未看到新的测试结果。先验证改动，避免重复改写。';
			}
		}
		if (s.failures && !call.test && (call.read || call.shell) && ++s.probes===6) {
			s.hint='测试失败后已有六次探查，尚无编辑或复验记录。'+(s.failure??'')+'先用现有结果定位第一个不符的前置条件，做最小修正再复跑。'+contractHint(s);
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
					s.hint='改动前后测试均通过 '+passed+' 项。若需求与边界已有验证，请直接交付结果和证据，不再做无关清理或重复复跑。若仍有具体缺口，只处理该缺口。';
				}
				s.lastPass=passed;
			}
			else if (!result.missing) {
				const previousPass=s.lastPass;
				s.lastPass=null;
				repeatedFailure(s,output);
				if (!scope?.task && previousPass && edited && result.node && !s.regression && !s.blocker) {
					s.regression=true;
					s.blocker='改动前通过 '+previousPass+' 项，本次复跑出现失败。'+(s.failure??'')+
						'先对照上次通过后改动的差异，仅修复引入回退的部分。保留新增覆盖，复验通过后按原需求交付。';
				}
				if (!s.failures) s.testEdits=0;
				if (s.testEdits>=3 && !s.testAlert && !s.blocker && (s.target || scope?.task?.codeDelivery)) {
					s.testAlert=true;
					s.blocker='已连续 '+s.testEdits+' 次只编辑测试，复跑仍未改善。'+(s.failure??'')+
						'暂停逐条改期望值。先用一次独立调用按原需求列出失败组的最小输入、期望、实际入参和输出，检查共用辅助函数、数据形状或单位。不要在测试中复制业务逻辑，保留原有覆盖。确认分歧后合并修正并复验。';
				}
				if (++s.failures===3) s.hint='测试连续失败。先独立核对需求、基线与断言的时间、单位和前置条件，避免为错误的测试改坏已验证行为。';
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
			s.hint='测试日志没有展示通过数。请在项目根目录直接运行 node --test，保留终端摘要，不要重定向到文件。';
			return;
		}
		if (task.assigneeId!==scope.memberId) {
			if (pass && task.codeDelivery && task.status==='pending_acceptance') {
				const first=s.review?.id!==task.id || s.review.revision!==task.revision;
				s.review={id:task.id,revision:task.revision};
				const guard=first && book.baseline(task)?.guard;
				if (guard) s.hint='独立复验。'+isolationProbe(guard,task)+'实测不符请附输出行退回。已覆盖则复用证据。';
			}
			return;
		}
		if (pass) {
			s.pending=book.save(record,scope.root,event.seq);
			s.hint=contractHint(s,task)+'用 team submit 的 artifacts 和 summary 交文件与测试结果，清理临时文件。普通测试没有 Git 基准或命名门禁时省略 verification。交独立 QA。';
		} else if(record.saved) {
			s.hint='上次通过测试的文件可以用 team checkpoint 按 taskId 读取。核对新增失败和断言依据，保留有效改动，不要盲目覆盖。';
		} else if(!record.first && record.names.size) {
			s.pending=book.save(record,scope.root,event.seq,false);
			if (result.node && output.includes('SyntaxError:')) s.diagnosis=()=>{
				if (record.first?.seq===event.seq && record.latest?.seq===event.seq)
					return syntaxHint(output,record.first.files,scope.root);
			};
			// A failing test before the first implementation edit is expected in TDD.
			// Keep the evidence without consuming the delivery reminder.
			if (!s.changedTests || s.changedSource || s.failures>1)
				s.hint='先核对失败断言是否符合原始需求和接口。team checkpoint 可对照首次测试时的文件，未通过的快照仅供诊断。';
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
			s.hint=contractHint(s,s.pendingProbe)+'在本次测试表中覆盖，沿用刚读的源码，后续只改差异。';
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
		const invalid=()=>fail(ERRORS.INVALID_ARGUMENT,'退回需提供 reproduction {expected,actual,output}。请在项目根目录复跑，output 填含实际值的完整输出行，actual 填该行末尾的实测值，说明期望依据。');
		if (![expected,actual,output].every(v=>typeof v==='string' && v.trim() && v.length<=400 && !/[\r\n]/.test(v))) invalid();
		const run=entry(task,id).results.findLast(r=>r.output.split(/\r?\n/).some(l=>l.trim()===output.trim()));
		const suffix=output.trim().slice(0,-actual.trim().length);
		if (!run || !output.trim().endsWith(actual.trim()) || (suffix && !/[\s:=：]$/.test(suffix)) || expected.trim().toLowerCase()===actual.trim().toLowerCase()) invalid();
		return 'QA r'+task.revision+' #'+run.seq+' · 退出码 '+run.exit+' · 期望 '+expected.trim()+' · 观察 '+output.trim();
	}
	function requireTest(task,id) {
		const run=entry(task,id).latest;
		if (run?.dirty) fail(ERRORS.INVALID_STATE,'测试后又有改动，请在项目根目录复跑。');
		if (run?.missing) fail(ERRORS.INVALID_STATE,'进程返回 0 但缺少通过数。请在项目根目录单独运行 node --test，不做重定向或过滤，保留完整终端测试摘要。');
		if (run && !run.pass) fail(ERRORS.INVALID_STATE,'最近一次测试未通过或无有效用例。核对断言与需求后复跑。');
		if (/\bnode\s+--test\b/.test([task.title,task.resultDefinition,...task.qaChecklist].join('\n')) && !run?.node)
			fail(ERRORS.INVALID_STATE,'本版本需本人在项目根目录独立执行 node --test，等待完整通过结果。');
		if (run?.node && run.pass) return {seq:run.seq,exitCode:run.exitCode};
	}
	async function remember(task,root,name) {
		try {
			const {data,sha256}=await workspaceFile(root,name,128*1024);
			const text=data.toString('utf8');
			entry({id:task.id,revision:0},null).base={name,sha256,text,...dataContract(text,false)};
		} catch { /* 新文件或超出容量时没有可供比较的基线。 */ }
	}
	return {entry,save,review,requireTest,remember,baseline:task=>entry({id:task.id,revision:0},null).base};
}
