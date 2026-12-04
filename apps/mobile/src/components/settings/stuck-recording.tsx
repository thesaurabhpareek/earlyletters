import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Text } from '@/components/ui';
import { announce } from '@/lib/a11y';
import { finishLetGo } from '@/lib/capture/sweep';
import { feedbackFor, removeNow, STUCK_AFTER_FAILURES } from '@/lib/capture/stuck-recording.logic';
import { copy } from '@/lib/copy';
import { stuckLetGoIds, subscribeTo } from '@/lib/store';

/**
 * Storage's one line for a recording that will not delete (NS-09-R6, BL-1446; ruling D-27). Nothing shows until a
 * let-go delete has failed STUCK_AFTER_FAILURES times. Then the line `listen.letGoStuck` and a Remove now button, which
 * tries once more (stuck-recording.logic.ts). Never a list or a count, and no accessibility label, log or event names
 * the recording, the book, the child or a date: the button's label is its visible text and the hint is the shared one.
 * If Remove now does not finish, the same words stay and the failure only moves the local counter.
 */
function readStuck(): string[] {
  try {
    return stuckLetGoIds(STUCK_AFTER_FAILURES);
  } catch {
    return []; // a store that cannot say shows nothing; the launch sweep still tries
  }
}

export function StuckRecording({ onCleared }: { onCleared?: () => void }) {
  const [ids, setIds] = useState<string[]>(readStuck);
  const refresh = useCallback(() => setIds(readStuck()), []);
  useEffect(() => subscribeTo('drafts', refresh), [refresh]);

  if (ids.length === 0) return null;
  const t = copy.listen;
  const press = () => {
    // The deletes are synchronous file calls, so one press runs to the end before the next can start.
    const result = removeNow(ids, finishLetGo);
    refresh();
    // VoiceOver ignores live regions on iOS, so say it: the same line again if the recording is still there, and
    // hand focus to the screen when the line is gone (no new words either way).
    if (feedbackFor(result) === 'say-line') announce(t.letGoStuck);
    else onCleared?.();
  };
  return (
    <View testID="storage.letGoStuck" className="gap-2 px-1">
      <Text variant="body" accessibilityRole="text">
        {t.letGoStuck}
      </Text>
      <View className="flex-row">
        <Button
          variant="quiet"
          size="sm"
          testID="storage.removeNow"
          accessibilityLabel={t.removeNowButton}
          accessibilityHint={t.removeNowA11yHint}
          onPress={press}>
          <Text>{t.removeNowButton}</Text>
        </Button>
      </View>
    </View>
  );
}
