import {
	createAudioResource,
	demuxProbe,
	joinVoiceChannel,
} from '@discordjs/voice';
import { chooseFormat, parseVideoId, Quality, type VideoInfo, Ytdl } from '@distube/ytdl-core';
import { type ChatInputCommandInteraction, SlashCommandBuilder, type VoiceBasedChannel } from 'discord.js';
import type { Command } from '../../types.js';
import { playerManager } from '../../utils/PlayerManager.js';
import type { Stream } from 'stream';

const ytdl = new Ytdl();

interface Video {
	stream: Stream.Readable,
	info: VideoInfo
}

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

function getVoiceChannel(interaction: ChatInputCommandInteraction): VoiceBasedChannel | null {
	if (interaction.member && 'voice' in interaction.member) {
		return interaction.member.voice.channel;
	}

	return interaction.guild?.voiceStates.cache.get(interaction.user.id)?.channel ?? null;
}

async function getVideo(interaction: ChatInputCommandInteraction) : Promise<Video | undefined> {
	const url = interaction.options.getString('url');
	if(url) {
		return await getVideoByUrl(url.trim());
	}

	const title = interaction.options.getString('title');
	if(title) {
		return await getVideoByTitle(title.trim());
	}
}

async function getVideoByTitle(title: string) : Promise<Video | undefined>  {
	const results = await ytdl.search(title, { limit: 1 });
	const video = results?.[0];

	if (!video) {
		return;
	}

	return await getVideoByUrl(video.url);
}

async function getVideoByUrl(url: string) : Promise<Video | undefined> {
	const info = await ytdl.getInfo(url);

	const format = chooseFormat(info.formats, {
		quality: Quality.HighestAudio,
		filter: [
			{ hasAudio: true, hasVideo: false, container: 'webm', audioCodec: 'opus' },
			{ hasAudio: true, hasVideo: false },
			{ hasAudio: true },
		],
	});

	const stream = ytdl.download(info, { format });

	return { 
		stream: stream, 
		info: info
	};
}

function validateOptions(interaction: ChatInputCommandInteraction): void { 
	const url = interaction.options.getString('url');
	const title = interaction.options.getString('title');

	const providedOptions = [url, title].filter(Boolean);

	if(providedOptions.length != 1){
		throw new Error('You must provide either url or title of the video.');
	}

	if(url != null && !isValidYouTubeVideoUrl(url)) {
		throw new Error('Invalid YouTube video URL.');
	}
}

const command: Command = {
	data: new SlashCommandBuilder()
		.setName('play')
		.setDescription('Plays a YouTube video audio in your voice channel.')
		.addStringOption(option =>
			option
				.setName('url')
				.setDescription('The YouTube video URL to play')
		)
		.addStringOption(option =>
			option
				.setName('title')
				.setDescription('The YouTube video title to search for')
		),
	async execute(interaction: ChatInputCommandInteraction) {
		validateOptions(interaction);

		const voiceChannel = getVoiceChannel(interaction);
		if (!voiceChannel) {
			await interaction.reply({
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			});
			return;
		}

		await interaction.deferReply();

		const video = await getVideo(interaction);

		if(!video){
			throw new Error('Failed to find the video.');
		}

		const { stream: probedStream, type } = await demuxProbe(video.stream);
		const resource = createAudioResource(probedStream, { inputType: type });

		const connection = joinVoiceChannel({
			channelId: voiceChannel.id,
			guildId: voiceChannel.guild.id,
			adapterCreator: voiceChannel.guild.voiceAdapterCreator,
		});
		playerManager.trackConnection(voiceChannel.guild.id, connection);

		const player = playerManager.getOrCreatePlayer(voiceChannel.guild.id, connection);

		// Cancel any pending idle disconnect — a new track is starting
		playerManager.cancelIdleTimer(voiceChannel.guild.id);

		connection.subscribe(player);
		player.play(resource);

		await interaction.editReply(`Now playing **${video.info.videoDetails.title}** in ${voiceChannel.name}.`);
	},
};

export default command;
