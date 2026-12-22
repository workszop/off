// ---- Between scenes ----
// How the party and the shows begin: the cast walks out through the door
// while the scene's art downloads, the picture goes black, the new scene is
// set up where nobody can see it, and the picture comes back. Nothing goes
// dark before the art is there, so a slow connection shows a waiting office
// and never a long black screen.
//
//   const transition = createTransition({ clearRoom, roomClear, comeBack, onChange });
//   transition.start({ load, prepare, apply, fail });   // load: promise of true | false
//   transition.update(dt);                              // every frame
//
// No Three.js and no DOM: onChange(level, phase) is told how dark it is
// (0 clear .. 1 black) and the page draws that.
//
// Phases: open (nothing going on) | leaving | closing | dark | opening.
// One scene is on its way at a time: start() replaces the one before.

export const WALKOUT_S = 5;   // at most this long for the walk to the door; the dark covers whoever is late
const CLOSE_S = 0.6;
const OPEN_S = 0.9;
const SETTLE_FRAMES = 2;      // frames drawn in the dark after the change: the first is the slow one

export function createTransition({ clearRoom, roomClear, comeBack, onChange = () => {} }) {
  let phase = 'open', level = 0;
  let job = null;             // the scene on its way, until it is applied
  let since = 0, settling = 0;

  function set(nextPhase, nextLevel = level) {
    const changed = nextPhase !== phase || nextLevel !== level;
    phase = nextPhase;
    level = nextLevel;
    if (changed) onChange(level, phase);
  }

  function drop() {
    const old = job;
    job = null;
    old?.done();
    return old;
  }

  // The scene is not coming after all: everyone back in, picture back on.
  function giveUp() {
    const old = drop();
    if (!old) return null;
    comeBack();
    set('opening');
    return old;
  }

  async function change(mine) {
    // A scene that could not be prepared still starts, just less smoothly.
    try { await mine.prepare?.(); } catch (error) { console.warn('Scene not prepared', error); }
    if (job !== mine) return;   // called off, or replaced, meanwhile
    mine.apply();
    settling = SETTLE_FRAMES;
    drop();
  }

  return {
    // walk: false skips the walk to the door (a page opened with a scene on).
    // Resolves once the scene is on, or is not going to be.
    start({ load, prepare, apply, fail, walk = true }) {
      drop();
      return new Promise(done => {
        const mine = job = { prepare, apply, fail, walk, done, art: null };
        load.then(ok => { mine.art = Boolean(ok); }, () => { mine.art = false; });
        since = 0;
        if (walk) clearRoom();
        set('leaving');
      });
    },
    cancel() { giveUp(); },
    update(dt) {
      if (phase === 'leaving') {
        since += dt;
        if (level > 0) set(phase, Math.max(0, level - dt / OPEN_S));   // called up out of the dark: light while it loads
        if (job.art === false) giveUp().fail?.();
        else if (job.art && (!job.walk || roomClear() || since >= WALKOUT_S)) set('closing');
      } else if (phase === 'closing') {
        set(phase, Math.min(1, level + dt / CLOSE_S));
        if (level === 1) { set('dark'); change(job); }
      } else if (phase === 'dark') {
        if (!job && settling-- <= 0) set('opening');
      } else if (phase === 'opening') {
        set(phase, Math.max(0, level - dt / OPEN_S));
        if (level === 0) set('open');
      }
    },
    get phase() { return phase; },
    get level() { return level; },
    // Black, with the old scene still behind it: not worth drawing.
    get hidden() { return phase === 'dark' && job !== null; },
  };
}
