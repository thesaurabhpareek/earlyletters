/**
 * How Write and Review use the rescue file (BL-2377), kept apart from the screens so Node tests drive the same code
 * the screens run (test/rescue-file.test.ts). Pure over a RescueStore: no React Native.
 */
import type { ReviewWaiting } from './rescue.logic';

/** The part of the rescue store a surface uses. */
export interface RescueWriter {
  saveWrite(input: { id: string; childId: string; words: string; promptKey: string | null }): boolean;
  saveReview(input: { id: string; childId: string; base: string; waiting: ReviewWaiting }): boolean;
  drop(surface: 'w' | 'r', id: string): void;
}

export interface WriteRescue {
  /**
   * After one write of Write's words (components/capture/review-view.logic writeWords): a write that failed keeps the
   * words in the file; a good save drops it, as does an empty field with no row (neither a throw nor a save, so no
   * other delete point runs).
   */
  afterWrite(result: { ok: boolean; saveState: 'saved' | 'failed' | null }, value: string): void;
}

/**
 * Write's rescue. `id` is the draft's id, made before the first save (store.ts createDraft `opts.id`), so the file and
 * any later row share it. Never deletes the file while words still wait.
 */
export function writeRescue(store: RescueWriter, ctx: { id: () => string; childId: string; promptKey: () => string | null }): WriteRescue {
  return {
    afterWrite(result, value) {
      if (result.saveState === 'failed') store.saveWrite({ id: ctx.id(), childId: ctx.childId, words: value, promptKey: ctx.promptKey() });
      else if (result.saveState === 'saved' || !value.trim()) store.drop('w', ctx.id());
    },
  };
}

export interface ReviewRescue {
  /** What still waits after a write threw, or after a good write that left something waiting (a reseal). */
  waiting(w: ReviewWaiting): void;
  /** Nothing waits any more (the writer's `settled`). */
  settled(): void;
}

/** Review's rescue for one draft. `base` is read when a file is written: wordsBase of the words Review shows. */
export function reviewRescue(store: RescueWriter, ctx: { id: string; childId: string; base: () => string }): ReviewRescue {
  return {
    waiting(w) {
      store.saveReview({ id: ctx.id, childId: ctx.childId, base: ctx.base(), waiting: { ...w } });
    },
    settled() {
      store.drop('r', ctx.id);
    },
  };
}
