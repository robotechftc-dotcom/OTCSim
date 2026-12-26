import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VenueSpec } from '../graphics/environments';

/**
 * THE AUDIENCE of a competition venue (owner, 2026-12-26: the simulator "feels very empty"):
 * seating on all four sides, the two drive teams and the referees beside the field, and screens
 * over the stands. `renderVenue.ts` adds it to any venue whose spec has `crowd`.
 *
 * ⚠️ **THE FIELD STAYS THE MOST SATURATED THING ON SCREEN.** The shirts are blocks of team colour,
 * but none is an alliance red, an alliance blue or a POLLEN yellow, and everything is drawn at
 * `HOUSE_DIM`. The purple/blue house light is BAKED into the audience's own colours: a real light
 * would also tint the mat, the elements and the robots (the first mock-up did).
 *
 * ⚠️ **THE STANDS ARE CLOSER THAN THE CAMERAS CAN GO**, on purpose (owner: "bring the crowd
 * closer"). The orbit ring reaches 620 in and the front row is at `CROWD_INNER`, so whatever
 * stands between the eye and the field is hidden: `updateCrowdView`, called once per frame. The
 * room's own walls still obey `VENUE_MIN_HALF`.
 *
 * COST: a person is ONE instance of one merged geometry with three instance colours (shirt, skin,
 * hair), so a bank is three draws: the seats, the front rows, and the back rows with a simpler
 * person. Nothing moves, so nothing is uploaded after the build.
 */

export type CrowdDetail = 'low' | 'high';

/** field centre → the middle of the front row, inches. The ALLIANCE AREAS and the drive teams
 * (to about 130 in) have to fit in front of it. */
export const CROWD_INNER = 205;
const ROWS = 9;
const TREAD = 30;
const RISE = 15;
const FRONT_H = 26;
const PITCH = 19;
/** rows from here back are far enough away for the simpler person. */
const FAR_ROW = 3;
const RAIL_GAP = 22;

/** how bright the audience is drawn, against a field drawn at 1. */
const HOUSE_DIM = 0.42;
const FLOOR_DIM = 0.45;

const SHIRTS = [0x2f9a80, 0xa84f7c, 0x6a4c9c, 0xb8682f, 0x3f7f52, 0x9aa0a8, 0x23262c, 0x23262c];
const PLAIN = [0x23262c, 0x3a3f48, 0x6d727a, 0x4b3f3a, 0x2d3a4a];
const SKIN = [0xf0c8a4, 0xd9a47c, 0xb37b52, 0x8a5a3a, 0x5c3b28];
const HAIR = [0x16110e, 0x2a1b12, 0x4a2f1b, 0x7a5a34, 0x111114, 0x8b8b8b];
/** exported for the RENDER lane, which holds them to the colour rule in the header. */
export const CROWD_SHIRTS: readonly number[] = [...SHIRTS, ...PLAIN];
const REF_SHIRT = 0xb9bcc2;
const TEAM_SHIRTS = [0x5b4390, 0x24272e];

/** a deterministic stream: the same audience in every build and every exported frame. */
function stream(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ──────────────────────────────────────────────────────────────────────────────── a person ──

/** which instance colour a vertex takes. `DARK` is the shared trouser/stripe tone. */
const SHIRT = 0;
const SKIN_PART = 1;
const HAIR_PART = 2;
const DARK = 3;

function part(geo: THREE.BufferGeometry, id: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv');
  g.setAttribute('part', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(id), 1));
  return g;
}

function block(w: number, d: number, h: number, x: number, y: number, z: number, id: number): THREE.BufferGeometry {
  return part(new THREE.BoxGeometry(w, d, h).translate(x, y, z), id);
}

/** drop the triangles facing down or away from the field: a bank is only ever seen from the front
 * (`updateCrowdView`), and on Low these are a third of the audience. */
