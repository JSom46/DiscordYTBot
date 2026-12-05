import {
	AudioPlayerStatus,
	createAudioPlayer,
	VoiceConnectionStatus,
	type AudioPlayer,
	type VoiceConnection,
} from '@discordjs/voice';

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

interface ChannelSession {
	player: AudioPlayer;
	idleTimer?: ReturnType<typeof setTimeout>;
}

export class GuildPlayerManager {
	private readonly sessions = new Map<string, ChannelSession>();
	private readonly trackedConnections = new WeakMap<VoiceConnection, Set<string>>();

	private getKey(guildId: string, channelId: string): string {
		return `g:${guildId};ch:${channelId}`;
	}

	private clearIdleTimer(guildId: string, channelId: string): void {
		const session = this.sessions.get(this.getKey(guildId, channelId));
		if (session?.idleTimer === undefined) {
			return;
		}

		clearTimeout(session.idleTimer);
		session.idleTimer = undefined;
	}

	private scheduleIdleDisconnect(guildId: string, channelId: string, connection: VoiceConnection): void {
		const session = this.sessions.get(this.getKey(guildId, channelId));
		if (!session) {
			return;
		}

		this.clearIdleTimer(guildId, channelId);

		const timer = setTimeout(() => {
			if (session.idleTimer === timer) {
				session.idleTimer = undefined;
			}
			connection.destroy();
		}, IDLE_TIMEOUT_MS);

		// Allow Node.js to exit even if the timer is still pending
		timer.unref?.();
		session.idleTimer = timer;
	}

	private cleanupChannel(guildId: string, channelId: string): void {
		const key = this.getKey(guildId, channelId);
		const session = this.sessions.get(key);
		if (!session) {
			return;
		}

		if (session.idleTimer !== undefined) {
			clearTimeout(session.idleTimer);
			session.idleTimer = undefined;
		}

		// Delete before stop() so a synchronous Idle event from stop() won't re-arm the timer.
		this.sessions.delete(key);
		session.player.stop(true);
	}

	getOrCreatePlayer(guildId: string, channelId: string, connection: VoiceConnection): AudioPlayer {
		const key = this.getKey(guildId, channelId);
		let session = this.sessions.get(key);

		if (!session) {
			const player = createAudioPlayer();

			player.on('error', error => {
				console.error('Audio player error:', error);
			});

			player.on(AudioPlayerStatus.Idle, () => {
				this.scheduleIdleDisconnect(guildId, channelId, connection);
			});

			session = { player };
			this.sessions.set(key, session);
		}

		this.trackedConnections.get(connection)?.add(channelId);

		return session.player;
	}

	trackConnection(guildId: string, channelId: string, connection: VoiceConnection): void {
		const existingChannels = this.trackedConnections.get(connection);
		if (existingChannels) {
			existingChannels.add(channelId);
			return;
		}

		const trackedChannels = new Set<string>([channelId]);
		this.trackedConnections.set(connection, trackedChannels);

		connection.on('error', error => {
			console.error('Voice connection error:', error);
		});

		connection.on(VoiceConnectionStatus.Destroyed, () => {
			for (const trackedChannelId of trackedChannels) {
				this.cleanupChannel(guildId, trackedChannelId);
			}
			trackedChannels.clear();
		});
	}

	/** Cancel any pending idle disconnect (call before starting a new track). */
	cancelIdleTimer(guildId: string, channelId: string): void {
		this.clearIdleTimer(guildId, channelId);
	}
}
