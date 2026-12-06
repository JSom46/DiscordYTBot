import { joinVoiceChannel } from '@discordjs/voice';
import { type ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { Command } from '../../types.js';
import { playerManager } from '../../utils/PlayerManager.js';
import {
	createAudioResourceFromInfo,
	isValidYouTubeVideoUrl,
	prepareVideoCommand,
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
		const prepared = await prepareVideoCommand(interaction);
		if (!prepared) {
			return;
		}

		const { voiceChannel, video } = prepared;
		const resource = await createAudioResourceFromInfo(video.info);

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
				title: video.info.videoDetails.title,
				url: video.url,
				createResource: () => createAudioResourceFromInfo(video.info),
			},
			resource
		);

		await interaction.editReply(`Now playing **${video.info.videoDetails.title}** in ${voiceChannel.name}.`);
	},
};

export default command;
