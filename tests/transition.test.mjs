import test from 'node:test';
import assert from 'node:assert/strict';

const { createTransition, WALKOUT_S } = await import('../src/office3d/transition.js');
const { NavGrid } = await import('../src/office3d/nav.js');
const { createSim } = await import('../src/office3d/sim.js');
const { SHOWS, PARTY_PHASE } = await import('../src/office3d/data.js');

const turn = () => new Promise(resolve => setTimeout(resolve, 0));   // let promises settle

function harness() {
  const log = [];
  const room = { clear: false };
  const phases = [];
  const transition = createTransition({
    clearRoom: () => log.push('clearRoom'), roomClear: () => room.clear, comeBack: () => log.push('comeBack'),
    onChange: (level, phase) => { if (phases.at(-1) !== phase) phases.push(phase); },
  });
  const run = async seconds => { for (let i = 0; i < seconds * 30; i++) { transition.update(1 / 30); if (i % 5 === 0) await turn(); } };
  const scene = (name, extra = {}) => {
    let arrive;
    const load = new Promise(resolve => { arrive = resolve; });
    const done = transition.start({
      load, prepare: async () => { log.push(`prepare ${name}`); },
      apply: () => log.push(`apply ${name} at ${transition.level}`), fail: () => log.push(`fail ${name}`), ...extra,
    });
    return { arrive, done };
  };
  return { transition, log, room, phases, run, scene };
}

test('a scene is prepared and changed only when the picture is black', async () => {
  const h = harness();
  const s = h.scene('band');
  s.arrive(true);
  await h.run(1);
  assert.equal(h.transition.phase, 'leaving', 'the art is in, but people are still walking out');
  h.room.clear = true;
  await h.run(4);
  await s.done;
  assert.deepEqual(h.log, ['clearRoom', 'prepare band', 'apply band at 1']);
  assert.deepEqual(h.phases, ['leaving', 'closing', 'dark', 'opening', 'open']);
  assert.equal(h.transition.level, 0);
});

test('a slow download keeps the office in view; a slow walker does not hold up the scene', async () => {
  const h = harness();
  const s = h.scene('band');
  h.room.clear = true;
  await h.run(60);
  assert.deepEqual([h.transition.phase, h.transition.level], ['leaving', 0], 'no black screen while the art is on its way');
  s.arrive(true);
  h.room.clear = false;
  await h.run(4);
  assert.ok(h.log.includes('apply band at 1'), `the walk is cut short after ${WALKOUT_S} s`);
});

test('art that does not arrive brings everyone back without a black screen', async () => {
  const h = harness();
  const s = h.scene('band');
  s.arrive(false);
  await h.run(2);
  await s.done;
  assert.deepEqual(h.log, ['clearRoom', 'comeBack', 'fail band']);
  assert.deepEqual([h.transition.phase, h.transition.level], ['open', 0]);
});

test('calling a scene off, or for another one, never applies the first', async () => {
  const h = harness();
  h.room.clear = true;
  let ready;
  const s = h.scene('band', { prepare: () => new Promise(resolve => { ready = resolve; }) });
  s.arrive(true);
  await h.run(1);
  assert.equal(h.transition.phase, 'dark');
  assert.equal(h.transition.hidden, true);
  const other = h.scene('xmas');
  ready();
  await s.done;
  await h.run(1);
  assert.deepEqual([h.transition.phase, h.transition.level], ['leaving', 0], 'the light comes back while the second one loads');
  h.transition.cancel();
  await other.done;
  other.arrive(true);
  await h.run(3);
  assert.equal(h.log.filter(line => line.startsWith('apply')).length, 0);
  assert.equal(h.log.at(-1), 'comeBack');
  assert.equal(h.transition.phase, 'open');
});

test('a scene that cannot be prepared starts anyway', async () => {
  const h = harness();
  h.room.clear = true;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const s = h.scene('band', { prepare: async () => { throw new Error('lost'); } });
    s.arrive(true);
    await h.run(4);
    assert.ok(h.log.includes('apply band at 1'));
  } finally { console.warn = warn; }
});

