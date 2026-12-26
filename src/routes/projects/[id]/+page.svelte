<script lang="ts">
	import AddSources from '#lib/components/studyloom/AddSources.svelte';
	import SourcesTable from '#lib/components/studyloom/SourcesTable.svelte';
</script>

<div class="grid grid-cols-1 items-start gap-x-3 gap-y-10 lg:grid-cols-[minmax(0,1fr)_320px]">
	<SourcesTable />
	<aside class="min-w-0" aria-label="Add sources"><AddSources /></aside>
</div>
