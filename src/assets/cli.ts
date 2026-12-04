import { downloadChampionAssets } from './download.ts';
import type { DownloadOptions } from './download.ts';

export type CliOptions = DownloadOptions & {
  log?: (line: string) => void;
  logError?: (line: string) => void;
};

/** Runs the download and returns the process exit code (0 ok, 1 failure). */
export async function runCli(options: CliOptions): Promise<number> {
  const log = options.log ?? console.log;
  const logError = options.logError ?? console.error;
  try {
    const result = await downloadChampionAssets(options);
    log(
      `Champion assets ready: Data Dragon ${result.version}, ${result.total} icons ` +
        `(${result.downloaded} downloaded, ${result.skipped} skipped) in ${options.outDir}`,
    );
    return 0;
  } catch (error) {
    logError(`Champion assets failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}
