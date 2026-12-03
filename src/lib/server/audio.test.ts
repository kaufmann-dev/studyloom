import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	firstFrameHeader,
	joinMp3,
	mp3Body,
	mp3DurationMs,
	silenceMp3,
	stripHeaderFrames,
	stripId3,
	tooMuchSilence
} from './audio';

function id3(body: Buffer, footer = false) {
	const header = Buffer.from([0x49, 0x44, 0x33, 4, 0, footer ? 0x10 : 0, 0, 0, 0, 0]);
	// Syncsafe size: seven bits per byte.
	header[8] = body.length >> 7;
	header[9] = body.length & 0x7f;
	return Buffer.concat([header, body, footer ? Buffer.alloc(10) : Buffer.alloc(0)]);
}
const frames = (byte: number, length = 8) => Buffer.alloc(length, byte);

describe('MP3 assembly', () => {
	it('drops a leading ID3v2 tag, including its footer', () => {
		expect(stripId3(Buffer.concat([id3(Buffer.alloc(200)), frames(0xff)]))).toEqual(frames(0xff));
		expect(stripId3(Buffer.concat([id3(Buffer.alloc(3), true), frames(0xfb)]))).toEqual(
			frames(0xfb)
		);
	});
	it('leaves untagged audio and short buffers alone', () => {
		expect(stripId3(frames(0xff))).toEqual(frames(0xff));
		expect(stripId3(Buffer.from('ID3'))).toEqual(Buffer.from('ID3'));
	});
	it('takes a part without its tag', () => {
		expect(mp3Body(Buffer.concat([id3(Buffer.alloc(5)), frames(1)]))).toEqual(frames(1));
		expect(mp3Body(frames(2))).toEqual(frames(2));
	});
	it('derives the duration from the constant 128 kbps bitrate', () => {
		expect(mp3DurationMs(16_000)).toBe(1000);
		expect(mp3DurationMs(0)).toBe(0);
	});
});

describe('MP3 silence', () => {
	// MPEG-1 Layer III, no CRC, 128 kbps, 44.1 kHz, mono.
	const header = Buffer.from([0xff, 0xfb, 0x90, 0xc4]);
	it('reads the first frame header after a tag and rejects other formats', () => {
		const part = Buffer.concat([id3(Buffer.alloc(4)), header, Buffer.alloc(413)]);
		expect(firstFrameHeader(part)).toEqual(header);
		expect(() => firstFrameHeader(Buffer.from([0xff, 0xfb, 0xb0, 0xc4]))).toThrow(
			/cannot be joined/
		);
		expect(() => firstFrameHeader(Buffer.alloc(20))).toThrow(/cannot be joined/);
	});
	it('writes padded zero frames in the stream format with an exact duration', () => {
		const silence = silenceMp3(4000, Buffer.from([0xff, 0xfa, 0x92, 0xc4]));
		const frames: number[] = [];
		for (let at = 0; at < silence.length;) {
			expect(silence.subarray(at, at + 4)).toEqual(
				Buffer.from([0xff, 0xfb, silence[at + 2], 0xc4])
			);
			const size = 417 + ((silence[at + 2] >> 1) & 1);
			expect(silence[at + 2] & 0xfd).toBe(0x90);
			expect(silence.subarray(at + 4, at + size).every((byte) => byte === 0)).toBe(true);
			frames.push(size);
			at += size;
		}
		expect(frames).toHaveLength(153);
		expect(new Set(frames)).toEqual(new Set([417, 418]));
		expect(Math.abs(mp3DurationMs(silence.length) - 4000)).toBeLessThan(15);
		expect(silenceMp3(0, header)).toHaveLength(0);
	});
});

