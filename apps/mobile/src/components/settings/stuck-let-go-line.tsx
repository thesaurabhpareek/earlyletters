import { useState } from 'react';
import { View } from 'react-native';
import { Button, ListSection, Text } from '@/components/ui';
import { announce } from '@/lib/a11y';
import { removeStuckLetGoNow } from '@/lib/capture/sweep';
import { copy } from '@/lib/copy';
import { stuckLetGoIds } from '@/lib/store';

const t = copy.listen;

/** Read once when Storage opens. A store that cannot be read shows nothing: the launch sweep keeps trying either way. */
function anyStuck(): boolean {
  try {
    return stuckLetGoIds().length > 0;
  } catch {
    return false;
  }
}

/**
 * NS-09-R6 (BL-1446): a recording the person let go whose delete has failed STUCK_AFTER_FAILURES times
 * (capture/let-it-go.logic.ts) is not left invisible. Storage shows one line, never a list or a count, however many
 * there are, and Remove now, which tries each once more through the launch sweep's own path
 * (sweep.ts removeStuckLetGoNow). The words are BL-925's (`copy.listen.letGoStuck`, `removeNowButton`,
 * `removeNowA11yHint`), the same ones Review would use, so the line reads the same wherever it shows.
 *  - When the try works the line and the button go. There is no "removed" line to say (no approved words), so
 *    nothing is announced; the page simply no longer shows it.
 *  - When it does not, the same line stays, as the words' note says, and is said again so a VoiceOver press is
 *    answered (iOS says nothing for a press that changes nothing on screen). It is not a live region: the line is
 *    there when Storage opens and does not change in place, so there is no change for a live region to read.
 * The line is muted text (the card's 4.5:1 muted token); Remove now is a visible, labelled button for Voice Control
 * and Switch Control. Touches no words and no transcript: it finishes a removal the person already confirmed.
 */
export function StuckLetGoLine() {
  const [stuck, setStuck] = useState(anyStuck);
  if (!stuck) return null;

  const removeNow = () => {
    if (removeStuckLetGoNow()) setStuck(false);
    else announce(t.letGoStuck);
  };

  return (
    <ListSection>
      <View className="gap-3 px-4 py-3">
        <Text variant="body" tone="muted">
          {t.letGoStuck}
        </Text>
        <View className="flex-row">
          <Button variant="quiet" size="sm" accessibilityHint={t.removeNowA11yHint} onPress={removeNow}>
            <Text>{t.removeNowButton}</Text>
          </Button>
        </View>
      </View>
    </ListSection>
  );
}
