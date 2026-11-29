import { clearVirtualModules, registerVirtualModule } from './setup.ts';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';
import { Ytdl, YtdlError, YtdlErrorCode, type VideoFormat, type VideoInfo } from '@distube/ytdl-core';
import { ApplicationCommandOptionType, type ChatInputCommandInteraction } from 'discord.js';

registerVirtualModule(
	'@discordjs/voice',
	`import { EventEmitter } from 'node:events';
	import { mock } from 'node:test';

	export const StreamType = {
		WebmOpus: 'webm/opus',
		OggOpus: 'ogg/opus',
		Arbitrary: 'arbitrary',
	};

	export const mockPlayer = Object.assign(new EventEmitter(), {
		play: mock.fn(),
	});

	export const mockConnection = Object.assign(new EventEmitter(), {
		subscribe: mock.fn(() => ({})),
	});

	export const createAudioPlayer = mock.fn(() => mockPlayer);
	export const createAudioResource = mock.fn((stream, options) => ({ stream, options }));
	export const demuxProbe = mock.fn(async (stream) => ({ stream, type: StreamType.WebmOpus }));
	export const joinVoiceChannel = mock.fn(() => mockConnection);`
);

const voice = (await import('@discordjs/voice')) as unknown as {
	StreamType: { WebmOpus: string; OggOpus: string; Arbitrary: string };
	mockPlayer: { play: ReturnType<typeof mock.fn> };
	mockConnection: { subscribe: ReturnType<typeof mock.fn> };
	createAudioPlayer: ReturnType<typeof mock.fn>;
	createAudioResource: ReturnType<typeof mock.fn>;
	demuxProbe: ReturnType<typeof mock.fn>;
	joinVoiceChannel: ReturnType<typeof mock.fn>;
};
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

describe('play command', () => {
	beforeEach(() => {
		voice.createAudioPlayer.mock.resetCalls();
		voice.createAudioResource.mock.resetCalls();
		voice.demuxProbe.mock.resetCalls();
		voice.joinVoiceChannel.mock.resetCalls();
		voice.mockPlayer.play.mock.resetCalls();
		voice.mockConnection.subscribe.mock.resetCalls();
	});

	afterEach(() => {
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('has correct slash command name, description, and required url option', () => {
		assert.equal(playCommand.data.name, 'play');
		assert.equal(playCommand.data.description, 'Plays a YouTube video audio in your voice channel.');

		const json = playCommand.data.toJSON();
		assert.equal(json.options?.length, 1);
		const urlOption = json.options?.[0];
		assert.equal(urlOption?.name, 'url');
		assert.equal(urlOption?.description, 'The YouTube video URL to play');
		assert.equal(urlOption?.type, ApplicationCommandOptionType.String);
		assert.equal(urlOption?.required, true);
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

	it('throws an error when the provided url is not a valid YouTube video URL', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const deferReplyMock = mock.fn(async () => ({}));
		const replyMock = mock.fn(async () => ({}));

		const interaction = {
			options: { getString: mock.fn(() => 'https://example.com/song.mp3') },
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

		await assert.rejects(
			() => playCommand.execute(interaction),
			{
				name: 'Error',
				message: 'Invalid YouTube video URL.',
			}
		);

		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(deferReplyMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
	});

	it('displays an ephemeral error and does not fetch or join when the user is not in a voice channel', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const replyMock = mock.fn(async () => ({}));

		const interaction = {
			options: { getString: mock.fn(() => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ') },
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
			options: { getString: mock.fn(() => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ') },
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

	it('throws an error and does not join voice when the YouTube video does not exist', async () => {
		mock.method(Ytdl.prototype, 'getInfo', async () => {
			throw new YtdlError(YtdlErrorCode.NOT_FOUND, 'Video unavailable');
		});
		const downloadMock = mock.method(Ytdl.prototype, 'download');
		const deferReplyMock = mock.fn(async () => ({}));
		const editReplyMock = mock.fn(async () => ({}));

		const interaction = {
			options: { getString: mock.fn(() => 'https://www.youtube.com/watch?v=00000000000') },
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

		await assert.rejects(
			() => playCommand.execute(interaction),
			{
				name: 'YtdlError',
				message: 'Video unavailable',
			}
		);

		assert.equal(deferReplyMock.mock.callCount(), 1);
		assert.equal(downloadMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(voice.mockPlayer.play.mock.callCount(), 0);
		assert.equal(editReplyMock.mock.callCount(), 0);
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
			options: { getString: mock.fn(() => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ') },
			member: {
				voice: {
					channel: {
						id: 'voice-channel-123',
						name: 'General',
						guild: {
							id: 'guild-456',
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
				channelId: 'voice-channel-123',
				guildId: 'guild-456',
				adapterCreator,
			},
		]);

		assert.equal(voice.mockConnection.subscribe.mock.callCount(), 1);
		assert.equal(voice.mockConnection.subscribe.mock.calls[0]?.arguments[0], voice.mockPlayer);

		assert.equal(voice.mockPlayer.play.mock.callCount(), 1);
		assert.equal(
			voice.mockPlayer.play.mock.calls[0]?.arguments[0],
			voice.createAudioResource.mock.calls[0]?.result
		);

		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Now playing **Never Gonna Give You Up** in General.',
		]);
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
			options: { getString: mock.fn(() => 'https://youtu.be/dQw4w9WgXcQ') },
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
		assert.equal(voice.mockPlayer.play.mock.callCount(), 1);
		assert.equal(editReplyMock.mock.callCount(), 1);
		assert.deepEqual(editReplyMock.mock.calls[0]?.arguments, [
			'Now playing **Cached Voice Song** in Music.',
		]);
	});
});
