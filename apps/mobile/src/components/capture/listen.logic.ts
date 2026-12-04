/**
 * Listen's pure parts (EXPERIENCE_PASS_2026-10 S11, S12, S13 and section 5.8 rows 1 to 4, package P4). No React
 * Native import, so they are unit tested in Node (test/listen.test.ts); app/listen.tsx draws them.
 *
 * One room, five moments (S11, S12):
 *
 *   phase      what is on screen
 *   ready      Listening at rest: "To {child}", the audience line, the prompt if the take started from one, the red
 *              circle at rest with no aura (it is the start control, "Start recording"), "Tap the red circle and
 *              talk.", Close at the top right. No clock. The microphone is not touched until the tap (S12).
 *   asking     the same room while iOS asks for the microphone and the take starts (after the tap on Speak or on the
 *              circle); no Close and no hint in this short moment, since there is nothing to tap
 *   recording  the aura moves with the voice; the clock in `headline`, tabular, textMuted (a recording screen is not a
 *              timer); "Listening." and its hint; Pause and Finish; Let it go
 *   paused     the same, the aura at rest; "Paused."; Keep talking and Finish
 *   finishing  the take is being kept; the aura releases (breath.releaseMs) as Review dissolves in (5.8 row 4)
 *
 * While a take is recording or paused a tap on the red circle pauses or keeps talking (`discPauses`, BL-417).
 *
 * Controls never move between moments (MOTION principle 2, 5.8 rule 3): Pause and Finish hold their place from the
 * first frame (disabled before a take exists) and Let it go keeps its slot even when it is not offered.
 *
 * Before any of these, the first tap on Speak meets our own short primer while iOS has not yet asked for the
 * microphone (`permissionStep`, SR-C-05); "Continue" then opens the iOS question.
 *
 * VoiceOver never speaks into a take (`createListenAnnouncer`, SR-C-02, B2-21): every announcement is dropped or held
 * while the recorder is capturing, and a held one is spoken once it has stopped.
 *
 * Three causes, three screens (S13). `startBlocker` runs before the microphone: permission off, then a full phone.
 * `startFailure` names a start that threw: a take already running ends as an interruption and is kept; otherwise,
 * with permission granted, the microphone is busy (a call or another app holds the audio session), never "off".
 */
import { roomToRecord } from '@/lib/capture/free-space';
import type { StopReason } from '@/lib/capture/recorder';

/** A start that cannot go ahead (S13): the microphone is off, in use, or the phone is full. */
export type MicProblem = 'denied' | 'busy' | 'full';

/** The moments of the room itself (S11, S12). */
export type RoomPhase = 'ready' | 'asking' | 'recording' | 'paused' | 'finishing';

/** Our own short note before the iOS microphone question (SR-C-05, F04-REQ-034): its own screen, before any take. */
export type PrimerPhase = 'primer';

export type ListenPhase = RoomPhase | MicProblem | PrimerPhase;

/** The microphone permission as expo-audio reports it (`PermissionResponse`): only the fields this screen reads. */
export type MicPermission = { granted: boolean; status?: string };

/**
 * What the first step of a start does with the microphone permission (SR-C-05, F04-REQ-034, F04-REQ-047).
 *
 *   go      already allowed: start the take
 *   primer  iOS has not asked yet and our note has not been shown for this start: show the primer, ask nothing
 *   ask     ask iOS (after the primer, or when iOS already answered: then it returns at once and a no is "off")
 *
 * The primer is tied to the iOS answer, not to a stored flag: it shows exactly while iOS would still ask, so the
 * first tap on Speak always meets it and no later tap does.
 */
export type PermissionStep = 'go' | 'primer' | 'ask';

export function permissionStep(perm: MicPermission, primed: boolean): PermissionStep {
  if (perm.granted) return 'go';
  if (perm.status === 'undetermined' && !primed) return 'primer';
  return 'ask';
}

/**
 * The start path, from the tap to a live take (SR-C-05 primer, S13 blockers, SR-C-02 gate). Pure: every effect is
 * injected, so the screen closing at any await is tested in Node (test/listen-voiceover.test.ts).
 *
 * The screen can close at any await (the iOS microphone prompt, the audio session, the draft write). After each one,
 * `alive()` is asked again:
 *   - gone before the gate is opened: nothing is opened (openTake never runs after unmount)
 *   - gone after the gate opened but before the take began: the gate is closed and the session put back to idle
 *   - gone after the take began: the gate is closed at once, then the take is kept (finalized) as any exit does
 * So a screen that closes during a start can never leave the app silent (Review B on #523).
 */
