import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { Button, ListRow, ListSection, Text, ToggleRow } from '@/components/ui';
import { copy, fill } from '@/lib/copy';
import {
  allowCellular,
  cancelPack,
  ensurePack,
  removePack,
  setAllowCellular,
  storageBytes,
  usePacks,
  type InstalledPack,
  type PackProgress,
} from '@/lib/packs';
import { formatBytes, packName, packsCopy as t } from '@/lib/packs/copy';
import { getPackManifest } from '@/lib/remote';
import { announce } from '@/lib/a11y';
import { track } from '@/lib/analytics/track';
import { languagesInUse, packsShownAsLanguages, SpeechRow } from '@/components/settings/speech-row';
import { speechSettingsCopy } from '@/lib/models/copy';
import { stuckLetGoShown, removeStuckNow } from '@/lib/capture/sweep';
import { useWordsTick } from '@/lib/transcription-queue/use-words';

/**
 * Settings > Storage (founder decision 15): what is downloaded, how big, and
 * a way to remove it. Downloads in progress show their state with Stop and
 * Try again. Letters and recordings never appear here and are never touched
 * (they live in Documents, not in the packs folder). One exception (NS-09-R6, BL-1446): a recording you let go whose
 * delete has failed 3 times shows as one state line and Remove now, which tries once more. Never a list, a count, a
 * name or a date: the line is the same for one recording or five.
 *
 * Reached from a Settings row (the coordinator adds it to settings/index.tsx).
 *
 * Language download lives only here (settings-ia.md 4, 8 Nov 2026): one row per spoken language in use, first, with
 * Download or Remove (components/settings/speech-row.tsx, moved from Recordings). The packs those rows stand for (the
 * speech model and the listening detector) are not listed again under Downloaded, so a language is never said twice.
 */

const ACTIVE: PackProgress['phase'][] = ['queued', 'waiting_for_wifi', 'downloading', 'verifying', 'installing', 'cancelled', 'failed'];

function nameFor(id: string): string {
  const entry = getPackManifest()?.packs.find((e) => e.id === id);
  return entry ? packName(entry) : (t.names[id] ?? id);
}

function progressLine(p: PackProgress): string {
  const phase = (t.phases as Record<string, string>)[p.phase] ?? t.phases.downloading;
  if (p.phase === 'failed' || p.phase === 'cancelled') return p.failure ? (t.failures[p.failure] ?? t.failures.generic) : phase;
  if (p.phase === 'downloading' && p.bytesTotal > 0) return `${phase}, ${fill(t.sizeOf, { n: formatBytes(p.bytesDone), count: formatBytes(p.bytesTotal) })}`;
  return phase;
}

/**
 * One pack's progress line. The phase is spoken when it changes (VoiceOver ignores accessibilityLiveRegion on iOS);
 * the running byte count is not, so a download does not talk over the screen reader every tick.
 */
function ProgressLine({ pack }: { pack: PackProgress }) {
  const line = progressLine(pack);
  const phaseLine = progressLine({ ...pack, bytesDone: 0, bytesTotal: 0 });
  useEffect(() => {
    announce(phaseLine);
  }, [phaseLine]);
  return (
    <Text variant="footnote" accessibilityLiveRegion="polite">
      {line}
    </Text>
  );
}

function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      className="h-1.5 overflow-hidden rounded-full bg-secondary">
      <View className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
    </View>
  );
}

export default function Storage() {
  const { installed, progress } = usePacks();
  const [cellular, setCellular] = useState(allowCellular);
  const used = storageBytes();
  const [stuck, setStuck] = useState(stuckLetGoShown);
  useWordsTick();
  const languages = languagesInUse();
  const asLanguages = packsShownAsLanguages(languages);
  const listed = installed.filter((p) => !asLanguages.has(p.id));
  const installedIds = new Set(installed.map((p) => p.id));
  // A failed or stopped background update of an installed pack is not shown: the installed version keeps working.
  // A language's own downloads show on its row (progress in place of the size), not again under In progress.
  const inFlight = Object.values(progress).filter(
    (p) => !asLanguages.has(p.id) && ACTIVE.includes(p.phase) && !(installedIds.has(p.id) && (p.phase === 'failed' || p.phase === 'cancelled')),
  );

  const confirmRemove = (pack: InstalledPack) => {
    Alert.alert(t.confirmTitle, t.confirmBody, [
      { text: t.confirmKeepButton, style: 'cancel' },
      { text: t.confirmRemoveButton, style: 'destructive', onPress: () => void removePack(pack.id) },
    ]);
  };

  return (
    <ScrollView contentContainerClassName="gap-7 px-5 pb-12 pt-4" contentInsetAdjustmentBehavior="automatic">
      <Stack.Screen options={{ title: t.title }} />
      <Text variant="subhead" tone="muted">
        {t.intro}
      </Text>

      {stuck && (
        <ListSection>
          <View className="flex-row items-center gap-3 px-4 py-3">
            <View className="flex-1">
              <Text variant="body">{copy.listen.letGoStuck}</Text>
            </View>
            <Button variant="quiet" size="sm" accessibilityHint={copy.listen.removeNowA11yHint} onPress={() => setStuck(removeStuckNow())}>
              <Text>{copy.listen.removeNowButton}</Text>
            </Button>
          </View>
        </ListSection>
      )}

      <ListSection title={speechSettingsCopy.title} footer={speechSettingsCopy.footer}>
        {languages.map((lang) => (
          <SpeechRow key={lang} language={lang} />
        ))}
      </ListSection>

      {inFlight.length > 0 && (
        <ListSection title={t.inProgressTitle}>
          {inFlight.map((p) => (
            <View key={p.id} className="gap-2 px-4 py-3">
              <Text variant="body">{nameFor(p.id)}</Text>
              <ProgressLine pack={p} />
              {p.phase === 'downloading' && <ProgressBar done={p.bytesDone} total={p.bytesTotal} />}
              <View className="flex-row gap-2">
                {p.phase === 'downloading' || p.phase === 'queued' || p.phase === 'waiting_for_wifi' ? (
                  <Button variant="quiet" size="sm" onPress={() => cancelPack(p.id)}>
                    <Text>{t.stopButton}</Text>
                  </Button>
                ) : (
                  <Button variant="quiet" size="sm" onPress={() => void ensurePack(p.id, { requireLatest: true, allowCellularOnce: true })}>
                    <Text>{t.retryButton}</Text>
                  </Button>
                )}
              </View>
            </View>
          ))}
        </ListSection>
      )}

      <ListSection title={t.downloadedTitle} footer={t.keepNote}>
        {installed.length === 0 ? (
          <ListRow title={t.empty} />
        ) : (
          [
            <ListRow key="total" title={t.totalLabel} trailing={formatBytes(used.installed + used.partial)} />,
            ...listed.map((p) => (
              <View key={p.id} className="flex-row items-center gap-3 pr-2">
                <View className="flex-1">
                  <ListRow title={packName(p)} subtitle={formatBytes(p.bytes)} />
                </View>
                <Button variant="destructive" size="sm" accessibilityLabel={fill(t.removeA11y, { name: packName(p) })} onPress={() => confirmRemove(p)}>
                  <Text>{t.removeButton}</Text>
                </Button>
              </View>
            )),
          ]
        )}
      </ListSection>

      <ListSection footer={t.cellularHelp}>
        <ToggleRow
          title={t.cellularTitle}
          value={cellular}
          onValueChange={(v) => {
            setCellular(v);
            setAllowCellular(v);
            track('me:setting_update', { key: 'pack_cellular' });
          }}
        />
      </ListSection>
    </ScrollView>
  );
}
