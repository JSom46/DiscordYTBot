import { getVoiceConnection, VoiceConnectionStatus } from '@discordjs/voice';
import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import { playerManager } from '../../utils/PlayerManager.js';
import type { Command } from '../../types.js';

const command: Command = {
	data: new SlashCommandBuilder()
		.setName('leave')
		.setDescription('Leaves the current voice channel.'),
	async execute(interaction: ChatInputCommandInteraction) {
		const guildId = interaction.guildId ?? interaction.guild?.id;
		const connection = guildId ? getVoiceConnection(guildId) : undefined;

		if (!guildId || !connection || connection.state.status === VoiceConnectionStatus.Destroyed) {
			await interaction.reply({
				content: 'I am not in a voice channel.',
				ephemeral: true,
			});
			return;
		}

		playerManager.removePlayer(guildId);
		connection.destroy();

		await interaction.reply('Left the voice channel.');
	},
};

export default command;
