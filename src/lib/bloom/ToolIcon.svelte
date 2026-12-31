<script lang="ts" module>
	/** Line icons on a 24-unit grid, one path each. */
	const PATHS = {
		home: 'M4 11.5 12 4.5l8 7M6.5 9.8V19.5h11V9.8M10 19.5v-5h4v5',
		cosmo: 'M3 7.5a2 2 0 0 1 2-2h4l2.2 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
		capture: 'M12 3.5a3 3 0 0 1 3 3V12a3 3 0 0 1-6 0V6.5a3 3 0 0 1 3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3',
		notes: 'M6 3.5h8.5L19 8v12.5H6zM14.5 3.5V8H19M9 12.5h7M9 16.5h5',
		recipes: 'M4.5 10.5h15v6a4 4 0 0 1-4 4h-7a4 4 0 0 1-4-4zM2.5 10.5h19M9 7.5c-1-1.3 1-2 0-3.5M13 7.5c-1-1.3 1-2 0-3.5',
		studio: 'M4 10v4M8 6.5v11M12 9v6M16 4v16M20 10v4',
		markup: 'M4 19.5 19 5M10.5 4.5H19.5V13.5',
		courses: 'M2.5 9.5 12 5l9.5 4.5L12 14zM6.5 11.6V16c3 2.4 8 2.4 11 0v-4.4M21.5 9.5V15',
		blog: 'M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19zM13.5 7l3.5 3.5',
		tex: 'M17.5 7.5V5H6.5l6.5 7-6.5 7h11v-2.5',
		magic: 'M5.5 7.5h8a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 4 19V9a1.5 1.5 0 0 1 1.5-1.5zM8.5 3.5h9A2.5 2.5 0 0 1 20 6v10.5',
		terminal: 'M5 4.5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM7 9.5l3 2.7-3 2.8M13 15h4',
		keys: 'M12 15.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM10.8 12.7 19.5 4M16 7.5l3 3',
		resume: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4.5 20c.9-3.8 3.9-5.5 7.5-5.5s6.6 1.7 7.5 5.5',
		status: 'M2.5 12.5H7L10 5l4.5 14.5 3-7h4',
		moon: 'M20 14.5A8.3 8.3 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5z',
		sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
		file: 'M6 3.5h8.5L19 8v12.5H6zM14.5 3.5V8H19',
		photo: 'M4.5 7.5h3.2l1.5-2.5h5.6l1.5 2.5h3.2A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V9a1.5 1.5 0 0 1 1.5-1.5zM15.5 13.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z',
		paste: 'M9 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H15M9 3.5h6v3H9z',
		search: 'M17 10.8a6.2 6.2 0 1 1-12.4 0 6.2 6.2 0 0 1 12.4 0zM15.4 15.4 20 20',
		close: 'M6 6l12 12M18 6 6 18',
		apps: 'M5 4.5h4.5V9H5zM14.5 4.5H19V9h-4.5zM5 14.5h4.5V19H5zM14.5 14.5H19V19h-4.5z'
	} as const;
	export type ToolIconName = keyof typeof PATHS;
</script>

<script lang="ts">
	let { name, size = 22 }: { name: ToolIconName; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>

<style>
	svg {
		display: block;
		flex: none;
	}
</style>
