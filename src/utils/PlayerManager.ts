import {
	AudioPlayerStatus,
	createAudioPlayer,
	VoiceConnectionStatus,
	type AudioPlayer,
	type VoiceConnection,
} from '@discordjs/voice';

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

interface GuildSession {
	player: AudioPlayer;
	idleTimer?: ReturnType<typeof setTimeout>;
}

export class PlayerManager {
	private readonly sessions = new Map<string, GuildSession>();
	private readonly trackedConnections = new WeakSet<VoiceConnection>();

	private clearIdleTimer(guildId: string): void {
		const session = this.sessions.get(guildId);
		if (session?.idleTimer === undefined) {
			return;
		}

		clearTimeout(session.idleTimer);
		session.idleTimer = undefined;
	}

	private scheduleIdleDisconnect(guildId: string, connection: VoiceConnection): void {
		const session = this.sessions.get(guildId);
		if (!session) {
			return;
		}

		this.clearIdleTimer(guildId);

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

	private cleanupGuild(guildId: string): void {
		const session = this.sessions.get(guildId);
		if (!session) {
			return;
		}

		if (session.idleTimer !== undefined) {
			clearTimeout(session.idleTimer);
			session.idleTimer = undefined;
		}

		// Delete before stop() so a synchronous Idle event from stop() won't re-arm the timer.
		this.sessions.delete(guildId);
		session.player.stop(true);
	}

	getOrCreatePlayer(guildId: string, connection: VoiceConnection): AudioPlayer {
		let session = this.sessions.get(guildId);

		if (!session) {
			const player = createAudioPlayer();

			player.on('error', error => {
				console.error('Audio player error:', error);
			});

			player.on(AudioPlayerStatus.Idle, () => {
				this.scheduleIdleDisconnect(guildId, connection);
			});

			session = { player };
			this.sessions.set(guildId, session);
		}

		return session.player;
	}

	trackConnection(guildId: string, connection: VoiceConnection): void {
		if (this.trackedConnections.has(connection)) {
			return;
		}

		this.trackedConnections.add(connection);

		connection.on('error', error => {
			console.error('Voice connection error:', error);
		});

		connection.on(VoiceConnectionStatus.Destroyed, () => {
			this.cleanupGuild(guildId);
		});
	}

	/** Remove and stop a guild's player and clear its idle timer. */
	removePlayer(guildId: string): void {
		this.cleanupGuild(guildId);
	}

	hasPlayer(guildId: string): boolean {
		return this.sessions.has(guildId);
	}

	/** Cancel any pending idle disconnect (call before starting a new track). */
	cancelIdleTimer(guildId: string): void {
		this.clearIdleTimer(guildId);
	}
}

export const playerManager = new PlayerManager();
