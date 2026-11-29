import {
	createAudioPlayer,
	createAudioResource,
	demuxProbe,
	joinVoiceChannel,
} from '@discordjs/voice';
import { chooseFormat, parseVideoId, Quality, Ytdl } from '@distube/ytdl-core';
import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { Command } from '../../types.js';

const ytdl = new Ytdl();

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

function getVoiceChannel(interaction: ChatInputCommandInteraction) {
	if (interaction.member && 'voice' in interaction.member) {
		return interaction.member.voice.channel;
	}

	return interaction.guild?.voiceStates.cache.get(interaction.user.id)?.channel ?? null;
}

const command: Command = {
	data: new SlashCommandBuilder()
		.setName('play')
		.setDescription('Plays a YouTube video audio in your voice channel.')
		.addStringOption(option =>
			option
				.setName('url')
				.setDescription('The YouTube video URL to play')
				.setRequired(true)
		),
	async execute(interaction: ChatInputCommandInteraction) {
		const url = interaction.options.getString('url', true).trim();

		if (!isValidYouTubeVideoUrl(url)) {
			throw new Error('Invalid YouTube video URL.');
		}

		const voiceChannel = getVoiceChannel(interaction);
		if (!voiceChannel) {
			await interaction.reply({
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			});
			return;
		}

		await interaction.deferReply();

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
		const { stream: probedStream, type } = await demuxProbe(stream);
		const resource = createAudioResource(probedStream, { inputType: type });
		const player = createAudioPlayer();

		player.on('error', error => {
			console.error('Audio player error:', error);
		});

		const connection = joinVoiceChannel({
			channelId: voiceChannel.id,
			guildId: voiceChannel.guild.id,
			adapterCreator: voiceChannel.guild.voiceAdapterCreator,
		});

		connection.on('error', error => {
			console.error('Voice connection error:', error);
		});

		connection.subscribe(player);
		player.play(resource);

		await interaction.editReply(`Now playing **${info.videoDetails.title}** in ${voiceChannel.name}.`);
	},
};

export default command;
