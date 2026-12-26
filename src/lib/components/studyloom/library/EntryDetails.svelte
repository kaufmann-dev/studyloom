<script lang="ts">
	import { resolve } from '$app/paths';
	import { ArrowUpRight, Download, GraduationCap, Mail, Phone } from '@lucide/svelte';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import type { LibraryEntry } from '#lib/domain.js';
	import { fileSize } from '#lib/ui.js';

	let { entry }: { entry: LibraryEntry } = $props();
	let fileHref = $derived(resolve('/api/[...path]', { path: `library/${entry.id}/file` }));
</script>

<!-- User-supplied addresses are external by nature. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<div class="max-w-160 space-y-4 rounded-lg bg-card p-4">
	{#if entry.kind === 'file'}
		<p class="text-sm text-muted-foreground">{entry.filename} · {fileSize(entry.size)}</p>
		{#if entry.status === 'ready'}
			{#if entry.mimeType?.startsWith('image/')}
				<img
					src={fileHref}
					alt={entry.name}
					class="max-h-96 max-w-full rounded-md object-contain"
				/>
			{/if}
			<div class="flex flex-row-reverse flex-wrap justify-end gap-2">
				<Button href={fileHref} target="_blank"><ArrowUpRight />Open file</Button>
				<Button
					href={`${fileHref}?download`}
					download={entry.filename || entry.name}
					variant="soft"
				>
					<Download />Download
				</Button>
			</div>
		{:else}
			<p role="status" class="text-sm">
				This upload never finished. Delete it and upload the file again.
			</p>
		{/if}
	{:else if entry.kind === 'link'}
		<a
			href={entry.url}
			target="_blank"
			rel="noopener noreferrer"
			class="inline-flex max-w-full items-center gap-2 text-sm text-primary-ink underline underline-offset-4"
		>
			<span class="truncate">{entry.url}</span><ArrowUpRight class="size-4 shrink-0" />
		</a>
	{:else if entry.kind === 'contact'}
		{#if entry.lecturer}
			<Badge variant="secondary"><GraduationCap />Lecturer</Badge>
		{/if}
		<dl class="space-y-3 text-sm">
			{#if entry.phone}
				<div class="flex items-center gap-2">
					<dt><Phone class="size-4 text-muted-foreground" /><span class="sr-only">Phone</span></dt>
					<dd>
						<a href={`tel:${entry.phone}`} class="text-primary-ink underline underline-offset-4">
							{entry.phone}
						</a>
					</dd>
				</div>
			{/if}
			{#if entry.email}
				<div class="flex items-center gap-2">
					<dt><Mail class="size-4 text-muted-foreground" /><span class="sr-only">Email</span></dt>
					<dd class="min-w-0">
						<a href={`mailto:${entry.email}`} class="text-primary-ink underline underline-offset-4">
							{entry.email}
						</a>
					</dd>
				</div>
			{/if}
			{#if entry.website}
				<div class="flex items-center gap-2">
					<dt>
						<ArrowUpRight class="size-4 text-muted-foreground" /><span class="sr-only">
							Website
						</span>
					</dt>
					<dd class="min-w-0">
						<a
							href={entry.website}
							target="_blank"
							rel="noopener noreferrer"
							class="block truncate text-primary-ink underline underline-offset-4"
						>
							{entry.website}
						</a>
					</dd>
				</div>
			{/if}
		</dl>
	{:else if entry.kind === 'note'}
		<p class="text-base leading-relaxed whitespace-pre-wrap">
			{entry.text || 'This note is empty.'}
		</p>
	{/if}
	{#if (entry.kind === 'link' || entry.kind === 'contact') && entry.notes}
		<p class="text-sm leading-relaxed whitespace-pre-wrap">{entry.notes}</p>
	{/if}
</div>
