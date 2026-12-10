import { SvelteSet } from 'svelte/reactivity';
import {
	answersSchema,
	type Answer,
	type FieldValue,
	type ProviderLimitInfo,
	type Question,
	type QuestionEdit,
	type Quiz,
	type QuizAttempt,
	type QuizPart
} from '../domain';
import { waitForJob } from '../polling';
import { api, errorText, limitOf } from '../ui';

type Values = Record<string, FieldValue>;
export const filled = (value: FieldValue | undefined) =>
	value === true ||
	(typeof value === 'string' && value.trim() !== '') ||
	(Array.isArray(value) && value.length > 0);

/** A part with where it sits in the quiz. */
export interface Sheet {
	part: QuizPart;
	chapter: number;
	/** Its name in the list of parts, and above its questions. */
	label: string;
	heading: string;
}
/** What is on screen: the attempt a part shows, or the practice's current round. */
export interface Sitting {
	/** What its steps are kept by: the part's id, or the round's. */
	key: string;
	questions: Question[];
	attempt: QuizAttempt | undefined;
	/** Takes answers; an older attempt of a part is only reviewed. */
	current: boolean;
	/** Orders the options of its questions, anew for each attempt and round. */
	seed: string;
}
/**
 * A quiz is taken part by part, practised whole until every question is right, or read as an
 * answer sheet with every right answer shown.
 */
export type QuizMode = 'parts' | 'practice' | 'sheet';
/** What became of one question in an attempt. */
export type Mark = 'open' | 'correct' | 'partial' | 'incorrect' | 'grading' | 'failed';
export const markLabel: Record<Mark, string> = {
	open: 'not checked',
	correct: 'correct',
	partial: 'partly right',
	incorrect: 'not quite',
	grading: 'being graded',
	failed: 'grading failed'
};
/** The attempt a part shows: a saved one, or the one its first check will start. */
export interface Shown {
	attempt: QuizAttempt | undefined;
	/** Counts the part's attempts from the first; options are shuffled anew for each. */
	ordinal: number;
	/** Only the newest attempt of a part takes answers; older ones are reviewed. */
	current: boolean;
}

/**
 * A learner's way through a quiz, question by question: each answer is checked as soon as it is
 * given. The quiz is taken part by part, or practised whole: a practice asks every question in a
 * random order, then, round after round, what the previous round did not get fully right, until
 * every question is right. The answer sheet shows the whole quiz solved and takes no answers.
 * Attempts, rounds and answers live on the server; what is typed into questions not checked yet
 * stays in this browser.
 */
