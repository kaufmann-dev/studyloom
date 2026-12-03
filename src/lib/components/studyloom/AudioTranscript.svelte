<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { Hourglass, Play } from '@lucide/svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import { SPEAKER_LABELS } from '#lib/domain.js';
	import type { ReadAlong } from '#lib/read-along.svelte.js';

	let { readAlong, dialogue }: { readAlong: ReadAlong; dialogue: boolean } = $props();

	/** Each speaker's colour; a narrator speaks in the tutor's. */
	const TONES = {
		tutor: {
			label: 'text-tutor',
			bar: 'border-tutor',
			quiet: 'border-tutor/30',
			mark: 'bg-tutor/15 dark:bg-tutor/25'
		},
		learner: {
			label: 'text-learner',
			bar: 'border-learner',
			quiet: 'border-learner/30',
			mark: 'bg-learner/15 dark:bg-learner/25'
		}
	};
	const tone = (speaker: string) => (speaker === 'learner' ? TONES.learner : TONES.tutor);

	/**
	 * Clicking a sentence plays from there. Selecting text or pressing a control does not; the
	 * keyboard reaches the same places through the player and the headings' buttons.
	 */
	const playOnClick: Attachment<HTMLElement> = (node) => {
		const click = (event: MouseEvent) => {
			const target = event.target as HTMLElement;
			if (target.closest('button, a') || window.getSelection()?.isCollapsed === false) return;
			const unit =
				readAlong.units[Number(target.closest<HTMLElement>('[data-unit]')?.dataset.unit)];
			if (unit?.kind === 'sentence') readAlong.seek(unit.startMs, { play: true });
		};
		node.addEventListener('click', click);
		return () => node.removeEventListener('click', click);
	};
</script>

{#snippet playFrom(startMs: number, label: string)}
	<Button
		variant="ghost"
		size="icon-sm"
		class="shrink-0 text-muted-foreground"
		aria-label={label}
		onclick={() => readAlong.seek(startMs, { play: true })}
	>
		<Play />
	</Button>
{/snippet}

<section aria-label="Transcript" class="max-w-[68ch] space-y-10" {@attach playOnClick}>
	{#each readAlong.chapters as chapter, c (chapter.startMs)}
		<div class="space-y-6">
			<h3
				class={[
					'flex items-center gap-1 text-lg font-semibold transition-opacity duration-300 sm:text-xl',
					readAlong.focused && 'opacity-55'
				]}
			>
				<span class="min-w-0">{c + 1}. {chapter.title}</span>
				{@render playFrom(chapter.startMs, `Play chapter ${c + 1} from here`)}
			</h3>
			{#each chapter.parts as part, p (part.startMs)}
				<div class="space-y-5">
					{#if chapter.parts.length > 1}
						<h4
							class={[
								'flex items-center gap-1 font-semibold transition-opacity duration-300',
								readAlong.focused && 'opacity-55'
							]}
						>
							<span class="min-w-0">Part {p + 1}: {part.title}</span>
							{@render playFrom(part.startMs, `Play part ${p + 1} from here`)}
						</h4>
					{/if}
					{#each part.turns as turn (turn.id)}
						{@const speaker = tone(turn.speaker)}
						{@const current = turn.id === readAlong.turn}
						<div
							class={[
								'border-l-2 pl-4 text-base leading-8 transition-opacity duration-300 sm:text-lg',
								current ? speaker.bar : dialogue ? speaker.quiet : 'border-transparent',
								readAlong.focused && !current && 'opacity-55'
							]}
						>
							{#if dialogue}
								<p class={['text-xs font-semibold tracking-wide uppercase', speaker.label]}>
									{SPEAKER_LABELS[turn.speaker]}
								</p>
							{/if}
							<!-- Svelte drops whitespace at a block's edges; the space before each later
								sentence lets lines wrap between sentences. -->
							<p>
								{#each turn.sentences as sentence, s (sentence.unit)}
									{s ? ' ' : ''}<span
										data-unit={sentence.unit}
										aria-current={readAlong.active === sentence.unit ? 'true' : undefined}
										class={[
											'cursor-pointer box-decoration-clone transition-colors',
											readAlong.active === sentence.unit ? speaker.mark : 'hover:bg-muted'
										]}>{sentence.text}</span
									>
								{/each}
							</p>
							{#if turn.pauseUnit >= 0}
								<p
									data-unit={turn.pauseUnit}
									class={[
										'mt-1 flex items-center gap-1.5 text-sm',
										readAlong.active === turn.pauseUnit
											? [speaker.label, 'motion-safe:animate-pulse']
											: 'text-muted-foreground'
									]}
								>
									<Hourglass class="size-4" aria-hidden="true" />Time to think
								</p>
							{/if}
						</div>
					{/each}
				</div>
			{/each}
		</div>
	{/each}
</section>
