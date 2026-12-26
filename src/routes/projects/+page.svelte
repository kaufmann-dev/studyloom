<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { defaults, superForm } from 'sveltekit-superforms';
	import { zod, zodClient } from 'sveltekit-superforms/adapters/zod4';
	import { FolderOpen, Plus, UserRound } from '@lucide/svelte';
	import { projectInput, type Project } from '#lib/domain.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as Form from '#lib/components/ui/form/index.js';
	import Input from '#lib/components/ui/input/input.svelte';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import Textarea from '#lib/components/ui/textarea/textarea.svelte';
	import ErrorAlert from '#lib/components/studyloom/ErrorAlert.svelte';
	import LecturerSelect from '#lib/components/studyloom/LecturerSelect.svelte';
	import PinButton from '#lib/components/studyloom/PinButton.svelte';
	import { Pins } from '#lib/pins.svelte.js';
	import { isProjectSort, PROJECT_SORTS, sortProjects } from '#lib/projects.js';
	import { api, dateLabel, errorText } from '#lib/ui.js';

	const pins = new Pins();
	const projectForm = superForm(defaults(zod(projectInput)), {
		validators: zodClient(projectInput),
		SPA: true,
		id: 'project-create'
	});
	const { form } = projectForm;
	let projects = $state.raw<Project[]>([]);
	let loading = $state(true);
	let error = $state('');
	let showCreate = $state(false);
	let creating = $state(false);
	let createError = $state('');
	const sort = $derived.by(() => {
		const value = page.url.searchParams.get('sort');
		return isProjectSort(value) ? value : 'updated';
	});
	const sorted = $derived(sortProjects(projects, sort));

	function changeSort(value: string) {
		const query = value === 'updated' ? '' : `?${new URLSearchParams({ sort: value })}`;
		// The rule cannot follow the query string appended to the resolve()-built path.
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		void goto(`${resolve('/projects')}${query}`, { replace: true, reset: false });
	}

	async function loadProjects() {
		loading = true;
		error = '';
		try {
			const [list] = await Promise.all([
				api<{ projects: Project[] }>('/api/projects', { interaction: true }),
				pins.load()
			]);
			projects = list.projects;
		} catch (cause) {
			error = errorText(cause);
		} finally {
			loading = false;
		}
	}
	async function createProject(event: SubmitEvent) {
		event.preventDefault();
		if (!(await projectForm.validateForm({ update: true })).valid) return;
		creating = true;
		createError = '';
		try {
			const { project } = await api<{ project: Project }>('/api/projects', { body: $form });
			await goto(resolve('/projects/[id]', { id: project.id }));
		} catch (cause) {
			createError = errorText(cause);
		} finally {
			creating = false;
		}
	}

	onMount(() => {
		void loadProjects();
	});
</script>

<svelte:head><title>Projects · Studyloom</title></svelte:head>
<div class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
	<div>
		<h1 class="text-xl font-semibold">Projects</h1>
		<p class="mt-1 text-sm text-muted-foreground">
			Keep each course, research topic, or meeting in its own workspace.
		</p>
	</div>
	<div class="flex items-center gap-2 max-sm:w-full max-sm:*:flex-1">
		{#if projects.length > 1}
			<NativeSelect.Root
				aria-label="Sort projects"
				value={sort}
				onchange={(event) => changeSort(event.currentTarget.value)}
			>
				{#each Object.entries(PROJECT_SORTS) as [value, label] (value)}
					<NativeSelect.Option {value}>Sort: {label}</NativeSelect.Option>
				{/each}
			</NativeSelect.Root>
		{/if}
		<Button onclick={() => (showCreate = true)}><Plus />New project</Button>
	</div>
</div>
<ErrorAlert message={error} onRetry={loadProjects} class="mb-4" />
{#if loading}
	<p role="status" class="text-sm text-muted-foreground">Loading projects…</p>
{:else if error}
	<!-- The alert above already explains the failure. -->
{:else if projects.length === 0}
	<div class="rounded-lg border border-dashed p-4">
		<h2 class="text-sm font-medium">Your first project starts here</h2>
		<p class="mt-1 text-sm text-muted-foreground">
			Create a project, add materials or record audio, then turn your sources into study tools.
		</p>
		<Button variant="soft" class="mt-4" onclick={() => (showCreate = true)}>
			<Plus />Create a project
		</Button>
	</div>
{:else}
	<ul class="grid grid-cols-1 gap-3 sm:grid-cols-2">
		{#each sorted as project (project.id)}
			<li class="relative min-w-0 rounded-lg bg-card p-4 hover:tint-muted">
				<div class="flex items-center gap-2">
					<FolderOpen class="size-4 shrink-0 fill-primary text-primary" aria-hidden="true" />
					<h2 class="min-w-0 flex-1 truncate text-sm font-medium">
						<!-- The stretched link makes the whole card a target; the pin button sits above it. -->
						<a href={resolve('/projects/[id]', { id: project.id })} class="stretched-link">
							{project.name}
						</a>
					</h2>
					<div class="relative -my-2 -mr-2 shrink-0">
						<PinButton {pins} targetType="project" targetId={project.id} name={project.name} />
					</div>
				</div>
				<p class="mt-2 truncate text-xs text-muted-foreground">
					{project.description || 'No description'}
				</p>
				<p class="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
					<UserRound class="size-3 shrink-0" aria-hidden="true" />
					<span class="sr-only">Lecturers:</span>
					<span class="truncate">
						{project.lecturers.map((lecturer) => lecturer.name).join(', ') || 'No lecturers'}
					</span>
				</p>
				<p class="mt-1 text-xs text-muted-foreground">Updated {dateLabel(project.updatedAt)}</p>
			</li>
		{/each}
	</ul>
{/if}

<Dialog.Root bind:open={showCreate}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>New project</Dialog.Title>
			<Dialog.Description>
				Give the course, topic or meeting a name you will recognise.
			</Dialog.Description>
		</Dialog.Header>
		<form onsubmit={createProject} class="space-y-4" novalidate>
			<Form.Field form={projectForm} name="name">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Name</Form.Label>
						<Input
							{...props}
							bind:value={$form.name}
							placeholder="e.g. Biology — autumn semester"
							autocomplete="off"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field form={projectForm} name="description">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Description <span class="font-normal text-muted-foreground">(optional)</span>
						</Form.Label>
						<Textarea
							{...props}
							bind:value={$form.description}
							rows={2}
							placeholder="e.g. SpFB26: 17/1 - Techn III"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field form={projectForm} name="lecturerIds">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>
							Lecturers <span class="font-normal text-muted-foreground">(optional)</span>
						</Form.Label>
						<LecturerSelect {...props} bind:value={$form.lecturerIds} />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			{#if createError}<p role="alert" class="text-sm text-destructive">{createError}</p>{/if}
			<Dialog.Footer>
				<Button variant="secondary" onclick={() => (showCreate = false)}>Cancel</Button>
				<Button type="submit" disabled={creating}>
					{creating ? 'Creating…' : 'Create project'}
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
