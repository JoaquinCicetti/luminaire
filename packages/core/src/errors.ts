/** Errors carry an HTTP status so the server can map them without guessing. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400, 'validation');
  }
}

export class NotFoundError extends AppError {
  constructor(what: string) {
    super(`${what} not found`, 404, 'not_found');
  }
}

export class NoKeyError extends AppError {
  constructor() {
    super('This device has no local key yet. Add it in Settings (see the README for how to get it).', 409, 'no_key');
  }
}

export class DeviceOfflineError extends AppError {
  constructor(message = 'Device is offline') {
    super(message, 503, 'offline');
  }
}

export class UnsupportedError extends AppError {
  constructor(message: string) {
    super(message, 422, 'unsupported');
  }
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
