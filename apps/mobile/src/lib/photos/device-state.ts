/** Whether the photo device has registered, and stand-in native modules for tests (undefined in the app, always). */
import type { ScribePhotoNative } from '../../../modules/scribe-photo';
import type { BackupFlag } from './files';

export const deviceState: { registered: boolean; native: ScribePhotoNative | null | undefined; files?: BackupFlag | null } = { registered: false, native: undefined };
