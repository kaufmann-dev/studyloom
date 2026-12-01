import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_MS, NOISE_LEVEL, OutputKeeper } from './output-keeper';

/** Stand-ins for the audio contexts a keeper opens, with every source they started. */
function contexts() {
	const opened: {
		resume: ReturnType<typeof vi.fn>;
		suspend: ReturnType<typeof vi.fn>;
		close: ReturnType<typeof vi.fn>;
		sources: { loop: boolean; samples: Float32Array }[];
	}[] = [];
	const create = () => {
		const sources: { loop: boolean; samples: Float32Array }[] = [];
		const context = {
			sampleRate: 1000,
			destination: {},
			resume: vi.fn(async () => {}),
			suspend: vi.fn(async () => {}),
			close: vi.fn(async () => {}),
			sources,
			createBuffer: (_channels: number, length: number) => {
				const data = new Float32Array(length);
				return { getChannelData: () => data };
			},
			createBufferSource() {
				const source = {
					buffer: null as null | { getChannelData: () => Float32Array },
					loop: false,
					connect: () => {},
					start: () => sources.push({ loop: source.loop, samples: source.buffer!.getChannelData() })
				};
				return source;
			}
		};
		opened.push(context);
		return context as unknown as AudioContext;
	};
	return { opened, create };
}

describe('Output keeper', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('loops one inaudible but non-silent signal however often it is touched', () => {
		const { opened, create } = contexts();
		const keeper = new OutputKeeper(create);
		keeper.touch();
		keeper.touch();
		expect(opened).toHaveLength(1);
		expect(opened[0].sources).toHaveLength(1);
		const [{ loop, samples }] = opened[0].sources;
		expect(loop).toBe(true);
		expect(samples).toHaveLength(2000);
		const peak = Math.max(...samples.map(Math.abs));
		expect(peak).toBeGreaterThan(0);
		expect(peak).toBeLessThanOrEqual(NOISE_LEVEL * 1.001);
		keeper.release();
	});
	it('sleeps when idle and wakes on the next touch', () => {
		const { opened, create } = contexts();
		const keeper = new OutputKeeper(create);
		keeper.touch();
		vi.advanceTimersByTime(IDLE_MS - 1);
		keeper.touch();
		vi.advanceTimersByTime(IDLE_MS - 1);
		expect(opened[0].suspend).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(opened[0].suspend).toHaveBeenCalledTimes(1);
		keeper.touch();
		expect(opened).toHaveLength(1);
		expect(opened[0].resume).toHaveBeenCalledTimes(3);
		keeper.release();
	});
	it('closes on release and opens again when touched later', () => {
		const { opened, create } = contexts();
		const keeper = new OutputKeeper(create);
		keeper.touch();
		keeper.release();
		expect(opened[0].close).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(IDLE_MS);
		expect(opened[0].suspend).not.toHaveBeenCalled();
		keeper.touch();
		expect(opened).toHaveLength(2);
		keeper.release();
	});
});
