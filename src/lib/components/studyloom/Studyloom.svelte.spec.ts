import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import JobActivity from './JobActivity.svelte';
import Upload from './Upload.svelte';
import {
	quizSchema,
	type ClaudeModel,
	type Job,
	type Conversation,
	type LibraryEntry,
	type LibraryFolder,
	type Message,
	type Answer,
	type QuizAttempt,
	type StudyOutput
} from '#lib/domain.js';
import Chat from './Chat.svelte';
import LibraryBrowser from './library/LibraryBrowser.svelte';
import MoveDialog from './library/MoveDialog.svelte';
import Markdown from './Markdown.svelte';
import QuestionCard from './QuestionCard.svelte';
import QuestionForm from './QuestionForm.svelte';
import GenerateForm from './GenerateForm.svelte';
import StudyPlayer from './StudyPlayer.svelte';
import QuizAttemptView from './QuizAttempt.svelte';
import type { TutorSession } from '#lib/study/tutor.svelte.js';
import Projects from '../../../routes/projects/+page.svelte';

function response(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

function chooseFile() {
	const input = document.querySelector<HTMLInputElement>('input[type="file"]');
	if (!input) throw new Error('File picker was not rendered.');
	const files = new DataTransfer();
	files.items.add(new File(['abc'], 'notes.xyz'));
	input.files = files.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => vi.restoreAllMocks());

describe('Upload', () => {
	it('deletes the pending source before clearing it', async () => {
		const onSaved = vi.fn();
		const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const path = String(input);
			if (path.endsWith('/uploads')) return response({ materialId: 'material-1', chunkSize: 2 });
			if (path.endsWith('/complete')) return response({ message: 'Finish failed' }, 500);
			if (init?.method === 'DELETE') return response({ ok: true });
			return response({ ok: true });
		});
		render(Upload, { projectId: 'project-1', modelId: 'model-1', onSaved });
		chooseFile();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Finish failed');

		await page.getByRole('button', { name: 'Discard' }).click();
		await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/materials/material-1',
			expect.objectContaining({ method: 'DELETE' })
		);
		await expect.element(page.getByRole('button', { name: 'Discard' })).not.toBeInTheDocument();
	});

	it('keeps a pending upload resumable when deletion fails', async () => {
		const onSaved = vi.fn();
		let chunkCalls = 0;
		let completeCalls = 0;
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const path = String(input);
			if (path.endsWith('/uploads')) return response({ materialId: 'material-2', chunkSize: 2 });
			if (path.includes('/chunks/')) {
				chunkCalls++;
				return response({ ok: true });
			}
			if (path.endsWith('/complete')) {
				completeCalls++;
				return completeCalls === 1
					? response({ message: 'Finish failed' }, 500)
					: response({ ok: true });
			}
			if (init?.method === 'DELETE') return response({ message: 'Cannot delete' }, 500);
			return response({ ok: true });
		});
		render(Upload, { projectId: 'project-1', modelId: 'model-1', onSaved });
		chooseFile();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Finish failed');

		await page.getByRole('button', { name: 'Discard' }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Cannot delete');
		await expect.element(page.getByRole('button', { name: 'Resume upload' })).toBeInTheDocument();
		expect(onSaved).not.toHaveBeenCalled();

		await page.getByRole('button', { name: 'Resume upload' }).click();
		await vi.waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
		expect(chunkCalls).toBe(2);
		expect(completeCalls).toBe(2);
	});
});

const conversations: Conversation[] = ['a', 'b', 'c', 'created'].map((id) => ({
	id,
	projectId: 'project-1',
	title: `Conversation ${id.toUpperCase()}`,
	materialIds: ['source-1'],
	modelId: 'model-1',
	createdAt: '2026-01-01T00:00:00Z',
	updatedAt: '2026-01-01T00:00:00Z'
}));
const models: ClaudeModel[] = [{ modelId: 'model-1', displayLabel: 'Model 1', description: '' }];

function result(id: string) {
	const message: Message = {
		id: `message-${id}`,
		conversationId: id,
		role: 'user',
		content: `Message ${id.toUpperCase()}`,
		citations: [],
		modelId: null,
		createdAt: '2026-01-01T00:00:00Z'
	};
	return new Response(
		JSON.stringify({
			conversation: conversations.find((item) => item.id === id),
			messages: [message]
		}),
		{ status: 200, headers: { 'content-type': 'application/json' } }
	);
}

