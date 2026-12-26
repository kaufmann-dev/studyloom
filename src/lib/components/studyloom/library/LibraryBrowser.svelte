<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { ChevronDown, Plus, Upload } from '@lucide/svelte';
	import {
		LIBRARY_KIND_LABELS,
		type EditableLibraryKind,
		type LibraryEntry,
		type LibraryListing
	} from '#lib/domain.js';
	import * as Breadcrumb from '#lib/components/ui/breadcrumb/index.js';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
	import { Pins } from '#lib/pins.svelte.js';
	import { api, errorText, plural } from '#lib/ui.js';
	import ConfirmDialog from '../ConfirmDialog.svelte';
	import ErrorAlert from '../ErrorAlert.svelte';
	import PinButton from '../PinButton.svelte';
	import EntryDetails from './EntryDetails.svelte';
	import EntryMenu from './EntryMenu.svelte';
	import LibraryEntryForm from './LibraryEntryForm.svelte';
	import LibraryRenameForm from './LibraryRenameForm.svelte';
	import MoveDialog from './MoveDialog.svelte';
	import UploadDialog from './UploadDialog.svelte';
	import { entryDetail, KIND_ICONS, sortEntries } from './kinds';

	/** The entry shown by this page: a folder to browse, an item to view, or null for the root. */
	let { entryId }: { entryId: string | null } = $props();

	const CREATABLE: EditableLibraryKind[] = ['folder', 'link', 'contact', 'note'];
	type Editor = { kind: EditableLibraryKind; entry?: undefined } | { entry: LibraryEntry };

	const pins = new Pins();
	let listing = $state.raw<LibraryListing | null>(null);
	let error = $state('');
	let editor = $state.raw<Editor | null>(null);
	let moving = $state.raw<LibraryEntry | null>(null);
	let deleting = $state.raw<LibraryEntry | null>(null);
	let uploading = $state(false);
	// Drag a row onto a folder row or a breadcrumb to move it there.
	let dragging = $state.raw<LibraryEntry | null>(null);
	let dropTarget = $state<string | null | undefined>(undefined);

	let entry = $derived(listing?.entry ?? null);
	let isFolder = $derived(!entry || entry.kind === 'folder');
	let children = $derived(sortEntries(listing?.children ?? []));
	let subtitle = $derived(
		!entry
			? 'Keep important files and information together.'
			: entry.kind === 'folder'
				? plural(children.length, 'item')
				: LIBRARY_KIND_LABELS[entry.kind]
	);
	let editorTitle = $derived(
		!editor
			? ''
			: editor.entry
				? `${editor.entry.kind === 'file' ? 'Rename' : 'Edit'} “${editor.entry.name}”`
				: `New ${LIBRARY_KIND_LABELS[editor.kind].toLowerCase()}`
	);

	async function load() {
		error = '';
		try {
			const path = entryId ? `/api/library/${entryId}` : '/api/library';
			[listing] = await Promise.all([
				api<LibraryListing>(path, { interaction: true }),
				pins.load()
			]);
		} catch (cause) {
			error = errorText(cause);
		}
	}
	async function saved() {
		editor = null;
		await load();
	}
	async function moved(destination: string) {
		const name = moving?.name;
		moving = null;
		toast.success(`Moved “${name}” to ${destination}.`);
		await load();
	}
	/** Drop-zone handlers for one destination; a zone accepts anything except a no-op move. */
	function dropZone(id: string | null, name: string) {
		const accepts = () => dragging !== null && dragging.id !== id && dragging.parentId !== id;
		return {
			ondragover: (event: DragEvent) => {
				if (!accepts()) return;
				event.preventDefault();
				dropTarget = id;
			},
			ondragleave: () => {
				if (dropTarget === id) dropTarget = undefined;
			},
			ondrop: async (event: DragEvent) => {
				const moved = dragging;
				if (!moved || !accepts()) return;
				event.preventDefault();
				dragging = null;
				dropTarget = undefined;
				try {
					await api(`/api/library/${moved.id}`, { method: 'PATCH', body: { parentId: id } });
					toast.success(`Moved “${moved.name}” to ${name}.`);
					await load();
				} catch (cause) {
					toast.error(errorText(cause));
				}
			}
		};
	}
	function endDrag() {
		dragging = null;
		dropTarget = undefined;
	}
	async function uploaded(count: number) {
		uploading = false;
		if (count) toast.success(`${plural(count, 'file')} uploaded.`);
		await load();
	}
	async function remove() {
		const target = deleting;
		if (!target) return;
		await api(`/api/library/${target.id}`, { method: 'DELETE' });
		toast.success(`Deleted “${target.name}”.`);
		if (target.id !== entry?.id) return load();
		if (target.parentId) await goto(resolve('/library/[id]', { id: target.parentId }));
		else await goto(resolve('library'));
	}

	onMount(() => {
		void load();
	});
