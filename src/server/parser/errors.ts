import type { PaperParseErrorCode } from '../../shared/adapters';

/** Parser failure with a code that the route error handler maps to an HTTP status (src/shared/api.ts). */
export class PaperParseError extends Error {
  constructor(readonly code: PaperParseErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PaperParseError';
  }
}
