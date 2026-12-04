/**
 * Someone else speaks (NS-16, BL-980): the build flag, this phone's names-used-before list and the Review hook. The
 * rules are in sign-as-other.logic.ts. Nothing here touches the network or Contacts (NS-16-R4): the list is this
 * phone's own typed names, in `settings`. Nothing here logs or tracks a name (PRIV-R10).
 */
import { useState, useSyncExternalStore } from 'react';
import { deleteSetting, getEntry, getSetting, setSetting } from '@/lib/store';
import {
  draftNameIsFor,
  parseDraftName,
  parseRecent,
  parseSignAsOtherFlag,
  rememberName,
  serializeDraftName,
  signAsOtherPaused,
  signatureForKeep,
  SIGN_AS_DRAFT_SETTING,
  SIGN_AS_RECENT_SETTING,
  type KeepSignature,
} from './sign-as-other.logic';

// Literal `process.env.EXPO_PUBLIC_SIGN_AS_OTHER` so Metro inlines it at bundle time. No eas.json profile sets it.
const BUILD_VALUE: boolean = parseSignAsOtherFlag(process.env.EXPO_PUBLIC_SIGN_AS_OTHER);
let testOverride: boolean | null = null;

/** Tests only. */
export function setSignAsOtherForTest(value: boolean | null): void {
  testOverride = value;
}

export const signAsOtherEnabled = (): boolean => testOverride ?? BUILD_VALUE;

/**
 * The signed config already on the phone (lib/remote `getRemoteConfig`); reading it makes no call. `subscribeRemoteConfig`
 * tells Review when a new signed config is in use; a reader without it gives no updates, and the next draw still reads.
 */
export type RemoteConfigLoad = () => {
  getRemoteConfig(): { killSwitches?: Readonly<Record<string, unknown>> | null } | null;
  subscribeRemoteConfig?(listener: () => void): () => void;
};

/**
 * lib/remote imports react-native, so it is loaded late, only once the build flag is on, the way
 * first-run/sign-in-pause.ts does it; Metro resolves the inline require when it bundles the app.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const loadRemote: RemoteConfigLoad = () => require('../remote') as ReturnType<RemoteConfigLoad>;
let loadOverride: RemoteConfigLoad | null = null;

/** Tests only. */
export function setSignAsOtherRemoteForTest(load: RemoteConfigLoad | null): void {
  loadOverride = load;
}

/** `killSwitches.signAsOther` is on. A config that cannot be read is not paused: a pause only hides (fail-open). */
export function signAsOtherPausedNow(load: RemoteConfigLoad = loadOverride ?? loadRemote): boolean {
  try {
    return signAsOtherPaused(load().getRemoteConfig());
  } catch {
    return false;
  }
}

/** The From card may be drawn: the build flag on and no remote pause. The pause is read only with the flag on. */
export const signAsOtherOffered = (): boolean => signAsOtherEnabled() && !signAsOtherPausedNow();

/** The pause as Review draws it: read only with the flag on, so with it off the config is never read. */
const pausedForReview = (): boolean => signAsOtherEnabled() && signAsOtherPausedNow();

/**
 * Hear a new signed config while Review is open: `useSyncExternalStore` over `subscribeRemoteConfig`, as lib/remote's
 * `useRemoteConfig` does for the content blocks, with lib/remote loaded late as above. With the flag off nothing is
 * loaded or heard, and a reader whose subscribe is missing or throws gives no updates, as reminders/library-days.ts
 * `watchLibraryDaysPause` does (the next draw still reads the pause). Never throws.
 */
function subscribePause(onChange: () => void): () => void {
  if (!signAsOtherEnabled()) return () => {};
  try {
    const remote = (loadOverride ?? loadRemote)();
    return remote.subscribeRemoteConfig?.(onChange) ?? (() => {});
  } catch {
    return () => {};
  }
}

/** The name typed for `draftId`, or '' when the store cannot be read: Review draws whatever the settings row does. */
function typedFor(draftId: string): string {
  try {
    return parseDraftName(getSetting(SIGN_AS_DRAFT_SETTING), draftId);
  } catch {
    return '';
  }
}

/** Names used before on this phone, most recent first. Never throws: a store that cannot be read has none. */
export function recentFromNames(): string[] {
  try {
    return parseRecent(getSetting(SIGN_AS_RECENT_SETTING));
  } catch {
    return [];
  }
}

/**
 * Sign-out forgets the list and any typed name (NS-16-R15; "a second account on the same phone never sees A's names
 * list"). Erase everything removes every setting, so it needs no call. Never throws.
 */