function frontOnly(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nor = geo.attributes.normal;
  const keep: number[] = [];
  for (let i = 0; i < nor.count; i += 3) if (nor.getZ(i) > -0.9 && nor.getY(i) < 0.9) keep.push(i, i + 1, i + 2);
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'part']) {
    const a = geo.attributes[name] as THREE.BufferAttribute;
    const n = a.itemSize;
    const data = new Float32Array(keep.length * n);
    keep.forEach((v, i) => {
      for (let k = 0; k < n; k++) data[i * n + k] = a.array[v * n + k];
    });
    out.setAttribute(name, new THREE.BufferAttribute(data, n));
  }
  geo.dispose();
  return out;
}

/** one person facing −y, hips at z = 0 (seated) or feet at z = 0 (standing). */
function personGeometry(detail: CrowdDetail | 'far', pose: 'seated' | 'referee' | 'driver'): THREE.BufferGeometry {
  const lift = pose === 'seated' ? 0 : 32;
  const parts: THREE.BufferGeometry[] = [];
  if (detail === 'low') {
    parts.push(block(14, 9, 17, 0, 0, 9 + lift, SHIRT), block(8, 8, 7, 0, -0.6, 21.5 + lift, SKIN_PART), block(9, 9, 4, 0, 0.6, 26.5 + lift, HAIR_PART));
  } else if (detail === 'far') {
    const torso = new THREE.CylinderGeometry(7.6, 6, 17, 6, 1, true).rotateX(Math.PI / 2).scale(1.2, 0.72, 1).translate(0, 0, 9);
    const shoulders = new THREE.CircleGeometry(7.6, 6).rotateZ(Math.PI / 6).scale(1.2, 0.72, 1).translate(0, 0, 17.5);
    const head = new THREE.SphereGeometry(4.6, 5, 3).rotateX(Math.PI / 2).scale(0.92, 1, 1.15).translate(0, -0.6, 22.5);
    const hair = new THREE.SphereGeometry(5, 5, 2, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1.02, 1.12).translate(0, 1.1, 23.6);
    return mergeGeometries([part(torso, SHIRT), part(shoulders, SHIRT), part(head, SKIN_PART), part(hair, HAIR_PART)])!;
  } else {
    const torso = new THREE.CylinderGeometry(6.6, 5.2, 17, 6, 1, true).rotateX(Math.PI / 2).scale(1.15, 0.72, 1).translate(0, 0, 9 + lift);
    const shoulders = new THREE.CircleGeometry(6.6, 6).rotateZ(Math.PI / 6).scale(1.15, 0.72, 1).translate(0, 0, 17.5 + lift);
    const head = new THREE.SphereGeometry(4.6, 6, 4).rotateX(Math.PI / 2).scale(0.92, 1, 1.15).translate(0, -0.6, 22.5 + lift);
    const hair = new THREE.SphereGeometry(4.9, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1.02, 1.12).translate(0, 1.1, 23.6 + lift);
    parts.push(part(torso, SHIRT), part(shoulders, SHIRT), part(head, SKIN_PART), part(hair, HAIR_PART));
    for (const sx of [-1, 1]) {
      // forearms forward: a hand in a lap, or on a gamepad
      const arm = new THREE.CylinderGeometry(2.3, 2, 9, 4, 1, true).translate(sx * 7.4, -3, 9 + lift);
      parts.push(part(arm, SHIRT));
    }
  }
  if (pose === 'seated') {
    parts.push(block(12, 13, 5, 0, -8, 1.5, DARK));
  } else {
    parts.push(block(5.2, 6, 33, -3.3, 0, 16.5, DARK), block(5.2, 6, 33, 3.3, 0, 16.5, DARK));
  }
  if (pose === 'referee') {
    const n = detail === 'low' ? 1 : 2; // fewer, wider stripes where the picture is drawn at 75 %
    for (let k = -n; k <= n; k++) parts.push(block(2.8 / n, 10.4, 15, k * (n === 1 ? 4.4 : 2.9), 0, 9 + lift, DARK));
  }
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return detail === 'low' && pose === 'seated' ? frontOnly(merged) : merged;
}

