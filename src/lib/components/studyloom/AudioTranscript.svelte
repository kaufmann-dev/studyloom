<script lang="ts">
	import { Hourglass, Play } from '@lucide/svelte';
	import Button from '#lib/components/ui/button/button.svelte';
	import { SPEAKER_LABELS } from '#lib/domain.js';
	import { playOnClick, type ReadAlong } from '#lib/read-along.svelte.js';

	let { readAlong, dialogue }: { readAlong: ReadAlong; dialogue: boolean } = $props();

	/** Each speaker's colour; a narrator speaks in the tutor's. */
	const TONES = {
		tutor: {
			label: 'text-tutor',
			mark: 'bg-primary-soft'
		},
		learner: {
			label: 'text-learner',
			mark: 'bg-learner/20'
		}
	};
	const tone = (speaker: string) => (speaker === 'learner' ? TONES.learner : TONES.tutor);

	/** Clicking a sentence plays from there; the headings' buttons play whole chapters and parts. */
	const playSentence = playOnClick((index) => {
		const unit = readAlong.units[index];
		if (unit?.kind === 'sentence') readAlong.seek(unit.startMs, { play: true });
	});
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

<section aria-label="Transcript" class="max-w-[68ch] space-y-10" {@attach playSentence}>
	{#each readAlong.chapters as chapter, c (chapter.startMs)}
		<div class="space-y-6">
			<h3
				class={['flex items-center gap-1 text-lg font-semibold', readAlong.focused && 'opacity-55']}
			>
				<span class="min-w-0">{c + 1}. {chapter.title}</span>
				{@render playFrom(chapter.startMs, `Play chapter ${c + 1} from here`)}
			</h3>
			{#each chapter.parts as part, p (part.startMs)}
				<div class="space-y-5">
					{#if chapter.parts.length > 1}
						<h4
							class={[
								'flex items-center gap-1 text-base font-semibold',
								readAlong.focused && 'opacity-55'
							]}
						>
							<span class="min-w-0">Part {p + 1}: {part.title}</span>
							{@render playFrom(part.startMs, `Play part ${p + 1} from here`)}
						</h4>
					{/if}
					{#each part.turns as turn (turn.id)}
						{const speaker = $derived(tone(turn.speaker))}
						{const current = $derived(turn.id === readAlong.turn)}
						<div class={['text-base leading-7', readAlong.focused && !current && 'opacity-55']}>
							{#if dialogue}
								<p class={['text-xs font-semibold', speaker.label]}>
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
											'cursor-pointer rounded-xs box-decoration-clone',
											readAlong.active === sentence.unit ? speaker.mark : 'hover:bg-muted'
										]}
									>
										{sentence.text}
									</span>
								{/each}
							</p>
							{#if turn.pauseUnit >= 0}
								<p
									data-unit={turn.pauseUnit}
									class={[
										'mt-1 flex items-center gap-1.5 text-sm',
										readAlong.active === turn.pauseUnit ? speaker.label : 'text-muted-foreground'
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