export type StartDeps = {
  alive: () => boolean;
  getPermission: () => Promise<MicPermission>;
  requestPermission: () => Promise<MicPermission>;
  freeBytes: () => number | null;
  /** The start haptic: before the session activates, since iOS mutes haptics while recording. */
  pressHaptic: () => void;
  setRecordingMode: () => Promise<void>;
  setIdleMode: () => Promise<void>;
  openTake: () => number;
  closeTake: (token: number | null) => void;
  /** The screen keeps the token, so its failure path and exits can close it. */
  onToken: (token: number) => void;
  begin: () => Promise<{ id: string }>;
  /** Keep a take that began after the screen had gone (finalize with reason `dismiss`). */
  keepOrphan: (draftId: string) => void;
};

export type StartOutcome =
  | { kind: 'primer' }
  | { kind: 'blocked'; problem: MicProblem }
  | { kind: 'gone' }
  | { kind: 'live'; token: number; draftId: string };

export async function startTake(d: StartDeps, primed: boolean): Promise<StartOutcome> {
  // Our own short primer first, while iOS has not asked yet (F04-REQ-034); iOS asks only after Continue.
  const current = await d.getPermission();
  if (!d.alive()) return { kind: 'gone' };
  const step = permissionStep(current, primed);
  if (step === 'primer') return { kind: 'primer' };
  const perm = step === 'ask' ? await d.requestPermission() : current;
  if (!d.alive()) return { kind: 'gone' }; // closed while the iOS prompt was up: nothing is opened
  // Off, then a phone with no room for a take: each says its own cause (S13). Nothing is written for either.
  const problem = startBlocker({ granted: perm.granted, freeBytes: d.freeBytes() });
  if (problem) return { kind: 'blocked', problem };
  d.pressHaptic();
  // Silent from before the audio session and the microphone go live: `starting` is ON.
  const token = d.openTake();
  d.onToken(token);
  await d.setRecordingMode();
  if (!d.alive()) {
    d.closeTake(token);
    await d.setIdleMode().catch(() => {});
    return { kind: 'gone' };
  }
  const draft = await d.begin();
  if (!d.alive()) {
    d.closeTake(token); // at once: the screen is gone, so nothing may keep the app silent
    d.keepOrphan(draft.id);
    return { kind: 'gone' };
  }
  return { kind: 'live', token, draftId: draft.id };
}

/* ------------------------------------------------------------------ */
/* Nothing spoken into a take (SR-C-02, F04-REQ-040, F04-REQ-041, B2-21) */
/* ------------------------------------------------------------------ */

/** What decides whether VoiceOver may speak: the room's moment and whether the recorder is capturing right now. */
export type SpeakState = { phase: ListenPhase; capturing: boolean };

/**
 * VoiceOver may speak only while no take is capturing sound. `recording` never may; `paused` (and every other moment)
 * may only once the recorder itself has stopped capturing, since iOS can still be writing for a moment after pause.
 * Without headphones, anything VoiceOver says while capturing ends up in the letter (B2-21, never waived).
 */
export function maySpeak(s: SpeakState): boolean {
  return s.phase !== 'recording' && !s.capturing;
}

/** While capturing: `drop` forgets the message (it is about the take in progress); `hold` keeps it for the next stop. */
export type WhenCapturing = 'drop' | 'hold';

export type ListenAnnouncer = {
  /** Speak now if nothing is capturing; otherwise drop or hold it. */
  say(message: string, s: SpeakState, whenCapturing?: WhenCapturing): void;
  /** Call on every recorder status: speaks a held message once capturing has stopped; a resumed take drops it. */
  settle(s: SpeakState): void;
  /** Leaving the screen: a held message is never spoken elsewhere. */
  clear(): void;
};

/**
 * Every announcement Listen makes goes through this gate (listen.tsx never calls AccessibilityInfo itself), so no
 * announcement is ever emitted while a take is recording. Only the newest held message is kept.
 */
export function createListenAnnouncer(speak: (message: string) => void): ListenAnnouncer {
  let held: string | null = null;
  /** The moment a held line belongs to: it is spoken only if the room is still in that moment. */
  let heldIn: ListenPhase | null = null;
  return {
    say(message, s, whenCapturing = 'drop') {
      if (!message) return;
      if (maySpeak(s)) {
        held = null;
        speak(message);
      } else if (whenCapturing === 'hold') {
        held = message;
        heldIn = s.phase;
      }
    },
    settle(s) {
      if (held === null) return;
      if (s.phase !== heldIn) {
        // The room moved on (resumed, or Finish on the way to Review): "Paused." is no longer true, so it is dropped.
        held = null;
        return;
      }
      if (maySpeak(s)) {
        const m = held;
        held = null;
        speak(m);
      }
    },
    clear() {
      held = null;
    },
  };
}

