import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

// These are projections of the session, not changes to the immutable header.
// Keep the last selection for history opened without a live Agent.
export function capabilityEvent({ type, data }) {
	if (!data) return;
	if (type === 'agent-preset/selected') return { preset: data.agentPreset };
	if (type === 'sandbox/mode') return { sandbox: data.mode };
	if (type === 'workspace-root/change') return { cwd: data.cwd, remote: Boolean(data.host) };
}

// Never instantiate an Agent to inspect it. In particular, the unscoped registry
// contains tools the chat preset cannot call. An unknown list differs from [].
export function sessionEnvironment(service, id, log) {
	const read = (field, fn) => {
		try { return fn(); }
		catch { log?.({ ev: 'next.capability.fail', sessionId: id, field }); }
	};
	const agent = read('agent', () => service('agents')?.get?.(id));
	const session = agent?.session ?? read('session', () => service('sessions')?.get?.(id));
	const presets = read('presets', () => service('agentPresets'));
	const policy = read('policy', () => service('sandboxPolicy'));
	const directory = read('directory', () => service('workingDirectory'));
	const preset = agent && read('preset', () => presets?.composedPreset?.(agent.ctx));
	const definitions = agent && read('tools', () => service('tools')?.getAll?.(agent));
	return {
		preset: preset ?? (session && read('selection', () => presets?.presetForSession?.(session))),
		tools: Array.isArray(definitions) ? [...new Set(definitions.map(t => t?.name).filter(name=>typeof name==='string' && name))].sort() : null,
		sandbox: session && read('sandbox', () => policy?.overrideOf?.(session) ?? policy?.defaultMode),
		cwd: session && read('cwd', () => directory?.get?.(session)),
		remote: session && directory?.host ? read('host', () => Boolean(directory.host(session))) : undefined,
	};
}

export async function sessionCapabilities(header = {}, live, recorded) {
	const preset = live?.preset ?? recorded?.preset ?? header?.agentPreset;
	const cwd = live?.cwd ?? recorded?.cwd ?? header?.cwd;
	const sandbox = live?.sandbox ?? recorded?.sandbox;
	const remote = live?.remote ?? recorded?.remote;
	const tools = live?.tools ?? null;
	const workspace = remote ? 'remote' : typeof cwd!=='string' || !isAbsolute(cwd) ? 'missing'
		: await stat(cwd).then(s => s.isDirectory(), () => false) ? 'available' : 'unavailable';
	// Only capability metadata is sent to the model. Never include local paths,
	// tool schemas, invocation data, or another session's default preset.
	const capabilities = { preset, sandbox, workspace, tools };
	const directory = workspace === 'available' && !webOnly(capabilities) ? cwd : undefined;
	return { directory, capabilities };
}

export const capabilityRule = [
	'capabilities 是本会话当前约束，优先于历史工具记录和项目示例。tools 是可直接调用的工具名，null 表示未知，空列表表示没有工具。工具可见不代表已获授权。',
	'只建议现在能做的事。内置 chat 只能对话和用所列网页工具。若目标需要本地修改或执行，先给出可在对话里交付的具体方案、差异或验证命令，并说明用户在项目目录新建标准模式会话后如何复验。纯问答不提示切换。',
	'只读时不要求写入。目录 missing 或 unavailable 时先定位正确项目，不虚构路径。remote 不等于本地。run_code 只表示程序入口，不臆测其下工具。保留原有停手条件、决定权和静默规则。',
].join('\n');

function webOnly({preset,tools}) {
	return preset === 'chat' || tools?.every(name => name === 'web_search' || name === 'web_fetch');
}

