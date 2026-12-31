/** What some actions have beyond the controls that come from their values, for video and sound. Crop and rotate have a picture's. */
import { PARTS, type Parts } from '../../ui/parts.ts';
import type { MediaWork } from '../work.svelte.ts';
import EncodeControls from './EncodeControls.svelte';
import StillControls from './StillControls.svelte';
import SubtitleControls from './SubtitleControls.svelte';
import TrimControls from './TrimControls.svelte';
import WordsControls from './WordsControls.svelte';

export const MEDIA_PARTS: Record<string, Parts<MediaWork>> = {
	// These only use what's the same for both.
	crop: PARTS.crop as unknown as Parts<MediaWork>,
	rotate: PARTS.rotate as unknown as Parts<MediaWork>,
	trim: { controls: TrimControls, shows: () => 'before' },
	still: { controls: StillControls, shows: () => 'before' },
	subtitles: { controls: SubtitleControls },
	transcribe: { controls: WordsControls },
	encode: { controls: EncodeControls, below: true }
};