function selectConversation(id: string) {
	const select = document.querySelector<HTMLSelectElement>('#conversation');
	if (!select) throw new Error('Conversation picker was not rendered.');
	select.value = id;
	select.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Chat', () => {
	it('restores the loaded conversation after failure and ignores late responses', async () => {
		const pending = new Map<string, Array<(response: Response) => void>>();
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const id = String(input).split('/').at(-1) ?? '';
			return new Promise<Response>((resolve) => {
				pending.set(id, [...(pending.get(id) ?? []), resolve]);
			});
		});
		function finish(id: string, response: Response) {
			const resolve = pending.get(id)?.shift();
			if (!resolve) throw new Error(`No pending request for ${id}.`);
			resolve(response);
		}
		render(Chat, {
			projectId: 'project-1',
			materialIds: ['source-1'],
			materials: [],
			models,
			conversations,
			jobs: [],
			onChanged: vi.fn()
		});

		selectConversation('a');
		finish('a', result('a'));
		await expect.element(page.getByText('Message A')).toBeInTheDocument();

		selectConversation('b');
		await expect.element(page.getByText('Message A')).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Copy conversation' }))
			.not.toBeInTheDocument();
		finish('b', new Response(JSON.stringify({ message: 'Load failed' }), { status: 500 }));
		await expect.element(page.getByRole('alert')).toHaveTextContent('Load failed');
		await expect.element(page.getByText('Message A')).toBeInTheDocument();
		expect(document.querySelector<HTMLSelectElement>('#conversation')?.value).toBe('a');

		selectConversation('b');
		selectConversation('c');
		finish('c', result('c'));
		await expect.element(page.getByText('Message C')).toBeInTheDocument();
		finish('b', result('b'));
		await expect.element(page.getByText('Message B')).not.toBeInTheDocument();
		expect(document.querySelector<HTMLSelectElement>('#conversation')?.value).toBe('c');
	});

	it('keeps an accepted chat target when its first refresh fails', async () => {
		let createdLoads = 0;
		let finishJob: ((response: Response) => void) | undefined;
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const path = String(input);
			if (path === '/api/conversations/a') return result('a');
			if (path.endsWith('/chat')) return response({ jobId: 'job-1', conversationId: 'created' });
			if (path === '/api/conversations/created') {
				createdLoads++;
				return createdLoads === 1
					? response({ message: 'Conversation unavailable' }, 500)
					: result('created');
			}
			if (path === '/api/jobs/job-1')
				return new Promise<Response>((resolve) => {
					finishJob = resolve;
				});
			throw new Error(`Unexpected request: ${path}`);
		});
		render(Chat, {
			projectId: 'project-1',
			materialIds: ['source-1'],
			materials: [],
			models,
			conversations,
			jobs: [],
			onChanged: vi.fn()
		});

		selectConversation('a');
		await expect.element(page.getByText('Message A')).toBeInTheDocument();
		await page.getByRole('textbox', { name: 'Your question' }).fill('What happened?');
		await page.getByRole('button', { name: 'Send' }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Conversation unavailable');
		expect(document.querySelector<HTMLSelectElement>('#conversation')?.value).toBe('created');
		await expect.element(page.getByText('Message A')).not.toBeInTheDocument();

		await vi.waitFor(() => expect(finishJob).toBeTypeOf('function'));
		finishJob?.(response({ job: { status: 'succeeded' } }));
		await expect.element(page.getByText('Message CREATED')).toBeInTheDocument();
		expect(createdLoads).toBe(2);
		expect(document.querySelector<HTMLSelectElement>('#conversation')?.value).toBe('created');
	});
});

describe('Projects page', () => {
	function serve(projects: Response | (() => Response)) {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
			String(input) === '/api/pins'
				? response({ pins: [] })
				: typeof projects === 'function'
					? projects()
					: projects
		);
	}

	it('shows the first-project prompt only after a successful empty response', async () => {
		serve(() => response({ message: 'Projects unavailable' }, 500));
		const failed = await render(Projects);
		await expect.element(page.getByRole('alert')).toMatchTextContent('Projects unavailable');
		await expect.element(page.getByText('Your first project starts here')).not.toBeInTheDocument();
		await failed.unmount();

		serve(response({ projects: [] }));
		render(Projects);
		await expect.element(page.getByText('Your first project starts here')).toBeInTheDocument();
	});
});

const folders: LibraryFolder[] = [
	{ id: 'uni', parentId: null, name: 'University' },
	{ id: 'docs', parentId: 'uni', name: 'Documents' },
	{ id: 'archive', parentId: 'docs', name: 'Archive' },
	{ id: 'travel', parentId: null, name: 'Travel' }
];

function libraryEntry(overrides: Partial<LibraryEntry>): LibraryEntry {
	return {
		id: 'entry',
		parentId: null,
		kind: 'note',
		name: 'Entry',
		url: '',
		phone: '',
		email: '',
		website: '',
		lecturer: false,
		notes: '',
		text: '',
		filename: null,
		mimeType: null,
		size: 0,
		receivedBytes: 0,
		status: null,
		createdAt: '2026-01-01T00:00:00Z',
		updatedAt: '2026-01-01T00:00:00Z',
		...overrides
	};
}

