import { type ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { Command } from '../../types.js';
import { playerManager } from '../../utils/PlayerManager.js';

const command: Command = {
	data: new SlashCommandBuilder()
		.setName('skip')
		.setDescription('Skips the currently playing video and starts playing the next enqueued song.'),
	async execute(interaction: ChatInputCommandInteraction) {
		const guildId = interaction.guildId ?? interaction.guild?.id;

		if (!guildId || !playerManager.isPlaying(guildId)) {
			await interaction.reply({
				content: 'Nothing is currently playing.',
				ephemeral: true,
			});
			return;
		}

		await interaction.deferReply();

		const result = await playerManager.skip(guildId);
		if (!result) {
			await interaction.editReply('Nothing is currently playing.');
			return;
		}

		if (result.current) {
			await interaction.editReply(`Skipped **${result.skipped.title}**. Now playing **${result.current.title}**.`);
			return;
		}

		await interaction.editReply(`Skipped **${result.skipped.title}**. No more videos in the queue.`);
	},
};

export default command;
