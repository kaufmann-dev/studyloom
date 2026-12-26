<script lang="ts">
	import { untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { prefersReducedMotion } from 'svelte/motion';
	import type { AudioInfo, Material, StudyOutput } from '#lib/domain.js';
	import { ReadAlong } from '#lib/read-along.svelte.js';
	import AudioContents from './AudioContents.svelte';
	import AudioPlayerBar from './AudioPlayerBar.svelte';
	import AudioTranscript from './AudioTranscript.svelte';
	import Citations from './Citations.svelte';

	let {
		output,
		audio,
		materials
	}: { output: StudyOutput; audio: AudioInfo; materials: Material[] } = $props();

	/** Where the sentence being spoken sits while following: this share down the visible text. */
	const READING_LINE = 0.35;
	const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
	let transcript: HTMLElement | undefined;
	const keepTranscript: Attachment<HTMLElement> = (node) => {
		transcript = node;
		return () => {
			transcript = undefined;
		};
	};
	let playerHeight = $state(0);
	const readAlong = untrack(() => new ReadAlong(audio, reveal));

	/** Scrolls the unit's first line to the reading line, above the player. */
	function reveal(unit: number) {
		const line = transcript?.querySelector(`[data-unit="${unit}"]`)?.getClientRects()[0];
		if (!line) return;
		const distance = line.top - (window.innerHeight - playerHeight) * READING_LINE;
		if (Math.abs(distance) < 4) return;
		window.scrollBy({
			top: distance,
			behavior: prefersReducedMotion.current ? 'instant' : 'smooth'
		});
	}
	/** Scrolling by hand stops following, except inside the chapter list. */
	function scrolledByHand(event: Event) {
		if ((event.target as Element | null)?.closest?.('[data-keep-follow]')) return;
		readAlong.unfollow();
	}
	function keys(event: KeyboardEvent) {
		const target = event.target as HTMLElement | null;
		// Keys belong to whatever is being typed into, chosen from or slid.
		if (target?.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
		if (target?.closest('[role="slider"]') || event.altKey || event.ctrlKey || event.metaKey)
			return;
		if (SCROLL_KEYS.has(event.key)) readAlong.unfollow();
		else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault();
			if (event.key === 'ArrowLeft') readAlong.previous();
			else readAlong.next();
		} else if (event.code === 'Space' && !target?.closest('button, a, summary')) {
			// Space plays and pauses, unless it would press the control that has the focus.
			event.preventDefault();
			readAlong.toggle();
		}
	}
</script>

<svelte:window
	onkeydown={keys}
	onwheel={scrolledByHand}
	ontouchmove={scrolledByHand}
	onpointerdown={(event) => {
		// The page's scrollbar.
		if (event.target === document.documentElement) readAlong.unfollow();
	}}
/>

<div style:--player-height={`${playerHeight}px`}>
	<div class="grid grid-cols-1 items-start gap-10 lg:grid-cols-[280px_minmax(0,1fr)]">
		<aside
			data-keep-follow
			class="sticky top-4 hidden max-h-[calc(100dvh-var(--player-height)-2rem)] overflow-y-auto overscroll-contain lg:block"
			aria-label="Audio chapters"
		>
			<AudioContents {readAlong} />
		</aside>
		<div class="min-w-0 space-y-8 pb-6" {@attach keepTranscript}>
			<AudioTranscript {readAlong} dialogue={audio.style === 'dialogue'} />
			<Citations projectId={output.projectId} citations={output.citations} {materials} />
		</div>
	</div>
	<audio preload="metadata" src={`/api/outputs/${output.id}/audio`} {@attach readAlong.media}
	></audio>
	<div
		class="stuck-line sticky bottom-0 z-20 -mx-4 bg-background px-4 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:-mx-8 sm:px-8"
		bind:clientHeight={playerHeight}
	>
		<AudioPlayerBar {readAlong} />
	</div>
</div>
