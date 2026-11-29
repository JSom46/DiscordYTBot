import { clearVirtualModules, registerVirtualModule } from './setup.ts';
import assert from 'node:assert/strict';
import { after, beforeEach, describe, it, mock } from 'node:test';
import { ApplicationCommandOptionType, type ChatInputCommandInteraction } from 'discord.js';

registerVirtualModule(
	'@discordjs/voice',
	`import { mock } from 'node:test';
	export const joinVoiceChannel = mock.fn(() => ({}));`
);

const voice = (await import('@discordjs/voice')) as unknown as {
	joinVoiceChannel: ReturnType<typeof mock.fn>;
};
const { default: playCommand } = await import('../src/commands/play/play.js');

describe('play command', () => {
	beforeEach(() => {
		voice.joinVoiceChannel.mock.resetCalls();
	});

	after(() => {
		clearVirtualModules();
	});

	it('has correct slash command name, description, and required url option', () => {
		assert.equal(playCommand.data.name, 'play');
		assert.equal(playCommand.data.description, 'Plays a song from a URL in your voice channel.');

		const json = playCommand.data.toJSON();
		assert.equal(json.options?.length, 1);
		const urlOption = json.options?.[0];
		assert.equal(urlOption?.name, 'url');
		assert.equal(urlOption?.description, 'The URL of the song to play');
		assert.equal(urlOption?.type, ApplicationCommandOptionType.String);
		assert.equal(urlOption?.required, true);
	});

	it('joins the user voice channel and replies when the user is in a voice channel', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const replyMock = mock.fn(async () => ({}));
		const getStringMock = mock.fn(() => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

		const interaction = {
			options: { getString: getStringMock },
			member: {
				voice: {
					channel: {
						id: 'voice-channel-123',
						name: 'General',
						guild: {
							id: 'guild-456',
							voiceAdapterCreator: adapterCreator,
						},
					},
				},
			},
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(getStringMock.mock.callCount(), 1);
		assert.deepEqual(getStringMock.mock.calls[0]?.arguments, ['url', true]);

		assert.equal(voice.joinVoiceChannel.mock.callCount(), 1);
		assert.deepEqual(voice.joinVoiceChannel.mock.calls[0]?.arguments, [
			{
				channelId: 'voice-channel-123',
				guildId: 'guild-456',
				adapterCreator,
			},
		]);

		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			'Joined General to play https://www.youtube.com/watch?v=dQw4w9WgXcQ.',
		]);
	});

	it('joins the voice channel via guild voiceStates cache when member lacks voice property', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const replyMock = mock.fn(async () => ({}));
		const getStringMock = mock.fn(() => 'https://example.com/song.mp3');

		const interaction = {
			options: { getString: getStringMock },
			user: { id: 'user-789' },
			member: { user: { id: 'user-789' } },
			guild: {
				voiceStates: {
					cache: new Map([
						[
							'user-789',
							{
								channel: {
									id: 'voice-channel-999',
									name: 'Music',
									guild: {
										id: 'guild-111',
										voiceAdapterCreator: adapterCreator,
									},
								},
							},
						],
					]),
				},
			},
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(voice.joinVoiceChannel.mock.callCount(), 1);
		assert.deepEqual(voice.joinVoiceChannel.mock.calls[0]?.arguments, [
			{
				channelId: 'voice-channel-999',
				guildId: 'guild-111',
				adapterCreator,
			},
		]);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			'Joined Music to play https://example.com/song.mp3.',
		]);
	});

	it('displays an ephemeral error and does not join when the user is not in a voice channel', async () => {
		const replyMock = mock.fn(async () => ({}));
		const getStringMock = mock.fn(() => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

		const interaction = {
			options: { getString: getStringMock },
			member: {
				voice: {
					channel: null,
				},
			},
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			},
		]);
	});

	it('displays an ephemeral error when invoked outside a guild', async () => {
		const replyMock = mock.fn(async () => ({}));
		const getStringMock = mock.fn(() => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

		const interaction = {
			options: { getString: getStringMock },
			user: { id: 'user-1' },
			member: null,
			guild: null,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			},
		]);
	});
});
