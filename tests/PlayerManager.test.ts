import { clearVirtualModules } from './setup.ts';
import { voice, type MockPlayer } from './mocks/voice.ts';
import assert from 'node:assert/strict';
import { after, afterEach, describe, it, mock } from 'node:test';

const { PlayerManager } = await import('../src/utils/PlayerManager.js');

interface StubConnection {
	state: { status: string };
	emit: (event: string, ...args: unknown[]) => boolean;
	listenerCount: (event: string) => number;
	destroy: ReturnType<typeof mock.fn>;
}

function makeConnection(): StubConnection {
	const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
	return {
		state: { status: voice.VoiceConnectionStatus.Destroyed },
		destroy: mock.fn(),
		on(event: string, listener: (...args: unknown[]) => void) {
			if (!listeners.has(event)) listeners.set(event, []);
			listeners.get(event)!.push(listener);
		},
		emit(event: string, ...args: unknown[]): boolean {
			listeners.get(event)?.forEach(l => l(...args));
			return true;
		},
		listenerCount(event: string): number {
			return listeners.get(event)?.length ?? 0;
		},
	} as unknown as StubConnection;
}

describe('PlayerManager', () => {
	afterEach(() => {
		voice.createAudioPlayer.mock.resetCalls();
		mock.timers.reset();
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('creates a new AudioPlayer for an unseen guild', () => {
		const manager = new PlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;

		const player = manager.getOrCreatePlayer('guild-new', conn);

		assert.equal(voice.createAudioPlayer.mock.callCount(), 1);
		assert.ok(player);
	});

	it('returns the same AudioPlayer on subsequent calls for the same guild', () => {
		const manager = new PlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;

		const first = manager.getOrCreatePlayer('guild-reuse', conn);
		const second = manager.getOrCreatePlayer('guild-reuse', conn);

		assert.equal(voice.createAudioPlayer.mock.callCount(), 1);
		assert.equal(first, second);
	});

	it('attaches exactly one error listener to a new player', () => {
		const manager = new PlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;
		const player = manager.getOrCreatePlayer('guild-err-listener', conn) as unknown as MockPlayer;

		assert.equal(player.listenerCount('error'), 1);
	});

	it('attaches exactly one error and one Destroyed listener to a tracked connection', () => {
		const manager = new PlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-track', conn as unknown as import('@discordjs/voice').VoiceConnection);

		assert.equal(conn.listenerCount('error'), 1);
		assert.equal(conn.listenerCount(voice.VoiceConnectionStatus.Destroyed), 1);
	});

	it('does not attach duplicate listeners when trackConnection is called twice with the same connection', () => {
		const manager = new PlayerManager();
		const conn = makeConnection();
		const vcConn = conn as unknown as import('@discordjs/voice').VoiceConnection;

		manager.trackConnection('guild-dedup', vcConn);
		manager.trackConnection('guild-dedup', vcConn);

		assert.equal(conn.listenerCount('error'), 1);
		assert.equal(conn.listenerCount(voice.VoiceConnectionStatus.Destroyed), 1);
	});

	it('stops the player and removes it when the connection is destroyed', () => {
		const manager = new PlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-destroy', conn as unknown as import('@discordjs/voice').VoiceConnection);
		const player = manager.getOrCreatePlayer('guild-destroy', conn as unknown as import('@discordjs/voice').VoiceConnection) as unknown as MockPlayer;

		conn.state = { status: voice.VoiceConnectionStatus.Destroyed };
		conn.emit(voice.VoiceConnectionStatus.Destroyed);

		assert.equal(player.stop.mock.callCount(), 1);
		assert.deepEqual(player.stop.mock.calls[0]?.arguments, [true]);

		// A new player should be created after destruction
		const newPlayer = manager.getOrCreatePlayer('guild-destroy', conn as unknown as import('@discordjs/voice').VoiceConnection);
		assert.notEqual(newPlayer, player as unknown as typeof newPlayer);
		assert.equal(voice.createAudioPlayer.mock.callCount(), 2);
	});

	it('schedules idle disconnect when the player emits Idle, and fires after 5 minutes', () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const manager = new PlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-idle', conn as unknown as import('@discordjs/voice').VoiceConnection);
		const player = manager.getOrCreatePlayer('guild-idle', conn as unknown as import('@discordjs/voice').VoiceConnection) as unknown as MockPlayer;

		player.emit(voice.AudioPlayerStatus.Idle);

		assert.equal(conn.destroy.mock.callCount(), 0, 'not destroyed yet');
		mock.timers.tick(5 * 60 * 1000);
		assert.equal(conn.destroy.mock.callCount(), 1, 'destroyed after 5-minute idle timeout');

		mock.timers.reset();
	});

	it('cancelIdleTimer prevents the idle disconnect from firing', () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const manager = new PlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-cancel', conn as unknown as import('@discordjs/voice').VoiceConnection);
		const player = manager.getOrCreatePlayer('guild-cancel', conn as unknown as import('@discordjs/voice').VoiceConnection) as unknown as MockPlayer;

		player.emit(voice.AudioPlayerStatus.Idle);
		manager.cancelIdleTimer('guild-cancel');

		mock.timers.tick(5 * 60 * 1000);
		assert.equal(conn.destroy.mock.callCount(), 0, 'not destroyed: timer was cancelled');

		mock.timers.reset();
	});

	it('tracks idle timers independently per guild', () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const manager = new PlayerManager();
		const connA = makeConnection();
		const connB = makeConnection();
		const vcConnA = connA as unknown as import('@discordjs/voice').VoiceConnection;
		const vcConnB = connB as unknown as import('@discordjs/voice').VoiceConnection;

		manager.trackConnection('guild-a', vcConnA);
		manager.trackConnection('guild-b', vcConnB);

		const playerA = manager.getOrCreatePlayer('guild-a', vcConnA) as unknown as MockPlayer;
		const playerB = manager.getOrCreatePlayer('guild-b', vcConnB) as unknown as MockPlayer;

		playerA.emit(voice.AudioPlayerStatus.Idle);
		playerB.emit(voice.AudioPlayerStatus.Idle);

		// Cancelling guild-b must not cancel guild-a's timer
		manager.cancelIdleTimer('guild-b');

		mock.timers.tick(5 * 60 * 1000);
		assert.equal(connA.destroy.mock.callCount(), 1, 'guild-a connection destroyed after idle timeout');
		assert.equal(connB.destroy.mock.callCount(), 0, 'guild-b connection not destroyed after timer cancellation');

		mock.timers.reset();
	});

	it('removePlayer stops the player, clears its idle timer, and leaves other guilds intact', () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const manager = new PlayerManager();
		const connA = makeConnection();
		const connB = makeConnection();
		const vcConnA = connA as unknown as import('@discordjs/voice').VoiceConnection;
		const vcConnB = connB as unknown as import('@discordjs/voice').VoiceConnection;

		const playerA = manager.getOrCreatePlayer('guild-remove-a', vcConnA) as unknown as MockPlayer;
		const playerB = manager.getOrCreatePlayer('guild-remove-b', vcConnB) as unknown as MockPlayer;
		assert.equal(manager.hasPlayer('guild-remove-a'), true);
		assert.equal(manager.hasPlayer('guild-remove-b'), true);

		playerA.emit(voice.AudioPlayerStatus.Idle);
		manager.removePlayer('guild-remove-a');

		assert.equal(playerA.stop.mock.callCount(), 1);
		assert.deepEqual(playerA.stop.mock.calls[0]?.arguments, [true]);
		assert.equal(manager.hasPlayer('guild-remove-a'), false);
		assert.equal(manager.hasPlayer('guild-remove-b'), true);
		assert.equal(playerB.stop.mock.callCount(), 0);

		mock.timers.tick(5 * 60 * 1000);
		assert.equal(connA.destroy.mock.callCount(), 0, 'idle timer was cleared by removePlayer');

		mock.timers.reset();
	});

	it('enqueues songs to the end, starts playing immediately when idle, and advances on Idle', async () => {
		const manager = new PlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;
		const player = manager.getOrCreatePlayer('guild-queue', conn) as unknown as MockPlayer;

		const res1 = { id: 'res-1' } as unknown as import('@discordjs/voice').AudioResource;
		const res2 = { id: 'res-2' } as unknown as import('@discordjs/voice').AudioResource;
		const res3 = { id: 'res-3' } as unknown as import('@discordjs/voice').AudioResource;

		const r1 = await manager.enqueue('guild-queue', conn, {
			title: 'Song 1',
			url: 'https://youtube.com/watch?v=1',
			createResource: async () => res1,
		});
		assert.deepEqual(r1, { position: 1, startedPlaying: true });
		assert.equal(manager.isPlaying('guild-queue'), true);
		assert.equal(player.play.mock.callCount(), 1);
		assert.equal(player.play.mock.calls[0]?.arguments[0], res1);

		const r2 = await manager.enqueue('guild-queue', conn, {
			title: 'Song 2',
			url: 'https://youtube.com/watch?v=2',
			createResource: async () => res2,
		});
		const r3 = await manager.enqueue('guild-queue', conn, {
			title: 'Song 3',
			url: 'https://youtube.com/watch?v=3',
			createResource: async () => res3,
		});

		assert.deepEqual(r2, { position: 2, startedPlaying: false });
		assert.deepEqual(r3, { position: 3, startedPlaying: false });
		assert.equal(player.play.mock.callCount(), 1);
		assert.deepEqual(manager.getQueue('guild-queue').map(i => i.title), ['Song 1', 'Song 2', 'Song 3']);

		// Song 1 finishes -> removed from queue, Song 2 plays
		player.emit(voice.AudioPlayerStatus.Idle);
		await new Promise(resolve => setImmediate(resolve));

		assert.equal(player.play.mock.callCount(), 2);
		assert.equal(player.play.mock.calls[1]?.arguments[0], res2);
		assert.deepEqual(manager.getQueue('guild-queue').map(i => i.title), ['Song 2', 'Song 3']);

		// Song 2 finishes -> removed from queue, Song 3 plays
		player.emit(voice.AudioPlayerStatus.Idle);
		await new Promise(resolve => setImmediate(resolve));

		assert.equal(player.play.mock.callCount(), 3);
		assert.equal(player.play.mock.calls[2]?.arguments[0], res3);
		assert.deepEqual(manager.getQueue('guild-queue').map(i => i.title), ['Song 3']);

		// Song 3 finishes -> removed from queue, queue is empty
		player.emit(voice.AudioPlayerStatus.Idle);
		assert.equal(manager.isPlaying('guild-queue'), false);
		assert.deepEqual(manager.getQueue('guild-queue'), []);
	});

	it('skips the current song, removes it from queue, and plays the next song without double-skipping on synchronous Idle', async () => {
		const manager = new PlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;
		const player = manager.getOrCreatePlayer('guild-skip', conn) as unknown as MockPlayer;

		// Simulate real @discordjs/voice behavior where stop(true) emits Idle synchronously
		player.stop = mock.fn(() => {
			player.emit(voice.AudioPlayerStatus.Idle);
		});

		const res1 = { id: 'res-1' } as unknown as import('@discordjs/voice').AudioResource;
		const res2 = { id: 'res-2' } as unknown as import('@discordjs/voice').AudioResource;
		const res3 = { id: 'res-3' } as unknown as import('@discordjs/voice').AudioResource;

		await manager.enqueue('guild-skip', conn, { title: 'Song 1', url: 'u1', createResource: async () => res1 });
		await manager.enqueue('guild-skip', conn, { title: 'Song 2', url: 'u2', createResource: async () => res2 });
		await manager.enqueue('guild-skip', conn, { title: 'Song 3', url: 'u3', createResource: async () => res3 });

		const skipResult = await manager.skip('guild-skip');
		assert.equal(skipResult?.skipped.title, 'Song 1');
		assert.equal(skipResult?.current?.title, 'Song 2');
		assert.equal(player.stop.mock.callCount(), 1);
		assert.deepEqual(player.stop.mock.calls[0]?.arguments, [true]);
		assert.equal(player.play.mock.callCount(), 2);
		assert.equal(player.play.mock.calls[1]?.arguments[0], res2);
		assert.deepEqual(manager.getQueue('guild-skip').map(i => i.title), ['Song 2', 'Song 3']);

		// Skip Song 2 -> Song 3 plays
		const skipResult2 = await manager.skip('guild-skip');
		assert.equal(skipResult2?.skipped.title, 'Song 2');
		assert.equal(skipResult2?.current?.title, 'Song 3');
		assert.deepEqual(manager.getQueue('guild-skip').map(i => i.title), ['Song 3']);

		// Skip Song 3 -> queue becomes empty
		const skipResult3 = await manager.skip('guild-skip');
		assert.equal(skipResult3?.skipped.title, 'Song 3');
		assert.equal(skipResult3?.current, undefined);
		assert.equal(manager.isPlaying('guild-skip'), false);
		assert.deepEqual(manager.getQueue('guild-skip'), []);
	});

	it('skips broken queued tracks and continues to the next valid track', async () => {
		const errorMock = mock.method(console, 'error', () => {});
		const manager = new PlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;
		const player = manager.getOrCreatePlayer('guild-err-next', conn) as unknown as MockPlayer;

		const res1 = { id: 'res-1' } as unknown as import('@discordjs/voice').AudioResource;
		const res3 = { id: 'res-3' } as unknown as import('@discordjs/voice').AudioResource;

		await manager.enqueue('guild-err-next', conn, { title: 'Song 1', url: 'u1', createResource: async () => res1 });
		await manager.enqueue('guild-err-next', conn, {
			title: 'Broken Song 2',
			url: 'u2',
			createResource: async () => {
				throw new Error('Stream unavailable');
			},
		});
		await manager.enqueue('guild-err-next', conn, { title: 'Song 3', url: 'u3', createResource: async () => res3 });

		const skipResult = await manager.skip('guild-err-next');
		assert.equal(skipResult?.skipped.title, 'Song 1');
		assert.equal(skipResult?.current?.title, 'Song 3');
		assert.equal(player.play.mock.callCount(), 2);
		assert.equal(player.play.mock.calls[1]?.arguments[0], res3);
		assert.deepEqual(manager.getQueue('guild-err-next').map(i => i.title), ['Song 3']);
		assert.equal(errorMock.mock.callCount(), 1);
		assert.match(String(errorMock.mock.calls[0]?.arguments[0]), /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[ERROR\]$/);
		assert.equal(errorMock.mock.calls[0]?.arguments[1], 'Failed to play queued track "Broken Song 2" (guild guild-err-next):');
		assert.equal((errorMock.mock.calls[0]?.arguments[2] as Error)?.message, 'Stream unavailable');
	});

	it('logs audio player and voice connection errors with timestamps', () => {
		const errorMock = mock.method(console, 'error', () => {});
		const manager = new PlayerManager();
		const conn = makeConnection();
		const vcConn = conn as unknown as import('@discordjs/voice').VoiceConnection;

		manager.trackConnection('guild-log-err', vcConn);
		const player = manager.getOrCreatePlayer('guild-log-err', vcConn) as unknown as MockPlayer;

		const playerErr = new Error('Decoder crashed');
		const connErr = new Error('Socket closed');
		player.emit('error', playerErr);
		conn.emit('error', connErr);

		assert.equal(errorMock.mock.callCount(), 2);
		assert.match(String(errorMock.mock.calls[0]?.arguments[0]), /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[ERROR\]$/);
		assert.deepEqual(errorMock.mock.calls[0]?.arguments.slice(1), [
			'Audio player error (guild guild-log-err):',
			playerErr,
		]);
		assert.match(String(errorMock.mock.calls[1]?.arguments[0]), /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[ERROR\]$/);
		assert.deepEqual(errorMock.mock.calls[1]?.arguments.slice(1), [
			'Voice connection error (guild guild-log-err):',
			connErr,
		]);
	});
});
