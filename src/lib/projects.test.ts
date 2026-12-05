import { describe, expect, it } from 'vitest';
import type { Project } from './domain';
import { isProjectSort, sortProjects } from './projects';

const project = (name: string, updatedAt: string, lecturers: string[] = []): Project => ({
	id: name,
	name,
	lecturers: lecturers.map((lecturer) => ({ id: lecturer, name: lecturer })),
	description: '',
	createdAt: updatedAt,
	updatedAt
});

const projects = [
	project('ABWL', '2026-11-11T10:00:00Z', ['Geissler']),
	project('Advanced AI Leader', '2026-11-12T10:00:00Z', ['Kalam', 'Hetfleisch']),
	project('Kurs II', '2026-10-08T10:00:00Z'),
	project('KI-Videos', '2026-11-11T09:00:00Z', ['hetfleisch'])
];
const names = (list: Project[]) => list.map((item) => item.name);

describe('sortProjects', () => {
	it('sorts by first lecturer, then name, with unassigned projects last', () => {
		expect(names(sortProjects(projects, 'lecturer'))).toEqual([
			'ABWL',
			'KI-Videos',
			'Advanced AI Leader',
			'Kurs II'
		]);
	});
});

describe('isProjectSort', () => {
	it('accepts only known orders', () => {
		expect(isProjectSort('lecturer')).toBe(true);
		expect(isProjectSort('constructor')).toBe(false);
		expect(isProjectSort(null)).toBe(false);
	});
});
