import { joinVoiceChannel } from '@discordjs/voice';
import { type ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { Command } from '../../types.js';
import { playerManager } from '../../utils/PlayerManager.js';
import {
	createAudioResourceFromInfo,
	getVoiceChannel,
	isValidYouTubeVideoUrl,
	resolveVideoInfo,
	validateVideoOptions,
} from '../../utils/youtube.js';

export { isValidYouTubeVideoUrl };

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
		const options = validateVideoOptions(interaction);

		const voiceChannel = getVoiceChannel(interaction);
		if (!voiceChannel) {
			await interaction.reply({
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			});
			return;
		}

		await interaction.deferReply();

		const resolved = await resolveVideoInfo(options);
		if (!resolved) {
			throw new Error('Failed to find the video.');
		}

		const resource = await createAudioResourceFromInfo(resolved.info);

		const connection = joinVoiceChannel({
			channelId: voiceChannel.id,
			guildId: voiceChannel.guild.id,
			adapterCreator: voiceChannel.guild.voiceAdapterCreator,
		});
		playerManager.trackConnection(voiceChannel.guild.id, connection);

		const player = playerManager.getOrCreatePlayer(voiceChannel.guild.id, connection);
		connection.subscribe(player);

		playerManager.playNow(
			voiceChannel.guild.id,
			connection,
			{
				title: resolved.info.videoDetails.title,
				url: resolved.url,
				createResource: () => createAudioResourceFromInfo(resolved.info),
			},
			resource
		);

		await interaction.editReply(`Now playing **${resolved.info.videoDetails.title}** in ${voiceChannel.name}.`);
	},
};

export default command;