describe('MP3 header frames', () => {
	// MPEG-1 Layer III, no CRC, 128 kbps, 44.1 kHz: mono and joint stereo.
	const mono = Buffer.from([0xff, 0xfb, 0x90, 0xc4]);
	const stereo = Buffer.from([0xff, 0xfb, 0x90, 0x44]);
	/** A 417-byte encoder header frame carrying `tag` where its channel mode puts it. */
	function headerFrame(header: Buffer, tag: string) {
		const frame = Buffer.alloc(417);
		header.copy(frame);
		frame.write(tag, tag === 'VBRI' ? 36 : header[3] >> 6 === 3 ? 21 : 36, 'latin1');
		return frame;
	}

	it('joins part files without their tags and Info frames, with pauses where asked', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'studyloom-mp3-'));
		try {
			const audio = silenceMp3(500, mono);
			const between = silenceMp3(250, mono);
			const parts = [
				Buffer.concat([id3(Buffer.alloc(5)), headerFrame(mono, 'Info'), audio]),
				between,
				Buffer.concat([headerFrame(mono, 'Info'), audio])
			];
			const paths = parts.map((_, i) => join(directory, `${i}.mp3`));
			await Promise.all(parts.map((part, i) => writeFile(paths[i], part)));
			const target = join(directory, 'summary.mp3');
			const { starts, ends, bytes } = await joinMp3(target, paths, (i) => (i === 0 ? 1000 : 0));
			const pause = silenceMp3(1000, mono);
			const joined = Buffer.concat([audio, pause, between, audio]);
			expect(await readFile(target)).toEqual(joined);
			expect(starts).toEqual([0, audio.length + pause.length, joined.length - audio.length]);
			// A part's audio ends before the pause after it.
			expect(ends).toEqual([audio.length, joined.length - audio.length, joined.length]);
			expect(bytes).toBe(joined.length);
			// The file appears whole; nothing temporary is left behind.
			expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});
	it('recognises Xing and VBRI headers in either channel mode', () => {
		const audio = silenceMp3(100, stereo);
		for (const tag of ['Xing', 'Info', 'VBRI'])
			expect(stripHeaderFrames(Buffer.concat([headerFrame(stereo, tag), audio]))).toEqual(audio);
		expect(stripHeaderFrames(Buffer.concat([headerFrame(mono, 'Xing'), audio]))).toEqual(audio);
	});
	it('returns audio without header frames as it is, and keeps bytes after non-frames', () => {
		const audio = silenceMp3(300, mono);
		expect(stripHeaderFrames(audio)).toBe(audio);
		const tail = Buffer.concat([Buffer.from('TAG'), headerFrame(mono, 'Info')]);
		expect(stripHeaderFrames(Buffer.concat([audio, tail]))).toEqual(Buffer.concat([audio, tail]));
	});
});

describe('Script pauses', () => {
	/** A part of one spoken minute: five turns, the last followed by a thinking pause. */
	const part = (pause: number) =>
		Array.from({ length: 5 }, (_, i) => ({
			speaker: 'tutor' as const,
			text: 'x'.repeat(180),
			...(i === 4 && { pauseAfterSeconds: pause })
		}));
	const script = (parts: number, pause: number) => ({
		turns: Array.from({ length: parts }, () => part(pause)).flat()
	});

	it('lets the pauses grow with the length of the script', () => {
		// A script of 32 one-minute parts: 155 seconds of thinking pauses.
		expect(tooMuchSilence(script(32, 5))).toBe(false);
		expect(tooMuchSilence({ turns: part(6).map((t) => ({ ...t, pauseAfterSeconds: 6 })) })).toBe(
			false
		);
	});
	it('rejects silence out of proportion to the script', () => {
		const everyTurn = script(32, 6).turns.map((t) => ({ ...t, pauseAfterSeconds: 6 }));
		expect(tooMuchSilence({ turns: everyTurn })).toBe(true);
		const short = Array.from({ length: 12 }, () => ({
			speaker: 'tutor' as const,
			text: 'Why?',
			pauseAfterSeconds: 6
		}));
		expect(tooMuchSilence({ turns: short })).toBe(true);
	});
	it('ignores a pause after the last turn', () => {
		const turns = Array.from({ length: 11 }, () => ({
			speaker: 'tutor' as const,
			text: 'Why?',
			pauseAfterSeconds: 6
		}));
		expect(tooMuchSilence({ turns })).toBe(false);
	});
});
