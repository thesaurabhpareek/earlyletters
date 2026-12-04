// BL-932 slice 2c: the letter page's picture is the page copy, and a copy that is not there yet is asked for and drawn
// when it is made (NS-37-R3, R8; Karma's ruling on #2408: no stored-copy fallback). Run with the hook stand-in, so the
// frame's states and effects run in Node. The fictional family is Asha.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredPhoto } from '../src/lib/photos/types';

vi.mock('react', async () => (await import('./helpers/mini-react')).reactStandIn);
vi.mock('react-native', () => ({ View: 'View', Image: 'Image', Alert: {}, AccessibilityInfo: {}, useWindowDimensions: () => ({ width: 390, height: 844 }) }));
vi.mock('@/components/ui/button', () => ({ Button: 'Button' }));
vi.mock('@/components/ui/text', () => ({ Text: 'Text' }));
vi.mock('@/components/ui/text-field', () => ({ TextField: 'TextField' }));
vi.mock('@/components/ui/error-line', () => ({ ErrorLine: 'ErrorLine' }));
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({}) }));
vi.mock('@/lib/a11y', () => ({ announce: () => {}, useIsAccessibilitySize: () => false, useTheme: () => ({ c: { mediaFrame: 'frame', surface: 'surface' } }) }));
vi.mock('@/lib/copy', () => ({ copy: {} }));
vi.mock('@/lib/photos/copy', () => ({ photos: { book: { letter: { missing: 'missing-line', missingRemove: 'missing-remove' } } } }));
vi.mock('@/lib/photos/words-setting', () => ({ photoWordsFieldsShown: () => true }));
vi.mock('@/lib/photos/failures', () => ({ clearPhotoNotSaved: () => {} }));
vi.mock('@/lib/photos/hooks', () => ({ usePhotoNotSaved: () => false, useLetterPhoto: () => null, usePictureCovered: () => false }));
vi.mock('@/lib/photos/attach', () => ({}));
vi.mock('@/lib/photos/flag', () => ({ photoSurfaces: () => ({}), photosBuildEnabled: () => true }));
vi.mock('@/lib/photos/pause', () => ({ photosPausedNow: () => false }));
vi.mock('@/lib/photos/undo-window', () => ({ createUndoTimer: () => ({}) }));
vi.mock('@/lib/photos/use-photo-pick', () => ({ usePhotoPick: () => ({}) }));
vi.mock('../src/components/photos/photo-frame', () => ({ PhotoFrame: 'PhotoFrame' }));
const dev = vi.hoisted(() => ({ onPhone: new Set<string>(), asked: [] as string[], storedGone: false, done: null as null | (() => void) }));
vi.mock('@/lib/photos/device', () => ({
  copyUri: (p: { mediaId: string }, edge: number) => `file:///d/${p.mediaId}-${edge}.jpg`,
  copyOnPhone: (p: { mediaId: string }, edge: number) => dev.onPhone.has(`${p.mediaId}-${edge}`),
  photoDeps: () => ({}),
  pickedFilesPort: () => ({}),
  remakeCopies: (p: { mediaId: string }) => {
    dev.asked.push(p.mediaId);
    return dev.storedGone ? null : new Promise<void>((ok) => (dev.done = ok));
  },
}));

import { renderHook } from './helpers/mini-react';
import { PictureFrame } from '../src/components/photos/letter-photo';

type El = { type: unknown; key: string | null; props: Record<string, any> };
const photo: StoredPhoto = { entryId: 'e1', mediaId: 'm1', ext: 'jpg', bytes: 1, sha256: 'x', width: 4, height: 3, text: 'Asha at the beach', place: null, addedAt: '2026-12-04T09:00:00Z', deletedAt: null };
const frame = () => renderHook(() => PictureFrame({ photo, own: true, width: 300, height: 225 }) as unknown as El);
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  dev.onPhone.clear();
  dev.asked.length = 0;
  dev.storedGone = false;
  dev.done = null;
});

