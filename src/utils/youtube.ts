import {
	createAudioResource,
	demuxProbe,
	type AudioResource,
} from '@discordjs/voice';
import {
	chooseFormat,
	parseVideoId,
	Quality,
	type VideoInfo,
	Ytdl,
	YtdlError,
	YtdlErrorCode,
} from '@distube/ytdl-core';
import type { ChatInputCommandInteraction, VoiceBasedChannel } from 'discord.js';
import { logger } from './logger.js';

const ytdl = new Ytdl();

const YTDL_ERROR_MESSAGES: Partial<Record<YtdlErrorCode, string>> = {
	[YtdlErrorCode.INVALID_URL]: 'Invalid YouTube video URL.',
	[YtdlErrorCode.NOT_FOUND]: 'Video not found or unavailable.',
	[YtdlErrorCode.PRIVATE]: 'This video is private and cannot be played.',
	[YtdlErrorCode.AGE_RESTRICTED]: 'This video is age-restricted and cannot be played.',
	[YtdlErrorCode.MEMBERS_ONLY]: 'This video is for channel members only and cannot be played.',
	[YtdlErrorCode.PREMIUM_ONLY]: 'This video requires YouTube Premium and cannot be played.',
	[YtdlErrorCode.REGION_BLOCKED]: 'This video is not available in this region.',
	[YtdlErrorCode.NOT_STARTED]: 'This live stream or premiere has not started yet.',
	[YtdlErrorCode.NO_FORMAT]: 'No playable audio format was found for this video.',
	[YtdlErrorCode.BOT_CHECK]: 'YouTube temporarily blocked the request. Please try again later.',
	[YtdlErrorCode.RATE_LIMITED]: 'YouTube is rate limiting requests. Please try again later.',
};

export interface VideoOptions {
	url?: string;
	title?: string;
}

export interface ResolvedVideo {
	url: string;
	info: VideoInfo;
}

export type ValidationResult =
	| { valid: true; options: VideoOptions }
	| { valid: false; message: string };

export type VideoLookupResult =
	| { ok: true; video: ResolvedVideo }
	| { ok: false; message: string };

export interface PreparedVideoCommand {
	voiceChannel: VoiceBasedChannel;
	video: ResolvedVideo;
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
export function validateVideoOptions(interaction: ChatInputCommandInteraction): ValidationResult {
	const url = interaction.options.getString('url');
	const title = interaction.options.getString('title');

	const providedOptions = [url, title].filter(Boolean);

	if (providedOptions.length !== 1) {
		return {
			valid: false,
			message: 'You must provide either url or title of the video.',
		};
	}

	if (url != null && !isValidYouTubeVideoUrl(url)) {
		return {
			valid: false,
			message: 'Invalid YouTube video URL.',
		};
	}

	return {
		valid: true,
		options: {
			url: url?.trim(),
			title: title?.trim(),
		},
	};
}

function getLookupFailureMessage(error: unknown): string {
	if (YtdlError.is(error)) {
		logger.error(`YouTube lookup error (${error.code}):`, error);
		return YTDL_ERROR_MESSAGES[error.code] ?? 'An unexpected error has happend. Please try again later';
	}

	logger.error('Failed to search for video:', error);
	return 'Failed to search for the video.';
}

/** Resolve YouTube video metadata from a URL or search title, returning a user-friendly message on failure. */
export async function resolveVideoInfo(options: VideoOptions): Promise<VideoLookupResult> {
	try {
		if (options.url) {
			const info = await ytdl.getInfo(options.url);
			return { ok: true, video: { url: options.url, info } };
		}

		if (options.title) {
			const results = await ytdl.search(options.title, { limit: 1 });
			const video = results?.[0];
			if (!video) {
				return { ok: false, message: 'Failed to find the video.' };
			}

			const info = await ytdl.getInfo(video.url);
			return { ok: true, video: { url: video.url, info } };
		}

		return { ok: false, message: 'You must provide either url or title of the video.' };
	} catch (error) {
		return { ok: false, message: getLookupFailureMessage(error) };
	}
}

/** Validate options, verify voice channel membership, defer reply, and resolve the requested video. */
export async function prepareVideoCommand(
	interaction: ChatInputCommandInteraction
): Promise<PreparedVideoCommand | undefined> {
	const validation = validateVideoOptions(interaction);
	if (!validation.valid) {
		await interaction.reply({
			content: validation.message,
			ephemeral: true,
		});
		return undefined;
	}

	const voiceChannel = getVoiceChannel(interaction);
	if (!voiceChannel) {
		await interaction.reply({
			content: 'You must be in a voice channel to use this command.',
			ephemeral: true,
		});
		return undefined;
	}

	await interaction.deferReply();

	const lookup = await resolveVideoInfo(validation.options);
	if (!lookup.ok) {
		await interaction.editReply(lookup.message);
		return undefined;
	}

	return {
		voiceChannel,
		video: lookup.video,
	};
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
