import {
	answersSchema,
	type Answer,
	type FieldValue,
	type ProviderLimitInfo,
	type Question,
	type Quiz,
	type QuizAttempt,
	type QuizPart
} from '../domain';
import { waitForJob } from '../polling';
import { api, errorText, limitOf } from '../ui';

type Values = Record<string, FieldValue>;
const tidy = (points: number) => Math.round(points * 100) / 100;
const pointsOf = (question: Question) =>
	question.fields.reduce((points, field) => points + field.points, 0);
export const filled = (value: FieldValue | undefined) =>
	value === true ||
	(typeof value === 'string' && value.trim() !== '') ||
	(Array.isArray(value) && value.length > 0);

/** A part with where it sits in the quiz and what it is worth. */
export interface Sheet {
	part: QuizPart;
	chapter: number;
	/** Its name in the list of parts, and above its questions. */
	label: string;
	heading: string;
	max: number;
}
/** What became of one question in an attempt. */
export type Mark = 'open' | 'correct' | 'partial' | 'incorrect' | 'grading' | 'failed';
/** The attempt a part shows: a saved one, or the one its first check will start. */
export interface Shown {
	attempt: QuizAttempt | undefined;
	/** Counts the part's attempts from the first; options are shuffled anew for each. */
	ordinal: number;
	/** Only the newest attempt of a part takes answers; older ones are reviewed. */
	current: boolean;
}

/**
 * A learner's way through a quiz, part by part and question by question: each answer is checked
 * as soon as it is given. Attempts and answers live on the server; what is typed into questions
 * not checked yet stays in this browser.
 */
export class QuizSession {
	readonly outputId: string;
	readonly sheets: Sheet[];
	readonly questions: Question[];
	partIndex = $state(0);
	/** What each part shows, by part id: a question id, or `results`. */
	steps = $state.raw<Record<string, string>>({});
	/** An older attempt a part shows instead of its newest one, by part id. */
	viewing = $state.raw<Record<string, string>>({});
	/** What is typed into questions not checked yet, by question id. */
	drafts = $state.raw<Record<string, Values>>({});
	/** The question whose answer, or the part whose new attempt, is on its way to the server. */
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

	constructor(
		outputId: string,
		quiz: Quiz,
		attempts: () => QuizAttempt[],
		onRefresh: () => void | Promise<void>
	) {
		this.outputId = outputId;
		this.#server = attempts;
		this.#refresh = onRefresh;
		this.#draftKey = `studyloom:quiz-draft:${outputId}`;
		this.sheets = quiz.chapters.flatMap((chapter, c) =>
			chapter.parts.map((part, p) => {
				const divided = chapter.parts.length > 1;
				return {
					part,
					chapter: c,
					label: divided ? `Part ${p + 1} · ${part.title}` : `${c + 1}. ${chapter.title}`,
					heading: divided
						? `${c + 1}. ${chapter.title} · Part ${p + 1}: ${part.title}`
						: `${c + 1}. ${chapter.title}`,
					max: tidy(part.questions.reduce((sum, question) => sum + pointsOf(question), 0))
				};
			})
		);
		this.questions = this.sheets.flatMap((sheet) => sheet.part.questions);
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
	checkedCount(sheet: Sheet, attempt: QuizAttempt | undefined) {
		return sheet.part.questions.filter((question) => this.checked(attempt, question)).length;
	}
	/** Finished: every question of the part is checked and graded. */
	finished(sheet: Sheet, attempt: QuizAttempt | undefined) {
		return sheet.part.questions.every((question) => {
			const mark = this.markOf(this.answerIn(attempt, question.id));
			return mark === 'correct' || mark === 'partial' || mark === 'incorrect';
		});
	}
	/** Points earned in an attempt, counting questions not graded yet as zero. */
	scoreOf(attempt: QuizAttempt | undefined) {
		return tidy(
			(attempt?.answers ?? []).reduce(
				(sum, answer) => sum + (answer.status === 'graded' ? answer.result.score : 0),
				0
			)
		);
	}
	/** The part's newest finished attempt, which is what its standing is. */
	newestFinished(sheet: Sheet) {
		return this.attemptsOf(sheet).find((attempt) => this.finished(sheet, attempt));
	}
	grading(sheet: Sheet) {
		return this.attemptsOf(sheet).some((attempt) =>
			attempt.answers.some((answer) => answer.status === 'grading')
		);
	}
	standing = $derived.by(() => {
		const scored = this.sheets.flatMap((sheet) => {
			const attempt = this.newestFinished(sheet);
			return attempt ? [this.scoreOf(attempt)] : [];
		});
		return {
			earned: tidy(scored.reduce((sum, score) => sum + score, 0)),
			possible: tidy(this.sheets.reduce((sum, sheet) => sum + sheet.max, 0)),
			finished: scored.length
		};
	});

	/** What a part shows: the step chosen, else its first open question, else its results. */
	stepOf(sheet: Sheet) {
		const step = this.steps[sheet.part.id];
		if (step) return step;
		const { attempt, current } = this.shownIn(sheet);
		if (!current) return 'results';
		return (
			sheet.part.questions.find((question) => !this.checked(attempt, question))?.id ?? 'results'
		);
	}
	show(step: string) {
		if (!this.sheet) return;
		this.steps = { ...this.steps, [this.sheet.part.id]: step };
	}
	openPart(index: number) {
		this.partIndex = index;
	}
	/** The next question after this one not checked yet, else the part's results. */
	nextStep(questionId: string) {
		const sheet = this.sheet;
		if (!sheet) return 'results';
		const { attempt } = this.shownIn(sheet);
		const questions = sheet.part.questions;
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
		const { attempt } = this.shown ?? {};
		return this.#send(question, this.valuesOf(attempt, question));
	}
	/** Shows the solution without an answer, for no points. */
	reveal(question: Question) {
		return this.#send(question, {});
	}
	/** Starts the part again, with its options in a new order. */
	async tryAgain(sheet: Sheet) {
		if (this.busy) return;
		this.busy = sheet.part.id;
		try {
			await this.#start(sheet);
			this.viewAttempt(sheet, undefined);
			this.#forget(sheet.part.questions.map((question) => question.id));
		} catch (cause) {
			this.errors = { ...this.errors, [sheet.part.id]: this.#failure(cause) };
		} finally {
			this.busy = '';
		}
	}
	destroy() {
		this.#lifetime.abort();
	}

	async #start(sheet: Sheet) {
		const { attempt } = await api<{ attempt: QuizAttempt }>(
			`/api/outputs/${this.outputId}/attempts`,
			{ body: { partId: sheet.part.id } }
		);
		this.#created = [attempt, ...this.#created];
		return attempt;
	}
	/** Whether the answer was checked. */
	async #send(question: Question, values: Values): Promise<boolean> {
		const sheet = this.sheet;
		if (this.busy || !sheet || !this.shown?.current) return false;
		// The question stays on screen with its feedback, even when it was the last one open.
		this.show(question.id);
		this.busy = question.id;
		this.errors = this.#without(this.errors, question.id);
		let jobId: string | undefined;
		try {
			const attempt = this.shown.attempt ?? (await this.#start(sheet));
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