</script>

<svelte:head><title>{entry?.name ?? 'Library'} · Studyloom</title></svelte:head>

{#if entryId}
	<Breadcrumb.Root class="mb-3">
		<Breadcrumb.List>
			<Breadcrumb.Item
				{...dropZone(null, 'Library')}
				class={[dropTarget === null && 'rounded-md bg-selected outline-2 outline-ring']}
			>
				<Breadcrumb.Link href={resolve('library')}>Library</Breadcrumb.Link>
			</Breadcrumb.Item>
			{#each listing?.ancestors ?? [] as ancestor (ancestor.id)}
				<Breadcrumb.Separator />
				<Breadcrumb.Item
					{...dropZone(ancestor.id, ancestor.name)}
					class={[
						'min-w-0',
						dropTarget === ancestor.id && 'rounded-md bg-selected outline-2 outline-ring'
					]}
				>
					<Breadcrumb.Link href={resolve('/library/[id]', { id: ancestor.id })} class="truncate">
						{ancestor.name}
					</Breadcrumb.Link>
				</Breadcrumb.Item>
			{/each}
			{#if entry}
				<Breadcrumb.Separator />
				<Breadcrumb.Item class="min-w-0">
					<Breadcrumb.Page class="truncate">{entry.name}</Breadcrumb.Page>
				</Breadcrumb.Item>
			{/if}
		</Breadcrumb.List>
	</Breadcrumb.Root>
{/if}

<ErrorAlert message={error} onRetry={load} class="mb-4" />

{#if !listing}
	{#if !error}<p role="status" class="text-sm text-muted-foreground">Loading Library…</p>{/if}
{:else}
	<div class="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
		<div class="min-w-0">
			<h1 class="text-xl font-semibold break-words">{entry?.name ?? 'Library'}</h1>
			<p class="mt-1 text-sm text-muted-foreground">{subtitle}</p>
		</div>
		<div class={['flex flex-wrap items-center gap-2', isFolder && 'max-sm:w-full']}>
			{#if entry}
				<PinButton {pins} targetType="library" targetId={entry.id} name={entry.name} />

				<EntryMenu
					{entry}
					onEdit={(entry) => (editor = { entry })}
					onMove={(entry) => (moving = entry)}
					onDelete={(entry) => (deleting = entry)}
				/>
			{/if}
			{#if isFolder}
				<Button variant="soft" class="max-sm:flex-1" onclick={() => (uploading = true)}>
					<Upload />Upload
				</Button>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Button {...props} class="max-sm:flex-1"><Plus />New<ChevronDown /></Button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" class="w-40">
						{#each CREATABLE as kind (kind)}
							{const Icon = $derived(KIND_ICONS[kind])}
							<DropdownMenu.Item onSelect={() => (editor = { kind })}>
								<Icon />{LIBRARY_KIND_LABELS[kind]}
							</DropdownMenu.Item>
						{/each}
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{/if}
		</div>
	</div>

	{#if entry && !isFolder}
		<EntryDetails {entry} />
	{:else if children.length === 0}
		<div class="rounded-lg border border-dashed p-4">
			<h2 class="text-sm font-medium">
				{entry ? 'This folder is empty' : 'Your Library is empty'}
			</h2>
			<p class="mt-1 text-sm text-muted-foreground">
				Upload a file, or add a folder, link, contact or note to get started.
			</p>
			<div class="mt-4 flex flex-wrap gap-2">
				<Button variant="soft" onclick={() => (uploading = true)}><Upload />Upload files</Button>
				<Button variant="soft" onclick={() => (editor = { kind: 'folder' })}>
					<Plus />New folder
				</Button>
			</div>
		</div>
	{:else}
		<ul class="space-y-2">
			{#each children as child (child.id)}
				{const Icon = $derived(KIND_ICONS[child.kind])}
				{const detail = $derived(entryDetail(child))}
				<li
					draggable="true"
					ondragstart={(event) => {
						dragging = child;
						if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
					}}
					ondragend={endDrag}
					{...child.kind === 'folder' ? dropZone(child.id, child.name) : {}}
					class={[
						'relative flex min-w-0 items-center gap-3 rounded-lg bg-card py-2 pr-2 pl-4 hover:tint-muted',
						dragging?.id === child.id && 'opacity-50',
						dropTarget === child.id && 'tint-selected outline-2 -outline-offset-2 outline-ring'
					]}
				>
					<Icon
						class={['size-4 shrink-0 text-primary', child.kind === 'folder' && 'fill-primary']}
					/>
					<!-- The stretched link makes the whole row a target; the buttons sit above it. -->
					<a
						href={resolve('/library/[id]', { id: child.id })}
						class="stretched-link min-w-0 flex-1"
					>
						<span class="block truncate text-sm font-medium">{child.name}</span>
						<span class="block truncate text-xs text-muted-foreground">
							{LIBRARY_KIND_LABELS[child.kind]}{detail ? ` · ${detail}` : ''}
						</span>
					</a>
					<div class="relative flex shrink-0 items-center">
						<PinButton {pins} targetType="library" targetId={child.id} name={child.name} />

						<EntryMenu
							entry={child}
							onEdit={(entry) => (editor = { entry })}
							onMove={(entry) => (moving = entry)}
							onDelete={(entry) => (deleting = entry)}
						/>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
{/if}

<Dialog.Root
	bind:open={
		() => editor !== null,
		(open) => {
			if (!open) editor = null;
		}
	}
>
	<Dialog.Content>
		<Dialog.Header><Dialog.Title class="break-words">{editorTitle}</Dialog.Title></Dialog.Header>
		{#if editor?.entry?.kind === 'file'}
			<LibraryRenameForm entry={editor.entry} onSaved={saved} onCancel={() => (editor = null)} />
		{:else if editor}
			<LibraryEntryForm
				kind={editor.entry ? (editor.entry.kind as EditableLibraryKind) : editor.kind}
				entry={editor.entry}
				parentId={entry?.kind === 'folder' ? entry.id : null}
				onSaved={saved}
				onCancel={() => (editor = null)}
			/>
		{/if}
	</Dialog.Content>
</Dialog.Root>

{#if moving}
	<MoveDialog entry={moving} onClose={() => (moving = null)} onMoved={moved} />
{/if}
{#if uploading}
	<UploadDialog
		parentId={entry?.kind === 'folder' ? entry.id : null}
		onClose={() => (uploading = false)}
		onUploaded={uploaded}
	/>
{/if}
<ConfirmDialog
	bind:open={
		() => deleting !== null,
		(open) => {
			if (!open) deleting = null;
		}
	}
	title={`Delete “${deleting?.name}”?`}
	description={`${
		deleting?.kind === 'folder'
			? 'This also deletes everything inside this folder.'
			: 'This item will be removed.'
	} This cannot be undone.`}
	onConfirm={remove}
/>
