// Builds small War Thunder replays (.wrpl) for tests: a header, the mission
// settings and the results as FAT binary BLK (the layout
// packages/shared/wrpl.js reads), with made-up players instead of real ones.

const enc = new TextEncoder();

function uleb(n) {
  const out = [];
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 0x80;
    out.push(byte);
  } while (n > 0);
  return out;
}

/** A FAT BLK from plain objects: arrays of objects become repeated blocks. */
export function encodeBlk(root) {
  const names = [];
  const nameId = (s) => {
    let i = names.indexOf(s);
    if (i < 0) i = names.push(s) - 1;
    return i;
  };
  const blocks = [{ name: null, obj: root }];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    b.fields = [];
    b.children = [];
    for (const [k, v] of Object.entries(b.obj)) {
      const items = Array.isArray(v) ? v : [v];
      for (const item of items) {
        if (item && typeof item === 'object') b.children.push({ name: k, obj: item });
        else b.fields.push([k, item]);
      }
    }
    b.first = blocks.length;
    blocks.push(...b.children);
  }
  const data = [];
  const params = [];
  for (const b of blocks) {
    for (const [k, v] of b.fields) {
      const id = nameId(k);
      const p = new DataView(new ArrayBuffer(8));
      p.setUint8(0, id & 0xff); p.setUint8(1, (id >> 8) & 0xff); p.setUint8(2, (id >> 16) & 0xff);
      if (typeof v === 'string') {
        p.setUint8(3, 0x01); p.setUint32(4, data.length, true);
        data.push(...enc.encode(v), 0);
      } else if (typeof v === 'boolean') {
        p.setUint8(3, 0x09); p.setUint32(4, v ? 1 : 0, true);
      } else if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) {
        p.setUint8(3, 0x02); p.setInt32(4, v, true);
      } else if (Number.isInteger(v)) {
        p.setUint8(3, 0x0c); p.setUint32(4, data.length, true);
        const l = new DataView(new ArrayBuffer(8)); l.setBigInt64(0, BigInt(v), true);
        data.push(...new Uint8Array(l.buffer));
      } else {
        p.setUint8(3, 0x03); p.setFloat32(4, v, true);
      }
      params.push(...new Uint8Array(p.buffer));
    }
  }
  const blockInfo = [];
  for (const b of blocks) {
    blockInfo.push(...uleb(b.name == null ? 0 : nameId(b.name) + 1), ...uleb(b.fields.length), ...uleb(b.children.length));
    if (b.children.length) blockInfo.push(...uleb(b.first));
  }
  const nameBytes = names.flatMap((n) => [...enc.encode(n), 0]);
  return Uint8Array.from([
    0x01,
    ...uleb(names.length), ...uleb(nameBytes.length), ...nameBytes,
    ...uleb(blocks.length), ...uleb(params.length / 8), ...uleb(data.length), ...data, ...params,
    ...blockInfo,
  ]);
}

/** A replay file: header fields, settings and results objects (either may be null). */
export function buildReplay({ header = {}, settings = null, results = null, streamBytes = 64, stream = null, gap = 2 } = {}) {
  if (stream) streamBytes = stream.length;
  const h = {
    version: 101301, level: 'levels/avg_egypt_sinai.bin', missionFile: 'gamedata/missions/test.blk', mission: 'test_mission',
    environment: 'noon', weather: 'clear', sessionId: 0x4a65b2a003348ben, locName: 'missions/test', startTime: 1764661200,
    timeLimit: 25, scoreLimit: 16000, battleClass: 'air_ground_Conq', ...header,
  };
  const settingsBlk = settings ? encodeBlk(settings) : new Uint8Array(0);
  const resultsBlk = results ? encodeBlk(results) : new Uint8Array(0);
  const streamStart = 1224 + gap + settingsBlk.length;
  const resultsOffset = results ? streamStart + streamBytes : 0;
  const out = new Uint8Array(streamStart + streamBytes + resultsBlk.length);
  const v = new DataView(out.buffer);
  const str = (o, s) => out.set(enc.encode(s), o);
  out.set([0xe5, 0xac, 0x00, 0x10]);
  v.setUint32(4, h.version, true);
  str(8, h.level); str(136, h.missionFile); str(396, h.mission); str(524, h.environment); str(652, h.weather);
  v.setUint32(684, resultsOffset, true);
  v.setBigUint64(732, BigInt(h.sessionId), true);
  v.setUint32(748, settingsBlk.length, true);
  str(780, h.locName);
  v.setUint32(908, h.startTime, true); v.setUint32(912, h.timeLimit, true); v.setUint32(916, h.scoreLimit, true);
  str(968, h.battleClass);
  if (gap === 10) out.set([0x3c, 0x00, 0x25, 0x00, 0x00, 0x00, 0x3d, 0x00, 0x02, 0x00], 1224);
  out.set(settingsBlk, 1224 + gap);
  if (stream) out.set(stream, streamStart);
  else out.set([0x78, 0x01], streamStart);
  out.set(resultsBlk, resultsOffset || out.length);
  return out;
}

