/** What a video or sound can be saved as, and what each takes without being written anew. */
import type { Known } from './known.ts';

export interface MediaFormat {
	name: string;
	mime: string;
	picture: boolean;
	/** What of a file can be put in as it is. */
	copies: { video: string[]; audio: string[] };
	/** How the sound is written. Without one there's none. */
	audio?: string;
	/** The sound loses something, so it has a bitrate. */
	lossy: boolean;
}
const mp4 = { video: ['h264', 'hevc', 'av1', 'mpeg4'], audio: ['aac', 'mp3', 'alac', 'ac3', 'eac3'] };
export const MEDIA_FORMATS = {
	mp4: { name: 'MP4', mime: 'video/mp4', picture: true, copies: mp4, audio: 'aac', lossy: true },
	webm: { name: 'WebM', mime: 'video/webm', picture: true, copies: { video: ['vp8', 'vp9', 'av1'], audio: ['opus', 'vorbis'] }, audio: 'libopus', lossy: true },
	mov: { name: 'MOV', mime: 'video/quicktime', picture: true, copies: { video: [...mp4.video, 'prores'], audio: [...mp4.audio, 'pcm_s16le'] }, audio: 'aac', lossy: true },
	mkv: { name: 'MKV', mime: 'video/x-matroska', picture: true, copies: { video: ['h264', 'hevc', 'av1', 'vp8', 'vp9', 'mpeg4', 'mpeg2video'], audio: ['aac', 'mp3', 'opus', 'vorbis', 'flac', 'ac3', 'eac3', 'pcm_s16le'] }, audio: 'aac', lossy: true },
	gif: { name: 'GIF', mime: 'image/gif', picture: true, copies: { video: [], audio: [] }, lossy: false },
	mp3: { name: 'MP3', mime: 'audio/mpeg', picture: false, copies: { video: [], audio: ['mp3'] }, audio: 'libmp3lame', lossy: true },
	m4a: { name: 'M4A', mime: 'audio/mp4', picture: false, copies: { video: [], audio: ['aac', 'alac'] }, audio: 'aac', lossy: true },
	opus: { name: 'Opus', mime: 'audio/ogg', picture: false, copies: { video: [], audio: ['opus'] }, audio: 'libopus', lossy: true },
	ogg: { name: 'Ogg', mime: 'audio/ogg', picture: false, copies: { video: [], audio: ['vorbis'] }, audio: 'libvorbis', lossy: true },
	wav: { name: 'WAV', mime: 'audio/wav', picture: false, copies: { video: [], audio: ['pcm_s16le'] }, audio: 'pcm_s16le', lossy: false },
	flac: { name: 'FLAC', mime: 'audio/flac', picture: false, copies: { video: [], audio: ['flac'] }, audio: 'flac', lossy: false }
} satisfies Record<string, MediaFormat>;
export type MediaTo = keyof typeof MEDIA_FORMATS;

/** How it's saved: what a Convert is set to. */
export interface SaveMedia {
	to: MediaTo;
	/** 1 to 100. */
	quality: number;
	/** What nothing was done to is put in as it is, where the format takes it. */
	same: boolean;
	/** At most this many bytes. 0: the quality counts. */
	most: number;
	/** Kilobits a second for the sound. */
	bitrate: number;
	/** Samples a second. 0: as it is. */
	rate: number;
	/** Only the rig can write H.265. */
	codec: 'h264' | 'h265';
}
/** What a sound can be put in without writing it anew. */
const BY_CODEC: Record<string, MediaTo> = { aac: 'm4a', alac: 'm4a', mp3: 'mp3', opus: 'opus', vorbis: 'ogg', flac: 'flac', pcm_s16le: 'wav' };
/** Without a Convert: what the file is, or the usual where that can't be written. `video`: there's still a picture in it. */
export const ownFormat = ({ container, audio }: Known, video: boolean): MediaTo =>
	video ? (Object.hasOwn(MEDIA_FORMATS, container) && MEDIA_FORMATS[container as MediaTo].picture ? (container as MediaTo) : 'mp4') : (BY_CODEC[audio?.codec ?? ''] ?? (container === 'wav' ? 'wav' : 'm4a'));
