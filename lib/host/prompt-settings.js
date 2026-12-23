import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { DEFAULT_PROMPTS } from '../domain/team-prompts.js';

// Store only modified entries. Unmodified text follows plugin upgrades; the legacy predictionPrompt still acts as the initial configuration.
const maxLength = 4000;
const invalid = () => Object.assign(new Error('Prompt content is invalid.'), {code:'E_INVALID_ARGUMENT',status:400});
function validate(changes) {
	if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw invalid();
	for (const [key,text] of Object.entries(changes)) {
		if (!Object.hasOwn(DEFAULT_PROMPTS,key)) throw invalid();
		if (text !== null && (typeof text !== 'string' || !text.trim() || text.length > maxLength)) throw invalid();
	}
}

export function createPromptSettings({file, predictionPrompt, diag}) {
	const legacy = predictionPrompt?.trim();
	let overrides = {};
	let unreadable = false;
	try {
		const saved = JSON.parse(readFileSync(file,'utf8'));
		validate(saved);
		overrides = saved;
	} catch (error) {
		if (error.code !== 'ENOENT') {
			unreadable = true;
			diag.append({ev:'prompts.read.fail',code:error.code ?? 'parse'});
		}
	}
	const resolve = () => {
		const values = {...DEFAULT_PROMPTS};
		if (legacy) values.prediction = legacy;
		for (const [key,text] of Object.entries(overrides)) values[key] = text ?? DEFAULT_PROMPTS[key];
		return Object.freeze(values);
	};
	let values = resolve();
	const revision = () => createHash('sha256').update(JSON.stringify(values)).digest('hex');
	function snapshot() {
		if (unreadable) throw Object.assign(new Error('Cannot read prompt settings; the original file was kept.'),{code:'E_STORAGE',status:503});
		return {defaults:DEFAULT_PROMPTS, values, revision:revision(), maxLength};
	}
	return {
		get values() { return values; },
		snapshot,
		save(input) {
			if (snapshot().revision !== input?.revision) {
				throw Object.assign(new Error('The prompts were changed in another window; reopen before editing.'),{code:'E_CONFLICT',status:409});
			}
			validate(input.changes);
			const next = {...overrides};
			for (const [key,text] of Object.entries(input.changes)) {
				if (text === null || text.trim() === DEFAULT_PROMPTS[key]) {
					delete next[key];
					// When explicitly restoring the default, do not let old config overwrite the user's choice after restart.
					if (key === 'prediction' && legacy) next[key] = null;
				} else next[key] = text.trim();
			}
			const temp = file+'.'+randomUUID()+'.tmp';
			try {
				writeFileSync(temp, JSON.stringify(next,null,2)+'\n',{encoding:'utf8',mode:0o600,flush:true,flag:'wx'});
				renameSync(temp,file);
			} catch (error) {
				try { unlinkSync(temp); } catch { /* file not created yet */ }
				diag.append({ev:'prompts.write.fail',code:error.code});
				throw Object.assign(new Error('Save failed; the original prompts are unchanged.'),{code:'E_STORAGE',status:503});
			}
			overrides = next;
			values = resolve();
			diag.append({ev:'prompts.saved', keys:Object.keys(input.changes)});
			return snapshot();
		},
	};
}
