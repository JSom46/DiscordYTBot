import { clearVirtualModules } from './setup.ts';
import { voice, type MockPlayer } from './mocks/voice.ts';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, afterEach, describe, it, mock } from 'node:test';
import { Ytdl, type VideoFormat, type VideoInfo } from '@distube/ytdl-core';
import type { ChatInputCommandInteraction } from 'discord.js';

const { playerManager } = await import('../src/utils/PlayerManager.js');
const { default: leaveCommand } = await import('../src/commands/leave/leave.js');
const { default: playCommand } = await import('../src/commands/play/play.js');

describe('leave command', () => {
	afterEach(() => {
		voice.mockConnections.clear();
		voice.createAudioPlayer.mock.resetCalls();
		voice.getVoiceConnection.mock.resetCalls();
		mock.timers.reset();
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('has correct slash command name and description', () => {
		assert.equal(leaveCommand.data.name, 'leave');
		assert.equal(leaveCommand.data.description, 'Leaves the current voice channel.');
	});

	it('replies with an ephemeral error when invoked outside a guild', async () => {
		const replyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId: null,
			guild: null,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await leaveCommand.execute(interaction);

		assert.equal(voice.getVoiceConnection.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'I am not in a voice channel.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral error when the bot is not in a voice channel', async () => {
		const replyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId: 'guild-not-connected',
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await leaveCommand.execute(interaction);

		assert.equal(voice.getVoiceConnection.mock.callCount(), 1);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'I am not in a voice channel.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral error when the guild voice connection is already destroyed', async () => {
		const destroyMock = mock.fn();
		voice.mockConnections.set('guild-destroyed', {
			joinConfig: { channelId: 'vc-1', guildId: 'guild-destroyed' },
			state: { status: voice.VoiceConnectionStatus.Destroyed },
			subscribe: mock.fn(),
			destroy: destroyMock,
			emit: () => true,
			listenerCount: () => 0,
		});

		const replyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId: 'guild-destroyed',
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await leaveCommand.execute(interaction);

		assert.equal(destroyMock.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'I am not in a voice channel.',
				ephemeral: true,
			},
		]);
	});

	it('destroys the voice connection and removes the associated player', async () => {
		const destroyMock = mock.fn();
		const mockConn = {
			joinConfig: { channelId: 'vc-leave', guildId: 'guild-leave' },
			state: { status: voice.VoiceConnectionStatus.Ready },
			subscribe: mock.fn(),
			destroy: destroyMock,
			emit: () => true,
			listenerCount: () => 0,
			on: () => {},
		};
		voice.mockConnections.set('guild-leave', mockConn);

		const player = playerManager.getOrCreatePlayer(
			'guild-leave',
			mockConn as unknown as import('@discordjs/voice').VoiceConnection
		) as unknown as MockPlayer;
		assert.equal(playerManager.hasPlayer('guild-leave'), true);

		const replyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId: 'guild-leave',
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await leaveCommand.execute(interaction);

		assert.equal(player.stop.mock.callCount(), 1);
		assert.deepEqual(player.stop.mock.calls[0]?.arguments, [true]);
		assert.equal(playerManager.hasPlayer('guild-leave'), false);
		assert.equal(destroyMock.mock.callCount(), 1);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, ['Left the voice channel.']);
	});

	it('leaves the channel and removes the player created by /play', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const format = {
			itag: 251,
			mimeType: 'audio/webm; codecs="opus"',
			container: 'webm',
			codecs: 'opus',
			audioCodec: 'opus',
			audioBitrate: 160,
			hasAudio: true,
			hasVideo: false,
			url: 'https://rr1---sn-example.googlevideo.com/videoplayback',
		} as unknown as VideoFormat;

		mock.method(Ytdl.prototype, 'getInfo', async () => ({
			videoDetails: { id: 'dQw4w9WgXcQ', title: 'Test Song' },
			formats: [format],
		} as unknown as VideoInfo));
		mock.method(Ytdl.prototype, 'download', () => Readable.from([Buffer.from('audio-data')]));

		const playInteraction = {
			options: {
				getString: mock.fn((name: string) =>
					name === 'url' ? 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' : null
				),
			},
			member: {
				voice: {
					channel: {
						id: 'vc-integration',
						name: 'Music',
						guild: { id: 'guild-integration', voiceAdapterCreator: adapterCreator },
					},
				},
			},
			deferReply: mock.fn(async () => ({})),
			editReply: mock.fn(async () => ({})),
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(playInteraction);

		assert.equal(playerManager.hasPlayer('guild-integration'), true);
		const conn = voice.mockConnections.get('guild-integration');
		assert.ok(conn);
		const player = conn.state.subscription?.player;
		assert.ok(player);

		const leaveReplyMock = mock.fn(async () => ({}));
		await leaveCommand.execute({
			guildId: 'guild-integration',
			reply: leaveReplyMock,
		} as unknown as ChatInputCommandInteraction);

		assert.equal(conn.destroy.mock.callCount(), 1);
		assert.equal(player.stop.mock.callCount(), 1);
		assert.equal(playerManager.hasPlayer('guild-integration'), false);
		assert.equal(voice.mockConnections.has('guild-integration'), false);
		assert.deepEqual(leaveReplyMock.mock.calls[0]?.arguments, ['Left the voice channel.']);

		// Playing again afterwards creates a fresh player
		await playCommand.execute(playInteraction);
		assert.equal(voice.createAudioPlayer.mock.callCount(), 2);
	});
});
