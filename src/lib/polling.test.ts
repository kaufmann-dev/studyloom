import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPoller } from './polling';

describe('Polling', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('goes on when an overtaken run ends after the newer one', async () => {
		const runs: ((again: boolean) => void)[] = [];
		const poller = createPoller(() => new Promise<boolean>((resolve) => runs.push(resolve)), 100);
		const slow = poller.run();
		const newer = poller.run(true);
		runs[1](true);
		await newer;
		runs[0](false);
		await slow;
		await vi.advanceTimersByTimeAsync(100);
		expect(runs).toHaveLength(3);
		poller.stop();
	});
});
