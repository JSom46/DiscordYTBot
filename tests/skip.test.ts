import { clearVirtualModules } from './setup.ts';
import { voice, type MockPlayer } from './mocks/voice.ts';
import assert from 'node:assert/strict';
import { after, afterEach, describe, it, mock } from 'node:test';
import type { ChatInputCommandInteraction } from 'discord.js';

const { playerManager } = await import('../src/utils/PlayerManager.js');
const { default: skipCommand } = await import('../src/commands/skip/skip.js');

function makeMockConnection(guildId: string) {
	return voice.joinVoiceChannel({ channelId: `vc-${guildId}`, guildId });
}

describe('skip command', () => {
	const usedGuilds: string[] = [];

	afterEach(() => {
		for (const guildId of usedGuilds.splice(0)) {
			playerManager.removePlayer(guildId);
		}
		voice.mockConnections.clear();
		voice.createAudioPlayer.mock.resetCalls();
		mock.timers.reset();
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('has correct slash command name and description', () => {
		assert.equal(skipCommand.data.name, 'skip');
		assert.equal(
			skipCommand.data.description,
			'Skips the currently playing video and starts playing the next enqueued song.'
		);
	});

	it('replies with an ephemeral error when invoked outside a guild', async () => {
		const replyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId: null,
			guild: null,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await skipCommand.execute(interaction);

		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'Nothing is currently playing.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral error when nothing is currently playing', async () => {
		const replyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId: 'guild-skip-empty',
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await skipCommand.execute(interaction);

		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'Nothing is currently playing.',
				ephemeral: true,
			},
		]);
	});

	it('skips the currently playing song, removes it from queue, and starts playing the next song', async () => {
		const guildId = 'guild-skip-next';
		usedGuilds.push(guildId);

		const conn = makeMockConnection(guildId) as unknown as import('@discordjs/voice').VoiceConnection;
		const player = playerManager.getOrCreatePlayer(guildId, conn) as unknown as MockPlayer;

		const res1 = { id: 'res-1' } as unknown as import('@discordjs/voice').AudioResource;
		const res2 = { id: 'res-2' } as unknown as import('@discordjs/voice').AudioResource;

		await playerManager.enqueue(guildId, conn, {
			title: 'Song One',
			url: 'https://youtube.com/watch?v=1',
			createResource: async () => res1,
		});
		await playerManager.enqueue(guildId, conn, {
			title: 'Song Two',
			url: 'https://youtube.com/watch?v=2',
			createResource: async () => res2,
		});

		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId,
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await skipCommand.execute(interaction);

		assert.equal(deferReplyMock.mock.callCount(), 1);
		assert.equal(player.stop.mock.callCount(), 1);
		assert.deepEqual(player.stop.mock.calls[0]?.arguments, [true]);
		assert.equal(player.play.mock.callCount(), 2);
		assert.equal(player.play.mock.calls[1]?.arguments[0], res2);
		assert.deepEqual(
			playerManager.getQueue(guildId).map(item => item.title),
			['Song Two']
		);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Skipped **Song One**. Now playing **Song Two**.',
		]);
	});

	it('skips the last song, removes it from queue, and reports empty queue', async () => {
		const guildId = 'guild-skip-last';
		usedGuilds.push(guildId);

		const conn = makeMockConnection(guildId) as unknown as import('@discordjs/voice').VoiceConnection;
		const player = playerManager.getOrCreatePlayer(guildId, conn) as unknown as MockPlayer;
		const res1 = { id: 'res-1' } as unknown as import('@discordjs/voice').AudioResource;

		await playerManager.enqueue(guildId, conn, {
			title: 'Only Song',
			url: 'https://youtube.com/watch?v=1',
			createResource: async () => res1,
		});

		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));
		const interaction = {
			guildId,
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await skipCommand.execute(interaction);

		assert.equal(player.stop.mock.callCount(), 1);
		assert.equal(playerManager.isPlaying(guildId), false);
		assert.deepEqual(playerManager.getQueue(guildId), []);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Skipped **Only Song**. No more videos in the queue.',
		]);
	});
});
