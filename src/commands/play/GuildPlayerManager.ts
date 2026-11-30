import {
	AudioPlayerStatus,
	createAudioPlayer,
	VoiceConnectionStatus,
	type AudioPlayer,
	type VoiceConnection,
} from '@discordjs/voice';

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export class GuildPlayerManager {
	private readonly players = new Map<string, AudioPlayer>();
	private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly trackedConnections = new WeakSet<VoiceConnection>();

	private getKey(guildId: string, channelId: string){
		return `g:${guildId};ch:${channelId}`;
	}

	private clearIdleTimer(guildId: string, channelId: string): void {
		const timer = this.idleTimers.get(this.getKey(guildId, channelId));

		if (timer !== undefined) {
			clearTimeout(timer);
			this.idleTimers.delete(guildId);
		}
	}

	private scheduleIdleDisconnect(guildId: string, channelId: string, connection: VoiceConnection): void {
		this.clearIdleTimer(guildId, channelId);

		const timer = setTimeout(() => {
			this.idleTimers.delete(guildId);
			connection.destroy();
		}, IDLE_TIMEOUT_MS);

		// Allow Node.js to exit even if the timer is still pending
		timer.unref?.();
		this.idleTimers.set(guildId, timer);
	}

	getOrCreatePlayer(guildId: string, channelId: string, connection: VoiceConnection): AudioPlayer {	
		let player = this.players.get(this.getKey(guildId, channelId));

		if (!player) {
			player = createAudioPlayer();

			player.on('error', error => {
				console.error('Audio player error:', error);
			});

			player.on(AudioPlayerStatus.Idle, () => {
				this.scheduleIdleDisconnect(guildId, channelId, connection);
			});

			this.players.set(this.getKey(guildId, channelId), player);
		}

		return player;
	}

	trackConnection(guildId: string, channelId: string, connection: VoiceConnection): void {
		if (this.trackedConnections.has(connection)) {
			return;
		}

		this.trackedConnections.add(connection);

		connection.on('error', error => {
			console.error('Voice connection error:', error);
		});

		connection.on(VoiceConnectionStatus.Destroyed, () => {
			const player = this.players.get(this.getKey(guildId, channelId));

			if (!player) {
				return;
			}

			player.stop(true);
			this.players.delete(guildId);
		});
	}

	/** Cancel any pending idle disconnect (call before starting a new track). */
	cancelIdleTimer(guildId: string, channelId: string): void {
		this.clearIdleTimer(guildId, channelId);
	}
}
