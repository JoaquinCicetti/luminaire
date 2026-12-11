const dim = (text: string): string => `\x1b[90m${text}\x1b[0m`;
const stamp = (): string => dim(new Date().toISOString().slice(11, 23));

export const paint = {
  dim,
  red: (text: string): string => `\x1b[31m${text}\x1b[0m`,
  green: (text: string): string => `\x1b[32m${text}\x1b[0m`,
  yellow: (text: string): string => `\x1b[33m${text}\x1b[0m`,
  cyan: (text: string): string => `\x1b[36m${text}\x1b[0m`,
};

export const log = (message: string): void => console.log(`${stamp()} ${message}`);
export const logError = (message: string): void => console.error(`${stamp()} ${paint.red('✗')} ${message}`);
