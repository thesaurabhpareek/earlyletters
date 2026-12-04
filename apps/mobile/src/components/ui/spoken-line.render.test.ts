/**
 * [BL-2387] SpokenLine and useSpoken, called as plain functions with React and React Native mocked: on iOS a line goes
 * to announce and nothing is drawn; on Android nothing is drawn until a line is said, then one polite one-pixel node
 * holds it, with a new key for each line, a repeat of the same words included.
 */
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ os: 'ios', state: undefined as unknown, said: [] as string[] }));
vi.mock('react', () => ({
  useState: (init: unknown) => {
    if (env.state === undefined) env.state = init;
    const set = (next: unknown) => {
      env.state = typeof next === 'function' ? (next as (s: unknown) => unknown)(env.state) : next;
    };
    return [env.state, set];
  },
  useCallback: (fn: unknown) => fn,
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return env.os;
    },
  },
}));
vi.mock('@/lib/a11y', () => ({ announce: (line: string) => env.said.push(line) }));
vi.mock('./text', () => ({ Text: 'Text' }));

import { SpokenLine, useSpoken, type Spoken } from './spoken-line';

type El = ReactElement<{ accessibilityLiveRegion?: string; style?: Record<string, unknown>; children?: string; testID?: string }>;

beforeEach(() => {
  env.state = undefined;
  env.said = [];
});

describe('[BL-2387] SpokenLine', () => {
  it('iOS: speak is announce, and nothing is drawn', () => {
    env.os = 'ios';
    const [, speak] = useSpoken();
    speak('Saved.');
    speak('');
    expect(env.said).toEqual(['Saved.']);
    expect(env.state).toBeNull();
    expect(SpokenLine({ spoken: { n: 1, text: 'Saved.' } })).toBeNull();
  });

  it('Android: nothing before a line is said, so nothing is read on arrival', () => {
    env.os = 'android';
    const [spoken] = useSpoken();
    expect(spoken).toBeNull();
    expect(SpokenLine({ spoken })).toBeNull();
  });

  it('Android: each line is a new polite one-pixel node, the same words twice included; announce is not called', () => {
    env.os = 'android';
    const [, speak] = useSpoken();
    speak('Saved.');
    const first = SpokenLine({ spoken: env.state as Spoken, testID: 'x.spoken' }) as El;
    speak('Saved.');
    const second = SpokenLine({ spoken: env.state as Spoken, testID: 'x.spoken' }) as El;
    expect(env.said).toEqual([]);
    expect(first.props.accessibilityLiveRegion).toBe('polite');
    expect(first.props.children).toBe('Saved.');
    expect(first.props.testID).toBe('x.spoken');
    expect(first.props.style).toMatchObject({ position: 'absolute', width: 1, height: 1, overflow: 'hidden' });
    expect(second.props.children).toBe('Saved.');
    expect(first.key).not.toBe(second.key);
  });
});
