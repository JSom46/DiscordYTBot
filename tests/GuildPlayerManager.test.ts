import { clearVirtualModules, registerVirtualModule } from './setup.ts';
import assert from 'node:assert/strict';
import { after, afterEach, describe, it, mock } from 'node:test';

registerVirtualModule(
	'@discordjs/voice',
	`import { EventEmitter } from 'node:events';
	import { mock } from 'node:test';

	export const AudioPlayerStatus = {
		Idle: 'idle',
		Buffering: 'buffering',
		Playing: 'playing',
		AutoPaused: 'autopaused',
		Paused: 'paused',
	};

	export const VoiceConnectionStatus = {
		Signalling: 'signalling',
		Connecting: 'connecting',
		Ready: 'ready',
		Disconnected: 'disconnected',
		Destroyed: 'destroyed',
	};

	export const mockPlayers = [];

	function makePlayer() {
		return Object.assign(new EventEmitter(), {
			play: mock.fn(),
			stop: mock.fn(),
		});
	}

	export const createAudioPlayer = mock.fn(() => {
		const player = makePlayer();
		mockPlayers.push(player);
		return player;
	});`
);

interface MockPlayer {
	play: ReturnType<typeof mock.fn>;
	stop: ReturnType<typeof mock.fn>;
	emit: (event: string, ...args: unknown[]) => boolean;
	listenerCount: (event: string) => number;
}

interface MockConnection {
	state: { status: string };
	emit: (event: string, ...args: unknown[]) => boolean;
	listenerCount: (event: string) => number;
	destroy: ReturnType<typeof mock.fn>;
}

const voice = (await import('@discordjs/voice')) as unknown as {
	AudioPlayerStatus: { Idle: string };
	VoiceConnectionStatus: { Destroyed: string };
	mockPlayers: MockPlayer[];
	createAudioPlayer: ReturnType<typeof mock.fn>;
};

const { GuildPlayerManager } = await import('../src/commands/play/GuildPlayerManager.js');

function makeConnection(): MockConnection {
	const conn = {
		state: { status: voice.VoiceConnectionStatus.Destroyed },
		emit: (() => true) as MockConnection['emit'],
		listenerCount: (() => 0) as MockConnection['listenerCount'],
		destroy: mock.fn(),
		on: (event: string, listener: (...args: unknown[]) => void) => {
			// minimal EventEmitter-compatible stub
			const listeners: Map<string, ((...args: unknown[]) => void)[]> = (conn as unknown as Record<string, unknown>)._listeners as Map<string, ((...args: unknown[]) => void)[]> ?? new Map();
			(conn as unknown as Record<string, unknown>)._listeners = listeners;
			if (!listeners.has(event)) listeners.set(event, []);
			listeners.get(event)!.push(listener);
		},
	};
	conn.emit = (event: string, ...args: unknown[]): boolean => {
		const listeners: Map<string, ((...args: unknown[]) => void)[]> = (conn as unknown as Record<string, unknown>)._listeners as Map<string, ((...args: unknown[]) => void)[]>;
		listeners?.get(event)?.forEach(l => l(...args));
		return true;
	};
	conn.listenerCount = (event: string): number => {
		const listeners: Map<string, ((...args: unknown[]) => void)[]> = (conn as unknown as Record<string, unknown>)._listeners as Map<string, ((...args: unknown[]) => void)[]>;
		return listeners?.get(event)?.length ?? 0;
	};
	return conn;
}

