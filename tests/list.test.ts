import { clearVirtualModules } from './setup.ts';
import { voice, type MockPlayer } from './mocks/voice.ts';
import assert from 'node:assert/strict';
import { after, afterEach, describe, it, mock } from 'node:test';
import type { ChatInputCommandInteraction } from 'discord.js';

const { playerManager } = await import('../src/utils/PlayerManager.js');
const { default: listCommand } = await import('../src/commands/list/list.js');

describe('list command', () => {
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
		assert.equal(listCommand.data.name, 'list');
		assert.equal(listCommand.data.description, 'Shows the list of enqueued videos.');
	});

	it('replies with empty queue message when invoked outside a guild or with no queued videos', async () => {
		const replyOutside = mock.fn(async () => ({}));
		await listCommand.execute({
			guildId: null,
			guild: null,
			reply: replyOutside,
		} as unknown as ChatInputCommandInteraction);

		assert.deepEqual(replyOutside.mock.calls[0]?.arguments, ['The queue is currently empty.']);

		const replyEmpty = mock.fn(async () => ({}));
		await listCommand.execute({
			guildId: 'guild-list-empty',
			reply: replyEmpty,
		} as unknown as ChatInputCommandInteraction);

		assert.deepEqual(replyEmpty.mock.calls[0]?.arguments, ['The queue is currently empty.']);
	});

	it('lists enqueued videos with numbering and marks the currently playing song', async () => {
		const guildId = 'guild-list-items';
		usedGuilds.push(guildId);

		const conn = voice.joinVoiceChannel({ channelId: 'vc-list', guildId }) as unknown as import('@discordjs/voice').VoiceConnection;
		const player = playerManager.getOrCreatePlayer(guildId, conn) as unknown as MockPlayer;

		const res1 = { id: 'res-1' } as unknown as import('@discordjs/voice').AudioResource;
		const res2 = { id: 'res-2' } as unknown as import('@discordjs/voice').AudioResource;
		const res3 = { id: 'res-3' } as unknown as import('@discordjs/voice').AudioResource;

		await playerManager.enqueue(guildId, conn, { title: 'Song Alpha', url: 'u1', createResource: async () => res1 });
		await playerManager.enqueue(guildId, conn, { title: 'Song Beta', url: 'u2', createResource: async () => res2 });
		await playerManager.enqueue(guildId, conn, { title: 'Song Gamma', url: 'u3', createResource: async () => res3 });

		const replyMock = mock.fn(async () => ({}));
		await listCommand.execute({
			guildId,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction);

		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			'1. **Song Alpha** (Now playing)\n2. **Song Beta**\n3. **Song Gamma**',
		]);

		// Finished song is removed from the queue
		player.emit(voice.AudioPlayerStatus.Idle);
		await new Promise(resolve => setImmediate(resolve));

		const replyAfterIdle = mock.fn(async () => ({}));
		await listCommand.execute({
			guildId,
			reply: replyAfterIdle,
		} as unknown as ChatInputCommandInteraction);

		assert.deepEqual(replyAfterIdle.mock.calls[0]?.arguments, [
			'1. **Song Beta** (Now playing)\n2. **Song Gamma**',
		]);

		// Skipped song is removed from the queue
		await playerManager.skip(guildId);

		const replyAfterSkip = mock.fn(async () => ({}));
		await listCommand.execute({
			guildId,
			reply: replyAfterSkip,
		} as unknown as ChatInputCommandInteraction);

		assert.deepEqual(replyAfterSkip.mock.calls[0]?.arguments, [
			'1. **Song Gamma** (Now playing)',
		]);
	});

	it('truncates long lists cleanly to stay under Discord message length limits', async () => {
		const guildId = 'guild-list-long';
		usedGuilds.push(guildId);

		const conn = voice.joinVoiceChannel({ channelId: 'vc-long', guildId }) as unknown as import('@discordjs/voice').VoiceConnection;
		const res = { id: 'res' } as unknown as import('@discordjs/voice').AudioResource;

		for (let i = 1; i <= 50; i++) {
			await playerManager.enqueue(guildId, conn, {
				title: `A Very Long Video Title Number ${i} That Takes Up Characters`,
				url: `https://youtube.com/watch?v=${i}`,
				createResource: async () => res,
			});
		}

		const replyMock = mock.fn(async (_msg: string) => ({}));
		await listCommand.execute({
			guildId,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction);

		const output = replyMock.mock.calls[0]?.arguments[0] as string;
		assert.ok(output.length <= 2000);
		assert.match(output, /\.\.\.and \d+ more\.$/);
	});
});
