import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { WebSocket } from 'ws';
import { closeDatabase, db } from '../lib/server/db';
import { outputs, projects, studyAnswers, studyRuns } from '../lib/server/db/schema';
import type { AsrEvents } from '../lib/server/realtime-asr';
import { useTestDatabase } from '../lib/server/testing';
import type { StudyPlan } from '../lib/domain';

const asr = vi.hoisted(() => ({ events: undefined as AsrEvents | undefined }));
vi.mock('../lib/server/realtime-asr', () => ({
	requireTranscription: () => {},
	openRealtimeAsr: (events: AsrEvents) => {
		asr.events = events;
		setTimeout(() => events.onReady(), 5);
		return {
			send: async () => {},
			// Ending the stream flushes the last turn, then closes it cleanly.
			end: () => setTimeout(() => events.onClose(1000), 5),
			terminate: () => {},
			settled: async () => {},
			open: true,
			bufferedAmount: 0
		};
	}
}));
vi.mock('../lib/server/claude', async (importOriginal) => ({
	...(await importOriginal<typeof import('../lib/server/claude')>()),
	offeredModel: async (id: string) => id
}));
vi.mock('../lib/server/elevenlabs', () => ({
	speechCatalog: async () => ({ voices: [{ voiceId: 'voice1', name: 'Rachel', description: '' }] }),
	// Odd chunk sizes: the socket must never split a sample.
	speakStream: async function* ({ text }: { text: string }) {
		yield Buffer.alloc(3, text.length);
		yield Buffer.alloc(5, text.length);
	}
}));
const replies = vi.hoisted(() => [] as string[]);
/** When set, the next reply is refused by Claude's usage limit. */
const limited = vi.hoisted(() => ({ next: false }));
vi.mock('../lib/server/tutor', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../lib/server/tutor')>();
	class TutorConversation {
		async warm() {}
		async ask(_prompt: string, onDelta: (delta: string) => void) {
			if (limited.next) {
				limited.next = false;
				const { ProviderLimit } = await import('../lib/server/config');
				throw new ProviderLimit('Claude', null, 'Your Claude usage limit is reached.');
			}
			const reply = replies.shift() ?? '';
			// Stream in small pieces, like Claude.
			for (let i = 0; i < reply.length; i += 7) onDelta(reply.slice(i, i + 7));
			return reply;
		}
		async close() {}
	}
	return { ...actual, TutorConversation };
});
const { studySession } = await import('./study-socket');

