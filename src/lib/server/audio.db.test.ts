import { describe, expect, it, vi } from 'vitest';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { db, closeDatabase } from './db';
import {
	jobs,
	answers as answerRows,
	materials,
	outputs,
	projects,
	sourceChunks,
	sourceExercises,
	studyAnswers
} from './db/schema';
import { quizSchema } from '../domain';
import { silenceMp3 } from './audio';
import { speak, speakAligned, speechCatalog } from './elevenlabs';
import { startWorkers } from './jobs';
import { claudeRun } from './claude';
import { ProviderLimit } from './config';
import { outputDir } from './outline';
import { callApi, useTestDatabase } from './testing';

vi.mock('./claude', async (importOriginal) => ({
	...(await importOriginal<typeof import('./claude')>()),
	validateModel: vi.fn(async () => {}),
	offeredModel: vi.fn(async (modelId: string) => modelId),
	claudeRun: vi.fn()
}));
vi.mock('./elevenlabs', () => ({
	speechCatalog: vi.fn(),
	speak: vi.fn(),
	speakAligned: vi.fn(),
	transcribeFile: vi.fn(),
	requireTranscription: vi.fn()
}));

/** Two chapters of one section each, scripted in two calls; both speakers speak in each. */
const turns = [
	{ speaker: 'learner', text: 'How does a compass find north?' },
	{
		speaker: 'tutor',
		text: 'A magnetised needle lines up with the field of the Earth. Pause and think: why?',
		pauseAfterSeconds: 2
	},
	{ speaker: 'tutor', text: 'In short, the needle points north because the Earth is a magnet.' },
	{ speaker: 'learner', text: 'So the needle follows the field of the Earth.' }
];
/** Claude's structured result for one call. */
const result = (structured: unknown) => ({ text: 'done', stderr: '', structured });
/** The exercise sorting found in a source, with its solution if any. */
const sortedExercise = (materialId: string, locator: string, solutions: string[]) =>
	db()
		.insert(sourceExercises)
		.values({
			materialId,
			ordinal: 0,
			exerciseSet: 'Exercises',
			chapter: 'Key figures',
			label: 'Exercise 4',
			chunks: [locator],
			solutions
		});