/** one Lambert material that reads the three instance colours by `part`. */
function personMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float part;\nattribute vec3 skinTint;\nattribute vec3 hairTint;')
      .replace(
        '#include <color_vertex>',
        '#include <color_vertex>\nvColor.rgb = part < 0.5 ? instanceColor.rgb : part < 1.5 ? skinTint : part < 2.5 ? hairTint : vec3( 0.008, 0.01, 0.014 );',
      );
  };
  mat.customProgramCacheKey = () => 'bb-crowd-person';
  return mat;
}

interface Person {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  shirt: number;
}

function people(
  name: string,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  list: readonly Person[],
  rnd: () => number,
  light: (p: Person, out: THREE.Color) => THREE.Color,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  mesh.name = name;
  const skin = new Float32Array(list.length * 3);
  const hair = new Float32Array(list.length * 3);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 0, 1);
  const lit = new THREE.Color();
  const c = new THREE.Color();
  const tint = (hex: number): THREE.Color => c.setHex(hex).multiply(lit).multiplyScalar(0.85 + rnd() * 0.3);
  list.forEach((p, i) => {
    m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.yaw), new THREE.Vector3(p.scale, p.scale, p.scale));
    mesh.setMatrixAt(i, m);
    light(p, lit);
    mesh.setColorAt(i, tint(p.shirt));
    tint(SKIN[Math.floor(rnd() * SKIN.length)]).toArray(skin, i * 3);
    tint(HAIR[Math.floor(rnd() * HAIR.length)]).toArray(hair, i * 3);
  });
  geo.setAttribute('skinTint', new THREE.InstancedBufferAttribute(skin, 3));
  geo.setAttribute('hairTint', new THREE.InstancedBufferAttribute(hair, 3));
  mesh.computeBoundingSphere();
  return mesh;
}

// ─────────────────────────────────────────────────────────────────────────────── the stands ──

function buildBank(spec: VenueSpec, detail: CrowdDetail, side: number): THREE.Group {
  const rnd = stream(101 + side * 977);
  const g = new THREE.Group();
  g.name = 'bb-crowd:bank';
  g.rotation.z = (side * Math.PI) / 2;

  const seats = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(spec.trim).multiplyScalar(0.35) }),
    ROWS + 2,
  );
  seats.name = 'bb-crowd:seats';
  const m = new THREE.Matrix4();
  const near: Person[] = [];
  const far: Person[] = [];
  // one shirt per BLOCK of seats, so the stands read as teams sitting together
  const blocks = Array.from({ length: 48 }, () => SHIRTS[Math.floor(rnd() * SHIRTS.length)]);
  const step = detail === 'low' ? PITCH * 1.6 : PITCH;
  for (let j = 0; j < ROWS; j++) {
    const y = CROWD_INNER + j * TREAD;
    const h = FRONT_H + j * RISE;
    // each row is as long as it is far away, so the four banks close into a bowl at the corners
    const half = y - TREAD / 2;
    m.makeScale(half * 2, TREAD, h).setPosition(0, y, h / 2);
    seats.setMatrixAt(j, m);
    const n = Math.floor((half * 2 - 30) / step);
    for (let k = 0; k < n; k++) {
      const x = (k + 0.5 - n / 2) * step + (rnd() - 0.5) * 5;
      if (Math.abs(Math.abs(x) - 105) < 12) continue; // the aisles
      if (rnd() > 0.93) continue;
      const b = Math.floor((x + 460 + j * 9) / 115) + (j > 4 ? 13 : 0);
      (j < FAR_ROW ? near : far).push({
        x,
        y: y + 4,
        z: h,
        yaw: (rnd() - 0.5) * 0.5,
        scale: 0.9 + rnd() * 0.22,
        shirt: rnd() < 0.72 ? blocks[b % blocks.length] : PLAIN[Math.floor(rnd() * PLAIN.length)],
      });
    }
  }
  const rail = CROWD_INNER - RAIL_GAP;
  m.makeScale(rail * 2, 1.5, 26).setPosition(0, rail, 13);
  seats.setMatrixAt(ROWS, m);
  m.makeScale(rail * 2, 2, 2.5).setPosition(0, rail, 36);
  seats.setMatrixAt(ROWS + 1, m);
  seats.computeBoundingSphere();

  const wash = spec.crowd!.wash;
  const a = new THREE.Color(wash[side % 2]);
  const b = new THREE.Color(wash[(side + 1) % 2]);
  const white = new THREE.Color(1, 1, 1);
  const light = (p: Person, out: THREE.Color): THREE.Color => {
    // the house light falls off toward the back rows and changes colour along the bank
    const back = (p.y - CROWD_INNER) / (ROWS * TREAD);
    const along = Math.min(1, Math.max(0, p.x / (2 * p.y) + 0.5));
    return out.copy(a).lerp(b, along).lerp(white, 0.5 - back * 0.3).multiplyScalar(HOUSE_DIM * (1.2 - back * 0.25));
  };
  g.add(
    seats,
    people('bb-crowd:front', personGeometry(detail, 'seated'), personMaterial(), near, rnd, light),
    people('bb-crowd:back', personGeometry(detail === 'low' ? 'low' : 'far', 'seated'), personMaterial(), far, rnd, light),
  );
  return g;
}

