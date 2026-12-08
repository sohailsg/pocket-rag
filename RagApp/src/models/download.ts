// Runs catalog downloads one after another and reports progress (plan Phase 4). Native side: ModelFiles.download.
import {DeviceEventEmitter} from 'react-native';
import {cancelModelDownload, downloadModelFile} from './files';
import {downloadUrl, totalBytes, type CatalogEntry} from './catalog';
import {formatBytes} from './names';

export type Progress = {entry: CatalogEntry; index: number; count: number; fileDone: number; allDone: number; allTotal: number};

/** "Downloading the chat model (2 of 3): 512 MB of 1.11 GB, 46%" */
export function progressText(p: Progress): string {
  const pct = p.allTotal ? Math.floor((p.allDone / p.allTotal) * 100) : 0;
  const what = p.entry.kind === 'chat' ? 'chat model' : p.entry.kind === 'search' ? 'search model' : 'voice input model';
  return `Downloading the ${what} (${p.index + 1} of ${p.count}): ${formatBytes(p.fileDone)} of ${formatBytes(p.entry.bytes)}, ${pct}% overall`;
}

/** Plain words for the native error codes (ModelFilesModule.download). */
export function downloadError(code: string | undefined, message: string): string {
  switch (code) {
    case 'E_CANCELLED':
      return 'Stopped. Tap Download to continue where it left off.';
    case 'E_SPACE':
      return `Not enough free space on the phone. ${message}`;
    case 'E_SHA':
      return 'The downloaded file was damaged and has been removed. Tap Download to try again.';
    default:
      return `The download stopped: ${message}. Check the connection and tap Download to continue.`;
  }
}

let current: string | null = null;

/** Downloads in order; resolves when all are installed. A cancelled or failed file rejects; finished files stay. */
export async function downloadAll(entries: CatalogEntry[], onProgress: (p: Progress) => void): Promise<void> {
  const allTotal = totalBytes(entries);
  let before = 0;
  for (const [index, entry] of entries.entries()) {
    const report = (fileDone: number) => onProgress({entry, index, count: entries.length, fileDone, allDone: before + fileDone, allTotal});
    const sub = DeviceEventEmitter.addListener('ModelDownload', (e: {id: string; done: number}) => {
      if (e.id === entry.id) {
        report(e.done);
      }
    });
    current = entry.id;
    report(0);
    try {
      await downloadModelFile(entry.id, downloadUrl(entry), entry.sha256, entry.file, entry.bytes);
    } catch (e: any) {
      throw new Error(downloadError(e?.code, e?.message ?? String(e)));
    } finally {
      sub.remove();
      current = null;
    }
    before += entry.bytes;
    report(entry.bytes);
  }
}

/** Stops the running download; its partial file is kept so the next attempt resumes. */
export const cancelDownloads = () => (current ? cancelModelDownload(current) : Promise.resolve(false));
