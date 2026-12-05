<script lang="ts">
	import { Hourglass } from '@lucide/svelte';
	import * as Alert from '#lib/components/ui/alert/index.js';
	import type { ProviderLimitInfo } from '#lib/domain.js';
	import { limitText } from '#lib/provider-limits.js';

	/** A provider ran out of usage or credits: not the learner's mistake, so not shown in red. */
	let {
		limit,
		note = '',
		class: className = ''
	}: { limit: ProviderLimitInfo; note?: string; class?: string } = $props();
	let text = $derived(limitText(limit));
</script>

<Alert.Root class={className}>
	<Hourglass />
	<Alert.Title>{text.title}</Alert.Title>
	<Alert.Description>{text.detail}{note ? ` ${note}` : ''}</Alert.Description>
</Alert.Root>