// ──────────────────────────────────────────────────────────────────────── beside the field ──

/** two drive teams of three behind each alliance wall and a referee near each corner. Each knot
 * of people is its own mesh so it can be hidden alone (`updateCrowdView`). */
function buildFieldside(detail: CrowdDetail): THREE.Object3D[] {
  const rnd = stream(5077);
  const out: THREE.Object3D[] = [];
  const light = (_p: Person, c: THREE.Color): THREE.Color => c.setRGB(FLOOR_DIM, FLOOR_DIM, FLOOR_DIM * 1.12);
  const add = (name: string, pose: 'referee' | 'driver', list: Person[], axis: 'x' | 'y'): void => {
    const mesh = people(name, personGeometry(detail, pose), personMaterial(), list, rnd, light);
    let cx = 0;
    let cy = 0;
    for (const p of list) {
      cx += p.x / list.length;
      cy += p.y / list.length;
    }
    mesh.userData.stand = { x: cx, y: cy, axis } satisfies Standing;
    out.push(mesh);
  };
  for (const sx of [-1, 1]) {
    for (const [t, ys] of [[-74, -58, -44], [44, 60, 76]].entries()) {
      add(
        'bb-crowd:team',
        'driver',
        ys.map((y, k) => ({ x: sx * (k === 1 ? 122 : 110), y, z: 0, yaw: (-sx * Math.PI) / 2, scale: 0.92 + rnd() * 0.12, shirt: TEAM_SHIRTS[t] })),
        'x',
      );
    }
    for (const sy of [-1, 1]) {
      add('bb-crowd:referee', 'referee', [{ x: sx * 54, y: sy * 104, z: 0, yaw: sy > 0 ? 0 : Math.PI, scale: 0.98, shirt: REF_SHIRT }], 'y');
    }
  }
  return out;
}

// ────────────────────────────────────────────────────────────────────────────── the screens ──

/** four hanging screens. One draw, and single-sided: from behind (a camera zoomed out past them)
 * they are not there, so they can never cover the field. */
function buildScreens(): THREE.InstancedMesh {
  const cv = document.createElement('canvas');
  cv.width = 768;
  cv.height = 320;
  const c = cv.getContext('2d')!;
  const bg = c.createLinearGradient(0, 0, 768, 320);
  bg.addColorStop(0, '#101a33');
  bg.addColorStop(1, '#241433');
  c.fillStyle = bg;
  c.fillRect(0, 0, 768, 320);
  c.textAlign = 'center';
  c.fillStyle = '#d9deea';
  c.font = '800 150px sans-serif';
  c.fillText('OTC', 384, 180);
  c.fillStyle = '#97a2ba';
  c.font = '500 38px sans-serif';
  c.fillText('Online Tech Challenge', 384, 248);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(230, 96).rotateX(Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map, color: 0xb8b8b8 }), 4);
  mesh.name = 'bb-crowd:screens';
  const at = CROWD_INNER + ROWS * TREAD + 10;
  const m = new THREE.Matrix4();
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    m.makeRotationZ(a).setPosition(-Math.sin(a) * at, Math.cos(a) * at, 222);
    mesh.setMatrixAt(i, m);
  }
  mesh.computeBoundingSphere();
  return mesh;
}

