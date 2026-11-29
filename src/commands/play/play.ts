import { joinVoiceChannel } from '@discordjs/voice';
import { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';
import type { Command } from '../../types.js';

function getVoiceChannel(interaction: ChatInputCommandInteraction) {
	if (interaction.member && 'voice' in interaction.member) {
		return interaction.member.voice.channel;
	}

	return interaction.guild?.voiceStates.cache.get(interaction.user.id)?.channel ?? null;
}

const command: Command = {
	data: new SlashCommandBuilder()
		.setName('play')
		.setDescription('Plays a song from a URL in your voice channel.')
		.addStringOption(option =>
			option
				.setName('url')
				.setDescription('The URL of the song to play')
				.setRequired(true)
		),
	async execute(interaction: ChatInputCommandInteraction) {
		const url = interaction.options.getString('url', true);
		const voiceChannel = getVoiceChannel(interaction);

		if (!voiceChannel) {
			await interaction.reply({
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			});
			return;
		}

		joinVoiceChannel({
			channelId: voiceChannel.id,
			guildId: voiceChannel.guild.id,
			adapterCreator: voiceChannel.guild.voiceAdapterCreator,
		});

		await interaction.reply(`Joined ${voiceChannel.name} to play ${url}.`);
	},
};

export default command;