describe('Library move dialog', () => {
	it('never offers a folder its own subtree as a destination', async () => {
		vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response({ folders }));
		render(MoveDialog, {
			entry: libraryEntry({ id: 'docs', kind: 'folder', name: 'Documents', parentId: 'uni' }),
			onClose: vi.fn(),
			onMoved: vi.fn()
		});

		await expect
			.element(page.getByRole('radio', { name: 'University', exact: false }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('radio', { name: 'Travel', exact: false }))
			.toBeInTheDocument();
		await expect
			.element(page.getByRole('radio', { name: 'Documents', exact: false }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('radio', { name: 'Archive', exact: false }))
			.not.toBeInTheDocument();
	});
});

describe('Audio summary form', () => {
	it('offers a separate learner voice for a dialogue and sends both voices', async () => {
		const bodies: unknown[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const path = String(input);
			if (path === '/api/speech')
				return response({
					voices: [
						{ voiceId: 'voice1', name: 'Rachel', description: '' },
						{ voiceId: 'voice2', name: 'Adam', description: '' }
					],
					models: [{ modelId: 'm1', name: 'Flash', costMultiplier: 0.5, maxCharacters: 1000 }]
				});
			if (path.endsWith('/generate')) {
				bodies.push(JSON.parse(String(init?.body)));
				return response({ message: 'Stop here' }, 503);
			}
			return response({});
		});
		render(GenerateForm, {
			projectId: 'project-1',
			kind: 'audio',
			materialIds: ['material-1'],
			exerciseSets: [],
			models: [
				{
					modelId: 'opus',
					displayLabel: 'Opus',
					description: 'Most capable for complex work'
				}
			],
			quizzes: [],
			available: ['material-1'],
			onSelectSources: () => {},
			onCreated: () => {}
		});
		await expect.element(page.getByLabelText('Narrator voice')).toHaveValue('voice1');
		await page.getByLabelText('Style').selectOptions('dialogue');
		await expect.element(page.getByLabelText('Tutor voice')).toHaveValue('voice1');
		await expect.element(page.getByLabelText('Learner voice')).toHaveValue('voice2');
		await page.getByRole('button', { name: 'Create audio summary' }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Stop here');
		expect(bodies[0]).toMatchObject({
			audioStyle: 'dialogue',
			voiceId: 'voice1',
			learnerVoiceId: 'voice2',
			speechModelId: 'm1'
		});
	});
});

describe('Quiz form', () => {
	const base = {
		id: '22222222-2222-4222-8222-222222222222',
		projectId: 'project-1',
		kind: 'quiz' as const,
		title: 'Sample exam',
		materialIds: ['material-1', 'material-2'],
		createdAt: '2026-11-22T08:00:00Z'
	};
	it('models a quiz on another, without coverage or question types, from its sources', async () => {
		const bodies: unknown[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			if (String(input).endsWith('/generate')) {
				bodies.push(JSON.parse(String(init?.body)));
				return response({ message: 'Stop here' }, 503);
			}
			return response({});
		});
		const onSelectSources = vi.fn();
		render(GenerateForm, {
			projectId: 'project-1',
			kind: 'quiz',
			materialIds: ['material-1'],
			exerciseSets: [],
			models: [{ modelId: 'opus', displayLabel: 'Opus', description: '' }],
			quizzes: [base],
			available: ['material-1', 'material-2'],
			onSelectSources,
			onCreated: () => {}
		});
		await expect.element(page.getByLabelText('Coverage')).toBeInTheDocument();
		await expect
			.element(page.getByLabelText('Questions per base question'))
			.not.toBeInTheDocument();
		await page.getByLabelText('Questions').selectOptions('modeled');
		await expect.element(page.getByLabelText('Base quiz')).toHaveValue(base.id);
		await expect.element(page.getByLabelText('Coverage')).not.toBeInTheDocument();
		await expect.element(page.getByText('Question types')).not.toBeInTheDocument();
		await page.getByRole('button', { name: 'Select its sources' }).click();
		expect(onSelectSources).toHaveBeenCalledWith(base.materialIds);
		await expect.element(page.getByLabelText('Questions per base question')).toHaveValue('1');
		await page.getByLabelText('Questions per base question').selectOptions('2');
		await page.getByRole('button', { name: 'Create quiz' }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Stop here');
		expect(bodies[0]).toMatchObject({
			questionSource: 'modeled',
			baseQuizId: base.id,
			perBaseQuestion: 2
		});
	});
	it('starts modeled on the quiz it was opened from', async () => {
		render(GenerateForm, {
			projectId: 'project-1',
			kind: 'quiz',
			materialIds: base.materialIds,
			exerciseSets: [],
			models: [{ modelId: 'opus', displayLabel: 'Opus', description: '' }],
			quizzes: [base],
			available: base.materialIds,
			baseQuizId: base.id,
			onSelectSources: () => {},
			onCreated: () => {}
		});
		await expect.element(page.getByLabelText('Questions')).toHaveValue('modeled');
		await expect.element(page.getByLabelText('Base quiz')).toHaveValue(base.id);
		await expect
			.element(page.getByRole('button', { name: 'Select its sources' }))
			.not.toBeInTheDocument();
	});
});

describe('Study player', () => {
	it('uses Space to skip speech or finish an answer, but not while typing', async () => {
		const tutor = {
			phase: 'listening',
			speaking: false,
			part: 'Cells · Osmosis',
			segment: 0,
			segments: 4,
			title: 'Water follows salt',
			sentences: [],
			spoken: -1,
			partial: 'Water moves',
			verdict: null,
			error: '',
			primary: vi.fn(),
			end: vi.fn()
		};
		render(StudyPlayer, { tutor: tutor as unknown as TutorSession, onResume: () => {} });
		await expect.element(page.getByRole('button', { name: "I'm done" })).toBeEnabled();
		document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
		expect(tutor.primary).toHaveBeenCalledOnce();
		const input = document.createElement('input');
		document.body.append(input);
		input.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
		expect(tutor.primary).toHaveBeenCalledOnce();
		input.remove();
	});
});

const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
function studyOutput(fields: Partial<StudyOutput>): StudyOutput {
	return {
		id: '33333333-3333-4333-8333-333333333333',
		projectId: 'project-1',
		kind: 'quiz',
		title: 'Costs',
		content: '',
		quiz: null,
		audio: null,
		study: null,
		lesson: null,
		options: {},
		citations: [],
		materialIds: [],
		modelId: 'default',
		createdAt: '2026-11-22T08:00:00Z',
		...fields
	};
}

describe('Quiz attempt', () => {
	const question = (id: string) => ({
		id,
		body: 'Value: {{value}}',
		fields: [{ id: 'value', type: 'number', correct: 25 }],
		explanation: 'Half of 50 is 25.',
		citations: [citation]
	});
	// The first chapter is not divided; the second has two parts.
	const quiz = quizSchema.parse({
		title: 'Costs',
		chapters: [
			{
				id: 'c01',
				title: 'Basics',
				parts: [{ id: 'c01p01', title: 'Basics', questions: [question('q1')] }]
			},
			{
				id: 'c02',
				title: 'Cost accounting',
				parts: [
					{ id: 'c02p01', title: 'Cost types', questions: [question('q2')] },
					{ id: 'c02p02', title: 'Cost centres', questions: [question('q3')] }
				]
			}
		]
	});
	const outputId = '33333333-3333-4333-8333-333333333333';
	const answer = (attemptId: string, questionId: string, score: number): Answer => ({
		id: `answer-${attemptId}-${questionId}`,
		attemptId,
		questionId,
		values: { value: score ? '25' : '20' },
		result: {
			questionId,
			score,
			maxScore: 1,
			state: score ? 'correct' : 'incorrect',
			fields: [
				{
					fieldId: 'value',
					state: score ? 'correct' : 'incorrect',
					score,
					max: 1,
					expected: '25'
				}
			]
		},
		status: 'graded',
		feedback: '',
		createdAt: '2026-11-22T08:00:00Z'
	});
	const attempt = (id: string, partId: string, answers: Answer[]): QuizAttempt => ({
		id,
		outputId,
		partId,
		practiceId: null,
		questionIds: [],
		answers,
		createdAt: '2026-11-22T08:00:00Z'
	});

	it('scores each part from its newest finished attempt', async () => {
		localStorage.clear();
		render(QuizAttemptView, {
			output: studyOutput({ quiz }),
			attempts: [
				attempt('a1', 'c01p01', [answer('a1', 'q1', 1)]),
				attempt('a2', 'c02p01', [answer('a2', 'q2', 0)])
			],
			materials: [],
			onRefresh: vi.fn()
		});
		await expect.element(page.getByText('Overall: 1 / 3 points', { exact: false })).toBeVisible();
		const parts = page.getByRole('navigation', { name: 'Quiz parts' });
		await expect
			.element(parts.getByRole('button', { name: /Part 1 · Cost types.*0 \/ 1 points/ }))
			.toBeVisible();
		// A finished part opens on its results.
		await expect.element(page.getByText('Part score: 1 / 1')).toBeVisible();
	});

	it('checks one question at a time and starts the attempt with the first check', async () => {
		localStorage.clear();
		const calls: [string, unknown][] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const path = String(input);
			calls.push([path, JSON.parse(String(init?.body ?? 'null'))]);
			if (path.endsWith('/attempts'))
				return response({ attempt: attempt('a3', 'c02p02', []) }, 201);
			return response({ answer: answer('a3', 'q3', 1) }, 202);
		});
		const onRefresh = vi.fn();
		render(QuizAttemptView, {
			output: studyOutput({ quiz }),
			attempts: [],
			materials: [],
			onRefresh
		});
		const parts = page.getByRole('navigation', { name: 'Quiz parts' });
		await parts.getByRole('button', { name: /Part 2 · Cost centres/ }).click();
		await expect
			.element(page.getByRole('heading', { name: '2. Cost accounting · Part 2: Cost centres' }))
			.toBeVisible();
		const check = page.getByRole('button', { name: 'Check answer' });
		await expect.element(check).toBeDisabled();
		await page.getByLabelText('Answer 1').fill('25');
		await check.click();
		await expect.element(page.getByText('Correct', { exact: true })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Question 1, correct' })).toBeVisible();
		expect(calls).toEqual([
			[`/api/outputs/${outputId}/attempts`, { partId: 'c02p02' }],
			[
				`/api/outputs/${outputId}/answers`,
				{ attemptId: 'a3', questionId: 'q3', values: { value: '25' } }
			]
		]);
		expect(onRefresh).toHaveBeenCalledOnce();
		// The worked explanation waits until it is asked for.
		const explanation = page.getByText('Half of 50 is 25.');
		await expect.element(explanation).not.toBeInTheDocument();
		await page.getByRole('button', { name: 'Explain answer' }).click();
		await expect.element(explanation).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: 'Explain answer' }))
			.not.toBeInTheDocument();
		await page.getByRole('button', { name: 'See results' }).click();
		await expect.element(page.getByText('Part score: 1 / 1')).toBeVisible();
	});

	it('explains a question before it is checked and leaves it open to answer', async () => {
		localStorage.clear();
		const calls: [string, unknown][] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const path = String(input);
			calls.push([path, JSON.parse(String(init?.body ?? 'null'))]);
			if (path.endsWith('/attempts'))
				return response({ attempt: attempt('a4', 'c01p01', []) }, 201);
			return response({ answer: answer('a4', 'q1', 1) }, 202);
		});
		render(QuizAttemptView, {
			output: studyOutput({ quiz }),
			attempts: [],
			materials: [],
			onRefresh: vi.fn()
		});
		// The explanation helps with the answer: nothing is sent and the question stays open.
		await page.getByRole('button', { name: 'Explain answer' }).click();
		const explanation = page.getByText('Half of 50 is 25.');
		await expect.element(explanation).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: 'Explain answer' }))
			.not.toBeInTheDocument();
		expect(calls).toEqual([]);
		const field = page.getByLabelText('Answer 1');
		await expect.element(field).toBeEnabled();
		await field.fill('25');
		await page.getByRole('button', { name: 'Check answer' }).click();
		await expect.element(page.getByText('Correct', { exact: true })).toBeVisible();
		await expect.element(explanation).toBeVisible();
		expect(calls).toEqual([
			[`/api/outputs/${outputId}/attempts`, { partId: 'c01p01' }],
			[
				`/api/outputs/${outputId}/answers`,
				{ attemptId: 'a4', questionId: 'q1', values: { value: '25' } }
			]
		]);
	});

	it('shows every question solved on the answer sheet and finds them by their words', async () => {
		localStorage.clear();
		const fetch = vi.spyOn(globalThis, 'fetch');
		const sheet = quizSchema.parse({
			title: 'Costs',
			chapters: [
				{
					id: 'c01',
					title: 'Cost types',
					parts: [
						{
							id: 'c01p01',
							title: 'Cost types',
							questions: [
								{
									id: 'q1',
									body: 'Which cost is fixed? {{kind}}',
									fields: [
										{
											id: 'kind',
											type: 'select',
											display: 'radio',
											options: [
												{ id: 'a', text: 'Raw materials' },
												{ id: 'b', text: 'Factory rent' }
											],
											correct: 'b'
										}
									],
									explanation: 'Rent is paid whatever the output.',
									citations: [citation]
								}
							]
						}
					]
				},
				{
					id: 'c02',
					title: 'Investment',
					parts: [
						{
							id: 'c02p01',
							title: 'Investment',
							questions: [
								{
									id: 'q2',
									body: 'The net present value is {{npv}} €.',
									fields: [{ id: 'npv', type: 'number', correct: 1240 }],
									explanation: 'Discount every payment.',
									citations: [citation]
								}
							]
						}
					]
				}
			]
		});
		render(QuizAttemptView, {
			output: studyOutput({ quiz: sheet }),
			attempts: [],
			materials: [],
			onRefresh: vi.fn()
		});
		await page.getByRole('tab', { name: 'Answer sheet' }).click();
		const rent = page.getByRole('region', { name: '1. Cost types' });
		const investment = page.getByRole('region', { name: '2. Investment' });
		await expect.element(rent.getByLabelText('Right answer')).toBeVisible();
		await expect.element(investment).toMatchTextContent('Right answer: 1240');
		await expect.element(page.getByText('2 questions')).toBeVisible();
		expect(page.getByRole('button', { name: 'Check answer' }).elements()).toHaveLength(0);

		await page.getByLabelText('Search the answer sheet').fill('RENT factory');
		await expect.element(page.getByText('1 of 2 questions')).toBeVisible();
		await expect.element(investment).not.toBeInTheDocument();
		await rent.getByRole('button', { name: 'Explain answer' }).click();
		await expect.element(page.getByText('Rent is paid whatever the output.')).toBeVisible();

		await page.getByLabelText('Search the answer sheet').fill('marketing');
		await expect.element(page.getByText('No question contains “marketing”.')).toBeVisible();
		// The answer sheet reads the quiz only.
		expect(fetch).not.toHaveBeenCalled();
	});

	it('adds a question written by hand to a part and deletes one', async () => {
		localStorage.clear();
		const withAdded = structuredClone(quiz);
		withAdded.chapters[0].parts[0].questions.push({
			id: 'c01p01x0000abcd',
			body: 'Which cost is variable? {{f1}}',
			fields: [
				{
					id: 'f1',
					type: 'select',
					display: 'radio',
					points: 1,
					options: [
						{ id: 'o1', text: 'Piece wages', why: '' },
						{ id: 'o2', text: 'Rent', why: '' }
					],
					correct: 'o1',
					why: ''
				}
			],
			explanation: '',
			citations: []
		});
		const withoutFirst = structuredClone(withAdded);
		withoutFirst.chapters[0].parts[0].questions.shift();
		const calls: [string, RequestInit | undefined][] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			calls.push([String(input), init]);
			return response({ quiz: init?.method === 'DELETE' ? withoutFirst : withAdded });
		});
		render(QuizAttemptView, {
			output: studyOutput({ quiz }),
			attempts: [],
			materials: [],
			onRefresh: vi.fn()
		});
		await page.getByRole('tab', { name: 'Answer sheet' }).click();
		const basics = page.getByRole('region', { name: '1. Basics' });
		await basics.getByRole('button', { name: 'Add question' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByLabelText('Question', { exact: true }).fill('Which cost is variable? {{f1}}');
		await dialog.getByLabelText('Option 1', { exact: true }).fill('Piece wages');
		await dialog.getByLabelText('Option 2', { exact: true }).fill('Rent');
		await dialog.getByRole('button', { name: 'Add question' }).click();
		await expect.element(basics).toMatchTextContent('Which cost is variable?');
		// Questions the edit left alone keep their answers in place.
		await expect.element(basics).toMatchTextContent('Value: Right answer: 25');
		await expect.element(dialog).not.toBeInTheDocument();
		const [path, init] = calls[0];
		expect(path).toBe(`/api/outputs/${outputId}/questions`);
		expect(JSON.parse(String(init?.body))).toMatchObject({
			partId: 'c01p01',
			question: {
				body: 'Which cost is variable? {{f1}}',
				fields: [
					{ id: 'f1', type: 'select', correct: 'o1', options: [{ text: 'Piece wages' }, {}] }
				]
			}
		});

		await basics.getByRole('button', { name: 'Delete' }).first().click();
		await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
		await expect.element(basics).not.toMatchTextContent('Value:');
		expect(calls[1][0]).toBe(`/api/outputs/${outputId}/questions/q1`);
		expect(calls[1][1]?.method).toBe('DELETE');
		await expect
			.element(basics.getByRole('heading', { name: 'Question 2' }))
			.not.toBeInTheDocument();
	});
});

