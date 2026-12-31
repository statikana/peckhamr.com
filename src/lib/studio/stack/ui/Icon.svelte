<script lang="ts" module>
	/** Icons for what isn't an action: those bring their own. Lines on a 24-unit grid, one path each. */
	const PATHS = {
		grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
		more: 'M5 12h.01M12 12h.01M19 12h.01',
		plus: 'M12 5v14M5 12h14',
		minus: 'M5 12h14',
		on: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
		off: 'M4 4l16 16M9.5 5.9A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.7M6.3 7.8A16.5 16.5 0 0 0 2.5 12S6 18.5 12 18.5a9.5 9.5 0 0 0 4.3-1',
		undo: 'M8.5 5 4 9.5 8.5 14M4 9.5h10a6 6 0 0 1 0 12h-2.5',
		redo: 'M15.5 5 20 9.5 15.5 14M20 9.5H10a6 6 0 0 0 0 12h2.5',
		drop: 'M14 6.5 17.5 10M12.5 8l3.5 3.5-8.5 8.5H4v-3.5zM14 6.5l2.3-2.3a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L17.5 10',
		close: 'M6 6l12 12M18 6 6 18',
		search: 'M17 10.8a6.2 6.2 0 1 1-12.4 0 6.2 6.2 0 0 1 12.4 0zM15.4 15.4 20 20',
		file: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM4 16l4.5-4.5L14 17M12.5 15.5 15.5 12.5 20 17M15.5 8.5h.01',
		save: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15',
		copy: 'M9 8.5h9.5V20H9zM5.5 15.5V4H15',
		share: 'M12 15V3.5M8 7l4-3.5L16 7M6 11H5v9.5h14V11h-1',
		cosmo: 'M3 7.5a2 2 0 0 1 2-2h4l2.2 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
		left: 'M14.5 5.5 8 12l6.5 6.5',
		right: 'M9.5 5.5 16 12l-6.5 6.5',
		stack: 'M12 3.5 3.5 8l8.5 4.5L20.5 8zM4 12.2l8 4.3 8-4.3M4 16.2l8 4.3 8-4.3',
		front: 'M8 8h12v12H8zM5 16H4V4h12v1',
		bin: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 13h9.4l.8-13M10.2 11v5M13.8 11v5',
		play: 'M7.5 5v14l11-7z',
		pause: 'M8.5 5.5v13M15.5 5.5v13',
		still: 'M4 7.5h3.5L9 5h6l1.5 2.5H20v11H4zM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z',
		check: 'M5 12.5 10 17.5 19.5 7'
	} as const;
	export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
	let { name, path, size = 20 }: { name?: IconName; path?: string; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={name === 'grip' || name === 'more' ? 2.6 : 1.7} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={path ?? (name ? PATHS[name] : '')} /></svg>

<style>
	svg { display: block; flex: none; }
</style>
