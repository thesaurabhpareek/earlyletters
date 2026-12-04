/// <reference types="node" />
/**
 * BL-417 (Journey J05, J05-01 and J05-02): on Listen the red disc is the Pause target, the clock does not change width
 * each second, and pausing moves nothing. The pure rules run here; the screen's and the aura's use of them is checked in
 * their source, since Node cannot load React Native (the same way listen.test.ts and listen-meter.test.ts do).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tokens } from '@scribe/design-tokens';
import { describe, expect, it } from 'vitest';
import { pausedDiscOpacity } from '../src/components/capture/listen-meter.logic';
import { DISC_ARM_MS, discPauses, discTapCounts, elapsedClock, listenRoom, type RoomPhase } from '../src/components/capture/listen.logic';
import type { AuraState } from '../src/components/capture/listening-aura';
import { stripComments } from './helpers/strip-comments';

const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');
const listen = stripComments(src('app/listen.tsx'));
const aura = stripComments(src('components/capture/listening-aura.tsx'));
const ALL: RoomPhase[] = ['ready', 'asking', 'recording', 'paused', 'finishing'];

describe('BL-417: the disc pauses (pure)', () => {
  it('the disc pauses or keeps talking while a take is recording or paused, and only then', () => {
    expect(ALL.filter(discPauses)).toEqual(['recording', 'paused']);
  });

  it('it is a pause target exactly when Pause and Finish can be pressed, and never the start control at the same time', () => {
    for (const p of ALL) {
      expect(discPauses(p), p).toBe(listenRoom(p).controls);
      expect(discPauses(p) && listenRoom(p).startControl, p).toBe(false);
    }
  });

  it('while iOS asks and while the take is kept, a tap on the disc does nothing', () => {
    expect(discPauses('asking')).toBe(false);
    expect(discPauses('finishing')).toBe(false);
    // The screen's whole phase reaches it too (the primer and the microphone problems): never the Pause target there.
    for (const p of ['primer', 'denied', 'busy', 'full'] as const) expect(discPauses(p), p).toBe(false);
  });

  it('the paused disc is fully over the recording disc only while paused', () => {
    const states: AuraState[] = ['ready', 'idle', 'listening', 'paused', 'processing'];
    expect(states.filter((s) => pausedDiscOpacity(s) === 1)).toEqual(['paused']);
    for (const s of states.filter((x) => x !== 'paused')) expect(pausedDiscOpacity(s), s).toBe(0);
  });
});

describe('BL-417: the screen wires the disc to the toggle (source)', () => {
  const block = listen.slice(listen.indexOf('{discPauses(phase) && ('), listen.indexOf('testID="listen.disc"') + 200);

  it('a tap on the disc runs the same togglePause as the Pause button, once the disc has been armed', () => {
    expect(block).toMatch(/onPress=\{tapDisc\}/);
    const tap = listen.slice(listen.indexOf('const tapDisc = () =>'), listen.indexOf('const togglePause = () =>'));
    expect(tap).toMatch(/if \(discTapCounts\(discShownAt\.current, Date\.now\(\)\)\) togglePause\(\);/);
    // The arm time is stamped when the disc becomes the Pause target, not on every render.
    expect(listen).toMatch(/useLayoutEffect\(\(\) => \{\s*if \(discLive\) discShownAt\.current = Date\.now\(\);\s*\}, \[discLive\]\);/);
    expect(listen).toMatch(/onPress=\{togglePause\}\s*label=\{phase === 'paused' \? t\.resumeButton : copy\.common\.pauseButton\}/);
  });

  it('the target covers the whole 120 pt disc, with the start control\'s hit slop', () => {
    expect(listen).toMatch(/const DISC = AURA_SIZE \/ 2;/);
    expect(block).toMatch(/style=\{\{ position: 'absolute', width: DISC, height: DISC, borderRadius: DISC \/ 2 \}\}/);
    expect(block).toMatch(/hitSlop=\{tokens\.space\[2\]\}/);
  });

  it('it adds no second control for assistive tech: the one Pause / Keep talking button stays (no new words, nothing read into a take)', () => {
    expect(block).toMatch(/accessible=\{false\}/);
    expect(block).toMatch(/aria-hidden\b/);
    expect(block).toMatch(/importantForAccessibility="no-hide-descendants"/);
    expect(block).toMatch(/focusable=\{false\}/);
    // react-native-web's Pressable sets tabIndex 0 unless told otherwise, and focusable does not override it on web.
    expect(block).toMatch(/tabIndex=\{-1\}/);
    expect(block).not.toMatch(/accessibilityLabel|accessibilityRole|role=/);
  });

  it('no haptic between record start and stop (MOTION 6): togglePause plays none', () => {
    const toggle = listen.slice(listen.indexOf('const togglePause = () =>'), listen.indexOf('const finish = () =>'));
    expect(toggle).not.toMatch(/haptic\(/);
  });
});

describe('BL-417: pausing moves nothing (source)', () => {
  it('the lock note keeps its slot while a take exists and shows only when paused', () => {
    const slot = listen.slice(listen.indexOf('{room.clock ? ('), listen.indexOf('testID="listen.lockNote"'));
    expect(slot).toMatch(/style=\{\{ opacity: room\.lockNote \? 1 : 0 \}\}/);
    expect(slot).toMatch(/accessibilityElementsHidden=\{!room\.lockNote\}/);
    expect(slot).toMatch(/aria-hidden=\{!room\.lockNote\}/);
    expect(slot).toMatch(/importantForAccessibility=\{room\.lockNote \? 'auto' : 'no-hide-descendants'\}/);
    expect(slot).toMatch(/testID="listen\.lockSlot"/);
    expect(listen).not.toMatch(/\{room\.lockNote \? \(\s*<Text/);
  });

  it('the hint "Say it however it comes." keeps its slot while a take exists and shows only while listening', () => {
    const slot = listen.slice(listen.indexOf('testID="listen.hintSlot"') - 500, listen.indexOf('t.listeningHint'));
    expect(slot).toMatch(/style=\{\{ opacity: room\.line === 'listening' \? 1 : 0 \}\}/);
    expect(slot).toMatch(/accessibilityElementsHidden=\{room\.line !== 'listening'\}/);
    expect(slot).toMatch(/aria-hidden=\{room\.line !== 'listening'\}/);
    expect(slot).toMatch(/importantForAccessibility=\{room\.line === 'listening' \? 'auto' : 'no-hide-descendants'\}/);
    expect(slot).toMatch(/\{room\.clock && \(\s*<Text variant="footnote" className="text-center">/);
    expect(listen).not.toMatch(/\{room\.line === 'listening' && \(/);
  });

  it('recording and paused differ only in what the slots show, never in which slots exist', () => {
    const rec = listenRoom('recording');
    const paused = listenRoom('paused');
    expect(rec.clock && paused.clock).toBe(true);
    expect([rec.lockNote, paused.lockNote]).toEqual([false, true]);
    expect([rec.line, paused.line]).toEqual(['listening', 'paused']);
  });

  it('the line keeps its place: one Text in one slot, swapping "Listening." for "Paused."', () => {
    expect(listen).toMatch(/room\.line === 'paused' \? t\.paused : quiet \? t\.stillHere : t\.listening/);
    expect(listen.match(/\{line\}/g)).toHaveLength(1);
  });
});

describe('BL-417: the disc crossfades over the motion token (source)', () => {
  it('two disc layers in one place; the paused one fades over fadeMs with the brand easing, also under Reduce Motion', () => {
    expect(tokens.motion.fadeMs).toBe(200);
    expect(aura).toMatch(/const pausedLook = useSharedValue\(pausedDiscOpacity\(state\)\);/);
    expect(aura).toMatch(
      /pausedLook\.value = withTiming\(pausedDiscOpacity\(state\), \{ duration: FADE_MS, easing: STANDARD_EASING, reduceMotion: ReduceMotion\.Never \}\);/,
    );
    expect(aura).toMatch(/const pausedDiscStyle = useAnimatedStyle\(\(\) => \(\{ opacity: pausedLook\.value \}\)\);/);
    expect(aura).toMatch(/<Animated\.View\s*style=\{\[\s*\{\s*position: 'absolute',\s*width: disc,\s*height: disc,/);
    expect(aura).toMatch(/pausedDiscStyle,\s*\]\}>/);
  });

  it('the disc no longer snaps its colour, border or glyph by state', () => {
    expect(aura).not.toMatch(/backgroundColor: state === 'paused'/);
    expect(aura).not.toMatch(/borderWidth: state === 'paused'/);
    expect(aura).not.toMatch(/color=\{state === 'paused'/);
  });

  it('the disc keeps one size in every look: only opacity animates on it', () => {
    const disc = aura.slice(aura.indexOf('<View style={{ width: disc, height: disc }}>'));
    expect(disc).not.toMatch(/scale/);
    expect(aura.slice(aura.indexOf('const pausedDiscStyle'), aura.indexOf('const glowStyle'))).not.toMatch(/transform|width|height/);
  });
});

describe('BL-417: the clock does not change width each second (already built; pinned here)', () => {
  it('tabular figures on the clock', () => {
    expect(listen).toMatch(/<Text variant="headline" tone="muted" className="text-center" style=\{\{ fontVariant: \['tabular-nums'\] \}\} accessibilityLabel=\{elapsedA11y\}>/);
  });

  it('the seconds are always two digits, so within a minute the string keeps its length', () => {
    const lengths = new Set(Array.from({ length: 60 }, (_, s) => elapsedClock(5 * 60_000 + s * 1000).length));
    expect(lengths).toEqual(new Set([4]));
  });
});

describe('BL-417: a double tap on the start circle never pauses the take it began', () => {
  it('a disc tap counts only after DISC_ARM_MS', () => {
    expect(DISC_ARM_MS).toBe(600);
    expect(discTapCounts(10_000, 10_000)).toBe(false);
    expect(discTapCounts(10_000, 10_000 + DISC_ARM_MS - 1)).toBe(false);
    expect(discTapCounts(10_000, 10_000 + DISC_ARM_MS)).toBe(true);
    expect(discTapCounts(10_000, 60_000)).toBe(true);
  });
});