describe('Markdown', () => {
	it('formats model text and strips anything that could run or call out', async () => {
		render(Markdown, {
			text: '**Key idea**\n\n<script>window.hacked = true</script><img src="https://example.com/x.png" onerror="window.hacked = true">\n\n[source](https://example.com)'
		});
		await expect.element(page.getByText('Key idea')).toBeInTheDocument();
		expect(document.querySelector('.markdown script, .markdown img')).toBeNull();
		expect(document.querySelector('.markdown a')?.getAttribute('rel')).toBe('noopener noreferrer');
		expect((window as { hacked?: boolean }).hacked).toBeUndefined();
	});
	it('shows stored figures and the output’s own images but no other image', async () => {
		const asset = '11111111-1111-4111-8111-111111111111';
		const outputId = '22222222-2222-4222-8222-222222222222';
		render(Markdown, {
			text: `![Cycle](asset:${asset})\n\n![Job](/api/jobs/${asset})\n\n<img src="/api/jobs/${asset}/cancel">\n\n![Own](image:img01)`,
			outputId
		});
		await expect.poll(() => document.querySelector('.markdown img')).not.toBeNull();
		const images = [...document.querySelectorAll('.markdown img')];
		expect(images.map((image) => image.getAttribute('src'))).toEqual([
			`/api/assets/${asset}/file`,
			`/api/outputs/${outputId}/images/img01`
		]);
		expect(images[0].getAttribute('alt')).toBe('Cycle');
	});
});

