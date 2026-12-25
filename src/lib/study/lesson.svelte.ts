import {
	chapterSections,
	mistakeNotes,
	type AudioSentence,
	type FieldValue,
	type Lesson,
	type Answer,
	type LessonSection,
	type LessonVoice,
	type ProviderLimitInfo,
	type Question
} from '../domain';
import { createPoller, waitForJob } from '../polling';
import { unitAt } from '../read-along';
import { api, errorText, limitOf } from '../ui';

/**
 * One screen of a lesson: a beat of an explanation or a question, within a section. `section`
 * counts within the chapter, across its parts; `part` is the part that section belongs to.
 */
export interface LessonStep {
	chapter: number;
	part: number;
	section: number;
	kind: 'beat' | 'question';
	index: number;
}
type Values = Record<string, FieldValue>;

const PLAYER_SETTINGS = 'studyloom:lesson-player';
export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

/**
 * Failures of `play()` that need no word: a browser may refuse to start sound before the first
 * click (the Play button remains), and a start is cut short when the learner moves on or asks
 * for the clip again, which loads the player anew.
 */
const quietPlayFailure = (cause: unknown) =>
	cause instanceof DOMException &&
	(cause.name === 'NotAllowedError' || cause.name === 'AbortError');

/**
 * A learner's way through one lesson: where they are, what they answered and what is still
 * open. The place is remembered in this browser; the answers live on the server.
 */