// A forecast can omit or understate its requirements. Check each requested
// action as well, including drafts from routes without a structured forecast.
// A command inside a handoff or explanation is not an instruction to run it.
const explanation = /^(?:请|先|只|仅|再|帮我)*(?:给出|给我(?!执行|运行|修改|写入|跑)|提供|列出|解释|说明|展示|写清|写明|告诉我|如何|怎么)|^(?:please\s+)?(?:show|explain|give|provide|list|describe|tell|how to)\b/iu;
const prohibited = /^(?:请|先|再)*(?:不必|不要|无需|别|不执行|不修改)|^(?:please\s+)?(?:do not|don't|without)\b/iu;

function requestedActions(text, requires) {
	const need = new Set(Array.isArray(requires) ? requires : []);
	const clauses = text.replace(/「[^」]*」|“[^”]*”/gu, quote => /\.[a-z]{1,8}[」”]$/iu.test(quote) ? quote : '…')
		.split(/[，,。；;！？!?\n]|\.(?=\s)/u)
		.flatMap(raw => {
			const clause = raw.trim();
			// Keep a compound example together ("show how to edit and run").
			if ((explanation.test(clause) || /^(?:请|先)?给我/u.test(clause)) && /的(?:方案|步骤|命令|补丁|方法)$|\bhow to\b/iu.test(clause)) return [];
			return clause.split(/然后|接着|并且?|再(?=直接|执行|运行|修改|写入|跑)|\b(?:and then|then|and)\b/iu);
		});
	for (const clause of clauses) {
		const part = clause.trim();
		if (!part || explanation.test(part) || prohibited.test(part)) continue;
		if (/(?:读取|打开|查看|核对|检查|\b(?:read|open|inspect)\b).{0,36}(?:文件|源码|仓库|项目目录|\bfile\b|\.[a-z]{1,8}\b)/iu.test(part)) need.add('read');
		if (/(?:修改|改动|写入|补上|修复|\b(?:edit|write|patch|fix)\b).{0,36}(?:文件|代码|仓库|项目|脚本|函数|测试|源码|bug|\bfile\b|\.[a-z]{1,8}\b)|(?:文件|代码|\.[a-z]{1,8}\b).{0,18}(?:改成|改为|写入)/iu.test(part)) need.add('write');
		if (/(?:运行|执行|跑(?:一下|一遍|完)?)(?:.{0,12}(?:测试|命令|脚本|回归|单测)|[\s`a-z])|\b(?:run|execute)\s/iu.test(part)) need.add('run');
		if (/(?:使用|调用|用)\s*`?team\b|(?:建卡|派单|创建任务卡)|\b(?:use|call)\s+`?team\b/iu.test(part)) need.add('team');
	}
	return need;
}

export function fitSuggestion(text, capabilities, requires) {
	if (!text || !capabilities) return text;
	const {tools,sandbox,workspace}=capabilities;
	const program=tools?.includes('run_code');
	const canUse=names=>!webOnly(capabilities) && (!tools || program || tools.some(name=>names.includes(name)));
	const need = requestedActions(text, requires);
	const edit = need.has('write'), run = need.has('run');
	const missingTeam = need.has('team') && (webOnly(capabilities) || !tools?.includes('team'));
	const missing = (edit && (sandbox==='read-only' || !canUse(['edit','write','apply_patch','bash','pwsh','shell'])))
		|| (run && !canUse(['pwsh','bash','shell','terminal','powershell']))
		|| (need.has('read') && !canUse(['read','read_file','bash','pwsh','shell'])) || missingTeam;
	const noDirectory = (run || edit || need.has('read')) && ['missing','unavailable'].includes(workspace);
	if (!missing && !noDirectory) return text;
	const zh=/\p{Script=Han}/u.test(text);
	const topic=text.trim().replace(/[。，,.！! ]+$/u,'');
	if(!webOnly(capabilities) && (noDirectory || sandbox==='read-only' && edit)){
		return capabilityDraft(capabilities,topic,zh,true);
	}
	const target=missingTeam ? (zh?'文渊阁团队':'the team') : (zh?'项目的标准模式会话':'a new Standard session in the project');
	return zh ? '给我一条可复制到'+target+'的指令，写清如何验证「'+topic+'」。'
		: 'Prepare a handoff for '+target+' on “'+topic+'” with checks and expected results.';
}

// Local mode must remain model-free. A project artifact or a command supplied
// by the user grounds a handoff. A mode alone is no reason to redirect a Q&A.
export function capabilityDraft(capabilities, topic, zh, needsProject) {
	if (!capabilities) return;
	const { sandbox, workspace } = capabilities;
	if (webOnly(capabilities) && needsProject) return zh
		? '针对「'+topic+'」，给出最小改动和验收命令，写清我在项目目录新建标准模式会话后怎么验证。'
		: 'For “'+topic+'”, give me the minimal change and checks to run in a new Standard session in the project directory.';
	if (needsProject && (workspace === 'missing' || workspace === 'unavailable')) return zh
		? '针对「'+topic+'」，告诉我该打开哪个项目目录、用什么文件确认位置，再给出验证步骤。'
		: 'For “'+topic+'”, identify the project directory by its files and give me the verification steps.';
	if (needsProject && sandbox === 'read-only') return zh
		? '只读核对「'+topic+'」，列出最小改动、验证命令和预期结果，先别写入。'
		: 'Review “'+topic+'” read-only. Show the minimal diff, checks and expected results without writing files.';
	if (webOnly(capabilities)) return zh
		? '结合已有信息回答「'+topic+'」，给出可以核对的依据，并指出还不能确定的部分。'
		: 'Answer “'+topic+'” from available evidence and distinguish what is still uncertain.';
	if (needsProject && workspace==='available' && capabilities.tools?.some(name=>['pwsh','bash','shell','run_code'].includes(name))) return zh
		? '围绕「'+topic+'」，按项目规范选一个能验证目标的用例，给出预期结果和复验方法。'
		: 'For “'+topic+'”, use the project conventions to give me a test case, its expected result and how to verify it.';
}
