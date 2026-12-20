import { clearVirtualModules } from './setup.ts';
import { voice, type MockPlayer } from './mocks/voice.ts';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';
import { Ytdl, YtdlError, YtdlErrorCode, type VideoFormat, type VideoInfo } from '@distube/ytdl-core';
import { ApplicationCommandOptionType, type ChatInputCommandInteraction } from 'discord.js';

const { default: playCommand, isValidYouTubeVideoUrl } = await import('../src/commands/play/play.js');

function makeFormat(overrides: Partial<VideoFormat> = {}): VideoFormat {
	return {
		itag: 251,
		mimeType: 'audio/webm; codecs="opus"',
		container: 'webm',
		codecs: 'opus',
		videoCodec: undefined,
		audioCodec: 'opus',
		audioBitrate: 160,
		isDrc: false,
		hasAudio: true,
		hasVideo: false,
		isLive: false,
		isHLS: false,
		isDrm: false,
		isOtf: false,
		client: 'WEB' as VideoFormat['client'],
		url: 'https://rr1---sn-example.googlevideo.com/videoplayback',
		...overrides,
	};
}

function makeVideoInfo(formats: VideoFormat[], title = 'Test Video'): VideoInfo {
	return {
		videoDetails: {
			id: 'dQw4w9WgXcQ',
			title,
		},
		formats,
	} as unknown as VideoInfo;
}

function makeOptions(values: { url?: string | null; title?: string | null }) {
	return {
		getString: mock.fn((name: string) => {
			if (name === 'url') return values.url ?? null;
			if (name === 'title') return values.title ?? null;
			return null;
		}),
	};
}

