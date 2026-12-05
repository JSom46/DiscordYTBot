import { registerVirtualModule } from '../setup.ts';
import type { mock } from 'node:test';

registerVirtualModule(
	'@discordjs/voice',
	`import { EventEmitter } from 'node:events';
	import { mock } from 'node:test';

	export const StreamType = {
		WebmOpus: 'webm/opus',
		OggOpus: 'ogg/opus',
		Arbitrary: 'arbitrary',
	};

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
	export const mockConnections = new Map();

	function makePlayer() {
		return Object.assign(new EventEmitter(), {
			play: mock.fn(),
			stop: mock.fn(),
		});
	}

	function makeConnection(channelId, guildId) {
		const conn = Object.assign(new EventEmitter(), {
			joinConfig: { channelId, guildId, group: 'default', selfDeaf: false, selfMute: false },
			state: { status: VoiceConnectionStatus.Ready, subscription: undefined },
			subscribe: mock.fn((player) => {
				const subscription = { player, connection: conn };
				conn.state = { ...conn.state, subscription };
				return subscription;
			}),
			destroy: mock.fn(() => {
				conn.state = { status: VoiceConnectionStatus.Destroyed };
				conn.emit(VoiceConnectionStatus.Destroyed);
				mockConnections.delete(guildId);
			}),
		});
		return conn;
	}

	export const createAudioPlayer = mock.fn(() => {
		const player = makePlayer();
		mockPlayers.push(player);
		return player;
	});
	export const createAudioResource = mock.fn((stream, options) => ({ stream, options }));
	export const demuxProbe = mock.fn(async (stream) => ({ stream, type: StreamType.WebmOpus }));
	export const joinVoiceChannel = mock.fn(({ channelId, guildId }) => {
		let conn = mockConnections.get(guildId);
		if (!conn || conn.state.status === VoiceConnectionStatus.Destroyed) {
			conn = makeConnection(channelId, guildId);
			mockConnections.set(guildId, conn);
		} else {
			conn.joinConfig = { ...conn.joinConfig, channelId };
		}
		return conn;
	});
	export const getVoiceConnection = mock.fn((guildId) => mockConnections.get(guildId));`
);

export interface MockPlayer {
	play: ReturnType<typeof mock.fn>;
	stop: ReturnType<typeof mock.fn>;
	emit: (event: string, ...args: unknown[]) => boolean;
	listenerCount: (event: string) => number;
}

export interface MockConnection {
	joinConfig: { channelId: string | null; guildId: string };
	state: { status: string; subscription?: { player: MockPlayer } };
	subscribe: ReturnType<typeof mock.fn>;
	destroy: ReturnType<typeof mock.fn>;
	emit: (event: string, ...args: unknown[]) => boolean;
	listenerCount: (event: string) => number;
}

export const voice = (await import('@discordjs/voice')) as unknown as {
	StreamType: { WebmOpus: string; OggOpus: string; Arbitrary: string };
	AudioPlayerStatus: { Idle: string };
	VoiceConnectionStatus: { Ready: string; Destroyed: string };
	mockPlayers: MockPlayer[];
	mockConnections: Map<string, MockConnection>;
	createAudioPlayer: ReturnType<typeof mock.fn>;
	createAudioResource: ReturnType<typeof mock.fn>;
	demuxProbe: ReturnType<typeof mock.fn>;
	joinVoiceChannel: ReturnType<typeof mock.fn>;
	getVoiceConnection: ReturnType<typeof mock.fn>;
};