describe('Question card', () => {
	const question = {
		id: 'q1',
		body: 'Which partner meets the company where? Rentability is {{rate}}.\n\n| Market | Partner |\n|---|---|\n| Absatzmarkt | {{sales}} |\n| Arbeitsmarkt | {{work}} |',
		fields: [
			{
				id: 'rate',
				type: 'number' as const,
				points: 1,
				correct: 25,
				tolerance: 0,
				unit: '%',
				why: 'Profit divided by capital is 25 percent.'
			},
			...(['sales', 'work'] as const).map((id) => ({
				id,
				type: 'select' as const,
				display: 'dropdown' as const,
				points: 1,
				options: [
					{ id: 'k', text: 'Kunden', why: '' },
					{ id: 'm', text: 'Mitarbeitende', why: '' }
				],
				correct: id === 'sales' ? 'k' : 'm',
				why: `On the ${id} market the company meets ${id === 'sales' ? 'customers' : 'staff'}.`
			}))
		],
		explanation: 'Customers are met on the sales market.',
		citations: []
	};
	const props = {
		question,
		heading: 'Question 1',
		outputId: '22222222-2222-4222-8222-222222222222',
		projectId: 'project-1'
	};
	it('puts an input where each field stands, named by its table row', async () => {
		render(QuestionCard, { ...props, values: {} });
		const sales = page.getByLabelText('Absatzmarkt, Partner');
		await expect.element(sales).toBeInTheDocument();
		await expect.element(page.getByLabelText('Arbeitsmarkt, Partner')).toBeInTheDocument();
		expect(document.body.textContent).not.toContain('{{');
		await sales.selectOptions('Kunden');
		await page.getByLabelText('Answer 1').fill('25');
		await expect.element(sales).toHaveValue('k');
	});
	it('shows the worked explanation with the grade only once it is asked for', async () => {
		const grade = {
			questionId: 'q1',
			score: 0,
			maxScore: 3,
			state: 'incorrect' as const,
			fields: ['rate', 'sales', 'work'].map((fieldId) => ({
				fieldId,
				state: 'incorrect' as const,
				score: 0,
				max: 1,
				expected: ''
			}))
		};
		const screen = await render(QuestionCard, { ...props, values: {}, grade });
		await expect
			.element(page.getByText('Profit divided by capital is 25 percent.'))
			.toBeInTheDocument();
		const explanation = page.getByText('Customers are met on the sales market.');
		await expect.element(explanation).not.toBeInTheDocument();
		await screen.rerender({ explained: true });
		await expect.element(explanation).toBeInTheDocument();
	});
	it('shows the worked explanation before a grade and keeps the fields open', async () => {
		render(QuestionCard, { ...props, values: {}, explained: true });
		await expect
			.element(page.getByText('Customers are met on the sales market.'))
			.toBeInTheDocument();
		await expect.element(page.getByLabelText('Answer 1')).toBeEnabled();
		await expect.element(page.getByLabelText('Absatzmarkt, Partner')).toBeEnabled();
		// The notes on mistakes wait for a grade.
		await expect
			.element(page.getByText('Profit divided by capital is 25 percent.'))
			.not.toBeInTheDocument();
	});

	it('corrects a question in the question form: fields removed, added and answered', async () => {
		const onSubmit = vi.fn(async () => {});
		render(QuestionForm, {
			question,
			outputId: props.outputId,
			projectId: props.projectId,
			submitLabel: 'Save question',
			onSubmit,
			onCancel: vi.fn()
		});
		await page.getByRole('button', { name: 'Remove field rate' }).click();
		// The fields after a removed one keep their own answers.
		const work = page.getByRole('region', { name: 'Answer field work' });
		await work.getByRole('radio', { name: 'Option 1 is the right answer' }).click();
		await work.getByLabelText('Option 2', { exact: true }).fill('Staff');
		await page.getByRole('button', { name: 'Number', exact: true }).click();
		await page
			.getByRole('region', { name: 'Answer field f1' })
			.getByLabelText('Right number')
			.fill('42');

		const sales = page.getByRole('region', { name: 'Answer field sales' });
		await sales.getByLabelText('Option 1', { exact: true }).fill('');
		await page.getByRole('button', { name: 'Save question' }).click();
		await expect.element(sales.getByText('Write the option.')).toBeVisible();
		expect(onSubmit).not.toHaveBeenCalled();

		await sales.getByLabelText('Option 1', { exact: true }).fill('Customers');
		await page.getByRole('button', { name: 'Save question' }).click();
		await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
		const [saved] = onSubmit.mock.calls[0] as unknown as [{ body: string; fields: unknown[] }];
		expect(saved.body).toContain('| Arbeitsmarkt | {{work}} |\n\n{{f1}}');
		expect(saved.body).not.toContain('{{rate}}');
		expect(saved.fields).toMatchObject([
			{ id: 'sales', correct: 'k', options: [{ text: 'Customers' }, { text: 'Mitarbeitende' }] },
			{ id: 'work', correct: 'k', options: [{ text: 'Kunden' }, { text: 'Staff' }] },
			{ id: 'f1', type: 'number', correct: 42 }
		]);
	});
});

