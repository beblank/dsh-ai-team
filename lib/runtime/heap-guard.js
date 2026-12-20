import v8 from 'node:v8';

// 同一宿主下所有项目共享 V8 堆。只中止可重算的建议，不中断成员回合或更改项目运行态。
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
		// 单次 GC 前的尖峰不触发暂停。接近堆上限时立即拦住下一批。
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
