import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lessonSchema, type LessonInfo } from '../domain';
import { speakAligned } from './elevenlabs';
import { beatSentences, ensureClip } from './lesson-voice';

vi.mock('./elevenlabs', () => ({ speakAligned: vi.fn() }));

const narration = 'One two. Three.';
const citation = { materialId: '00000000-0000-4000-8000-000000000001', locator: 'page:1' };
const info: LessonInfo = {
	lesson: lessonSchema.parse({
		title: 'Costs',
		chapters: [
			{
				id: 'c01',
				title: 'Basics',
				parts: [
					{
						id: 'c01p01',
						title: 'Basics',
						sections: [
							{
								id: 'c01s01',
								title: 'Cost types',
								beats: [
									{ id: 'c01s01b1', narration, slide: { kind: 'content', markdown: 'Point' } }
								],
								questions: [],
								citations: [citation]
							}
						]
					}
				]
			}
		]
	}),
	voice: {
		voiceId: 'voice1',
		voiceName: 'Rachel',
		speechModelId: 'flash',
		speechModelName: 'Flash',
		mode: 'onDemand'
	},
	illustrations: false
};
// The stored lesson still has the voice it was asked in.
vi.mock('./db', () => ({
	db: () => ({ select: () => ({ from: () => ({ where: async () => [{ lesson: info }] }) }) })
}));
const output = { id: '00000000-0000-4000-8000-000000000042', lesson: info };
/** One second of 128 kbps MP3, as far as its size goes. */
const SECOND = Buffer.alloc(16_000);

let data = '';
let saved: string | undefined;
beforeEach(async () => {
	saved = process.env.DATA_DIR;
	data = await mkdtemp(join(tmpdir(), 'studyloom-lesson-voice-'));
	process.env.DATA_DIR = data;
	vi.mocked(speakAligned).mockReset();
	vi.mocked(speakAligned).mockImplementation(async ({ text }) => ({
		audio: SECOND,
		requestId: 'r1',
		alignment: { characters: text, startsMs: [...text].map((_, i) => 100 + i * 50) }
	}));
});
afterEach(async () => {
	if (saved === undefined) delete process.env.DATA_DIR;
	else process.env.DATA_DIR = saved;
	await rm(data, { recursive: true, force: true });
});

describe('Lesson voice', () => {
	it("keeps an explanation's timings so its sentences follow the voice", async () => {
		expect(await beatSentences(output, 'c01s01b1')).toEqual([]);
		const path = await ensureClip(output, 'c01s01b1');
		expect(await readFile(path)).toEqual(SECOND);
		expect(vi.mocked(speakAligned)).toHaveBeenCalledOnce();
		expect(await beatSentences(output, 'c01s01b1')).toEqual([
			{ text: 'One two.', startMs: 100 },
			{ text: 'Three.', startMs: 550 }
		]);
		// Only explanations have sentences to follow.
		expect(await beatSentences(output, 'c01s01b2')).toEqual([]);
		expect(await beatSentences({ ...output, lesson: null }, 'c01s01b1')).toEqual([]);
	});
	it('estimates the sentences when ElevenLabs gave no timings', async () => {
		vi.mocked(speakAligned).mockResolvedValueOnce({
			audio: SECOND,
			requestId: 'r1',
			alignment: null
		});
		await ensureClip(output, 'c01s01b1');
		expect(await beatSentences(output, 'c01s01b1')).toEqual([
			{ text: 'One two.', startMs: 0 },
			{ text: 'Three.', startMs: 600 }
		]);
	});
});
