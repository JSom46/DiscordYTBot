import { clearVirtualModules } from './setup.ts';
import { voice } from './mocks/voice.ts';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';
import { Ytdl, YtdlError, YtdlErrorCode, type VideoFormat, type VideoInfo } from '@distube/ytdl-core';
import { ApplicationCommandOptionType, type ChatInputCommandInteraction } from 'discord.js';

const { playerManager } = await import('../src/utils/PlayerManager.js');
const { default: enqueueCommand } = await import('../src/commands/enqueue/enqueue.js');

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

function makeVideoInfo(formats: VideoFormat[], title = 'Test Video', id = 'dQw4w9WgXcQ'): VideoInfo {
	return {
		videoDetails: {
			id,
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

function makeVoiceInteraction(guildId: string, options: { url?: string | null; title?: string | null }) {
	const adapterCreator = () => ({ sendPayload: () => true, destroy: () => {} });
	return {
		options: makeOptions(options),
		member: {
			voice: {
				channel: {
					id: `vc-${guildId}`,
					name: 'General',
					guild: { id: guildId, voiceAdapterCreator: adapterCreator },
				},
			},
		},
		deferReply: mock.fn(async () => ({})),
		editReply: mock.fn(async () => ({})),
		reply: mock.fn(async () => ({})),
	} as unknown as ChatInputCommandInteraction & {
		deferReply: ReturnType<typeof mock.fn>;
		editReply: ReturnType<typeof mock.fn>;
		reply: ReturnType<typeof mock.fn>;
	};
}

describe('enqueue command', () => {
	const usedGuilds: string[] = [];

	beforeEach(() => {
		voice.createAudioPlayer.mock.resetCalls();
		voice.createAudioResource.mock.resetCalls();
		voice.demuxProbe.mock.resetCalls();
		voice.joinVoiceChannel.mock.resetCalls();
	});

	afterEach(() => {
		for (const guildId of usedGuilds.splice(0)) {
			playerManager.removePlayer(guildId);
		}
		voice.mockConnections.clear();
		mock.timers.reset();
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('has correct slash command name, description, and optional url and title options', () => {
		assert.equal(enqueueCommand.data.name, 'enqueue');
		assert.equal(enqueueCommand.data.description, 'Adds a YouTube video to the end of the playlist queue.');

		const json = enqueueCommand.data.toJSON();
		assert.equal(json.options?.length, 2);

		const urlOption = json.options?.[0];
		assert.equal(urlOption?.name, 'url');
		assert.equal(urlOption?.description, 'The YouTube video URL to enqueue');
		assert.equal(urlOption?.type, ApplicationCommandOptionType.String);
		assert.ok(!urlOption?.required);

		const titleOption = json.options?.[1];
		assert.equal(titleOption?.name, 'title');
		assert.equal(titleOption?.description, 'The YouTube video title to search for');
		assert.equal(titleOption?.type, ApplicationCommandOptionType.String);
		assert.ok(!titleOption?.required);
	});

	it('replies with an ephemeral validation message when neither url nor title is provided', async () => {
		const interaction = makeVoiceInteraction('guild-enqueue-neither', {});

		await enqueueCommand.execute(interaction);

		assert.equal(interaction.deferReply.mock.callCount(), 0);
		assert.equal(interaction.reply.mock.callCount(), 1);
		assert.deepEqual(interaction.reply.mock.calls[0]?.arguments, [
			{
				content: 'You must provide either url or title of the video.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral validation message when both url and title are provided', async () => {
		const interaction = makeVoiceInteraction('guild-enqueue-both', {
			url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			title: 'Song',
		});

		await enqueueCommand.execute(interaction);

		assert.equal(interaction.deferReply.mock.callCount(), 0);
		assert.equal(interaction.reply.mock.callCount(), 1);
		assert.deepEqual(interaction.reply.mock.calls[0]?.arguments, [
			{
				content: 'You must provide either url or title of the video.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral validation message when url is not a valid YouTube video URL', async () => {
		const interaction = makeVoiceInteraction('guild-enqueue-invalid-url', {
			url: 'https://example.com/not-youtube',
		});

		await enqueueCommand.execute(interaction);

		assert.equal(interaction.deferReply.mock.callCount(), 0);
		assert.equal(interaction.reply.mock.callCount(), 1);
		assert.deepEqual(interaction.reply.mock.calls[0]?.arguments, [
			{
				content: 'Invalid YouTube video URL.',
				ephemeral: true,
			},
		]);
	});

	it('replies with an ephemeral error when the user is not in a voice channel', async () => {
		const getInfoMock = mock.method(Ytdl.prototype, 'getInfo');
		const replyMock = mock.fn(async () => ({}));
		const interaction = {
			options: makeOptions({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
			member: { voice: { channel: null } },
			reply: replyMock,
		} as unknown as ChatInputCommandInteraction;

		await enqueueCommand.execute(interaction);

		assert.equal(getInfoMock.mock.callCount(), 0);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.deepEqual(replyMock.mock.calls[0]?.arguments, [
			{
				content: 'You must be in a voice channel to use this command.',
				ephemeral: true,
			},
		]);
	});

	it('replies with a meaningful message and does not join voice when video is not found', async () => {
		const errorMock = mock.method(console, 'error', () => {});
		const lookupError = new YtdlError(YtdlErrorCode.NOT_FOUND, 'Video unavailable');
		mock.method(Ytdl.prototype, 'getInfo', async () => {
			throw lookupError;
		});
		const interaction = makeVoiceInteraction('guild-enqueue-notfound', {
			url: 'https://www.youtube.com/watch?v=00000000000',
		});

		await enqueueCommand.execute(interaction);

		assert.equal(interaction.deferReply.mock.callCount(), 1);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(interaction.editReply.mock.callCount(), 1);
		assert.deepEqual(interaction.editReply.mock.calls[0]?.arguments, [
			'Video not found or unavailable.',
		]);
		assert.equal(errorMock.mock.callCount(), 1);
		assert.match(String(errorMock.mock.calls[0]?.arguments[0]), /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[ERROR\]$/);
		assert.deepEqual(errorMock.mock.calls[0]?.arguments.slice(1), [
			`YouTube lookup error (${YtdlErrorCode.NOT_FOUND}):`,
			lookupError,
		]);
	});

	it('replies with a meaningful message when searching by title returns no results', async () => {
		mock.method(Ytdl.prototype, 'search', async () => []);
		const interaction = makeVoiceInteraction('guild-enqueue-no-search', {
			title: 'Missing Song',
		});

		await enqueueCommand.execute(interaction);

		assert.equal(interaction.deferReply.mock.callCount(), 1);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 0);
		assert.equal(interaction.editReply.mock.callCount(), 1);
		assert.deepEqual(interaction.editReply.mock.calls[0]?.arguments, [
			'Failed to find the video.',
		]);
	});

	it('starts playing immediately when queue is empty and adds subsequent videos to the end of the queue', async () => {
		const guildId = 'guild-enqueue-flow';
		usedGuilds.push(guildId);

		const format = makeFormat();
		const info1 = makeVideoInfo([format], 'First Song', '11111111111');
		const info2 = makeVideoInfo([format], 'Second Song', '22222222222');
		const info3 = makeVideoInfo([format], 'Third Song', '33333333333');

		mock.method(Ytdl.prototype, 'search', async () => [
			{ id: '22222222222', url: 'https://www.youtube.com/watch?v=22222222222', title: 'Second Song' },
		] as unknown as Awaited<ReturnType<Ytdl['search']>>);

		let infoCalls = 0;
		mock.method(Ytdl.prototype, 'getInfo', async () => {
			infoCalls += 1;
			if (infoCalls === 1) return info1;
			if (infoCalls === 2) return info2;
			return info3;
		});
		const downloadMock = mock.method(Ytdl.prototype, 'download', () => Readable.from([Buffer.from('audio-data')]));

		const i1 = makeVoiceInteraction(guildId, { url: 'https://www.youtube.com/watch?v=11111111111' });
		const i2 = makeVoiceInteraction(guildId, { title: 'Second Song' });
		const i3 = makeVoiceInteraction(guildId, { url: 'https://www.youtube.com/watch?v=33333333333' });

		await enqueueCommand.execute(i1);
		assert.deepEqual(i1.editReply.mock.calls[0]?.arguments, [
			'Enqueued **First Song** and started playing in General.',
		]);
		assert.equal(downloadMock.mock.callCount(), 1);
		assert.equal(voice.joinVoiceChannel.mock.callCount(), 1);

		const connection = voice.mockConnections.get(guildId);
		const player = connection?.state.subscription?.player;
		assert.ok(player);
		assert.equal(player.play.mock.callCount(), 1);

		await enqueueCommand.execute(i2);
		assert.deepEqual(i2.editReply.mock.calls[0]?.arguments, [
			'Enqueued **Second Song** at position #2 in the queue.',
		]);

		await enqueueCommand.execute(i3);
		assert.deepEqual(i3.editReply.mock.calls[0]?.arguments, [
			'Enqueued **Third Song** at position #3 in the queue.',
		]);

		// Queued songs should not start playing or downloading yet
		assert.equal(player.play.mock.callCount(), 1);
		assert.equal(downloadMock.mock.callCount(), 1);
		assert.deepEqual(
			playerManager.getQueue(guildId).map(item => item.title),
			['First Song', 'Second Song', 'Third Song']
		);

		// When First Song finishes, it is removed and Second Song starts playing
		player.emit(voice.AudioPlayerStatus.Idle);
		await new Promise(resolve => setImmediate(resolve));

		assert.equal(player.play.mock.callCount(), 2);
		assert.equal(downloadMock.mock.callCount(), 2);
		assert.deepEqual(
			playerManager.getQueue(guildId).map(item => item.title),
			['Second Song', 'Third Song']
		);
	});
});
