import { getVoiceConnection, joinVoiceChannel, VoiceConnectionStatus } from '@discordjs/voice';
import { type ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { Command } from '../../types.js';
import { playerManager } from '../../utils/PlayerManager.js';
import {
	createAudioResourceFromInfo,
	getVoiceChannel,
	resolveVideoInfo,
	validateVideoOptions,
} from '../../utils/youtube.js';

const command: Command = {
	data: new SlashCommandBuilder()
		.setName('enqueue')
		.setDescription('Adds a YouTube video to the end of the playlist queue.')
		.addStringOption(option =>
			option
				.setName('url')
				.setDescription('The YouTube video URL to enqueue')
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

		const guildId = voiceChannel.guild.id;
		let connection = getVoiceConnection(guildId);
		if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed || !playerManager.isPlaying(guildId)) {
			connection = joinVoiceChannel({
				channelId: voiceChannel.id,
				guildId,
				adapterCreator: voiceChannel.guild.voiceAdapterCreator,
			});
			playerManager.trackConnection(guildId, connection);
			const player = playerManager.getOrCreatePlayer(guildId, connection);
			connection.subscribe(player);
		}

		const result = await playerManager.enqueue(guildId, connection, {
			title: resolved.info.videoDetails.title,
			url: resolved.url,
			createResource: () => createAudioResourceFromInfo(resolved.info),
		});

		if (result.startedPlaying) {
			await interaction.editReply(
				`Enqueued **${resolved.info.videoDetails.title}** and started playing in ${voiceChannel.name}.`
			);
			return;
		}

		await interaction.editReply(
			`Enqueued **${resolved.info.videoDetails.title}** at position #${result.position} in the queue.`
		);
	},
};

export default command;