/** the house light on the floor: a ring that starts black OUTSIDE the field's corners, so it adds
 * nothing to the mat, and brightens toward the stands. */
function buildGlow(wash: readonly [number, number]): THREE.Mesh {
  const geo = new THREE.RingGeometry(GLOW_FROM, CROWD_INNER * 1.45, 48, 6);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const a = new THREE.Color(wash[0]);
  const b = new THREE.Color(wash[1]);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.hypot(x, y);
    const k = (r - GLOW_FROM) / (CROWD_INNER * 1.45 - GLOW_FROM);
    c.copy(a).lerp(b, 0.5 + (0.5 * x * y * 2) / (r * r)).multiplyScalar(0.07 * Math.sin(Math.PI * Math.min(1, Math.max(0, k)))).toArray(col, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  // it lies on the venue's ground (z −0.75), under the CAD's tape (z −0.59)
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -1;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'bb-crowd:glow';
  mesh.position.z = -0.7;
  return mesh;
}
/** past the field's own corners (70.7 in square ⇒ 100 in out). */
const GLOW_FROM = 101;

// ───────────────────────────────────────────────────────────────────────────────── assembly ──

interface Standing {
  x: number;
  y: number;
  /** which field edge they stand behind. */
  axis: 'x' | 'y';
}

export function buildCrowd(spec: VenueSpec, detail: CrowdDetail): THREE.Group {
  const g = new THREE.Group();
  g.name = 'bb-venue:crowd';
  g.userData.ceil = spec.ceil;
  for (let side = 0; side < 4; side++) {
    const bank = buildBank(spec, detail, side);
    bank.userData.normal = { x: -Math.round(Math.sin(bank.rotation.z)), y: Math.round(Math.cos(bank.rotation.z)) };
    g.add(bank);
  }
  g.add(...buildFieldside(detail), buildScreens(), buildGlow(spec.crowd!.wash));
  return g;
}

/** closer than this to the eye, a standing person fills the frame. */
const STAND_CLEAR = 130;

/**
 * HIDE WHATEVER IS BETWEEN THE EYE AND THE FIELD: a bank the camera is over or behind, and any
 * team or referee on the camera's own side or right beside it. The lighting grid goes too once a
 * zoomed-out camera rises to it: at full orbit zoom a beam crossed the whole picture. Only `visible` flags, no
 * allocation, once per frame.
 */
export function updateCrowdView(venue: THREE.Object3D | null, eye: { x: number; y: number; z: number }): void {
  const crowd = venue?.getObjectByName('bb-venue:crowd');
  if (!venue || !crowd) return;
  const under = eye.z < (crowd.userData.ceil as number) - 90;
  for (const o of venue.children) if (o.name === 'bb-venue:truss' || o.name === 'bb-venue:fittings') o.visible = under;
  for (const o of crowd.children) {
    const n = o.userData.normal as { x: number; y: number } | undefined;
    if (n) {
      o.visible = eye.x * n.x + eye.y * n.y < CROWD_INNER - RAIL_GAP - 10;
      continue;
    }
    const s = o.userData.stand as Standing | undefined;
    if (!s) continue;
    const mine = s.axis === 'x' ? s.x : s.y;
    const theirs = s.axis === 'x' ? eye.x : eye.y;
    const behind = theirs * Math.sign(mine) > Math.abs(mine) - 12;
    o.visible = !behind && Math.hypot(eye.x - s.x, eye.y - s.y) > STAND_CLEAR;
  }
}
