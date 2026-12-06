import { type ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { Command } from '../../types.js';
import { playerManager } from '../../utils/PlayerManager.js';

const MAX_LIST_LENGTH = 1900;

const command: Command = {
	data: new SlashCommandBuilder()
		.setName('list')
		.setDescription('Shows the list of enqueued videos.'),
	async execute(interaction: ChatInputCommandInteraction) {
		const guildId = interaction.guildId ?? interaction.guild?.id;
		const queue = guildId ? playerManager.getQueue(guildId) : [];

		if (!guildId || queue.length === 0) {
			await interaction.reply('The queue is currently empty.');
			return;
		}

		const isPlaying = playerManager.isPlaying(guildId);
		const lines: string[] = [];
		let totalLength = 0;

		for (let i = 0; i < queue.length; i++) {
			const item = queue[i]!;
			const suffix = i === 0 && isPlaying ? ' (Now playing)' : '';
			const line = `${i + 1}. **${item.title}**${suffix}`;

			if (totalLength + line.length + 1 > MAX_LIST_LENGTH) {
				lines.push(`...and ${queue.length - i} more.`);
				break;
			}

			lines.push(line);
			totalLength += line.length + 1;
		}

		await interaction.reply(lines.join('\n'));
	},
};

export default command;
