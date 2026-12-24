<script lang="ts">
	import Field from './Field.svelte';
	interface Props {
		help: string;
		wide?: boolean;
		of: { rotateDeg: number; flipH: boolean; flipV: boolean };
	}
	let { help, wide = false, of }: Props = $props();
</script>

<Field label="rotate / flip" about="rotate and flip" {help} {wide} group>
	<div class="row">
		{#each [[270, '-90°'], [90, '+90°'], [180, '180°']] as [deg, label] (deg)}
			<button type="button" class="btn-xs" onclick={() => (of.rotateDeg = (of.rotateDeg + Number(deg)) % 360)}>{label}</button>
		{/each}
		<button type="button" class="btn-xs" class:on={of.flipH} onclick={() => (of.flipH = !of.flipH)}>flip H</button>
		<button type="button" class="btn-xs" class:on={of.flipV} onclick={() => (of.flipV = !of.flipV)}>flip V</button>
	</div>
</Field>
