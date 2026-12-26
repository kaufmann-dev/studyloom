<script lang="ts">
	import { beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount, untrack, type Snippet } from 'svelte';
	import {
		ArrowLeft,
		CalendarDays,
		Files,
		GraduationCap,
		MessageSquare,
		UserRound
	} from '@lucide/svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import { Pins } from '#lib/pins.svelte.js';
	import { ProjectState, setProject } from '#lib/project.svelte.js';
	import ErrorAlert from './ErrorAlert.svelte';
	import JobActivity from './JobActivity.svelte';
	import PinButton from './PinButton.svelte';
	import ProjectSettings from './ProjectSettings.svelte';

	/** The frame of every page of one project: its header, its sections and its running jobs. */
	let { projectId, children }: { projectId: string; children: Snippet } = $props();
	// The layout keys this component by project, so the id never changes during its life.
	const project = setProject(new ProjectState(untrack(() => projectId)));
	const pins = new Pins();
	let data = $derived(project.data);
	let path = $derived(page.url.pathname);
	const base = resolve('/projects/[id]', { id: project.projectId });
	const study = resolve('/projects/[id]/study', { id: project.projectId });
	const sections = $derived([
		{
			href: base,
			label: 'Sources',
			icon: Files,
			current: path === base || path.startsWith(`${base}/sources/`)
		},
		{
			href: study,
			label: 'Study',
			icon: GraduationCap,
			current: path.startsWith(study) || path.startsWith(`${base}/outputs/`)
		},
		{
			href: resolve('/projects/[id]/chat', { id: project.projectId }),
			label: 'Chat',
			icon: MessageSquare,
			current: path.startsWith(`${base}/chat`)
		},
		{
			href: resolve('/projects/[id]/schedule', { id: project.projectId }),
			label: 'Schedule',
			icon: CalendarDays,
			current: path.startsWith(`${base}/schedule`)
		}
	]);

	let recording = $derived(project.recorder.needsAttention);

	// A recording keeps running between this project's pages, but not beyond them.
	beforeNavigate((navigation) => {
		if (navigation.shallow || !project.recorder.needsAttention) return;
		const target = navigation.to?.url.pathname;
		if (target && (target === base || target.startsWith(`${base}/`))) return;
		navigation.cancel();
		if (!navigation.willUnload) project.leaveWarning = true;
	});

	onMount(() => {
		void pins.load().catch(() => {});
		return project.start();
	});
</script>

<svelte:head><title>{data?.project.name ?? 'Project'} · Studyloom</title></svelte:head>
<div class="mb-3">
	<a
		href={resolve('projects')}
		class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
	>
		<ArrowLeft class="size-4" />Projects
	</a>
</div>
<ErrorAlert message={project.error} onRetry={() => project.refresh(true)} class="mb-5" />
{#if !data}
	{#if !project.error}
		<p role="status" class="text-sm text-muted-foreground">Loading project…</p>
	{/if}
{:else}
	<div class="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
		<div class="min-w-0">
			<h1 class="text-xl font-semibold break-words">{data.project.name}</h1>
			{#if data.project.lecturers.length}
				<p class="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
					<UserRound class="size-3.5 shrink-0" aria-hidden="true" />
					<span class="sr-only">Lecturers:</span>
					{#each data.project.lecturers as lecturer, index (lecturer.id)}
						<a
							href={resolve('/library/[id]', { id: lecturer.id })}
							class="min-w-0 hover:text-foreground"
						>
							{lecturer.name}
						</a>{index < data.project.lecturers.length - 1 ? ',' : ''}
					{/each}
				</p>
			{/if}
			{#if data.project.description}
				<p class="mt-1 max-w-3xl text-sm whitespace-pre-wrap text-muted-foreground">
					{data.project.description}
				</p>
			{/if}
		</div>
		<div class="flex items-center gap-2">
			<PinButton
				{pins}
				targetType="project"
				targetId={project.projectId}
				name={data.project.name}
			/>
			<ProjectSettings
				project={data.project}
				onSaved={project.refresh}
				onDeleted={() => goto(resolve('projects'))}
			/>
		</div>
	</div>
	{#if project.claudeNotice}
		<div
			class="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-card px-4 py-3 text-sm"
		>
			<p>{project.claudeNotice}</p>
			<Button href={resolve('settings')} variant="soft" size="sm">Claude settings</Button>
		</div>
	{/if}
	<nav
		aria-label="Project sections"
		class="-mx-4 mb-6 flex gap-1 overflow-x-auto px-4 py-1 sm:mx-0 sm:px-0"
	>
		{#each sections as section (section.href)}
			<Button
				href={section.href}
				variant="ghost"
				class="shrink-0 aria-[current=page]:bg-primary-soft aria-[current=page]:text-primary-soft-foreground max-sm:px-3.5"
				aria-current={section.current ? 'page' : undefined}
			>
				<section.icon class="max-sm:hidden" />{section.label}
				{#if section.label === 'Sources'}
					<span class="font-normal tabular-nums">{data.materials.length}</span>
				{/if}
			</Button>
		{/each}
	</nav>
	{#if recording && path !== base}
		<div
			class="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-card px-4 py-3 text-sm"
		>
			<p role={project.leaveWarning ? 'alert' : undefined}>
				{project.leaveWarning
					? 'Stop and save the recording before leaving this project.'
					: 'A recording is in progress.'}
				<span class="tabular-nums">{project.recorder.duration}</span>
			</p>
			<Button href={base} variant="soft" size="sm">Open recorder</Button>
		</div>
	{/if}
	<JobActivity
		jobs={data.jobs}
		materials={data.materials}
		onChanged={project.refresh}
		class="mb-6"
	/>
	{@render children()}
{/if}
