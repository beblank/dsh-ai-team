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
	'capabilities are the session\'s current constraints and take precedence over historical tool records and project examples. tools are tool names you can call directly; null means unknown and an empty list means no tools. A visible tool does not mean it is authorized.',
	'Suggest only what can be done now. The built-in chat preset can only chat and use the listed web tools. If the goal needs local modification or execution, first give a concrete plan, diff, or verification command deliverable in chat, and explain how to re-verify after the user creates a Standard session in the project directory. Do not suggest switching for pure Q&A.',
	'Read-only mode does not require writing. If the directory is missing or unavailable, first locate the right project and do not invent paths. remote is not the same as local. run_code only means a program entry point; do not assume tools beneath it. Keep existing stop conditions, decision authority, and silence rules.',
].join('\n');

function webOnly({preset,tools}) {
	return preset === 'chat' || tools?.every(name => name === 'web_search' || name === 'web_fetch');
}

// A forecast can omit or understate its requirements. Check each requested
// action as well, including drafts from routes without a structured forecast.
// A command inside a handoff or explanation is not an instruction to run it.
const explanation = /^(?:please\s+)?(?:show|explain|give|provide|list|describe|tell|how to)\b/iu;
const prohibited = /^(?:please\s+)?(?:do not|don't|without)\b/iu;

function requestedActions(text, requires) {
	const need = new Set(Array.isArray(requires) ? requires : []);
	const clauses = text.replace(/"[^"]*"|“[^”]*”/gu, quote => /\.[a-z]{1,8}["”]$/iu.test(quote) ? quote : '…')
		.split(/[;,!?\n]|\.(?=\s)/u)
		.flatMap(raw => {
			const clause = raw.trim();
			// Keep a compound example together ("show how to edit and run").
			if (explanation.test(clause) && /\bhow to\b/iu.test(clause)) return [];
			return clause.split(/\b(?:and then|then|and)\b/iu);
		});
	for (const clause of clauses) {
		const part = clause.trim();
		if (!part || explanation.test(part) || prohibited.test(part)) continue;
		if (/(?:read|open|inspect).{0,36}(?:\bfile\b|\.[a-z]{1,8}\b)/iu.test(part)) need.add('read');
		if (/(?:edit|write|patch|fix|modify|change|update).{0,36}(?:(?:file|code|repo|project|script|function|test|source|bug)\b|\.[a-z]{1,8}\b)|(?:\bfile\b|\bcode\b|\.[a-z]{1,8}\b).{0,18}(?:change(?:d)? to|update|write)/iu.test(part)) need.add('write');
		if (/\b(?:run|execute)\s/iu.test(part)) need.add('run');
		if (/\b(?:use|call)\s+`?team\b|\bcreate (?:a )?task\b/iu.test(part)) need.add('team');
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
	const topic=text.trim().replace(/[.,!?\s]+$/u,'');
	if(!webOnly(capabilities) && (noDirectory || sandbox==='read-only' && edit)){
		return capabilityDraft(capabilities,topic,false,true);
	}
	const target=missingTeam ? 'the team' : 'a new Standard session in the project';
	return 'Prepare a handoff for '+target+' on “'+topic+'” with checks and expected results.';
}

// Local mode must remain model-free. A project artifact or a command supplied
// by the user grounds a handoff. A mode alone is no reason to redirect a Q&A.
export function capabilityDraft(capabilities, topic, zh, needsProject) {
	if (!capabilities) return;
	const { sandbox, workspace } = capabilities;
	if (webOnly(capabilities) && needsProject) return 'For “'+topic+'”, give me the minimal change and checks to run in a new Standard session in the project directory.';
	if (needsProject && (workspace === 'missing' || workspace === 'unavailable')) return 'For “'+topic+'”, identify the project directory by its files and give me the verification steps.';
	if (needsProject && sandbox === 'read-only') return 'Review “'+topic+'” read-only. Show the minimal diff, checks and expected results without writing files.';
	if (webOnly(capabilities)) return 'Answer “'+topic+'” from available evidence and distinguish what is still uncertain.';
	if (needsProject && workspace==='available' && capabilities.tools?.some(name=>['pwsh','bash','shell','run_code'].includes(name))) return 'For “'+topic+'”, use the project conventions to give me a test case, its expected result and how to verify it.';
}
