import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/**
 * Writes `contents` to `fileName` in the cache dir (overwriting any previous
 * export) and opens the system share sheet. Dismissing the sheet resolves
 * normally, so it is not an error.
 */
export async function shareCsvFile(fileName: string, contents: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing is not available on this device');
  }
  const file = new File(Paths.cache, fileName);
  if (file.exists) file.delete();
  file.create();
  file.write(contents);
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    UTI: 'public.comma-separated-values-text',
    dialogTitle: 'Export games',
  });
}
