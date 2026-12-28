import { afterAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { hashToken, readSession } from './auth';
import { closeDatabase, db } from './db';
import { sessions } from './db/schema';
import { useTestDatabase } from './testing';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
const environment = enabled ? await useTestDatabase('auth') : undefined;
const token = `session-${crypto.randomUUID()}`;

afterAll(async () => {
	if (!enabled) return;
	await db()
		.delete(sessions)
		.where(eq(sessions.id, hashToken(token)));
	await closeDatabase();
	await environment!.restore();
});

describe.skipIf(!enabled)('Local sessions', () => {
	it('are read until they expire and are not extended by use', async () => {
		const row = eq(sessions.id, hashToken(token));
		const expiresAt = new Date(Date.now() + 60_000);
		await db()
			.insert(sessions)
			.values({ id: hashToken(token), subject: 'owner', name: 'Owner', idToken: 'x', expiresAt });
		expect(await readSession(token)).toEqual({ subject: 'owner', name: 'Owner' });
		expect((await db().select().from(sessions).where(row))[0].expiresAt).toEqual(expiresAt);

		await db()
			.update(sessions)
			.set({ expiresAt: new Date(Date.now() - 1) })
			.where(row);
		expect(await readSession(token)).toBeNull();
		expect(await readSession(undefined)).toBeNull();
	});
});