describe('Library browser', () => {
	it('moves an item when its row is dropped on a folder row', async () => {
		const children = [
			libraryEntry({ id: 'travel', kind: 'folder', name: 'Travel' }),
			libraryEntry({ id: 'note-1', name: 'Deadline' })
		];
		const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
			const path = String(input);
			if (path === '/api/pins') return response({ pins: [] });
			if (path === '/api/library') return response({ entry: null, children, ancestors: [] });
			return response({ entry: {} });
		});
		render(LibraryBrowser, { entryId: null });
		await expect.element(page.getByText('Deadline')).toBeInTheDocument();

		const row = (name: string) => page.getByText(name).element().closest('li')!;
		const drag = (type: string, target: Element) =>
			target.dispatchEvent(
				new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })
			);
		drag('dragstart', row('Deadline'));
		drag('dragover', row('Travel'));
		drag('drop', row('Travel'));

		await vi.waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/library/note-1',
				expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ parentId: 'travel' }) })
			)
		);
	});
});

describe('Resumable source processing', () => {
	const job: Job = {
		id: 'review-1',
		projectId: 'project-1',
		materialId: 'source-1',
		kind: 'ingest',
		status: 'paused',
		review: { saved: 64, total: 200, unit: 'pages' },
		checkpoint: { saved: 64, total: 200, unit: 'pages', next: 65 },
		limit: { provider: 'Claude', resetsAt: null },
		progress: '',
		error: null,
		outputId: null,
		conversationId: null,
		answerId: null,
		createdAt: '2026-11-22T08:00:00Z',
		updatedAt: '2026-11-22T09:00:00Z'
	};

	it('discards a checkpoint only after confirmation', async () => {
		const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response({}));
		const onChanged = vi.fn();
		render(JobActivity, {
			jobs: [job],
			materials: [{ id: 'source-1', name: 'Lecture notes.pdf' }],
			onChanged
		});
		await page.getByRole('button', { name: 'Discard progress' }).click();
		const dialog = page.getByRole('alertdialog');
		await expect.element(dialog).toBeVisible();
		// Components of earlier tests may still be loading their own data.
		expect(fetchMock).not.toHaveBeenCalledWith('/api/jobs/review-1', expect.anything());
		await dialog.getByRole('button', { name: 'Discard progress' }).click();
		await vi.waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/jobs/review-1',
			expect.objectContaining({ method: 'DELETE' })
		);
	});
});

