import {
	AudioPlayerStatus,
	createAudioPlayer,
	VoiceConnectionStatus,
	type AudioPlayer,
	type AudioResource,
	type VoiceConnection,
} from '@discordjs/voice';
import { logger } from './logger.js';

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export interface PlaylistItem {
	title: string;
	url: string;
	createResource: () => Promise<AudioResource>;
}

export interface EnqueueResult {
	position: number;
	startedPlaying: boolean;
}

export interface SkipResult {
	skipped: PlaylistItem;
	current?: PlaylistItem;
}

interface GuildSession {
	player: AudioPlayer;
	connection: VoiceConnection;
	queue: PlaylistItem[];
	isPlaying: boolean;
	isLoadingTrack: boolean;
	ignoreIdle: boolean;
	playbackToken: number;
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

		session.playbackToken += 1;
		// Delete before stop() so a synchronous Idle event from stop() won't re-arm the timer.
		this.sessions.delete(guildId);
		session.player.stop(true);
	}

	private async handlePlayerIdle(guildId: string): Promise<void> {
		const session = this.sessions.get(guildId);
		if (!session || session.ignoreIdle || session.isLoadingTrack) {
			return;
		}

		if (session.isPlaying && session.queue.length > 0) {
			session.queue.shift();
		}

		if (session.queue.length > 0) {
			await this.startNextQueuedTrack(guildId, session);
			return;
		}

		session.isPlaying = false;
		this.scheduleIdleDisconnect(guildId, session.connection);
	}

	private async startNextQueuedTrack(guildId: string, session: GuildSession): Promise<PlaylistItem | undefined> {
		while (session.queue.length > 0) {
			const next = session.queue[0]!;
			const token = ++session.playbackToken;
			this.clearIdleTimer(guildId);
			session.isPlaying = true;
			session.isLoadingTrack = true;

			try {
				const resource = await next.createResource();

				if (this.sessions.get(guildId) !== session || session.playbackToken !== token) {
					return undefined;
				}

				session.isLoadingTrack = false;
				session.player.play(resource);
				return next;
			} catch (error) {
				logger.error(`Failed to play queued track "${next.title}" (guild ${guildId}):`, error);

				if (this.sessions.get(guildId) !== session || session.playbackToken !== token) {
					return undefined;
				}

				session.isLoadingTrack = false;
				if (session.queue[0] === next) {
					session.queue.shift();
				}
			}
		}

		if (this.sessions.get(guildId) === session) {
			session.isPlaying = false;
			this.scheduleIdleDisconnect(guildId, session.connection);
		}

		return undefined;
	}

	getOrCreatePlayer(guildId: string, connection: VoiceConnection): AudioPlayer {
		let session = this.sessions.get(guildId);

		if (!session) {
			const player = createAudioPlayer();

			player.on('error', error => {
				logger.error(`Audio player error (guild ${guildId}):`, error);
			});

			player.on(AudioPlayerStatus.Idle, () => {
				void this.handlePlayerIdle(guildId);
			});

			session = {
				player,
				connection,
				queue: [],
				isPlaying: false,
				isLoadingTrack: false,
				ignoreIdle: false,
				playbackToken: 0,
			};
			this.sessions.set(guildId, session);
		} else {
			session.connection = connection;
		}

		return session.player;
	}

	trackConnection(guildId: string, connection: VoiceConnection): void {
		if (this.trackedConnections.has(connection)) {
			return;
		}

		this.trackedConnections.add(connection);

		connection.on('error', error => {
			logger.error(`Voice connection error (guild ${guildId}):`, error);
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

	isPlaying(guildId: string): boolean {
		return Boolean(this.sessions.get(guildId)?.isPlaying);
	}

	getQueue(guildId: string): readonly PlaylistItem[] {
		return [...(this.sessions.get(guildId)?.queue ?? [])];
	}

	/** Cancel any pending idle disconnect (call before starting a new track). */
	cancelIdleTimer(guildId: string): void {
		this.clearIdleTimer(guildId);
	}

	/** Immediately play a track, replacing any currently playing track at the head of the queue. */
	playNow(guildId: string, connection: VoiceConnection, item: PlaylistItem, resource: AudioResource): void {
		this.getOrCreatePlayer(guildId, connection);
		const session = this.sessions.get(guildId);
		if (!session) {
			return;
		}

		this.clearIdleTimer(guildId);
		session.playbackToken += 1;
		session.isLoadingTrack = false;

		if (session.isPlaying && session.queue.length > 0) {
			session.queue[0] = item;
		} else {
			session.queue.unshift(item);
		}

		session.isPlaying = true;
		session.player.play(resource);
	}

	/** Append a video to the end of the guild's queue and start playback if idle. */
	async enqueue(guildId: string, connection: VoiceConnection, item: PlaylistItem): Promise<EnqueueResult> {
		this.getOrCreatePlayer(guildId, connection);
		const session = this.sessions.get(guildId)!;

		session.queue.push(item);
		const position = session.queue.length;

		if (session.isPlaying) {
			return { position, startedPlaying: false };
		}

		this.clearIdleTimer(guildId);
		const token = ++session.playbackToken;
		session.isPlaying = true;
		session.isLoadingTrack = true;

		try {
			const resource = await item.createResource();

			if (this.sessions.get(guildId) !== session || session.playbackToken !== token) {
				return { position, startedPlaying: false };
			}

			session.isLoadingTrack = false;
			session.player.play(resource);
			return { position, startedPlaying: true };
		} catch (error) {
			if (this.sessions.get(guildId) === session && session.playbackToken === token) {
				session.isLoadingTrack = false;
				if (session.queue[0] === item) {
					session.queue.shift();
				}

				if (session.queue.length > 0) {
					void this.startNextQueuedTrack(guildId, session);
				} else {
					session.isPlaying = false;
					this.scheduleIdleDisconnect(guildId, session.connection);
				}
			}

			throw error;
		}
	}

	/** Skip the currently playing track, remove it from the queue, and play the next queued track. */
	async skip(guildId: string): Promise<SkipResult | undefined> {
		const session = this.sessions.get(guildId);
		if (!session || !session.isPlaying || session.queue.length === 0) {
			return undefined;
		}

		const skipped = session.queue.shift()!;
		session.playbackToken += 1;
		session.isLoadingTrack = false;
		this.clearIdleTimer(guildId);

		// Suppress synchronous Idle emitted by stop(true) so we don't double-shift the queue.
		session.ignoreIdle = true;
		try {
			session.player.stop(true);
		} finally {
			session.ignoreIdle = false;
		}

		if (session.queue.length === 0) {
			session.isPlaying = false;
			this.scheduleIdleDisconnect(guildId, session.connection);
			return { skipped, current: undefined };
		}

		const current = await this.startNextQueuedTrack(guildId, session);
		return { skipped, current };
	}
}

export const playerManager = new PlayerManager();
