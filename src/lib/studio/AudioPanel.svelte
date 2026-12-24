<script lang="ts">
	import Check from './Check.svelte';
	import { AUDIO_HELP } from './controlHelp';
	import Field from './Field.svelte';
	import Slider from './Slider.svelte';
	import type { Studio } from './studio.svelte';

	let { s }: { s: Studio } = $props();
	const a = $derived(s.audio);
</script>

<div class="panel-head">
	<span>audio parameters</span>
	<button type="button" class="btn-link" onclick={() => s.reset()}>reset</button>
</div>

<div class="ctrl-grid">
	<Field label="format" about="audio format" help={AUDIO_HELP.format}>
		<select bind:value={a.format}>
			<option value="mp3">mp3</option>
			<option value="wav">wav (pcm)</option>
			<option value="flac">flac (lossless)</option>
			<option value="m4a">m4a (aac)</option>
			<option value="ogg">ogg (vorbis)</option>
			<option value="opus">opus</option>
		</select>
	</Field>
	<Field label="bitrate" help={AUDIO_HELP.bitrate}>
		<select bind:value={a.bitrate}>
			{#each [320, 256, 192, 128, 96] as k (k)}<option value="{k}k">{k} kbps</option>{/each}
			<option value="64k">64 kbps (voice)</option>
		</select>
	</Field>
	<Field label="sample rate" help={AUDIO_HELP.sampleRate}>
		<select bind:value={a.sampleRate}>
			<option value={0}>original</option>
			{#each [48000, 44100, 22050] as hz (hz)}<option value={hz}>{hz} Hz</option>{/each}
			<option value={16000}>16000 Hz (whisper)</option>
		</select>
	</Field>
	<Field label="channels" help={AUDIO_HELP.channels}>
		<select bind:value={a.channels}>
			<option value={0}>original</option>
			<option value={2}>stereo (2ch)</option>
			<option value={1}>mono (1ch)</option>
		</select>
	</Field>
	<Field label="trim start (s)" about="trim start" help={AUDIO_HELP.trimStart}><input type="text" placeholder="0.0" bind:value={a.trimStart} /></Field>
	<Field label="trim end (s)" about="trim end" help={AUDIO_HELP.trimEnd}><input type="text" placeholder="end" bind:value={a.trimEnd} /></Field>
	<Slider name="speed / tempo" unit="x" help={AUDIO_HELP.speed} bind:value={a.speed} min={0.5} max={2} step={0.05} base={1} />
	<Slider name="pitch" unit=" semitones" help={AUDIO_HELP.pitch} bind:value={a.pitch} min={-12} max={12} base={0} />
	<Slider name="gain" unit=" dB" help={AUDIO_HELP.gain} bind:value={a.gainDb} min={-20} max={20} base={0} />
	<Field label="fade in / out (s)" about="fades" help={AUDIO_HELP.fade} group>
		<div class="row">
			<input type="number" min="0" max="30" step="0.5" aria-label="Fade in, seconds" bind:value={a.fadeIn} />
			<input type="number" min="0" max="30" step="0.5" aria-label="Fade out, seconds" bind:value={a.fadeOut} />
		</div>
	</Field>
</div>

<div class="toggles-row">
	<Check label="normalize" help={AUDIO_HELP.normalize} bind:checked={a.normalize} />
	<Check label="strip silence" help={AUDIO_HELP.stripSilence} bind:checked={a.stripSilence} />
	<Check label="voice bandpass" help={AUDIO_HELP.voiceClean} bind:checked={a.voiceClean} />
	<Check label="reverse" help={AUDIO_HELP.reverse} bind:checked={a.reverse} />
	<Check label="transcribe ({s.onRig ? 'on the rig' : 'browser whisper'})" help={AUDIO_HELP.transcribe} bind:checked={a.transcribe} />
</div>