describe('GuildPlayerManager', () => {
	afterEach(() => {
		voice.createAudioPlayer.mock.resetCalls();
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('creates a new AudioPlayer for an unseen guild', () => {
		const manager = new GuildPlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;

		const player = manager.getOrCreatePlayer('guild-new', 'channel-new', conn);

		assert.equal(voice.createAudioPlayer.mock.callCount(), 1);
		assert.ok(player);
	});

	it('returns the same AudioPlayer on subsequent calls for the same guild', () => {
		const manager = new GuildPlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;

		const first = manager.getOrCreatePlayer('guild-reuse', 'channel-reuse', conn);
		const second = manager.getOrCreatePlayer('guild-reuse', 'channel-reuse', conn);

		assert.equal(voice.createAudioPlayer.mock.callCount(), 1);
		assert.equal(first, second);
	});

	it('creates separate AudioPlayers per channel in the same guild and stops all on destroy', () => {
		const manager = new GuildPlayerManager();
		const conn = makeConnection();
		const vcConn = conn as unknown as import('@discordjs/voice').VoiceConnection;

		manager.trackConnection('guild-multi', 'channel-a', vcConn);
		const playerA = manager.getOrCreatePlayer('guild-multi', 'channel-a', vcConn) as unknown as MockPlayer;
		const playerB = manager.getOrCreatePlayer('guild-multi', 'channel-b', vcConn) as unknown as MockPlayer;

		assert.equal(voice.createAudioPlayer.mock.callCount(), 2);
		assert.notEqual(playerA, playerB);

		conn.state = { status: voice.VoiceConnectionStatus.Destroyed };
		conn.emit(voice.VoiceConnectionStatus.Destroyed);

		assert.equal(playerA.stop.mock.callCount(), 1);
		assert.equal(playerB.stop.mock.callCount(), 1);
	});

	it('attaches exactly one error listener to a new player', () => {
		const manager = new GuildPlayerManager();
		const conn = makeConnection() as unknown as import('@discordjs/voice').VoiceConnection;
		const player = manager.getOrCreatePlayer('guild-err-listener', 'channel-err-listener', conn) as unknown as MockPlayer;

		assert.equal(player.listenerCount('error'), 1);
	});

	it('attaches exactly one error and one Destroyed listener to a tracked connection', () => {
		const manager = new GuildPlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-track', 'channel-track', conn as unknown as import('@discordjs/voice').VoiceConnection);

		assert.equal(conn.listenerCount('error'), 1);
		assert.equal(conn.listenerCount(voice.VoiceConnectionStatus.Destroyed), 1);
	});

	it('does not attach duplicate listeners when trackConnection is called twice with the same connection', () => {
		const manager = new GuildPlayerManager();
		const conn = makeConnection();
		const vcConn = conn as unknown as import('@discordjs/voice').VoiceConnection;

		manager.trackConnection('guild-dedup', 'channel-dedup', vcConn);
		manager.trackConnection('guild-dedup', 'channel-dedup', vcConn);

		assert.equal(conn.listenerCount('error'), 1);
		assert.equal(conn.listenerCount(voice.VoiceConnectionStatus.Destroyed), 1);
	});

	it('stops the player and removes it when the connection is destroyed', () => {
		const manager = new GuildPlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-destroy', 'channel-destroy', conn as unknown as import('@discordjs/voice').VoiceConnection);
		const player = manager.getOrCreatePlayer('guild-destroy', 'channel-destroy', conn as unknown as import('@discordjs/voice').VoiceConnection) as unknown as MockPlayer;

		conn.state = { status: voice.VoiceConnectionStatus.Destroyed };
		conn.emit(voice.VoiceConnectionStatus.Destroyed);

		assert.equal(player.stop.mock.callCount(), 1);
		assert.deepEqual(player.stop.mock.calls[0]?.arguments, [true]);

		// A new player should be created after destruction
		const newPlayer = manager.getOrCreatePlayer('guild-destroy', 'channel-destroy', conn as unknown as import('@discordjs/voice').VoiceConnection);
		assert.notEqual(newPlayer, player as unknown as typeof newPlayer);
		assert.equal(voice.createAudioPlayer.mock.callCount(), 2);
	});

	it('schedules idle disconnect when the player emits Idle, and fires after 5 minutes', () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const manager = new GuildPlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-idle', 'channel-idle', conn as unknown as import('@discordjs/voice').VoiceConnection);
		const player = manager.getOrCreatePlayer('guild-idle', 'channel-idle', conn as unknown as import('@discordjs/voice').VoiceConnection) as unknown as MockPlayer;

		player.emit(voice.AudioPlayerStatus.Idle);

		assert.equal(conn.destroy.mock.callCount(), 0, 'not destroyed yet');
		mock.timers.tick(5 * 60 * 1000);
		assert.equal(conn.destroy.mock.callCount(), 1, 'destroyed after 5-minute idle timeout');

		mock.timers.reset();
	});

	it('cancelIdleTimer prevents the idle disconnect from firing', () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const manager = new GuildPlayerManager();
		const conn = makeConnection();
		manager.trackConnection('guild-cancel', 'channel-cancel', conn as unknown as import('@discordjs/voice').VoiceConnection);
		const player = manager.getOrCreatePlayer('guild-cancel', 'channel-cancel', conn as unknown as import('@discordjs/voice').VoiceConnection) as unknown as MockPlayer;

		player.emit(voice.AudioPlayerStatus.Idle);
		manager.cancelIdleTimer('guild-cancel', 'channel-cancel');

		mock.timers.tick(5 * 60 * 1000);
		assert.equal(conn.destroy.mock.callCount(), 0, 'not destroyed: timer was cancelled');

		mock.timers.reset();
	});

	it('only stops and removes the destroyed connection channel when multiple connections exist in a guild', () => {
		const manager = new GuildPlayerManager();
		const connA = makeConnection();
		const connB = makeConnection();
		const vcConnA = connA as unknown as import('@discordjs/voice').VoiceConnection;
		const vcConnB = connB as unknown as import('@discordjs/voice').VoiceConnection;

		manager.trackConnection('guild-isolated', 'channel-a', vcConnA);
		manager.trackConnection('guild-isolated', 'channel-b', vcConnB);

		const playerA = manager.getOrCreatePlayer('guild-isolated', 'channel-a', vcConnA) as unknown as MockPlayer;
		const playerB = manager.getOrCreatePlayer('guild-isolated', 'channel-b', vcConnB) as unknown as MockPlayer;

		connA.state = { status: voice.VoiceConnectionStatus.Destroyed };
		connA.emit(voice.VoiceConnectionStatus.Destroyed);

		assert.equal(playerA.stop.mock.callCount(), 1);
		assert.equal(playerB.stop.mock.callCount(), 0);

		const reusedPlayerB = manager.getOrCreatePlayer('guild-isolated', 'channel-b', vcConnB) as unknown as MockPlayer;
		assert.equal(reusedPlayerB, playerB);

		const recreatedPlayerA = manager.getOrCreatePlayer('guild-isolated', 'channel-a', vcConnA) as unknown as MockPlayer;
		assert.notEqual(recreatedPlayerA, playerA);
	});

	it('tracks idle timers independently per channel within the same guild', () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const manager = new GuildPlayerManager();
		const connA = makeConnection();
		const connB = makeConnection();
		const vcConnA = connA as unknown as import('@discordjs/voice').VoiceConnection;
		const vcConnB = connB as unknown as import('@discordjs/voice').VoiceConnection;

		manager.trackConnection('guild-timers', 'channel-a', vcConnA);
		manager.trackConnection('guild-timers', 'channel-b', vcConnB);

		const playerA = manager.getOrCreatePlayer('guild-timers', 'channel-a', vcConnA) as unknown as MockPlayer;
		const playerB = manager.getOrCreatePlayer('guild-timers', 'channel-b', vcConnB) as unknown as MockPlayer;

		playerA.emit(voice.AudioPlayerStatus.Idle);
		playerB.emit(voice.AudioPlayerStatus.Idle);

		// Cancelling channel-b must not cancel channel-a's timer
		manager.cancelIdleTimer('guild-timers', 'channel-b');

		mock.timers.tick(5 * 60 * 1000);
		assert.equal(connA.destroy.mock.callCount(), 1, 'channel-a connection destroyed after idle timeout');
		assert.equal(connB.destroy.mock.callCount(), 0, 'channel-b connection not destroyed after timer cancellation');

		mock.timers.reset();
	});
});