export function forgetFromNames(): void {
  for (const key of [SIGN_AS_RECENT_SETTING, SIGN_AS_DRAFT_SETTING]) {
    try {
      if (getSetting(key) !== null) deleteSetting(key);
    } catch {
      // Nothing to clear.
    }
  }
}

export type FromName = {
  /** The From control is drawn: the flag is on, `killSwitches.signAsOther` is not, and this is a draft not yet kept. */
  offered: boolean;
  /**
   * The flag is on and this is a draft not yet kept, but `killSwitches.signAsOther` hides the control (GAP-LOG A G-18):
   * a name already typed for the draft is shown as plain text and kept as its signature; none signs as the parent.
   */
  paused: boolean;
  typed: string;
  recent: readonly string[];
  /** How many times Keep was refused for a name over 30 characters (NS-16-R6); each one opens the sheet again. */
  refusals: number;
  setTyped: (value: string) => void;
  /** The name Review shows in "From {signsAs}". */
  shown: (parentSignsAs: string) => string;
  /** The signature Keep writes, or the refusal; checked before anything is written or uploaded. */
  signatureFor: (parentSignsAs: string) => KeepSignature;
  /** After a Keep that wrote the row: the typed name joins this phone's list, and this draft's copy goes (never another's). */
  kept: (signature: KeepSignature) => void;
};

/**
 * Review's From name. `draftId` is the draft before Keep; `keptEntryId` a letter already kept (words that arrived
 * later), whose stored signature is shown and never changed (NS-16-R17).
 */
export function useFromName(input: { draftId: string | null; keptEntryId: string | null }): FromName {
  const { draftId, keptEntryId } = input;
  // Read at each render and heard when a new signed config lands, so a pause that lands while Review is open hides the
  // card at once; what Review shows and what Keep writes come from the same `offered` and `paused`, both from this
  // render's read. With the flag on the draft's typed name is read whether or not paused: a pause hides the control and
  // never takes away a name already typed (G-18).
  const pausedNow = useSyncExternalStore(subscribePause, pausedForReview, pausedForReview);
  const draft = draftId !== null && keptEntryId === null && signAsOtherEnabled();
  const offered = draft && !pausedNow;
  const paused = draft && !offered;
  // Read during Review's render, so it never throws (BL-2328): a letter that cannot be read here has no stored name, and
  // Review shows the parent's for that render. Review passes `keptEntryId` only after its own read of the same letter
  // worked (review.tsx `later`), so this is a read failing straight after one that did not. Nothing is written from it
  // (NS-16-R17: a kept letter's signature is never changed).
  const [kept] = useState<string | null>(() => {
    if (!keptEntryId) return null;
    try {
      return getEntry(keptEntryId)?.authorSignsAs ?? null;
    } catch {
      return null;
    }
  });
  const [typed, setTypedState] = useState<string>(() => (draft && draftId ? typedFor(draftId) : ''));
  const [recent, setRecent] = useState<string[]>(() => (draft ? recentFromNames() : []));
  const [refusals, setRefusals] = useState(0);
  return {
    offered,
    paused,
    typed,
    recent,
    refusals,
    setTyped: (value) => {
      setTypedState(value);
      if (offered && draftId) setSetting(SIGN_AS_DRAFT_SETTING, serializeDraftName(draftId, value));
    },
    shown: (parent) => {
      if (kept) return kept;
      const s = signatureForKeep({ typed, parentSignsAs: parent, offered, paused });
      if (s.ok) return s.authorSignsAs;
      // Paused, the name Keep refuses is the one shown, so the refusal line under it reads true (BL-2350); with the
      // control shown its sheet holds the name, as before.
      return paused ? typed.trim() : parent;
    },
    signatureFor: (parent) => {
      const s = signatureForKeep({ typed, parentSignsAs: parent, offered, paused });
      if (!s.ok) setRefusals((n) => n + 1);
      return s;
    },
    kept: (s) => {
      if (!draft || !s.ok) return;
      try {
        if (s.other) {
          const next = rememberName(recentFromNames(), s.other);
          setSetting(SIGN_AS_RECENT_SETTING, JSON.stringify(next));
          setRecent(next);
        }
        // One slot holds one draft's name: only this draft's goes, so a name typed for another draft is still there at
        // that draft's own Keep, which matters most under the pause, where it cannot be typed again (G-18). The save's
        // drafts.remove clears this draft's slot too; this keeps the name from lingering whatever the Keep path.
        if (draftId && draftNameIsFor(getSetting(SIGN_AS_DRAFT_SETTING), draftId)) deleteSetting(SIGN_AS_DRAFT_SETTING);
      } catch {
        // The letter is kept; a list that cannot be written only means the name is not offered next time.
      }
    },
  };
}
