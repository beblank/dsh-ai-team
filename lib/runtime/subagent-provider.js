/**
 * 解析「用哪个 subagent provider 启动成员会话」。
 *
 * 实机事故（issue #1 借楼，DSH 0.2.2-rc.2）：`SubagentRuntime` 没有 `list()`，而插件
 * 用 `(subagents.list?.() ?? [])[0]` 取名字，拿到 `undefined`，`MemberRuntime.activate`
 * 直接判 `E_RUNTIME_UNAVAILABLE: no subagent provider or parent Agent is available`。
 * 0.4.79 只修了「判空→503」那一处探测，这五处取值仍在，于是激活全挂。
 *
 * 规则：先信配置，再信 `list()`（rc.1 及更早），最后用 `getProvider()` 验证候选名
 * （rc.2 起只剩这个方法），默认候选是 dsh-base 里注册的 `spawn`。
 */

export const DEFAULT_SUBAGENT_PROVIDER = 'spawn';

/** 派发只取首个候选。诊断复用相同的查询顺序，但只报告宿主确认过的名称。 */
function* subagentProviders(subagents, preferred, allowUnverified = false) {
	if (subagents == null) return;
	const candidates = new Set();
	if (typeof preferred === 'string' && preferred.trim() !== '') candidates.add(preferred.trim());
	let listed = [];
	if (typeof subagents.list === 'function') {
		try {
			const names = subagents.list();
			if (Array.isArray(names)) listed = names.filter(name => typeof name === 'string' && name.trim() !== '');
			for (const name of listed) candidates.add(name);
		} catch {
			// list() 存在但抛错：当作枚举不到，继续用候选名验证。
		}
	}
	candidates.add(DEFAULT_SUBAGENT_PROVIDER);
	for (const name of candidates) {
		if (typeof subagents.getProvider !== 'function') {
			// 无法验证时，保留旧宿主由 startActivation 作最终判定的行为。
			if (allowUnverified || listed.includes(name)) yield { name };
			continue;
		}
		try {
			const provider = subagents.getProvider(name);
			if (provider != null) yield { name, provider };
		} catch {
			// 单个候选查询失败不影响其它候选。
		}
	}
}

export function resolveSubagentProviderName(subagents, preferred) {
	return subagentProviders(subagents, preferred, true).next().value?.name;
}

export function describeSubagentProviders(subagents, preferred) {
	const providerCaps = Array.from(subagentProviders(subagents, preferred), ({ name, provider }) => ({
		name,
		capabilities: provider?.capabilities ?? null,
		inheritsParentContext: provider?.inheritsParentContext ?? null,
		continuable: provider?.continuable ?? (typeof provider?.prepareContinuable === 'function'),
		start: typeof provider?.start === 'function',
	}));
	return { providers: providerCaps.map(item => item.name), providerCaps };
}

/**
 * 成员是否因「运行时/提供方不可用」失败——这类失败与任务无关，运行时恢复后应当自动重试。
 * @param {{status?: string, lastFailure?: {message?: string|null, category?: string}|null}} member
 */
export function isRuntimeUnavailableFailure(member) {
	if (member === null || typeof member !== 'object' || member.status !== 'failed') return false;
	const failure = member.lastFailure;
	if (failure === null || typeof failure !== 'object') return false;
	const text = `${failure.category ?? ''} ${failure.message ?? ''}`;
	return /E_RUNTIME_UNAVAILABLE|no subagent provider|no subagent provider or parent Agent/i.test(text);
}