const STAT_KEYS = ['kills', 'groundKills', 'navalKills', 'teamKills', 'aiKills', 'aiGroundKills', 'aiNavalKills', 'assists', 'deaths', 'captureZone', 'damageZone', 'score'];

/** Results BLK as a client replay writes them; `players`: { id, name, team, ... stats, crafts: [unit] }. */
export function clientResults({ status = 'success', author, players }) {
  return {
    status, timePlayed: 569.9, authorUserId: String(author.id), author: author.name,
    player: [
      ...players.map((p) => ({
        name: p.name, clanTag: p.clan || '', ...Object.fromEntries(STAT_KEYS.map((k) => [k, p[k] ?? 0])),
        userId: String(p.id), squadId: p.squad ?? 0, autoSquad: 1, team: p.team,
      })),
      { name: '', clanTag: '', ...Object.fromEntries(STAT_KEYS.map((k) => [k, 0])), userId: '-1', squadId: 0, autoSquad: 0, team: 0 },
    ],
    uiScriptsData: {
      playersInfo: Object.fromEntries(players.map((p, i) => [String(i), {
        name: p.name, team: p.team, clanTag: p.clan || '', platform: 'win64', id: Number(p.id), country: p.country || 'country_usa',
        crafts: Object.fromEntries((p.crafts || []).map((c, j) => [String(j), c])),
        crafts_info: { __array: true, ...Object.fromEntries((p.crafts || []).map((c, j) => [`array${j}`, { rankUnused: j !== 0, slot: j, name: c, type: 'fighter' }])) },
      }])),
    },
  };
}

/** Results BLK as the last part of a server replay writes them. */
export function serverResults({ players }) {
  return {
    status: 'success', timePlayed: 582.2,
    matchingInfo: Object.fromEntries(players.map((p) => [String(p.id), {
      mrank: 4, crafts_info: { __array: true, ...Object.fromEntries((p.crafts || []).map((c, j) => [`array${j}`, { name: c, rank: 2, mrank: 4, rankUnused: j !== 0 }])) },
    }])),
    player: players.map((p) => ({
      name: p.name, clanTag: p.clan || '', ...Object.fromEntries(STAT_KEYS.map((k) => [k, p[k] ?? 0])),
      userId: String(p.id), squadId: 0, autoSquad: 0, team: p.team,
    })),
  };
}

// ------------------------------------------------------ packet stream

/** `bytes` written `bits` bits to the right of the byte grid (what the game does to some fields). */
function offGrid(bytes, bits) {
  const out = new Uint8Array(bytes.length + 1);
  for (let i = 0; i < bytes.length; i++) {
    out[i] |= bytes[i] >> bits;
    out[i + 1] |= (bytes[i] << (8 - bits)) & 0xff;
  }
  return out;
}

const u16 = (n) => [n & 0xff, n >> 8];

/**
 * An uncompressed packet stream with kills as the game writes them
 * (see packages/shared/wrpl.js), each followed by the killer's reward
 * packet holding their user id, plus some noise packets:
 * kills: [{ time (s), killer: slot | null, victim: slot | null, team, vehicle, weapon, killerId }].
 */