export function isMicProblem(phase: ListenPhase): phase is MicProblem {
  return phase === 'denied' || phase === 'busy' || phase === 'full';
}

/**
 * BL-432: the length at which Listen says, calmly, that this is a long take. Nothing stops and nothing is cut: the take
 * keeps recording, and the line only says Finish is there when they want it. (Whole-file VAD is fine to 30 minutes;
 * past it the planner windows the audio, docs/tdd/03-audio-transcription.md.)
 */
export const LONG_TAKE_MS = 30 * 60 * 1000;

/** True once a take has run 30 minutes, while it is recording or paused. Never in any other room, never on a bad clock. */
export function longTakeNotice(phase: ListenPhase, ms: number): boolean {
  return (phase === 'recording' || phase === 'paused') && Number.isFinite(ms) && ms >= LONG_TAKE_MS;
}

/** "1:05": the running clock while recording. Whole seconds, rounded down, so it never runs ahead of the take. */
export function elapsedClock(ms: number): string {
  const s = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export type AuraLook = 'ready' | 'listening' | 'paused' | 'processing';

/** What the room shows in each moment (S11, S12). */
export function listenRoom(phase: RoomPhase): {
  /**
   * Close at the top right: only at rest, before anything has started. Not while iOS asks or the take is starting,
   * so no take can begin behind a closed screen (a take that does is still kept: listen.tsx finalizes it).
   */
  close: boolean;
  /** The red circle is the start control ("Start recording"), and nothing is recording. */
  startControl: boolean;
  aura: AuraLook;
  /** The clock: only once a take exists. */
  clock: boolean;
  /** The line under the circle. */
  line: 'readyHint' | 'listening' | 'paused' | 'none';
  /** Paused only: the note that a lock ends the take (BL-1787; the screen stays awake only while recording, D-087). */
  lockNote: boolean;
  /** Pause and Finish can be pressed (they are on screen in every moment, disabled before a take). */
  controls: boolean;
  /** "Let it go" is offered (its slot is kept either way). */
  discard: boolean;
} {
  const before = phase === 'ready' || phase === 'asking';
  return {
    close: phase === 'ready',
    startControl: phase === 'ready',
    aura: before ? 'ready' : phase === 'recording' ? 'listening' : phase === 'paused' ? 'paused' : 'processing',
    clock: !before,
    line: phase === 'ready' ? 'readyHint' : phase === 'asking' ? 'none' : phase === 'paused' ? 'paused' : 'listening',
    lockNote: phase === 'paused',
    controls: phase === 'recording' || phase === 'paused',
    // Never while finishing (BL-563): the take is being kept, and the only control left must not be the one that
    // deletes it.
    discard: phase === 'recording' || phase === 'paused',
  };
}

/**
 * BL-417: the red circle is the Pause target while a take is recording or paused. A tap on it runs the same toggle as
 * the Pause / Keep talking button, so it pauses a live take and keeps talking from a paused one. At rest it is the
 * start control instead (`startControl`, S12), and while iOS asks or the take is being kept it does nothing. Never both
 * at once, and only while Pause and Finish can be pressed (`controls`).
 */
export function discPauses(phase: ListenPhase): boolean {
  return phase === 'recording' || phase === 'paused';
}

/**
 * The disc takes over from the start control in the same place, so a quick second tap on the start circle would pause
 * the take it just began. A tap on the disc counts only once it has been showing for DISC_ARM_MS (BL-417).
 */
export const DISC_ARM_MS = 600;
export function discTapCounts(shownAt: number, now: number): boolean {
  return now - shownAt >= DISC_ARM_MS;
}

/**
 * Every accessibility label the room exposes while a take can be live (07 quality bar: no Listen element changes its
 * label while a take is live; F04-REQ-041). VoiceOver re-reads a focused element whose label changes, so while the
 * recorder captures each label keeps the value it had when capture began (or, for an element that appeared during the
 * take, the first value it showed). They catch up once capture stops.
 *
 *   clock       the elapsed time ("1 min 5 s recorded"); also Finish's hint
 *   line        "Listening." / "Still here." / "Paused." (null when the room shows no line)
 *   toggle      Pause / Keep talking: one label for the whole take, `listen.toggleA11y` (state is said by "Paused.")
 */
export type RoomLabels = { clock: string; line: string | null; toggle: string };

export function stableLabels(next: RoomLabels, prev: RoomLabels | null, speakable: boolean): RoomLabels {
  if (speakable || prev === null) return next;
  return { clock: prev.clock, line: prev.line ?? next.line, toggle: prev.toggle };
}

/**
 * The ready line (BL-1954, PER4-019; BL-2241): with a screen reader on the red circle is not seen, so what VoiceOver
 * reads names the control to double tap. The words on screen never change with it: `text` is always the sighted line
 * and only `label` (the line's accessibilityLabel) carries `hintScreenReader`. Why: `useScreenReader()` starts false and
 * reads late, so a visible switch would flip the line one frame after the screen opens, and a sighted helper beside a
 * VoiceOver user would read words about a gesture they cannot see (Apple HIG, VoiceOver: labels "aren't visible
 * onscreen"; design lens ruling in the BL-2241 PR). The choice is made here, not in the screen.
 */
export function readyLine(
  ready: { hint: string; hintScreenReader: string },
  screenReader: boolean,
): { text: string; label: string } {
  return { text: ready.hint, label: screenReader ? ready.hintScreenReader : ready.hint };
}

/** Before the microphone goes live (S13): permission off first, then a phone with no room for a take. */
export function startBlocker(s: { granted: boolean; freeBytes: number | null }): MicProblem | null {
  if (!s.granted) return 'denied';
  if (!roomToRecord(s.freeBytes)) return 'full';
  return null;
}

/**
 * A start that threw (S13). A take that already began ends as an interruption and is kept (Review says why). Before
 * that, with permission granted or unknown, the microphone is busy: a call, Siri, an alarm or another app holds the
 * audio session, which Settings cannot fix, so it never says the microphone is off.
 */
export function startFailure(s: { takeBegun: boolean; granted: boolean | null }): 'interrupted' | 'denied' | 'busy' {
  if (s.takeBegun) return 'interrupted';
  return s.granted === false ? 'denied' : 'busy';
}

/** The app came back to the front (S13): with permission now on, "The microphone is off" gives way to idle Listening. */
export function afterForeground(phase: ListenPhase, granted: boolean): ListenPhase {
  return phase === 'denied' && granted ? 'ready' : phase;
}

/** Why a take stopped early, as Review's `stopped` param (S14). Finish and Close need no line. */
export type StoppedParam = 'background' | 'interruption';

/** Review's params after a take ends: the draft, and why it stopped when that was not the person's own Finish. */
export function reviewParams(draftId: string, reason: StopReason): { draftId: string; stopped?: StoppedParam } {
  return reason === 'background' || reason === 'interruption' ? { draftId, stopped: reason } : { draftId };
}

/** The prompt line on Listen (S11): only when the take started from a prompt, and only one that exists. */
export function promptLine(promptKey: string | null | undefined, prompts: readonly { key: string; text: string }[]): string | null {
  if (!promptKey) return null;
  return prompts.find((p) => p.key === promptKey)?.text ?? null;
}

/**
 * Where Listen goes once the wait for the save ends (BL-563). The draft id is known before the wait, so a slow save
 * still opens Review on that draft; only a save that threw leaves early, because nothing was kept to open.
 */
export type AfterFinish =
  | { to: 'review'; params: { draftId: string; stopped?: StoppedParam } }
  | { to: 'leave' };

export function afterFinish(
  draftId: string,
  reason: StopReason,
  outcome: { ok: true; value: unknown } | { ok: false; why: 'failed' | 'timeout' },
): AfterFinish {
  if (!outcome.ok && outcome.why === 'failed') return { to: 'leave' };
  // The save finished with no row: the take was let go meanwhile, so there is nothing for Review to open.
  if (outcome.ok && outcome.value === null) return { to: 'leave' };
  return { to: 'review', params: reviewParams(draftId, reason) };
}

/** How long Listen waits for a take to be kept before it leaves anyway (BL-563). The take stays either way. */
export const FINISH_TIMEOUT_MS = 3000;

/**
 * Waits for the step that keeps a take, but never longer than `ms`, and never lets its failure escape (BL-563). A
 * full disk makes the save throw; before this, the screen stayed on "finishing" with only "Let it go" left. The job
 * keeps running after a timeout (finalizeTake shares it with any later caller), and the draft row is never removed
 * here: the launch sweep picks up a take that did not finish.
 */
export async function finishWithin<T>(job: Promise<T>, ms: number = FINISH_TIMEOUT_MS): Promise<{ ok: true; value: T } | { ok: false; why: 'failed' | 'timeout' }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ ok: false; why: 'timeout' }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, why: 'timeout' }), ms);
  });
  const done = job.then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const, why: 'failed' as const }),
  );
  try {
    return await Promise.race([done, late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
