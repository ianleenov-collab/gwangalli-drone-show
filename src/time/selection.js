// Program switching. The clock, camera rig and stage input are shared; only the program changes.
export function createProgramSelection({ programs, clock, rig, input = null }) {
  // onProgramChange listeners run after the seek to 0 and before play: UI sync and
  // any time-accumulated state (for example a future gust layer) reset here.
  const onProgramChange = new Set();
  const selection = {
    get program() { return clock.program; },
    get programId() { return clock.program.id; },
    get programs() { return programs; },
    // Returns false for an unknown id or the program already showing.
    selectProgram(id) {
      const next = programs.find(p => p.id === id);
      if (!next || next === clock.program) return false;
      clock.pause();
      input?.release();
      clock.setProgram(next);
      rig.reset();
      clock.seek(0);
      for (const cb of onProgramChange) cb(next);
      clock.play();
      return true;
    },
    onProgramChange(cb) { onProgramChange.add(cb); return () => onProgramChange.delete(cb); },
  };
  return selection;
}
