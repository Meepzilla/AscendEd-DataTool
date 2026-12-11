import { describe, expect, it } from 'vitest';
import { APP_UPDATED_ELSEWHERE_MESSAGE, GENERIC_ERROR_MESSAGE, isChunkLoadError, sanitizeErrorMessage, toSafeErrorMessage } from '../error-message';

describe('sanitizeErrorMessage', () => {
  it('strips a UUID wherever it appears', () => {
    expect(sanitizeErrorMessage('Saving failed for 9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d.'))
      .toBe('Saving failed for [redacted].');
    expect(sanitizeErrorMessage('9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'))
      .toBe('[redacted]');
  });

  it('strips labelled student, session and goal IDs', () => {
    expect(sanitizeErrorMessage('Session state missing. Student ID: 9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'))
      .toBe('Session state missing. Student ID: [redacted]');
    expect(sanitizeErrorMessage('Row for session S-12345 is missing required fields.'))
      .toBe('Row for a session is missing required fields.');
    expect(sanitizeErrorMessage('Failed for sessionId: abc-123, goalId=goal-9'))
      .toBe('Failed for sessionId: [redacted], goalId: [redacted]');
  });

  it('strips email addresses', () => {
    expect(sanitizeErrorMessage('Could not reach guest@local.com'))
      .toBe('Could not reach [redacted]');
  });

  it('leaves a plain message untouched', () => {
    expect(sanitizeErrorMessage("This device's storage is full, so the change was not saved."))
      .toBe("This device's storage is full, so the change was not saved.");
    expect(sanitizeErrorMessage('Could not parse session data from CSV file. Please check the file format.'))
      .toBe('Could not parse session data from CSV file. Please check the file format.');
  });
});

describe('toSafeErrorMessage', () => {
  it('returns the sanitised message of an Error', () => {
    expect(toSafeErrorMessage(new Error('Row for session abc-1 is missing required fields.')))
      .toBe('Row for a session is missing required fields.');
  });

  it('falls back to a generic message for an empty or non-text error', () => {
    expect(toSafeErrorMessage(new Error(''))).toBe('An unexpected error occurred.');
    expect(toSafeErrorMessage(undefined)).toBe('An unexpected error occurred.');
    expect(toSafeErrorMessage({})).toBe('An unexpected error occurred.');
  });
});

describe('GENERIC_ERROR_MESSAGE', () => {
  it('reassures that data stays saved', () => {
    expect(GENERIC_ERROR_MESSAGE).toContain('still saved');
  });
});

describe('chunk load errors (a tab left on an earlier version)', () => {
  it('recognises webpack, CSS and native dynamic-import failures', () => {
    const webpack = Object.assign(new Error('Loading chunk 4821 failed.\n(missing: https://example.test/_next/static/chunks/4821.abc.js)'), { name: 'ChunkLoadError' });
    expect(isChunkLoadError(webpack)).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk 12 failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://example.test/x.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError({ name: 'ChunkLoadError', message: '' })).toBe(true);
  });

  it('leaves other errors alone', () => {
    expect(isChunkLoadError(new Error('Failed to fetch'))).toBe(false);
    expect(isChunkLoadError(new Error('The file could not be written on this device'))).toBe(false);
    expect(isChunkLoadError('Loading chunk 1 failed')).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it('tells the person to reload instead of showing the raw error', () => {
    expect(toSafeErrorMessage(Object.assign(new Error('Loading chunk 7 failed.'), { name: 'ChunkLoadError' }))).toBe(APP_UPDATED_ELSEWHERE_MESSAGE);
    expect(APP_UPDATED_ELSEWHERE_MESSAGE).toMatch(/Reload/);
  });
});
