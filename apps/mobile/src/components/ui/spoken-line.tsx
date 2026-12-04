// web: none (announce speaks on web) | android: this file
/**
 * SpokenLine (BL-2387): a line a page says on a change, for TalkBack as well as VoiceOver.
 *
 * `announce` (lib/a11y) does nothing on Android, so a line a page only announces is never heard there. `useSpoken`
 * returns `speak`: on iOS and web it is `announce` (with the app's gate: never over a letter, never into a take); on
 * Android it puts the line in `SpokenLine`, a one-pixel Text in a polite live region, keyed by a count so each line
 * is a new node that TalkBack reads, even when the same words come twice.
 *
 * It says exactly what VoiceOver hears and when: nothing shows until `speak` runs, so nothing is read on arrival, and
 * a line already carried by a live region on screen (a toast, a state block) must not also be passed to `speak`.
 * The node is not hidden from the tree, so TalkBack can reach it; it carries no words of its own.
 */
import { useCallback, useState } from 'react';
import { Platform, type TextStyle } from 'react-native';
import { announce } from '@/lib/a11y';
import { Text } from './text';

/** The last line said on Android, with a count so a repeat is a new node. */
export type Spoken = { n: number; text: string } | null;

const ONE_PIXEL: TextStyle = { position: 'absolute', width: 1, height: 1, overflow: 'hidden' };

/** `[spoken, speak]`: draw `<SpokenLine spoken={spoken} />` once on the page, and call `speak` where it announced. */
export function useSpoken(): [Spoken, (line: string) => void] {
  const [spoken, setSpoken] = useState<Spoken>(null);
  const speak = useCallback((line: string) => {
    if (!line) return;
    if (Platform.OS === 'android') setSpoken((s) => ({ n: (s?.n ?? 0) + 1, text: line }));
    else announce(line);
  }, []);
  return [spoken, speak];
}

/** Android only: the last spoken line, read by TalkBack from its polite live region. Nothing before the first. */
export function SpokenLine({ spoken, testID }: { spoken: Spoken; testID?: string }) {
  if (Platform.OS !== 'android' || !spoken) return null;
  return (
    <Text key={spoken.n} accessibilityLiveRegion="polite" style={ONE_PIXEL} testID={testID}>
      {spoken.text}
    </Text>
  );
}