// ---- The walk out, in the simulation ----

function office(seed) {
  let s = seed;
  const nav = new NavGrid({ x0: -6, z0: -4, x1: 6, z1: 4, cell: 0.2 });
  const spots = [{ x: -2, z: 3.3, heading: 0, type: 'door' }, { x: 5, z: 2, heading: 0, type: 'armchair' }, { x: 0, z: -3.3, heading: 0, type: 'window' }];
  const clock = { phase: 'midday' };
  const sim = createSim({ nav, spots, types: ['andy', 'jazz', 'olex', 'ghost', 'margo', 'mrt'], phase: () => clock.phase, random: () => ((s = (s * 16807) % 2147483647) / 2147483647) });
  const run = seconds => { for (let i = 0; i < seconds * 30; i++) sim.update(1 / 30); };
  const here = () => sim.cast.filter(c => c.present && c.type !== 'ghost').map(c => c.type).sort();
  return { sim, clock, run, here };
}

test('clearing the room walks everyone out through the door, Margo and the guest too', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const o = office(seed);
    o.run(20 + seed * 15);
    const before = o.sim.log.length;
    o.sim.clearRoom();
    assert.equal(o.sim.roomClear, false);
    assert.equal(o.sim.trigger('birthday'), false, 'no incident starts while people leave');
    o.run(12);
    assert.deepEqual(o.here(), [], `seed ${seed}`);
    assert.equal(o.sim.roomClear, true);
    assert.ok(!o.sim.log.slice(before).some(e => /went home/.test(e.text)), 'the diary does not say they went home');
  }
});

test('whoever the visitor talks to or looks through stays', () => {
  const o = office(3);
  o.run(10);
  o.sim.cast.find(c => c.type === 'margo').talkingToVisitor = true;
  o.sim.clearRoom({ except: ['jazz'] });
  o.run(12);
  assert.deepEqual(o.here(), ['jazz', 'margo']);
  assert.equal(o.sim.roomClear, true);
});

test('coming back: the staff walk in again within a few seconds', () => {
  const o = office(4);
  o.run(10);
  o.sim.clearRoom();
  o.run(12);
  o.sim.comeBack();
  o.run(5);
  for (const type of ['andy', 'jazz', 'margo', 'olex']) assert.ok(o.here().includes(type), type);
  // Called off half way to the door: they just stay.
  o.sim.clearRoom();
  o.run(0.5);
  o.sim.comeBack();
  o.run(5);
  for (const type of ['andy', 'jazz', 'margo', 'olex']) assert.ok(o.here().includes(type), type);
});

test('a show that opens out of the dark has its cast on the marks at once', () => {
  for (const [key, spec] of Object.entries(SHOWS)) {
    const o = office(5);
    o.run(10);
    o.sim.clearRoom();
    o.run(3);   // cut short: some are still in the room
    o.sim.gather(spec.staff);
    assert.equal(o.sim.setShow(key, { placed: true }), true);
    o.clock.phase = key;
    o.run(0.1);
    const { acts, beat } = o.sim.state.show;
    assert.deepEqual(Object.keys(acts).sort(), ['andy', 'jazz', 'margo', 'olex'], key);
    assert.equal(beat, 'play', key);
    if (spec.roles.mrt) { o.run(60); assert.ok(o.sim.state.show.acts.mrt, 'the guest still makes his own entrance'); }
  }
});

test('the party finds the whole staff in the room, apart from each other', () => {
  const o = office(6);
  o.clock.phase = 'night';
  o.run(5);
  o.sim.clearRoom();
  o.run(6);
  o.clock.phase = 'party';
  o.sim.gather(PARTY_PHASE.staff);
  assert.deepEqual(o.here(), ['andy', 'jazz', 'margo', 'olex']);
  const at = o.sim.cast.filter(c => c.present && c.type !== 'ghost').map(c => c.pos);
  for (const a of at) for (const b of at) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.6);
});