describe('Interrupted study tool creation', () => {
	it('shows saved sections, then resumes the existing job', async () => {
		const lesson: Job = {
			id: 'lesson-1',
			projectId: 'project-1',
			materialId: null,
			kind: 'lesson',
			status: 'failed',
			checkpoint: { unit: 'sections', saved: 2, total: 5, next: 3, last: 5 },
			limit: { provider: 'Claude', resetsAt: '2026-11-30T21:20:00Z' },
			progress: '',
			error: 'Interrupted',
			outputId: null,
			conversationId: null,
			answerId: null,
			createdAt: '2026-11-22T08:00:00Z',
			updatedAt: '2026-11-22T09:00:00Z'
		};
		const quiz: Job = {
			...lesson,
			id: 'quiz-2',
			kind: 'quiz',
			checkpoint: undefined,
			limit: undefined
		};
		const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response({}));
		const onChanged = vi.fn();
		render(JobActivity, { jobs: [lesson, quiz], materials: [], onChanged });
		await page.getByText('Interrupted jobs (2)').click();
		const row = page.getByRole('listitem').filter({ hasText: 'Lesson' });
		await expect
			.element(row.getByText('Outline saved · 2 of 5 sections saved · 3 remaining'))
			.toBeVisible();
		await expect
			.element(row.getByText('Interrupted while writing sections 3–5 of 5'))
			.toBeVisible();
		await expect.element(row.getByText('Resume from section 3.')).toBeVisible();
		await expect
			.element(
				page
					.getByRole('listitem')
					.filter({ hasText: 'Quiz' })
					.getByRole('button', { name: 'Retry' })
			)
			.toBeVisible();
		await page
			.getByRole('listitem')
			.filter({ hasText: 'Lesson' })
			.getByRole('button', { name: 'Resume creation' })
			.click();
		await vi.waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/jobs/lesson-1/retry',
			expect.objectContaining({ method: 'POST' })
		);
	});
});
