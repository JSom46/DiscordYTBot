import { clearVirtualModules } from './setup.ts';
import assert from 'node:assert/strict';
import { after, afterEach, describe, it, mock } from 'node:test';

const { logger } = await import('../src/utils/logger.js');

describe('logger', () => {
	const fixedTime = '2026-12-20T19:54:14.123Z';

	afterEach(() => {
		mock.timers.reset();
		mock.restoreAll();
	});

	after(() => {
		clearVirtualModules();
	});

	it('logs info messages with an ISO timestamp prefix', () => {
		mock.timers.enable({ apis: ['Date'], now: new Date(fixedTime) });
		const logMock = mock.method(console, 'log', () => {});

		logger.info('loading commands', { count: 6 });

		assert.equal(logMock.mock.callCount(), 1);
		assert.deepEqual(logMock.mock.calls[0]?.arguments, [
			`[${fixedTime}] [INFO]`,
			'loading commands',
			{ count: 6 },
		]);
	});

	it('logs warn messages with an ISO timestamp prefix', () => {
		mock.timers.enable({ apis: ['Date'], now: new Date(fixedTime) });
		const warnMock = mock.method(console, 'warn', () => {});

		logger.warn('invalid command module');

		assert.equal(warnMock.mock.callCount(), 1);
		assert.deepEqual(warnMock.mock.calls[0]?.arguments, [
			`[${fixedTime}] [WARN]`,
			'invalid command module',
		]);
	});

	it('logs error messages and error objects with an ISO timestamp prefix', () => {
		mock.timers.enable({ apis: ['Date'], now: new Date(fixedTime) });
		const errorMock = mock.method(console, 'error', () => {});
		const err = new Error('boom');

		logger.error('command failed:', err);

		assert.equal(errorMock.mock.callCount(), 1);
		assert.deepEqual(errorMock.mock.calls[0]?.arguments, [
			`[${fixedTime}] [ERROR]`,
			'command failed:',
			err,
		]);
	});
});
