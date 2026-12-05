import type { Attachment } from 'svelte/attachments';
import type { AudioInfo } from './domain';
import { nextStart, previousStart, readAlongView, unitAt } from './read-along';
import { PLAYBACK_RATES } from './study/lesson.svelte';

const PLAYER_SETTINGS = 'studyloom:audio-summary-player';

/**
 * Clicking a sentence (an element with `data-unit`) plays from there. Selecting text or pressing
 * a control does not; the keyboard reaches the same places through the player.
 */
export const playOnClick =
	(play: (unit: number) => void): Attachment<HTMLElement> =>
	(node) => {
		const click = (event: MouseEvent) => {
			const target = event.target as HTMLElement;
			if (target.closest('button, a') || window.getSelection()?.isCollapsed === false) return;
			const unit = target.closest<HTMLElement>('[data-unit]')?.dataset.unit;
			if (unit !== undefined) play(Number(unit));
		};
		node.addEventListener('click', click);
		return () => node.removeEventListener('click', click);
	};

/**
 * Plays an audio summary and says which sentence is being spoken. While it follows along, every
 * new sentence is revealed; scrolling by hand stops that until the listener asks for it again.
 */
export class ReadAlong {
	readonly #view: ReturnType<typeof readAlongView>;
	readonly durationMs: number;
	timeMs = $state(0);
	playing = $state(false);
	/** Whether anything has played or been jumped to; nothing is highlighted before. */
	started = $state(false);
	following = $state(true);
	rate = $state(1);
	error = $state('');
	/** The unit being spoken, or -1 before the start. */
	active = $derived(this.started ? unitAt(this.units, this.timeMs) : -1);
	/** The unit whose chapter and part show as playing; the first one before the start. */
	#shown = $derived(this.units[Math.max(0, this.active)]);
	chapter = $derived(this.#shown?.chapter ?? 0);
	part = $derived(this.#shown?.part ?? 0);
	/** The turn being spoken, or -1 before the start. */
	turn = $derived(this.active >= 0 ? this.units[this.active].turn : -1);
	/** Whether the text around the current turn steps back while the listener follows along. */
	focused = $derived(this.playing && this.following && this.active >= 0);
	#audio: HTMLAudioElement | undefined;
	#frame = 0;
	#reveal: (unit: number) => void;

	constructor(audio: AudioInfo, reveal: (unit: number) => void) {
		this.#view = readAlongView(audio.chapters);
		this.durationMs = audio.durationMs;
		this.#reveal = reveal;
		try {
			const saved = JSON.parse(localStorage.getItem(PLAYER_SETTINGS) ?? 'null');
			if (PLAYBACK_RATES.includes(saved?.rate)) this.rate = saved.rate;
		} catch {
			// The default speed applies.
		}
	}

	/** Every sentence and pause to think, in time order. */
	get units() {
		return this.#view.units;
	}
	/** The transcript, with each sentence's and pause's unit. */
	get chapters() {
		return this.#view.chapters;
	}

	media: Attachment<HTMLAudioElement> = (audio) => {
		this.#audio = audio;
		audio.defaultPlaybackRate = audio.playbackRate = this.rate;
		const sync = () => this.#sync();
		const play = () => {
			this.playing = true;
			this.started = true;
			this.error = '';
			cancelAnimationFrame(this.#frame);
			this.#tick();
		};
		const pause = () => {
			this.playing = false;
			cancelAnimationFrame(this.#frame);
			this.#sync();
		};
		const failed = () => {
			this.playing = false;
			this.error = 'The audio could not be loaded. Reload the page to try again.';
		};
		const listeners = [
			['play', play],
			['pause', pause],
			['seeked', sync],
			['timeupdate', sync],
			['error', failed]
		] as const;
		for (const [event, listener] of listeners) audio.addEventListener(event, listener);
		return () => {
			for (const [event, listener] of listeners) audio.removeEventListener(event, listener);
			cancelAnimationFrame(this.#frame);
			this.#audio = undefined;
		};
	};
	/** `timeupdate` comes only a few times a second; while playing, every frame reads the time. */
	#tick = () => {
		this.#sync();
		if (this.playing) this.#frame = requestAnimationFrame(this.#tick);
	};
	#sync() {
		if (!this.#audio) return;
		const before = this.active;
		this.timeMs = this.#audio.currentTime * 1000;
		if (this.following && this.active >= 0 && this.active !== before) this.#reveal(this.active);
	}

	play() {
		this.started = true;
		void this.#audio?.play().catch(() => {});
	}
	toggle() {
		if (this.#audio?.paused) this.play();
		else this.#audio?.pause();
	}
	/** Jumps to a time and follows along from there. */
	seek(ms: number, { play = false } = {}) {
		if (!this.#audio) return;
		this.#audio.currentTime = ms / 1000;
		this.timeMs = ms;
		this.started = true;
		this.follow();
		if (play) this.play();
	}
	previous() {
		this.seek(previousStart(this.units, this.timeMs), { play: this.playing });
	}
	next() {
		const start = nextStart(this.units, this.timeMs);
		if (start !== undefined) this.seek(start, { play: this.playing });
	}
	setRate(rate: number) {
		this.rate = rate;
		if (this.#audio) this.#audio.defaultPlaybackRate = this.#audio.playbackRate = rate;
		try {
			localStorage.setItem(PLAYER_SETTINGS, JSON.stringify({ rate }));
		} catch {
			// The speed lasts for this visit only.
		}
	}
	follow() {
		this.following = true;
		if (this.active >= 0) this.#reveal(this.active);
	}
	/** Scrolling before anything played does not count: playing starts by following along. */
	unfollow() {
		if (this.started) this.following = false;
	}
}
