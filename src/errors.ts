export type ErrorCode = 'usage' | 'config' | 'refused' | 'failed';

export class MarqueeError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'MarqueeError';
    this.code = code;
  }
}

export const exitCodeOf = (code: ErrorCode): number => (code === 'usage' || code === 'config' ? 2 : 1);
