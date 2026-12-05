/** Rate of every clip the study session streams: signed 16-bit mono PCM. */
const SAMPLE_RATE = 24_000;
const LEAD_SECONDS = 0.05;

/**
 * Plays streamed PCM clips gaplessly: each frame is scheduled right after the previous one,
 * and a clip counts as played once its last frame has finished sounding.
 */
export class PcmPlayer {
	private next = 0;
	private sources = new Set<AudioBufferSourceNode>();
	private clip: string | undefined;
	private ending: string | undefined;
	/** Samples of the current clip received so far. */
	private received = 0;
	/**
	 * Where the current clip's frames were scheduled from: its first frame, and every frame that
	 * arrived after the previous one had finished, which leaves a gap.
	 */
	private runs: { at: number; offset: number }[] = [];
	constructor(
		private readonly context: BaseAudioContext,
		private readonly onDrained: (clip: string) => void
	) {}
	begin(clip: string) {
		this.clip = clip;
		this.ending = undefined;
		this.received = 0;
		this.runs = [];
	}
	push(bytes: ArrayBuffer) {
		if (!this.clip || bytes.byteLength < 2) return;
		const samples = new Int16Array(bytes, 0, Math.floor(bytes.byteLength / 2));
		const buffer = this.context.createBuffer(1, samples.length, SAMPLE_RATE);
		const channel = buffer.getChannelData(0);
		for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
		const source = this.context.createBufferSource();
		source.buffer = buffer;
		source.connect(this.context.destination);
		const at = Math.max(this.next, this.context.currentTime + LEAD_SECONDS);
		source.start(at);
		if (!this.runs.length || at > this.next) this.runs.push({ at, offset: this.received });
		this.received += samples.length;
		this.next = at + buffer.duration;
		this.sources.add(source);
		source.onended = () => {
			this.sources.delete(source);
			this.settle();
		};
	}
	/** How much of the current clip has arrived, in milliseconds. */
	receivedMs() {
		return (this.received / SAMPLE_RATE) * 1000;
	}
	/**
	 * How far the current clip has sounded, in milliseconds, or -1 before it starts. During a gap
	 * it stays where the audio stopped.
	 */
	positionMs() {
		const now = this.context.currentTime;
		const index = this.runs.findLastIndex((run) => run.at <= now);
		if (index < 0) return -1;
		const run = this.runs[index];
		const end = this.runs[index + 1]?.offset ?? this.received;
		return (Math.min(run.offset + (now - run.at) * SAMPLE_RATE, end) / SAMPLE_RATE) * 1000;
	}
	/** No more audio follows for this clip; `onDrained` fires once it has played out. */
	finish(clip: string) {
		if (clip !== this.clip) return;
		this.ending = clip;
		this.settle();
	}
	/** Silences everything at once and ignores the rest of the current clip. */
	stop() {
		for (const source of this.sources) {
			source.onended = null;
			source.stop();
		}
		this.sources.clear();
		this.clip = this.ending = undefined;
		this.next = 0;
		this.received = 0;
		this.runs = [];
	}
	/** A short cue that the tutor is listening now. */
	beep() {
		const oscillator = this.context.createOscillator();
		const gain = this.context.createGain();
		oscillator.frequency.value = 880;
		gain.gain.setValueAtTime(0.15, this.context.currentTime);
		gain.gain.exponentialRampToValueAtTime(0.001, this.context.currentTime + 0.15);
		oscillator.connect(gain).connect(this.context.destination);
		oscillator.start();
		oscillator.stop(this.context.currentTime + 0.15);
	}
	private settle() {
		if (!this.ending || this.sources.size) return;
		const clip = this.ending;
		this.clip = this.ending = undefined;
		this.onDrained(clip);
	}
}
