import {
	createAudioResource,
	demuxProbe,
	type AudioResource,
} from '@discordjs/voice';
import { chooseFormat, parseVideoId, Quality, type VideoInfo, Ytdl } from '@distube/ytdl-core';
import type { ChatInputCommandInteraction, VoiceBasedChannel } from 'discord.js';

const ytdl = new Ytdl();

export interface VideoOptions {
	url?: string;
	title?: string;
}

export interface ResolvedVideo {
	url: string;
	info: VideoInfo;
}

/** Validate whether the input string is an HTTP(S) YouTube video URL. */
export function isValidYouTubeVideoUrl(input: string): boolean {
	const trimmed = input.trim();
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return false;
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return false;
	}

	return parseVideoId(trimmed) !== undefined;
}

/** Extract the invoking user's current voice channel, if any. */
export function getVoiceChannel(interaction: ChatInputCommandInteraction): VoiceBasedChannel | null {
	if (interaction.member && 'voice' in interaction.member) {
		return interaction.member.voice.channel;
	}

	return interaction.guild?.voiceStates.cache.get(interaction.user.id)?.channel ?? null;
}

/** Validate that exactly one of url or title is provided, and that url is a valid YouTube video URL. */
export function validateVideoOptions(interaction: ChatInputCommandInteraction): VideoOptions {
	const url = interaction.options.getString('url');
	const title = interaction.options.getString('title');

	const providedOptions = [url, title].filter(Boolean);

	if (providedOptions.length !== 1) {
		throw new Error('You must provide either url or title of the video.');
	}

	if (url != null && !isValidYouTubeVideoUrl(url)) {
		throw new Error('Invalid YouTube video URL.');
	}

	return {
		url: url?.trim(),
		title: title?.trim(),
	};
}

/** Resolve YouTube video metadata from a URL or search title. */
export async function resolveVideoInfo(options: VideoOptions): Promise<ResolvedVideo | undefined> {
	if (options.url) {
		const info = await ytdl.getInfo(options.url);
		return { url: options.url, info };
	}

	if (options.title) {
		const results = await ytdl.search(options.title, { limit: 1 });
		const video = results?.[0];
		if (!video) {
			return undefined;
		}

		const info = await ytdl.getInfo(video.url);
		return { url: video.url, info };
	}

	return undefined;
}

/** Create a probed Discord AudioResource from resolved YouTube VideoInfo. */
export async function createAudioResourceFromInfo(info: VideoInfo): Promise<AudioResource> {
	const format = chooseFormat(info.formats, {
		quality: Quality.HighestAudio,
		filter: [
			{ hasAudio: true, hasVideo: false, container: 'webm', audioCodec: 'opus' },
			{ hasAudio: true, hasVideo: false },
			{ hasAudio: true },
		],
	});

	const stream = ytdl.download(info, { format });
	const { stream: probedStream, type } = await demuxProbe(stream);
	return createAudioResource(probedStream, { inputType: type });
}
