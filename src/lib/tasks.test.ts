import { describe, expect, it } from 'vitest';
import { compareDue, compareNewest, dueLabel, isUrgent, taskSchedule, urgency } from './tasks';

const now = new Date(2026, 9, 1, 12, 0);
const task = (
	dueDate: string,
	dueTime: string | null = null,
	completedAt: string | null = null
) => ({
	dueDate,
	dueTime,
	completedAt,
	createdAt: '2026-09-01T00:00:00.000Z'
});

describe('task urgency', () => {
	it('treats a day without a time as due until the end of that day', () => {
		expect(urgency(task('2026-10-01'), now)).toBe('today');
		expect(urgency(task('2026-09-30'), now)).toBe('overdue');
		expect(dueLabel(task('2026-10-01'), now)).toBe('Today');
		expect(dueLabel(task('2026-09-30'), now)).toBe('1 day overdue');
		expect(dueLabel(task('2026-09-28'), now)).toBe('3 days overdue');
	});
	it('uses the exact time when one is set', () => {
		expect(urgency(task('2026-10-01', '11:00'), now)).toBe('overdue');
		expect(dueLabel(task('2026-10-01', '11:00'), now)).toBe('Overdue since 11:00');
		expect(urgency(task('2026-10-01', '14:00'), now)).toBe('today');
		expect(dueLabel(task('2026-10-01', '14:00'), now)).toBe('Today, 14:00');
	});
	it('warns for the next three days and stays neutral after that', () => {
		expect(urgency(task('2026-10-02'), now)).toBe('soon');
		expect(dueLabel(task('2026-10-02', '09:00'), now)).toBe('Tomorrow, 09:00');
		expect(urgency(task('2026-10-04'), now)).toBe('soon');
		expect(dueLabel(task('2026-10-04'), now)).toBe('In 3 days');
		expect(urgency(task('2026-10-05'), now)).toBe('later');
		expect(urgency(task('2026-10-09'), now)).toBe('later');
		expect(isUrgent(task('2026-10-02'), now)).toBe(false);
		expect(isUrgent(task('2026-10-01'), now)).toBe(true);
	});
	it('never flags a completed task', () => {
		const done = task('2026-09-01', null, '2026-09-02T10:00:00.000Z');
		expect(urgency(done, now)).toBe('done');
		expect(isUrgent(done, now)).toBe(false);
	});
	it('uses the closing deadline of a feedback task, and never flags a lone opening', () => {
		const paired = { ...task('2026-10-04'), opensDate: '2026-09-29' };
		expect(urgency(paired, now)).toBe('soon');
		const opening = { ...task('2026-09-29'), moodleFeedbackOpening: true };
		expect(urgency(opening, now)).toBe('opening');
		expect(isUrgent(opening, now)).toBe(false);
		expect(dueLabel(opening, now)).toBe('Opening date');
		expect(urgency({ ...opening, completedAt: now.toISOString() }, now)).toBe('done');
	});
	it('sorts the same deadline by opening', () => {
		const sorted = [
			{ ...task('2026-10-03'), opensDate: '2026-09-20' },
			{ ...task('2026-10-03'), opensDate: '2026-09-10' }
		].sort(compareDue);
		expect(sorted.map((item) => item.opensDate)).toEqual(['2026-09-10', '2026-09-20']);
	});
	it('sorts by deadline with timed tasks before end-of-day ones', () => {
		const sorted = [task('2026-10-03'), task('2026-10-02'), task('2026-10-03', '09:00')].sort(
			compareDue
		);
		expect(sorted.map((item) => `${item.dueDate} ${item.dueTime}`)).toEqual([
			'2026-10-02 null',
			'2026-10-03 09:00',
			'2026-10-03 null'
		]);
	});
});

describe('newest order', () => {
	const item = (title: string, extra: Record<string, unknown> = {}) => ({
		...task('2026-12-01'),
		title,
		...extra
	});
	const titles = (items: ReturnType<typeof item>[]) =>
		[...items].sort(compareNewest(now)).map((entry) => entry.title);

	it('lists what opened most recently first, whatever its deadline', () => {
		expect(
			titles([
				item('due soon', { dueDate: '2026-10-02', opensDate: '2026-09-01' }),
				item('feedback', { dueDate: '2027-02-19', opensDate: '2026-09-30', opensTime: '17:00' }),
				item('older', { opensDate: '2026-09-10' })
			])
		).toEqual(['feedback', 'older', 'due soon']);
	});
	it('puts tasks without an opening after opened ones, by deadline', () => {
		expect(
			titles([
				item('no opening, later', { dueDate: '2027-01-04' }),
				item('no opening, sooner', { dueDate: '2026-12-22' }),
				item('opened', { opensDate: '2026-09-25' })
			])
		).toEqual(['opened', 'no opening, sooner', 'no opening, later']);
	});
	it('puts tasks not open yet last, soonest opening first', () => {
		expect(
			titles([
				item('opens later', { opensDate: '2026-11-01' }),
				item('open', { opensDate: '2026-09-01' }),
				item('opens today', { opensDate: '2026-10-01', opensTime: '13:00' }),
				item('lone opening', { dueDate: '2026-10-05', moodleFeedbackOpening: true })
			])
		).toEqual(['open', 'opens today', 'lone opening', 'opens later']);
	});
	it('falls back to the deadline on the same opening', () => {
		expect(
			titles([
				item('later', { dueDate: '2026-12-20', opensDate: '2026-09-30' }),
				item('sooner', { dueDate: '2026-10-20', opensDate: '2026-09-30' })
			])
		).toEqual(['sooner', 'later']);
	});
	it('says whether an opening has passed', () => {
		expect(taskSchedule({ ...task('2026-10-20'), opensDate: '2026-09-30' }, now)).toMatch(
			/^Opened .* · Due /
		);
		expect(taskSchedule({ ...task('2026-10-20'), opensDate: '2026-10-02' }, now)).toMatch(
			/^Opens .* · Due /
		);
		expect(
			taskSchedule({ ...task('2026-10-01', '12:00'), moodleFeedbackOpening: true }, now)
		).toMatch(/^Opened /);
	});
});
