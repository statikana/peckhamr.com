<script lang="ts">
	import Check from './Check.svelte';
	import { VIDEO_HELP } from './controlHelp';
	import Field from './Field.svelte';
	import RotateFlip from './RotateFlip.svelte';
	import Slider from './Slider.svelte';
	import type { Studio } from './studio.svelte';

	let { s }: { s: Studio } = $props();
	const v = $derived(s.video);
</script>

<div class="panel-head">
	<span>video parameters</span>
	<button type="button" class="btn-link" onclick={() => s.reset()}>reset</button>
</div>

<div class="ctrl-grid">
	<Field label="format / output" about="video format" help={VIDEO_HELP.format}>
		<select bind:value={v.format}>
			<option value="mp4">mp4 (video)</option>
			<option value="webm">webm (vp9)</option>
			<option value="mkv">mkv</option>
			<option value="mov">mov</option>
			<option value="gif">animated gif</option>
			{#each ['mp3', 'wav', 'm4a', 'flac', 'opus'] as f (f)}<option value={f}>extract audio -> {f}</option>{/each}
		</select>
	</Field>
	<Field label="codec" help={VIDEO_HELP.codec}>
		<select bind:value={v.codec}>
			<option value="h264">h.264 (universal)</option>
			<option value="h265">h.265 / hevc (smaller)</option>
			<option value="vp9">vp9</option>
		</select>
	</Field>
	<Field label="downscale resolution" about="resolution" help={VIDEO_HELP.resolution}>
		<select bind:value={v.resolution}>
			<option value="original">original</option>
			<option value="2160p">2160p (4k)</option>
			<option value="1440p">1440p (2k)</option>
			<option value="1080p">1080p (fhd)</option>
			<option value="720p">720p (hd)</option>
			<option value="480p">480p (sd)</option>
			<option value="360p">360p (compact)</option>
		</select>
	</Field>
	<Field label="frame rate (fps)" about="frame rate" help={VIDEO_HELP.fps}>
		<select bind:value={v.fps}>
			<option value={0}>original</option>
			{#each [60, 30, 24, 15, 10] as fps (fps)}<option value={fps}>{fps} fps</option>{/each}
		</select>
	</Field>
	<Slider name="crf quality" help={VIDEO_HELP.crf} bind:value={v.crf} min={14} max={36} base={23} />
	<Field label="target max mb (0=off)" about="target max MB" help={VIDEO_HELP.targetMb}>
		<input type="number" min="0" step="1" placeholder="e.g. 8 or 25" bind:value={v.targetMb} />
	</Field>
	<Field label="trim start (s / hh:mm:ss)" about="trim start" help={VIDEO_HELP.trimStart}><input type="text" placeholder="0.0" bind:value={v.trimStart} /></Field>
	<Field label="trim end (s / hh:mm:ss)" about="trim end" help={VIDEO_HELP.trimEnd}><input type="text" placeholder="end" bind:value={v.trimEnd} /></Field>
	<Slider name="speed" unit="x" help={VIDEO_HELP.speed} bind:value={v.speed} min={0.25} max={4} step={0.05} base={1} />
	<Slider name="audio gain" unit=" dB" help={VIDEO_HELP.gain} bind:value={v.gainDb} min={-20} max={20} base={0} />
	<RotateFlip help={VIDEO_HELP.rotate} of={v} wide />
</div>

<div class="toggles-row">
	<Check label="strip audio" help={VIDEO_HELP.mute} bind:checked={v.mute} />
	<Check label="loudnorm" help={VIDEO_HELP.loudnorm} bind:checked={v.normalize} />
	<Check label="grayscale" help={VIDEO_HELP.grayscale} bind:checked={v.grayscale} />
	<Check label="transcribe ({s.onRig ? 'on the rig' : 'browser whisper'})" help={VIDEO_HELP.transcribe} bind:checked={v.transcribe} />
	<Check label="burn-in subtitles" help={VIDEO_HELP.burnSubs} bind:checked={v.burnSubs} />
</div>