export function killStream(kills, flight = [], hits = [], weapons = [], cameras = [], made = []) {
  const packets = [];
  const push = (type, time, data) => packets.push({ type, time, data: Uint8Array.from(data) });
  push(1, 0, [0]);
  push(4, 1, [0x00, 0xff, 0x07, 0x81, 1, 2, 3]);
  for (const h of hits) {
    push(4, h.time, [0x00, 0xff, 0x07, 0x81, 0x80, 0x04, 0xe9, 0xf0, 0x29, 0x00, 0x02, 0x9b, 0x02, h.victim, 0x00, 0x01, 0xac, 0x01, 0x00, 0xf6, 0x46, 0x76, 0x00]);
  }
  for (const f of flight) push(2, f.time, flightPacket(f.aircraft));
  for (const w of weapons) push(4, w.time, weaponPacket(w.list));
  for (const c of cameras) push(4, c.time, cameraPacket(c));
  // a missile entity made (type 6, see ecsWeapon in packages/shared/wrpl.js): { time, entity: [template hi, lo, byte] }
  for (const m of made) push(6, m.time, [0x00, 0x24, 0x10, 0x02, m.entity[0], m.entity[1], 0x05, 0x00, 0x02, 0x00, m.entity[2], ...new Array(200).fill(7)]);
  for (const k of kills) {
    const veh = [...enc.encode(k.vehicle)];
    const weapon = [...enc.encode(k.weapon)];
    push(4, k.time, [
      // the compressed id: fe ff 07, or in older replays (`shortId`) fe 3f
      0x00, 0x02, 0x58, 0x58, 0xf0, 0x35, 0x00, ...(k.shortId ? [0xfe, 0x3f] : [0xfe, 0xff, 0x07]), (k.team ?? 0) + 1, 0x00, 0x00, 0x00, veh.length, ...veh,
      ...u16(k.killer ?? 0xffff), ...u16(k.victim ?? 0xffff), 0xff, 0xff, 0xff, 0xff,
      ...offGrid([0x06, 0x00, 0x00, weapon.length, ...weapon, 0, 0, 0], 1),
    ]);
    if (k.killerId) {
      const id = new Uint8Array(4);
      new DataView(id.buffer).setUint32(0, k.killerId, true);
      push(4, k.time + 0.05, [0x00, 0x02, 0x58, 0x2d, 0xf0, 0x00, 0x07, 0x00, ...offGrid([0x44, 0x00, 0x08, 0x00, ...id, 9, 9], 2)]);
    }
    push(2, k.time + 0.1, [5, 6, 7, 8]);
  }
  packets.sort((a, b) => a.time - b.time);
  const chunks = [];
  for (const { type, time, data } of packets) {
    const size = 1 + 4 + data.length;
    const head = [0x40 | (size >> 8), size & 0xff, type, 0, 0, 0, 0];
    const ts = Math.round(time * 256000);
    head[3] = ts & 0xff; head[4] = (ts >> 8) & 0xff; head[5] = (ts >> 16) & 0xff; head[6] = ts >>> 24;
    chunks.push(...head, ...data);
  }
  return Uint8Array.from(chunks);
}

/** Bits written from each byte's top; whole values as little-endian bytes. */
class BitWriter {
  constructor() {
    this.bits = [];
  }
  bit(v) {
    this.bits.push(v ? 1 : 0);
  }
  byte(v) {
    for (let i = 7; i >= 0; i--) this.bit((v >> i) & 1);
  }
  bytes(list) {
    for (const v of list) this.byte(v);
  }
  u32(v) {
    this.bytes([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24]);
  }
  f32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, true);
    this.bytes(b);
  }
  align() {
    while (this.bits.length % 8) this.bit(0);
  }
  done() {
    this.align();
    const out = new Uint8Array(this.bits.length / 8);
    for (let i = 0; i < this.bits.length; i++) out[i >> 3] |= this.bits[i] << (7 - (i & 7));
    return out;
  }
}

/**
 * A weapons-in-flight MPI packet's data (message f0db, see readWeapons in
 * packages/shared/wrpl.js): list: [{ id, kind (0 missile, 1 bomb, 2
 * torpedo), pos: [x, altitude, z], packed (the two-u32 position) }].
 */
export function weaponPacket(list) {
  const w = new BitWriter();
  for (let kind = 0; kind < 3; kind++) {
    const mine = list.filter((x) => (x.kind || 0) === kind);
    w.byte(mine.length);
    for (const x of mine) {
      w.bit(0); w.bit(0); // the seeker and the rest follow
      w.u32(x.id);
      if (x.packed) {
        const q = (v, bits) => Math.round(((v / 15000 + 1) / 2) * (2 ** bits - 1));
        const [a, b, c] = [q(x.pos[0], 22), q(x.pos[1], 20), q(x.pos[2], 22)];
        w.bit(0);
        w.u32(((a << 10) | (b >>> 10)) >>> 0);
        w.u32((((b & 0x3ff) << 22) | c) >>> 0);
      } else {
        w.bit(1);
        for (const v of x.pos) w.f32(v);
      }
      w.byte(0); // zigzag
      for (let i = 0; i < 3 * 4 + 6 * 2; i++) w.byte(0);
      w.bit(0);
      w.byte(1); w.byte(4); // flags: one varint
      for (let i = 0; i < 33; i++) w.bit(0);
      w.byte(5); w.byte(0); // 5 bits of seeker
      for (let i = 0; i < 5; i++) w.bit(1);
    }
  }
  const bits = w.bits.length;
  const body = w.done();
  const len = [];
  for (let n = bits; ; n >>= 7) {
    if (n < 0x80) { len.push(n); break; }
    len.push((n & 0x7f) | 0x80);
  }
  return Uint8Array.from([0x00, 0x02, 0x58, 0xdb, 0xf0, ...len, ...body]);
}