const segment = (n: number) => ({
	title: `Part ${n}`,
	explanation: `Explanation ${n}.`,
	question: `Question ${n}?`,
	keyPoints: ['Water moves to the salt'],
	modelAnswer: 'Water moves towards the salt.',
	misconceptions: [],
	citations: [{ materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' }]
});
/** Two sittings: a chapter of two segments, then a chapter of one. */
const plan: StudyPlan = {
	title: 'Osmosis',
	intro: 'Two chapters follow.',
	chapters: [
		{ title: 'Osmosis', parts: [{ title: 'Osmosis', segments: [segment(1), segment(2)] }] },
		{ title: 'Plants', parts: [{ title: 'Plants', segments: [segment(3)] }] }
	]
};

/** Runs a test against a fresh session with its clips on disk, in a run of the given sitting. */
async function withSession(
	test: (outputId: string, runId: string) => Promise<void>,
	sitting: { partIndex: number; segmentIndex: number } = { partIndex: 0, segmentIndex: 0 }
) {
	replies.length = 0;
	const environment = await useTestDatabase('socket');
	const { data } = environment;
	const [project] = await db().insert(projects).values({ name: 'Socket' }).returning();
	try {
		const [output] = await db()
			.insert(outputs)
			.values({
				projectId: project.id,
				kind: 'session',
				title: plan.title,
				content: '',
				study: {
					plan,
					voiceId: 'voice1',
					voiceName: 'Rachel',
					speechModelId: 'flash',
					speechModelName: 'Flash',
					characters: 0
				},
				materialIds: [],
				sourceSnapshot: [],
				modelId: 'test-model'
			})
			.returning();
		const parts = join(data, 'audio', output.id, 'parts');
		await mkdir(parts, { recursive: true });
		for (const key of [
			'intro',
			'000-explanation',
			'000-question',
			'001-explanation',
			'001-question',
			'002-explanation',
			'002-question'
		]) {
			await writeFile(join(parts, `${key}.json`), JSON.stringify({ characters: '', startsMs: [] }));
			await writeFile(join(parts, `${key}.pcm`), Buffer.alloc(4, 1));
		}
		const [run] = await db()
			.insert(studyRuns)
			.values({ outputId: output.id, ...sitting })
			.returning();
		await test(output.id, run.id);
	} finally {
		await db().delete(projects).where(eq(projects.id, project.id));
		await environment.restore();
	}
}

/** The captions and marks sent while a clip played, up to its end. */
function spokenAlong(sent: unknown[], clip: unknown) {
	const from = sent.indexOf(clip);
	const end = sent.findIndex((m, i) => i > from && (m as { type: string }).type === 'clipEnd');
	return sent
		.slice(from + 1, end)
		.filter((m) => ['caption', 'mark'].includes((m as { type: string }).type));
}

/** A browser that plays every clip at once and answers each question out loud. */
function browser(answers: string[]) {
	const client = new EventEmitter() as EventEmitter & {
		readyState: number;
		sent: unknown[];
		binary: Buffer[];
		send(data: unknown): void;
		close(code: number): void;
		ping(): void;
	};
	client.readyState = 1;
	client.sent = [];
	client.binary = [];
	const reply = (value: unknown) =>
		setTimeout(() => client.emit('message', Buffer.from(JSON.stringify(value)), false), 1);
	client.send = (data) => {
		if (Buffer.isBuffer(data)) return void client.binary.push(data);
		const message = JSON.parse(String(data));
		client.sent.push(message);
		if (message.type === 'clipEnd') reply({ type: 'played', clip: message.clip });
		if (message.type === 'listen') {
			const answer = answers.shift() ?? '';
			setTimeout(() => {
				void asr.events!.onComplete({ turnId: 0, text: answer, startMs: 0 });
			}, 5);
			// Pauses never end an answer: the learner presses I'm done.
			setTimeout(() => reply({ type: 'done' }), 30);
		}
	};
	client.close = (code) => {
		client.readyState = 3;
		client.emit('close', code);
	};
	client.ping = () => {};
	return client;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)('Study session socket', () => {
	it('replays unconfirmed feedback on resume and ends early on request', async () => {
		await withSession(async (outputId, runId) => {
			// The first answer was graded, but the browser disconnected before it played.
			await db().insert(studyAnswers).values({
				runId,
				segmentIndex: 0,
				attempt: 1,
				answer: 'Water moves.',
				verdict: 'correct',
				next: 'continue',
				feedback: 'Saved feedback.'
			});
			const client = browser([]);
			// End the session as soon as the tutor starts listening again.
			const send = client.send;
			client.send = (data) => {
				send(data);
				if (!Buffer.isBuffer(data) && JSON.parse(String(data)).type === 'listen')
					setTimeout(() => client.emit('message', Buffer.from('{"type":"end"}'), false), 1);
			};
			await studySession(client as unknown as WebSocket, outputId, runId, 'token');
			const clips = client.sent.filter((m) => (m as { type: string }).type === 'clip');
			expect(clips.map((m) => (m as { kind: string }).kind)).toEqual([
				'feedback',
				'explanation',
				'question'
			]);
			// Saved feedback is captioned and marked sentence by sentence, like a live reply.
			expect(clips[0]).toMatchObject({ sentences: [] });
			expect(spokenAlong(client.sent, clips[0])).toEqual([
				{ type: 'caption', text: 'Saved feedback.' },
				{ type: 'mark', sentence: 0 }
			]);
			expect(client.sent.at(-1)).toEqual({ type: 'complete' });
			const [saved] = await db().select().from(studyRuns).where(eq(studyRuns.id, runId));
			expect(saved).toMatchObject({ status: 'complete', segmentIndex: 1, attempt: 1 });
			expect(saved.completedAt).not.toBeNull();
		});
	});
	it('explains, listens, grades, follows up once and saves the whole protocol', async () => {
		await withSession(async (outputId, runId) => {
			replies.push(
				'{"verdict":"partial","next":"followUp","gap":"which side has more salt"}\nGood start. Which side has more salt?',
				'{"verdict":"correct","next":"followUp"}\nExactly, the water follows the salt.',
				'{"verdict":"correct","next":"continue"}\nRight again.',
				'You did well. Review the salt side tomorrow.'
			);
			const client = browser(['Water moves.', 'The outside.', 'It swells.']);
			const closed = new Promise<number>((resolve) => client.on('close', resolve));
			await studySession(client as unknown as WebSocket, outputId, runId, 'token');
			expect(await closed).toBe(1000);

			const clips = client.sent
				.filter((m): m is { type: string; kind: string } => (m as { type: string }).type === 'clip')
				.map((m) => m.kind);
			expect(clips).toEqual([
				'intro',
				'explanation',
				'question',
				'feedback',
				'feedback',
				'explanation',
				'question',
				'feedback',
				'wrapup'
			]);
			// A saved clip comes with its sentences; a reply captions each and marks its voice.
			const announced = client.sent.filter((m) => (m as { type: string }).type === 'clip');
			expect(announced[1]).toMatchObject({
				kind: 'explanation',
				sentences: [{ text: 'Explanation 1.', startMs: 0 }]
			});
			expect(announced[3]).toMatchObject({ kind: 'feedback', sentences: [] });
			expect(spokenAlong(client.sent, announced[3])).toEqual([
				{ type: 'caption', text: 'Good start. Which side has more salt?' },
				{ type: 'mark', sentence: 0 }
			]);
			expect(client.sent).toContainEqual({ type: 'heard', text: 'The outside.' });
			expect(client.sent.at(-1)).toEqual({ type: 'complete' });
			expect(client.binary.every((frame) => frame.length % 2 === 0)).toBe(true);

			const [saved] = await db().select().from(studyRuns).where(eq(studyRuns.id, runId));
			expect(saved).toMatchObject({ status: 'complete', segmentIndex: 2, attempt: 1 });
			const answers = await db()
				.select()
				.from(studyAnswers)
				.where(eq(studyAnswers.runId, runId))
				.orderBy(studyAnswers.segmentIndex, studyAnswers.attempt);
			expect(
				answers.map(({ segmentIndex, attempt, answer, verdict, next, gap, feedback }) => ({
					segmentIndex,
					attempt,
					answer,
					verdict,
					next,
					gap,
					feedback
				}))
			).toEqual([
				{
					segmentIndex: 0,
					attempt: 1,
					answer: 'Water moves.',
					verdict: 'partial',
					next: 'followUp',
					gap: 'which side has more salt',
					feedback: 'Good start. Which side has more salt?'
				},
				{
					segmentIndex: 0,
					attempt: 2,
					answer: 'The outside.',
					verdict: 'correct',
					// The last attempt always moves on, whatever the tutor asked for.
					next: 'continue',
					gap: '',
					feedback: 'Exactly, the water follows the salt.'
				},
				{
					segmentIndex: 1,
					attempt: 1,
					answer: 'It swells.',
					verdict: 'correct',
					next: 'continue',
					gap: '',
					feedback: 'Right again.'
				}
			]);
		});
	});
	it('runs a later part from its first segment without the intro and stops at its end', async () => {
		await withSession(
			async (outputId, runId) => {
				replies.push(
					'{"verdict":"correct","next":"continue"}\nRight, roots take up water.',
					'Well done. Review the roots tomorrow.'
				);
				const client = browser(['Roots take up water.']);
				await studySession(client as unknown as WebSocket, outputId, runId, 'token');
				const clips = client.sent
					.filter(
						(m): m is { type: string; kind: string } => (m as { type: string }).type === 'clip'
					)
					.map((m) => m.kind);
				expect(clips).toEqual(['explanation', 'question', 'feedback', 'wrapup']);
				// Positions are told relative to the part.
				expect(client.sent).toContainEqual(
					expect.objectContaining({ type: 'state', segment: 0, segments: 1, part: 'Plants' })
				);
				const [saved] = await db().select().from(studyRuns).where(eq(studyRuns.id, runId));
				expect(saved).toMatchObject({ status: 'complete', partIndex: 1, segmentIndex: 3 });
				const answers = await db().select().from(studyAnswers).where(eq(studyAnswers.runId, runId));
				expect(answers).toMatchObject([{ segmentIndex: 2, attempt: 1, verdict: 'correct' }]);
			},
			{ partIndex: 1, segmentIndex: 2 }
		);
	});
	it('ends the session on a malformed message instead of throwing out of the socket', async () => {
		await withSession(async (outputId, runId) => {
			const client = browser([]);
			const closed = new Promise<number>((resolve) => client.on('close', resolve));
			const session = studySession(client as unknown as WebSocket, outputId, runId, 'token');
			client.emit('message', Buffer.from('not json'), false);
			await session;
			expect(await closed).toBe(1011);
			expect(client.sent).toContainEqual({
				type: 'error',
				message: 'Unknown study session message.',
				retryable: true
			});
		});
	});
	it('tells the browser which provider ran out when a usage limit stops the session', async () => {
		await withSession(async (outputId, runId) => {
			limited.next = true;
			const client = browser(['Water moves to the salt.']);
			await studySession(client as unknown as WebSocket, outputId, runId, 'token');
			expect(client.sent).toContainEqual({
				type: 'error',
				message: 'Your Claude usage limit is reached.',
				retryable: true,
				limit: { provider: 'Claude', resetsAt: null }
			});
		});
	});
	afterAll(() => closeDatabase());
});
