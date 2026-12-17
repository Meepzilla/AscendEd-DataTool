'use client';

import { APP_UPDATED_ELSEWHERE_MESSAGE, isChunkLoadError, toSafeErrorMessage } from './error-message';
import { KEY_PREFIX } from './storage-names';

/**
 * Saves a text file in the way that works on each platform:
 * - Android app: writes the file to a `shares` subdirectory of the app's cache and opens the share sheet (Drive, email, Files…).
 *   The Android WebView can't download files. The cache file is deleted after the share sheet closes, is
 *   cancelled, or errors, so exported student data is not left behind in the cache.
 * - Phones/tablets in a browser (iPad Home Screen app): the system share sheet ("Save to Files", AirDrop, Mail…).
 *   When the browser won't share the file it is downloaded instead: Chrome on Android refuses some file types
 *   (a backup's .json) with "Permission denied" even when canShare said yes, and refuses any share once the tap
 *   that started it is a few seconds old (a password-protected backup takes a moment to encrypt).
 * - Desktop browsers: a normal download.
 *
 * Returns false if the user cancelled the share sheet.
 */
export async function saveTextFile(fileName: string, text: string, mimeType = 'application/json'): Promise<boolean> {
  const safeFileName = (fileName.replace(/[/\\?%*:|"<>]/g, '_').replace(/^\.+/, '_') || 'export.txt');
  // Loaded on demand, so in a tab left on an earlier version after another tab updated the app this is the
  // first thing to fail: say so plainly (every export goes through here, whatever its caller shows).
  let Capacitor: typeof import('@capacitor/core').Capacitor;
  try {
    ({ Capacitor } = await import('@capacitor/core'));
  } catch (error) {
    throw isChunkLoadError(error) ? new Error(APP_UPDATED_ELSEWHERE_MESSAGE) : error;
  }
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    // Shares live in one cache subdirectory, which is all the FileProvider exposes (see file_paths.xml).
    const cachePath = `${SHARE_CACHE_DIR}/${safeFileName}`;
    try {
      await Filesystem.mkdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
    } catch {
      // The directory may already exist; the write below still decides whether the share can go ahead.
    }
    // The write itself used to run outside any try block, so a failure (storage full, no permission)
    // rejected with nothing catching it at this level. It is wrapped now: the caller gets a
    // sanitised error it can report, and nothing is left behind in the cache either way.
    let uri: string;
    try {
      ({ uri } = await Filesystem.writeFile({ path: cachePath, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 }));
    } catch (error) {
      throw new Error(`The file could not be written on this device: ${toSafeErrorMessage(error)}`);
    }
    try {
      await Share.share({ title: fileName, files: [uri] });
      return true;
    } catch (error) {
      if (isShareCancel(error)) return false;
      throw error;
    } finally {
      // Delete the cache file however the share ended (shared, cancelled, or failed). A failed delete
      // must never break the share or the download, so it is swallowed here.
      try {
        await Filesystem.deleteFile({ path: cachePath, directory: Directory.Cache });
      } catch {
        /* cache cleanup is best-effort */
      }
    }
  }

  const file = new File([text], fileName, { type: mimeType });
  const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
  if (isTouchDevice && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return true;
    } catch (error) {
      if (isShareCancel(error)) return false;
      // Not allowed to share (see above): download it instead.
    }
  }

  try {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    throw new Error(`The file could not be downloaded: ${toSafeErrorMessage(error)}`);
  }
  return true;
}

/**
 * Android app only: deletes any files left in the share cache. `saveTextFile` deletes its file when the share
 * sheet closes, but if the app is closed or killed while the sheet is open, that cleanup never runs and the
 * exported student data stays in the cache. Called on every page load, but sweeps only on the first load
 * after the app starts, when no share can be open. A later load in the same run (the reload that locks the
 * app as it is put away, or one after an update) can happen while a share sheet is open and the receiving
 * app (Drive, Gmail) has yet to read the file, so it leaves the cache alone. Session storage, which a
 * reload keeps and a fresh start of the app clears, tells the two apart.
 * Best-effort: does nothing in a browser, and a failure is ignored.
 */
export async function sweepShareCache(): Promise<void> {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return;
    if (!firstLoadThisRun()) return;
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.rmdir({ path: SHARE_CACHE_DIR, directory: Directory.Cache, recursive: true });
  } catch {
    /* no share cache yet, or it could not be removed: nothing to do */
  }
}

const SHARE_SWEEP_MARK = `${KEY_PREFIX}share_cache_swept`;

/** True only on the first page load since the app started (and marks it): see sweepShareCache. */
function firstLoadThisRun(): boolean {
  try {
    if (sessionStorage.getItem(SHARE_SWEEP_MARK)) return false;
    sessionStorage.setItem(SHARE_SWEEP_MARK, '1');
  } catch {
    /* session storage unavailable: sweep, as before */
  }
  return true;
}

/** Cache subdirectory Android shares are written to (and the only path the FileProvider exposes). */
export const SHARE_CACHE_DIR = 'shares';

function isShareCancel(error: unknown): boolean {
  const name = (error as { name?: string })?.name;
  const message = String((error as { message?: string })?.message ?? '');
  return name === 'AbortError' || /cancel/i.test(message);
}
