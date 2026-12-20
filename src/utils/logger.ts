type LogLevel = 'INFO' | 'WARN' | 'ERROR';

function formatPrefix(level: LogLevel): string {
	return `[${new Date().toISOString()}] [${level}]`;
}

export const logger = {
	info(...args: unknown[]): void {
		console.log(formatPrefix('INFO'), ...args);
	},
	warn(...args: unknown[]): void {
		console.warn(formatPrefix('WARN'), ...args);
	},
	error(...args: unknown[]): void {
		console.error(formatPrefix('ERROR'), ...args);
	},
};