export class QuizSession {
	readonly outputId: string;
	/** The quiz as opened, or as the last edit on its answer sheet left it; polls never touch it. */
	quiz: Quiz;
	/** Every part with where it sits in the quiz. */
	sheets = $derived.by(() =>
		this.quiz.chapters.flatMap((chapter, c) =>
			chapter.parts.map((part, p): Sheet => {
				const divided = chapter.parts.length > 1;
				return {
					part,
					chapter: c,
					label: divided ? `Part ${p + 1} · ${part.title}` : `${c + 1}. ${chapter.title}`,
					heading: divided
						? `${c + 1}. ${chapter.title} · Part ${p + 1}: ${part.title}`
						: `${c + 1}. ${chapter.title}`
				};
			})
		)
	);
	questions = $derived(this.sheets.flatMap((sheet) => sheet.part.questions));
	mode = $state<QuizMode>('parts');
	partIndex = $state(0);
	/** What each sitting shows, by its key: a question id, or `results`. */
	steps = $state.raw<Record<string, string>>({});
	/** An older attempt a part shows instead of its newest one, by part id. */
	viewing = $state.raw<Record<string, string>>({});
	/** What is typed into questions not checked yet, by question id. */
	drafts = $state.raw<Record<string, Values>>({});
	/** The cards, by seed and question, whose worked explanation the learner asked for. */
	readonly explained = new SvelteSet<string>();
	/**
	 * The question whose answer, the part whose new attempt, or `practice` while a practice round
	 * is on its way to the server.
	 */
	busy = $state('');
	/** Why a check failed, by question id; `limit` when a usage limit refused it. */
	errors = $state.raw<Record<string, { message: string; limit?: ProviderLimitInfo }>>({});
	/** Attempts and answers the server returned, until the next refresh brings them. */
	#created = $state.raw<QuizAttempt[]>([]);
	#fresh = $state.raw<Answer[]>([]);
	#server: () => QuizAttempt[];
	#refresh: () => void | Promise<void>;
	#draftKey: string;
	#lifetime = new AbortController();
	#byId = $derived<Record<string, Question | undefined>>(
		Object.fromEntries(this.questions.map((question) => [question.id, question]))
	);
	#sheetOf = $derived<Record<string, Sheet | undefined>>(
		Object.fromEntries(
			this.sheets.flatMap((sheet) => sheet.part.questions.map((question) => [question.id, sheet]))
		)
	);

	constructor(
		outputId: string,
		quiz: Quiz,
		attempts: () => QuizAttempt[],
		onRefresh: () => void | Promise<void>
	) {
		this.quiz = $state.raw(quiz);
		this.outputId = outputId;
		this.#server = attempts;
		this.#refresh = onRefresh;
		this.#draftKey = `studyloom:quiz-draft:${outputId}`;
		// The quiz opens the way it was last taken.
		this.mode = attempts()[0]?.practiceId ? 'practice' : 'parts';
		this.drafts = this.#restoreDrafts();
	}

	/** Every attempt, newest first, with the answers checked since the last refresh. */
	attempts = $derived.by(() => {
		const server = this.#server();
		const known = server.map((attempt) => attempt.id);
		return [...this.#created.filter((attempt) => !known.includes(attempt.id)), ...server].map(
			(attempt) => {
				const fresh = this.#fresh.filter((answer) => answer.attemptId === attempt.id);
				if (!fresh.length) return attempt;
				const ids = fresh.map((answer) => answer.id);
				return {
					...attempt,
					answers: [...attempt.answers.filter((answer) => !ids.includes(answer.id)), ...fresh]
				};
			}
		);
	});
	sheet = $derived.by(() => this.sheets[this.partIndex]);
	shown = $derived(this.sheet ? this.shownIn(this.sheet) : undefined);
	/** The newest practice's rounds, oldest first. */
	rounds = $derived.by(() => {
		const practiceId = this.attempts.find((attempt) => attempt.practiceId)?.practiceId;
		return practiceId
			? this.attempts.filter((attempt) => attempt.practiceId === practiceId).toReversed()
			: [];
	});
	round = $derived(this.rounds.at(-1));
	/** How many questions the practice got fully right, in any of its rounds. */
	rightCount = $derived.by(() => {
		const right = this.rounds.flatMap((round) =>
			round.answers
				.filter((answer) => this.markOf(answer) === 'correct')
				.map((answer) => answer.questionId)
		);
		return this.questions.filter((question) => right.includes(question.id)).length;
	});
	sitting = $derived.by((): Sitting | undefined => {
		if (this.mode === 'sheet') return undefined;
		if (this.mode === 'parts') return this.sheet && this.partSitting(this.sheet);
		const round = this.round;
		return (
			round && {
				key: round.id,
				questions: this.roundQuestions(round),
				attempt: round,
				current: true,
				seed: round.id
			}
		);
	});

	/** A part's attempts, newest first. */
	attemptsOf(sheet: Sheet) {
		return this.attempts.filter((attempt) => attempt.partId === sheet.part.id);
	}
	shownIn(sheet: Sheet): Shown {
		const attempts = this.attemptsOf(sheet);
		const viewed = attempts.findIndex((attempt) => attempt.id === this.viewing[sheet.part.id]);
		if (viewed > 0)
			return { attempt: attempts[viewed], ordinal: attempts.length - viewed, current: false };
		return { attempt: attempts[0], ordinal: Math.max(attempts.length, 1), current: true };
	}
	partSitting(sheet: Sheet): Sitting {
		const { attempt, ordinal, current } = this.shownIn(sheet);
		return {
			key: sheet.part.id,
			questions: sheet.part.questions,
			attempt,
			current,
			seed: `${sheet.part.id}:${ordinal}`
		};
	}
	/** A practice round's questions, in the order it asks them. */
	roundQuestions(round: QuizAttempt) {
		return round.questionIds.flatMap((id) => this.#byId[id] ?? []);
	}
	/** The part a question belongs to. */
	sheetOf(question: Question) {
		return this.#sheetOf[question.id];
	}
	answerIn(attempt: QuizAttempt | undefined, questionId: string) {
		return attempt?.answers.find((answer) => answer.questionId === questionId);
	}
	markOf(answer: Answer | undefined): Mark {
		if (!answer) return 'open';
		if (answer.status !== 'graded') return answer.status;
		return answer.result.state === 'pending' ? 'grading' : answer.result.state;
	}
	/** A question counts as checked once it has an answer whose grading did not fail. */
	checked(attempt: QuizAttempt | undefined, question: Question) {
		const mark = this.markOf(this.answerIn(attempt, question.id));
		return mark !== 'open' && mark !== 'failed';
	}
	checkedCount(questions: Question[], attempt: QuizAttempt | undefined) {
		return questions.filter((question) => this.checked(attempt, question)).length;
	}
	/** Finished: every question is checked and graded. */
	finished(questions: Question[], attempt: QuizAttempt | undefined) {
		return questions.every((question) => {
			const mark = this.markOf(this.answerIn(attempt, question.id));
			return mark === 'correct' || mark === 'partial' || mark === 'incorrect';
		});
	}
	/** The scores of an attempt's answers to these questions, adding up those not graded as zero. */
	#earned(questions: Question[], attempt: QuizAttempt | undefined) {
		return questions.reduce((sum, question) => {
			const answer = this.answerIn(attempt, question.id);
			return sum + (answer?.status === 'graded' ? answer.result.score : 0);
		}, 0);
	}
	/**
	 * How right an attempt is, from 0 to 1: every question counts the same, and those not graded
	 * yet count as wrong.
	 */
	scoreOf(questions: Question[], attempt: QuizAttempt | undefined) {
		return questions.length ? this.#earned(questions, attempt) / questions.length : 0;
	}
	/** The part's newest finished attempt, which is what its standing is. */
	newestFinished(sheet: Sheet) {
		return this.attemptsOf(sheet).find((attempt) => this.finished(sheet.part.questions, attempt));
	}
	grading(sheet: Sheet) {
		return this.attemptsOf(sheet).some((attempt) =>
			attempt.answers.some((answer) => answer.status === 'grading')
		);
	}
	/**
	 * How right the whole quiz is from the newest finished attempt of each part, from 0 to 1: every
	 * question counts the same, and those of parts not finished yet count as wrong.
	 */
	standing = $derived.by(() => {
		const finished = this.sheets.flatMap((sheet) => {
			const attempt = this.newestFinished(sheet);
			return attempt ? [this.#earned(sheet.part.questions, attempt)] : [];
		});
		const earned = finished.reduce((sum, score) => sum + score, 0);
		return {
			score: this.questions.length ? earned / this.questions.length : 0,
			finished: finished.length
		};
	});

	/** What a sitting shows: the step chosen, else its first open question, else its results. */
	stepOf(sitting: Sitting) {
		const step = this.steps[sitting.key];
		if (step) return step;
		if (!sitting.current) return 'results';
		return (
			sitting.questions.find((question) => !this.checked(sitting.attempt, question))?.id ??
			'results'
		);
	}
	show(step: string) {
		if (!this.sitting) return;
		this.steps = { ...this.steps, [this.sitting.key]: step };
	}
	openPart(index: number) {
		this.partIndex = index;
	}
	/** The next question after this one not checked yet, else the part's results. */
	nextStep(questionId: string) {
		if (!this.sitting) return 'results';
		const { attempt, questions } = this.sitting;
		const from = questions.findIndex((question) => question.id === questionId);
		const ordered = [...questions.slice(from + 1), ...questions.slice(0, from)];
		return ordered.find((question) => !this.checked(attempt, question))?.id ?? 'results';
	}
	viewAttempt(sheet: Sheet, attemptId: string | undefined) {
		const partId = sheet.part.id;
		this.viewing = attemptId
			? { ...this.viewing, [partId]: attemptId }
			: Object.fromEntries(Object.entries(this.viewing).filter(([id]) => id !== partId));
		this.steps = Object.fromEntries(Object.entries(this.steps).filter(([id]) => id !== partId));
	}

	/** What a question shows: its checked answer, or what is being typed. */
	valuesOf(attempt: QuizAttempt | undefined, question: Question): Values {
		const answer = this.answerIn(attempt, question.id);
		if (answer && answer.status !== 'failed') return answer.values;
		return this.drafts[question.id] ?? answer?.values ?? {};
	}
	setDraft(question: Question, values: Values) {
		this.drafts = { ...this.drafts, [question.id]: values };
		this.#saveDrafts();
	}
	hasInput(attempt: QuizAttempt | undefined, question: Question) {
		return Object.values(this.valuesOf(attempt, question)).some(filled);
	}

	/** Checks what is entered; free text is graded by a job, meanwhile the quiz goes on. */
	check(question: Question) {
		return this.#send(question, this.valuesOf(this.sitting?.attempt, question));
	}
	/** Starts the part again, with its options in a new order. */
	async tryAgain(sheet: Sheet) {
		if (this.busy) return;
		this.busy = sheet.part.id;
		try {
			await this.#create({ partId: sheet.part.id });
			this.viewAttempt(sheet, undefined);
			this.#forget(sheet.part.questions.map((question) => question.id));
		} catch (cause) {
			this.errors = { ...this.errors, [sheet.part.id]: this.#failure(cause) };
		} finally {
			this.busy = '';
		}
	}
	/** Starts a practice of the whole quiz, or its next round of what is not right yet. */
	async practise(round: 'start' | 'next') {
		if (this.busy) return;
		this.busy = 'practice';
		this.errors = this.#without(this.errors, 'practice');
		try {
			await this.#create({ practice: round });
		} catch (cause) {
			this.errors = { ...this.errors, practice: this.#failure(cause) };
		} finally {
			this.busy = '';
		}
	}
	destroy() {
		this.#lifetime.abort();
	}

	/** Adds a question written by hand at the end of a part. */
	addQuestion(partId: string, question: QuestionEdit) {
		return this.#edit('questions', 'POST', { partId, question });
	}
	/**
	 * Saves a question's new text or solution: its answers are graded again, or discarded when it
	 * no longer asks what it asked.
	 */
	updateQuestion(questionId: string, question: QuestionEdit) {
		return this.#edit(`questions/${questionId}`, 'PUT', { question }, questionId);
	}
	/** Removes a question with every answer given to it. */
	deleteQuestion(questionId: string) {
		return this.#edit(`questions/${questionId}`, 'DELETE', undefined, questionId);
	}

	/** Saves an edit, shows the quiz the server returns and fetches the answers it changed. */
	async #edit(path: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, questionId?: string) {
		const { quiz } = await api<{ quiz: Quiz }>(`/api/outputs/${this.outputId}/${path}`, {
			method,
			body
		});
		this.quiz = quiz;
		if (questionId) {
			// Its answers were graded again or removed, and what was typed may fit it no longer.
			this.#fresh = this.#fresh.filter((answer) => answer.questionId !== questionId);
			this.#forget([questionId]);
		}
		await this.#reload();
	}
	async #create(body: { partId: string } | { practice: 'start' | 'next' }) {
		const { attempt } = await api<{ attempt: QuizAttempt }>(
			`/api/outputs/${this.outputId}/attempts`,
			{ body }
		);
		this.#created = [attempt, ...this.#created];
		return attempt;
	}
	/** Whether the answer was checked. */
	async #send(question: Question, values: Values): Promise<boolean> {
		const sitting = this.sitting;
		if (this.busy || !sitting?.current) return false;
		// The question stays on screen with its feedback, even when it was the last one open.
		this.show(question.id);
		this.busy = question.id;
		this.errors = this.#without(this.errors, question.id);
		let jobId: string | undefined;
		try {
			// A part's attempt starts with its first check; a practice round exists before it asks.
			const attempt = sitting.attempt ?? (await this.#create({ partId: sitting.key }));
			const result = await api<{ answer: Answer; jobId?: string }>(
				`/api/outputs/${this.outputId}/answers`,
				{ body: { attemptId: attempt.id, questionId: question.id, values } }
			);
			this.#fresh = [
				...this.#fresh.filter((answer) => answer.id !== result.answer.id),
				result.answer
			];
			this.#forget([question.id]);
			jobId = result.jobId;
		} catch (cause) {
			this.errors = { ...this.errors, [question.id]: this.#failure(cause) };
			return false;
		} finally {
			this.busy = '';
		}
		await this.#reload();
		// Written answers are graded by a job; the learner goes on meanwhile.
		if (jobId) void this.#watch(jobId, question.id);
		return true;
	}
	async #watch(jobId: string, questionId: string) {
		const job = await waitForJob(jobId, this.#lifetime.signal).catch((cause) => {
			this.errors = { ...this.errors, [questionId]: this.#failure(cause) };
			return undefined;
		});
		if (!job) return;
		await this.#reload();
		if (job.status !== 'succeeded')
			this.errors = {
				...this.errors,
				[questionId]: {
					message: job.error ?? 'Grading did not complete. Check the answer again.',
					limit: job.limit
				}
			};
	}
	/** Fetches the quiz's attempts; what the server now holds replaces what was kept meanwhile. */
	async #reload() {
		const created = this.#created;
		const fresh = this.#fresh;
		try {
			await this.#refresh();
		} catch {
			return;
		}
		const server = this.#server();
		const known = server.map((attempt) => attempt.id);
		const saved = server.flatMap((attempt) => attempt.answers).map((answer) => answer.id);
		this.#created = this.#created.filter(
			(attempt) => !created.includes(attempt) || !known.includes(attempt.id)
		);
		this.#fresh = this.#fresh.filter(
			(answer) => !fresh.includes(answer) || !saved.includes(answer.id)
		);
	}
	#failure = (cause: unknown) => ({ message: errorText(cause), limit: limitOf(cause) });
	#without<T>(record: Record<string, T>, key: string) {
		return Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));
	}
	#forget(questionIds: string[]) {
		this.drafts = Object.fromEntries(
			Object.entries(this.drafts).filter(([id]) => !questionIds.includes(id))
		);
		this.#saveDrafts();
	}
	#restoreDrafts(): Record<string, Values> {
		try {
			const saved = answersSchema.safeParse(
				JSON.parse(localStorage.getItem(this.#draftKey) ?? 'null')
			);
			if (!saved.success) return {};
			const known = this.questions.map((question) => question.id);
			return Object.fromEntries(
				saved.data.answers
					.filter((answer) => known.includes(answer.questionId))
					.map((answer) => [answer.questionId, answer.values])
			);
		} catch {
			return {};
		}
	}
	#saveDrafts() {
		try {
			localStorage.setItem(
				this.#draftKey,
				JSON.stringify({
					answers: Object.entries(this.drafts).map(([questionId, values]) => ({
						questionId,
						values
					}))
				})
			);
		} catch {
			// Without storage the answers simply live until the page is left.
		}
	}
}
