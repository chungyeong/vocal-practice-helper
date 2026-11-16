import { describe, expect, it, vi } from 'vitest';
import { reviewTake, type ReviewTake } from '../../src/practice/take-review';
import { createTakeGuideController, type GuideSurface } from '../../src/ui/take-guide-controller';
import { TakeRig } from '../practice/fixtures/take-review-rig';

// redesign-2026-11.md §6 R3-5: the button, its question, its saved line and its failure line, one state per surface.
const A = 10;

function youtubeTake(rig: TakeRig = new TakeRig().sing(A, A + 1.5, 60, 0).mark(A + 1.5)): ReviewTake {
  const input = rig.take();
  return { ...input, take: { ...input.take, source: 'youtube' } };
}

function harness(answer: 'saved' | 'needs-confirm' | Error = 'saved') {
  const changes: GuideSurface[] = [];
  const save = vi.fn(async (..._args: unknown[]) => {
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  });
  const controller = createTakeGuideController({ save, onChange: (surface) => changes.push(surface) });
  return { controller, save, changes };
}

const settle = async () => {
  for (let round = 0; round < 3; round += 1) {
    await Promise.resolve();
  }
};

describe('the guide state of a surface', () => {
  it('offers the button for a YouTube take with a note, the none line for a take with no held note, and nothing otherwise', () => {
    const { controller } = harness();
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));
    expect(controller.view('review')).toEqual({ offer: 'button', phase: 'idle' });

    const burst = new TakeRig();
    for (let index = 0; index < 6; index += 1) {
      burst.sing(A + index * 0.5, A + index * 0.5 + 0.2, 60, 0).mark(A + index * 0.5 + 0.2);
    }
    const none = youtubeTake(burst);
    controller.begin('compare', none, reviewTake(none));
    expect(controller.view('compare')).toEqual({ offer: 'no-notes', phase: 'idle' });

    const file = new TakeRig().sing(A, A + 1.5, 60, 0).mark(A + 1.5).take();
    controller.begin('review', file, reviewTake(file));
    expect(controller.view('review')).toBeNull();
    controller.begin('review', null, reviewTake(take));
    expect(controller.view('review')).toBeNull();
    controller.begin('review', { ...take, templateId: null }, reviewTake(take));
    expect(controller.view('review')).toBeNull();
  });

  it('saves on a press, asks nothing when the section holds no note, and shows the saved line', async () => {
    const { controller, save, changes } = harness('saved');
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));

    controller.press('review');
    expect(controller.view('review')?.phase).toBe('saving');
    await settle();

    expect(controller.view('review')?.phase).toBe('saved');
    expect(save).toHaveBeenCalledTimes(1);
    const [templateId, section, guide, confirmed] = save.mock.calls[0] ?? [];
    expect(templateId).toBe('song-1');
    expect(section).toEqual({ startSec: 10, endSec: 20 });
    expect(guide).toEqual([
      expect.objectContaining({ timeSec: 10, midi: 60, origin: 'take' }),
      expect.objectContaining({ midi: null, origin: 'take' })
    ]);
    expect(confirmed).toBe(false);
    expect(changes.length).toBeGreaterThanOrEqual(2);
  });

  it('asks before replacing notes, writes nothing on cancel and saves confirmed on yes', async () => {
    const { controller, save } = harness('needs-confirm');
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));

    controller.press('review');
    await settle();
    expect(controller.view('review')?.phase).toBe('confirm');
    expect(controller.dialogSurface()).toBe('review');

    controller.cancel('review');
    expect(controller.view('review')?.phase).toBe('idle');
    expect(controller.dialogSurface()).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);

    controller.press('review');
    await settle();
    save.mockResolvedValueOnce('saved');
    controller.confirm('review');
    await settle();
    expect(save.mock.calls.map((call) => call[3])).toEqual([false, false, true]);
    expect(controller.view('review')?.phase).toBe('saved');
  });

  it('says it was not saved after a failure, keeps the button usable and tries again on the next press', async () => {
    const { controller, save } = harness(new Error('quota exceeded'));
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));

    controller.press('review');
    await settle();
    expect(controller.view('review')?.phase).toBe('failed');

    save.mockResolvedValueOnce('saved');
    controller.press('review');
    await settle();
    expect(controller.view('review')?.phase).toBe('saved');
  });

  it('presses once for a double press, and ignores a press while it is asked or has no button', async () => {
    const { controller, save } = harness('needs-confirm');
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));

    controller.press('review');
    controller.press('review');
    await settle();
    controller.press('review');
    expect(save).toHaveBeenCalledTimes(1);
    controller.confirm('compare');
    controller.cancel('compare');
    controller.press('compare');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('ignores a press once it is saved: the saved line has no button, so nothing is written twice', async () => {
    const { controller, save } = harness('saved');
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));
    controller.press('review');
    await settle();
    expect(controller.view('review')?.phase).toBe('saved');

    controller.press('review');
    await settle();

    expect(save).toHaveBeenCalledTimes(1);
    expect(controller.view('review')?.phase).toBe('saved');
  });

  it('forgets the state when the surface ends or another take begins, and a late answer changes nothing', async () => {
    let finish: (value: 'saved') => void = () => undefined;
    const save = vi.fn(() => new Promise<'saved' | 'needs-confirm'>((resolve) => {
      finish = resolve;
    }));
    const changes: GuideSurface[] = [];
    const controller = createTakeGuideController({ save, onChange: (surface) => changes.push(surface) });
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));
    controller.press('review');

    controller.end('review');
    expect(controller.view('review')).toBeNull();
    const seen = changes.length;
    finish('saved');
    await settle();
    expect(controller.view('review')).toBeNull();
    expect(changes).toHaveLength(seen);

    controller.begin('review', take, reviewTake(take));
    expect(controller.view('review')).toEqual({ offer: 'button', phase: 'idle' });
  });

  it('keeps the two surfaces apart: a saved line on one is not on the other, and the compare dialog is the one that closes first', async () => {
    const { controller } = harness('needs-confirm');
    const take = youtubeTake();
    controller.begin('review', take, reviewTake(take));
    controller.begin('compare', take, reviewTake(take));

    controller.press('review');
    await settle();
    expect(controller.view('compare')?.phase).toBe('idle');
    controller.press('compare');
    await settle();
    expect(controller.dialogSurface()).toBe('compare');
    expect(controller.closeDialog()).toBe(true);
    expect(controller.dialogSurface()).toBe('review');
    expect(controller.closeDialog()).toBe(true);
    expect(controller.closeDialog()).toBe(false);
  });
});