/** An outline of one-section chapters, all drawing on the same chunk. */
const chapters = (materialId: string, titles: string[]) => ({
	title: 'How a compass works',
	chapters: titles.map((title) => ({
		title,
		parts: [
			{
				title,
				sections: [{ title, locators: [{ materialId, locator: 'page:1' }], exercises: [] }]
			}
		]
	}))
});
// Parts start with a real frame header, because silence is written in the parts' own format.
const HEADER = Buffer.from([0xff, 0xfb, 0x90, 0xc4]);
const part = (tag: string) => Buffer.concat([HEADER, Buffer.from(tag)]);
/** A voiced turn of 200 ms, without character timings. */
const spoken = (tag: string) => Buffer.concat([HEADER, Buffer.from(tag), Buffer.alloc(3200)]);
const voiced = (tag: string, requestId: string) => ({
	audio: spoken(tag),
	requestId,
	alignment: null
});
/** A ready source of the project holding the given chunks, in order. */
async function readySource(
	projectId: string,
	chunks: { locator: string; text: string; kind?: 'exercise' | 'solution' }[]
) {
	const [material] = await db()
		.insert(materials)
		.values({
			projectId,
			name: 'Script',
			filename: 'script.pdf',
			mimeType: 'application/pdf',
			kind: 'file',
			status: 'ready',
			contentFormat: 'markdown'
		})
		.returning();
	await db()
		.insert(sourceChunks)
		.values(chunks.map((chunk, ordinal) => ({ materialId: material.id, ordinal, ...chunk })));
	return material;
}
/** Runs a test with job workers in a project of its own, and removes everything afterwards. */
async function withWorkers(
	name: string,
	test: (project: typeof projects.$inferSelect, data: string) => Promise<void>
) {
	const environment = await useTestDatabase(name);
	const [project] = await db().insert(projects).values({ name }).returning();
	const stop = startWorkers();
	try {
		await test(project, environment.data);
	} finally {
		await stop();
		await db().delete(projects).where(eq(projects.id, project.id));
		await closeDatabase();
		await environment.restore();
	}
}
async function waitFor(jobId: string, status: string) {
	for (let i = 0; i < 200; i++) {
		const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
		if (job.status === status) return job;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`Job did not reach ${status}.`);
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('Audio summaries', () => {
	it('voices a cited dialogue in two voices, resumes after a failure and serves the joined MP3', () =>
		withWorkers('audio', async (project, data) => {
			const material = await readySource(project.id, [
				{
					locator: 'page:1',
					text: 'The needle points north because the Earth acts like a magnet.'
				}
			]);
			vi.mocked(speechCatalog).mockResolvedValue({
				voices: [
					{ voiceId: 'voice1', name: 'Rachel', description: '' },
					{ voiceId: 'voice2', name: 'Adam', description: '' }
				],
				models: [
					{ modelId: 'eleven_v4', name: 'Eleven v4', costMultiplier: 1, maxCharacters: 10000 }
				]
			});
			const citations = [
				{ materialId: material.id, locator: 'page:1', quote: 'the Earth acts like a magnet' }
			];
			vi.mocked(claudeRun)
				.mockReset()
				.mockResolvedValueOnce(result(chapters(material.id, ['The needle', 'The Earth'])))
				.mockResolvedValueOnce(result({ turns: turns.slice(0, 2), citations }))
				.mockResolvedValueOnce(result({ turns: turns.slice(2), citations }));
			vi.mocked(speakAligned)
				.mockResolvedValueOnce(voiced('one', 'req-1'))
				.mockRejectedValueOnce(
					new ProviderLimit('ElevenLabs', null, 'ElevenLabs credits are used up.')
				);

			// An unknown voice is refused before anything is queued.
			const unknown = await callApi(`/api/projects/${project.id}/generate`, {
				body: {
					kind: 'audio',
					materialIds: [material.id],
					modelId: 'test-model',
					voiceId: 'gone',
					speechModelId: 'eleven_v4'
				}
			}).catch((cause) => cause);
			expect(unknown).toMatchObject({ status: 409 });

			const dialogue = {
				kind: 'audio',
				materialIds: [material.id],
				modelId: 'test-model',
				voiceId: 'voice1',
				learnerVoiceId: 'voice2',
				speechModelId: 'eleven_v4',
				coverage: 'light',
				audioStyle: 'dialogue'
			};
			const same = await callApi(`/api/projects/${project.id}/generate`, {
				body: { ...dialogue, learnerVoiceId: 'voice1' }
			}).catch((cause) => cause);
			expect(same).toMatchObject({ status: 400 });

			const response = await callApi(`/api/projects/${project.id}/generate`, { body: dialogue });
			expect(response.status).toBe(202);
			const { jobId } = await response.json();
			const failed = await waitFor(jobId, 'failed');
			expect(failed.error).toBe('ElevenLabs credits are used up.');
			expect(await (await callApi(`/api/jobs/${jobId}`)).json()).toMatchObject({
				job: {
					checkpoint: { unit: 'clips', saved: 1, total: 4, next: 2 },
					limit: { provider: 'ElevenLabs', resetsAt: null }
				}
			});
			const voices = [
				{ speaker: 'tutor', voiceId: 'voice1', voiceName: 'Rachel' },
				{ speaker: 'learner', voiceId: 'voice2', voiceName: 'Adam' }
			];
			expect(failed.payload).toMatchObject({ voices, speechModelName: 'Eleven v4' });

			// The retry keeps the script and the first turn's audio.
			vi.mocked(speakAligned)
				.mockResolvedValueOnce(voiced('two', 'req-2'))
				.mockResolvedValueOnce(voiced('three', 'req-3'))
				.mockResolvedValueOnce(voiced('four', 'req-4'));
			expect((await callApi(`/api/jobs/${jobId}/retry`, { body: {} })).status).toBe(202);
			const done = await waitFor(jobId, 'succeeded');
			expect(claudeRun).toHaveBeenCalledTimes(3);
			expect(speakAligned).toHaveBeenCalledTimes(5);
			expect(speak).not.toHaveBeenCalled();

			const [one, two, three, four] = ['one', 'two', 'three', 'four'].map(spoken);
			const breath = silenceMp3(250, HEADER);
			const think = silenceMp3(2000, HEADER);
			const expected = Buffer.concat([one, breath, two, think, three, breath, four]);
			const [output] = await db().select().from(outputs).where(eq(outputs.id, done.outputId!));
			expect(output).toMatchObject({
				kind: 'audio',
				title: 'How a compass works',
				content: [
					'## 1. The needle',
					`**Learner:** ${turns[0].text}`,
					`**Tutor:** ${turns[1].text}`,
					'## 2. The Earth',
					`**Tutor:** ${turns[2].text}`,
					`**Learner:** ${turns[3].text}`
				].join('\n\n'),
				audio: { style: 'dialogue', voices, durationMs: Math.round(expected.length / 16) }
			});
			const details = await (await callApi(`/api/outputs/${output.id}`)).json();
			expect(JSON.stringify(details)).not.toContain(data);

			const file = await callApi(`/api/outputs/${output.id}/audio`);
			expect(file.headers.get('content-type')).toBe('audio/mpeg');
			expect(Buffer.from(await file.arrayBuffer())).toEqual(expected);
			await expect(access(join(data, 'audio', output.id, 'parts'))).rejects.toThrow();

			// Deleting the project removes its audio files.
			expect((await callApi(`/api/projects/${project.id}`, { method: 'DELETE' })).status).toBe(200);
			await expect(access(join(data, 'audio', output.id))).rejects.toThrow();
		}));
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Study sessions', () => {
	it('plans and pre-voices a session, then keeps one open run with its answers', () =>
		withWorkers('study', async (project, data) => {
			const call = (path: string, body?: unknown) => callApi(path, { body });
			const material = await readySource(project.id, [
				{ locator: 'page:1', text: 'Water moves towards the side with more salt.' }
			]);
			vi.mocked(speechCatalog).mockResolvedValue({
				voices: [{ voiceId: 'voice1', name: 'Rachel', description: '' }],
				models: [{ modelId: 'flash', name: 'Flash', costMultiplier: 0.5, maxCharacters: 10000 }]
			});
			const citations = [{ materialId: material.id, locator: 'page:1' }];
			const segment = (n: number) => ({
				title: `Part ${n}`,
				explanation: `Part ${n} of four: water follows salt.`,
				question: `Question ${n}?`,
				keyPoints: ['Water moves to the salt'],
				modelAnswer: 'Water moves towards the salt.',
				citations
			});
			// One chapter in two parts, one section each, planned in two calls.
			const section = (title: string) => ({ title, locators: citations, exercises: [] });
			vi.mocked(claudeRun)
				.mockReset()
				.mockResolvedValueOnce(
					result({
						title: 'Osmosis out loud',
						chapters: [
							{
								title: 'Water',
								parts: [
									{ title: 'Salt', sections: [section('Salt')] },
									{ title: 'Cells', sections: [section('Cells')] }
								]
							}
						]
					})
				)
				.mockResolvedValueOnce(
					result({ intro: 'Four parts follow.', segments: [segment(1), segment(2)] })
				)
				.mockResolvedValueOnce(result({ segments: [segment(3), segment(4)] }));
			vi.mocked(speakAligned)
				.mockReset()
				.mockImplementation(async ({ text, format }) => {
					expect(format).toBe('pcm_24000');
					const startsMs = [...text].map((_, i) => i * 10);
					return {
						audio: Buffer.from(text),
						requestId: `req-${text.length}`,
						alignment: { characters: text, startsMs }
					};
				});

			const response = await call(`/api/projects/${project.id}/generate`, {
				kind: 'session',
				materialIds: [material.id],
				modelId: 'test-model',
				voiceId: 'voice1',
				speechModelId: 'flash',
				coverage: 'light'
			});
			const { jobId } = await response.json();
			const done = await waitFor(jobId, 'succeeded');
			expect(speakAligned).toHaveBeenCalledTimes(9);
			const [output] = await db().select().from(outputs).where(eq(outputs.id, done.outputId!));
			expect(output.kind).toBe('session');
			const parts = join(data, 'audio', output.id, 'parts');
			expect(await readFile(join(parts, 'intro.pcm'), 'utf8')).toBe('Four parts follow.');
			expect(await readFile(join(parts, '003-question.pcm'), 'utf8')).toBe('Question 4?');
			// Each clip keeps its timings, so the caption can follow the voice.
			expect(JSON.parse(await readFile(join(parts, '003-question.json'), 'utf8'))).toMatchObject({
				characters: 'Question 4?'
			});

			// Starting a part twice continues its open run; each part has a run of its own.
			const start = async (part: number) =>
				(await call(`/api/outputs/${output.id}/runs`, { part })).json();
			const first = await start(0);
			const again = await start(0);
			expect(again.runId).toBe(first.runId);
			const cells = await start(1);
			expect(cells.runId).not.toBe(first.runId);
			expect(
				await call(`/api/outputs/${output.id}/runs`, { part: 2 }).catch((cause) => cause)
			).toMatchObject({ status: 404 });
			await db().insert(studyAnswers).values({
				runId: first.runId,
				segmentIndex: 0,
				attempt: 1,
				answer: 'Water goes to the salt.',
				verdict: 'correct',
				next: 'continue',
				feedback: 'Right.'
			});
			await expect(
				db().insert(studyAnswers).values({
					runId: first.runId,
					segmentIndex: 0,
					attempt: 1,
					answer: 'Twice',
					verdict: 'none',
					next: 'continue',
					feedback: ''
				})
			).rejects.toThrow();
			const details = await (await call(`/api/outputs/${output.id}`)).json();
			// The second part's run starts at its first segment.
			expect(details.runs).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						id: first.runId,
						partIndex: 0,
						segmentIndex: 0,
						status: 'active',
						answers: [
							expect.objectContaining({ answer: 'Water goes to the salt.', verdict: 'correct' })
						]
					}),
					expect.objectContaining({ id: cells.runId, partIndex: 1, segmentIndex: 2, answers: [] })
				])
			);
			expect(details.runs).toHaveLength(2);
			expect(JSON.stringify(details)).not.toContain(data);
		}));
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Quizzes', () => {
	it('asks every source exercise at comprehensive coverage and grades fields on the server', () =>
		withWorkers('quiz', async (project) => {
			const material = await readySource(project.id, [
				{ locator: 'page:1', text: 'Rentability relates profit to the capital employed.' },
				{
					locator: 'page:2#1',
					kind: 'exercise',
					text: '4. How high is the rentability with a profit of 1.000 and equity of 4.000?'
				},
				{ locator: 'page:9', kind: 'solution', text: '4. - [x] 25 %' }
			]);
			await sortedExercise(material.id, 'page:2#1', ['page:9']);
			const citation = { materialId: material.id, locator: 'page:1' };
			const own = {
				id: 'a',
				body: 'What does rentability relate?\n\n{{pick}}',
				fields: [
					{
						id: 'pick',
						type: 'select',
						display: 'radio',
						options: [
							{
								id: 'a',
								text: 'Profit and capital',
								why: 'Rentability relates profit to capital.'
							},
							{ id: 'b', text: 'Revenue and cost', why: 'That is economic efficiency.' }
						],
						correct: 'a'
					}
				],
				explanation: 'See the definition.',
				citations: [citation]
			};
			const exercise = {
				id: 'b',
				body: 'Profit 1.000, equity 4.000. Rentability: {{value}}',
				fields: [
					{ id: 'value', type: 'number', correct: 25, unit: '%', why: 'Divide profit by capital.' }
				],
				explanation: '1000 * 100 / 4000',
				sourceExercise: { materialId: material.id, locator: 'page:2#1' },
				citations: [citation]
			};
			const answers = (questions: unknown[]) => result({ questions });
			// Two chapters: the definition, then the exercise assigned to a section of its own.
			const chapter = (title: string, exercises: unknown[]) => ({
				title,
				parts: [{ title, sections: [{ title, locators: [citation], exercises }] }]
			});
			vi.mocked(claudeRun)
				.mockReset()
				.mockResolvedValueOnce(
					result({
						title: 'Rentability',
						chapters: [
							chapter('Definition', []),
							chapter('Exercise', [{ materialId: material.id, locator: 'page:2#1' }])
						]
					})
				)
				.mockResolvedValueOnce(answers([own]))
				// The second chapter leaves the source exercise out; only the exercise is asked again.
				.mockResolvedValueOnce(answers([own]))
				.mockResolvedValueOnce(answers([exercise]));

			const response = await callApi(`/api/projects/${project.id}/generate`, {
				body: {
					kind: 'quiz',
					materialIds: [material.id],
					modelId: 'test-model',
					coverage: 'comprehensive',
					questionStyles: ['choice'],
					exerciseSets: ['Exercises']
				}
			});
			const { jobId } = await response.json();
			await waitFor(jobId, 'succeeded');
			expect(claudeRun).toHaveBeenCalledTimes(4);

			const details = await (await callApi(`/api/outputs/${jobId}`)).json();
			const { quiz } = details.output;
			expect(
				quiz.chapters.map((chapter: { id: string; parts: { id: string }[] }) => [
					chapter.id,
					chapter.parts.map((part) => part.id)
				])
			).toEqual([
				['c01', ['c01p01']],
				['c02', ['c02p01']]
			]);
			const [part] = quiz.chapters[1].parts;
			expect(part.questions.map((question: { id: string }) => question.id)).toEqual([
				'c02p01q01',
				'c02p01q02'
			]);
			// The exercise keeps its own format although only multiple choice was asked for.
			expect(part.questions[1].sourceExercise.locator).toBe('page:2#1');

			// A part is taken as an attempt and each question checked on its own. A German decimal
			// comma is read, and a question of another part is not part of this attempt.
			const started = await callApi(`/api/outputs/${jobId}/attempts`, {
				body: { partId: 'c02p01' }
			});
			const { attempt } = await started.json();
			const check = (questionId: string, values: Record<string, unknown>) =>
				callApi(`/api/outputs/${jobId}/answers`, {
					body: { attemptId: attempt.id, questionId, values }
				}).catch((cause) => cause);
			const checked = await (await check('c02p01q02', { value: '25,0 %' })).json();
			expect(checked.jobId).toBeUndefined();
			expect(checked.answer).toMatchObject({
				attemptId: attempt.id,
				status: 'graded',
				result: { state: 'correct', score: 1 }
			});
			// A question is checked once per attempt; an empty answer shows the solution for nothing.
			expect(await check('c02p01q02', { value: '25' })).toMatchObject({ status: 409 });
			const shown = await (await check('c02p01q01', {})).json();
			expect(shown.answer).toMatchObject({ result: { state: 'incorrect', score: 0 } });
			expect(
				await db().select().from(answerRows).where(eq(answerRows.attemptId, attempt.id))
			).toHaveLength(2);
			const details2 = await (await callApi(`/api/outputs/${jobId}`)).json();
			expect(details2.attempts).toMatchObject([{ id: attempt.id, partId: 'c02p01' }]);
			expect(details2.attempts[0].answers).toHaveLength(2);
			const otherPart = await check('c01p01q01', {});
			expect(otherPart).toMatchObject({ status: 404 });
		}));

	it("asks only the sources' exercises for exam practice, whatever the coverage", () =>
		withWorkers('exercises', async (project) => {
			const material = await readySource(project.id, [
				{ locator: 'page:1', text: 'Rentability relates profit to the capital employed.' },
				{
					locator: 'page:2#1',
					kind: 'exercise',
					text: '4. How high is the rentability with a profit of 1.000 and equity of 4.000?'
				}
			]);
			const notes = await readySource(project.id, [{ locator: 'page:1', text: 'Liquidity.' }]);
			await sortedExercise(material.id, 'page:2#1', []);
			const practice = (body: Record<string, unknown>) =>
				callApi(`/api/projects/${project.id}/generate`, {
					body: { modelId: 'test-model', questionSource: 'sources', ...body }
				}).catch((cause) => cause);
			// Only a quiz asks nothing but exercises, and only of sources that have some.
			expect(await practice({ kind: 'lesson', materialIds: [material.id] })).toMatchObject({
				status: 400
			});
			expect(await practice({ kind: 'quiz', materialIds: [notes.id] })).toMatchObject({
				status: 400
			});
			// A source's exercises are asked only from the sets chosen, and only from sets it has.
			expect(await practice({ kind: 'quiz', materialIds: [material.id] })).toMatchObject({
				status: 400,
				body: { message: 'Choose at least one set of exercises.' }
			});
			expect(
				await practice({ kind: 'quiz', materialIds: [material.id], exerciseSets: ['Exam'] })
			).toMatchObject({ status: 400, body: { message: 'The selected sources have no set Exam.' } });

			const citation = { materialId: material.id, locator: 'page:1' };
			const exercise = {
				id: 'b',
				body: 'Profit 1.000, equity 4.000. Rentability: {{value}}',
				fields: [
					{ id: 'value', type: 'number', correct: 25, unit: '%', why: 'Divide profit by capital.' }
				],
				explanation: 'The sources hold no solution; 1000 * 100 / 4000.',
				sourceExercise: { materialId: material.id, locator: 'page:2#1' },
				citations: [citation]
			};
			const own = { ...exercise, id: 'a', sourceExercise: undefined };
			vi.mocked(claudeRun)
				.mockReset()
				.mockResolvedValueOnce(result({ questions: [own, exercise] }));

			const response = await practice({
				kind: 'quiz',
				materialIds: [material.id],
				coverage: 'light',
				questionStyles: ['choice'],
				exerciseSets: ['Exercises']
			});
			const { jobId } = await response.json();
			await waitFor(jobId, 'succeeded');
			// The outline is built without Claude: the only call asks the exercises.
			expect(claudeRun).toHaveBeenCalledTimes(1);
		}));

	it('models new quizzes on a base quiz, part by part and apart from earlier ones', () =>
		withWorkers('modeled', async (project) => {
			const material = await readySource(project.id, [
				{ locator: 'page:1', text: 'Rentability relates profit to the capital employed.' },
				{ locator: 'page:2', text: 'Liquidity keeps a company able to pay.' },
				{ locator: 'page:3#1', kind: 'exercise', text: '4. Rentability of 1.000 on 4.000?' }
			]);
			await sortedExercise(material.id, 'page:3#1', []);
			const ref = (locator: string) => ({ materialId: material.id, locator });
			const asked = (id: string, body: string) => ({
				id,
				body: `${body} {{value}}`,
				fields: [{ id: 'value', type: 'number', correct: 25, why: 'Divide profit by capital.' }],
				explanation: '1000 * 100 / 4000',
				citations: [ref('page:1')]
			});
			const [base] = await db()
				.insert(outputs)
				.values({
					projectId: project.id,
					kind: 'quiz',
					title: 'Sample exam',
					content: '',
					quiz: quizSchema.parse({
						title: 'Exam',
						chapters: [
							{
								id: 'c01',
								title: 'Key figures',
								parts: [
									{
										id: 'c01p01',
										title: 'Rentability',
										questions: [
											{ ...asked('c01p01q01', 'Rentability:'), sourceExercise: ref('page:3#1') }
										]
									},
									{
										id: 'c01p02',
										title: 'Liquidity',
										questions: [asked('c01p02q01', 'Liquidity:')]
									}
								]
							}
						],
						images: []
					}),
					options: { questionSource: 'sources' },
					materialIds: [material.id],
					sourceSnapshot: [],
					modelId: 'test-model'
				})
				.returning();
			const model = (body: Record<string, unknown>) =>
				callApi(`/api/projects/${project.id}/generate`, {
					body: {
						kind: 'quiz',
						materialIds: [material.id],
						modelId: 'test-model',
						questionSource: 'modeled',
						baseQuizId: base.id,
						...body
					}
				}).catch((cause) => cause);
			expect(await model({ kind: 'lesson' })).toMatchObject({ status: 400 });
			expect(await model({ baseQuizId: '' })).toMatchObject({
				status: 400,
				body: { message: 'Choose a base quiz.' }
			});
			expect(await model({ baseQuizId: material.id })).toMatchObject({ status: 404 });

			/** Claude matches the base questions to chunks, then writes one question per part. */
			const parts: { baseQuestions: { id: string }[]; earlier: string[] }[] = [];
			const variant = (n: number) => {
				vi.mocked(claudeRun)
					.mockReset()
					.mockResolvedValueOnce(
						result({
							questions: [
								{ id: 'c01p01q01', topic: 'Rentability', locators: [ref('page:1')] },
								{ id: 'c01p02q01', topic: 'Liquidity', locators: [ref('page:2')] }
							]
						})
					)
					.mockImplementation(async ({ workspace }) => {
						const part = JSON.parse(await readFile(join(workspace, 'files', 'part.json'), 'utf8'));
						parts.push(part);
						return result({
							questions: [asked('x', `Variant ${n} of ${part.baseQuestions[0].id}:`)]
						});
					});
			};
			variant(2);
			const first = await (await model({})).json();
			const job = await waitFor(first.jobId, 'succeeded');
			// The new quiz reads the sources' teaching, not their exercises.
			expect(
				(job.payload.snapshot as { chunks: { locator: string }[] }[])[0].chunks.map(
					(chunk) => chunk.locator
				)
			).toEqual(['page:1', 'page:2']);
			expect(vi.mocked(claudeRun).mock.calls[0][0].prompt).toContain('base.json');
			expect(parts.map((part) => part.baseQuestions.map((question) => question.id))).toEqual([
				['c01p01q01'],
				['c01p02q01']
			]);
			const { output } = await (await callApi(`/api/outputs/${first.jobId}`)).json();
			expect(output).toMatchObject({
				title: 'Sample exam (2)',
				options: {
					questionSource: 'modeled',
					baseQuizId: base.id,
					perBaseQuestion: 1,
					sourceFigures: true
				}
			});
			expect(output.quiz.chapters).toMatchObject([
				{
					title: 'Key figures',
					parts: [
						{ title: 'Rentability', questions: [{ body: 'Variant 2 of c01p01q01: {{value}}' }] },
						{ title: 'Liquidity', questions: [{ body: 'Variant 2 of c01p02q01: {{value}}' }] }
					]
				}
			]);

			// The next one, with two questions per base question, is numbered on and told what the
			// first asked in each part.
			parts.length = 0;
			variant(3);
			const second = await (await model({ perBaseQuestion: 2 })).json();
			await waitFor(second.jobId, 'succeeded');
			const batches = vi.mocked(claudeRun).mock.calls.slice(1);
			expect(batches).toHaveLength(2);
			for (const [call] of batches) expect(call.prompt).toContain('write 2 questions');
			expect(parts.map((part) => part.earlier)).toEqual([
				['Variant 2 of c01p01q01: {{value}}'],
				['Variant 2 of c01p02q01: {{value}}']
			]);
			const next = await (await callApi(`/api/outputs/${second.jobId}`)).json();
			expect(next.output).toMatchObject({
				title: 'Sample exam (3)',
				options: { perBaseQuestion: 2 }
			});
		}));
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Lessons', () => {
	it(
		'writes a lesson and grades its answers',
		() =>
			withWorkers('lesson', async (project) => {
				const material = await readySource(project.id, [
					{ locator: 'page:1', text: 'Rentability relates profit to capital.' },
					{
						locator: 'page:2#1',
						kind: 'exercise',
						text: '4. Rentability with a profit of 1.000 and equity of 4.000?'
					},
					{ locator: 'page:3', text: 'Liquidity keeps a company able to pay.' }
				]);
				await sortedExercise(material.id, 'page:2#1', []);
				const ref = (locator: string) => ({ materialId: material.id, locator });
				const beat = (text: string) => ({
					narration: text,
					slide: { kind: 'content', markdown: `- ${text}` }
				});
				const outline = {
					title: 'Key figures',
					chapters: [
						{
							title: 'Rentability',
							parts: [
								{
									title: 'Rentability',
									sections: [
										{
											title: 'Profit and capital',
											locators: [ref('page:1')],
											exercises: [ref('page:2#1')]
										}
									]
								}
							]
						},
						{
							title: 'Liquidity',
							parts: [
								{
									title: 'Liquidity',
									sections: [{ title: 'Able to pay', locators: [ref('page:3')], exercises: [] }]
								}
							]
						}
					]
				};
				const first = {
					sections: [
						{
							title: 'Profit and capital',
							beats: [beat('Rentability compares profit with capital.')],
							questions: [
								{
									id: 'x',
									body: 'Rentability: {{profit_rate}}',
									fields: [
										{
											id: 'profit_rate',
											type: 'number',
											correct: 25,
											unit: '%',
											why: 'Divide profit by capital.'
										}
									],
									explanation: '1000 * 100 / 4000',
									sourceExercise: ref('page:2#1'),
									citations: [ref('page:1')],
									after: 1
								}
							],
							citations: [ref('page:1')]
						}
					]
				};
				const second = {
					sections: [
						{
							title: 'Able to pay',
							beats: [
								beat('Liquidity means bills can be paid.'),
								beat('Without it a company fails.')
							],
							questions: [
								{
									id: 'y',
									body: 'Why does liquidity matter?\n\n{{why}}',
									fields: [
										{
											id: 'why',
											type: 'essay',
											modelAnswer: 'It keeps the company solvent.',
											rubric: 'Solvency'
										}
									],
									explanation: 'See page 3.',
									citations: [ref('page:3')],
									after: 2
								}
							],
							citations: [ref('page:3')]
						}
					]
				};
				vi.mocked(claudeRun)
					.mockReset()
					.mockResolvedValueOnce(result(outline))
					.mockResolvedValueOnce(result(first))
					.mockResolvedValueOnce(result(second));

				const response = await callApi(`/api/projects/${project.id}/generate`, {
					body: {
						kind: 'lesson',
						materialIds: [material.id],
						modelId: 'test-model',
						coverage: 'comprehensive',
						exerciseSets: ['Exercises']
					}
				});
				const { jobId } = await response.json();
				await waitFor(jobId, 'succeeded');
				expect(claudeRun).toHaveBeenCalledTimes(3);

				const details = await (await callApi(`/api/outputs/${jobId}`)).json();
				const { lesson } = details.output.lesson;
				const [exercise] = lesson.chapters[0].parts[0].sections[0].questions;
				const [written] = lesson.chapters[1].parts[0].sections[0].questions;

				// A closed question is graded at once, without Claude.
				const closed = await (
					await callApi(`/api/outputs/${jobId}/answers`, {
						body: { questionId: exercise.id, values: { profit_rate: '20' } }
					})
				).json();
				expect(closed.jobId).toBeUndefined();
				expect(closed.answer).toMatchObject({ status: 'graded', result: { state: 'incorrect' } });
				await callApi(`/api/outputs/${jobId}/answers`, {
					body: { questionId: exercise.id, values: { profit_rate: '25 %' } }
				});

				// Free text waits for Claude, whose feedback is what the tutor says.
				vi.mocked(claudeRun).mockResolvedValueOnce(
					result({
						grades: [
							{ questionId: written.id, fieldId: 'why', score: 0.5, feedback: 'Name solvency.' }
						]
					})
				);
				const open = await (
					await callApi(`/api/outputs/${jobId}/answers`, {
						body: { questionId: written.id, values: { why: 'Money matters.' } }
					})
				).json();
				expect(open.answer.status).toBe('grading');
				await waitFor(open.jobId, 'succeeded');
				const after = await (await callApi(`/api/outputs/${jobId}`)).json();
				// The newest answer per question is the current one.
				expect(after.answers).toHaveLength(2);
				expect(after.answers).toEqual(
					expect.arrayContaining([
						expect.objectContaining({
							questionId: exercise.id,
							result: expect.objectContaining({ state: 'correct' })
						}),
						expect.objectContaining({
							questionId: written.id,
							status: 'graded',
							feedback: 'Name solvency.',
							result: expect.objectContaining({ state: 'partial', score: 0.5 })
						})
					])
				);
				const given = () => db().select().from(answerRows).where(eq(answerRows.outputId, jobId));
				expect(await given()).toHaveLength(3);

				// Without a voice nothing can be voiced; with one, each clip is voiced exactly once.
				const clip = `/api/outputs/${jobId}/clips/c02s01b1`;
				expect(await callApi(clip, { body: {} }).catch((cause) => cause)).toMatchObject({
					status: 409
				});
				vi.mocked(speechCatalog).mockResolvedValue({
					voices: [{ voiceId: 'voice1', name: 'Rachel', description: '' }],
					models: [
						{ modelId: 'eleven_v4', name: 'Eleven v4', costMultiplier: 1, maxCharacters: 10000 }
					]
				});
				const chosen = await (
					await callApi(`/api/outputs/${jobId}/voice`, {
						method: 'PUT',
						body: { voiceId: 'voice1', speechModelId: 'eleven_v4' }
					})
				).json();
				expect(chosen.voice).toMatchObject({
					voiceName: 'Rachel',
					speechModelName: 'Eleven v4',
					mode: 'onDemand'
				});
				const savedVoice = async () =>
					(await (await callApi(`/api/outputs/${jobId}`)).json()).output.lesson.voice;
				vi.mocked(speakAligned)
					.mockReset()
					.mockResolvedValue({ audio: part('clip'), requestId: 'r', alignment: null });
				// Reading a clip never voices it.
				expect(await callApi(clip).catch((cause) => cause)).toMatchObject({ status: 404 });
				expect(speakAligned).not.toHaveBeenCalled();
				await Promise.all([callApi(clip, { body: {} }), callApi(clip, { body: {} })]);
				// An explanation comes with its sentences, timed even without timings from ElevenLabs.
				expect(await (await callApi(clip, { body: {} })).json()).toEqual({
					sentences: [{ text: 'Liquidity means bills can be paid.', startMs: 0 }]
				});
				expect(speakAligned).toHaveBeenCalledTimes(1);
				expect(vi.mocked(speakAligned).mock.calls[0][0]).toMatchObject({
					text: 'Liquidity means bills can be paid.',
					voiceId: 'voice1',
					modelId: 'eleven_v4'
				});
				expect(Buffer.from(await (await callApi(clip)).arrayBuffer())).toEqual(part('clip'));
				for (const bad of ['nope', '..%2F..%2Fplan', `${exercise.id}-maybe`])
					expect(
						await callApi(`/api/outputs/${jobId}/clips/${bad}`, { body: {} }).catch(
							(cause) => cause
						)
					).toMatchObject({ status: 404 });
				// What the tutor says about an answer: the notes on its mistakes, each voiced once.
				const answerClip = (id: string) => `/api/outputs/${jobId}/clips/answer-${id}`;
				expect(await (await callApi(answerClip(closed.answer.id), { body: {} })).json()).toEqual({
					sentences: []
				});
				expect((await callApi(answerClip(closed.answer.id))).status).toBe(200);
				const again = await (
					await callApi(`/api/outputs/${jobId}/answers`, {
						body: { questionId: exercise.id, values: { profit_rate: '21' } }
					})
				).json();
				await callApi(answerClip(again.answer.id), { body: {} });
				await callApi(`/api/outputs/${jobId}/clips/${exercise.id}-profit_rate`, { body: {} });
				// A closed answer without mistakes has nothing to say.
				const right = await (
					await callApi(`/api/outputs/${jobId}/answers`, {
						body: { questionId: exercise.id, values: { profit_rate: '25' } }
					})
				).json();
				expect(
					await callApi(answerClip(right.answer.id), { body: {} }).catch((cause) => cause)
				).toMatchObject({ status: 404 });
				// Claude's feedback on a written answer is always said.
				const writtenAnswer = after.answers.find(
					(item: { questionId: string }) => item.questionId === written.id
				);
				await callApi(answerClip(writtenAnswer.id), { body: {} });
				expect(vi.mocked(speakAligned).mock.calls.map(([request]) => request.text)).toEqual([
					'Liquidity means bills can be paid.',
					'Divide profit by capital.',
					'Name solvency.'
				]);

				// "Voice everything now" voices the explanations that are still missing.
				const all = await (await callApi(`/api/outputs/${jobId}/voice-all`, { body: {} })).json();
				await waitFor(all.jobId, 'succeeded');
				expect(speakAligned).toHaveBeenCalledTimes(5);
				expect(await savedVoice()).toEqual({ ...chosen.voice, mode: 'all' });
				// Choosing the same voice again keeps its clips and its mode.
				await callApi(`/api/outputs/${jobId}/voice`, {
					method: 'PUT',
					body: { voiceId: 'voice1', speechModelId: 'eleven_v4' }
				});
				expect(await savedVoice()).toMatchObject({ mode: 'all' });
				// Turning the voice off discards the clips.
				await callApi(`/api/outputs/${jobId}/voice`, { method: 'DELETE' });
				expect(await savedVoice()).toBeNull();
				await expect(access(join(outputDir(jobId), 'clips'))).rejects.toThrow();
				await callApi(`/api/outputs/${jobId}/answers`, { method: 'DELETE' });
				expect(await given()).toHaveLength(0);
			}),
		30_000
	);
});
