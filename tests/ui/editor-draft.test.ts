import { createSongEditorDraft, updateSongEditorDraft } from '../../src/ui/editor-draft';

describe('song editor draft', () => {
  it('uses the documented new-template defaults', () => {
    expect(createSongEditorDraft()).toEqual({
      name: '새 노래 연습',
      semitoneShift: 0,
      loopCount: 3,
      restSeconds: 2
    });
  });

  it('seeds a saved template and updates one owned field without replacing the others', () => {
    const draft = createSongEditorDraft({
      name: '후렴',
      semitoneShift: -2,
      loopCount: 5,
      restSeconds: 1.5
    });

    expect(updateSongEditorDraft(draft, { name: '후렴 고음' })).toEqual({
      name: '후렴 고음',
      semitoneShift: -2,
      loopCount: 5,
      restSeconds: 1.5
    });
  });
});