describe('[NS-37-R8][NS-37-R3] the letter page draws the page copy, and one not made yet is asked for and swapped in', () => {
  it('[NS-37-R8] a page copy on the phone is drawn at once, from the page copy, and nothing is asked for', () => {
    dev.onPhone.add('m1-1280');
    const run = frame();
    const el = run.result.current;
    expect([el.type, el.props.uri, el.props.waiting, el.props.testID]).toEqual(['PhotoFrame', 'file:///d/m1-1280.jpg', false, 'letter.photo.frame']);
    expect(dev.asked).toEqual([]);
    run.unmount();
  });

  it('[NS-37-R3] Karma\'s ruling on #2408: a page copy not there at first view is asked for at once, the blank box shows, and the copy is drawn when it is made', async () => {
    const run = frame();
    expect(dev.asked).toEqual(['m1']); // asked for on first view, not after a failed draw
    const before = run.result.current;
    expect([before.type, before.props.uri, before.props.waiting]).toEqual(['PhotoFrame', 'file:///d/m1-1280.jpg', true]); // the frame's own blank box, never the stored copy
    dev.onPhone.add('m1-1280');
    dev.done!();
    await flush();
    const after = run.result.current;
    expect([after.type, after.props.uri, after.props.waiting]).toEqual(['PhotoFrame', 'file:///d/m1-1280.jpg', false]);
    expect(after.key).not.toBe(before.key); // a new frame, so an earlier failed draw is tried again
    expect(dev.asked).toEqual(['m1']);
    run.unmount();
  });

  it('[NS-37-R3] a copy that fails to draw is asked for again and drawn when made; the "not on this phone" box does not show', async () => {
    dev.onPhone.add('m1-1280');
    const run = frame();
    run.result.current.props.onMissing(); // the copy did not draw (an iPhone restore, a sweep)
    expect(dev.asked).toEqual(['m1']);
    expect(run.result.current.props.testID).toBe('letter.photo.frame');
    expect(run.result.current.props.waiting).toBe(true);
    const failedKey = run.result.current.key;
    dev.done!();
    await flush();
    expect([run.result.current.props.waiting, run.result.current.key !== failedKey]).toEqual([false, true]);
    // Once per visit: a copy that was made and still does not draw keeps the blank box, with no second ask.
    run.result.current.props.onMissing();
    expect([run.result.current.props.waiting, dev.asked]).toEqual([true, ['m1']]);
    run.unmount();
  });

  it('[NS-37-R3] a picture whose stored copy is gone shows the "not on this phone" box with its Remove, at first view or after a failed draw', () => {
    dev.storedGone = true;
    const first = frame();
    expect(first.result.current.props.testID).toBe('letter.photo.missing');
    expect(JSON.stringify(first.result.current.props.children)).toContain('letter.photo.missingRemove');
    first.unmount();
    dev.onPhone.add('m1-1280');
    const later = frame();
    expect(later.result.current.props.testID).toBe('letter.photo.frame');
    later.result.current.props.onMissing();
    expect(later.result.current.props.testID).toBe('letter.photo.missing');
    later.unmount();
  });
});

describe('[NS-37-R3] the frame\'s blank box while its copy is made', () => {
  it('[NS-37-R3] a frame whose copy is being made draws its blank box, named with the parent\'s words; drawn again, it shows the copy', async () => {
    const { PhotoFrame: Real } = await vi.importActual<typeof import('../src/components/photos/photo-frame')>('../src/components/photos/photo-frame');
    const draw = (waiting: boolean) => renderHook(() => Real({ uri: 'file:///d/m1-1280.jpg', label: 'Asha at the beach', waiting, testID: 'letter.photo.frame' }) as unknown as El);
    const blank = draw(true).result.current;
    expect([blank.props.testID, blank.props.accessibilityLabel, blank.props.children]).toEqual(['letter.photo.frame.blank', 'Asha at the beach', undefined]);
    const shown = draw(false).result.current;
    expect([shown.props.testID, shown.props.children.props.source]).toEqual(['letter.photo.frame', { uri: 'file:///d/m1-1280.jpg' }]);
  });
});
