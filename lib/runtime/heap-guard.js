import v8 from 'node:v8';

// All projects in the same host share the V8 heap. Abort only recomputable suggestions; never interrupt a member turn or change project run state.
export function watchHeap({ diag, onChange, read = () => v8.getHeapStatistics() }) {
	let active = false;
	let high = 0;
	let low = 0;
	let suggestions = new AbortController();
	const sample = () => {
		const { used_heap_size: used, heap_size_limit: limit } = read();
		const ratio = used / limit;
		high = ratio >= 0.75 ? high + 1 : 0;
		low = ratio <= 0.60 ? low + 1 : 0;
		// A spike before a single GC does not trigger a pause. Near the heap limit, block the next batch immediately.
		if (active ? low < 3 : high < 2 && ratio < 0.85) return;
		active = !active;
		if (active) suggestions.abort();
		else suggestions = new AbortController();
		diag.append({ ev: active ? 'heap.pressure' : 'heap.recovered', used, limit });
		onChange(active);
	};
	const timer = setInterval(sample, 5_000);
	timer.unref?.();
	return {
		get active() { return active; },
		get signal() { return suggestions.signal; },
		sample,
		dispose() { clearInterval(timer); suggestions.abort(); },
	};
}
