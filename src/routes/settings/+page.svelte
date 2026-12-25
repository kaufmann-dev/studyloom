<script lang="ts">
	import { onMount } from 'svelte';
	import { RefreshCw } from '@lucide/svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import ErrorAlert from '#lib/components/studyloom/ErrorAlert.svelte';
	import FeedSettings from '#lib/components/studyloom/calendar/FeedSettings.svelte';
	import MoodleSettings from '#lib/components/studyloom/calendar/MoodleSettings.svelte';
	import type { ClaudeStatus } from '#lib/domain.js';
	import { api, errorText } from '#lib/ui.js';

	let data = $state.raw<ClaudeStatus | null>(null);
	let loading = $state(true);
	let error = $state('');

	async function load() {
		loading = true;
		error = '';
		try {
			data = await api<ClaudeStatus>('/api/claude', { interaction: true });
		} catch (cause) {
			error = errorText(cause);
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		void load();
	});
</script>

<svelte:head><title>Settings · Studyloom</title></svelte:head>
<div class="max-w-160">
	<h1 class="text-xl font-semibold">Settings</h1>
	<p class="mt-1 text-sm text-muted-foreground">
		Check the Claude connection, share your calendar with other devices and sync your Moodle
		calendar.
	</p>
	<ErrorAlert message={error} class="mt-6" />
	<section class="mt-6 rounded-xl bg-card p-6" aria-labelledby="claude-heading">
		<div class="flex items-start justify-between gap-4">
			<div>
				<h2 id="claude-heading" class="text-base font-semibold">Claude</h2>
				<p class="mt-1 text-sm text-muted-foreground">
					Studyloom uses your Claude subscription for chat, study tools and reading sources.
				</p>
			</div>
			<Button
				variant="ghost"
				size="icon"
				aria-label="Refresh connection"
				disabled={loading}
				onclick={load}
			>
				<RefreshCw />
			</Button>
		</div>
		{#if loading}<p role="status" class="mt-4 text-sm text-muted-foreground">
				Checking connection…
			</p>
		{:else if data}<p class="mt-4 text-sm">
				<span class="font-medium">Status:</span>
				{data.configured ? 'Connected' : 'Not set up'}
			</p>
			{#if data.error}<p role="alert" class="mt-3 text-sm text-destructive">{data.error}</p>{/if}
			{#if !data.configured}<p class="mt-4 rounded-md bg-muted p-3 text-sm">
					Create a token by running <code class="font-mono">claude setup-token</code> on any
					computer with a Claude Pro, Max or Ultra plan. Set it as
					<code class="font-mono">CLAUDE_CODE_OAUTH_TOKEN</code> in the deployment's environment, then
					restart Studyloom.
				</p>{/if}{/if}
	</section>
	<FeedSettings />
	<MoodleSettings />
	<section class="mt-10" aria-labelledby="models-heading">
		<h2 id="models-heading" class="text-base font-semibold">Available models</h2>
		<p class="mt-1 text-sm text-muted-foreground">
			Choose a model when you chat or create study tools. The list comes from Claude Code; aliases
			such as Opus always use the newest version.
		</p>
		{#if data?.models.length}<div class="mt-3 space-y-2">
				{#each data.models as model (model.modelId)}<div class="rounded-lg bg-card px-4 py-3">
						<h3 class="text-sm font-medium">{model.displayLabel}</h3>
						<p class="mt-0.5 font-mono text-xs break-all text-muted-foreground">{model.modelId}</p>
						{#if model.description}<p class="mt-1 text-xs text-muted-foreground">
								{model.description}
							</p>{/if}
					</div>{/each}
			</div>{:else}<p
				class="mt-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground"
			>
				Models appear once Claude is set up.
			</p>{/if}
	</section>
</div>
