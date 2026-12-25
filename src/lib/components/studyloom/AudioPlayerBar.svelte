<script lang="ts">
	import { ChevronsUpDown, LocateFixed, Pause, Play, SkipBack, SkipForward } from '@lucide/svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { Slider } from '#lib/components/ui/slider/index.js';
	import type { ReadAlong } from '#lib/read-along.svelte.js';
	import { playingTime } from '#lib/sources.js';
	import { PLAYBACK_RATES } from '#lib/study/lesson.svelte.js';
	import AudioContents from './AudioContents.svelte';

	let { readAlong }: { readAlong: ReadAlong } = $props();
	let contentsOpen = $state(false);
	/** Where the thumb is while it is dragged, in seconds; the audio jumps there when let go. */
	let dragged = $state<number | null>(null);
	let chapter = $derived(readAlong.chapters[readAlong.chapter]);
	let part = $derived(chapter.parts[readAlong.part]);
	// The slider counts whole seconds: it rewrites any value off its steps.
	let durationS = $derived(Math.ceil(readAlong.durationMs / 1000));
	let shownS = $derived(dragged ?? Math.min(durationS, Math.floor(readAlong.timeMs / 1000)));
</script>

{#snippet nowPlaying()}
	<!-- Narrow screens keep the titles and drop the counts, as the transcript's headings do. -->
	<span class="block truncate text-sm font-medium">
		<span class="sm:hidden">{readAlong.chapter + 1}.</span>
		<span class="hidden sm:inline">
			Chapter {readAlong.chapter + 1} of {readAlong.chapters.length} ·
		</span>
		{chapter.title}
	</span>
	{#if chapter.parts.length > 1}
		<span class="block truncate text-xs text-muted-foreground">
			Part {readAlong.part + 1}<span class="sm:hidden">:</span><span class="hidden sm:inline">
				of {chapter.parts.length} ·
			</span>
			{part.title}
		</span>
	{/if}
{/snippet}

<div class="relative space-y-2">
	{#if readAlong.started && !readAlong.following}
		<div class="absolute -top-14 left-1/2 -translate-x-1/2">
			<Button
				variant="secondary"
				size="sm"
				class="bg-background tint-secondary hover:bg-background hover:tint-accent"
				onclick={() => readAlong.follow()}
			>
				<LocateFixed />Follow along
			</Button>
		</div>
	{/if}
	<div>
		<Slider
			type="single"
			min={0}
			max={durationS}
			step={1}
			aria-label="Seek"
			aria-valuetext={`${playingTime(shownS * 1000)} of ${playingTime(readAlong.durationMs)}`}
			bind:value={() => shownS, (value) => (dragged = value)}
			onValueCommit={(value) => {
				readAlong.seek(value * 1000);
				dragged = null;
			}}
		/>
		<div class="pointer-events-none relative mt-1 h-1" aria-hidden="true">
			{#each readAlong.chapters.slice(1) as mark (mark.startMs)}
				<span
					class="absolute top-0 h-1 w-px bg-muted-foreground"
					style:left={`${(mark.startMs / readAlong.durationMs) * 100}%`}
				></span>
			{/each}
		</div>
		<div class="flex justify-between text-xs text-muted-foreground tabular-nums">
			<span>{playingTime(shownS * 1000)}</span>
			<span>{playingTime(readAlong.durationMs)}</span>
		</div>
	</div>
	<div class="flex items-center gap-2 sm:gap-3">
		<div class="flex shrink-0 items-center gap-1">
			<Button
				variant="ghost"
				size="icon"
				aria-label="Previous sentence"
				title="Previous sentence (←)"
				onclick={() => readAlong.previous()}
			>
				<SkipBack />
			</Button>
			<Button
				size="icon-lg"
				aria-label={readAlong.playing ? 'Pause' : 'Play'}
				title={readAlong.playing ? 'Pause (Space)' : 'Play (Space)'}
				onclick={() => readAlong.toggle()}
			>
				{#if readAlong.playing}<Pause />{:else}<Play />{/if}
			</Button>
			<Button
				variant="ghost"
				size="icon"
				aria-label="Next sentence"
				title="Next sentence (→)"
				onclick={() => readAlong.next()}
			>
				<SkipForward />
			</Button>
		</div>
		<div class="min-w-0 flex-1">
			<Sheet.Root bind:open={contentsOpen}>
				<Sheet.Trigger
					class="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-muted lg:hidden"
				>
					<span class="sr-only">Show chapters. Now playing:</span>
					<span class="min-w-0 flex-1">{@render nowPlaying()}</span>
					<ChevronsUpDown class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
				</Sheet.Trigger>
				<Sheet.Content side="left" class="overflow-y-auto" data-keep-follow>
					<Sheet.Header><Sheet.Title>Chapters</Sheet.Title></Sheet.Header>
					<div class="px-4 pb-6">
						<AudioContents {readAlong} onChoose={() => (contentsOpen = false)} />
					</div>
				</Sheet.Content>
			</Sheet.Root>
			<div class="hidden px-1 lg:block">{@render nowPlaying()}</div>
		</div>
		<NativeSelect.Root
			size="sm"
			aria-label="Playback speed"
			bind:value={() => String(readAlong.rate), (next) => readAlong.setRate(Number(next))}
		>
			{#each PLAYBACK_RATES as rate (rate)}
				<NativeSelect.Option value={String(rate)}>{rate}×</NativeSelect.Option>
			{/each}
		</NativeSelect.Root>
	</div>
	{#if readAlong.error}
		<p role="alert" class="text-sm text-destructive">{readAlong.error}</p>
	{/if}
</div>