/**
 * A camera MPI packet's data (see readCamera in packages/shared/wrpl.js):
 * the recorder's (message d043): q [x, y, z, w], off (from the aircraft,
 * world axes), local (the same in the aircraft's axes); or with `unit` (the
 * aircraft's compressed id as hex) a player's (f0cc): q, off, aim.
 */
export function cameraPacket({ q, off, local, aim = [0, 0, 1], unit, zoom = 1 }) {
  if (unit) {
    const id = unit.match(/../g).map((h) => parseInt(h, 16));
    const out = new Uint8Array(3 + id.length + 2 + 56);
    out.set([0x00, 0xff, 0x07, ...id, 0xcc, 0xf0, 0x35, 0x00, 0xfe, 0x01]);
    const v = new DataView(out.buffer);
    [...q, ...off, ...aim].forEach((x, i) => v.setFloat32(3 + id.length + 6 + i * 4, x, true));
    return out;
  }
  const out = new Uint8Array(5 + 66);
  out.set([0x00, 0xab, 0x16, 0x43, 0xd0, 0x3f, 0x00, 0xfe, 0x01]);
  const v = new DataView(out.buffer);
  [...q, ...off, zoom, ...local, ...aim].forEach((x, i) => v.setFloat32(9 + i * 4, x, true));
  return out;
}

/**
 * A flight state packet's data (FMSync, see packages/shared/wrpl.js):
 * aircraft: [{ slot, pos: [x, altitude, z], ammo, weapons, decoys, flaps, airbrake, euler }] (flaps
 * and airbrake 0-15), the least the game
 * writes for each (no engines, sensors or targets). `old`: the layout of
 * older replays: 1 (version 101374) rounds alone per weapon, no
 * countermeasures byte; 2 (101301) no sensors byte either.
 * @param {any[]} aircraft
 * @param {{ old?: number | boolean }} [opts]
 */
export function flightPacket(aircraft, { old = false } = {}) {
  const w = new BitWriter();
  for (const a of aircraft) {
    w.bit(1); // slot written out
    w.byte(a.slot); // slots below 128: one varint byte
    w.bit(0); // has data
    w.bit(0); w.bit(0);
    w.bit(0); w.u32(0xdeadbeef); w.bit(1);
    w.bit(0); // no extra flags
    // ammo: rounds per gun (below 64), first as the game lists guns;
    // weapons: missiles after them, n extra values each (ammo 1)
    const weapons = a.weapons || [];
    const ammo = a.ammo || [];
    // decoys: countermeasure launchers' rounds (below 64), last
    const decoys = a.decoys || [];
    w.byte((weapons.length + ammo.length + decoys.length) * 2); // zigzag count
    for (const n of ammo) { w.byte(n * 2); if (!old) w.byte(0); }
    for (const n of weapons) { w.byte(2); w.byte(n * 2); for (let i = 0; i < n; i++) w.byte(6); }
    for (const n of decoys) { w.byte(n * 2); w.byte(0); }
    for (const v of a.pos) w.f32(v);
    w.u32(a.euler ?? 0); w.u32(2); // which way it points (pack_euler), its velocity
    w.align();
    w.bytes([((a.flaps || 0) << 4) | 8, 8, (a.airbrake || 0) | 0x20, 4, 5, 6, 7]); // state: flaps, airbrake
    w.byte(0); // engines
    if (Number(old) < 2) w.byte(0); // sensors
    if (!old) w.byte(0); // countermeasures
    for (let i = 0; i < 4; i++) w.bit(0); // targets
    w.bit(0); w.bit(0);
  }
  w.bit(1); w.byte(0xff); w.byte(0x0f); // slot 0x7ff: the end
  for (let i = 0; i < 3; i++) w.f32(0);
  return Uint8Array.from([0, ...w.done()]);
}