describe('play command', () => {
	beforeEach(() => {
		voice.createAudioPlayer.mock.resetCalls();
		voice.createAudioResource.mock.resetCalls();
		voice.demuxProbe.mock.resetCalls();
		voice.joinVoiceChannel.mock.resetCalls();
	});

	afterEach(() => {
		mock.timers.reset();
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('has correct slash command name, description, and optional url and title options', () => {
		assert.equal(playCommand.data.name, 'play');
		assert.equal(playCommand.data.description, 'Plays a YouTube video audio in your voice channel.');

		const json = playCommand.data.toJSON();
		assert.equal(json.options?.length, 2);

		const urlOption = json.options?.[0];
		assert.equal(urlOption?.name, 'url');
		assert.equal(urlOption?.description, 'The YouTube video URL to play');
		assert.equal(urlOption?.type, ApplicationCommandOptionType.String);
		assert.ok(!urlOption?.required);

		const titleOption = json.options?.[1];
		assert.equal(titleOption?.name, 'title');
		assert.equal(titleOption?.description, 'The YouTube video title to search for');
		assert.equal(titleOption?.type, ApplicationCommandOptionType.String);
		assert.ok(!titleOption?.required);
	});

	describe('isValidYouTubeVideoUrl', () => {
		it('accepts valid YouTube video URLs', () => {
			assert.equal(isValidYouTubeVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
			assert.equal(isValidYouTubeVideoUrl('http://youtube.com/watch?v=dQw4w9WgXcQ&t=10'), true);
			assert.equal(isValidYouTubeVideoUrl('https://youtu.be/dQw4w9WgXcQ'), true);
			assert.equal(isValidYouTubeVideoUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), true);
			assert.equal(isValidYouTubeVideoUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), true);
			assert.equal(isValidYouTubeVideoUrl('https://www.youtube.com/live/dQw4w9WgXcQ'), true);
		});

		it('rejects invalid URLs and non-video YouTube URLs', () => {
			assert.equal(isValidYouTubeVideoUrl('not-a-url'), false);
			assert.equal(isValidYouTubeVideoUrl('dQw4w9WgXcQ'), false);
			assert.equal(isValidYouTubeVideoUrl('youtube.com/watch?v=dQw4w9WgXcQ'), false);
			assert.equal(isValidYouTubeVideoUrl('ftp://www.youtube.com/watch?v=dQw4w9WgXcQ'), false);
			assert.equal(isValidYouTubeVideoUrl('https://example.com/watch?v=dQw4w9WgXcQ'), false);
			assert.equal(isValidYouTubeVideoUrl('https://www.youtube.com/'), false);
			assert.equal(isValidYouTubeVideoUrl('https://www.youtube.com/playlist?list=PL123456789012'), false);
			assert.equal(isValidYouTubeVideoUrl('https://www.youtube.com/watch?v=short'), false);
		});
	});

	it('replies with an ephemeral validation message when neither url nor title is provided', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const searchMock = mock.method(Ytdl.prototype, 'search');
		const deferReplyMock = mock.fn(async () => ({}));
		const replyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({}),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-123',
						name: 'General',
						guild: { id: 'guild-456', voiceAdapterCreator: () => ({}) },
					},
				},
			},
			deferReply: deferReplyMock,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(searchMock.mock.callCount(), 0);
		assert.equal(deferReplyMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'You must provide either url or title of the video.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral validation message when both url and title are provided', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const searchMock = mock.method(Ytdl.prototype, 'search');
		const deferReplyMock = mock.fn(async () => ({}));
		const replyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({
				url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				title: 'Never Gonna Give You Up',
			}),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-123',
						name: 'General',
						guild: { id: 'guild-456', voiceAdapterCreator: () => ({}) },
					},
				},
			},
			deferReply: deferReplyMock,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(searchMock.mock.callCount(), 0);
		assert.equal(deferReplyMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'You must provide either url or title of the video.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral validation message when the provided url is not a valid YouTube video URL', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const deferReplyMock = mock.fn(async () => ({}));
		const replyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ url: 'https://example.com/song.mp3' }),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-123',
						name: 'General',
						guild: { id: 'guild-456', voiceAdapterCreator: () => ({}) },
					},
				},
			},
			deferReply: deferReplyMock,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(deferReplyMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'Invalid YouTube video URL.',
				ephemeral: true,
			},
		]);
	});

	it('displays an ephemeral error and does not fetch or join when the user is not in a voice channel', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const replyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
			member: { voice: { channel: null } },
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			},
		]);
	});

	it('displays an ephemeral error when invoked outside a guild', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const replyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
			user: { id: 'user-1' },
			member: null,
			guild: null,
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(replyMock.mock.callCount(), 1);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			},
		]);
	});

	it('replies with a meaningful message and does not join voice when the YouTube video does not exist', async () => {
		const errorMock = mock.method(console, 'error', () => {});
		const lookupError = new YtdlError(YtdlErrorCode.NOT_FOUND, 'Video unavailable');
		mock.method(Ytdl.prototype, 'getInfo', async () => {
			throw lookupError;
		});
		const downloadMock = mock.method(Ytdl.prototype, 'download');
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ url: 'https://www.youtube.com/watch?v=00000000000' }),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-123',
						name: 'General',
						guild: { id: 'guild-456', voiceAdapterCreator: () => ({}) },
					},
				},
			},
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(deferReplyMock.mock.callCount(), 1);
		assert.equal(downloadMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(voice.createAudioPlayer.mock.callCount(), 0);
		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Video not found or unavailable.',
		]);
		assert.equal(errorMock.mock.callCount(), 1);
		assert.match(String(errorMock.mock.calls[0]?.arguments[0]), /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[ERROR\]$/);
		assert.deepEqual(errorMock.mock.calls[0]?.arguments.slice(1), [
			`YouTube lookup error (${YtdlErrorCode.NOT_FOUND}):`,
			lookupError,
		]);
	});

	it('streams YouTube audio to the user voice channel when the video exists', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const opusFormat = makeFormat({ itag: 251, container: 'webm', audioCodec: 'opus', audioBitrate: 160 });
		const aacFormat = makeFormat({ itag: 140, container: 'mp4', audioCodec: 'mp4a.40.2', mimeType: 'audio/mp4', audioBitrate: 128 });
		const videoInfo = makeVideoInfo([aacFormat, opusFormat], 'Never Gonna Give You Up');
		const fakeStream = Readable.from([Buffer.from('audio-data')]);

		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo', async () => videoInfo);
		const downloadMock = mock.method(Ytdl.prototype, 'download', () => fakeStream);
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-stream',
						name: 'General',
						guild: {
							id: 'guild-stream',
							voiceAdapterCreator: adapterCreator,
						},
					},
				},
			},
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(deferReplyMock.mock.callCount(), 1);
		assert.equal(getInfoMock.mock.callCount(), 1);
		assert.deepEqual(getInfoMock.mock.calls[0]?.arguments, ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);

		assert.equal(downloadMock.mock.callCount(), 1);
		assert.deepEqual(downloadMock.mock.calls[0]?.arguments, [videoInfo, { format: opusFormat }]);

		assert.equal(voice.demuxProbe.mock.callCount(), 1);
		assert.equal(voice.demuxProbe.mock.calls[0]?.arguments[0], fakeStream);

		assert.equal(voice.createAudioResource.mock.callCount(), 1);
		assert.deepEqual(voice.createAudioResource.mock.calls[0]?.arguments, [
			fakeStream,
			{ inputType: voice.StreamType.WebmOpus },
		]);

		assert.equal(voice.joinVoiceChannel.mock.callCount(), 1);
		assert.deepEqual(voice.joinVoiceChannel.mock.calls[0]?.arguments, [
			{
				channelId: 'voice-channel-stream',
				guildId: 'guild-stream',
				adapterCreator,
			},
		]);

		const connection = voice.mockConnections.get('guild-stream');
		assert.ok(connection);
		const player = voice.mockPlayers.at(-1);
		assert.ok(player);

		assert.equal(connection.subscribe.mock.callCount(), 1);
		assert.equal(connection.subscribe.mock.calls[0]?.arguments[0], player);

		assert.equal(player.play.mock.callCount(), 1);
		assert.equal(player.play.mock.calls[0]?.arguments[0], voice.createAudioResource.mock.calls[0]?.result);

		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Now playing **Never Gonna Give You Up** in General.',
		]);
	});

	it('searches YouTube by title and streams the first matching video', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const opusFormat = makeFormat({ itag: 251, container: 'webm', audioCodec: 'opus', audioBitrate: 160 });
		const videoInfo = makeVideoInfo([opusFormat], 'Never Gonna Give You Up');
		const fakeStream = Readable.from([Buffer.from('audio-data')]);

		const searchMock = mock.method(Ytdl.prototype, 'search', async () => [
			{
				id: 'dQw4w9WgXcQ',
				url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
				title: 'Never Gonna Give You Up',
			},
		] as unknown as Awaited<ReturnType<Ytdl['search']>>);
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo', async () => videoInfo);
		const downloadMock = mock.method(Ytdl.prototype, 'download', () => fakeStream);
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ title: 'Never Gonna Give You Up' }),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-title',
						name: 'General',
						guild: {
							id: 'guild-title',
							voiceAdapterCreator: adapterCreator,
						},
					},
				},
			},
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(deferReplyMock.mock.callCount(), 1);
		assert.equal(searchMock.mock.callCount(), 1);
		assert.deepEqual(searchMock.mock.calls[0]?.arguments, ['Never Gonna Give You Up', { limit: 1 }]);
		assert.equal(getInfoMock.mock.callCount(), 1);
		assert.deepEqual(getInfoMock.mock.calls[0]?.arguments, ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
		assert.equal(downloadMock.mock.callCount(), 1);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 1);
		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Now playing **Never Gonna Give You Up** in General.',
		]);
	});

	it('replies with a meaningful message and does not join voice when searching by title returns no results', async () => {
		const searchMock = mock.method(Ytdl.prototype, 'search', async () => []);
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ title: 'Nonexistent Song Query' }),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-empty',
						name: 'General',
						guild: { id: 'guild-empty', voiceAdapterCreator: () => ({}) },
					},
				},
			},
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(deferReplyMock.mock.callCount(), 1);
		assert.equal(searchMock.mock.callCount(), 1);
		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Failed to find the video.',
		]);
	});

	it('replies with a meaningful message when searching by title throws an error', async () => {
		const errorMock = mock.method(console, 'error', () => {});
		const searchError = new Error('Network error');
		mock.method(Ytdl.prototype, 'search', async () => {
			throw searchError;
		});
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ title: 'Some Song' }),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-search-err',
						name: 'General',
						guild: { id: 'guild-search-err', voiceAdapterCreator: () => ({}) },
					},
				},
			},
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(deferReplyMock.mock.callCount(), 1);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Failed to search for the video.',
		]);
		assert.equal(errorMock.mock.callCount(), 1);
		assert.match(String(errorMock.mock.calls[0]?.arguments[0]), /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[ERROR\]$/);
		assert.deepEqual(errorMock.mock.calls[0]?.arguments.slice(1), [
			'Failed to search for video:',
			searchError,
		]);
	});

	it('replies with a specific meaningful message when video is private', async () => {
		const errorMock = mock.method(console, 'error', () => {});
		const lookupError = new YtdlError(YtdlErrorCode.PRIVATE, 'Private video');
		mock.method(Ytdl.prototype, 'getInfo', async () => {
			throw lookupError;
		});
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
			member: {
				voice: {
					channel: {
						id: 'voice-channel-private',
						name: 'General',
						guild: { id: 'guild-private', voiceAdapterCreator: () => ({}) },
					},
				},
			},
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'This video is private and cannot be played.',
		]);
		assert.equal(errorMock.mock.callCount(), 1);
		assert.match(String(errorMock.mock.calls[0]?.arguments[0]), /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[ERROR\]$/);
		assert.deepEqual(errorMock.mock.calls[0]?.arguments.slice(1), [
			`YouTube lookup error (${YtdlErrorCode.PRIVATE}):`,
			lookupError,
		]);
	});

	it('reuses the AudioPlayer and connection listeners when invoked multiple times in the same voice channel', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const format = makeFormat();
		const firstInfo = makeVideoInfo([format], 'First Song');
		const secondInfo = makeVideoInfo([format], 'Second Song');

		let call = 0;
		mock.method(Ytdl.prototype, 'getInfo', async () => (++call === 1 ? firstInfo : secondInfo));
		mock.method(Ytdl.prototype, 'download', () => Readable.from([Buffer.from('audio-data')]));

		const makeInteraction = (url: string) =>
			({
				options: makeOptions({ url }),
				member: {
					voice: {
						channel: {
							id: 'vc-reuse',
							name: 'Lounge',
							guild: {
								id: 'guild-reuse',
								voiceAdapterCreator: adapterCreator,
							},
						},
					},
				},
				deferReply: mock.fn(async () => ({})),
				editReply: mock.fn(async () => ({})),
			}) as unknown as ChatInputCommandInteraction;

		await playCommand.execute(makeInteraction('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
		await playCommand.execute(makeInteraction('https://youtu.be/dQw4w9WgXcQ'));

		assert.equal(voice.createAudioPlayer.mock.callCount(), 1);
		const connection = voice.mockConnections.get('guild-reuse');
		assert.ok(connection);
		assert.equal(connection.listenerCount('error'), 1);
		assert.equal(connection.listenerCount(voice.VoiceConnectionStatus.Destroyed), 1);

		const player = connection.state.subscription?.player;
		assert.ok(player);
		assert.equal(player.listenerCount('error'), 1);
		assert.equal(player.play.mock.callCount(), 2);
		assert.equal(player.stop.mock.callCount(), 0);
	});

	it('reuses the same AudioPlayer when the user switches to a different channel in the same guild', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const format = makeFormat();
		mock.method(Ytdl.prototype, 'getInfo', async () => makeVideoInfo([format], 'Channel Song'));
		mock.method(Ytdl.prototype, 'download', () => Readable.from([Buffer.from('audio-data')]));

		const makeInteraction = (channelId: string, channelName: string) =>
			({
				options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
				member: {
					voice: {
						channel: {
							id: channelId,
							name: channelName,
							guild: {
								id: 'guild-switch',
								voiceAdapterCreator: adapterCreator,
							},
						},
					},
				},
				deferReply: mock.fn(async () => ({})),
				editReply: mock.fn(async () => ({})),
			}) as unknown as ChatInputCommandInteraction;

		await playCommand.execute(makeInteraction('vc-one', 'Room 1'));
		const firstPlayer = voice.mockConnections.get('guild-switch')?.state.subscription?.player;
		assert.ok(firstPlayer);

		// Switch to a different channel — same guild → same player, no stop
		await playCommand.execute(makeInteraction('vc-two', 'Room 2'));
		const playerAfterSwitch = voice.mockConnections.get('guild-switch')?.state.subscription?.player;
		assert.ok(playerAfterSwitch);

		assert.equal(voice.createAudioPlayer.mock.callCount(), 1, 'Only one AudioPlayer created per guild');
		assert.equal(playerAfterSwitch, firstPlayer, 'Same player object reused across channel switch');
		assert.equal(firstPlayer.stop.mock.callCount(), 0, 'Player is never stopped on a channel switch');
		assert.equal(firstPlayer.play.mock.callCount(), 2, 'play() called once per /play invocation');
	});

	it('cleans up guild players when the voice connection is destroyed', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const format = makeFormat();
		mock.method(Ytdl.prototype, 'getInfo', async () => makeVideoInfo([format], 'Cleanup Song'));
		mock.method(Ytdl.prototype, 'download', () => Readable.from([Buffer.from('audio-data')]));

		const makeInteraction = () =>
			({
				options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
				member: {
					voice: {
						channel: {
							id: 'vc-cleanup',
							name: 'Cleanup Room',
							guild: {
								id: 'guild-cleanup',
								voiceAdapterCreator: adapterCreator,
							},
						},
					},
				},
				deferReply: mock.fn(async () => ({})),
				editReply: mock.fn(async () => ({})),
			}) as unknown as ChatInputCommandInteraction;

		await playCommand.execute(makeInteraction());
		const connection = voice.mockConnections.get('guild-cleanup');
		assert.ok(connection);
		const firstPlayer = connection.state.subscription?.player;
		assert.ok(firstPlayer);

		connection.state = { status: voice.VoiceConnectionStatus.Destroyed };
		connection.emit(voice.VoiceConnectionStatus.Destroyed);

		assert.equal(firstPlayer.stop.mock.callCount(), 1);
		assert.deepEqual(firstPlayer.stop.mock.calls[0]?.arguments, [true]);

		await playCommand.execute(makeInteraction());
		assert.equal(voice.createAudioPlayer.mock.callCount(), 2);
	});

	it('destroys the connection after the idle timeout when the player becomes idle', async () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const format = makeFormat();
		mock.method(Ytdl.prototype, 'getInfo', async () => makeVideoInfo([format], 'Idle Song'));
		mock.method(Ytdl.prototype, 'download', () => Readable.from([Buffer.from('audio-data')]));

		const interaction = {
			options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
			member: {
				voice: {
					channel: {
						id: 'vc-idle',
						name: 'Idle Room',
						guild: { id: 'guild-idle', voiceAdapterCreator: adapterCreator },
					},
				},
			},
			deferReply: mock.fn(async () => ({})),
			editReply: mock.fn(async () => ({})),
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		const connection = voice.mockConnections.get('guild-idle');
		assert.ok(connection);
		const destroyMock = mock.fn(() => {
			connection.state = { status: voice.VoiceConnectionStatus.Destroyed };
			connection.emit(voice.VoiceConnectionStatus.Destroyed);
		});
		(connection as unknown as Record<string, unknown>).destroy = destroyMock;

		// Simulate the player finishing — triggers AudioPlayerStatus.Idle
		const player = connection.state.subscription?.player as (MockPlayer & NodeJS.EventEmitter);
		assert.ok(player);
		player.emit(voice.AudioPlayerStatus.Idle);

		// Connection should NOT be destroyed yet — timeout is still pending
		assert.equal(destroyMock.mock.callCount(), 0);

		// Advance clock by 5 minutes → idle timer fires
		mock.timers.tick(5 * 60 * 1000);

		assert.equal(destroyMock.mock.callCount(), 1, 'connection.destroy() called after idle timeout');

		mock.timers.reset();
	});

	it('cancels the idle timeout when a new track starts playing before the timeout fires', async () => {
		mock.timers.enable({ apis: ['setTimeout'] });

		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const format = makeFormat();
		let callCount = 0;
		mock.method(Ytdl.prototype, 'getInfo', async () => makeVideoInfo([format], `Song ${++callCount}`));
		mock.method(Ytdl.prototype, 'download', () => Readable.from([Buffer.from('audio-data')]));

		const makeInteraction = () =>
			({
				options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
				member: {
					voice: {
						channel: {
							id: 'vc-cancel',
							name: 'Cancel Room',
							guild: { id: 'guild-cancel', voiceAdapterCreator: adapterCreator },
						},
					},
				},
				deferReply: mock.fn(async () => ({})),
				editReply: mock.fn(async () => ({})),
			}) as unknown as ChatInputCommandInteraction;

		await playCommand.execute(makeInteraction());

		const connection = voice.mockConnections.get('guild-cancel');
		assert.ok(connection);
		const destroyMock = mock.fn(() => {
			connection.state = { status: voice.VoiceConnectionStatus.Destroyed };
			connection.emit(voice.VoiceConnectionStatus.Destroyed);
		});
		(connection as unknown as Record<string, unknown>).destroy = destroyMock;

		// Player goes idle — idle timer starts
		const player = connection.state.subscription?.player as (MockPlayer & NodeJS.EventEmitter);
		assert.ok(player);
		player.emit(voice.AudioPlayerStatus.Idle);

		// Advance only 2 minutes (timer not yet fired)
		mock.timers.tick(2 * 60 * 1000);
		assert.equal(destroyMock.mock.callCount(), 0);

		// New /play command arrives — should cancel the pending timer
		await playCommand.execute(makeInteraction());

		// Advance past the original 5-minute mark (3 more minutes = 5 total since idle)
		mock.timers.tick(3 * 60 * 1000);
		assert.equal(destroyMock.mock.callCount(), 0, 'destroy not called: idle timer was cancelled by new play');

		mock.timers.reset();
	});

	it('joins the voice channel via guild voiceStates cache when member lacks voice property', async () => {
		const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
		const format = makeFormat();
		const videoInfo = makeVideoInfo([format], 'Cached Voice Song');
		const fakeStream = Readable.from([Buffer.from('audio-data')]);

		mock.method(Ytdl.prototype, 'getInfo', async () => videoInfo);
		mock.method(Ytdl.prototype, 'download', () => fakeStream);
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: makeOptions({ url: 'https://youtu.be/dQw4w9WgXcQ' }),
			user: { id: 'user-789' },
			member: { user: { id: 'user-789' } },
			guild: {
				voiceStates: {
					cache: new Map([
						[
							'user-789',
							{
								channel: {
									id: 'voice-channel-999',
									name: 'Music',
									guild: {
										id: 'guild-111',
										voiceAdapterCreator: adapterCreator,
									},
								},
							},
						],
					]),
				},
			},
			deferReply: deferReplyMock,
			editReply: editReplyMock,
		} as unknown as ChatInputCommandInteraction;

		await playCommand.execute(interaction);

		assert.equal(voice.joinVoiceChannel.mock.callCount(), 1);
		assert.deepEqual(voice.joinVoiceChannel.mock.calls[0]?.arguments, [
			{
				channelId: 'voice-channel-999',
				guildId: 'guild-111',
				adapterCreator,
			},
		]);
		const player = voice.mockConnections.get('guild-111')?.state.subscription?.player;
		assert.ok(player);
		assert.equal(player.play.mock.callCount(), 1);
		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Now playing **Cached Voice Song** in Music.',
		]);
	});
});
