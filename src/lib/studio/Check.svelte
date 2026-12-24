<script lang="ts">
	import InfoTip from './InfoTip.svelte';
	interface Props {
		label: string;
		help: string;
		checked: boolean;
	}
	let { label, help, checked = $bindable() }: Props = $props();
</script>

<label class="chk"><input type="checkbox" bind:checked /><span>{label}</span><InfoTip text={help} {label} /></label>
