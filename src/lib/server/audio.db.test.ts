import { describe, expect, it, vi } from 'vitest';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { db, closeDatabase } from './db';
import {
	attempts,
	jobs,
	lessonAnswers,
	materials,
	outputs,
	projects,
	sourceChunks,
	sourceExercises,
	studyAnswers
} from './db/schema';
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
// Audio summaries and study sessions share this file: their job workers must never run at the
// same time, or one test's worker would claim the other's job.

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
/** A voiced turn of 200 ms whose characters are spoken one millisecond apart. */
const spoken = (tag: string) => Buffer.concat([HEADER, Buffer.from(tag), Buffer.alloc(3200)]);
const aligned = (tag: string, requestId: string, text: string) => ({
	audio: spoken(tag),
	requestId,
	alignment: { characters: text, startsMs: [...text].map((_, i) => i) }
});
/** The playing time of joined bytes at 128 kbps. */
const ms = (...buffers: Buffer[]) => Math.round(Buffer.concat(buffers).length / 16);
async function waitFor(jobId: string, status: string) {
	for (let i = 0; i < 200; i++) {
		const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
		if (job.status === status) return job;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`Job did not reach ${status}.`);
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('Audio summaries', () => {
	it('voices a cited dialogue in two voices, resumes after a failure and serves the joined MP3', async () => {
		const environment = await useTestDatabase('audio');
		const { data } = environment;
		const [project] = await db().insert(projects).values({ name: 'Navigation' }).returning();
		const call = callApi;
		const stop = startWorkers();
		try {
			const [material] = await db()
				.insert(materials)
				.values({
					projectId: project.id,
					name: 'Compass',
					filename: 'compass.txt',
					mimeType: 'text/plain',
					kind: 'file',
					status: 'ready'
				})
				.returning();
			await db().insert(sourceChunks).values({
				materialId: material.id,
				ordinal: 0,
				locator: 'page:1',
				text: 'The needle points north because the Earth acts like a magnet.'
			});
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
				.mockResolvedValueOnce(aligned('one', 'req-1', turns[0].text))
				.mockRejectedValueOnce(
					new ProviderLimit('ElevenLabs', null, 'ElevenLabs credits are used up.')
				);

			// An unknown voice is refused before anything is queued.
			const unknown = await call(`/api/projects/${project.id}/generate`, {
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
			const same = await call(`/api/projects/${project.id}/generate`, {
				body: { ...dialogue, learnerVoiceId: 'voice1' }
			}).catch((cause) => cause);
			expect(same).toMatchObject({ status: 400 });

			const response = await call(`/api/projects/${project.id}/generate`, { body: dialogue });
			expect(response.status).toBe(202);
			const { jobId } = await response.json();
			const failed = await waitFor(jobId, 'failed');
			expect(failed.error).toBe('ElevenLabs credits are used up.');
			expect(await (await call(`/api/jobs/${jobId}`)).json()).toMatchObject({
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

			// The script is written along an outline: the first call opens it, the last one closes it.
			const prompts = vi.mocked(claudeRun).mock.calls.map(([run]) => run.prompt);
			expect(prompts[0]).toContain('Outline an audio summary');
			expect(prompts[1]).toContain('1. Hook');
			expect(prompts[1]).toContain('do not close the summary');
			expect(prompts[2]).toContain('No hook');
			expect(prompts[2]).toContain('Final recap');
			// The plan is gone once the script is saved for voicing.
			await expect(access(join(outputDir(jobId), 'plan.json'))).rejects.toThrow();

			// The retry keeps the script and the first turn's audio.
			vi.mocked(speakAligned)
				.mockResolvedValueOnce(aligned('two', 'req-2', turns[1].text))
				.mockResolvedValueOnce(aligned('three', 'req-3', turns[2].text))
				.mockResolvedValueOnce(aligned('four', 'req-4', turns[3].text));
			expect((await call(`/api/jobs/${jobId}/retry`, { body: {} })).status).toBe(202);
			const done = await waitFor(jobId, 'succeeded');
			expect(claudeRun).toHaveBeenCalledTimes(3);
			expect(speakAligned).toHaveBeenCalledTimes(5);
			expect(speak).not.toHaveBeenCalled();
			// Each voice is stitched only to its own earlier requests.
			expect(vi.mocked(speakAligned).mock.calls[2][0]).toMatchObject({
				text: turns[1].text,
				voiceId: 'voice1',
				modelId: 'eleven_v4',
				previousRequestIds: [],
				nextText: turns[2].text
			});
			expect(vi.mocked(speakAligned).mock.calls[3][0]).toMatchObject({
				voiceId: 'voice1',
				previousRequestIds: ['req-2']
			});
			expect(vi.mocked(speakAligned).mock.calls[4][0]).toMatchObject({
				voiceId: 'voice2',
				previousRequestIds: ['req-1']
			});

			const [one, two, three, four] = ['one', 'two', 'three', 'four'].map(spoken);
			const breath = silenceMp3(250, HEADER);
			const think = silenceMp3(2000, HEADER);
			const firstChapter = [one, breath, two, think];
			const expected = Buffer.concat([...firstChapter, three, breath, four]);
			const second = ms(one, breath);
			const fourth = ms(...firstChapter, three, breath);
			const [output] = await db().select().from(outputs).where(eq(outputs.id, done.outputId!));
			expect(output).toMatchObject({
				kind: 'audio',
				title: 'How a compass works',
				options: { coverage: 'light' },
				content: [
					'## 1. The needle',
					`**Learner:** ${turns[0].text}`,
					`**Tutor:** ${turns[1].text}`,
					'## 2. The Earth',
					`**Tutor:** ${turns[2].text}`,
					`**Learner:** ${turns[3].text}`
				].join('\n\n'),
				audio: {
					style: 'dialogue',
					voices,
					speechModelId: 'eleven_v4',
					speechModelName: 'Eleven v4',
					durationMs: Math.round(expected.length / 16),
					characters: turns.map((turn) => turn.text).join('').length,
					// Every sentence starts where ElevenLabs timed its first character in its turn.
					chapters: [
						{
							title: 'The needle',
							startMs: 0,
							parts: [
								{
									title: 'The needle',
									startMs: 0,
									turns: [
										{
											speaker: 'learner',
											sentences: [{ text: turns[0].text, startMs: 0 }],
											endMs: ms(one),
											pauseMs: 0
										},
										{
											speaker: 'tutor',
											sentences: [
												{
													text: 'A magnetised needle lines up with the field of the Earth.',
													startMs: second
												},
												{
													text: 'Pause and think: why?',
													startMs: second + turns[1].text.indexOf('Pause')
												}
											],
											endMs: ms(one, breath, two),
											pauseMs: 2000
										}
									]
								}
							]
						},
						{
							title: 'The Earth',
							startMs: ms(...firstChapter),
							parts: [
								{
									title: 'The Earth',
									startMs: ms(...firstChapter),
									turns: [
										{
											speaker: 'tutor',
											sentences: [{ text: turns[2].text, startMs: ms(...firstChapter) }],
											endMs: ms(...firstChapter, three),
											pauseMs: 0
										},
										{
											speaker: 'learner',
											sentences: [{ text: turns[3].text, startMs: fourth }],
											endMs: ms(expected),
											pauseMs: 0
										}
									]
								}
							]
						}
					]
				}
			});
			const details = await (await call(`/api/outputs/${output.id}`)).json();
			expect(details.output.audio).toMatchObject({ style: 'dialogue', voices });
			expect(details.output.options).toEqual({ coverage: 'light' });

			// Renaming trims the title and changes nothing else.
			const rename = (title: string) =>
				call(`/api/outputs/${output.id}`, { method: 'PATCH', body: { title } });
			const renamed = await (await rename(' Compass basics ')).json();
			expect(renamed.output).toEqual({ ...details.output, title: 'Compass basics' });
			expect(await rename('  ').catch((cause) => cause)).toMatchObject({ status: 400 });
			const list = await (await call(`/api/projects/${project.id}`)).json();
			expect(list.outputs).toMatchObject([{ id: output.id, title: 'Compass basics' }]);
			expect(JSON.stringify(details)).not.toContain(data);

			const file = await call(`/api/outputs/${output.id}/audio`);
			expect(file.headers.get('content-type')).toBe('audio/mpeg');
			expect(Buffer.from(await file.arrayBuffer())).toEqual(expected);
			const partial = await call(`/api/outputs/${output.id}/audio`, {
				headers: { range: 'bytes=4-6' }
			});
			expect(partial.status).toBe(206);
			expect(await partial.text()).toBe('one');
			await expect(access(join(data, 'audio', output.id, 'parts'))).rejects.toThrow();
			expect(await readFile(join(data, 'audio', output.id, 'summary.mp3'))).toEqual(expected);

			// Deleting the project removes its audio files.
			expect((await call(`/api/projects/${project.id}`, { method: 'DELETE' })).status).toBe(200);
			await expect(access(join(data, 'audio', output.id))).rejects.toThrow();
		} finally {
			await stop();
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Study sessions', () => {
	it('plans and pre-voices a session, then keeps one open run with its answers', async () => {
		const environment = await useTestDatabase('study');
		const { data } = environment;
		const [project] = await db().insert(projects).values({ name: 'Biology' }).returning();
		const call = (path: string, body?: unknown) => callApi(path, { body });
		const stop = startWorkers();
		try {
			const [material] = await db()
				.insert(materials)
				.values({
					projectId: project.id,
					name: 'Osmosis',
					filename: 'osmosis.txt',
					mimeType: 'text/plain',
					kind: 'file',
					status: 'ready'
				})
				.returning();
			await db().insert(sourceChunks).values({
				materialId: material.id,
				ordinal: 0,
				locator: 'page:1',
				text: 'Water moves towards the side with more salt.'
			});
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
			vi.mocked(speak).mockImplementation(async ({ text, format }) => {
				expect(format).toBe('pcm_24000');
				return { audio: Buffer.from(text), requestId: `req-${text.length}` };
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
			const prompts = vi.mocked(claudeRun).mock.calls.map(([run]) => run.prompt);
			expect(prompts[1]).toContain('intro: at most 60 words');
			expect(prompts[2]).toContain('Leave intro out');
			expect(speak).toHaveBeenCalledTimes(9);
			const [output] = await db().select().from(outputs).where(eq(outputs.id, done.outputId!));
			expect(output).toMatchObject({
				kind: 'session',
				title: 'Osmosis out loud',
				options: { coverage: 'light' },
				study: {
					voiceId: 'voice1',
					voiceName: 'Rachel',
					speechModelId: 'flash',
					speechModelName: 'Flash'
				}
			});
			expect(output.content).toContain('**Question:** Question 2?');
			expect(output.content).toContain('### Part 2: Cells');
			const parts = join(data, 'audio', output.id, 'parts');
			expect(await readFile(join(parts, 'intro.pcm'), 'utf8')).toBe('Four parts follow.');
			expect(await readFile(join(parts, '003-question.pcm'), 'utf8')).toBe('Question 4?');
			await expect(access(join(data, 'audio', output.id, 'manifest.json'))).rejects.toThrow();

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
			expect(
				details.output.study.plan.chapters[0].parts.map(
					(part: { segments: unknown[] }) => part.segments.length
				)
			).toEqual([2, 2]);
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
		} finally {
			await stop();
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Quizzes', () => {
	it('asks every source exercise at comprehensive coverage and grades fields on the server', async () => {
		const environment = await useTestDatabase('quiz');
		const [project] = await db().insert(projects).values({ name: 'Economics' }).returning();
		const call = callApi;
		const stop = startWorkers();
		try {
			const [material] = await db()
				.insert(materials)
				.values({
					projectId: project.id,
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
				.values([
					{
						materialId: material.id,
						ordinal: 0,
						locator: 'page:1',
						text: 'Rentability relates profit to the capital employed.'
					},
					{
						materialId: material.id,
						ordinal: 1,
						locator: 'page:2#1',
						kind: 'exercise',
						text: '4. How high is the rentability with a profit of 1.000 and equity of 4.000?'
					},
					{
						materialId: material.id,
						ordinal: 2,
						locator: 'page:9',
						kind: 'solution',
						text: '4. - [x] 25 %'
					}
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

			const response = await call(`/api/projects/${project.id}/generate`, {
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
			expect(vi.mocked(claudeRun).mock.calls[3][0].prompt).toContain('page:2#1');
			// The plan is gone once the quiz is saved.
			await expect(access(join(outputDir(jobId), 'plan.json'))).rejects.toThrow();

			const details = await (await call(`/api/outputs/${jobId}`)).json();
			expect(details.output.options).toEqual({
				coverage: 'comprehensive',
				questionStyles: ['choice'],
				questionSource: 'both',
				sourceFigures: true,
				exerciseSets: ['Exercises']
			});
			const { quiz } = details.output;
			expect(quiz.title).toBe('Rentability');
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

			// A part is handed in on its own. A German decimal comma is read; the question left open
			// scores nothing, and the other chapter's question is not part of this attempt.
			const attempt = await call(`/api/outputs/${jobId}/attempts`, {
				body: {
					partId: 'c02p01',
					answers: [{ questionId: 'c02p01q02', values: { value: '25,0 %' } }]
				}
			});
			const { attemptId, jobId: gradeJob } = await attempt.json();
			expect(gradeJob).toBeUndefined();
			const [graded] = await db().select().from(attempts).where(eq(attempts.id, attemptId));
			expect(graded).toMatchObject({ status: 'complete', score: 1, maxScore: 2 });
			expect(graded.grades).toMatchObject([
				{ questionId: 'c02p01q01', state: 'incorrect' },
				{ questionId: 'c02p01q02', state: 'correct' }
			]);
			const otherPart = await call(`/api/outputs/${jobId}/attempts`, {
				body: { partId: 'c02p01', answers: [{ questionId: 'c01p01q01', values: {} }] }
			}).catch((cause) => cause);
			expect(otherPart).toMatchObject({ status: 400 });
			const unknown = await call(`/api/outputs/${jobId}/attempts`, {
				body: { partId: 'nope', answers: [] }
			}).catch((cause) => cause);
			expect(unknown).toMatchObject({ status: 404 });
		} finally {
			await stop();
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});

	it("asks only the sources' exercises for exam practice, whatever the coverage", async () => {
		const environment = await useTestDatabase('exercises');
		const [project] = await db().insert(projects).values({ name: 'Economics' }).returning();
		const call = callApi;
		const stop = startWorkers();
		try {
			const source = {
				projectId: project.id,
				filename: 'script.pdf',
				mimeType: 'application/pdf',
				kind: 'file' as const,
				status: 'ready' as const,
				contentFormat: 'markdown' as const
			};
			const [material, notes] = await db()
				.insert(materials)
				.values([
					{ ...source, name: 'Script' },
					{ ...source, name: 'Notes' }
				])
				.returning();
			await db()
				.insert(sourceChunks)
				.values([
					{
						materialId: material.id,
						ordinal: 0,
						locator: 'page:1',
						text: 'Rentability relates profit to the capital employed.'
					},
					{
						materialId: material.id,
						ordinal: 1,
						locator: 'page:2#1',
						kind: 'exercise',
						text: '4. How high is the rentability with a profit of 1.000 and equity of 4.000?'
					},
					{ materialId: notes.id, ordinal: 0, locator: 'page:1', text: 'Liquidity.' }
				]);
			await sortedExercise(material.id, 'page:2#1', []);
			const practice = (body: Record<string, unknown>) =>
				call(`/api/projects/${project.id}/generate`, {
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
			// The outline follows from the sorted exercises; a question of Claude's own is dropped.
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
			const prompts = vi.mocked(claudeRun).mock.calls.map(([options]) => options.prompt);
			expect(prompts).toHaveLength(1);
			expect(prompts[0]).toContain('nothing else');

			const details = await (await call(`/api/outputs/${jobId}`)).json();
			expect(details.output.options).toEqual({
				questionSource: 'sources',
				sourceFigures: true,
				exerciseSets: ['Exercises']
			});
			const { quiz } = details.output;
			expect(quiz.title).toBe('Script: Exercises');
			expect(quiz.chapters[0].title).toBe('Key figures');
			const [part] = quiz.chapters[0].parts;
			expect(part.title).toBe('Exercises');
			expect(part.questions).toHaveLength(1);
			expect(part.questions[0].sourceExercise.locator).toBe('page:2#1');
		} finally {
			await stop();
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	});
});

describe.skipIf(!process.env.TEST_DATABASE_URL)('Lessons', () => {
	it('writes a few sections at a time, resumes at the missing section and grades answers', async () => {
		const environment = await useTestDatabase('lesson');
		const [project] = await db().insert(projects).values({ name: 'Economics' }).returning();
		const call = callApi;
		const stop = startWorkers();
		try {
			const [material] = await db()
				.insert(materials)
				.values({
					projectId: project.id,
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
				.values([
					{
						materialId: material.id,
						ordinal: 0,
						locator: 'page:1',
						text: 'Rentability relates profit to capital.'
					},
					{
						materialId: material.id,
						ordinal: 1,
						locator: 'page:2#1',
						kind: 'exercise',
						text: '4. Rentability with a profit of 1.000 and equity of 4.000?'
					},
					{
						materialId: material.id,
						ordinal: 2,
						locator: 'page:3',
						text: 'Liquidity keeps a company able to pay.'
					}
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
				.mockRejectedValueOnce(
					new ProviderLimit('Claude', null, 'Your Claude usage limit is reached.')
				);

			const response = await call(`/api/projects/${project.id}/generate`, {
				body: {
					kind: 'lesson',
					materialIds: [material.id],
					modelId: 'test-model',
					coverage: 'comprehensive',
					exerciseSets: ['Exercises']
				}
			});
			const { jobId } = await response.json();
			expect((await waitFor(jobId, 'failed')).error).toBe('Your Claude usage limit is reached.');

			const workspace = await (await call(`/api/projects/${project.id}`)).json();
			expect(workspace.jobs).toContainEqual(
				expect.objectContaining({
					id: jobId,
					checkpoint: { unit: 'sections', saved: 1, total: 2, next: 2 }
				})
			);

			// The retry writes only the section that is missing.
			vi.mocked(claudeRun).mockResolvedValueOnce(result(second));
			await call(`/api/jobs/${jobId}/retry`, { body: {} });
			await waitFor(jobId, 'succeeded');
			expect(claudeRun).toHaveBeenCalledTimes(4);
			await expect(access(join(outputDir(jobId), 'plan.json'))).rejects.toThrow();

			const details = await (await call(`/api/outputs/${jobId}`)).json();
			expect(details.output.options).toEqual({
				coverage: 'comprehensive',
				questionStyles: ['choice', 'embedded', 'written'],
				questionSource: 'both',
				sourceFigures: true,
				exerciseSets: ['Exercises']
			});
			const { lesson } = details.output.lesson;
			expect(lesson.chapters.map((chapter: { id: string }) => chapter.id)).toEqual(['c01', 'c02']);
			const [exercise] = lesson.chapters[0].parts[0].sections[0].questions;
			const [liquidity] = lesson.chapters[1].parts;
			const [written] = liquidity.sections[0].questions;
			expect(exercise.id).toBe('c01s01q1');
			expect(liquidity.id).toBe('c02p01');
			expect(liquidity.sections[0].beats.map((item: { id: string }) => item.id)).toEqual([
				'c02s01b1',
				'c02s01b2'
			]);
			expect(details.output.content).toContain('## 2. Liquidity');
			expect(details.answers).toEqual([]);

			// A closed question is graded at once, without Claude.
			const closed = await (
				await call(`/api/outputs/${jobId}/answers`, {
					body: { questionId: exercise.id, values: { profit_rate: '20' } }
				})
			).json();
			expect(closed.jobId).toBeUndefined();
			expect(closed.answer).toMatchObject({ status: 'graded', result: { state: 'incorrect' } });
			await call(`/api/outputs/${jobId}/answers`, {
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
				await call(`/api/outputs/${jobId}/answers`, {
					body: { questionId: written.id, values: { why: 'Money matters.' } }
				})
			).json();
			expect(open.answer.status).toBe('grading');
			await waitFor(open.jobId, 'succeeded');
			const after = await (await call(`/api/outputs/${jobId}`)).json();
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
			const given = () =>
				db().select().from(lessonAnswers).where(eq(lessonAnswers.outputId, jobId));
			expect(await given()).toHaveLength(3);

			const unknown = await call(`/api/outputs/${jobId}/answers`, {
				body: { questionId: 'nope', values: {} }
			}).catch((cause) => cause);
			expect(unknown).toMatchObject({ status: 404 });

			// Without a voice nothing can be voiced; with one, each clip is voiced exactly once.
			const clip = `/api/outputs/${jobId}/clips/c02s01b1`;
			expect(await call(clip, { body: {} }).catch((cause) => cause)).toMatchObject({ status: 409 });
			vi.mocked(speechCatalog).mockResolvedValue({
				voices: [{ voiceId: 'voice1', name: 'Rachel', description: '' }],
				models: [
					{ modelId: 'eleven_v4', name: 'Eleven v4', costMultiplier: 1, maxCharacters: 10000 }
				]
			});
			const chosen = await (
				await call(`/api/outputs/${jobId}/voice`, {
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
				(await (await call(`/api/outputs/${jobId}`)).json()).output.lesson.voice;
			vi.mocked(speak)
				.mockReset()
				.mockResolvedValue({ audio: part('clip'), requestId: 'r' });
			// Reading a clip never voices it.
			expect(await call(clip).catch((cause) => cause)).toMatchObject({ status: 404 });
			expect(speak).not.toHaveBeenCalled();
			await Promise.all([call(clip, { body: {} }), call(clip, { body: {} })]);
			await call(clip, { body: {} });
			expect(speak).toHaveBeenCalledTimes(1);
			expect(vi.mocked(speak).mock.calls[0][0]).toMatchObject({
				text: 'Liquidity means bills can be paid.',
				voiceId: 'voice1',
				modelId: 'eleven_v4'
			});
			expect(Buffer.from(await (await call(clip)).arrayBuffer())).toEqual(part('clip'));
			for (const bad of ['nope', '..%2F..%2Fplan', `${exercise.id}-maybe`])
				expect(
					await call(`/api/outputs/${jobId}/clips/${bad}`, { body: {} }).catch((cause) => cause)
				).toMatchObject({ status: 404 });
			// What the tutor says about an answer: the notes on its mistakes, each voiced once.
			const answerClip = (id: string) => `/api/outputs/${jobId}/clips/answer-${id}`;
			await call(answerClip(closed.answer.id), { body: {} });
			expect((await call(answerClip(closed.answer.id))).status).toBe(200);
			const again = await (
				await call(`/api/outputs/${jobId}/answers`, {
					body: { questionId: exercise.id, values: { profit_rate: '21' } }
				})
			).json();
			await call(answerClip(again.answer.id), { body: {} });
			await call(`/api/outputs/${jobId}/clips/${exercise.id}-profit_rate`, { body: {} });
			// A closed answer without mistakes has nothing to say.
			const right = await (
				await call(`/api/outputs/${jobId}/answers`, {
					body: { questionId: exercise.id, values: { profit_rate: '25' } }
				})
			).json();
			expect(
				await call(answerClip(right.answer.id), { body: {} }).catch((cause) => cause)
			).toMatchObject({ status: 404 });
			// Claude's feedback on a written answer is always said.
			const writtenAnswer = after.answers.find(
				(item: { questionId: string }) => item.questionId === written.id
			);
			await call(answerClip(writtenAnswer.id), { body: {} });
			expect(vi.mocked(speak).mock.calls.map(([request]) => request.text)).toEqual([
				'Liquidity means bills can be paid.',
				'Divide profit by capital.',
				'Name solvency.'
			]);

			// "Voice everything now" voices the explanations that are still missing.
			const all = await (await call(`/api/outputs/${jobId}/voice-all`, { body: {} })).json();
			await waitFor(all.jobId, 'succeeded');
			expect(speak).toHaveBeenCalledTimes(5);
			expect(await savedVoice()).toEqual({ ...chosen.voice, mode: 'all' });
			// Choosing the same voice again keeps its clips and its mode.
			await call(`/api/outputs/${jobId}/voice`, {
				method: 'PUT',
				body: { voiceId: 'voice1', speechModelId: 'eleven_v4' }
			});
			expect(await savedVoice()).toMatchObject({ mode: 'all' });
			// Turning the voice off discards the clips.
			await call(`/api/outputs/${jobId}/voice`, { method: 'DELETE' });
			expect(await savedVoice()).toBeNull();
			await expect(access(join(outputDir(jobId), 'clips'))).rejects.toThrow();
			await call(`/api/outputs/${jobId}/answers`, { method: 'DELETE' });
			expect(await given()).toHaveLength(0);
		} finally {
			await stop();
			await db().delete(projects).where(eq(projects.id, project.id));
			await closeDatabase();
			await environment.restore();
		}
	}, 30_000);
});
