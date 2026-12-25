/**
 * Renders one saved moment (`moments.ts`) with the game's own 3D models: field, robots and
 * elements are the ones the 3D view draws, posed by the ones the simulator computed. Only the
 * light, the camera and the backdrop are this file's.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBiobuzzField, updateBiobuzzField } from '../../src/games/biobuzz/scene/renderField';
import { buildBiobuzzRobots, updateBiobuzzRobots } from '../../src/games/biobuzz/scene/renderRobots';
import { buildBiobuzzElements, setElementDetail, updateBiobuzzElements } from '../../src/games/biobuzz/scene/renderElements';
import { loadElementGeometries } from '../../src/games/biobuzz/scene/renderElementsGlb';
import type { World } from '../../src/types';

const q = new URLSearchParams(location.search);
const nums = (k: string, d: string): number[] => (q.get(k) ?? d).split(',').map(Number);
const { world, trails } = (await (await fetch(q.get('w')!)).json()) as { world: World; trails: [number, number, number][][] };
const only = q.get('only')?.split(',').map(Number);
if (only) world.robots = world.robots.filter((r) => only.includes(r.id));

const W = innerWidth;
const H = innerHeight;
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(W, H);
r.setPixelRatio(Number(q.get('dpr') ?? 1));
document.body.append(r.domElement);
r.shadowMap.enabled = true;
r.shadowMap.type = THREE.PCFShadowMap;
r.toneMapping = THREE.ACESFilmicToneMapping;
r.toneMappingExposure = Number(q.get('exp') ?? 1.1);

const s = new THREE.Scene();
const BG = '#070a14';
s.background = new THREE.Color(BG);
s.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
s.environmentIntensity = 0.22;

await loadElementGeometries();
const field = await buildBiobuzzField('high');
const robots = buildBiobuzzRobots();
const els = buildBiobuzzElements('sphere');
setElementDetail(els, 'cad');
await new Promise((ok) => setTimeout(ok, 300));
updateBiobuzzField(field, world);
updateBiobuzzRobots(robots, world);
updateBiobuzzElements(els, world);
s.add(field.group, robots.group, els.group);
s.traverse((o) => {
  const m = o as THREE.Mesh;
  if (!m.isMesh) return;
  const mats = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[];
  if (mats.some((x) => !x.transparent)) m.castShadow = true;
  m.receiveShadow = true;
});

// the floor beyond the field
const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshLambertMaterial({ color: '#0b0f1c' }));
ground.position.z = -1;
ground.receiveShadow = true;
s.add(ground);
s.fog = new THREE.Fog(BG, 220, 620);

// a faint honeycomb a long way behind the field, blue to red across the picture
{
  const R = 26;
  const hexPath = (rad: number, rev = false): THREE.Vector2[] => {
    const v = Array.from({ length: 6 }, (_, i) => new THREE.Vector2(Math.cos((i + 0.5) * (Math.PI / 3)) * rad, Math.sin((i + 0.5) * (Math.PI / 3)) * rad));
    return rev ? v.reverse() : v;
  };
  const shape = new THREE.Shape(hexPath(R - 1));
  shape.holes.push(new THREE.Path(hexPath(R - 1.9, true)));
  const g = new THREE.ShapeGeometry(shape);
  const wall = new THREE.Group();
  for (let j = 0; j < 9; j++)
    for (let i = -16; i <= 16; i++) {
      const k = (i + 16) / 32;
      const seed = Math.abs(Math.sin(i * 12.98 + j * 78.2) * 43758.5) % 1;
      const col = new THREE.Color('#2456e6').lerp(new THREE.Color('#c01020'), k).multiplyScalar((0.05 + 0.16 * seed ** 3) * (1 - j / 10));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, fog: false }));
      m.position.set((i + (j % 2) / 2) * R * Math.sqrt(3), 0, j * R * 1.5 + 6);
      m.rotation.x = Math.PI / 2;
      wall.add(m);
    }
  const [cx, cy] = nums('c', '-60,-120,34');
  const [tx, ty] = nums('t', '0,0,28');
  const a = Math.atan2(ty - cy, tx - cx);
  wall.position.set(tx + Math.cos(a) * 250, ty + Math.sin(a) * 250, 0);
  wall.rotation.z = a - Math.PI / 2;
  s.add(wall);
}

// where each POLLEN in the air has been: the path the simulator recorded, fading at the muzzle
if (q.get('trail') !== '0') {
  for (const p of trails) {
    if (p.length < 4) continue;
    const pts = p.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, 0.22, 6);
    s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#f2bb14', transparent: true, opacity: 0.32, depthWrite: false })));
  }
}

const spot = (c: string, i: number, p: number[], t: number[], a: number, shadow = false): void => {
  const L = new THREE.SpotLight(c, i, 0, a, 0.8, 1.2);
  L.position.set(p[0], p[1], p[2]);
  L.target.position.set(t[0], t[1], t[2]);
  if (shadow) {
    L.castShadow = true;
    L.shadow.mapSize.set(4096, 4096);
    L.shadow.bias = -0.0005;
    L.shadow.normalBias = 0.4;
    L.shadow.camera.near = 40;
    L.shadow.camera.far = 600;
  }
  s.add(L, L.target);
};
const c = nums('c', '-60,-120,34');
const t = nums('t', '0,0,28');
// key over the camera's left shoulder, blue from behind on one side, red on the other
const d = new THREE.Vector3(t[0] - c[0], t[1] - c[1], 0).normalize();
const side = new THREE.Vector3(d.y, -d.x, 0);
const at = (f: number, l: number, z: number): number[] => [t[0] + d.x * f + side.x * l, t[1] + d.y * f + side.y * l, z];
spot('#fff4e6', Number(q.get('key') ?? 1900), at(-90, -90, 170), [t[0], t[1], 10], 0.7, true);
spot('#2f62ff', Number(q.get('blue') ?? 1500), at(110, -140, 80), [t[0], t[1], 25], 0.8);
spot('#ff2a30', Number(q.get('red') ?? 1000), at(110, 140, 70), [t[0], t[1], 25], 0.8);

const cam = new THREE.PerspectiveCamera(nums('fov', '34')[0], W / H, 1, 3000);
cam.up.set(0, 0, 1);
cam.position.set(c[0], c[1], c[2]);
cam.lookAt(t[0], t[1], t[2]);
const o = nums('off', '0,0');
cam.setViewOffset(W, H, o[0] * W, o[1] * H, W, H);
r.render(s, cam);
(window as unknown as { ready: number }).ready = 1;