export class LessonSession {
	readonly outputId: string;
	readonly lesson: Lesson;
	/**
	 * Every screen in teaching order: each beat of a section, followed by the questions asked
	 * after it.
	 */
	readonly steps: LessonStep[];
	/** The current screen; one past the last screen is the summary. */
	position = $state(0);
	/** The newest answer to each question, by question id. */
	answers = $state.raw<Record<string, Answer>>({});
	/** What is typed into questions that have no answer yet, by question id. */
	drafts = $state.raw<Record<string, Values>>({});
	/** Ids of the sections that were opened, which is all a section without questions asks. */
	seen = $state.raw<string[]>([]);
	/** The question whose answer is on its way to the server. */
	busy = $state('');
	error = $state('');
	/** Grading was refused by Claude's usage limit; the question can be answered again later. */
	gradingLimit = $state.raw<ProviderLimitInfo | null>(null);
	/** The voice the lesson is read in; without one it is read as text. */
	voice = $state.raw<LessonVoice | null>(null);
	playing = $state(false);
	/** A clip is being voiced or fetched before it can play. */
	preparing = $state(false);
	audioError = $state('');
	/**
	 * Voicing was refused for lack of ElevenLabs credits. Until it resets nothing is voiced by
	 * itself and the narration is shown as text; Play and Replay try again.
	 */
	voiceLimit = $state.raw<ProviderLimitInfo | null>(null);
	/** Whether the next explanation starts by itself when one ends. */
	autoplay = $state(true);
	rate = $state(1);
	/** Whether the narration is shown as text while it is spoken. */
	showText = $state(false);
	/** The sentences of the explanation loaded in the player, with the time each starts. */
	sentences = $state.raw<AudioSentence[]>([]);
	/** How far the loaded clip has played. */
	timeMs = $state(0);
	/** The loaded clip has started and not ended; nothing is highlighted otherwise. */
	heard = $state(false);
	/** The sentence being spoken, or -1; it stays while the clip is paused. */
	spoken = $derived(this.heard ? unitAt(this.sentences, this.timeMs) : -1);
	/**
	 * How often a question was opened again; each time its card is created anew, with its options
	 * in a new order.
	 */
	retries = $state(0);
	#audio?: HTMLAudioElement;
	/**
	 * Counts requests to play and stops; a request still waiting when a later one came has been
	 * overtaken and must neither start nor report anything.
	 */
	#request = 0;
	#frame = 0;
	readonly questionCount: number;
	/** Each chapter's sections across its parts, indexed like `LessonStep.section`. */
	readonly #sections: LessonSection[][];
	readonly #lifetime = new AbortController();
	readonly #storageKey: string;
	/**
	 * Follows written answers still being graded that no `submit` waits for: the lesson was opened
	 * again meanwhile, or the connection was lost.
	 */
	readonly #grading = createPoller(async () => {
		const waiting = Object.values(this.answers).filter(({ status }) => status === 'grading');
		if (!waiting.length) return false;
		const latest = await this.#fetchAnswers().catch(() => []);
		// Only what is still waited for: the learner may have opened a question again meanwhile.
		for (const answer of latest)
			if (this.answers[answer.questionId]?.status === 'grading')
				this.answers = { ...this.answers, [answer.questionId]: answer };
		return Object.values(this.answers).some(({ status }) => status === 'grading');
	});

	constructor(
		outputId: string,
		lesson: Lesson,
		answers: Answer[],
		voice: LessonVoice | null = null
	) {
		this.outputId = outputId;
		this.lesson = lesson;
		this.voice = voice;
		this.#restoreSettings();
		this.#storageKey = `studyloom:lesson:${outputId}`;
		this.#sections = lesson.chapters.map(chapterSections);
		this.steps = lesson.chapters.flatMap((chapter, c) =>
			chapter.parts
				.flatMap((part, p) => part.sections.map((section) => ({ part: p, section })))
				.flatMap(({ part, section }, s) =>
					section.beats.flatMap((_, b) => [
						{ chapter: c, part, section: s, kind: 'beat', index: b } as const,
						...section.questions.flatMap((question, index) =>
							question.after === b + 1
								? [{ chapter: c, part, section: s, kind: 'question', index } as const]
								: []
						)
					])
				)
		);
		this.questionCount = this.steps.filter((step) => step.kind === 'question').length;
		this.answers = Object.fromEntries(answers.map((answer) => [answer.questionId, answer]));
		const remembered = this.#remembered();
		this.seen = remembered.seen;
		this.position = remembered.position ?? this.#firstOpen();
		this.#arrive();
		void this.#grading.run();
	}

	get finished() {
		return this.position >= this.steps.length;
	}
	get step() {
		return this.steps[Math.min(this.position, this.steps.length - 1)];
	}
	get chapter() {
		return this.lesson.chapters[this.step.chapter];
	}
	/** The part of the current chapter the current section belongs to. */
	get part() {
		return this.chapter.parts[this.step.part];
	}
	/** How many parts the current chapter has; a chapter that is not divided has one. */
	get partCount() {
		return this.chapter.parts.length;
	}
	get section() {
		return this.#sections[this.step.chapter][this.step.section];
	}
	/** The screens of the current section, for moving within it. */
	get sectionSteps() {
		const { chapter, section } = this.step;
		return this.steps
			.map((step, position) => ({ step, position }))
			.filter(({ step }) => step.chapter === chapter && step.section === section);
	}
	get answeredCount() {
		return Object.keys(this.answers).length;
	}

	/** Where to begin without a remembered place: the first section with an open question. */
	#firstOpen() {
		const open = this.steps.findIndex(
			(step) => step.kind === 'question' && !this.answers[this.#questionAt(step).id]
		);
		if (open < 0) return 0;
		const { chapter, section } = this.steps[open];
		return this.steps.findIndex((step) => step.chapter === chapter && step.section === section);
	}
	#questionAt(step: LessonStep) {
		return this.#sections[step.chapter][step.section].questions[step.index];
	}
	#remembered(): { position?: number; seen: string[] } {
		try {
			const saved = JSON.parse(localStorage.getItem(this.#storageKey) ?? 'null');
			const position = Number.isInteger(saved?.position) ? saved.position : undefined;
			return {
				position: position >= 0 && position <= this.steps.length ? position : undefined,
				seen: Array.isArray(saved?.seen)
					? saved.seen.filter((id: unknown) => typeof id === 'string')
					: []
			};
		} catch {
			return { seen: [] };
		}
	}
	/** Notes the section just entered and remembers the place. */
	#arrive() {
		if (!this.finished && !this.seen.includes(this.section.id))
			this.seen = [...this.seen, this.section.id];
		try {
			localStorage.setItem(
				this.#storageKey,
				JSON.stringify({ position: this.position, seen: this.seen })
			);
		} catch {
			// Without storage the place is simply not remembered.
		}
	}

	goToStep(position: number) {
		this.position = Math.max(0, Math.min(this.steps.length, position));
		this.error = '';
		this.gradingLimit = null;
		this.#arrive();
		this.stop();
		// Moving on is the learner's doing, so the next explanation may start speaking.
		if (this.autoplay && !this.finished && this.step.kind === 'beat') this.#playByItself();
	}
	next = () => this.goToStep(this.position + 1);
	previous = () => this.goToStep(this.position - 1);
	/** Opens a section, numbered within its chapter, at its first screen. */
	goTo(chapter: number, section: number) {
		const position = this.steps.findIndex(
			(step) => step.chapter === chapter && step.section === section
		);
		if (position >= 0) this.goToStep(position);
	}

	/** The question on the current screen, if it is one. */
	get question(): Question | undefined {
		return this.step.kind === 'question' && !this.finished
			? this.#questionAt(this.step)
			: undefined;
	}
	answerOf(questionId: string): Answer | undefined {
		return this.answers[questionId];
	}
	/** What a question shows in its fields: the given answer, or what is being typed. */
	valuesOf(questionId: string): Values {
		return this.answers[questionId]?.values ?? this.drafts[questionId] ?? {};
	}
	setDraft(questionId: string, values: Values) {
		this.drafts = { ...this.drafts, [questionId]: values };
	}
	/** A section is done when all its questions are answered, or once it was opened if it asks none. */
	isDone(section: LessonSection) {
		return section.questions.length
			? section.questions.every((question) => this.answers[question.id])
			: this.seen.includes(section.id);
	}
	/**
	 * How many questions a set of sections asks and how right their answers are, from 0 to 1: every
	 * question counts the same, and open ones count as wrong.
	 */
	score(sections: LessonSection[]) {
		const questions = sections.flatMap((section) => section.questions);
		const earned = questions.reduce(
			(sum, question) => sum + (this.answers[question.id]?.result.score ?? 0),
			0
		);
		return {
			questions: questions.length,
			score: questions.length ? earned / questions.length : 0
		};
	}

	/** Sends the answer on the current screen; free text is graded by a job that is waited for. */
	async submit(question: Question) {
		if (this.busy) return;
		this.busy = question.id;
		this.error = '';
		this.gradingLimit = null;
		try {
			const { answer, jobId } = await api<{ answer: Answer; jobId?: string }>(
				`/api/outputs/${this.outputId}/answers`,
				{ body: { questionId: question.id, values: this.valuesOf(question.id) } }
			);
			this.answers = { ...this.answers, [question.id]: answer };
			if (jobId) {
				const job = await waitForJob(jobId, this.#lifetime.signal);
				if (!job) return;
				await this.#reload();
				if (job.status !== 'succeeded') {
					this.gradingLimit = job.limit ?? null;
					if (!job.limit)
						this.error = job.error ?? 'Grading did not complete. Try the question again.';
					return;
				}
			}
			// The lesson may have been left while the answer was on its way.
			if (!this.#lifetime.signal.aborted && this.question?.id === question.id) this.#playByItself();
		} catch (cause) {
			this.gradingLimit = limitOf(cause) ?? null;
			if (!this.gradingLimit) this.error = errorText(cause);
		} finally {
			this.busy = '';
			void this.#grading.run();
		}
	}
	async #fetchAnswers() {
		return (await api<{ answers: Answer[] }>(`/api/outputs/${this.outputId}`)).answers;
	}
	async #reload() {
		const answers = await this.#fetchAnswers();
		this.answers = Object.fromEntries(answers.map((answer) => [answer.questionId, answer]));
	}
	/** Opens a question again; the earlier answer stays what was entered until it is replaced. */
	retry(question: Question) {
		const previous = this.answers[question.id];
		if (!previous) return;
		this.retries++;
		// The feedback on the earlier answer no longer applies.
		this.stop();
		this.drafts = { ...this.drafts, [question.id]: {} };
		this.answers = Object.fromEntries(
			Object.entries(this.answers).filter(([id]) => id !== question.id)
		);
		this.error = '';
		this.gradingLimit = null;
	}
	/** Forgets every answer and starts at the beginning. */
	async reset() {
		await api(`/api/outputs/${this.outputId}/answers`, { method: 'DELETE' });
		this.answers = {};
		this.drafts = {};
		this.seen = [];
		this.goToStep(0);
	}

	/**
	 * The clip that belongs to the current screen: its narration, or what the tutor says about its
	 * answer, which is the notes on its mistakes and Claude's feedback on written fields. A closed
	 * answer without mistakes has none.
	 */
	get clipKey(): string {
		if (this.finished) return '';
		if (this.step.kind === 'beat') return this.section.beats[this.step.index].id;
		const question = this.question;
		const answer = question && this.answers[question.id];
		if (!question || !answer || answer.status !== 'graded') return '';
		const speaks =
			answer.feedback.trim() || mistakeNotes(question, answer.values, answer.result).length;
		return speaks ? `answer-${answer.id}` : '';
	}
	#clipUrl = (key: string) => `/api/outputs/${this.outputId}/clips/${key}`;
	/**
	 * Has the server voice a clip, unless it already exists; an explanation comes with its
	 * sentences.
	 */
	#prepare = (key: string) => api<{ sentences: AudioSentence[] }>(this.#clipUrl(key), { body: {} });
	#player() {
		if (this.#audio) return this.#audio;
		const audio = new Audio();
		const sync = () => {
			if (audio.src) this.timeMs = audio.currentTime * 1000;
		};
		/** `timeupdate` comes only a few times a second; while playing, every frame reads the time. */
		const tick = () => {
			sync();
			if (this.playing) this.#frame = requestAnimationFrame(tick);
		};
		audio.onplay = () => {
			this.playing = true;
			this.heard = true;
			cancelAnimationFrame(this.#frame);
			tick();
		};
		audio.onpause = () => {
			this.playing = false;
			cancelAnimationFrame(this.#frame);
			sync();
		};
		audio.ontimeupdate = audio.onseeked = sync;
		audio.onended = () => {
			this.playing = false;
			this.heard = false;
			if (this.autoplay && !this.finished && this.step.kind === 'beat') this.next();
		};
		audio.onerror = () => {
			this.playing = false;
			if (audio.src) this.audioError = 'This clip could not be played.';
		};
		return (this.#audio = audio);
	}
	/** Whether ElevenLabs refused for lack of credits and has not reset since. */
	#voiceLimited() {
		const limit = this.voiceLimit;
		return !!limit && (!limit.resetsAt || Date.parse(limit.resetsAt) > Date.now());
	}
	/** Speaks without the learner asking, unless the credits are known to be used up. */
	#playByItself() {
		if (!this.#voiceLimited()) void this.play();
	}
	/** Speaks the current screen's clip from the start, voicing it first if it is new. */
	async play() {
		const key = this.clipKey;
		if (!this.voice || !key || typeof Audio === 'undefined') return;
		const request = this.#halt();
		this.preparing = true;
		try {
			const { sentences } = await this.#prepare(key);
			this.voiceLimit = null;
			if (request !== this.#request) return;
			this.sentences = sentences;
			const audio = this.#player();
			audio.src = this.#clipUrl(key);
			audio.playbackRate = this.rate;
			await audio.play();
			this.#prepareNext();
		} catch (cause) {
			const limit = limitOf(cause);
			if (limit) this.voiceLimit = limit;
			else if (request === this.#request && !quietPlayFailure(cause))
				this.audioError = errorText(cause);
		} finally {
			if (request === this.#request) this.preparing = false;
		}
	}
	/** While one explanation plays, the next one is voiced so it starts without a wait. */
	#prepareNext() {
		const next = this.steps[this.position + 1];
		if (next?.kind !== 'beat' || this.#voiceLimited()) return;
		const beat = this.#sections[next.chapter][next.section].beats[next.index];
		void this.#prepare(beat.id).catch(() => {});
	}
	/** Plays the loaded explanation from one of its sentences, as when the sentence is clicked. */
	playFrom(index: number) {
		const sentence = this.sentences[index];
		const audio = this.#audio;
		if (!sentence || !audio?.src) return;
		audio.currentTime = sentence.startMs / 1000;
		this.timeMs = sentence.startMs;
		this.heard = true;
		if (!this.playing) void audio.play().catch(() => {});
	}
	/** Pauses, resumes, or starts the current clip. */
	toggle() {
		const audio = this.#audio;
		if (this.playing) audio?.pause();
		else if (audio?.src.endsWith(this.#clipUrl(this.clipKey)) && !audio.ended)
			void audio.play().catch(() => {});
		else void this.play();
	}
	stop() {
		this.#halt();
	}
	/** Stops whatever plays or is on its way, and returns the request that comes next. */
	#halt() {
		const request = ++this.#request;
		this.preparing = false;
		this.audioError = '';
		this.sentences = [];
		this.heard = false;
		this.timeMs = 0;
		cancelAnimationFrame(this.#frame);
		if (this.#audio) {
			this.#audio.pause();
			this.#audio.removeAttribute('src');
		}
		return request;
	}
	setRate(rate: number) {
		this.rate = rate;
		if (this.#audio) this.#audio.playbackRate = rate;
		this.#saveSettings();
	}
	setAutoplay(autoplay: boolean) {
		this.autoplay = autoplay;
		this.#saveSettings();
	}
	setShowText(showText: boolean) {
		this.showText = showText;
		this.#saveSettings();
	}
	/** A new voice, or none; what was playing in the old one stops. */
	setVoice(voice: LessonVoice | null) {
		this.stop();
		this.voice = voice;
		this.voiceLimit = null;
	}
	#restoreSettings() {
		try {
			const saved = JSON.parse(localStorage.getItem(PLAYER_SETTINGS) ?? 'null');
			if (PLAYBACK_RATES.includes(saved?.rate)) this.rate = saved.rate;
			if (typeof saved?.autoplay === 'boolean') this.autoplay = saved.autoplay;
			if (typeof saved?.showText === 'boolean') this.showText = saved.showText;
		} catch {
			// The defaults apply.
		}
	}
	#saveSettings() {
		try {
			localStorage.setItem(
				PLAYER_SETTINGS,
				JSON.stringify({ rate: this.rate, autoplay: this.autoplay, showText: this.showText })
			);
		} catch {
			// The settings last for this visit only.
		}
	}
	destroy() {
		this.#lifetime.abort();
		this.#grading.stop();
		this.stop();
	}
}
