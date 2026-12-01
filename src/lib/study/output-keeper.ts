/** Uniform noise at -80 dBFS: far below what can be heard next to speech. */
export const NOISE_LEVEL = 1e-4;
const NOISE_SECONDS = 2;
/** Without a sign of the learner for this long, the output may sleep again. */
export const IDLE_MS = 5 * 60_000;

/**
 * Keeps the audio output awake between clips. Bluetooth devices power down in silence and lose
 * the first second or two of whatever plays next. The signal is faint noise because Chromium
 * stops the output of a context that renders only zeros, and some devices treat pure silence
 * as a reason to sleep.
 */
export class OutputKeeper {
	#context?: AudioContext;
	#idle?: ReturnType<typeof setTimeout>;
	readonly #create: () => AudioContext;

	constructor(create = () => new AudioContext({ latencyHint: 'playback' })) {
		this.#create = create;
	}
	/** Wakes the output, or keeps it awake for a while longer. */
	touch() {
		const context = (this.#context ??= this.#start());
		// Before the first click a browser may refuse; the next touch tries again.
		void context.resume().catch(() => {});
		clearTimeout(this.#idle);
		this.#idle = setTimeout(() => void context.suspend().catch(() => {}), IDLE_MS);
	}
	/** Lets go of the output; a later touch takes it again. */
	release() {
		clearTimeout(this.#idle);
		void this.#context?.close().catch(() => {});
		this.#context = undefined;
	}
	#start() {
		const context = this.#create();
		const length = Math.round(NOISE_SECONDS * context.sampleRate);
		const buffer = context.createBuffer(1, length, context.sampleRate);
		const samples = buffer.getChannelData(0);
		for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * NOISE_LEVEL;
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.loop = true;
		source.connect(context.destination);
		source.start();
		return context;
	}
}
