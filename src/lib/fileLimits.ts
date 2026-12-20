const MB = 1_000_000;

export const MAX_FILES = 20_000;
export const MAX_TEXT_BYTES = 5 * MB;
export const MAX_BINARY_BYTES = 25 * MB;
export const MAX_TOTAL_BYTES = 250 * MB;
export const MAX_ZIP_BYTES = 200 * MB;

export function formatBytes(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < MB) return `${Number((bytes / 1_000).toFixed(1))} KB`;
  return `${Number((bytes / MB).toFixed(2))} MB`;
}
