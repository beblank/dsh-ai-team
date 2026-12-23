/**
 * Member shell risk guard.
 *
 * Real incident: a member misread the project name `localservice` as "Windows background service", wrote
 * `tools/serve.ps1` in the workspace, then used `Start-Process -WindowStyle Hidden -ExecutionPolicy Bypass`
 * to start a hidden-window long-running process — exactly the most antivirus-sensitive combination (hidden PowerShell + auto-start
 * script + local listener), so the user's machine flagged it.
 *
 * The plugin gives members full-access (a product premise), but "quietly starting a hidden background process" must not be default behavior.
 * Here we attach a guard on `tools.guard`:
 * - `warn` (default): log a visible `.fail` diagnostic line and allow;
 * - `block`: reject the tool call outright and return the reason to the member;
 * - `off`: no involvement.
 *
 * Applies only to **team member sessions**: Human's own sessions and host sessions are unaffected.
 */

/** High-risk command signatures: hidden-window background processes, execution-policy bypass, scheduled task/service registration, piping downloads into execution. */
const PATTERNS = [
	{ id: 'hidden-window', re: /-windowstyle\s+hidden|-w\s+hidden/i, reason: 'Starting a process in a hidden window (a high-risk antivirus signature)' },
	{ id: 'bypass-policy', re: /-executionpolicy\s+bypass/i, reason: 'Bypassing the PowerShell execution policy' },
	{ id: 'encoded-command', re: /-(encodedcommand|enc)\s+[A-Za-z0-9+/=]{40,}/i, reason: 'Executing a Base64-encoded command' },
	{ id: 'persist-service', re: /\b(sc\s+create|new-service|schtasks\s+\/create|reg\s+add\s+[^\n]*\\run)\b/i, reason: 'Registering a system service/scheduled task/startup entry' },
	{ id: 'pipe-to-shell', re: /\b(curl|wget|invoke-webrequest|iwr)\b[^\n|]*\|\s*(sh|bash|powershell|pwsh)\b/i, reason: 'Piping downloaded content directly to a shell for execution' },
	{ id: 'script-host', re: /\b(wscript|cscript|mshta)\b/i, reason: 'Executing through a script host (wscript/cscript/mshta)' },
];

/**
 * Check whether a shell command matches a high-risk signature.
 * @returns {{ id: string, reason: string, excerpt: string } | null}
 */
export function inspectShellCommand(command) {
	if (typeof command !== 'string' || command.trim() === '') return null;
	const text = command.replace(/\s+/g, ' ');
	for (const pattern of PATTERNS) {
		if (!pattern.re.test(text)) continue;
		const at = text.search(pattern.re);
		const excerpt = text.slice(Math.max(0, at - 40), Math.min(text.length, at + 120));
		return { id: pattern.id, reason: pattern.reason, excerpt };
	}
	return null;
}

/** Extract strings that may carry commands from tool input. */
export function commandOfToolCall(name, args) {
	if (typeof name !== 'string') return '';
	const fields = Array.isArray(args) ? [] : Object.entries(args ?? {});
	const keys = ['command', 'cmd', 'script', 'code', 'input', 'args'];
	for (const [key, value] of fields) {
		if (typeof value !== 'string' || value === '') continue;
		if (keys.includes(key)) return value;
	}
	// Some shell tools put commands in array arguments.
	for (const [, value] of fields) {
		if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value.join(' ');
	}
	return '';
}

const SHELL_TOOLS = new Set(['pwsh', 'shell', 'bash', 'terminal', 'run_code', 'powershell']);

/**
 * Register the guard. Applies only to member sessions; returns a disposer.
 *
 * @param {object} options
 * @param {object} options.tools `ctx.tools`
 * @param {() => Set<string>} options.memberSessions set of current team member session ids
 * @param {(row: object) => void} options.diag
 * @param {'off'|'warn'|'block'} options.mode
 */
export function registerShellGuard({ tools, memberSessions, diag, mode = 'warn' }) {
	if (mode === 'off') return () => {};
	if (tools === undefined || typeof tools.guard !== 'function') return () => {};
	return tools.guard((execution) => {
		try {
			const name = execution?.name;
			if (!SHELL_TOOLS.has(String(name))) return undefined;
			const sessionId = execution?.agent?.id;
			const members = memberSessions();
			if (typeof sessionId !== 'string' || !members.has(sessionId)) return undefined;
			const command = commandOfToolCall(name, execution?.arguments);
			const hit = inspectShellCommand(command);
			if (hit === null) return undefined;
			diag?.append?.({
				ev: 'member.shell-risk.fail',
				memberId: null,
				sessionId,
				tool: String(name),
				pattern: hit.id,
				action: mode,
				excerpt: hit.excerpt,
			});
			if (mode === 'block') {
				return `Blocked: ${hit.reason}. To start a background process, ask the Human for explicit authorization to run it manually, or use a visible window.`;
			}
			return undefined;
		} catch {
			// A guard error must never block a tool call.
			return undefined;
		}
	});
}
