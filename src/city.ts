import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const rng = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
};

const MAT_CACHE = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: number, rough = 0.75, metal = 0): THREE.MeshStandardMaterial {
  const key = `${color}_${rough}_${metal}`;
  let m = MAT_CACHE.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    MAT_CACHE.set(key, m);
  }
  return m;
}

/* ── Geometri havuzu ──
   Şehir aynı ölçüdeki kutuyu/silindiri binlerce kez kuruyor: tek başına
   0.7×0.45×0.7'lik kutudan 952, 0.35×0.45'lik pencere düzleminden 2138 adet
   var. Her biri ayrı BufferGeometry olduğunda hepsi ayrı bir GPU tamponu
   olarak yükleniyordu. Aynı parametreler aynı geometriyi döndürünce ~12.000
   tahsis ~1.100'e iniyor; ayrıca örnekleme (InstancedMesh) ve birleştirme
   için gereken ön koşul da bu.

   Havuzdaki geometriler paylaşımlıdır: hiçbir yerde translate/scale/dispose
   edilmemeleri gerekir. Bina silme akışı yalnızca grubu sahneden çıkarır,
   dispose etmez — bu yüzden paylaşım güvenli. */
const GEO_CACHE = new Map<string, THREE.BufferGeometry>();
function pooled<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = GEO_CACHE.get(key) as T | undefined;
  if (!g) {
    g = make();
    GEO_CACHE.set(key, g);
  }
  return g;
}

function boxGeo(w: number, h: number, d: number): THREE.BoxGeometry {
  return pooled(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
}
function cylGeo(rt: number, rb: number, h: number, seg = 10): THREE.CylinderGeometry {
  return pooled(`c${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
}
function planeGeo(w: number, h: number): THREE.PlaneGeometry {
  return pooled(`p${w},${h}`, () => new THREE.PlaneGeometry(w, h));
}
// küre ve koni bazı yerlerde dilim/kapak parametreleriyle de kuruluyor;
// anahtar tüm argümanları kapsasın ki farklı varyantlar birbirine karışmasın
function sphereGeo(r: number, ws = 12, hs = 10, ...rest: number[]): THREE.SphereGeometry {
  return pooled(`s${r},${ws},${hs},${rest}`, () => new THREE.SphereGeometry(r, ws, hs, ...rest));
}
function coneGeo(r: number, h: number, seg = 10, ...rest: (number | boolean)[]): THREE.ConeGeometry {
  return pooled(`n${r},${h},${seg},${rest}`, () => new THREE.ConeGeometry(r, h, seg, ...(rest as [])));
}
function circleGeo(r: number, seg = 16): THREE.CircleGeometry {
  return pooled(`i${r},${seg}`, () => new THREE.CircleGeometry(r, seg));
}
function torusGeo(r: number, tube: number, rs: number, ts: number): THREE.TorusGeometry {
  return pooled(`t${r},${tube},${rs},${ts}`, () => new THREE.TorusGeometry(r, tube, rs, ts));
}

function box(
  w: number,
  h: number,
  d: number,
  m: THREE.Material,
  x: number,
  y: number,
  z: number,
  cast = false,
  receive = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(boxGeo(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

function cyl(
  rt: number,
  rb: number,
  h: number,
  m: THREE.Material,
  x: number,
  y: number,
  z: number,
  seg = 10,
  cast = false,
  receive = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(cylGeo(rt, rb, h, seg), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

function planeY(w: number, d: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(planeGeo(w, d), m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  return mesh;
}

const FACADE = [0xe8ddd0, 0xd9cfc2, 0xc8bdb0, 0xb8c4c8, 0xd4c8b8, 0xc0c8c4, 0xe0d4c4, 0xb0a898];
const ACCENT = [0x8b4513, 0x5d4037, 0x37474f, 0x6d4c41, 0x455a64, 0x795548];
const ROOF = [0x3d4450, 0x4a3728, 0x5c4033, 0x2c3540, 0x6b3a2a];
const CAR = [
  0xb71c1c, 0x0d47a1, 0x1565c0, 0x212121, 0x9e9e9e, 0x37474f, 0x1b5e20, 0x4e342e,
  0xfafafa, 0xe65100, 0x6a1b9a, 0x00838f, 0x263238, 0xb0bec5, 0xc62828, 0x37474f,
  0xffb300, 0x004d40, 0x455a64, 0x5d4037,
];

const S = 5; // city scale multiplier

interface Veh {
  ref: unknown;
  axis: "x" | "z";
  dir: number;
  x: number;
  z: number;
  lat: number;
}

export type Signal = "green" | "yellow" | "red";

interface SigHead {
  r: THREE.MeshStandardMaterial;
  y: THREE.MeshStandardMaterial;
  g: THREE.MeshStandardMaterial;
  face: "ns" | "ew";
}

export interface CityAnim {
  cars: {
    root: THREE.Group;
    speed: number;
    axis: "x" | "z";
    dir: number;
    min: number;
    max: number;
    canTurn: boolean;
    turnCd: number;
    blend: number;
    blendFrom: number;
    blendTo: number;
  }[];
  parkers: Parker[];
  parkingSpots: { x: number; z: number; ry: number }[];
  people: {
    root: THREE.Group;
    path: THREE.Vector3[];
    idx: number;
    t: number;
    speed: number;
    phase: number;
    gait: number;
    radius: number;
    fallen?: boolean;
    fallDir?: number;
  }[];
  bus: BusInfo | null;
  busPeds: BusPed[];
  sig: { ns: Signal; ew: Signal; phase: number; timer: number; heads: SigHead[] };
  colliders: { id?: string; minX: number; maxX: number; minZ: number; maxZ: number }[];
  vehicles: THREE.Group[];
  horses: {
    root: THREE.Group;
    path: THREE.Vector3[];
    idx: number;
    speed: number;
    gait: number;
  }[];
  buildings: Map<string, BuildingInfo>;
  blocksGroup: THREE.Group | null;
  parentGroup?: THREE.Group;
}

export interface BuildingInfo {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  face: number;
  seed: number;
  flag?: boolean;
  type?: "building" | "parking" | "lamp" | "tree" | "gas_station" | "coffee_shop" | "pizza_shop" | "farm_breakfast" | "ice_cream_shop";
  capacity?: number;
  deleted?: boolean;
  group?: THREE.Group;
}

interface Parker {
  root: THREE.Group;
  axis: "x" | "z";
  dir: number;
  min: number;
  max: number;
  speed: number;
  laneA: number; // lateral coord (x when axis z, z when axis x)
  curbA: number; // lateral coord at the curb
  along: number; // position along the travel axis
  parkTrigger: number; // along-position where it pulls in
  hold: number; // seconds to stay parked
  state: "drive" | "parking" | "parked" | "leaving";
  timer: number;
}

// bus that runs along the EW road and stops at the bus stop
interface BusInfo {
  root: THREE.Group;
  axis: "x";
  dir: number;
  lane: number; // z position (stays in the EW road)
  along: number; // x position
  min: number;
  max: number;
  speed: number;
  stopX: number;
  state: "drive" | "stop";
  dwell: number;
  timer: number;
  cool: boolean;
}

type BusPedState = "wait" | "board" | "boarded" | "alight" | "gone";
interface BusPed {
  root: THREE.Group;
  kind: "waiter" | "alight";
  state: BusPedState;
  target: THREE.Vector3;
  home: THREE.Vector3;
  gait: number;
  speed: number;
}

export function buildCity(scene: THREE.Scene, parent: THREE.Group): CityAnim {
  const rand = rng(42);
  const anim: CityAnim = {
    cars: [],
    parkers: [],
    parkingSpots: [],
    people: [],
    bus: null,
    busPeds: [],
    sig: { ns: "green", ew: "red", phase: 0, timer: 7, heads: [] },
    colliders: [],
    vehicles: [],
    horses: [],
    buildings: new Map(),
    blocksGroup: null,
    parentGroup: parent,
  };
  void scene;

  buildRoadGrid(parent);
  buildSidewalks(parent);
  buildBlocks(parent, rand, anim);
  buildPark(parent, rand);
  buildStreetFurniture(parent, rand);
  buildTrees(parent, rand);
  placeTraffic(parent, anim, rand);
  placePedestrians(parent, anim, rand);
  buildParkingLot(parent, anim);
  if (false) placeBus(parent, anim, rand); // otobüs devre dışı (çiftlik önü)
  buildTrafficLights(parent, anim);
  buildSkyline(parent, rand);
  buildFootballField(parent);

  mergeStaticCity(parent, anim);

  return anim;
}

// road network as axis-aligned bands (used both to draw roads and to keep
// custom "ada" plots from covering the asphalt)
const NS_ROADS = [
  { x: -14, w: 7.2, z0: -55 * S, z1: 70 * S },
  { x: -28 * S, w: 5.6, z0: -40 * S, z1: 55 * S },
  { x: 28 * S, w: 5.6, z0: -40 * S, z1: 55 * S },
  { x: -56 * S, w: 5.2, z0: -50 * S, z1: 60 * S },
  { x: 56 * S, w: 5.2, z0: -50 * S, z1: 60 * S },
];
const EW_ROADS = [
  { z: 14, w: 6.4, x0: -50 * S, x1: 50 * S },
  { z: 32 * S, w: 5.6, x0: -45 * S, x1: 45 * S },
  { z: -18 * S, w: 5.6, x0: -40 * S, x1: -14 },
  { z: -18 * S, w: 5.6, x0: 28 * S, x1: 40 * S },
  { z: 48 * S, w: 5.2, x0: -35 * S, x1: 35 * S },
  { z: 80 * S, w: 5.2, x0: -40 * S, x1: 40 * S },
  { z: -40 * S, w: 5.2, x0: -40 * S, x1: 40 * S },
];

export const ROAD_BANDS: { axis: "x" | "z"; min: number; max: number }[] = [
  ...NS_ROADS.map((r) => ({ axis: "x" as const, min: r.x - r.w / 2, max: r.x + r.w / 2 })),
  ...EW_ROADS.map((r) => ({ axis: "z" as const, min: r.z - r.w / 2, max: r.z + r.w / 2 })),
];

// Helper to check if a coordinate falls on or too close to any road asphalt
export function isPointOnRoad(x: number, z: number, margin = 1.0): boolean {
  for (const r of NS_ROADS) {
    if (Math.abs(x - r.x) < r.w / 2 + margin && z >= r.z0 - margin && z <= r.z1 + margin) {
      return true;
    }
  }
  for (const r of EW_ROADS) {
    if (Math.abs(z - r.z) < r.w / 2 + margin && x >= r.x0 - margin && x <= r.x1 + margin) {
      return true;
    }
  }
  return false;
}

// valid intersection nodes (where an NS road crosses an EW road) + lane offsets
const NS_X = NS_ROADS.map((r) => r.x);
const EW_Z = EW_ROADS.map((r) => r.z);
const INTERSECTION_SET = new Set<string>();
for (const ns of NS_ROADS) {
  for (const ew of EW_ROADS) {
    if (ew.x0 <= ns.x && ns.x <= ew.x1 && ns.z0 <= ew.z && ew.z <= ns.z1) {
      INTERSECTION_SET.add(ns.x + "," + ew.z);
    }
  }
}
function nearestOf(arr: number[], v: number): number {
  let best = arr[0];
  let bd = Infinity;
  for (const a of arr) {
    const d = Math.abs(a - v);
    if (d < bd) {
      bd = d;
      best = a;
    }
  }
  return best;
}

function getRightLaneOffset(axis: "x" | "z", roadCoord: number, dir: number): number {
  if (axis === "z") {
    // NS road along Z axis (road center at x = roadCoord)
    // dir > 0 (towards +Z / South) -> right lane is West (-X)
    // dir < 0 (towards -Z / North) -> right lane is East (+X)
    const r = NS_ROADS.find((rd) => Math.abs(rd.x - roadCoord) < 1.5);
    const offset = r ? r.w * 0.25 : 1.5;
    return roadCoord + (dir > 0 ? -offset : offset);
  } else {
    // EW road along X axis (road center at z = roadCoord)
    // dir > 0 (towards +X / East) -> right lane is South (+Z)
    // dir < 0 (towards -X / West) -> right lane is North (-Z)
    const r = EW_ROADS.find((rd) => Math.abs(rd.z - roadCoord) < 1.5);
    const offset = r ? r.w * 0.25 : 1.5;
    return roadCoord + (dir > 0 ? offset : -offset);
  }
}

// let some cars turn at intersections onto the perpendicular road
function tryTurn(c: CityAnim["cars"][number]) {
  if (!c.canTurn || c.turnCd > 0) return;
  const TZ = 0.7;
  const TURN_CHANCE = 0.55;
    if (c.axis === "z") {
      const nsx = nearestOf(NS_X, c.root.position.x);
      if (Math.abs(c.root.position.x - nsx) > 3.5) return;
      const ewz = nearestOf(EW_Z, c.root.position.z);
      if (Math.abs(c.root.position.z - ewz) > TZ) return;
      if (!INTERSECTION_SET.has(nsx + "," + ewz)) return;
      if (Math.random() > TURN_CHANCE) return;
      const right = Math.random() < 0.5;
      const newDir = c.dir > 0 ? (right ? 1 : -1) : right ? -1 : 1;
      const lane = getRightLaneOffset("x", ewz, newDir);
      // smooth lane change instead of a hard lateral snap
      c.blend = 1;
      c.blendFrom = c.root.position.z;
      c.blendTo = lane;
      c.axis = "x";
      c.dir = newDir;
      const ew = EW_ROADS.find((r) => r.z === ewz)!;
      c.min = ew.x0 + 1.5;
      c.max = ew.x1 - 1.5;
      c.turnCd = 4;
    } else {
      const ewz = nearestOf(EW_Z, c.root.position.z);
      if (Math.abs(c.root.position.z - ewz) > 3.5) return;
      const nsx = nearestOf(NS_X, c.root.position.x);
      if (Math.abs(c.root.position.x - nsx) > TZ) return;
      if (!INTERSECTION_SET.has(nsx + "," + ewz)) return;
      if (Math.random() > TURN_CHANCE) return;
      const right = Math.random() < 0.5;
      const newDir = c.dir > 0 ? (right ? 1 : -1) : right ? -1 : 1;
      const lane = getRightLaneOffset("z", nsx, newDir);
      c.blend = 1;
      c.blendFrom = c.root.position.x;
      c.blendTo = lane;
      c.axis = "z";
      c.dir = newDir;
      const ns = NS_ROADS.find((r) => r.x === nsx)!;
      c.min = ns.z0 + 1.5;
      c.max = ns.z1 - 1.5;
      c.turnCd = 4;
    }
}

function buildRoadGrid(g: THREE.Group) {
  const asphalt = mat(0x3a3f46, 0.95);
  const line = mat(0xe8d090, 0.7, 0.05);
  line.emissive = new THREE.Color(0x332200);
  line.emissiveIntensity = 0.12;

  const ns = NS_ROADS;
  const ew = EW_ROADS;

  // 1. Draw solid asphalt at all intersection junctions
  const drawnIntersections = new Set<string>();
  for (const r of ns) {
    for (const cross of ew) {
      if (cross.x0 <= r.x && r.x <= cross.x1 && r.z0 <= cross.z && cross.z <= r.z1) {
        const key = `${r.x},${cross.z}`;
        if (!drawnIntersections.has(key)) {
          drawnIntersections.add(key);
          g.add(planeY(r.w, cross.w, asphalt, r.x, 0.012, cross.z));
        }
      }
    }
  }

  // 2. Draw NS road segments between intersections (clean edge lines & center dashes)
  for (const r of ns) {
    const crossing = ew
      .filter((cross) => cross.x0 <= r.x && r.x <= cross.x1 && r.z0 <= cross.z && cross.z <= r.z1)
      .map((cross) => ({ min: cross.z - cross.w / 2, max: cross.z + cross.w / 2 }))
      .sort((a, b) => a.min - b.min);

    let curZ = r.z0;
    for (const int of crossing) {
      if (int.min > curZ + 0.5) {
        const from = curZ;
        const to = int.min;
        const segLen = to - from;
        const midZ = (from + to) / 2;
        g.add(planeY(r.w, segLen, asphalt, r.x, 0.01, midZ));
        g.add(planeY(0.12, segLen, line, r.x - r.w * 0.42, 0.02, midZ));
        g.add(planeY(0.12, segLen, line, r.x + r.w * 0.42, 0.02, midZ));
        for (let z = from + 1.8; z < to - 1.8; z += 4.2) {
          g.add(planeY(0.14, 1.7, line, r.x, 0.021, z));
        }
      }
      curZ = Math.max(curZ, int.max);
    }
    if (curZ < r.z1 - 0.5) {
      const from = curZ;
      const to = r.z1;
      const segLen = to - from;
      const midZ = (from + to) / 2;
      g.add(planeY(r.w, segLen, asphalt, r.x, 0.01, midZ));
      g.add(planeY(0.12, segLen, line, r.x - r.w * 0.42, 0.02, midZ));
      g.add(planeY(0.12, segLen, line, r.x + r.w * 0.42, 0.02, midZ));
      for (let z = from + 1.8; z < to - 1.8; z += 4.2) {
        g.add(planeY(0.14, 1.7, line, r.x, 0.021, z));
      }
    }
  }

  // 3. Draw EW road segments between intersections (clean edge lines & center dashes)
  for (const r of ew) {
    const crossing = ns
      .filter((cross) => cross.z0 <= r.z && r.z <= cross.z1 && r.x0 <= cross.x && cross.x <= r.x1)
      .map((cross) => ({ min: cross.x - cross.w / 2, max: cross.x + cross.w / 2 }))
      .sort((a, b) => a.min - b.min);

    let curX = r.x0;
    for (const int of crossing) {
      if (int.min > curX + 0.5) {
        const from = curX;
        const to = int.min;
        const segLen = to - from;
        const midX = (from + to) / 2;
        g.add(planeY(segLen, r.w, asphalt, midX, 0.01, r.z));
        g.add(planeY(segLen, 0.12, line, midX, 0.02, r.z - r.w * 0.42));
        g.add(planeY(segLen, 0.12, line, midX, 0.02, r.z + r.w * 0.42));
        for (let x = from + 1.8; x < to - 1.8; x += 4.2) {
          g.add(planeY(1.7, 0.14, line, x, 0.021, r.z));
        }
      }
      curX = Math.max(curX, int.max);
    }
    if (curX < r.x1 - 0.5) {
      const from = curX;
      const to = r.x1;
      const segLen = to - from;
      const midX = (from + to) / 2;
      g.add(planeY(segLen, r.w, asphalt, midX, 0.01, r.z));
      g.add(planeY(segLen, 0.12, line, midX, 0.02, r.z - r.w * 0.42));
      g.add(planeY(segLen, 0.12, line, midX, 0.02, r.z + r.w * 0.42));
      for (let x = from + 1.8; x < to - 1.8; x += 4.2) {
        g.add(planeY(1.7, 0.14, line, x, 0.021, r.z));
      }
    }
  }
}

function buildSidewalks(g: THREE.Group) {
  const conc = mat(0x9aa1a9, 0.88);
  const joint = mat(0xb0a898, 0.9);
  joint.transparent = true;
  joint.opacity = 0.5;

  // Shop front plaza only (safe area away from all asphalt roads)
  const pads: [number, number, number, number][] = [
    [0, 6.6, 20, 3.2],
    [-10.5, 6, 2.8, 8.5],
  ];
  for (const [x, z, w, d] of pads) {
    g.add(planeY(w, d, conc, x, 0.025, z));
  }

  for (let x = -8; x <= 8; x += 1.6) {
    g.add(planeY(0.03, 3.0, joint, x, 0.028, 6.6));
  }
  for (let z = 5.2; z <= 8; z += 1.6) {
    g.add(planeY(16, 0.03, joint, 0, 0.028, z));
  }
}

function drawTurkishStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  angle = Math.PI,
) {
  const step = Math.PI / 5;
  const innerR = r * 0.381966;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = angle + i * step;
    const rad = i % 2 === 0 ? r : innerR;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
}

function makeTurkishFlagTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 600;
  c.height = 400;
  const x = c.getContext("2d")!;
  
  // Background Red
  x.fillStyle = "#E30A17";
  x.fillRect(0, 0, 600, 400);

  // Official Turkish Flag Proportions (Aspect ratio 1.5 : 1)
  // Height H = 400
  // 1. Outer White Circle (M1: x = 200, y = 200, r = 100)
  x.fillStyle = "#ffffff";
  x.beginPath();
  x.arc(200, 200, 100, 0, Math.PI * 2);
  x.fill();

  // 2. Inner Red Circle (M2: x = 225, y = 200, r = 80)
  x.fillStyle = "#E30A17";
  x.beginPath();
  x.arc(225, 200, 80, 0, Math.PI * 2);
  x.fill();

  // 3. Five-Pointed Star (Center: x = 360, y = 200, outer r = 50, one tip points directly left to crescent opening)
  drawTurkishStar(x, 360, 200, 50, Math.PI);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// hang a Turkish flag banner on a building's blank facade (local -x face)
function addTurkishFlag(g: THREE.Group, bw: number, h: number) {
  const H = Math.min(h - 4, 3.8);
  const W = H * 1.5;
  const flag = new THREE.Mesh(
    planeGeo(W, H),
    new THREE.MeshStandardMaterial({
      map: makeTurkishFlagTexture(),
      side: THREE.DoubleSide,
      roughness: 0.75,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  flag.position.set(-bw / 2 - 0.12, h - H / 2 - 1.2, 0);
  flag.rotation.y = -Math.PI / 2;
  flag.castShadow = false;
  g.add(flag);
}

// full-facade Turkish flag with crescent on TOP and star on the BOTTOM
function makeTurkishFlagVertTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 400;
  c.height = 600;
  const x = c.getContext("2d")!;
  x.fillStyle = "#E30A17";
  x.fillRect(0, 0, 400, 600);

  // Vertical hanging banner: crescent on top opening downwards
  // 1. Outer White Circle (M1: x = 200, y = 210, r = 100)
  x.fillStyle = "#ffffff";
  x.beginPath();
  x.arc(200, 210, 100, 0, Math.PI * 2);
  x.fill();

  // 2. Inner Red Circle (M2: x = 200, y = 235, r = 80)
  x.fillStyle = "#E30A17";
  x.beginPath();
  x.arc(200, 235, 80, 0, Math.PI * 2);
  x.fill();

  // 3. Five-Pointed Star (Center: x = 200, y = 370, outer r = 50, one tip points upwards towards crescent)
  drawTurkishStar(x, 200, 370, 50, -Math.PI / 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addTurkishFlagFull(g: THREE.Group, bw: number, bd: number, h: number) {
  const flag = new THREE.Mesh(
    planeGeo(bw * 0.96, h * 0.96),
    new THREE.MeshStandardMaterial({
      map: makeTurkishFlagVertTexture(),
      side: THREE.DoubleSide,
      roughness: 0.75,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  flag.position.set(0, h / 2, -bd / 2 - 0.12);
  flag.rotation.y = Math.PI;
  flag.castShadow = false;
  g.add(flag);
}

// Grand rustic wooden ranch/farm gate + 3-rail perimeter fencing for A11·P2
function addPlotFence(g: THREE.Group, r: { x0: number; x1: number; z0: number; z1: number }) {
  const postM = mat(0x5c3d28, 0.85); // Dark rustic timber
  const railM = mat(0x7a5230, 0.85); // Weathered wooden rails
  const gateM = mat(0x6e482b, 0.8);
  const ironM = mat(0x222629, 0.4, 0.85); // Iron hinges & hardware
  const lanternM = mat(0xfff3c4, 0.2);
  lanternM.emissive = new THREE.Color(0xffaa22);
  lanternM.emissiveIntensity = 0.85;

  const x0 = r.x0 + 0.3;
  const x1 = r.x1 - 0.3;
  const z0 = r.z0 + 0.3;
  const z1 = r.z1 - 0.3;
  
  // Grand Entrance Gate Position (facing south main road)
  const GAP = 7.5; // Wide gate opening
  const gapCx = -65; // Balanced central-east entrance along the front road

  // 1. South fence (with gate gap)
  const postsX = (z: number, excludeMinX = Infinity, excludeMaxX = -Infinity) => {
    for (let x = x0; x <= x1 + 0.05; x += 4.5) {
      if (x >= excludeMinX && x <= excludeMaxX) continue;
      g.add(cyl(0.14, 0.15, 1.7, postM, x, 0.85, z, 8));
      // Pointed decorative post cap
      g.add(cyl(0.02, 0.15, 0.2, postM, x, 1.8, z, 8));
    }
  };
  const postsZ = (x: number) => {
    for (let z = z0; z <= z1 + 0.05; z += 4.5) {
      g.add(cyl(0.14, 0.15, 1.7, postM, x, 0.85, z, 8));
      g.add(cyl(0.02, 0.15, 0.2, postM, x, 1.8, z, 8));
    }
  };
  const railX = (xs: number, xe: number, z: number) => {
    const len = xe - xs;
    if (len <= 0) return;
    const cx = (xs + xe) / 2;
    g.add(box(len, 0.1, 0.08, railM, cx, 0.5, z));
    g.add(box(len, 0.1, 0.08, railM, cx, 1.0, z));
    g.add(box(len, 0.1, 0.08, railM, cx, 1.5, z));
  };
  const railZ = (zs: number, ze: number, x: number) => {
    const len = ze - zs;
    if (len <= 0) return;
    const cz = (zs + ze) / 2;
    g.add(box(0.08, 0.1, len, railM, x, 0.5, cz));
    g.add(box(0.08, 0.1, len, railM, x, 1.0, cz));
    g.add(box(0.08, 0.1, len, railM, x, 1.5, cz));
  };

  // South side: fence on left and right of the grand gate
  postsX(z0, gapCx - GAP / 2 - 0.5, gapCx + GAP / 2 + 0.5);
  railX(x0, gapCx - GAP / 2, z0);
  railX(gapCx + GAP / 2, x1, z0);

  // North side
  postsX(z1);
  railX(x0, x1, z1);

  // West + East sides
  postsZ(x0);
  railZ(z0, z1, x0);
  postsZ(x1);
  railZ(z0, z1, x1);

  // ── 2. BÜYÜKÇE ÇİFTLİK KAPISI (Grand Rustic Ranch Gate) ──
  const pL = gapCx - GAP / 2;
  const pR = gapCx + GAP / 2;
  const gateH = 5.2;

  // Massive timber gate pillars
  g.add(cyl(0.32, 0.36, gateH, postM, pL, gateH / 2, z0, 10));
  g.add(cyl(0.32, 0.36, gateH, postM, pR, gateH / 2, z0, 10));
  // Pillar stone bases
  g.add(box(1.0, 0.6, 1.0, mat(0x757575, 0.9), pL, 0.3, z0));
  g.add(box(1.0, 0.6, 1.0, mat(0x757575, 0.9), pR, 0.3, z0));

  // Heavy overhead arch crossbeam
  const archW = GAP + 1.6;
  g.add(box(archW, 0.45, 0.45, postM, gapCx, gateH - 0.2, z0));
  // Lower reinforcement beam
  g.add(box(archW, 0.3, 0.3, postM, gapCx, gateH - 1.0, z0));

  // Corner angle braces
  for (const [side, px] of [[1, pL], [-1, pR]] as const) {
    const brace = box(1.8, 0.22, 0.22, postM, px + side * 0.7, gateH - 0.7, z0);
    brace.rotation.z = side * 0.78;
    g.add(brace);
  }

  // Wooden Arch Title Signboard: "🌾 KASABA ÇİFTLİĞİ 🌾"
  const signW = GAP * 0.75;
  const signH = 1.0;
  g.add(box(signW, signH, 0.12, mat(0x4a2e18, 0.85), gapCx, gateH + 0.35, z0));
  g.add(box(signW + 0.2, 0.12, 0.16, postM, gapCx, gateH + 0.35 + signH / 2, z0)); // sign roof trim
  g.add(box(signW + 0.2, 0.12, 0.16, postM, gapCx, gateH + 0.35 - signH / 2, z0));

  // Canvas texture for farm sign text
  const signCanvas = document.createElement("canvas");
  signCanvas.width = 512;
  signCanvas.height = 128;
  const sCtx = signCanvas.getContext("2d");
  if (sCtx) {
    sCtx.fillStyle = "#4a2e18";
    sCtx.fillRect(0, 0, 512, 128);
    sCtx.strokeStyle = "#d4a840";
    sCtx.lineWidth = 6;
    sCtx.strokeRect(8, 8, 496, 112);
    sCtx.fillStyle = "#fff8e7";
    sCtx.font = "bold 44px sans-serif";
    sCtx.textAlign = "center";
    sCtx.textBaseline = "middle";
    sCtx.fillText("🌾 ÇİFTLİK 🌾", 256, 64);
  }
  const signTex = new THREE.CanvasTexture(signCanvas);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.7 });
  const signPlate = new THREE.Mesh(planeGeo(signW * 0.95, signH * 0.85), signMat);
  signPlate.position.set(gapCx, gateH + 0.35, z0 - 0.07);
  signPlate.rotation.y = Math.PI;
  g.add(signPlate);
  const signPlateBack = new THREE.Mesh(planeGeo(signW * 0.95, signH * 0.85), signMat);
  signPlateBack.position.set(gapCx, gateH + 0.35, z0 + 0.07);
  g.add(signPlateBack);

  // Twin Hanging Lanterns on gateposts
  for (const px of [pL, pR]) {
    g.add(cyl(0.04, 0.04, 0.8, ironM, px, gateH - 0.4, z0 + 0.4, 6)); // arm
    g.add(box(0.3, 0.4, 0.3, ironM, px, gateH - 0.85, z0 + 0.4)); // frame
    g.add(box(0.2, 0.28, 0.2, lanternM, px, gateH - 0.85, z0 + 0.4)); // light
  }

  // Double Rustic Wooden Gate Doors (open/ajar for vehicle & player access)
  const leafW = (GAP - 0.4) / 2;
  const leafH = 2.4;
  
  // Left Gate Leaf (swung slightly inward)
  const gateLeft = new THREE.Group();
  gateLeft.position.set(pL + 0.2, 0, z0);
  gateLeft.rotation.y = 0.5; // open angle
  // Outer frame
  gateLeft.add(box(leafW, 0.16, 0.1, gateM, leafW / 2, 0.3, 0));
  gateLeft.add(box(leafW, 0.16, 0.1, gateM, leafW / 2, leafH / 2, 0));
  gateLeft.add(box(leafW, 0.16, 0.1, gateM, leafW / 2, leafH, 0));
  gateLeft.add(box(0.16, leafH, 0.1, gateM, 0.1, leafH / 2, 0));
  gateLeft.add(box(0.16, leafH, 0.1, gateM, leafW - 0.1, leafH / 2, 0));
  // Diagonal cross-brace (Z shape)
  const diagL = box(Math.hypot(leafW, leafH * 0.5), 0.14, 0.08, gateM, leafW / 2, leafH * 0.4, 0);
  diagL.rotation.z = Math.atan2(leafH * 0.5, leafW);
  gateLeft.add(diagL);
  // Iron hinges
  gateLeft.add(box(0.4, 0.08, 0.14, ironM, 0.2, leafH * 0.25, 0));
  gateLeft.add(box(0.4, 0.08, 0.14, ironM, 0.2, leafH * 0.75, 0));
  g.add(gateLeft);

  // Right Gate Leaf (swung inward)
  const gateRight = new THREE.Group();
  gateRight.position.set(pR - 0.2, 0, z0);
  gateRight.rotation.y = -0.5; // open angle
  gateRight.add(box(leafW, 0.16, 0.1, gateM, -leafW / 2, 0.3, 0));
  gateRight.add(box(leafW, 0.16, 0.1, gateM, -leafW / 2, leafH / 2, 0));
  gateRight.add(box(leafW, 0.16, 0.1, gateM, -leafW / 2, leafH, 0));
  gateRight.add(box(0.16, leafH, 0.1, gateM, -0.1, leafH / 2, 0));
  gateRight.add(box(0.16, leafH, 0.1, gateM, -leafW + 0.1, leafH / 2, 0));
  const diagR = box(Math.hypot(leafW, leafH * 0.5), 0.14, 0.08, gateM, -leafW / 2, leafH * 0.4, 0);
  diagR.rotation.z = -Math.atan2(leafH * 0.5, leafW);
  gateRight.add(diagR);
  gateRight.add(box(0.4, 0.08, 0.14, ironM, -0.2, leafH * 0.25, 0));
  gateRight.add(box(0.4, 0.08, 0.14, ironM, -0.2, leafH * 0.75, 0));
  g.add(gateRight);
}

const STORAGE_KEY_BUILDINGS = "hamburgerci_custom_buildings";

export function saveCityBuildings(anim: CityAnim) {
  try {
    const list: any[] = [];
    for (const b of anim.buildings.values()) {
      list.push({
        id: b.id,
        x: b.x,
        z: b.z,
        w: b.w,
        d: b.d,
        face: b.face,
        seed: b.seed,
        flag: b.flag,
        type: b.type ?? "building",
        capacity: b.capacity,
        deleted: b.deleted ?? false,
      });
    }
    localStorage.setItem(STORAGE_KEY_BUILDINGS, JSON.stringify(list));
  } catch (e) {
    console.error("Failed to save buildings", e);
  }
}

export function loadSavedBuildings(): any[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BUILDINGS);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

export function updateBuildingCollider(anim: CityAnim, b: BuildingInfo) {
  anim.colliders = anim.colliders.filter((c) => c.id !== b.id && (!c.id || !c.id.startsWith(b.id + "_")));
  if (b.deleted) return;
  // parking lots don't block vehicles from driving over them
  if (b.type === "parking") return;

  if (b.type === "gas_station") {
    const isRot = Math.abs(Math.sin(b.face)) > 0.5;
    const cos = Math.cos(b.face);
    const sin = Math.sin(b.face);

    const subBoxes = [
      { idSuffix: "_store", lx: 0, lz: -10, lw: 10, ld: 3 },
      { idSuffix: "_pumps_l", lx: -6.5, lz: 0, lw: 2.5, ld: 12 },
      { idSuffix: "_pumps_r", lx: 6.5, lz: 0, lw: 2.5, ld: 12 },
    ];

    for (const box of subBoxes) {
      const rx = box.lx * cos - box.lz * sin;
      const rz = box.lx * sin + box.lz * cos;
      const absX = b.x + rx;
      const absZ = b.z + rz;
      const effW = isRot ? box.ld : box.lw;
      const effD = isRot ? box.lw : box.ld;
      anim.colliders.push({
        id: b.id + box.idSuffix,
        minX: absX - effW / 2,
        maxX: absX + effW / 2,
        minZ: absZ - effD / 2,
        maxZ: absZ + effD / 2,
      });
    }
    return;
  }

  const isRot = Math.abs(Math.sin(b.face)) > 0.5;
  const bw = b.w * 0.82;
  const bd = b.d * 0.78;
  const effW = isRot ? bd : bw;
  const effD = isRot ? bw : bd;
  anim.colliders.push({
    id: b.id,
    minX: b.x - effW / 2,
    maxX: b.x + effW / 2,
    minZ: b.z - effD / 2,
    maxZ: b.z + effD / 2,
  });
}

export function makeCustomParkingLot(b: { id: string; x: number; z: number; w: number; d: number; face?: number; capacity?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.userData.isParkingLot = true;
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;

  const cap = b.capacity ?? 8;
  const carsPerRow = 4;
  const rowCount = Math.max(1, Math.ceil(cap / carsPerRow));
  const padW = b.w;
  const padD = b.d;
  const asphalt = mat(0x24282e, 0.95);
  const lineMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.5,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.25,
  });
  lineMat.polygonOffset = true;
  lineMat.polygonOffsetFactor = -3;
  lineMat.polygonOffsetUnits = -3;

  const curbMat = mat(0x9098a0, 0.8);
  const bumperMat = mat(0xdbe0e8, 0.8);

  // Ground asphalt pad — elevated to sit cleanly above both grass and farm soil (0.04)
  g.add(box(padW, 0.08, padD, asphalt, 0, 0.045, 0, false, true));

  // Concrete curbs around perimeter
  g.add(box(padW + 0.3, 0.18, 0.28, curbMat, 0, 0.1, -padD / 2));
  g.add(box(padW + 0.3, 0.18, 0.28, curbMat, 0, 0.1, padD / 2));
  g.add(box(0.28, 0.18, padD + 0.3, curbMat, -padW / 2, 0.1, 0));
  g.add(box(0.28, 0.18, padD + 0.3, curbMat, padW / 2, 0.1, 0));

  // Outer border lines
  g.add(planeY(padW - 0.6, 0.14, lineMat, 0, 0.088, -padD / 2 + 0.35));
  g.add(planeY(padW - 0.6, 0.14, lineMat, 0, 0.088, padD / 2 - 0.35));
  g.add(planeY(0.14, padD - 0.6, lineMat, -padW / 2 + 0.35, 0.088, 0));
  g.add(planeY(0.14, padD - 0.6, lineMat, padW / 2 - 0.35, 0.088, 0));

  // Parking sign with "P"
  const signPole = box(0.12, 2.6, 0.12, mat(0x444444, 0.8), -padW / 2 + 0.8, 1.3, -padD / 2 + 0.8);
  g.add(signPole);
  const pSign = box(0.7, 0.7, 0.1, mat(0x1976d2, 0.5), -padW / 2 + 0.8, 2.5, -padD / 2 + 0.8);
  g.add(pSign);

  // Divider lines & wheel stop bumpers between parking bays
  const rowSpacing = padD / rowCount;
  for (let r = 0; r < rowCount; r++) {
    const rowZ = -padD / 2 + (r + 0.5) * rowSpacing;
    for (let i = 0; i <= carsPerRow; i++) {
      const bayX = -padW / 2 + (i * padW) / carsPerRow;
      g.add(planeY(0.12, rowSpacing * 0.85, lineMat, bayX, 0.088, rowZ));
    }
    // Concrete wheel bumpers
    for (let i = 0; i < carsPerRow; i++) {
      const bayCenterX = -padW / 2 + ((i + 0.5) * padW) / carsPerRow;
      const bumperZ = rowZ + (r % 2 === 0 ? -rowSpacing * 0.38 : rowSpacing * 0.38);
      g.add(box((padW / carsPerRow) * 0.65, 0.14, 0.16, bumperMat, bayCenterX, 0.12, bumperZ));
    }
  }

  return g;
}

export function registerParkingSpots(anim: CityAnim) {
  const spots: { x: number; z: number; ry: number }[] = [];
  
  // (Ada 1 varsayılan park alanı kaldırıldı — sadece editörden eklenenler kullanılır)

  // ── Custom Built Lots from City Editor ──
  for (const b of anim.buildings.values()) {
    if (b.deleted || b.type !== "parking") continue;
    const cap = b.capacity ?? 8;
    const carsPerRow = 4;
    const rowCount = Math.max(1, Math.ceil(cap / carsPerRow));
    const rowSpacing = b.d / rowCount;
    for (let r = 0; r < rowCount; r++) {
      const localZ = -b.d / 2 + (r + 0.5) * rowSpacing;
      for (let i = 0; i < carsPerRow; i++) {
        const localX = -b.w / 2 + ((i + 0.5) * b.w) / carsPerRow;
        const cos = Math.cos(b.face);
        const sin = Math.sin(b.face);
        const worldX = b.x + localX * cos - localZ * sin;
        const worldZ = b.z + localX * sin + localZ * cos;
        spots.push({ x: worldX, z: worldZ, ry: b.face + (r % 2 === 0 ? Math.PI / 2 : -Math.PI / 2) });
      }
    }
  }
  anim.parkingSpots = spots;
}

export function removeBuildingById(anim: CityAnim, id: string): boolean {
  const b = anim.buildings.get(id);
  if (!b || b.deleted) return false;
  if (b.group && b.group.parent) {
    b.group.parent.remove(b.group);
  }
  b.deleted = true;
  updateBuildingCollider(anim, b);
  registerParkingSpots(anim);
  saveCityBuildings(anim);
  return true;
}

export function moveBuildingById(anim: CityAnim, id: string, dx: number, dz: number): boolean {
  const b = anim.buildings.get(id);
  if (!b || b.deleted || !b.group) return false;
  b.x = Math.round((b.x + dx) * 2) / 2;
  b.z = Math.round((b.z + dz) * 2) / 2;
  b.group.position.set(b.x, 0, b.z);
  updateBuildingCollider(anim, b);
  registerParkingSpots(anim);
  saveCityBuildings(anim);
  return true;
}

export function setBuildingPosition(anim: CityAnim, id: string, x: number, z: number): boolean {
  const b = anim.buildings.get(id);
  if (!b || b.deleted || !b.group) return false;
  b.x = x;
  b.z = z;
  b.group.position.set(b.x, 0, b.z);
  updateBuildingCollider(anim, b);
  registerParkingSpots(anim);
  saveCityBuildings(anim);
  return true;
}

export function rotateBuildingById(anim: CityAnim, id: string): boolean {
  const b = anim.buildings.get(id);
  if (!b || b.deleted || !b.group) return false;
  b.face = (b.face + Math.PI / 2) % (Math.PI * 2);
  b.group.rotation.y = b.face;
  updateBuildingCollider(anim, b);
  registerParkingSpots(anim);
  saveCityBuildings(anim);
  return true;
}

export function addCustomBuilding(anim: CityAnim, x: number, z: number, w = 8, d = 8): BuildingInfo | null {
  if (!anim.blocksGroup) return null;
  const id = "custom_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const seed = Math.floor(Math.random() * 100);
  const snapped = snapToNearbyBuildings(anim, x, z, w, d);
  const bInfo: BuildingInfo = {
    id,
    x: snapped.x,
    z: snapped.z,
    w,
    d,
    face: 0,
    seed,
    type: "building",
  };
  const grp = makeBuilding(bInfo, seed, rng(seed), false);
  grp.userData.buildingId = id;
  bInfo.group = grp;
  foldBuilding(grp);
  anim.blocksGroup.add(grp);
  anim.buildings.set(id, bInfo);
  updateBuildingCollider(anim, bInfo);
  saveCityBuildings(anim);
  return bInfo;
}

// Magnetic alignment / grid snapping helper
export function snapToNearbyBuildings(
  anim: CityAnim,
  x: number,
  z: number,
  w: number,
  d: number,
  ignoreId?: string,
  threshold = 4.0,
): { x: number; z: number } {
  let bestX = Math.round(x * 2) / 2; // snap to 0.5m grid
  let bestZ = Math.round(z * 2) / 2;
  let minDx = threshold;
  let minDz = threshold;

  for (const b of anim.buildings.values()) {
    if (b.deleted || (ignoreId && b.id === ignoreId)) continue;

    // 1. Center alignment (same row or column)
    if (Math.abs(x - b.x) < minDx) {
      minDx = Math.abs(x - b.x);
      bestX = b.x;
    }
    if (Math.abs(z - b.z) < minDz) {
      minDz = Math.abs(z - b.z);
      bestZ = b.z;
    }

    // 2. Edge-to-edge flush snapping
    // Right adjacent
    const rightAdjX = b.x + (b.w + w) / 2;
    if (Math.abs(x - rightAdjX) < minDx) {
      minDx = Math.abs(x - rightAdjX);
      bestX = rightAdjX;
    }
    // Left adjacent
    const leftAdjX = b.x - (b.w + w) / 2;
    if (Math.abs(x - leftAdjX) < minDx) {
      minDx = Math.abs(x - leftAdjX);
      bestX = leftAdjX;
    }

    // Top adjacent
    const topAdjZ = b.z - (b.d + d) / 2;
    if (Math.abs(z - topAdjZ) < minDz) {
      minDz = Math.abs(z - topAdjZ);
      bestZ = topAdjZ;
    }
    // Bottom adjacent
    const btmAdjZ = b.z + (b.d + d) / 2;
    if (Math.abs(z - btmAdjZ) < minDz) {
      minDz = Math.abs(z - btmAdjZ);
      bestZ = btmAdjZ;
    }
  }

  return { x: bestX, z: bestZ };
}

export function addCustomParkingLot(anim: CityAnim, x: number, z: number, capacity = 8): BuildingInfo | null {
  if (!anim.blocksGroup) return null;
  const id = "lot_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const carsPerRow = 4;
  const rowCount = Math.max(1, Math.ceil(capacity / carsPerRow));
  const w = 10.0;
  const d = rowCount * 5.0;

  // Auto-snap to nearest building/parking lot edge or grid
  const snapped = snapToNearbyBuildings(anim, x, z, w, d);

  const bInfo: BuildingInfo = {
    id,
    x: snapped.x,
    z: snapped.z,
    w,
    d,
    face: 0,
    seed: 0,
    type: "parking",
    capacity,
  };
  const grp = makeCustomParkingLot(bInfo);
  bInfo.group = grp;
  foldBuilding(grp);
  anim.blocksGroup.add(grp);
  anim.buildings.set(id, bInfo);
  registerParkingSpots(anim);
  saveCityBuildings(anim);
  return bInfo;
}

export function makeCustomLamp(b: { id: string; x: number; z: number; face?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.userData.isLamp = true;
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;

  const pole = mat(0x37474f, 0.5, 0.55);
  const head = mat(0xfff8e1, 0.4);
  head.emissive = new THREE.Color(0xffe082);
  head.emissiveIntensity = 0.25;

  const poolCanvas = document.createElement("canvas");
  poolCanvas.width = 128;
  poolCanvas.height = 128;
  const pctx = poolCanvas.getContext("2d")!;
  const grad = pctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,226,138,0.55)");
  grad.addColorStop(0.25, "rgba(255,216,100,0.35)");
  grad.addColorStop(0.55, "rgba(255,200,80,0.12)");
  grad.addColorStop(1, "rgba(255,180,60,0.0)");
  pctx.fillStyle = grad;
  pctx.fillRect(0, 0, 128, 128);
  const poolTex = new THREE.CanvasTexture(poolCanvas);

  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  g.add(cyl(0.08, 0.12, 4.0, pole, 0, 2.0, 0, 8));
  g.add(box(0.1, 0.1, 1.0, pole, 0, 3.95, 0.4, false, false));
  const bulb = new THREE.Mesh(sphereGeo(0.18, 12, 10), head);
  bulb.position.set(0, 3.85, 0.85);
  g.add(bulb);

  // Warm street illumination PointLight.
  // visible=false, intensity=0'dan farklıdır: three.js görünmez ışığı ışık
  // listesine hiç almaz, sönük ışığı ise her fragment'te hesaplamaya devam
  // eder. Gündüz 21 lambanın tamamı shader'dan böyle düşüyor.
  const pl = new THREE.PointLight(0xffe088, 2.2, 18, 1.6);
  pl.position.set(0, 3.8, 0.85);
  pl.visible = false;
  pl.userData.isStreetLamp = true;
  g.add(pl);

  // Radial ground light pool
  const lightPool = new THREE.Mesh(planeGeo(10, 10), poolMat);
  lightPool.rotation.x = -Math.PI / 2;
  lightPool.position.set(0, 0.04, 0.85);
  lightPool.visible = false;
  lightPool.userData.isStreetLampPool = true;
  g.add(lightPool);

  return g;
}

export function makeCustomTree(b: { id: string; x: number; z: number; seed?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.userData.isTree = true;
  g.position.set(b.x, 0, b.z);

  const trunk = mat(0x5d4037, 0.9);
  const leafA = mat(0x5d8a4a, 0.88);
  const leafB = mat(0x4a6b3c, 0.9);
  const pine = mat(0x3e6b4a, 0.9);
  const isPine = (b.seed ?? 0) % 2 === 1;

  if (isPine) {
    g.add(cyl(0.1, 0.15, 1.4, trunk, 0, 0.7, 0, 8));
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(coneGeo(0.7 - i * 0.15, 1.2, 10), pine);
      c.position.y = 1.35 + i * 0.65;
      c.castShadow = true;
      g.add(c);
    }
  } else {
    g.add(cyl(0.14, 0.18, 1.6, trunk, 0, 0.8, 0, 8));
    const canopy = new THREE.Mesh(sphereGeo(1.2, 12, 10), leafA);
    canopy.position.y = 2.4;
    g.add(canopy);
    const leaf = new THREE.Mesh(sphereGeo(1.0, 10, 8), leafB);
    leaf.position.y = 2.0;
    g.add(leaf);
  }
  return g;
}

// Helper to create a simple rectangular building group
export function makeBuildingGroup(b: { id: string; x: number; z: number; w: number; d: number; face?: number }, color: number, height: number, extra?: (g: THREE.Group) => void): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;
  const matBase = mat(color, 0.9);
  g.add(box(b.w, height, b.d, matBase, 0, height / 2, 0, false, true));
  if (extra) extra(g);
  return g;
}

function makeGasStationGroundTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext("2d")!;

  // Dark asphalt background
  ctx.fillStyle = "#26272b";
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle asphalt texture grain
  ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
  for (let i = 0; i < 4000; i++) {
    ctx.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2);
  }

  // Yellow markings style
  ctx.fillStyle = "#f59e0b";
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 12;

  // ENTRY Arrow & Text (Left Entrance)
  ctx.beginPath();
  ctx.moveTo(180, 840);
  ctx.lineTo(180, 940);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(180, 830);
  ctx.lineTo(130, 890);
  ctx.lineTo(230, 890);
  ctx.closePath();
  ctx.fill();

  ctx.font = "900 36px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("ENTRY", 180, 990);

  // EXIT Arrow & Text (Right Exit)
  ctx.beginPath();
  ctx.moveTo(420, 840);
  ctx.lineTo(420, 940);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(420, 830);
  ctx.lineTo(370, 890);
  ctx.lineTo(470, 890);
  ctx.closePath();
  ctx.fill();

  ctx.fillText("EXIT", 420, 990);

  // Pedestrian Crosswalk (Zebra Lines in front of store)
  ctx.fillStyle = "#ffffff";
  for (let x = 600; x <= 780; x += 32) {
    ctx.fillRect(x, 420, 18, 90);
  }

  // Parking lines next to market
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 8;
  for (let y = 140; y <= 460; y += 100) {
    ctx.beginPath();
    ctx.moveTo(760, y);
    ctx.lineTo(960, y);
    ctx.stroke();
  }

  // Dashed lane boundary lines
  ctx.setLineDash([24, 18]);
  ctx.beginPath();
  ctx.moveTo(980, 40);
  ctx.lineTo(980, 980);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeGasStation(b: { id: string; x: number; z: number; w?: number; d?: number; face?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;

  // Materials matching reference image
  const white = mat(0xf8fafc, 0.5);
  const storeWall = mat(0xe2e8f0, 0.7);
  const red = mat(0xd32f2f, 0.4);
  const darkTrim = mat(0x1e293b, 0.8);
  const islandCurb = mat(0x94a3b8, 0.8);
  const chrome = mat(0xd0d5dc, 0.2, 0.9);
  const pumpBody = mat(0xf1f5f9, 0.5);
  const pumpScreen = mat(0x0288d1, 0.3);
  pumpScreen.emissive = new THREE.Color(0x0288d1);
  pumpScreen.emissiveIntensity = 0.8;
  const glass = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.1,
    metalness: 0.8,
    transparent: true,
    opacity: 0.7,
  });
  const yellowBollard = mat(0xf57f17, 0.5);
  const hoseMat = mat(0x111111, 0.95);

  // Ground Pad (24 wide x 28 deep) with Canvas Texture for Entry/Exit/Zebra/Parking
  const groundTex = makeGasStationGroundTexture();
  const groundMat = new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.9 });
  const pad = new THREE.Mesh(planeGeo(24, 28), groundMat);
  pad.rotation.x = -Math.PI / 2;
  pad.position.set(0, 0.04, 0);
  pad.receiveShadow = true;
  g.add(pad);

  // Perimeter Concrete Curbs
  g.add(box(24.4, 0.18, 0.4, islandCurb, 0, 0.09, -14));
  g.add(box(24.4, 0.18, 0.4, islandCurb, 0, 0.09, 14));
  g.add(box(0.4, 0.18, 28, islandCurb, -12, 0.09, 0));
  g.add(box(0.4, 0.18, 28, islandCurb, 12, 0.09, 0));

  // ── 1. Modern Large Canopy Structure ──
  const pillarH = 4.8;
  const canopyW = 17;
  const canopyD = 15;
  const canopyY = pillarH + 0.3;

  // Canopy Roof Top Deck
  g.add(box(canopyW, 0.4, canopyD, white, -1.5, canopyY, 1));
  // Bold Red Accent Fascia Band around Canopy
  g.add(box(canopyW + 0.2, 0.6, 0.3, red, -1.5, canopyY, 1 - canopyD / 2));
  g.add(box(canopyW + 0.2, 0.6, 0.3, red, -1.5, canopyY, 1 + canopyD / 2));
  g.add(box(0.3, 0.6, canopyD + 0.2, red, -1.5 - canopyW / 2, canopyY, 1));
  g.add(box(0.3, 0.6, canopyD + 0.2, red, -1.5 + canopyW / 2, canopyY, 1));

  // Dark Trim accents on top and bottom of Fascia Band
  g.add(box(canopyW + 0.3, 0.08, 0.35, darkTrim, -1.5, canopyY + 0.32, 1 - canopyD / 2));
  g.add(box(canopyW + 0.3, 0.08, 0.35, darkTrim, -1.5, canopyY + 0.32, 1 + canopyD / 2));
  g.add(box(canopyW + 0.3, 0.08, 0.35, darkTrim, -1.5, canopyY - 0.32, 1 - canopyD / 2));
  g.add(box(canopyW + 0.3, 0.08, 0.35, darkTrim, -1.5, canopyY - 0.32, 1 + canopyD / 2));

  // 4 Main Pillars (White body + Red base)
  const pillarPositions: [number, number][] = [
    [-7.5, -5],
    [4.5, -5],
    [-7.5, 7],
    [4.5, 7],
  ];

  for (const [px, pz] of pillarPositions) {
    // Upper White Pillar
    g.add(box(0.45, pillarH - 1.0, 0.45, white, px, (pillarH + 1.0) / 2, pz));
    // Lower Red Pillar Base
    g.add(box(0.5, 1.0, 0.5, red, px, 0.5, pz));
    // Yellow Protective Corner Guards around Pillars
    for (const [dx, dz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) {
      g.add(cyl(0.06, 0.06, 0.6, yellowBollard, px + dx, 0.3, pz + dz, 8));
    }
  }

  // ── 2. Fuel Islands & Dispensers ──
  // Left Island Curb (X = -4.8) and Right Island Curb (X = 1.8)
  g.add(box(1.8, 0.16, 14, islandCurb, -4.8, 0.08, 1));
  g.add(box(1.8, 0.16, 14, islandCurb, 1.8, 0.08, 1));

  // Fuel Pumps (Pumps 0, 1, 2 on Left Island; Pumps 3, 4, 5 on Right Island)
  const makePump = (px: number, pz: number, id: number) => {
    const pg = new THREE.Group();
    pg.userData.pumpId = id;
    pg.position.set(px, 0, pz);

    // Pump Base
    pg.add(box(0.8, 0.12, 0.6, darkTrim, 0, 0.14, 0));
    // Pump Lower Red Body
    pg.add(box(0.7, 0.7, 0.5, red, 0, 0.55, 0));
    // Pump Upper White Body
    pg.add(box(0.68, 0.85, 0.48, pumpBody, 0, 1.3, 0));
    // Digital Fuel Screens (Front & Back)
    pg.add(box(0.45, 0.32, 0.02, pumpScreen, 0, 1.45, -0.25));
    pg.add(box(0.45, 0.32, 0.02, pumpScreen, 0, 1.45, 0.25));
    // Nozzle Chrome Brackets
    pg.add(box(0.08, 0.25, 0.08, chrome, -0.32, 1.1, -0.15));
    pg.add(box(0.08, 0.25, 0.08, chrome, 0.32, 1.1, -0.15));
    // Black Fuel Hoses
    pg.add(cyl(0.03, 0.03, 0.85, hoseMat, -0.32, 0.7, -0.22, 6));
    pg.add(cyl(0.03, 0.03, 0.85, hoseMat, 0.32, 0.7, -0.22, 6));
    // Red Top Cap
    pg.add(box(0.72, 0.12, 0.52, red, 0, 1.78, 0));

    // Yellow Protective Steel U-Bollards on ends
    for (const sideZ of [-0.6, 0.6]) {
      pg.add(cyl(0.05, 0.05, 0.5, yellowBollard, -0.45, 0.35, sideZ, 8));
      pg.add(cyl(0.05, 0.05, 0.5, yellowBollard, 0.45, 0.35, sideZ, 8));
    }

    g.add(pg);
  };

  // Left Island Pumps
  makePump(-4.8, -4.5, 0);
  makePump(-4.8, 1.0, 1);
  makePump(-4.8, 6.5, 2);

  // Right Island Pumps
  makePump(1.8, -4.5, 3);
  makePump(1.8, 1.0, 4);
  makePump(1.8, 6.5, 5);

  // ── 3. Convenience Store (Market Binası) in the Back Right ──
  const storeX = 6.8;
  const storeZ = -7.5;
  const storeW = 9.5;
  const storeH = 3.6;
  const storeD = 7.0;

  // Main Wall Box
  g.add(box(storeW, storeH, storeD, storeWall, storeX, storeH / 2, storeZ, false, true));
  // Flat White Roof
  g.add(box(storeW + 0.4, 0.2, storeD + 0.4, white, storeX, storeH + 0.1, storeZ));
  // Dark Trim on Roof Edges
  g.add(box(storeW + 0.5, 0.1, storeD + 0.5, darkTrim, storeX, storeH + 0.22, storeZ));

  // Red Accent Fascia Band across Front Canopy
  g.add(box(storeW + 0.1, 0.45, 0.2, red, storeX, storeH - 0.3, storeZ + storeD / 2 + 0.08));

  // Full Glass Front Façade
  g.add(box(storeW - 1.2, storeH - 1.0, 0.1, glass, storeX, (storeH - 1.0) / 2 + 0.3, storeZ + storeD / 2 + 0.05));
  // Black Window Frames
  for (const fx of [-3.2, -1.0, 1.0, 3.2]) {
    g.add(box(0.08, storeH - 1.0, 0.12, darkTrim, storeX + fx, (storeH - 1.0) / 2 + 0.3, storeZ + storeD / 2 + 0.06));
  }

  // Illuminated White Signboard above Entrance
  const signBoard = mat(0xffffff, 0.2);
  signBoard.emissive = new THREE.Color(0xffffff);
  signBoard.emissiveIntensity = 0.4;
  g.add(box(4.5, 0.65, 0.12, signBoard, storeX, storeH - 0.3, storeZ + storeD / 2 + 0.16));

  // Yellow Wheel Stoppers for Parking Bays
  for (const py of [-4.0, -1.5, 1.0]) {
    g.add(box(0.2, 0.16, 1.6, yellowBollard, storeX + 2.5, 0.1, storeZ + py));
  }

  // ── Service road (yan yol): connects the station front (+Z side) to the main EW road ──
  const asphalt = mat(0x3a3f46, 0.95);
  // front edge is at local z=12 (world z=7); main road near edge is world z=10.8 (local z=15.8)
  const srLen = 3.8;
  const srCenter = 12 + srLen / 2;
  const sr = new THREE.Mesh(planeGeo(7, srLen), asphalt);
  sr.rotation.x = -Math.PI / 2;
  sr.position.set(0, 0.014, srCenter); // reaches the main road edge without overlapping its band
  sr.receiveShadow = true;
  g.add(sr);

  g.userData.type = "gas_station";
  return g;
}

export function makeCoffeeShop(b: { id: string; x: number; z: number; w?: number; d?: number; face?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.userData.type = "coffee_shop";
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;

  const darkWood = mat(0x3e2723, 0.7);
  const charcoal = mat(0x212121, 0.8);
  const warmWhite = mat(0xfff8e7, 0.6);
  const glass = new THREE.MeshStandardMaterial({ color: 0x29b6f6, roughness: 0.1, metalness: 0.7, transparent: true, opacity: 0.65 });
  const amberLight = mat(0xffb74d, 0.2);
  amberLight.emissive = new THREE.Color(0xff9800);
  amberLight.emissiveIntensity = 0.6;
  const greenPlant = mat(0x2e7d32, 0.8);

  const w = 9.5;
  const h = 3.8;
  const d = 8.5;

  // Main Building
  g.add(box(w, h, d, charcoal, 0, h / 2, 0, true, true));
  // Warm Wood Wall Paneling on facade
  g.add(box(w + 0.1, 2.2, 0.1, darkWood, 0, 1.1, d / 2 + 0.05));

  // Full Height Front Glass Windows
  g.add(box(w - 1.5, h - 1.0, 0.1, glass, 0, (h - 1.0) / 2 + 0.5, d / 2 + 0.08));

  // Roof Pergola Canopy & Deck
  g.add(box(w + 0.6, 0.25, d + 0.6, warmWhite, 0, h + 0.12, 0));
  g.add(box(w + 0.8, 0.35, 0.2, darkWood, 0, h + 0.12, d / 2 + 0.3));

  // Pergola Beams over Outdoor Terrace
  for (let x = -w / 2 + 1; x <= w / 2 - 1; x += 1.6) {
    g.add(box(0.12, 0.2, 3.5, darkWood, x, h + 0.2, d / 2 + 1.2));
  }

  // Illuminated 3D Signboard: ☕ COFFEE ROASTERS
  const signPlate = mat(0x1a0f0a, 0.4);
  g.add(box(5.5, 0.8, 0.12, signPlate, 0, h + 0.6, d / 2 + 0.3));
  g.add(box(4.8, 0.4, 0.04, amberLight, 0, h + 0.6, d / 2 + 0.24));

  // Outdoor Cafe Tables & Parasol Umbrellas
  for (const tx of [-2.8, 0, 2.8]) {
    const tz = d / 2 + 2.0;
    // Table
    g.add(cyl(0.55, 0.55, 0.06, darkWood, tx, 0.8, tz, 12));
    g.add(cyl(0.05, 0.05, 0.8, charcoal, tx, 0.4, tz, 8));
    // Parasol Umbrella
    g.add(cyl(0.04, 0.04, 2.2, charcoal, tx, 1.1, tz, 8));
    g.add(cyl(0.01, 1.1, 0.4, mat(0x4e342e, 0.6), tx, 2.2, tz, 12)); // dark umbrella
    // Espresso cups on table
    g.add(cyl(0.07, 0.05, 0.08, warmWhite, tx + 0.15, 0.87, tz, 8));
    g.add(cyl(0.07, 0.05, 0.08, warmWhite, tx - 0.15, 0.87, tz + 0.1, 8));
  }

  // Potted Green Plants
  for (const px of [-w / 2 - 0.4, w / 2 + 0.4]) {
    g.add(cyl(0.35, 0.25, 0.6, mat(0x8d6e63, 0.9), px, 0.3, d / 2 + 0.5, 10));
    g.add(cyl(0.45, 0.1, 0.7, greenPlant, px, 0.8, d / 2 + 0.5, 8));
  }

  return g;
}

export function makeIceCreamShop(b: { id: string; x: number; z: number; w?: number; d?: number; face?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.userData.type = "ice_cream_shop";
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;

  const pink = mat(0xf8bbd0, 0.5);
  const mint = mat(0xb2dfdb, 0.5);
  const white = mat(0xffffff, 0.4);
  const waffleCone = mat(0xd7ccc8, 0.8);
  const scoopPink = mat(0xff4081, 0.4);
  const scoopMint = mat(0x00e676, 0.4);
  const scoopYellow = mat(0xffeb3b, 0.4);
  const glass = new THREE.MeshStandardMaterial({ color: 0xe0f7fa, roughness: 0.1, metalness: 0.6, transparent: true, opacity: 0.7 });

  const w = 8.5;
  const h = 3.6;
  const d = 7.5;

  // Main Pastel Building Body
  g.add(box(w, h, d, pink, 0, h / 2, 0, true, true));
  // White Corner Pillars & Trim
  g.add(box(0.4, h + 0.1, 0.4, white, -w / 2, h / 2, d / 2));
  g.add(box(0.4, h + 0.1, 0.4, white, w / 2, h / 2, d / 2));

  // Striped Pastel Canopy Awning (Pink & White stripes)
  const stripeW = 0.6;
  for (let x = -w / 2 + stripeW / 2; x <= w / 2 - stripeW / 2; x += stripeW) {
    const isPink = Math.round((x + w / 2) / stripeW) % 2 === 0;
    const awningSeg = box(stripeW, 0.12, 1.8, isPink ? pink : white, x, h - 0.2, d / 2 + 0.9);
    awningSeg.rotation.x = 0.2; // angled awning
    g.add(awningSeg);
  }

  // Display Glass Front Window
  g.add(box(w - 1.6, h - 1.2, 0.1, glass, 0, (h - 1.2) / 2 + 0.4, d / 2 + 0.05));
  // Colorful Gelato Display Case inside window
  g.add(box(w - 2.2, 0.9, 0.8, mint, 0, 0.45, d / 2 - 0.4));
  for (const [gx, col] of [[-2, scoopPink], [-0.7, scoopMint], [0.7, scoopYellow], [2, scoopPink]] as const) {
    g.add(cyl(0.22, 0.22, 0.25, col, gx, 0.95, d / 2 - 0.4, 10));
  }

  // 🍦 GIANT 3D ICE CREAM CONE SCULPTURE ON ROOF
  const coneGroup = new THREE.Group();
  coneGroup.position.set(0, h + 0.2, 0);
  // Waffle Cone (inverted cone)
  const coneMesh = new THREE.Mesh(coneGeo(0.8, 2.0, 14), waffleCone);
  coneMesh.rotation.x = Math.PI; // pointy end down
  coneMesh.position.y = 1.0;
  coneGroup.add(coneMesh);
  // 3 Scoops of Ice Cream
  const s1 = new THREE.Mesh(sphereGeo(0.75, 16, 12), scoopPink);
  s1.position.set(0, 2.1, 0);
  coneGroup.add(s1);
  const s2 = new THREE.Mesh(sphereGeo(0.65, 16, 12), scoopMint);
  s2.position.set(-0.35, 2.6, 0.2);
  coneGroup.add(s2);
  const s3 = new THREE.Mesh(sphereGeo(0.6, 16, 12), scoopYellow);
  s3.position.set(0.3, 2.8, -0.1);
  coneGroup.add(s3);
  g.add(coneGroup);

  // Outdoor Pastel Seating
  for (const tx of [-2.4, 2.4]) {
    const tz = d / 2 + 1.8;
    g.add(cyl(0.5, 0.5, 0.05, white, tx, 0.75, tz, 10));
    g.add(cyl(0.04, 0.04, 0.75, mint, tx, 0.38, tz, 6));
    // Parasol
    g.add(cyl(0.03, 0.03, 2.0, white, tx, 1.0, tz, 6));
    g.add(cyl(0.01, 1.0, 0.35, pink, tx, 2.0, tz, 10));
  }

  return g;
}

export function makePizzaShop(b: { id: string; x: number; z: number; w?: number; d?: number; face?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.userData.type = "pizza_shop";
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;

  const brick = mat(0xb71c1c, 0.85); // Terracotta brick
  const darkWood = mat(0x4e342e, 0.7);
  const white = mat(0xffffff, 0.5);
  const red = mat(0xd32f2f, 0.5);
  const cheeseYellow = mat(0xfbc02d, 0.3);
  cheeseYellow.emissive = new THREE.Color(0xfbc02d);
  cheeseYellow.emissiveIntensity = 0.5;
  const glass = new THREE.MeshStandardMaterial({ color: 0x37474f, roughness: 0.1, metalness: 0.7, transparent: true, opacity: 0.65 });

  const w = 10;
  const h = 3.8;
  const d = 8.5;

  // Main Brick Pizzeria Building
  g.add(box(w, h, d, brick, 0, h / 2, 0, true, true));
  // Dark Wood Framing
  g.add(box(w + 0.2, 0.3, d + 0.2, darkWood, 0, h, 0));
  g.add(box(w + 0.4, 0.2, d + 0.4, white, 0, h + 0.2, 0));

  // Red & White Striped Italian Awning
  const stripeW = 0.7;
  for (let x = -w / 2 + stripeW / 2; x <= w / 2 - stripeW / 2; x += stripeW) {
    const isRed = Math.round((x + w / 2) / stripeW) % 2 === 0;
    const awning = box(stripeW, 0.12, 1.8, isRed ? red : white, x, h - 0.4, d / 2 + 0.9);
    awning.rotation.x = 0.2;
    g.add(awning);
  }

  // Large Arched Front Windows
  g.add(box(w - 2.0, h - 1.2, 0.1, glass, 0, (h - 1.2) / 2 + 0.4, d / 2 + 0.05));
  for (const fx of [-3.0, 0, 3.0]) {
    g.add(box(0.12, h - 1.2, 0.14, darkWood, fx, (h - 1.2) / 2 + 0.4, d / 2 + 0.06));
  }

  // 🍕 GIANT NEON PIZZA SLICE SIGN ON ROOF
  const pizzaSign = new THREE.Group();
  pizzaSign.position.set(0, h + 0.3, 0);
  // Pizza Crust Base (Triangle shape built with rotated box)
  const crust = box(3.2, 0.3, 3.2, darkWood, 0, 0.8, 0);
  crust.rotation.y = Math.PI / 4;
  pizzaSign.add(crust);
  // Cheese Layer
  const cheese = box(2.8, 0.15, 2.8, cheeseYellow, 0, 0.98, 0);
  cheese.rotation.y = Math.PI / 4;
  pizzaSign.add(cheese);
  // Pepperoni Slices (Red Cylinders)
  for (const [px, pz] of [[-0.5, -0.4], [0.4, 0.3], [0, -0.8], [-0.3, 0.5]] as const) {
    pizzaSign.add(cyl(0.3, 0.3, 0.08, red, px, 1.1, pz, 10));
  }
  g.add(pizzaSign);

  // Wood-Fired Oven Brick Chimney on Roof
  g.add(box(1.2, 2.2, 1.2, brick, w / 2 - 1.5, h + 1.1, -d / 2 + 1.5));
  g.add(box(1.4, 0.2, 1.4, darkWood, w / 2 - 1.5, h + 2.2, -d / 2 + 1.5));

  // Outdoor Checkered Dining Tables
  const checkMat = mat(0xd32f2f, 0.8);
  for (const tx of [-3.0, 3.0]) {
    const tz = d / 2 + 2.0;
    // Table
    g.add(box(1.2, 0.08, 1.2, checkMat, tx, 0.8, tz));
    g.add(cyl(0.06, 0.06, 0.8, darkWood, tx, 0.4, tz, 8));
    // Chairs
    g.add(box(0.4, 0.45, 0.4, darkWood, tx - 0.8, 0.22, tz));
    g.add(box(0.4, 0.45, 0.4, darkWood, tx + 0.8, 0.22, tz));
  }

  return g;
}

export function makeFarmBreakfast(b: { id: string; x: number; z: number; w?: number; d?: number; face?: number }): THREE.Group {
  const g = new THREE.Group();
  g.userData.buildingId = b.id;
  g.userData.type = "farm_breakfast";
  g.position.set(b.x, 0, b.z);
  g.rotation.y = b.face ?? 0;

  const logWood = mat(0x5d4037, 0.9);
  const roofTile = mat(0x3e2723, 0.8);
  const stoneMat = mat(0x78909c, 0.9);
  const warmYellow = mat(0xffb74d, 0.4);
  const fenceWood = mat(0x8d6e63, 0.85);

  const w = 12;
  const h = 4.2;
  const d = 10;

  // Main Log Ranch Building Base
  g.add(box(w, h, d, logWood, 0, h / 2, 0, true, true));
  // Stone Masonry Base
  g.add(box(w + 0.2, 0.8, d + 0.2, stoneMat, 0, 0.4, 0));

  // Rustic Wooden Porch Deck & Posts
  const porchD = 3.0;
  g.add(box(w + 0.4, 0.2, porchD, logWood, 0, 0.8, d / 2 + porchD / 2));
  for (const px of [-w / 2 + 0.4, -w / 2 + 4, w / 2 - 4, w / 2 - 0.4]) {
    g.add(cyl(0.12, 0.12, 3.2, logWood, px, 0.8 + 1.6, d / 2 + porchD - 0.2, 8));
  }

  // Sloped Porch Roof
  const porchRoof = box(w + 0.8, 0.2, porchD + 0.4, roofTile, 0, 4.0, d / 2 + porchD / 2);
  porchRoof.rotation.x = 0.15;
  g.add(porchRoof);

  // 🌾 GRAND ENTRANCE WOODEN ARCH: 🌾 KÖY KAHVALTISI 🌾
  const archW = 6.0;
  const archH = 3.6;
  const archZ = d / 2 + porchD + 1.2;
  g.add(cyl(0.2, 0.2, archH, logWood, -archW / 2, archH / 2, archZ, 8));
  g.add(cyl(0.2, 0.2, archH, logWood, archW / 2, archH / 2, archZ, 8));
  g.add(box(archW + 0.6, 0.35, 0.35, logWood, 0, archH + 0.1, archZ));

  // Signboard
  const signPlate = mat(0x3e2723, 0.8);
  g.add(box(4.8, 0.7, 0.1, signPlate, 0, archH + 0.5, archZ));
  g.add(box(4.2, 0.35, 0.04, warmYellow, 0, archH + 0.5, archZ - 0.06));

  // 🌀 DECORATIVE RUSTIC WINDMILL ATTACHED ON SIDE
  const wmGroup = new THREE.Group();
  wmGroup.position.set(-w / 2 - 1.5, 0, 0);
  // Tower
  wmGroup.add(cyl(1.2, 1.8, 7.0, stoneMat, 0, 3.5, 0, 10));
  // Roof Cap
  wmGroup.add(cyl(0.01, 1.4, 1.5, roofTile, 0, 7.75, 0, 10));
  // Rotor Hub
  wmGroup.add(cyl(0.2, 0.2, 0.6, logWood, 0, 7.0, 1.4, 8));
  // 4 Windmill Blades
  for (let i = 0; i < 4; i++) {
    const blade = box(0.35, 3.2, 0.05, fenceWood, 0, 7.0, 1.6);
    blade.rotation.z = (i * Math.PI) / 2;
    wmGroup.add(blade);
  }
  g.add(wmGroup);

  // Porch Wooden Rocking Chairs & Barrels
  for (const cx of [-2.5, 2.5]) {
    g.add(box(0.6, 0.6, 0.6, fenceWood, cx, 1.1, d / 2 + 1.2));
  }
  g.add(cyl(0.4, 0.4, 0.9, logWood, w / 2 - 1.2, 1.25, d / 2 + 1.2, 10)); // Milk barrel

  return g;
}

export function addCustomLamp(anim: CityAnim, x: number, z: number): BuildingInfo | null {
  if (!anim.blocksGroup) return null;
  const id = "lamp_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const bInfo: BuildingInfo = {
    id,
    x: Math.round(x * 2) / 2,
    z: Math.round(z * 2) / 2,
    w: 1.5,
    d: 1.5,
    face: 0,
    seed: 0,
    type: "lamp",
  };
  const grp = makeCustomLamp(bInfo);
  bInfo.group = grp;
  foldBuilding(grp);
  anim.blocksGroup.add(grp);
  anim.buildings.set(id, bInfo);
  saveCityBuildings(anim);
  return bInfo;
}

export function addCustomGasStation(anim: CityAnim, x: number, z: number): BuildingInfo | null {
  if (!anim.blocksGroup) return null;
  const id = "gas_station_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const bInfo: BuildingInfo = {
    id,
    x: Math.round(x * 2) / 2,
    z: Math.round(z * 2) / 2,
    w: 18,
    d: 24,
    face: 0,
    seed: 0,
    type: "gas_station",
  };
  const grp = makeGasStation(bInfo);
  grp.userData.buildingId = id;
  bInfo.group = grp;
  foldBuilding(grp);
  anim.blocksGroup.add(grp);
  anim.buildings.set(id, bInfo);
  updateBuildingCollider(anim, bInfo);
  saveCityBuildings(anim);
  return bInfo;
}

export function addCustomTree(anim: CityAnim, x: number, z: number, treeType = 0): BuildingInfo | null {
  if (!anim.blocksGroup) return null;
  const id = "tree_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const bInfo: BuildingInfo = {
    id,
    x: Math.round(x * 2) / 2,
    z: Math.round(z * 2) / 2,
    w: 2.5,
    d: 2.5,
    face: 0,
    seed: treeType,
    type: "tree",
  };
  const grp = makeCustomTree(bInfo);
  bInfo.group = grp;
  foldBuilding(grp);
  anim.blocksGroup.add(grp);
  anim.buildings.set(id, bInfo);
  saveCityBuildings(anim);
  return bInfo;
}

export function resetCityBuildings(anim: CityAnim) {
  localStorage.removeItem(STORAGE_KEY_BUILDINGS);
  if (anim.blocksGroup) {
    for (const b of anim.buildings.values()) {
      if (b.group && b.group.parent) b.group.parent.remove(b.group);
    }
  }
  anim.buildings.clear();
  anim.colliders = anim.colliders.filter((c) => !c.id);
  if (anim.blocksGroup) {
    buildBlocks(anim.blocksGroup, rng(42), anim);
    // buildBlocks yalnızca binaları değil çiftlik, çit gibi sabit yapıları da
    // yeniden kuruyor; onlar da katlanmalı yoksa plan her sıfırlandığında şehir
    // ilk kurulumdaki çizim çağrısı sayısına geri dönemez.
    if (anim.parentGroup) mergeStaticCity(anim.parentGroup, anim);
  }
}

function buildBlocks(g: THREE.Group, rand: () => number, anim: CityAnim) {
  anim.blocksGroup = g;

  // Ada 11 / Parsel 2 (A11·P2) — Farm rectangle
  const A11P2 = { x0: -137, x1: -17.6, z0: 17.2, z1: 85 };
  
  // Check for saved custom city layout
  const saved = loadSavedBuildings();
  if (saved && Array.isArray(saved) && saved.length > 0) {
    for (const b of saved) {
      if (b.deleted) continue;
      const bInfo: BuildingInfo = {
        id: b.id,
        x: b.x,
        z: b.z,
        w: b.w,
        d: b.d,
        face: b.face,
        seed: b.seed,
        flag: b.flag,
        type: b.type ?? "building",
        capacity: b.capacity,
      };
      let grp: THREE.Group;
      if (bInfo.type === "parking") {
        grp = makeCustomParkingLot(bInfo);
      } else if (bInfo.type === "lamp") {
        grp = makeCustomLamp(bInfo);
      } else if (bInfo.type === "tree") {
        grp = makeCustomTree(bInfo);
      } else if (bInfo.type === "gas_station") {
        grp = makeGasStation(bInfo);
      } else if (bInfo.type === "coffee_shop") {
        grp = makeCoffeeShop(bInfo);
      } else if (bInfo.type === "pizza_shop") {
        grp = makePizzaShop(bInfo);
      } else if (bInfo.type === "farm_breakfast") {
        grp = makeFarmBreakfast(bInfo);
      } else if (bInfo.type === "ice_cream_shop") {
        grp = makeIceCreamShop(bInfo);
      } else {
        grp = makeBuilding(bInfo, b.seed, rng(b.seed), b.flag);
      }
      grp.userData.buildingId = b.id;
      bInfo.group = grp;
      foldBuilding(grp);
      g.add(grp);
      anim.buildings.set(b.id, bInfo);
      updateBuildingCollider(anim, bInfo);
    }
    registerParkingSpots(anim);
    addPlotFence(g, A11P2);
    buildFarm(g, A11P2, anim);
    return;
  }

  type Lot = { x: number; z: number; w: number; d: number; face: number };
  const lots: Lot[] = [];

  // north rings
  for (let ring = 0; ring < 4; ring++) {
    const z = 22 + ring * 18 * (ring === 0 ? 1 : S / 2.2);
    const count = 4 + ring * 2;
    for (let i = 0; i < count; i++) {
      const span = 40 + ring * 20;
      const x = -span / 2 + (i + 0.5) * (span / count);
      if (Math.abs(x) < 6 && ring === 0) continue;
      lots.push({ x, z, w: 7 + rand() * 3, d: 7 + rand() * 2, face: Math.PI });
    }
  }

  // west / east strips
  for (let side of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const z = -20 * S + i * 12 * S * 0.35;
      lots.push({
        x: side * (20 + Math.floor(i / 4) * 14) * (i < 4 ? 1 : S / 3),
        z,
        w: 7 + rand() * 3,
        d: 8 + rand() * 2,
        face: side > 0 ? -Math.PI / 2 : Math.PI / 2,
      });
    }
  }

  // south behind shop
  for (let row = 0; row < 3; row++) {
    const z = -14 - row * 14 * (row === 0 ? 1 : S / 2.5);
    for (let i = 0; i < 6 + row * 2; i++) {
      const span = 36 + row * 16;
      const x = -span / 2 + (i + 0.5) * (span / (6 + row * 2));
      if (Math.abs(x) < 8 && row === 0) continue;
      lots.push({ x, z, w: 7 + rand() * 3, d: 7 + rand() * 2, face: 0 });
    }
  }

  // road rectangles — skip any building that would cut across a road
  const roadRects: { x0: number; x1: number; z0: number; z1: number }[] = [];
  for (const r of [
    { x: -14, w: 7.2, z0: -55 * S, z1: 70 * S },
    { x: -28 * S, w: 5.6, z0: -40 * S, z1: 55 * S },
    { x: 28 * S, w: 5.6, z0: -40 * S, z1: 55 * S },
    { x: -56 * S, w: 5.2, z0: -50 * S, z1: 60 * S },
    { x: 56 * S, w: 5.2, z0: -50 * S, z1: 60 * S },
  ]) {
    roadRects.push({ x0: r.x - r.w / 2, x1: r.x + r.w / 2, z0: r.z0, z1: r.z1 });
  }
  for (const r of [
    { z: 14, w: 6.4, x0: -50 * S, x1: 50 * S },
    { z: 32 * S, w: 5.6, x0: -45 * S, x1: 45 * S },
    { z: -18 * S, w: 5.6, x0: -40 * S, x1: -14 },
    { z: -18 * S, w: 5.6, x0: 28 * S, x1: 40 * S },
    { z: 48 * S, w: 5.2, x0: -35 * S, x1: 35 * S },
    { z: 80 * S, w: 5.2, x0: -40 * S, x1: 40 * S },
    { z: -40 * S, w: 5.2, x0: -40 * S, x1: 40 * S },
  ]) {
    roadRects.push({ x0: r.x0, x1: r.x1, z0: r.z - r.w / 2, z1: r.z + r.w / 2 });
  }
  const hitsRoad = (lot: Lot) => {
    const minx = lot.x - lot.w / 2;
    const maxx = lot.x + lot.w / 2;
    const minz = lot.z - lot.d / 2;
    const maxz = lot.z + lot.d / 2;
    for (const r of roadRects) {
      if (minx < r.x1 && maxx > r.x0 && minz < r.z1 && maxz > r.z0) return true;
    }
    return false;
  };

  // Ada 11 / Parsel 2 (A11·P2) — clear all buildings from this parcel
  const inA11P2 = (lot: Lot) =>
    lot.x >= A11P2.x0 && lot.x <= A11P2.x1 && lot.z >= A11P2.z0 && lot.z <= A11P2.z1;

  // Ada 10 — the football stadium plot; clear all buildings so the pitch fits
  const ADA10 = { x0: 20, x1: 120, z0: -175, z1: -75 };
  const inAda10 = (lot: Lot) =>
    lot.x >= ADA10.x0 && lot.x <= ADA10.x1 && lot.z >= ADA10.z0 && lot.z <= ADA10.z1;

  // Gas station region to clear (Ada 4 / Parsel 4 and service roads)
  const inGasStationRegion = (lot: Lot) =>
    lot.x >= -48 && lot.x <= -10 && lot.z >= -25 && lot.z <= 18;

  // find the building nearest the requested flag location (world 22,16)
  const FLAG_AT = { x: 22, z: 16 };
  let flagIdx = -1;
  let flagDist = Infinity;
  for (let i = 0; i < lots.length; i++) {
    if (hitsRoad(lots[i]) || inA11P2(lots[i]) || inAda10(lots[i]) || inGasStationRegion(lots[i])) continue;
    const d = Math.hypot(lots[i].x - FLAG_AT.x, lots[i].z - FLAG_AT.z);
    if (d < flagDist) {
      flagDist = d;
      flagIdx = i;
    }
  }

  for (let i = 0; i < lots.length; i++) {
    if (hitsRoad(lots[i]) || inA11P2(lots[i]) || inAda10(lots[i]) || inGasStationRegion(lots[i])) continue;
    const id = "b_" + i;
    const isFlag = i === flagIdx;
    const bInfo: BuildingInfo = {
      id,
      x: lots[i].x,
      z: lots[i].z,
      w: lots[i].w,
      d: lots[i].d,
      face: lots[i].face,
      seed: i,
      flag: isFlag,
    };
    const grp = makeBuilding(bInfo, i, rand, isFlag);
    grp.userData.buildingId = id;
    bInfo.group = grp;
    foldBuilding(grp);
    g.add(grp);
    anim.buildings.set(id, bInfo);
    updateBuildingCollider(anim, bInfo);
  }

  // ── Default Gas Station at Ada 4 / Parsel 4 (x≈-35, z≈-5) ──
  {
    const gsId = "gas_station_default";
    const gsInfo: BuildingInfo = {
      id: gsId, x: -35, z: -5, w: 18, d: 24, face: 0, seed: 0, type: "gas_station",
    };
    const gsGrp = makeGasStation(gsInfo);
    gsGrp.userData.buildingId = gsId;
    gsInfo.group = gsGrp;
    g.add(gsGrp);
    anim.buildings.set(gsId, gsInfo);
    updateBuildingCollider(anim, gsInfo);
  }

  addPlotFence(g, A11P2);
  buildFarm(g, A11P2, anim);
}
// ── Farm with rich earthy soil, crop rows, pumpkin patches, and animals ──

function buildFarm(g: THREE.Group, r: { x0: number; x1: number; z0: number; z1: number }, anim?: CityAnim) {
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const fw = r.x1 - r.x0;
  const fd = r.z1 - r.z0;

  // 1) Farm ground — rich dark brown agricultural soil field (elevated with polygonOffset)
  const soilMat = new THREE.MeshStandardMaterial({
    color: 0x543924,
    roughness: 0.95,
    metalness: 0.05,
  });
  soilMat.polygonOffset = true;
  soilMat.polygonOffsetFactor = -2;
  soilMat.polygonOffsetUnits = -2;
  const groundMesh = planeY(fw - 0.8, fd - 0.8, soilMat, cx, 0.04, cz);
  g.add(groundMesh);

  // 2) Plowed furrow ridges & Golden Wheat crop field (West side of farm)
  const wheatMat = mat(0xd4a840, 0.85);
  const furrowMat = mat(0x432d1c, 0.95);
  const rowW = 2.0;
  const rowGap = 3.6;
  for (let x = r.x0 + 8; x < cx - 12; x += rowGap) {
    const rowLen = fd * 0.72;
    // Plowed soil furrow base
    g.add(box(rowW + 0.4, 0.12, rowLen, furrowMat, x, 0.08, cz));
    // Golden wheat crop mound
    g.add(box(rowW, 0.28, rowLen - 0.5, wheatMat, x, 0.22, cz));
  }

  // 3) Pumpkin Patch (North-central area) with 3D orange pumpkins
  const patchMat = mat(0x3e2715, 0.95);
  const patchW = 24;
  const patchD = 18;
  const patchX = cx - 10;
  const patchZ = cz + 16;
  g.add(box(patchW, 0.1, patchD, patchMat, patchX, 0.08, patchZ));
  
  const pumpkinMat = mat(0xe67e22, 0.75);
  const stemMat = mat(0x27ae60, 0.8);
  for (let px = patchX - 9; px <= patchX + 9; px += 4.5) {
    for (let pz = patchZ - 6; pz <= patchZ + 6; pz += 4.5) {
      const pGrp = new THREE.Group();
      pGrp.position.set(px + (Math.sin(px * 3) * 0.8), 0.12, pz + (Math.cos(pz * 2) * 0.8));
      const pMesh = new THREE.Mesh(sphereGeo(0.45, 10, 8), pumpkinMat);
      pMesh.scale.set(1.2, 0.9, 1.2);
      pMesh.castShadow = true;
      pGrp.add(pMesh);
      // Stem
      pGrp.add(cyl(0.04, 0.05, 0.25, stemMat, 0, 0.5, 0, 6));
      g.add(pGrp);
    }
  }

  // 4) Hay bales (scattered around)
  const hayMat = mat(0xe0b345, 0.85);
  const hayPositions = [
    { x: r.x0 + 12, z: r.z0 + 10 },
    { x: r.x0 + 16, z: r.z0 + 10 },
    { x: r.x0 + 14, z: r.z0 + 14 },
    { x: r.x1 - 15, z: r.z1 - 12 },
    { x: r.x1 - 20, z: r.z1 - 10 },
    { x: cx + 18, z: cz + 24 },
    { x: cx + 22, z: cz + 24 },
  ];
  for (const hp of hayPositions) {
    const hay = cyl(1.2, 1.2, 1.1, hayMat, hp.x, 0.55, hp.z, 14);
    hay.rotation.z = Math.PI / 2;
    g.add(hay);
  }

  // 5) Galloping & Running Horses in the Farm Pasture ("Çiftlik İçinde Koşan Atlar")
  const horseHerd = [
    { coat: 0x7a3e1d, mane: 0x1f1008, star: true, speed: 7.2 },   // Chestnut stallion with white star
    { coat: 0x1c1c1c, mane: 0x0a0a0a, star: false, speed: 7.8 },  // Midnight black mustang
    { coat: 0xd8b589, mane: 0xfffaed, star: true, speed: 6.8 },   // Golden palomino
    { coat: 0xdedede, mane: 0xb5b5b5, star: false, speed: 7.0 },  // Dapple grey Arabian
  ];

  // Wide scenic gallop loops within the farm fence boundaries
  const horseLoop1 = [
    new THREE.Vector3(r.x0 + 16, 0, r.z0 + 12),
    new THREE.Vector3(cx - 15, 0, r.z0 + 14),
    new THREE.Vector3(cx + 8, 0, cz - 12),
    new THREE.Vector3(r.x1 - 18, 0, cz + 10),
    new THREE.Vector3(cx + 16, 0, r.z1 - 12),
    new THREE.Vector3(cx - 18, 0, r.z1 - 14),
    new THREE.Vector3(r.x0 + 18, 0, cz + 12),
  ];

  const horseLoop2 = [
    new THREE.Vector3(cx + 12, 0, cz - 16),
    new THREE.Vector3(r.x1 - 20, 0, cz - 8),
    new THREE.Vector3(r.x1 - 16, 0, r.z1 - 14),
    new THREE.Vector3(cx - 10, 0, r.z1 - 12),
    new THREE.Vector3(r.x0 + 20, 0, cz - 6),
    new THREE.Vector3(cx - 22, 0, r.z0 + 16),
  ];

  horseHerd.forEach((hData, idx) => {
    const loop = idx % 2 === 0 ? horseLoop1 : horseLoop2;
    const startPointIdx = idx * 2 % loop.length;
    const startPos = loop[startPointIdx].clone();
    const horseMesh = horseTemplates.length
      ? horseTemplates[idx % horseTemplates.length].clone(true)
      : makeHorseModel(hData.coat, hData.mane, hData.star);
    horseMesh.position.copy(startPos);
    g.add(horseMesh);

    if (anim) {
      anim.horses.push({
        root: horseMesh,
        path: loop,
        idx: (startPointIdx + 1) % loop.length,
        speed: hData.speed,
        gait: idx * 1.5,
      });
    }
  });

  // 6) Realistic Grazing Cows
  const cowPositions = [
    { x: cx + 12, z: cz - 6, ry: 0.3 },
    { x: cx + 18, z: cz - 2, ry: -0.5 },
    { x: cx + 8, z: cz + 6, ry: 1.2 },
    { x: cx + 22, z: cz + 10, ry: -0.8 },
    { x: cx + 15, z: cz + 16, ry: 0.6 },
  ];
  for (const cp of cowPositions) {
    g.add(makeCowModel(cp.x, cp.z, cp.ry));
  }

  // 7) Realistic Grazing Sheep
  const sheepPositions = [
    { x: cx - 4, z: cz - 12, ry: 0.4 },
    { x: cx - 8, z: cz - 10, ry: -0.7 },
    { x: cx - 2, z: cz - 8, ry: 1.0 },
    { x: cx + 4, z: cz - 14, ry: -0.3 },
    { x: cx - 6, z: cz - 16, ry: 0.8 },
  ];
  for (const sp of sheepPositions) {
    g.add(makeSheepModel(sp.x, sp.z, sp.ry));
  }

  // 8) Realistic Free-range Chickens
  const chickenPositions = [
    { x: r.x0 + 25, z: cz - 8, ry: 0.5 },
    { x: r.x0 + 28, z: cz - 6, ry: -0.4 },
    { x: r.x0 + 23, z: cz - 5, ry: 1.1 },
    { x: r.x0 + 30, z: cz - 9, ry: -0.9 },
    { x: r.x0 + 26, z: cz - 3, ry: 0.2 },
    { x: r.x0 + 32, z: cz - 4, ry: -0.6 },
  ];
  for (const ch of chickenPositions) {
    g.add(makeChickenModel(ch.x, ch.z, ch.ry));
  }

  // 9) Wooden Water Trough
  const troughMat = mat(0x5D4037, 0.8);
  const waterMat = mat(0x4FC3F7, 0.3, 0.2);
  const trough = new THREE.Group();
  trough.add(box(3.2, 0.65, 1.2, troughMat, 0, 0.32, 0));
  trough.add(box(2.8, 0.1, 0.8, waterMat, 0, 0.58, 0));
  trough.position.set(cx + 14, 0, cz - 14);
  g.add(trough);

  // 10) Rustic Red Barn (located near north-east area)
  const barnWall = mat(0x992222, 0.85);
  const barnRoof = mat(0x3e2723, 0.9);
  const barnDoor = mat(0x4e342e, 0.8);
  const barnTrim = mat(0xf5f5f5, 0.8);
  const barn = new THREE.Group();
  barn.add(box(10, 5.5, 8, barnWall, 0, 2.75, 0));
  // White corner trim
  for (const bx of [-5, 5]) {
    for (const bz of [-4, 4]) {
      barn.add(box(0.35, 5.6, 0.35, barnTrim, bx, 2.8, bz));
    }
  }
  // Roof pitch
  const roofL = box(6.2, 0.35, 9.2, barnRoof, -2.2, 6.4, 0);
  roofL.rotation.z = 0.5;
  barn.add(roofL);
  const roofR = box(6.2, 0.35, 9.2, barnRoof, 2.2, 6.4, 0);
  roofR.rotation.z = -0.5;
  barn.add(roofR);
  // Large double sliding barn doors
  barn.add(box(3.2, 4.0, 0.2, barnDoor, 0, 2.0, -4.1));
  barn.add(box(3.2, 0.14, 0.24, barnTrim, 0, 4.05, -4.1)); // door rail
  // Z-cross on door
  const dDiag1 = box(4.5, 0.15, 0.1, barnTrim, 0, 2.0, -4.15);
  dDiag1.rotation.z = 0.7;
  barn.add(dDiag1);
  barn.position.set(cx + 30, 0, cz + 18);
  g.add(barn);
}

// ── Realistic 3D Animal Builders ──

function makeHorseModel(coatColor = 0x7a3e1d, maneColor = 0x1f1008, hasStar = true): THREE.Group {
  const horse = new THREE.Group();
  const coatMat = mat(coatColor, 0.75);
  const maneMat = mat(maneColor, 0.85);
  const muzzleMat = mat(0x28201a, 0.8);
  const hoofMat = mat(0x181818, 0.9);
  const whiteMat = mat(0xffffff, 0.7);

  // 1. Muscular Torso & Barrel Chest
  const bodyGeo = sphereGeo(0.68, 12, 10);
  bodyGeo.scale(1.7, 1.0, 0.95);
  const body = new THREE.Mesh(bodyGeo, coatMat);
  body.position.set(0, 1.55, 0);
  body.castShadow = true;
  horse.add(body);

  // Withers & Shoulder blend
  horse.add(box(1.2, 0.8, 0.92, coatMat, 0.45, 1.62, 0));
  horse.add(box(1.1, 0.75, 0.88, coatMat, -0.45, 1.58, 0));

  // 2. Arched Neck
  const neckGroup = new THREE.Group();
  neckGroup.position.set(0.85, 1.7, 0);
  const neck = box(0.55, 1.25, 0.42, coatMat, 0.25, 0.5, 0);
  neck.rotation.z = -0.48;
  neckGroup.add(neck);

  // 3D Flowing Mane along neck crest
  for (let m = 0; m < 5; m++) {
    const maneLock = box(0.18, 0.35, 0.16, maneMat, 0.12 + m * 0.12, 0.85 - m * 0.15, 0);
    maneLock.rotation.z = -0.3;
    neckGroup.add(maneLock);
  }

  // 3. Equine Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0.6, 1.1, 0);
  // Cranium & Cheek
  headGroup.add(box(0.65, 0.45, 0.36, coatMat, 0.2, 0, 0));
  // Tapered Muzzle & Nostrils
  headGroup.add(box(0.42, 0.3, 0.28, muzzleMat, 0.6, -0.08, 0));
  // White Star / Blaze on forehead
  if (hasStar) {
    headGroup.add(box(0.04, 0.18, 0.14, whiteMat, 0.22, 0.15, 0));
  }
  // Alert Pointed Ears
  const earL = box(0.08, 0.24, 0.08, coatMat, 0.05, 0.32, 0.12);
  earL.rotation.z = -0.2; earL.rotation.x = 0.15;
  headGroup.add(earL);
  const earR = box(0.08, 0.24, 0.08, coatMat, 0.05, 0.32, -0.12);
  earR.rotation.z = -0.2; earR.rotation.x = -0.15;
  headGroup.add(earR);
  // Dark Eyes
  const eyeMat = mat(0x0a0a0a, 0.2);
  headGroup.add(cyl(0.04, 0.04, 0.02, eyeMat, 0.25, 0.08, 0.19, 6));
  headGroup.add(cyl(0.04, 0.04, 0.02, eyeMat, 0.25, 0.08, -0.19, 6));

  neckGroup.add(headGroup);
  horse.add(neckGroup);

  // 4. Sweeping Tail
  const tailGroup = new THREE.Group();
  tailGroup.position.set(-1.1, 1.7, 0);
  const tail = cyl(0.09, 0.16, 1.4, maneMat, -0.2, -0.6, 0, 8);
  tail.rotation.z = 0.35;
  tailGroup.add(tail);
  horse.add(tailGroup);

  // 5. 4 Articulated Galloping Legs with Thighs, Cannons, and Dark Hooves
  const makeLeg = (x: number, z: number) => {
    const leg = new THREE.Group();
    leg.position.set(x, 1.3, z);
    // Upper Thigh / Shoulder
    leg.add(box(0.24, 0.65, 0.22, coatMat, 0, -0.25, 0));
    // Cannon Bone
    leg.add(cyl(0.09, 0.08, 0.65, coatMat, 0, -0.75, 0, 8));
    // Solid Hoof
    leg.add(cyl(0.11, 0.12, 0.18, hoofMat, 0, -1.15, 0, 8));
    horse.add(leg);
    return leg;
  };

  const legFL = makeLeg(0.75, 0.32);
  const legFR = makeLeg(0.75, -0.32);
  const legBL = makeLeg(-0.75, 0.32);
  const legBR = makeLeg(-0.75, -0.32);

  horse.userData = { legFL, legFR, legBL, legBR, head: headGroup, tail: tailGroup };
  return horse;
}

function makeCowModel(x: number, z: number, ry: number): THREE.Group {
  const cow = new THREE.Group();
  const bodyMat = mat(0xF8F8F8, 0.85);
  const spotMat = mat(0x1F1F1F, 0.85);
  const hornMat = mat(0xE5E0D0, 0.6);
  const noseMat = mat(0xFFB5C0, 0.7);
  const hoofMat = mat(0x222222, 0.85);

  // Curved realistic body
  const bodyGeo = sphereGeo(0.85, 12, 10);
  bodyGeo.scale(1.6, 0.95, 0.92);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.set(0, 1.35, 0);
  body.castShadow = true;
  cow.add(body);

  // Black spots across body
  cow.add(box(0.9, 0.6, 0.65, spotMat, -0.35, 1.6, 0.4));
  cow.add(box(0.7, 0.5, 0.6, spotMat, 0.45, 1.45, -0.38));
  cow.add(box(0.6, 0.4, 0.5, spotMat, -0.6, 1.35, -0.35));

  // Head & Neck
  const headGrp = new THREE.Group();
  headGrp.position.set(1.3, 1.6, 0);
  headGrp.add(box(0.7, 0.65, 0.55, bodyMat, 0, 0.1, 0));
  // Pink Muzzle
  headGrp.add(box(0.45, 0.32, 0.48, noseMat, 0.42, -0.05, 0));
  // Curved Horns
  const hL = cyl(0.05, 0.02, 0.4, hornMat, -0.1, 0.55, 0.35, 6);
  hL.rotation.x = 0.4; hL.rotation.z = -0.2;
  headGrp.add(hL);
  const hR = cyl(0.05, 0.02, 0.4, hornMat, -0.1, 0.55, -0.35, 6);
  hR.rotation.x = -0.4; hR.rotation.z = -0.2;
  headGrp.add(hR);
  // Cute Ears
  const eL = box(0.22, 0.1, 0.08, bodyMat, -0.15, 0.35, 0.35);
  eL.rotation.z = -0.2;
  headGrp.add(eL);
  const eR = box(0.22, 0.1, 0.08, bodyMat, -0.15, 0.35, -0.35);
  eR.rotation.z = -0.2;
  headGrp.add(eR);
  // Bell collar
  headGrp.add(box(0.18, 0.18, 0.14, mat(0xffb300, 0.4, 0.8), 0.1, -0.35, 0));

  cow.add(headGrp);

  // 4 Legs with Hooves
  for (const [lx, lz] of [[-0.75, 0.38], [-0.75, -0.38], [0.75, 0.38], [0.75, -0.38]]) {
    cow.add(cyl(0.12, 0.1, 0.8, bodyMat, lx, 0.45, lz, 8));
    cow.add(cyl(0.12, 0.13, 0.14, hoofMat, lx, 0.07, lz, 8));
  }

  // Tail with tuft
  cow.add(cyl(0.035, 0.02, 1.1, bodyMat, -1.25, 1.25, 0, 6));
  cow.add(box(0.1, 0.22, 0.1, spotMat, -1.3, 0.7, 0));

  cow.position.set(x, 0, z);
  cow.rotation.y = ry;
  return cow;
}

function makeSheepModel(x: number, z: number, ry: number): THREE.Group {
  const sheep = new THREE.Group();
  const woolMat = mat(0xFBFBFB, 0.95);
  const faceMat = mat(0x323232, 0.85);
  const legMat = mat(0x282828, 0.85);

  // Ultra Fluffy Body (Multi-sphere cloud geometry)
  const bodyCenter = new THREE.Mesh(sphereGeo(0.72, 10, 8), woolMat);
  bodyCenter.scale.set(1.4, 0.95, 1.05);
  bodyCenter.position.set(0, 0.95, 0);
  bodyCenter.castShadow = true;
  sheep.add(bodyCenter);

  // Extra cloud wool bumps
  for (const [bx, by, bz, br] of [
    [-0.45, 1.05, 0.35, 0.38],
    [0.45, 1.05, -0.35, 0.38],
    [0.1, 1.2, 0.1, 0.45],
    [-0.3, 0.9, -0.4, 0.36],
  ] as const) {
    const bump = new THREE.Mesh(sphereGeo(br, 8, 6), woolMat);
    bump.position.set(bx, by, bz);
    sheep.add(bump);
  }

  // Dark Head & Ears
  const head = box(0.44, 0.42, 0.36, faceMat, 0.88, 1.1, 0);
  sheep.add(head);
  // Cute Floppy Ears
  const earL = box(0.18, 0.08, 0.06, faceMat, 0.82, 1.22, 0.24);
  earL.rotation.x = 0.3;
  sheep.add(earL);
  const earR = box(0.18, 0.08, 0.06, faceMat, 0.82, 1.22, -0.24);
  earR.rotation.x = -0.3;
  sheep.add(earR);

  // 4 Slender Legs
  for (const [lx, lz] of [[-0.45, 0.32], [-0.45, -0.32], [0.45, 0.32], [0.45, -0.32]]) {
    sheep.add(cyl(0.07, 0.06, 0.6, legMat, lx, 0.3, lz, 6));
  }

  sheep.position.set(x, 0, z);
  sheep.rotation.y = ry;
  return sheep;
}

function makeChickenModel(x: number, z: number, ry: number): THREE.Group {
  const chicken = new THREE.Group();
  const bodyMat = mat(0xD2691E, 0.85);
  const beakMat = mat(0xFFA500, 0.7);
  const combMat = mat(0xE53935, 0.7);
  const legMat = mat(0xFFA500, 0.75);

  // Plump Body
  const bodyGeo = sphereGeo(0.32, 8, 6);
  bodyGeo.scale(1.25, 1.0, 0.9);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.set(0, 0.45, 0);
  body.castShadow = true;
  chicken.add(body);

  // Wings
  chicken.add(box(0.35, 0.22, 0.06, mat(0xB85418, 0.85), 0, 0.48, 0.32));
  chicken.add(box(0.35, 0.22, 0.06, mat(0xB85418, 0.85), 0, 0.48, -0.32));

  // Head & Neck
  const head = new THREE.Mesh(sphereGeo(0.16, 8, 6), bodyMat);
  head.position.set(0.35, 0.68, 0);
  head.castShadow = true;
  chicken.add(head);

  // Beak
  chicken.add(box(0.14, 0.06, 0.06, beakMat, 0.54, 0.65, 0));
  // Red Crown Comb
  chicken.add(box(0.12, 0.12, 0.04, combMat, 0.35, 0.84, 0));
  // Red Wattle
  chicken.add(box(0.06, 0.1, 0.04, combMat, 0.45, 0.56, 0));

  // Fan Tail Feathers
  const tail = box(0.18, 0.28, 0.08, mat(0x8B3A0F, 0.85), -0.38, 0.6, 0);
  tail.rotation.z = 0.5;
  chicken.add(tail);

  // Legs & Claws
  chicken.add(cyl(0.02, 0.02, 0.24, legMat, -0.06, 0.12, 0.08, 4));
  chicken.add(cyl(0.02, 0.02, 0.24, legMat, -0.06, 0.12, -0.08, 4));

  chicken.position.set(x, 0, z);
  chicken.rotation.y = ry;
  return chicken;
}

function makeBuilding(lot: { x: number; z: number; w: number; d: number; face: number; id?: string }, seed: number, rand: () => number, flag = false): THREE.Group {
  const g = new THREE.Group();
  if (lot.id) g.userData.buildingId = lot.id;
  g.position.set(lot.x, 0, lot.z);
  g.rotation.y = lot.face;

  const floors = 2 + Math.floor(rand() * 5);
  const h = 3.2 + floors * 2.55;
  const bw = lot.w * (0.78 + rand() * 0.18);
  const bd = lot.d * (0.72 + rand() * 0.2);
  const facade = FACADE[seed % FACADE.length];
  const accent = ACCENT[seed % ACCENT.length];
  const roofC = ROOF[seed % ROOF.length];

  // base / plinth
  g.add(box(bw + 0.2, 0.45, bd + 0.2, mat(accent, 0.9), 0, 0.22, 0));

  // main body (pushed back in depth so attached windows/frames never fight it)
  const bodyMat = mat(facade, 0.88);
  bodyMat.polygonOffset = true;
  bodyMat.polygonOffsetFactor = 1;
  bodyMat.polygonOffsetUnits = 1;
  const body = box(bw, h - 0.45, bd, bodyMat, 0, 0.45 + (h - 0.45) / 2, 0);
  g.add(body);

  // side walls slightly darker (nudged just outside the body to avoid z-fighting)
  const sideM = mat(new THREE.Color(facade).multiplyScalar(0.88).getHex(), 0.9);
  g.add(box(0.12, h - 0.5, bd - 0.2, sideM, -bw / 2 - 0.02, h / 2, 0, true, false));
  g.add(box(0.12, h - 0.5, bd - 0.2, sideM, bw / 2 + 0.02, h / 2, 0, true, false));

  // roof
  g.add(box(bw + 0.35, 0.28, bd + 0.35, mat(roofC, 0.75, 0.15), 0, h + 0.1, 0));
  g.add(box(bw + 0.5, 0.18, 0.22, mat(roofC, 0.7), 0, h + 0.28, bd / 2 + 0.05));
  g.add(box(bw + 0.5, 0.18, 0.22, mat(roofC, 0.7), 0, h + 0.28, -bd / 2 - 0.05));

  // roof AC / tank
  if (rand() > 0.4) {
    g.add(box(1.2, 0.7, 0.9, mat(0x78909c, 0.4, 0.5), -bw * 0.2, h + 0.55, -bd * 0.15));
  }
  if (rand() > 0.55) {
    g.add(cyl(0.35, 0.35, 0.9, mat(0x90a4ae, 0.45, 0.4), bw * 0.25, h + 0.65, bd * 0.1, 10));
  }

  // ground floor shop front
  const glass = new THREE.MeshStandardMaterial({
    color: 0xa8d0e8,
    metalness: 0.25,
    roughness: 0.12,
    transparent: true,
    opacity: 0.55,
  });
  const frame = mat(0x37474f, 0.45, 0.65);
  const shopH = 2.4;
  g.add(box(bw * 0.88, shopH, 0.08, frame, 0, 0.45 + shopH / 2, bd / 2 + 0.04));
  g.add(box(bw * 0.78, shopH - 0.35, 0.05, glass, 0, 0.55 + (shopH - 0.35) / 2, bd / 2 + 0.14));
  // door
  g.add(box(1.1, 2.15, 0.1, mat(0x3e2723, 0.6), -bw * 0.28, 1.25, bd / 2 + 0.1));
  g.add(cyl(0.03, 0.03, 0.18, mat(0xd4a017, 0.35, 0.8), -bw * 0.28 + 0.4, 1.25, bd / 2 + 0.16, 8));

  // awning
  const awnC = seed % 2 === 0 ? 0xd64545 : 0x1e88e5;
  g.add(box(bw * 0.9, 0.08, 1.3, mat(awnC, 0.55), 0, 2.85, bd / 2 + 0.75));
  for (let i = 0; i < 5; i++) {
    const stripeM = mat(i % 2 === 0 ? awnC : 0xfaf6ec, 0.55);
    g.add(box(bw * 0.18, 0.09, 1.35, stripeM, -bw * 0.36 + i * bw * 0.18, 2.86, bd / 2 + 0.78));
  }

  // upper windows
  const lit = mat(0xffe8a0, 0.35);
  lit.emissive = new THREE.Color(0xffcc66);
  lit.emissiveIntensity = 0.35;
  const darkWin = mat(0x1a2a35, 0.25, 0.2);
  const cols = Math.max(2, Math.floor(bw / 1.35));
  const rows = Math.max(1, floors - 1);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const on = rand() > 0.35;
      const wx = -bw / 2 + 0.9 + c * ((bw - 1.6) / Math.max(1, cols - 1));
      const wy = 3.6 + r * 2.45;
      g.add(box(0.85, 1.15, 0.08, frame, wx, wy, bd / 2 + 0.05, false, false));
      g.add(box(0.72, 0.95, 0.04, on ? lit : darkWin, wx, wy, bd / 2 + 0.14, false, false));
      // sill
      g.add(box(0.95, 0.08, 0.18, mat(accent, 0.8), wx, wy - 0.6, bd / 2 + 0.12, false, false));
    }
  }

  // side windows
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 2; c++) {
      if (rand() > 0.55) continue;
      const wz = -bd / 2 + 0.8 + c * (bd - 1.4);
      const wy = 3.6 + r * 2.45;
      g.add(box(0.06, 0.9, 0.7, rand() > 0.4 ? lit : darkWin, bw / 2 + 0.04, wy, wz, false, false));
    }
  }

  // balcony chance
  if (floors >= 3 && rand() > 0.45) {
    const by = 3.5 + Math.floor(rand() * (floors - 2)) * 2.45;
    g.add(box(bw * 0.55, 0.1, 0.7, mat(0x90a4ae, 0.4, 0.5), 0, by - 0.55, bd / 2 + 0.4));
    g.add(box(bw * 0.55, 0.55, 0.05, mat(0xb0bec5, 0.35, 0.5), 0, by - 0.25, bd / 2 + 0.72, false, false));
  }

  // sign board
  const signC = document.createElement("canvas");
  signC.width = 256;
  signC.height = 64;
  const ctx = signC.getContext("2d")!;
  const names = ["KAFE", "MARKET", "ECZANE", "FIRIN", "BERBER", "KIRTASIYE", "TEKEL", "LOKANTASI", "BUTIK", "ECZANE+"];
  ctx.fillStyle = seed % 2 ? "#1a1a2e" : "#8b1e1e";
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = "#f1c40f";
  ctx.font = "bold 28px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(names[seed % names.length], 128, 32);
  const signTex = new THREE.CanvasTexture(signC);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(
    planeGeo(bw * 0.55, 0.55),
    new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.5,
      emissive: 0x221800,
      emissiveIntensity: 0.2,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  sign.position.set(bw * 0.15, 3.15, bd / 2 + 0.24);
  g.add(sign);

  if (flag) {
    addTurkishFlag(g, bw, h);
    addTurkishFlagFull(g, bw, bd, h);
  }

  return g;
}

function buildPark(g: THREE.Group, rand: () => number) {
  const grass = mat(0x6d8a54, 0.95);
  const path = mat(0xc0b296, 0.9);
  const parks: [number, number, number, number][] = [
    [-28 * S, 40 * S, 14 * S, 12 * S],
    [28 * S, 40 * S, 12 * S, 10 * S],
    [-28 * S, -30 * S, 12 * S, 10 * S],
    [0, 70 * S, 18 * S, 14 * S],
  ];
  for (const [px, pz, pw, pd] of parks) {
    g.add(planeY(pw, pd, grass, px, 0.02, pz));
    g.add(planeY(2.2, pd * 0.8, path, px, 0.03, pz));
    g.add(planeY(pw * 0.7, 2.0, path, px, 0.03, pz));
  }

  const wood = mat(0x6d4c41, 0.75);
  const metal = mat(0x455a64, 0.45, 0.55);
  for (const [x, z, ry] of [
    [-30 * S, 38 * S, 0.4],
    [-26 * S, 42 * S, -0.5],
    [-31 * S, 43 * S, 1.2],
    [26 * S, 38 * S, -0.3],
    [0, 68 * S, 0.2],
  ] as const) {
    const b = new THREE.Group();
    b.add(box(1.4, 0.08, 0.45, wood, 0, 0.45, 0));
    b.add(box(1.4, 0.45, 0.08, wood, 0, 0.7, -0.2));
    b.add(box(0.08, 0.45, 0.4, metal, -0.6, 0.22, 0));
    b.add(box(0.08, 0.45, 0.4, metal, 0.6, 0.22, 0));
    b.position.set(x, 0, z);
    b.rotation.y = ry;
    g.add(b);
  }

  g.add(cyl(1.4, 1.5, 0.35, mat(0xb0bec5, 0.4, 0.3), -28 * S, 0.2, 40 * S, 24));
  g.add(cyl(0.9, 0.95, 0.5, mat(0x90a4ae, 0.4, 0.3), -28 * S, 0.55, 40 * S, 20));
  const water = new THREE.Mesh(
    circleGeo(1.2, 24),
    new THREE.MeshStandardMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.65, roughness: 0.15, metalness: 0.3 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(-28 * S, 0.38, 40 * S);
  g.add(water);
  void rand;
}

function buildStreetFurniture(g: THREE.Group, rand: () => number) {
  const pole = mat(0x37474f, 0.5, 0.55);
  const head = mat(0xfff8e1, 0.4);
  head.emissive = new THREE.Color(0xffe082);
  head.emissiveIntensity = 0.85;

  const lamps: [number, number][] = [
    [-5.5, 7.0], [5.5, 7.0], [-6, 9.8], [6, 9.8],
    [-19.2, 18.2], [12, 18.2], [-20, 18.2], [20, 18.2],
    [-5.5, 30], [5.5, 30], [-18, 30], [18, 30],
    [-19.2, 6], [12, 6], [-22, 22], [22, 22],
    [-8, -10], [8, -10],
    [-28 * S, 9.8], [28 * S, 9.8], [-28 * S, 40 * S], [28 * S, 40 * S],
    [0, 48 * S], [-40 * S, 9.8], [40 * S, 9.8], [0, -18 * S],
  ];
  // Create radial gradient texture for realistic ground light falloff
  const poolCanvas = document.createElement("canvas");
  poolCanvas.width = 128;
  poolCanvas.height = 128;
  const pctx = poolCanvas.getContext("2d")!;
  const grad = pctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,226,138,0.55)");
  grad.addColorStop(0.25, "rgba(255,216,100,0.35)");
  grad.addColorStop(0.55, "rgba(255,200,80,0.12)");
  grad.addColorStop(1, "rgba(255,180,60,0.0)");
  pctx.fillStyle = grad;
  pctx.fillRect(0, 0, 128, 128);
  const poolTex = new THREE.CanvasTexture(poolCanvas);

  const poolMat = new THREE.MeshBasicMaterial({
    map: poolTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Daytime: bulb emissive is dim, PointLights OFF, ground pools hidden
  head.emissiveIntensity = 0.25;

  for (let i = 0; i < lamps.length; i++) {
    const [x, z] = lamps[i];
    if (isPointOnRoad(x, z, -0.4)) continue; // Never place lamp on road
    const lg = new THREE.Group();
    lg.add(cyl(0.07, 0.1, 3.8, pole, 0, 1.9, 0, 8));
    lg.add(box(0.08, 0.08, 0.85, pole, 0, 3.75, 0.35, false, false));
    const bulb = new THREE.Mesh(sphereGeo(0.16, 12, 10), head);
    bulb.position.set(0, 3.65, 0.75);
    lg.add(bulb);
    lg.position.set(x, 0, z);
    g.add(lg);

    // Warm street illumination PointLight — starts OFF (daytime).
    // Sönük bırakmak yerine gizliyoruz: three.js yalnızca görünür ışıkları
    // shader'a bağlar, intensity=0 olan ışık yine de per-fragment maliyeti.
    const pl = new THREE.PointLight(0xffe088, 2.2, 18, 1.6);
    pl.position.set(x, 3.6, z + 0.75);
    pl.visible = false;
    pl.userData.isStreetLamp = true;
    g.add(pl);

    // Realistic radial gradient ground light pool — starts hidden (daytime)
    const lightPool = new THREE.Mesh(planeGeo(10, 10), poolMat);
    lightPool.rotation.x = -Math.PI / 2;
    lightPool.position.set(x, 0.04, z + 0.75);
    lightPool.visible = false;
    lightPool.userData.isStreetLampPool = true;
    g.add(lightPool);
  }

  // Trash bins placed neatly along sidewalks, strictly avoiding all road lanes
  const bin = mat(0x455a64, 0.5, 0.4);
  for (const [x, z] of [
    [-4.5, 5.5], [4.5, 5.5], [-8, 7.5], [8, 7.5], [-19.2, 18.2], [15, 18.2],
    [-28 * S, 18.2], [28 * S, 18.2],
  ] as const) {
    if (isPointOnRoad(x, z, 0.8)) continue;
    g.add(cyl(0.28, 0.32, 0.85, bin, x, 0.42, z, 10));
    g.add(cyl(0.3, 0.3, 0.08, mat(0x263238, 0.5), x, 0.88, z, 10));
  }

  for (const [x, z, ry] of [
    [6, 10.3, 0],
    [-6, 17.7, Math.PI],
    [6, 17.7, -Math.PI / 2],
    [-6, 10.3, Math.PI / 2],
  ] as const) {
    const t = new THREE.Group();
    t.add(cyl(0.08, 0.1, 4.2, pole, 0, 2.1, 0, 8));
    t.add(box(0.35, 0.95, 0.28, mat(0x222, 0.5), 0, 4.0, 0.2));
    const colors = [0xe53935, 0xfdd835, 0x43a047];
    colors.forEach((c, i) => {
      const m = mat(c, 0.4);
      m.emissive = new THREE.Color(c);
      m.emissiveIntensity = i === 2 ? 0.8 : 0.15;
      t.add(cyl(0.1, 0.1, 0.06, m, 0, 4.3 - i * 0.28, 0.36, 10));
    });
    t.position.set(x, 0, z);
    t.rotation.y = ry;
    g.add(t);
  }

  // bus stop
  const stop = new THREE.Group();
  stop.add(box(3.2, 0.08, 1.4, mat(0x90a4ae, 0.4, 0.5), 0, 2.4, 0));
  stop.add(box(0.1, 2.4, 0.1, pole, -1.5, 1.2, -0.55));
  stop.add(box(0.1, 2.4, 0.1, pole, 1.5, 1.2, -0.55));
  stop.add(box(3.0, 1.6, 0.05, new THREE.MeshStandardMaterial({ color: 0xa8d0e8, transparent: true, opacity: 0.35, roughness: 0.1 }), 0, 1.4, -0.55));
  stop.add(box(2.4, 0.08, 0.55, mat(0x5d4037, 0.7), 0, 0.55, 0.15));
  stop.position.set(10.5, 0, 9.0);
  g.add(stop);

  void rand;
}

function buildTrees(g: THREE.Group, rand: () => number) {
  const trunk = mat(0x5d4037, 0.9);
  const leafA = mat(0x5d8a4a, 0.88);
  const leafB = mat(0x4a6b3c, 0.9);
  const pine = mat(0x3e6b4a, 0.9);

  const spots: [number, number, number][] = [];
  for (const [x, z] of [
    [-9, 4.2], [9, 4.2], [-11, 1], [11, 1], [-10, -4], [18, -10],
    [-14, 6], [14, 6], [-8, 20], [8, 20],
  ] as const) spots.push([x, z, 0]);

  for (let i = 0; i < 40; i++) {
    spots.push([
      -28 * S + (rand() - 0.5) * 14 * S,
      40 * S + (rand() - 0.5) * 10 * S,
      rand() > 0.5 ? 1 : 0,
    ]);
  }
  for (let i = 0; i < 24; i++) {
    spots.push([
      28 * S + (rand() - 0.5) * 12 * S,
      40 * S + (rand() - 0.5) * 8 * S,
      rand() > 0.5 ? 1 : 0,
    ]);
  }
  for (const x of [-24, -16, -8, 8, 16, 24, -40, 40, -56, 56]) {
    const sx = Math.abs(x) > 30 ? x * S / 3 : x;
    spots.push([sx, 20.5, 0]);
    spots.push([sx, 30.5 * S / 2, rand() > 0.5 ? 1 : 0]);
    spots.push([sx, 48 * S, 0]);
  }
  for (const z of [-8, 2, 22, 26, 38, 60, -30]) {
    const sz = Math.abs(z) > 20 ? z * S / 2.5 : z;
    spots.push([-31 * S / 2, sz, 0]);
    spots.push([31 * S / 2, sz, 0]);
    spots.push([-56 * S / 2, sz, 0]);
    spots.push([56 * S / 2, sz, 0]);
  }

  for (const [x, z, type] of spots) {
    // 1. NEVER place trees on or near road asphalt (strict safety margin of 3.4m)
    if (isPointOnRoad(x, z, 3.4)) continue;
    // 2. Keep the central restaurant shop, parking area, and farm pasture clear
    if (x > -18 && x < 22 && z > -25 && z < 20) continue;
    if (x > -140 && x < 20 && z > 8 && z < 90) continue;

    const t = new THREE.Group();
    if (type === 1) {
      t.add(cyl(0.09, 0.13, 1.2, trunk, 0, 0.6, 0, 8));
      for (let i = 0; i < 3; i++) {
        const c = new THREE.Mesh(coneGeo(0.55 - i * 0.12, 1.0, 10), pine);
        c.position.y = 1.15 + i * 0.55;
        c.castShadow = true;
        t.add(c);
      }
    } else {
      t.add(cyl(0.12, 0.16, 1.5, trunk, 0, 0.75, 0, 8));
      const canopy = new THREE.Mesh(sphereGeo(1.05, 12, 10), leafA);
      canopy.position.y = 2.15;
      canopy.castShadow = true;
      t.add(canopy);
      const c2 = new THREE.Mesh(sphereGeo(0.7, 10, 8), leafB);
      c2.position.set(0.45, 1.7, 0.2);
      c2.castShadow = true;
      t.add(c2);
      const c3 = new THREE.Mesh(sphereGeo(0.55, 10, 8), leafA);
      c3.position.set(-0.4, 1.85, -0.25);
      c3.castShadow = true;
      t.add(c3);
    }
    t.position.set(x, 0, z);
    g.add(t);
  }
}

/* ── Real GLTF car model (Three.js ferrari.glb) ──
   Loaded once; makeCar() clones it so all traffic/park/gas cars are the
   detailed model. The player car is the Porsche (see porsche.ts). */
let carTemplate: THREE.Object3D | null = null;
let carTemplateFar: THREE.Mesh | null = null;
// Target body length for detailed car models (50% larger than the ~2.6 base).
const CAR_MODEL_LEN = 3.9;

/** Ferrari şablonunu çizim çağrısı başına sıkıştırır: aynı materyali kullanan
 *  parçalar tek geometride birleşir, 39 parça 13 civarına iner. Ön tekerlekler
 *  dışarıda kalır — benzin istasyonundaki araçlarda tek tek döndürülüyorlar —
 *  ama onlar da kendi içlerinde katlanır. */
function condenseCar(src: THREE.Object3D): THREE.Group {
  const out = new THREE.Group();
  src.updateMatrixWorld(true);
  const toLocal = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const keep = new Set(["wheel_fl", "wheel_fr"]);
  const buckets = new Map<string, MergeBucket>();

  const visit = (o: THREE.Object3D) => {
    if (keep.has(o.name)) {
      // dönen parça: yerinde tut, şablonun yerel uzayına taşı
      const clone = o.clone(true);
      clone.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toLocal, o.matrixWorld));
      foldGroup(clone, new Set());
      out.add(clone);
      return;
    }
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material)) {
      const material = mesh.material as THREE.Material;
      let bucket = buckets.get(material.uuid);
      if (!bucket) {
        bucket = { material, cast: mesh.castShadow, receive: mesh.receiveShadow, geoms: [] };
        buckets.set(material.uuid, bucket);
      }
      bucket.geoms.push(
        mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld)),
      );
    }
    for (const child of o.children) visit(child);
  };
  for (const child of src.children) visit(child);

  // Birleşmiş meshlere materyalinin işaretlediği adı ver: gövde rengi ve far
  // parlaklığı çalışma zamanında bu adlarla aranıyor.
  const NAME_BY_MATERIAL: Record<string, string> = {
    Body_Color: "body",
    Projector_Glass: "lights",
    Turn_Signal_LED: "leds",
  };
  for (const bucket of buckets.values()) {
    const geometry = bucket.geoms.length === 1 ? bucket.geoms[0] : mergeGeometries(bucket.geoms, false);
    if (!geometry) continue;
    if (bucket.geoms.length > 1) for (const g of bucket.geoms) g.dispose();
    const mesh = new THREE.Mesh(geometry, bucket.material);
    mesh.name = NAME_BY_MATERIAL[bucket.material.name] ?? bucket.material.name;
    out.add(mesh);
  }
  return out;
}

/** Uzak kademe: bütün gövde tek geometri, tek materyal. Araç ekranda birkaç
 *  piksel kapladığı için parça ayrımının hiçbir karşılığı yok; buna karşılık
 *  araç başına tek çizim çağrısına iniyor. */
function condenseCarFar(src: THREE.Object3D): THREE.Mesh | null {
  src.updateMatrixWorld(true);
  const toLocal = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const geoms: THREE.BufferGeometry[] = [];
  let paint: THREE.Material | null = null;
  src.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const material = mesh.material as THREE.Material;
    if (material.name === "Body_Color") paint = material;
    geoms.push(
      mesh.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld)),
    );
  });
  if (!geoms.length) return null;
  const geometry = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
  if (!geometry) return null;
  if (geoms.length > 1) for (const g of geoms) g.dispose();
  const mesh = new THREE.Mesh(geometry, paint ?? new THREE.MeshStandardMaterial({ color: 0x9e9e9e, roughness: 0.4 }));
  mesh.name = "body";
  return mesh;
}

/** Şablonu sahnedeki ölçüye ve yönüne oturtur. */
function orientCarTemplate(src: THREE.Object3D) {
  // modeli ileri yönü (ön tekerlekler) +X'e bakacak şekilde çevir
  const fl = src.getObjectByName("wheel_fl");
  const fr = src.getObjectByName("wheel_fr");
  if (fl && fr) {
    const fx = (fl.position.x + fr.position.x) / 2;
    const fz = (fl.position.z + fr.position.z) / 2;
    src.rotation.y = Math.atan2(fz, fx);
  }
  src.updateMatrixWorld(true);
  const size = new THREE.Vector3();
  new THREE.Box3().setFromObject(src).getSize(size);
  const longest = Math.max(size.x, size.y, size.z) || 1;
  src.scale.setScalar(CAR_MODEL_LEN / longest);
  src.position.y -= new THREE.Box3().setFromObject(src).min.y; // yere otursun
  src.updateMatrixWorld(true);
}

// ── Farm horse GLTF models (replace the primitive makeHorseModel) ──
// Drop the 3 Sketchfab horse .glb files into public/models/horses/ named
// horse1.glb / horse2.glb / horse3.glb. If a file is missing the loader
// silently skips it and the primitive horse is used as a fallback.
let horseTemplates: THREE.Group[] = [];
const HORSE_FILES = [
  "/models/horses/horse1.glb",
  "/models/horses/horse2.glb",
  "/models/horses/horse3.glb",
];
// If a model faces a different forward axis, adjust its yaw (radians) here.
const HORSE_YAW = [0, 0, 0];
const HORSE_TARGET_LEN = 3.2;

export function loadHorseTemplates(): Promise<void> {
  return new Promise((resolve) => {
    const draco = new DRACOLoader();
    draco.setDecoderPath("/draco/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    let remaining = HORSE_FILES.length;
    let finished = false;
    const finish = () => {
      remaining -= 1;
      if (remaining <= 0 && !finished) {
        finished = true;
        resolve();
      }
    };
    HORSE_FILES.forEach((url, i) => {
      loader.load(
        url,
        (gltf) => {
          const src = gltf.scene;
          src.rotation.y = HORSE_YAW[i] || 0;
          src.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(src);
          const size = new THREE.Vector3();
          box.getSize(size);
          const horiz = Math.max(size.x, size.z) || 1;
          src.scale.setScalar(HORSE_TARGET_LEN / horiz);
          const box2 = new THREE.Box3().setFromObject(src);
          src.position.y -= box2.min.y; // sit on the ground
          horseTemplates.push(src);
          finish();
        },
        undefined,
        () => finish(), // missing/failed -> skip, fallback to primitive horse
      );
    });
  });
}

export function getHorseTemplates(): THREE.Group[] {
  return horseTemplates;
}

/** Modelin düz gri boyasını düzeltir: jant/göbek/fren -> gümüş metal,
 *  camlar -> koyu tonlu cam. Klonlar bu materyalleri paylaşır, bu yüzden
 *  düzeltme araç başına değil şablon üzerinde bir kez yapılır.
 *  (.glb dosyasının kendisine dokunulmuyor.) */
function repaintCarTemplate(src: THREE.Object3D) {
  src.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material || Array.isArray(mesh.material)) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (mat.name === "metal_gray") {
      mat.color.set(0xc9ccd1);
      mat.metalness = 0.85;
      mat.roughness = 0.35;
    } else if (mat.name === "Glass_Gray") {
      mat.color.set(0x0b0f16);
      mat.metalness = 0.2;
      mat.roughness = 0.06;
      mat.transparent = true;
      mat.opacity = 0.55;
    }
  });
}

function loadGLB(url: string): Promise<THREE.Object3D | null> {
  return new Promise((resolve) => {
    const draco = new DRACOLoader();
    draco.setDecoderPath("/draco/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    loader.load(
      url,
      (gltf) => resolve(gltf.scene),
      undefined,
      () => resolve(null), // yüklenemezse kutu araçlara düşülür
    );
  });
}

export async function loadCarTemplate(): Promise<void> {
  const [near, far] = await Promise.all([
    loadGLB("/models/ferrari.glb"),
    loadGLB("/models/ferrari_far.glb"),
  ]);
  if (near) {
    orientCarTemplate(near);
    repaintCarTemplate(near);
    carTemplate = condenseCar(near);
  }
  if (far) {
    orientCarTemplate(far);
    repaintCarTemplate(far);
    carTemplateFar = condenseCarFar(far);
  }
}

export function getCarTemplate(): THREE.Object3D | null {
  return carTemplate;
}

// Gövde boyası renk başına tek materyaldir: aynı renkteki araçlar aynı
// materyali paylaşır, böylece 20 renklik paletten en fazla 20 materyal çıkar.
const BODY_MAT_CACHE = new Map<number, THREE.MeshStandardMaterial>();
function bodyMaterial(base: THREE.MeshStandardMaterial, color: number): THREE.MeshStandardMaterial {
  let m = BODY_MAT_CACHE.get(color);
  if (!m) {
    m = base.clone();
    m.color.set(color);
    BODY_MAT_CACHE.set(color, m);
  }
  return m;
}

/* ── Araç mesafe kademeleri ──
   Trafikteki 30 aracın hepsi tam ayrıntıyla çizildiğinde tek başına 1170 çizim
   çağrısı ediyordu. Oysa çoğu her an ekranın uzağında, birkaç piksellik bir
   leke halinde. Üç kademe var:

     0–48 birim   tam model (birleştirilmiş, ~13 çizim)
     48–150       tek geometri, tek materyal (1 çizim)
     150+         hiç çizilmiyor — sis zaten o mesafede aracı yutuyor

   Kademeyi three.js kameraya göre kendisi seçiyor. */
const CAR_LOD_NEAR = 48;
const CAR_LOD_FAR = 150;

function makeCarGLTF(color: number): THREE.Group {
  const g = new THREE.Group();
  const lod = new THREE.LOD();

  // clone(true) geometriyi ve materyalleri paylaşır. Araca özel olması gereken
  // yalnızca ikisi var: gövde boyası (renk) ve far (tek tek yakılıp söndürülür).
  // Kalan materyaller şablondan paylaşılıyor; yoksa 30 araç 510 ayrı materyal
  // üretiyordu ve hiçbiri batch edilemiyordu.
  const near = (carTemplate as THREE.Object3D).clone(true);
  const body = near.getObjectByName("body") as THREE.Mesh | undefined;
  if (body) {
    const bm = body.material as THREE.MeshStandardMaterial;
    if (bm && bm.color) body.material = bodyMaterial(bm, color);
  }
  lod.addLevel(near, 0);

  if (carTemplateFar) {
    const far = carTemplateFar.clone();
    const fm = far.material as THREE.MeshStandardMaterial;
    if (fm && fm.color) far.material = bodyMaterial(fm, color);
    lod.addLevel(far, CAR_LOD_NEAR);
  }
  lod.addLevel(new THREE.Object3D(), CAR_LOD_FAR); // uzak: boş seviye = çizilmez

  g.add(lod);

  const fw: THREE.Object3D[] = [];
  const fl = near.getObjectByName("wheel_fl");
  const fr = near.getObjectByName("wheel_fr");
  if (fl) fw.push(fl);
  if (fr) fw.push(fr);
  g.userData.frontWheels = fw;

  // night-mode headlights use the model's own light material (no extra meshes).
  // Bu tek materyal araç başına klonlanır: farlar tek tek yakılıp söndürülüyor
  // (park eden araç farını kapatır), paylaşılsa hepsi birlikte yanardı.
  const head = near.getObjectByName("lights") || near.getObjectByName("leds");
  const hm = head && ((head as THREE.Mesh).material as THREE.MeshStandardMaterial);
  if (head && hm && (hm as any).isMeshStandardMaterial) {
    const own = hm.clone();
    (head as THREE.Mesh).material = own;
    g.userData.hlMat = own;
  } else {
    g.userData.hlMat = undefined;
  }
  g.userData.isGLTF = true;
  return g;
}

export function makeCar(color: number, kind = 0): THREE.Group {
  if (carTemplate) return makeCarGLTF(color);
  return makeCarBox(color, kind);
}

function makeCarBox(color: number, kind = 0): THREE.Group {
  const g = new THREE.Group();
  let col = color;

  // Let's declare the standard materials
  const bodyM = mat(col, 0.22, 0.65); // High-gloss automotive paint
  const darkClad = mat(0x0f172a, 0.85); // Carbon fiber / matte black cladding
  const chromeM = mat(0xf1f5f9, 0.15, 0.95); // Polished chrome
  const glassM = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.05,
    metalness: 0.9,
    transparent: true,
    opacity: 0.8,
  });
  const tireM = mat(0x020617, 0.95); // Rubber tire
  const rimM = mat(0x94a3b8, 0.25, 0.85); // Rim alloy
  const caliperM = mat(0xef4444, 0.4, 0.6); // Red brake calipers
  const hlMat = mat(0xf8fafc, 0.1); // Bright headlights
  hlMat.emissive = new THREE.Color(0x38bdf8);
  hlMat.emissiveIntensity = 0.95;
  const tlMat = mat(0xef4444, 0.2); // Taillights
  tlMat.emissive = new THREE.Color(0xd97706);
  tlMat.emissiveIntensity = 0.9;

  // Wheel configuration defaults
  let frontR = 0.28, frontW = 0.18;
  let rearR = 0.28, rearW = 0.18;
  let wheelOffsetZ = 0.02;
  let carL = 2.5, carW = 1.2;
  let hasUnderglow = false;
  let underglowColor = 0x22d3ee; // cyan

  // Build specific geometry depending on the kind
  if (kind === 0) {
    // 🏎️ FORMULA 7 (Need For Madness F1 open-wheeler)
    carL = 2.8; carW = 1.1;
    frontR = 0.24; frontW = 0.16;
    rearR = 0.36; rearW = 0.32; // Giant wide rear tires
    wheelOffsetZ = 0.12;

    // Body: Ultra low narrow tube chassis
    g.add(box(1.7, 0.24, 0.46, bodyM, 0.3, 0.25, 0, true, true));
    // Narrow pointed nose cone
    g.add(box(0.9, 0.15, 0.32, bodyM, 1.2, 0.2, 0, true, true));
    // Tiny jet cockpit pod
    g.add(box(0.48, 0.4, 0.42, glassM, -0.4, 0.52, 0, true, false));
    // Side pod intakes
    g.add(box(1.0, 0.26, 0.28, bodyM, 0.1, 0.25, 0.34, true, true));
    g.add(box(1.0, 0.26, 0.28, bodyM, 0.1, 0.25, -0.34, true, true));
    // F1 Front Wing (Low and wide)
    g.add(box(0.18, 0.08, 1.35, darkClad, 1.5, 0.18, 0, true, false));
    // F1 Rear Wing (Extremely high and wide)
    g.add(box(0.24, 0.06, 1.45, bodyM, -1.2, 0.85, 0, true, false));
    g.add(box(0.04, 0.65, 0.38, darkClad, -1.2, 0.5, 0.4, true, false));
    g.add(box(0.04, 0.65, 0.38, darkClad, -1.2, 0.5, -0.4, true, false));

  } else if (kind === 1) {
    // 🏁 LEADFOOT (NFM Rally Racer with roof wing & quad spotlights)
    carL = 2.4; carW = 1.15;
    frontR = 0.32; frontW = 0.22; // High traction fat mud tires
    rearR = 0.32; rearW = 0.22;
    wheelOffsetZ = 0.04;

    // Body: Compact curved body
    g.add(box(carL * 0.95, 0.52, carW * 0.94, bodyM, 0, 0.44, 0, true, true));
    g.add(box(1.25, 0.48, carW * 0.86, glassM, -0.1, 0.92, 0, true, false));
    // A/B/C pillar overlays
    g.add(box(0.06, 0.45, 0.04, darkClad, 0.45, 0.92, carW * 0.43));
    g.add(box(0.06, 0.45, 0.04, darkClad, 0.45, 0.92, -carW * 0.43));
    g.add(box(0.06, 0.45, 0.04, darkClad, -0.65, 0.92, carW * 0.43));
    g.add(box(0.06, 0.45, 0.04, darkClad, -0.65, 0.92, -carW * 0.43));

    // Massive overhead roof wing
    g.add(box(0.85, 0.05, 1.4, darkClad, -0.4, 1.22, 0, true, false));
    g.add(box(0.08, 0.3, 0.08, darkClad, -0.4, 1.08, 0.38));
    g.add(box(0.08, 0.3, 0.08, darkClad, -0.4, 1.08, -0.38));

    // Rally front metal bullbar
    g.add(box(0.12, 0.38, 0.75, chromeM, carL / 2 + 0.02, 0.38, 0, true, false));
    // 4 Spotlights on hood / bullbar
    for (let i = 0; i < 4; i++) {
      const spZ = -0.36 + i * 0.24;
      g.add(cyl(0.1, 0.1, 0.06, hlMat, carL / 2 + 0.06, 0.52, spZ, 8));
    }

  } else if (kind === 2) {
    // ⚙️ MIGHTY EIGHT (Need For Madness Classic Hotrod)
    carL = 2.65; carW = 1.15;
    frontR = 0.26; frontW = 0.16;
    rearR = 0.34; rearW = 0.26; // stagger wheels
    wheelOffsetZ = 0.08;

    // Body: vintage chassis
    g.add(box(1.5, 0.42, 0.72, bodyM, 0.4, 0.38, 0, true, true));
    // Exposed chrome engine block
    g.add(box(0.55, 0.38, 0.48, chromeM, 0.3, 0.65, 0, true, false));
    // Dual blower scoops
    g.add(cyl(0.08, 0.06, 0.14, darkClad, 0.2, 0.85, 0.08, 8));
    g.add(cyl(0.08, 0.06, 0.14, darkClad, 0.2, 0.85, -0.08, 8));
    // Rounded high passenger cabin (retro)
    g.add(box(0.85, 0.58, 0.8, bodyM, -0.7, 0.72, 0, true, true));
    g.add(box(0.72, 0.46, 0.74, glassM, -0.7, 0.74, 0, false, false));

    // Exposed long side exhausts (4 chrome pipes per side)
    for (let i = 0; i < 4; i++) {
      const pipeX = 0.1 + i * 0.16;
      g.add(cyl(0.04, 0.04, 0.52, chromeM, pipeX, 0.24, 0.44, 6));
      g.add(cyl(0.04, 0.04, 0.52, chromeM, pipeX, 0.24, -0.44, 6));
    }

  } else if (kind === 3) {
    // 👑 EL KING (Monster Truck / Lifted Muscle Pickup)
    carL = 2.9; carW = 1.35;
    frontR = 0.46; frontW = 0.34; // GIGANTIC wheels
    rearR = 0.46; rearW = 0.34;
    wheelOffsetZ = 0.08;

    // Lifted body frame
    g.add(box(carL, 0.56, carW * 0.94, bodyM, 0, 0.75, 0, true, true));
    g.add(box(1.15, 0.52, carW * 0.88, glassM, -0.2, 1.25, 0, true, false));
    // Giant supercharger scoop on hood
    g.add(box(0.48, 0.32, 0.38, chromeM, 0.6, 1.15, 0, true, false));
    // Red butterfly flaps
    g.add(cyl(0.08, 0.08, 0.08, caliperM, 0.82, 1.15, 0.09, 8));
    g.add(cyl(0.08, 0.08, 0.08, caliperM, 0.82, 1.15, -0.09, 8));

    // Cargo Bed back walls
    g.add(box(1.1, 0.36, 0.08, bodyM, -0.85, 0.95, carW * 0.46));
    g.add(box(1.1, 0.36, 0.08, bodyM, -0.85, 0.95, -carW * 0.46));
    g.add(box(0.08, 0.36, carW * 0.92, bodyM, -1.4, 0.95, 0));

  } else if (kind === 4) {
    // 🛡️ NUKE (Heavy Armored APC / Tactical Van)
    carL = 3.2; carW = 1.4;
    frontR = 0.34; frontW = 0.24;
    rearR = 0.34; rearW = 0.42; // Dual tires width representation
    wheelOffsetZ = 0.06;

    // Heavy boxy plates body
    g.add(box(carL * 0.96, 0.75, carW * 0.94, bodyM, 0, 0.52, 0, true, true));
    // Armored glass windows
    g.add(box(0.5, 0.45, carW * 0.88, glassM, 0.8, 0.9, 0, true, false));
    g.add(box(0.9, 0.45, carW * 0.88, glassM, -0.3, 0.9, 0, true, false));

    // Heavy steel bumper and crash bar
    g.add(box(0.18, 0.55, carW * 0.98, darkClad, carL / 2 + 0.02, 0.38, 0, true, false));
    // Hazard orange beacons on roof
    g.add(cyl(0.12, 0.12, 0.15, mat(0xffa000, 0.1), -0.8, 1.35, 0.3, 8));
    g.add(cyl(0.12, 0.12, 0.15, mat(0xffa000, 0.1), -0.8, 1.35, -0.3, 8));

  } else if (kind === 5) {
    // 🚀 RADICAL ONE (Single Jet Engine car)
    carL = 3.0; carW = 1.25;
    frontR = 0.26; frontW = 0.18;
    rearR = 0.32; rearW = 0.24;
    wheelOffsetZ = 0.06;
    hasUnderglow = true;
    underglowColor = 0xff5500; // red orange underglow

    // Sleek needle body
    g.add(box(carL * 0.94, 0.34, carW * 0.72, bodyM, 0, 0.32, 0, true, true));
    // Fighter canopy
    g.add(box(1.0, 0.44, 0.52, glassM, -0.1, 0.65, 0, true, false));
    // Front stabilizer wings
    g.add(box(0.2, 0.04, 1.3, bodyM, 0.8, 0.24, 0, true, false));

    // Devasa Jet Thruster at rear
    const thruster = cyl(0.34, 0.28, 0.75, chromeM, -1.15, 0.38, 0, 10);
    thruster.rotation.z = Math.PI / 2;
    g.add(thruster);
    // Jet exhaust flame (Glowing orange cone)
    const flameMat = mat(0xff3d00, 0.1);
    flameMat.emissive = new THREE.Color(0xff6600);
    flameMat.emissiveIntensity = 2.0;
    const flame = cyl(0.22, 0.02, 0.45, flameMat, -1.65, 0.38, 0, 8);
    flame.rotation.z = Math.PI / 2;
    g.add(flame);

  } else if (kind === 6) {
    // 🌀 DRIFTER X (Exotic Wedge with Rocket Boosters)
    carL = 2.65; carW = 1.32;
    frontR = 0.28; frontW = 0.22;
    rearR = 0.3; rearW = 0.26;
    wheelOffsetZ = 0.05;
    hasUnderglow = true;
    underglowColor = 0xc084fc; // purple underglow

    // Wedge chassis
    g.add(box(carL, 0.32, carW * 0.92, bodyM, 0, 0.28, 0, true, true));
    g.add(box(1.2, 0.42, carW * 0.82, glassM, -0.1, 0.62, 0, true, false));
    // Side aerodynamics scoops
    g.add(box(0.6, 0.24, 0.16, darkClad, -0.4, 0.34, carW * 0.45));
    g.add(box(0.6, 0.24, 0.16, darkClad, -0.4, 0.34, -carW * 0.45));

    // GT Wing
    g.add(box(0.2, 0.04, carW * 0.98, darkClad, -1.15, 0.8, 0, true, false));
    g.add(box(0.04, 0.46, 0.04, darkClad, -1.15, 0.55, 0.4));
    g.add(box(0.04, 0.46, 0.04, darkClad, -1.15, 0.55, -0.4));

    // Rocket booster pipes at the tail
    g.add(cyl(0.07, 0.07, 0.18, chromeM, -carL / 2 - 0.08, 0.28, 0.16, 8));
    g.add(cyl(0.07, 0.07, 0.18, chromeM, -carL / 2 - 0.08, 0.28, -0.16, 8));

  } else if (kind === 7) {
    // 🚖 HYBRID CITY CAB (Retro style checker taxi)
    carL = 2.5; carW = 1.2;
    frontR = 0.29; frontW = 0.18;
    rearR = 0.29; rearW = 0.18;
    col = 0xf5b041;

    g.add(box(carL * 0.98, 0.46, carW * 0.92, bodyM, 0, 0.38, 0, true, true));
    g.add(box(1.35, 0.52, carW * 0.86, glassM, 0, 0.84, 0, true, false));
    // Checker strip
    for (let i = 0; i < 7; i++) {
      const cx = -0.9 + i * 0.3;
      const chkM = mat(i % 2 === 0 ? 0x111111 : 0xffffff, 0.8);
      g.add(box(0.15, 0.06, 0.015, chkM, cx, 0.42, carW * 0.47, false, false));
      g.add(box(0.15, 0.06, 0.015, chkM, cx, 0.42, -carW * 0.47, false, false));
    }
    // Taxi roof sign
    const signBox = new THREE.Group();
    signBox.position.set(0, 1.2, 0);
    const taxiLight = mat(0xfacc15, 0.2);
    taxiLight.emissive = new THREE.Color(0xeab308);
    taxiLight.emissiveIntensity = 0.9;
    signBox.add(box(0.26, 0.15, 0.55, taxiLight, 0, 0, 0, false, false));
    g.add(signBox);

  } else if (kind === 8) {
    // 🚓 POLICE INTERCEPTOR (Futurist interceptor with wings)
    carL = 2.7; carW = 1.25;
    frontR = 0.3; frontW = 0.2;
    rearR = 0.3; rearW = 0.2;
    col = 0x111827; // dark metallic blue-black

    g.add(box(carL * 0.98, 0.48, carW * 0.92, bodyM, 0, 0.38, 0, true, true));
    g.add(box(1.4, 0.54, carW * 0.86, glassM, 0, 0.88, 0, true, false));

    // White door panel styling
    g.add(box(1.1, 0.38, 0.02, mat(0xf8fafc, 0.4), 0, 0.38, carW * 0.47, false, false));
    g.add(box(1.1, 0.38, 0.02, mat(0xf8fafc, 0.4), 0, 0.38, -carW * 0.47, false, false));

    // Police bullbar
    g.add(box(0.14, 0.48, 0.78, darkClad, carL / 2 + 0.02, 0.32, 0, true, false));

    // Siren lightbar on roof
    const bar = new THREE.Group();
    bar.position.set(0, 1.25, 0);
    bar.add(box(0.2, 0.05, 0.75, darkClad, 0, 0, 0, false, false));
    const redStrobe = mat(0xef4444, 0.3);
    redStrobe.emissive = new THREE.Color(0xef4444);
    redStrobe.emissiveIntensity = 1.0;
    const blueStrobe = mat(0x3b82f6, 0.3);
    blueStrobe.emissive = new THREE.Color(0x3b82f6);
    blueStrobe.emissiveIntensity = 1.0;
    bar.add(box(0.18, 0.08, 0.32, redStrobe, 0, 0.06, 0.2, false, false));
    bar.add(box(0.18, 0.08, 0.32, blueStrobe, 0, 0.06, -0.2, false, false));
    g.add(bar);

  } else if (kind === 9) {
    // 📐 CYBER EV TRUCK (Need For Madness Cyber-angular wedge)
    carL = 3.05; carW = 1.34;
    frontR = 0.33; frontW = 0.22;
    rearR = 0.33; rearW = 0.22;
    col = 0x94a3b8; // steel silver

    // Sharp wedge chassis
    const cyberRoof = box(2.0, 0.58, carW * 0.9, bodyM, -0.1, 0.95, 0);
    cyberRoof.rotation.z = -0.06;
    g.add(cyberRoof);
    g.add(box(carL, 0.6, carW * 0.92, bodyM, 0, 0.42, 0, true, true));
    g.add(box(1.8, 0.5, carW * 0.86, glassM, -0.1, 0.98, 0, false, false));

    // Full horizontal LED Far stripe (front & rear)
    g.add(box(0.04, 0.06, carW * 0.9, hlMat, carL / 2 + 0.03, 0.62, 0, false, false));
    g.add(box(0.04, 0.06, carW * 0.9, tlMat, -carL / 2 - 0.03, 0.62, 0, false, false));

  } else {
    // 🏆 HYPERCAR FORMULA GT (Formula LeMans hybrid)
    carL = 2.8; carW = 1.35;
    frontR = 0.28; frontW = 0.24;
    rearR = 0.32; rearW = 0.3;
    wheelOffsetZ = 0.05;
    hasUnderglow = true;
    underglowColor = 0xa855f7; // purple underglow

    // Aero body shell
    g.add(box(carL * 0.98, 0.3, carW * 0.92, bodyM, 0, 0.26, 0, true, true));
    g.add(box(1.3, 0.42, carW * 0.8, glassM, -0.1, 0.56, 0, true, false));

    // Central longitudinal Shark Fin
    g.add(box(0.8, 0.34, 0.04, darkClad, -0.7, 0.72, 0));

    // Huge dual level high rear wing
    g.add(box(0.24, 0.04, carW * 1.05, bodyM, -1.2, 0.82, 0, true, false));
    g.add(box(0.06, 0.45, 0.06, darkClad, -1.2, 0.55, 0.45));
    g.add(box(0.06, 0.45, 0.06, darkClad, -1.2, 0.55, -0.45));
  }

  // ── UNDERGLOW GLOW MESH ──
  if (hasUnderglow) {
    const glowMat = mat(underglowColor, 0.1);
    glowMat.emissive = new THREE.Color(underglowColor);
    glowMat.emissiveIntensity = 1.3;
    g.add(box(carL * 0.75, 0.02, carW * 0.85, glowMat, 0, 0.05, 0, false, false));
  }

  // ── STANDARD OR CUSTOM EXHAUSTS, MIRRORS, FAR LIGHTS ──
  if (kind !== 0) {
    // Projector Headlights
    g.add(box(0.08, 0.12, 0.26, hlMat, carL / 2 + 0.02, 0.38, carW * 0.36, false, false));
    g.add(box(0.08, 0.12, 0.26, hlMat, carL / 2 + 0.02, 0.38, -carW * 0.36, false, false));

    // Taillights
    g.add(box(0.06, 0.1, 0.28, tlMat, -carL / 2 - 0.02, 0.4, carW * 0.36, false, false));
    g.add(box(0.06, 0.1, 0.28, tlMat, -carL / 2 - 0.02, 0.4, -carW * 0.36, false, false));

    // Side mirrors with amber lights
    const mirrorMat = darkClad;
    const amberMat = mat(0xf59e0b, 0.3);
    amberMat.emissive = new THREE.Color(0xf59e0b);
    amberMat.emissiveIntensity = 0.6;
    for (const sz of [carW / 2 + 0.08, -carW / 2 - 0.08]) {
      const mir = new THREE.Group();
      mir.position.set(0.35, 0.68, sz);
      mir.add(box(0.14, 0.09, 0.1, mirrorMat, 0, 0, 0, false, false));
      mir.add(box(0.06, 0.04, 0.02, amberMat, 0.02, 0, sz > 0 ? 0.05 : -0.05, false, false));
      g.add(mir);
    }
  }

  // ── High-Fidelity Alloy Wheels & Brake Calipers ──
  const wx = carL / 2 - 0.44;
  const wz = carW / 2 + wheelOffsetZ;

  const allWheels: THREE.Group[] = [];
  const frontWheels: THREE.Group[] = [];

  for (const [sx, sz] of [[wx, wz], [wx, -wz], [-wx, wz], [-wx, -wz]] as const) {
    const wheelGroup = new THREE.Group();
    const isFront = (sx === wx);
    const wR = isFront ? frontR : rearR;
    const wW = isFront ? frontW : rearW;
    const yPos = wR; // wheel touches the ground

    wheelGroup.position.set(sx, yPos, sz);
    wheelGroup.userData.isFront = isFront;

    // Dark rubber tire
    const tire = cyl(wR, wR, wW, tireM, 0, 0, 0, 18);
    tire.rotation.x = Math.PI / 2;
    wheelGroup.add(tire);
    wheelGroup.userData.tireMesh = tire;

    // Alloy Rim
    const rim = cyl(wR * 0.68, wR * 0.68, wW + 0.01, rimM, 0, 0, 0, 14);
    rim.rotation.x = Math.PI / 2;
    wheelGroup.add(rim);

    // 5-Spoke Star Geometry
    for (let sp = 0; sp < 5; sp++) {
      const spoke = new THREE.Mesh(boxGeo(wR * 0.65, 0.04, wW + 0.02), rimM);
      spoke.rotation.y = (sp * Math.PI * 2) / 5;
      wheelGroup.add(spoke);
    }

    // Red Brake Disc & Caliper inside rim
    const disc = cyl(wR * 0.52, wR * 0.52, wW * 0.5, mat(0x64748b, 0.3, 0.8), 0, 0, 0, 10);
    disc.rotation.x = Math.PI / 2;
    wheelGroup.add(disc);
    const caliper = new THREE.Mesh(boxGeo(0.1, 0.08, wW + 0.015), caliperM);
    caliper.position.set(0.06, 0.06, 0);
    wheelGroup.add(caliper);

    allWheels.push(wheelGroup);
    if (isFront) frontWheels.push(wheelGroup);

    g.add(wheelGroup);
  }

  g.userData.wheels = allWheels;
  g.userData.frontWheels = frontWheels;
  return g;
}

// turn a car's headlights (emissive lamps) on/off
export function setHeadlights(car: THREE.Object3D, on: boolean) {
  const ud = car.userData as { hlMat?: THREE.MeshStandardMaterial; tlMat?: THREE.MeshStandardMaterial };
  if (ud.hlMat) ud.hlMat.emissiveIntensity = on ? 0.95 : 0.0;
  if (ud.tlMat) ud.tlMat.emissiveIntensity = on ? 0.85 : 0.2;
}

// Global City Night Mode controller
export function setCityNightMode(anim: CityAnim, isNight: boolean) {
  // 1. All vehicles turn on headlights & taillights at night
  for (const c of anim.cars) {
    setHeadlights(c.root, isNight);
  }
  for (const p of anim.parkers) {
    setHeadlights(p.root, isNight);
  }
  if (anim.bus) {
    setHeadlights(anim.bus.root, isNight);
  }

  // 2. Traverse city group for streetlamps, building windows, and area lights
  if (anim.parentGroup) {
    anim.parentGroup.traverse((obj) => {
      // Tagged streetlamp PointLights: ON at night, OFF in day
      if (obj instanceof THREE.PointLight && obj.userData.isStreetLamp) {
        obj.visible = isNight;
        return;
      }
      // Tagged ground light pools: visible at night, hidden in day
      if (obj instanceof THREE.Mesh && obj.userData.isStreetLampPool) {
        obj.visible = isNight;
        return;
      }
      // Building window emissive glow
      if (obj instanceof THREE.Mesh) {
        const m = obj.material;
        if (m instanceof THREE.MeshStandardMaterial && m.emissive) {
          // Streetlamp bulb emissive (warm yellow emitters)
          if (m.emissive.r > 0.85 && m.emissive.g > 0.75 && m.emissive.b < 0.6) {
            m.emissiveIntensity = isNight ? 1.2 : 0.25;
          }
          // Building warm window glow
          else if (m.emissive.r > 0.3 || m.emissive.g > 0.3) {
            m.emissiveIntensity = isNight ? 1.15 : 0.3;
          }
        }
      }
    });
  }
}

function makeBus(): THREE.Group {
  const g = new THREE.Group();
  const bodyM = mat(0x1565c0, 0.7);
  const winM = new THREE.MeshStandardMaterial({
    color: 0xbfe3f2,
    metalness: 0.2,
    roughness: 0.1,
    transparent: true,
    opacity: 0.6,
  });
  const wheelM = mat(0x111111, 0.9);

  // body (length along x = 5, width along z = 2.2)
  g.add(box(5.0, 1.7, 2.2, bodyM, 0, 0, 0));
  // window strip
  g.add(box(4.7, 0.55, 2.25, winM, 0, 1.75, 0, false, false));
  // roof
  g.add(box(5.0, 0.16, 2.2, mat(0xeceff1, 0.8), 0, 2.2, 0));
  // door on the south (-z) face
  g.add(box(1.5, 1.5, 0.08, mat(0x90caf9, 0.6), 0, 1.15, -1.12));
  // headlights (front = +x)
  const hl = mat(0xfff8e1, 0.3);
  hl.emissive = new THREE.Color(0xffe082);
  hl.emissiveIntensity = 0.4;
  g.add(box(0.08, 0.16, 0.4, hl, 2.5, 0.8, 0.7, false, false));
  g.add(box(0.08, 0.16, 0.4, hl, 2.5, 0.8, -0.7, false, false));
  // taillights (-x)
  const tl = mat(0xc62828, 0.4);
  tl.emissive = new THREE.Color(0xff1744);
  tl.emissiveIntensity = 0.35;
  g.add(box(0.06, 0.16, 0.4, tl, -2.5, 0.8, 0.7, false, false));
  g.add(box(0.06, 0.16, 0.4, tl, -2.5, 0.8, -0.7, false, false));
  // wheels (axle along z)
  for (const wx of [-1.6, 1.6]) {
    for (const wz of [-0.95, 0.95]) {
      const wh = cyl(0.36, 0.36, 0.25, wheelM, wx, 0.36, wz, 14);
      wh.rotation.x = Math.PI / 2;
      g.add(wh);
    }
  }

  // headlight beams (subtle volumetric glow)
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff2c0,
    transparent: true,
    opacity: 0.09,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (const sz of [0.7, -0.7]) {
    const beam = new THREE.Mesh(coneGeo(0.8, 4.5, 14, 1, true), beamMat);
    beam.rotation.z = Math.PI / 2;
    beam.position.set(4.7, 0.8, sz);
    g.add(beam);
  }

  return g;
}

function placeBus(g: THREE.Group, anim: CityAnim, rand: () => number) {
  const bus = makeBus();
  const lane = 15.6; // right lane on EW road z=14 (going East +X)
  const stopX = 10.5; // matches the bus stop sign
  bus.position.set(-120, 0, lane);
  g.add(bus);
  anim.vehicles.push(bus);
  anim.bus = {
    root: bus,
    axis: "x",
    dir: 1,
    lane,
    along: -120,
    min: -120,
    max: 120,
    speed: 8,
    stopX,
    state: "drive",
    dwell: 5,
    timer: 0,
    cool: false,
  };

  // passengers waiting at the stop
  anim.busPeds = [];
  for (let i = 0; i < 3; i++) {
    const ped = makePedestrian(i + 1, rand);
    const hx = stopX + (i - 1) * 1.1;
    const hz = 8.6;
    ped.position.set(hx, 0, hz);
    g.add(ped);
    anim.busPeds.push({
      root: ped,
      kind: "waiter",
      state: "wait",
      target: new THREE.Vector3(hx, 0, hz),
      home: new THREE.Vector3(hx, 0, hz),
      gait: rand() * 6,
      speed: 1.0 + rand() * 0.4,
    });
  }
}

function busGroup(anim: CityAnim): THREE.Group | null {
  if (anim.bus) return anim.bus.root.parent as THREE.Group;
  if (anim.busPeds[0]) return anim.busPeds[0].root.parent as THREE.Group;
  return null;
}

function triggerBusStop(anim: CityAnim) {
  const b = anim.bus!;
  const door = new THREE.Vector3(b.stopX, 0, b.lane - 1.2);
  for (const pe of anim.busPeds) {
    if (pe.kind === "waiter" && pe.state === "wait") {
      pe.state = "board";
      pe.target.copy(door);
      pe.root.visible = true;
    }
  }
  const grp = busGroup(anim);
  const n = 1 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    const ped = makePedestrian(200 + i, Math.random);
    ped.position.copy(door);
    grp?.add(ped);
    anim.busPeds.push({
      root: ped,
      kind: "alight",
      state: "alight",
      target: new THREE.Vector3(b.stopX + (Math.random() - 0.5) * 2.5, 0, 7),
      home: door.clone(),
      gait: Math.random() * 6,
      speed: 1.0 + Math.random() * 0.4,
    });
  }
}

function endBusStop(anim: CityAnim) {
  for (const pe of anim.busPeds) {
    if (pe.kind === "waiter") {
      pe.state = "wait";
      pe.root.visible = true;
      pe.root.position.copy(pe.home);
      pe.target.copy(pe.home);
    }
  }
}



function placeTraffic(g: THREE.Group, anim: CityAnim, rand: () => number) {
  // NS Main Road (x = -14)
  for (let i = 0; i < 9; i++) {
    const car = makeCar(CAR[Math.floor(rand() * CAR.length)], Math.floor(rand() * 11));
    const dir = i % 2 === 0 ? 1 : -1;
    const laneX = getRightLaneOffset("z", -14, dir);
    const z = -30 * S + i * 18 * S * 0.45 + rand() * 4;
    car.position.set(laneX, 0, z);
    car.rotation.y = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    g.add(car);
    anim.vehicles.push(car);
    anim.cars.push({
      root: car,
      speed: 6 + rand() * 5,
      axis: "z",
      dir,
      min: -48 * S,
      max: 70 * S,
      canTurn: i % 3 !== 1,
      turnCd: 0,
      blend: 0,
      blendFrom: 0,
      blendTo: 0,
    });
  }
  // EW Main Road (z = 14)
  for (let i = 0; i < 8; i++) {
    const car = makeCar(CAR[Math.floor(rand() * CAR.length)], Math.floor(rand() * 11));
    const dir = i % 2 === 0 ? 1 : -1;
    const laneZ = getRightLaneOffset("x", 14, dir);
    const x = -35 * S + i * 18 * S * 0.4 + rand() * 3;
    car.position.set(x, 0, laneZ);
    car.rotation.y = dir > 0 ? 0 : Math.PI;
    g.add(car);
    anim.vehicles.push(car);
    anim.cars.push({
      root: car,
      speed: 6.5 + rand() * 4,
      axis: "x",
      dir,
      min: -50 * S,
      max: 50 * S,
      canTurn: i % 3 !== 1,
      turnCd: 0,
      blend: 0,
      blendFrom: 0,
      blendTo: 0,
    });
  }
  // Outer NS Roads (x = -28*S and x = 28*S)
  for (let i = 0; i < 6; i++) {
    const car = makeCar(CAR[Math.floor(rand() * CAR.length)], Math.floor(rand() * 11));
    const z = -20 * S + i * 16 * S * 0.5;
    const roadX = (i % 2 === 0 ? -28 : 28) * S;
    const dir = i % 2 === 0 ? 1 : -1;
    const laneX = getRightLaneOffset("z", roadX, dir);
    car.position.set(laneX, 0, z);
    car.rotation.y = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    g.add(car);
    anim.vehicles.push(car);
    anim.cars.push({
      root: car,
      speed: 5 + rand() * 3.5,
      axis: "z",
      dir,
      min: -40 * S,
      max: 55 * S,
      canTurn: i % 3 !== 1,
      turnCd: 0,
      blend: 0,
      blendFrom: 0,
      blendTo: 0,
    });
  }
}



function buildParkingLot(g: THREE.Group, anim: CityAnim) {
  return; // Ada 1 (A11) park alanı kaldırıldı
  // ── High-Quality Expanded Parking Lot (Side + Rear of Shop) ──
  const asphalt = mat(0x272b30, 0.95);
  const lineMat = mat(0xffffff, 0.6);
  lineMat.emissive = new THREE.Color(0x333333);
  lineMat.emissiveIntensity = 0.08;
  const yellowLine = mat(0xffcc00, 0.6);
  const blueBay = mat(0x1976d2, 0.85);
  const curbMat = mat(0x8c9298, 0.85);
  const bumperMat = mat(0xd0d5dc, 0.8);
  const poleMat = mat(0x3a3f45, 0.8);
  const lightLamp = mat(0xfff8e7, 0.2);
  lightLamp.emissive = new THREE.Color(0xffe8aa);
  lightLamp.emissiveIntensity = 0.8;

  // 1. Asphalt Ground Plaza (L-Shape: Side Wing + Back Wing)
  // Side wing (East of shop): X from 7.5 to 19.5 (W=12), Z from 4.5 to -7.5 (D=12)
  g.add(planeY(12, 12, asphalt, 13.5, 0.012, -1.5));
  // Back wing (Behind shop): X from -8.0 to 19.5 (W=27.5), Z from -7.5 to -21.5 (D=14)
  g.add(planeY(27.5, 14, asphalt, 5.75, 0.012, -14.5));

  // 2. Concrete Border Curbs along outer perimeters
  // East outer curb
  g.add(box(0.25, 0.14, 26, curbMat, 19.5, 0.07, -8.5));
  anim.colliders.push({ id: "curb_lot_e", minX: 19.3, maxX: 19.7, minZ: -21.5, maxZ: 4.5 });
  // North outer curb (behind shop)
  g.add(box(27.8, 0.14, 0.25, curbMat, 5.75, 0.07, -21.5));
  anim.colliders.push({ id: "curb_lot_n", minX: -8.0, maxX: 19.5, minZ: -21.7, maxZ: -21.3 });
  // West outer curb (north section behind shop)
  g.add(box(0.25, 0.14, 14.2, curbMat, -8.0, 0.07, -14.5));
  anim.colliders.push({ id: "curb_lot_w", minX: -8.2, maxX: -7.8, minZ: -21.5, maxZ: -7.5 });
  // South inner curb behind shop building wall
  g.add(box(15.8, 0.14, 0.25, curbMat, 0.0, 0.07, -7.5));
  anim.colliders.push({ id: "curb_lot_s", minX: -8.0, maxX: 8.0, minZ: -7.7, maxZ: -7.3 });
  // South entry curb border
  g.add(box(12.2, 0.14, 0.25, curbMat, 13.5, 0.07, 4.5));

  // 3. Crisp Parking Bays (U-Shaped / Boxed Bays with high contrast)
  const drawBoxBay = (cx: number, cz: number, w: number, d: number, headingAxis: "x" | "z", isVip = false) => {
    const hw = w / 2;
    const hd = d / 2;
    const m = isVip ? yellowLine : lineMat;

    if (isVip) {
      // Blue base pad for accessible/VIP bay
      g.add(planeY(w - 0.2, d - 0.2, blueBay, cx, 0.015, cz));
      // White VIP icon marking
      g.add(planeY(0.7, 0.7, lineMat, cx, 0.018, cz));
    }

    if (headingAxis === "x") {
      // Stall along X axis (vehicle enters horizontally)
      g.add(planeY(w, 0.1, m, cx, 0.02, cz - hd));
      g.add(planeY(w, 0.1, m, cx, 0.02, cz + hd));
      g.add(planeY(0.1, d, m, cx + hw, 0.02, cz));
    } else {
      // Stall along Z axis (vehicle enters vertically)
      g.add(planeY(0.1, d, m, cx - hw, 0.02, cz));
      g.add(planeY(0.1, d, m, cx + hw, 0.02, cz));
      g.add(planeY(w, 0.1, m, cx, 0.02, cz + hd));
    }
  };

  const spots: { x: number; z: number; ry: number }[] = [];

  // A) SIDE LOT BAYS (East of Shop)
  const sideZRows = [2.2, -0.8, -3.8];
  for (const sz of sideZRows) {
    // West bay (facing shop wall)
    drawBoxBay(10.5, sz, 4.8, 2.6, "x");
    g.add(box(0.22, 0.16, 1.8, bumperMat, 8.4, 0.08, sz));
    // Physical collider for bumper so cars stop and cannot pass over
    anim.colliders.push({
      id: "bumper_side_w_" + sz,
      minX: 8.2,
      maxX: 8.6,
      minZ: sz - 0.9,
      maxZ: sz + 0.9,
    });
    spots.push({ x: 10.5, z: sz, ry: -Math.PI / 2 });

    // East bay (facing east curb)
    drawBoxBay(16.5, sz, 4.8, 2.6, "x");
    g.add(box(0.22, 0.16, 1.8, bumperMat, 18.6, 0.08, sz));
    // Physical collider for bumper
    anim.colliders.push({
      id: "bumper_side_e_" + sz,
      minX: 18.4,
      maxX: 18.8,
      minZ: sz - 0.9,
      maxZ: sz + 0.9,
    });
    spots.push({ x: 16.5, z: sz, ry: Math.PI / 2 });
  }

  // B) REAR LOT BAYS (North behind Shop)
  const backXCols = [-5.5, -2.5, 0.5, 3.5, 6.5, 9.5, 12.5, 15.5];
  for (let i = 0; i < backXCols.length; i++) {
    const bx = backXCols[i];
    const isVip = i < 2; // first 2 spots near restaurant rear door

    // South bay (facing shop back wall)
    drawBoxBay(bx, -11.0, 2.6, 4.8, "z", isVip);
    g.add(box(1.8, 0.16, 0.22, bumperMat, bx, 0.08, -8.8));
    // Physical collider for bumper
    anim.colliders.push({
      id: "bumper_rear_s_" + bx,
      minX: bx - 0.9,
      maxX: bx + 0.9,
      minZ: -9.0,
      maxZ: -8.6,
    });
    spots.push({ x: bx, z: -11.0, ry: 0 });

    // North bay (facing north fence/curb)
    drawBoxBay(bx, -18.0, 2.6, 4.8, "z");
    g.add(box(1.8, 0.16, 0.22, bumperMat, bx, 0.08, -20.2));
    // Physical collider for bumper
    anim.colliders.push({
      id: "bumper_rear_n_" + bx,
      minX: bx - 0.9,
      maxX: bx + 0.9,
      minZ: -20.4,
      maxZ: -20.0,
    });
    spots.push({ x: bx, z: -18.0, ry: Math.PI });
  }

  // 4. Directional White Driving Arrows on asphalt driving lanes
  const drawArrow = (ax: number, az: number, rot: number) => {
    const arr = new THREE.Group();
    arr.position.set(ax, 0.02, az);
    arr.rotation.y = rot;
    arr.add(planeY(0.2, 1.2, lineMat, 0, 0, 0));
    const head = new THREE.Mesh(coneGeo(0.35, 0.6, 3), lineMat);
    head.rotation.x = -Math.PI / 2;
    head.position.set(0, 0, 0.7);
    arr.add(head);
    g.add(arr);
  };
  drawArrow(13.5, 1.0, Math.PI); // entering side lane towards back
  drawArrow(13.5, -6.0, Math.PI); // turning into back lot
  drawArrow(6.0, -14.5, -Math.PI / 2); // driving through rear lot towards west
  drawArrow(-1.0, -14.5, -Math.PI / 2);

  // 6. Modern LED Parking Light Poles with warm illumination
  const makeLightPole = (px: number, pz: number) => {
    const pole = new THREE.Group();
    pole.position.set(px, 0, pz);
    pole.add(cyl(0.08, 0.12, 4.5, poleMat, 0, 2.25, 0, 8));
    // T-arm
    pole.add(box(1.6, 0.12, 0.12, poleMat, 0, 4.45, 0));
    // Lamps
    pole.add(box(0.5, 0.15, 0.35, poleMat, -0.6, 4.4, 0));
    pole.add(planeY(0.4, 0.28, lightLamp, -0.6, 4.32, 0));
    pole.add(box(0.5, 0.15, 0.35, poleMat, 0.6, 4.4, 0));
    pole.add(planeY(0.4, 0.28, lightLamp, 0.6, 4.32, 0));
    g.add(pole);
  };
  makeLightPole(19.0, 3.8);
  makeLightPole(19.0, -14.5);
  makeLightPole(5.5, -21.0);
  makeLightPole(-7.5, -21.0);

  // 7. Parking Signpost "P" at entrance
  const signGroup = new THREE.Group();
  signGroup.position.set(18.8, 0, 3.8);
  signGroup.add(box(0.12, 2.6, 0.12, poleMat, 0, 1.3, 0));
  const signBoard = box(0.9, 0.9, 0.1, mat(0x1976d2, 0.5), 0, 2.6, 0);
  signGroup.add(signBoard);
  const pText = planeY(0.5, 0.6, mat(0xffffff, 0.5), 0, 0, 0);
  pText.rotation.x = Math.PI / 2;
  pText.position.set(0, 2.6, 0.06);
  signGroup.add(pText);
  g.add(signGroup);

  anim.parkingSpots = spots;
}

// Yaya mesafe kademeleri: bu uzaklıktan sonra üç kutuluk siluete, sonra da
// tamamen görünmezliğe düşer.
const PED_LOD_FAR = 40;
const PED_LOD_HIDE = 110;

function makePedestrian(seed: number, rand: () => number): THREE.Group {
  const g = new THREE.Group();
  const skins = [0xf3c59a, 0xe0ac69, 0xc68642, 0x8d5524, 0xffd8b8, 0xd4a574];
  const shirts = [0x3498db, 0xe74c3c, 0x2ecc71, 0x9b59b6, 0xf39c12, 0x1abc9c, 0x2c3e50, 0xd35400, 0x16a085, 0x34495e];
  const pants = [0x2c3e50, 0x1a237e, 0x37474f, 0x4a148c, 0x5d4037, 0x212121, 0x455a64];
  const hairs = [0x1a1a1a, 0x3e2723, 0x5d4037, 0xd4a574, 0x8d6e63, 0x212121, 0x9e7d62];
  const sneakers = [0xf5f5f5, 0xe74c3c, 0x3498db, 0x2ecc71, 0x212121, 0xf39c12];

  const skin = skins[seed % skins.length];
  const shirt = shirts[Math.floor(rand() * shirts.length)];
  const pant = pants[seed % pants.length];
  const hair = hairs[seed % hairs.length];
  const snkCol = sneakers[seed % sneakers.length];

  const skinM = mat(skin, 0.7);
  const shirtM = mat(shirt, 0.65);
  const pantsM = mat(pant, 0.75);
  const soleM = mat(0xffffff, 0.8);
  const shoeM = mat(snkCol, 0.6);
  const hairM = mat(hair, 0.85);
  const darkM = mat(0x1a1a1a, 0.6);

  const style = seed % 5;
  const s = 0.95 + (seed % 4) * 0.03;

  // 1. Legs & Chunky Sneakers (Pivot at hip)
  const legL = new THREE.Group();
  const legR = new THREE.Group();
  for (const [i, lx] of [-0.13, 0.13].entries()) {
    const leg = i === 0 ? legL : legR;
    leg.position.set(lx * s, 0.72, 0);

    // Thigh & Shin
    leg.add(cyl(0.08, 0.075, 0.52, pantsM, 0, -0.26, 0, 10));
    // Pant cuff
    leg.add(box(0.18, 0.05, 0.18, pantsM, 0, -0.48, 0));

    // Chunky Streetwear Sneaker
    // Sole
    leg.add(box(0.18, 0.08, 0.32, soleM, 0, -0.66, 0.05));
    // Upper
    leg.add(box(0.16, 0.1, 0.28, shoeM, 0, -0.58, 0.04));
    // Toe cap
    leg.add(box(0.15, 0.06, 0.1, soleM, 0, -0.62, 0.15));

    g.add(leg);
  }

  // 2. Hips & Torso
  g.add(box(0.38 * s, 0.18, 0.22, pantsM, 0, 0.78, 0));
  // Belt with metal buckle
  g.add(box(0.39 * s, 0.05, 0.23, darkM, 0, 0.88, 0));
  g.add(box(0.08, 0.06, 0.24, mat(0xd4af37, 0.4, 0.8), 0, 0.88, 0));

  // Torso / Shirt
  g.add(box(0.42 * s, 0.52, 0.26, shirtM, 0, 1.18, 0));

  // Outfit Variations (Hoodie / Jacket / Collar)
  if (style === 0 || style === 2) {
    // Hoodie pocket & hood
    g.add(box(0.24, 0.14, 0.05, shirtM, 0, 1.05, 0.14));
    // Hood at back
    g.add(box(0.28, 0.22, 0.12, shirtM, 0, 1.4, -0.14));
  } else if (style === 1) {
    // Open jacket over white t-shirt
    g.add(box(0.18, 0.45, 0.04, mat(0xffffff, 0.7), 0, 1.2, 0.12)); // inner white tee
    g.add(box(0.12, 0.48, 0.06, shirtM, -0.14, 1.2, 0.12)); // left lapel
    g.add(box(0.12, 0.48, 0.06, shirtM, 0.14, 1.2, 0.12)); // right lapel
  } else if (style === 3) {
    // Shirt collar
    const collar = new THREE.Mesh(torusGeo(0.12, 0.03, 6, 12), shirtM);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 1.44, 0.02);
    g.add(collar);
  }

  // Backpack on some pedestrians
  if (seed % 3 === 0) {
    const bpMat = mat(0x2c3e50, 0.75);
    g.add(box(0.3, 0.36, 0.14, bpMat, 0, 1.18, -0.18));
    // Straps
    g.add(box(0.06, 0.44, 0.04, bpMat, -0.12, 1.2, 0.12));
    g.add(box(0.06, 0.44, 0.04, bpMat, 0.12, 1.2, 0.12));
  }

  // 3. Arms (Pivot at shoulder)
  const armL = new THREE.Group();
  const armR = new THREE.Group();
  for (const side of [-1, 1]) {
    const arm = side < 0 ? armL : armR;
    arm.position.set(side * 0.28 * s, 1.4, 0);

    // Shoulder & Upper Sleeve
    arm.add(cyl(0.07, 0.065, 0.26, shirtM, 0, -0.13, 0, 10));
    // Forearm / Skin
    arm.add(cyl(0.06, 0.055, 0.26, skinM, 0, -0.37, 0.02, 10));
    // Hand
    const hand = new THREE.Mesh(sphereGeo(0.065, 10, 8), skinM);
    hand.position.set(0, -0.52, 0.04);
    hand.scale.set(1, 1.2, 0.9);
    arm.add(hand);
    // Thumb
    arm.add(box(0.03, 0.04, 0.03, skinM, side * 0.04, -0.5, 0.06));

    arm.rotation.z = side * 0.08;
    g.add(arm);
  }
  g.userData.legL = legL;
  g.userData.legR = legR;
  g.userData.armL = armL;
  g.userData.armR = armR;

  // 4. Neck & Head
  g.add(cyl(0.08, 0.09, 0.14, skinM, 0, 1.51, 0, 10));

  // Head base
  const head = new THREE.Mesh(sphereGeo(0.19, 16, 14), skinM);
  head.position.set(0, 1.74, 0);
  head.scale.set(0.95, 1.05, 0.95);
  head.castShadow = true;
  g.add(head);

  // Ears
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(sphereGeo(0.045, 8, 6), skinM);
    ear.position.set(side * 0.18, 1.74, 0);
    ear.scale.set(0.5, 1, 0.8);
    g.add(ear);
  }

  // Nose
  const nose = new THREE.Mesh(sphereGeo(0.035, 8, 6), skinM);
  nose.position.set(0, 1.72, 0.18);
  nose.scale.set(0.9, 0.8, 1.2);
  g.add(nose);

  // Stylized Expressive Eyes (Sclera + Pupil + Brow)
  for (const side of [-1, 1]) {
    // Sclera (white)
    const eyeW = new THREE.Mesh(planeGeo(0.045, 0.05), mat(0xffffff, 0.5));
    eyeW.position.set(side * 0.065, 1.76, 0.185);
    g.add(eyeW);
    // Pupil (black)
    const eyeP = new THREE.Mesh(planeGeo(0.025, 0.03), darkM);
    eyeP.position.set(side * 0.065, 1.76, 0.188);
    g.add(eyeP);
    // Eyebrow
    const brow = new THREE.Mesh(planeGeo(0.05, 0.015), hairM);
    brow.position.set(side * 0.065, 1.81, 0.186);
    brow.rotation.z = side * -0.08;
    g.add(brow);
  }

  // Friendly Smile Line
  const smile = new THREE.Mesh(planeGeo(0.06, 0.018), mat(0xb71c1c, 0.7));
  smile.position.set(0, 1.66, 0.185);
  g.add(smile);

  // 5. Stylized 3D Hairstyles & Headwear
  if (style === 0) {
    // Trendy side-part / quiff with volume
    const hairCap = new THREE.Mesh(sphereGeo(0.205, 14, 10), hairM);
    hairCap.position.set(0, 1.78, -0.02);
    hairCap.scale.set(1.0, 1.05, 1.05);
    g.add(hairCap);
    const quiff = new THREE.Mesh(boxGeo(0.24, 0.1, 0.18), hairM);
    quiff.position.set(0.04, 1.9, 0.06);
    quiff.rotation.z = -0.15;
    g.add(quiff);
  } else if (style === 1) {
    // Streetwear Beanie
    const beanieM = mat(shirt, 0.8);
    const beanie = new THREE.Mesh(sphereGeo(0.21, 14, 12), beanieM);
    beanie.position.set(0, 1.8, -0.02);
    beanie.scale.set(1.02, 1.2, 1.05);
    g.add(beanie);
    const fold = new THREE.Mesh(torusGeo(0.19, 0.035, 6, 16), beanieM);
    fold.rotation.x = Math.PI / 2;
    fold.position.set(0, 1.78, 0);
    g.add(fold);
  } else if (style === 2) {
    // Modern Baseball Cap
    const capM = mat(shirt, 0.7);
    const dome = new THREE.Mesh(sphereGeo(0.205, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), capM);
    dome.position.set(0, 1.78, 0);
    g.add(dome);
    // Bill
    const bill = new THREE.Mesh(boxGeo(0.22, 0.025, 0.16), capM);
    bill.position.set(0, 1.78, 0.18);
    bill.rotation.x = -0.1;
    g.add(bill);
  } else if (style === 3) {
    // Long hair / Ponytail
    const hairCap = new THREE.Mesh(sphereGeo(0.205, 14, 10), hairM);
    hairCap.position.set(0, 1.78, -0.02);
    g.add(hairCap);
    // Ponytail at back
    const tail = new THREE.Mesh(coneGeo(0.08, 0.35, 8), hairM);
    tail.position.set(0, 1.62, -0.22);
    tail.rotation.x = -0.4;
    g.add(tail);
  } else {
    // Curly volume / Afro
    const afro = new THREE.Mesh(sphereGeo(0.23, 12, 10), hairM);
    afro.position.set(0, 1.82, -0.01);
    afro.scale.set(1.12, 1.1, 1.12);
    g.add(afro);
  }

  // 6. Contact Shadow
  const sh = new THREE.Mesh(
    circleGeo(0.32, 14),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }),
  );
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.02;
  g.add(sh);

  g.scale.setScalar(1.05);

  // Yürüyüş animasyonu yalnızca kol ve bacakları döndürüyor; gövde, kafa, yüz
  // ve kıyafet detayları hiç kıpırdamıyor. Bunları materyal bazında katlayınca
  // yaya başına kırk küsur çizim çağrısı yirmi beşe iniyor.
  const limbs = [legL, legR, armL, armR];
  for (const limb of limbs) foldGroup(limb, new Set()); // uzuvların içi de katlanır
  foldGroup(g, new Set(), new Set(limbs)); // ama uzuvların kendisi dönmeye devam eder

  /* Yirmi beş bile çok: kaldırımda 28 yaya var ve çoğu her an ekranın uzağında.
     Göz bebeği, kaş, gülümseme, kulak gibi parçalar birkaç metre öteden zaten
     okunmuyor. Uzak kademe üç kutuya iniyor — ten, gömlek, pantolon — 110
     birimden sonra da hiç çizilmiyor. */
  const detailed = new THREE.Group();
  for (const child of [...g.children]) detailed.add(child);

  const far = new THREE.Group();
  far.add(box(0.34, 0.52, 0.2, shirtM, 0, 1.2, 0));
  const farHead = new THREE.Mesh(sphereGeo(0.19, 8, 6), skinM);
  farHead.position.y = 1.72;
  far.add(farHead);
  far.add(box(0.3, 0.78, 0.18, pantsM, 0, 0.45, 0));

  const lod = new THREE.LOD();
  lod.addLevel(detailed, 0);
  lod.addLevel(far, PED_LOD_FAR);
  lod.addLevel(new THREE.Object3D(), PED_LOD_HIDE);
  g.add(lod);
  return g;
}

function placePedestrians(g: THREE.Group, anim: CityAnim, rand: () => number) {
  const paths: THREE.Vector3[][] = [
    [
      new THREE.Vector3(-12, 0, 6.5),
      new THREE.Vector3(-4, 0, 6.5),
      new THREE.Vector3(4, 0, 6.5),
      new THREE.Vector3(12, 0, 6.5),
      new THREE.Vector3(12, 0, 9.0),
      new THREE.Vector3(-12, 0, 9.0),
    ],
    [
      new THREE.Vector3(-18, 0, 18.5),
      new THREE.Vector3(0, 0, 18.5),
      new THREE.Vector3(18, 0, 18.5),
      new THREE.Vector3(18, 0, 29),
      new THREE.Vector3(-18, 0, 29),
    ],
    [
      new THREE.Vector3(-22 * S, 0, -5 * S),
      new THREE.Vector3(-22 * S, 0, 5 * S),
      new THREE.Vector3(-22 * S, 0, 15 * S),
      new THREE.Vector3(-22 * S, 0, 28 * S),
      new THREE.Vector3(-22 * S, 0, 10 * S),
    ],
    [
      new THREE.Vector3(22 * S, 0, 28 * S),
      new THREE.Vector3(22 * S, 0, 15 * S),
      new THREE.Vector3(22 * S, 0, 5 * S),
      new THREE.Vector3(22 * S, 0, -5 * S),
      new THREE.Vector3(22 * S, 0, 12 * S),
    ],
    [
      new THREE.Vector3(-32 * S, 0, 40 * S),
      new THREE.Vector3(-28 * S, 0, 40 * S),
      new THREE.Vector3(-24 * S, 0, 40 * S),
      new THREE.Vector3(-28 * S, 0, 44 * S),
      new THREE.Vector3(-28 * S, 0, 36 * S),
    ],
    [
      new THREE.Vector3(-3, 0, 6.8),
      new THREE.Vector3(-1, 0, 9.0),
      new THREE.Vector3(1, 0, 9.2),
      new THREE.Vector3(3, 0, 9.5),
      new THREE.Vector3(0, 0, 7.5),
      new THREE.Vector3(-3, 0, 6.8),
    ],
    [
      new THREE.Vector3(-40 * S, 0, 18.5),
      new THREE.Vector3(-20 * S, 0, 18.5),
      new THREE.Vector3(0, 0, 18.5),
      new THREE.Vector3(20 * S, 0, 18.5),
      new THREE.Vector3(40 * S, 0, 18.5),
    ],
    [
      new THREE.Vector3(0, 0, 48 * S),
      new THREE.Vector3(-20 * S, 0, 48 * S),
      new THREE.Vector3(-20 * S, 0, 32 * S),
      new THREE.Vector3(20 * S, 0, 32 * S),
      new THREE.Vector3(20 * S, 0, 48 * S),
    ],
  ];

  // separate lanes per path so people don't stack on the same line
  for (let i = 0; i < 28; i++) {
    const pathIdx = i % paths.length;
    const lane = Math.floor(i / paths.length);
    const laneOff = (lane - 1) * 0.85;
    const path = paths[pathIdx].map((p, pi) => {
      const n = paths[pathIdx][(pi + 1) % paths[pathIdx].length];
      const dx = n.x - p.x;
      const dz = n.z - p.z;
      const len = Math.hypot(dx, dz) || 1;
      const px = -dz / len;
      const pz = dx / len;
      return p.clone().add(new THREE.Vector3(px * laneOff + (rand() - 0.5) * 0.25, 0, pz * laneOff + (rand() - 0.5) * 0.25));
    });
    const ped = makePedestrian(i, rand);
    ped.position.copy(path[0]);
    g.add(ped);
    anim.people.push({
      root: ped,
      path,
      idx: Math.floor(rand() * path.length),
      t: rand() * 0.9,
      speed: 0.85 + rand() * 0.55,
      phase: rand() * Math.PI * 2,
      gait: rand() * Math.PI * 2,
      radius: 0.55,
    });
  }
}

function buildSkyline(g: THREE.Group, rand: () => number) {
  const colors = [0xd4c4b0, 0xc8b8a8, 0xb0c0c8, 0xc0b0a0, 0xa8b8b0, 0xd0c8bc, 0xcfc6b8, 0xb8a898];

  // Silüetteki aydınlık pencereler tek bir örneklenmiş çizimde toplanıyor.
  // Önceden her pencere ayrı bir mesh'ti: yalnızca bu döngüden 2138 çizim
  // çağrısı çıkıyordu, üstelik hepsi aynı 0.35×0.45 düzlemi çiziyordu.
  const winPos: number[] = [];
  const winTint: THREE.Color[] = [];

  for (let i = 0; i < 40; i++) {
    const w = 4 + rand() * 6;
    const h = 8 + rand() * 22;
    const d = 4 + rand() * 5;
    const x = -80 * S * 0.35 + i * 4.2 * S * 0.35 + (rand() - 0.5) * 2;
    const z = -55 * S - rand() * 20 * S * 0.4;
    const b = box(w, h, d, mat(colors[i % colors.length], 0.92), x, h / 2, z, false, true);
    g.add(b);
    // Bina başına parlaklık farkı: eskiden paylaşımlı materyalin
    // emissiveIntensity'si üzerine yazılıyordu, yani son binanın değeri
    // hepsine uygulanıyor ve varyasyon tamamen kayboluyordu. Artık fark
    // örnek renginde taşınıyor.
    const shade = 0.78 + rand() * 0.34;
    const rows = Math.floor(h / 1.3);
    const cols = Math.floor(w / 0.9);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rand() > 0.55) continue;
        winPos.push(x - w / 2 + 0.5 + c * 0.85, 0.9 + r * 1.2, z + d / 2 + 0.02);
        winTint.push(new THREE.Color(shade, shade * 0.97, shade * 0.9));
      }
    }
  }

  if (winPos.length) {
    const count = winPos.length / 3;
    const winMat = new THREE.MeshStandardMaterial({
      color: 0xffe8a0,
      roughness: 0.35,
      emissive: new THREE.Color(0xffcc66),
      emissiveIntensity: 0.3,
    });
    const windows = new THREE.InstancedMesh(planeGeo(0.35, 0.45), winMat, count);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      m4.makeTranslation(winPos[i * 3], winPos[i * 3 + 1], winPos[i * 3 + 2]);
      windows.setMatrixAt(i, m4);
      windows.setColorAt(i, winTint[i]);
    }
    windows.instanceMatrix.needsUpdate = true;
    if (windows.instanceColor) windows.instanceColor.needsUpdate = true;
    windows.castShadow = false;
    windows.receiveShadow = false;
    g.add(windows);
  }

  for (let i = 0; i < 28; i++) {
    const w = 4 + rand() * 5;
    const h = 7 + rand() * 18;
    const d = 4 + rand() * 4;
    const x = -60 * S * 0.35 + i * 4.8 * S * 0.35;
    const z = 90 * S * 0.55 + rand() * 12 * S * 0.3;
    g.add(box(w, h, d, mat(colors[(i + 3) % colors.length], 0.92), x, h / 2, z, false, true));
  }
  for (let side of [-1, 1] as const) {
    for (let i = 0; i < 16; i++) {
      const w = 4 + rand() * 4;
      const h = 6 + rand() * 14;
      const d = 4 + rand() * 3;
      const x = side * (70 * S * 0.45 + rand() * 8);
      const z = -40 * S * 0.4 + i * 6 * S * 0.35;
      g.add(box(w, h, d, mat(colors[(i + 5) % colors.length], 0.92), x, h / 2, z, false, true));
    }
  }
}

// FIFA-standard football pitch: 105m x 68m, centred at (cx, cz)
function makePitchTexture(): THREE.CanvasTexture {
  const s = 16; // px per metre
  const W = 105 * s;
  const H = 68 * s;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const x = c.getContext("2d")!;

  x.fillStyle = "#2f8f33";
  x.fillRect(0, 0, W, H);
  const stripe = 5 * s;
  for (let i = 0; i * stripe < W; i++) {
    x.fillStyle = i % 2 === 0 ? "#319635" : "#2c8430";
    x.fillRect(i * stripe, 0, stripe, H);
  }

  x.strokeStyle = "#ffffff";
  x.lineWidth = 0.12 * s;
  const m = x.lineWidth / 2;
  const yc = H / 2;

  x.strokeRect(m, m, W - 2 * m, H - 2 * m); // boundary
  x.beginPath();
  x.moveTo(W / 2, m);
  x.lineTo(W / 2, H - m); // halfway line
  x.stroke();
  x.beginPath();
  x.arc(W / 2, yc, 9.15 * s, 0, Math.PI * 2); // centre circle
  x.stroke();
  x.fillStyle = "#ffffff";
  x.beginPath();
  x.arc(W / 2, yc, 0.3 * s, 0, Math.PI * 2); // centre spot
  x.fill();

  const penD = 16.5 * s;
  const penW = 40.32 * s;
  const gaD = 5.5 * s;
  const gaW = 18.32 * s;
  // penalty + goal areas (both ends)
  x.strokeRect(m, yc - penW / 2, penD, penW);
  x.strokeRect(m, yc - gaW / 2, gaD, gaW);
  x.strokeRect(W - m - penD, yc - penW / 2, penD, penW);
  x.strokeRect(W - m - gaD, yc - gaW / 2, gaD, gaW);
  // penalty spots
  x.beginPath();
  x.arc(11 * s, yc, 0.3 * s, 0, Math.PI * 2);
  x.fill();
  x.beginPath();
  x.arc(W - 11 * s, yc, 0.3 * s, 0, Math.PI * 2);
  x.fill();
  // penalty arcs (only the part outside the box)
  const aa = Math.acos((16.5 - 11) / 9.15);
  x.beginPath();
  x.arc(11 * s, yc, 9.15 * s, -aa, aa);
  x.stroke();
  x.beginPath();
  x.arc(W - 11 * s, yc, 9.15 * s, Math.PI - aa, Math.PI + aa);
  x.stroke();
  // corner arcs
  const cr = 1 * s;
  const arcs = [
    { cx: m, cy: m, a0: 0, a1: Math.PI / 2 },
    { cx: W - m, cy: m, a0: Math.PI / 2, a1: Math.PI },
    { cx: m, cy: H - m, a0: -Math.PI / 2, a1: 0 },
    { cx: W - m, cy: H - m, a0: Math.PI, a1: Math.PI * 1.5 },
  ];
  for (const cc of arcs) {
    x.beginPath();
    x.arc(cc.cx, cc.cy, cr, cc.a0, cc.a1);
    x.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildFootballField(g: THREE.Group) {
  const cx = 70;
  const cz = -125;
  const LW = 105;
  const WD = 68;

  // dark surround
  const surround = new THREE.Mesh(
    planeGeo(LW + 14, WD + 14),
    new THREE.MeshStandardMaterial({ color: 0x1f5e23, roughness: 1 }),
  );
  surround.rotation.x = -Math.PI / 2;
  surround.position.set(cx, 0.02, cz);
  surround.receiveShadow = true;
  g.add(surround);

  // pitch
  const pitch = new THREE.Mesh(
    planeGeo(LW, WD),
    new THREE.MeshStandardMaterial({ map: makePitchTexture(), roughness: 0.95 }),
  );
  pitch.rotation.x = -Math.PI / 2;
  pitch.position.set(cx, 0.03, cz);
  pitch.receiveShadow = true;
  g.add(pitch);

  // goals at the two ends
  const addGoal = (endX: number, outDir: number) => {
    const gw = 7.32;
    const gh = 2.44;
    const gd = 1.8;
    const white = mat(0xffffff, 0.5);
    const half = gw / 2;
    for (const dz of [half, -half]) {
      g.add(box(0.12, gh, 0.12, white, endX, gh / 2, cz + dz, false, false)); // front posts
      g.add(box(0.1, gh, 0.1, white, endX + outDir * gd, gh / 2, cz + dz, false, false)); // back posts
    }
    g.add(box(0.12, 0.12, gw, white, endX, gh, cz, false, false)); // front crossbar
    g.add(box(0.1, 0.1, gw, white, endX + outDir * gd, gh, cz, false, false)); // back crossbar
    const netM = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, side: THREE.DoubleSide });
    const back = new THREE.Mesh(planeGeo(gd, gh), netM);
    back.position.set(endX + (outDir * gd) / 2, gh / 2, cz);
    back.rotation.y = Math.PI / 2;
    g.add(back);
    const top = new THREE.Mesh(planeGeo(gw, gd), netM);
    top.rotation.x = Math.PI / 2;
    top.position.set(endX + (outDir * gd) / 2, gh, cz);
    g.add(top);
  };
  addGoal(cx - LW / 2, -1); // left end (net behind, -x)
  addGoal(cx + LW / 2, 1); // right end (net behind, +x)

  // corner flags
  const pole = mat(0xeeeeee, 0.6);
  const flagM = mat(0xe53935, 0.7);
  for (const [dx, dz] of [
    [-LW / 2, -WD / 2],
    [LW / 2, -WD / 2],
    [-LW / 2, WD / 2],
    [LW / 2, WD / 2],
  ] as const) {
    g.add(box(0.08, 1.6, 0.08, pole, cx + dx, 0.8, cz + dz, false, false));
    g.add(box(0.5, 0.32, 0.04, flagM, cx + dx + 0.27, 1.45, cz + dz, false, false));
  }

  // tribunes on the two long sides
  const addStand = (side: number) => {
    const len = LW;
    const rows = 7;
    const stepH = 0.85;
    const stepD = 1.1;
    const base = cz + side * (WD / 2 + 3.5);
    const concrete = mat(0xb0b0b0, 0.95);
    const seat = mat(0x37474f, 0.85);
    for (let r = 0; r < rows; r++) {
      const z = base + side * (r * stepD);
      const y = r * stepH;
      g.add(box(len, stepH, stepD, concrete, cx, y + stepH / 2, z, false, false));
      for (let sx = -len / 2 + 2; sx <= len / 2 - 2; sx += 1.5) {
        g.add(box(0.7, 0.45, 0.7, seat, cx + sx, y + stepH + 0.22, z, false, false));
      }
    }
    const roofZ = base + side * (rows * stepD);
    const roofH = rows * stepH + 2.4;
    g.add(box(len + 4, 0.4, 3, mat(0x546e7a, 0.85), cx, roofH, roofZ, false, false));
    for (const sx of [-len / 2 + 3, len / 2 - 3]) {
      g.add(box(0.4, roofH, 0.4, concrete, cx + sx, roofH / 2, roofZ, false, false));
    }
  };
  addStand(1);
  addStand(-1);
}

// Zero-allocation persistent vehicle buffer (eliminates GC pauses & frame drops)
const VEH_POOL: Veh[] = [];
function buildVehicles(anim: CityAnim): Veh[] {
  let idx = 0;
  for (const c of anim.cars) {
    if (idx < VEH_POOL.length) {
      const v = VEH_POOL[idx];
      v.ref = c; v.axis = c.axis; v.dir = c.dir;
      v.x = c.root.position.x; v.z = c.root.position.z;
      v.lat = c.axis === "z" ? c.root.position.x : c.root.position.z;
    } else {
      VEH_POOL.push({
        ref: c, axis: c.axis, dir: c.dir,
        x: c.root.position.x, z: c.root.position.z,
        lat: c.axis === "z" ? c.root.position.x : c.root.position.z,
      });
    }
    idx++;
  }
  for (const p of anim.parkers) {
    if (p.state === "parked") continue;
    if (idx < VEH_POOL.length) {
      const v = VEH_POOL[idx];
      v.ref = p; v.axis = p.axis; v.dir = p.dir;
      v.x = p.root.position.x; v.z = p.root.position.z;
      v.lat = p.axis === "z" ? p.root.position.x : p.root.position.z;
    } else {
      VEH_POOL.push({
        ref: p, axis: p.axis, dir: p.dir,
        x: p.root.position.x, z: p.root.position.z,
        lat: p.axis === "z" ? p.root.position.x : p.root.position.z,
      });
    }
    idx++;
  }
  if (anim.bus) {
    if (idx < VEH_POOL.length) {
      const v = VEH_POOL[idx];
      v.ref = anim.bus; v.axis = "x"; v.dir = anim.bus.dir;
      v.x = anim.bus.along; v.z = anim.bus.lane; v.lat = anim.bus.lane;
    } else {
      VEH_POOL.push({
        ref: anim.bus, axis: "x", dir: anim.bus.dir,
        x: anim.bus.along, z: anim.bus.lane, lat: anim.bus.lane,
      });
    }
    idx++;
  }
  VEH_POOL.length = idx;
  return VEH_POOL;
}

// keeps a safe gap to the vehicle ahead in the same lane (no rear-end overlap)
function blockedByVehicle(veh: Veh[], x: number, z: number, axis: "x" | "z", dir: number, lane: number, self: unknown): boolean {
  const along = axis === "z" ? z : x;
  for (const v of veh) {
    if (v.ref === self) continue;
    if (v.axis !== axis) continue;
    if (Math.abs(v.lat - lane) > 1.3) continue;
    const vAlong = v.axis === "z" ? v.z : v.x;
    const d = (vAlong - along) * dir; // >0 means the other is ahead
    if (d > -0.6 && d < 3.2) return true;
  }
  return false;
}

// a vehicle must stop at the central intersection when its light is not green
function intersectionYield(veh: Veh[], x: number, z: number, axis: "x" | "z", dir: number, self: unknown, sig: { ns: Signal; ew: Signal }): boolean {
  const center = axis === "z" ? 14 : -14;
  const along = axis === "z" ? z : x;
  const dist = (center - along) * dir; // >0 = junction still ahead
  if (dist <= 2.0) return false; // already committed: clear the junction
  if (dist > 4.5) return false; // far away, not our concern
  // red or yellow: stop before the stop line
  const green = axis === "z" ? sig.ns === "green" : sig.ew === "green";
  if (!green) return true;
  // safety net: never enter if a crossing vehicle is physically inside the box
  for (const v of veh) {
    if (v.ref === self || v.axis === axis) continue;
    if (Math.abs(v.x + 14) < 3 && Math.abs(v.z - 14) < 3) return true;
  }
  return false;
}

// returns true if a pedestrian is standing in the way ahead of a vehicle
function carYields(anim: CityAnim, x: number, z: number, axis: "x" | "z", dir: number): boolean {
  const sense = 4.0;
  const side = 1.7;
  for (const p of anim.people) {
    const px = p.root.position.x;
    const pz = p.root.position.z;
    if (axis === "z") {
      if (Math.abs(px - x) < side) {
        if (dir > 0 && pz > z - 0.6 && pz < z + sense) return true;
        if (dir < 0 && pz < z + 0.6 && pz > z - sense) return true;
      }
    } else {
      if (Math.abs(pz - z) < side) {
        if (dir > 0 && px > x - 0.6 && px < x + sense) return true;
        if (dir < 0 && px < x + 0.6 && px > x - sense) return true;
      }
    }
  }
  // yield to the stopped/driving bus
  if (anim.bus) {
    const bx = anim.bus.along;
    const bz = anim.bus.lane;
    if (axis === "z") {
      if (Math.abs(bx - x) < 2.8) {
        if (dir > 0 && bz > z - 1.4 && bz < z + sense + 5) return true;
        if (dir < 0 && bz < z + 1.4 && bz > z - sense - 5) return true;
      }
    } else {
      if (Math.abs(bz - z) < 2.0) {
        if (dir > 0 && bx > x - 1.4 && bx < x + sense + 5) return true;
        if (dir < 0 && bx < x + 1.4 && bx > x - sense - 5) return true;
      }
    }
  }
  return false;
}

// ---- traffic lights at the central intersection (x=-14, z=14) ----
const SIGNAL_PHASES = [
  { ns: "green" as Signal, ew: "red" as Signal, t: 7 },
  { ns: "yellow" as Signal, ew: "red" as Signal, t: 2 },
  { ns: "red" as Signal, ew: "red" as Signal, t: 1.2 },
  { ns: "red" as Signal, ew: "green" as Signal, t: 7 },
  { ns: "red" as Signal, ew: "yellow" as Signal, t: 2 },
  { ns: "red" as Signal, ew: "red" as Signal, t: 1.2 },
];

function makeTrafficLight(face: "ns" | "ew"): { grp: THREE.Group; head: SigHead } {
  const grp = new THREE.Group();
  const pole = mat(0x2b2f33, 0.85);
  grp.add(cyl(0.09, 0.12, 3.4, pole, 0, 1.7, 0, 8));
  const head = new THREE.Group();
  head.position.set(0, 3.2, 0.18);
  grp.add(head);
  const mk = (color: number, y: number) => {
    // Havuzdan DEĞİL: her lamba kendi materyalini taşımak zorunda. Paylaşımlı
    // olduklarında dört direğin on iki lambası yalnızca üç materyale bakıyor
    // ve updateSignal'in son yazdığı yön kazanıyordu — kuzey-güney ile
    // doğu-batı hep aynı rengi gösteriyordu.
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.5,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.04,
    });
    const s = new THREE.Mesh(sphereGeo(0.2, 12, 10), m);
    s.position.set(0, y, 0);
    head.add(s);
    return m;
  };
  const r = mk(0xff3b30, 0.42);
  const y = mk(0xffcc00, 0.0);
  const g = mk(0x34c759, -0.42);
  return { grp, head: { r, y, g, face } };
}

function buildTrafficLights(g: THREE.Group, anim: CityAnim) {
  const corners = [
    { x: -19, z: 18.5, face: "ns" as const },
    { x: -19, z: 9.0, face: "ns" as const },
    { x: -9, z: 18.5, face: "ew" as const },
    { x: -9, z: 9.0, face: "ew" as const },
  ];
  for (const c of corners) {
    const { grp, head } = makeTrafficLight(c.face);
    grp.position.set(c.x, 0, c.z);
    g.add(grp);
    anim.sig.heads.push(head);
  }

  // ── Zebra Crosswalks (Yaya Geçitleri) at Traffic Light Intersection (X=-14, Z=14) ──
  const zebraMat = mat(0xffffff, 0.6);
  zebraMat.emissive = new THREE.Color(0x333333);
  zebraMat.emissiveIntensity = 0.08;
  const stopLineMat = mat(0xffffff, 0.7);

  // 1. North Approach (Crossing NS road at Z = 7.6, between X = -17.2 and X = -10.8)
  for (let i = 0; i < 7; i++) {
    const zx = -16.8 + i * 1.0;
    g.add(planeY(0.5, 2.2, zebraMat, zx, 0.025, 7.6));
  }
  // Stop line for cars coming from north
  g.add(planeY(7.2, 0.28, stopLineMat, -14.0, 0.025, 6.0));

  // 2. South Approach (Crossing NS road at Z = 20.4, between X = -17.2 and X = -10.8)
  for (let i = 0; i < 7; i++) {
    const zx = -16.8 + i * 1.0;
    g.add(planeY(0.5, 2.2, zebraMat, zx, 0.025, 20.4));
  }
  // Stop line for cars coming from south
  g.add(planeY(7.2, 0.28, stopLineMat, -14.0, 0.025, 22.0));

  // 3. East Approach (Crossing EW road at X = -7.4, between Z = 11.2 and Z = 16.8)
  for (let i = 0; i < 6; i++) {
    const zz = 11.5 + i * 1.0;
    g.add(planeY(2.2, 0.5, zebraMat, -7.4, 0.025, zz));
  }
  // Stop line for cars coming from east
  g.add(planeY(0.28, 6.4, stopLineMat, -5.8, 0.025, 14.0));

  // 4. West Approach (Crossing EW road at X = -20.6, between Z = 11.2 and Z = 16.8)
  for (let i = 0; i < 6; i++) {
    const zz = 11.5 + i * 1.0;
    g.add(planeY(2.2, 0.5, zebraMat, -20.6, 0.025, zz));
  }
  // Stop line for cars coming from west
  g.add(planeY(0.28, 6.4, stopLineMat, -22.2, 0.025, 14.0));
}

function updateSignal(anim: CityAnim, dt: number) {
  const s = anim.sig;
  s.timer -= dt;
  if (s.timer <= 0) {
    s.phase = (s.phase + 1) % SIGNAL_PHASES.length;
    const ph = SIGNAL_PHASES[s.phase];
    s.ns = ph.ns;
    s.ew = ph.ew;
    s.timer = ph.t;
  }
  for (const h of s.heads) {
    const c = h.face === "ns" ? s.ns : s.ew;
    h.r.emissiveIntensity = c === "red" ? 1.1 : 0.04;
    h.y.emissiveIntensity = c === "yellow" ? 1.1 : 0.04;
    h.g.emissiveIntensity = c === "green" ? 1.1 : 0.04;
  }
}

export function updateCity(anim: CityAnim, dt: number, t: number) {
  updateSignal(anim, dt);
  const veh = buildVehicles(anim);
  for (const c of anim.cars) {
    if (c.turnCd > 0) c.turnCd -= dt;
    tryTurn(c);
    const nx = c.axis === "z" ? c.root.position.x : c.root.position.x + c.dir * c.speed * dt;
    const nz = c.axis === "z" ? c.root.position.z + c.dir * c.speed * dt : c.root.position.z;
    const lane = c.axis === "z" ? nx : nz;
    if (
      !carYields(anim, nx, nz, c.axis, c.dir) &&
      !blockedByVehicle(veh, nx, nz, c.axis, c.dir, lane, c) &&
      !intersectionYield(veh, nx, nz, c.axis, c.dir, c, anim.sig)
    ) {
      c.root.position.x = nx;
      c.root.position.z = nz;
      if (c.axis === "z") {
        if (c.dir > 0 && c.root.position.z > c.max) c.root.position.z = c.min;
        if (c.dir < 0 && c.root.position.z < c.min) c.root.position.z = c.max;
      } else {
        if (c.dir > 0 && c.root.position.x > c.max) c.root.position.x = c.min;
        if (c.dir < 0 && c.root.position.x < c.min) c.root.position.x = c.max;
      }
    }
    // smooth lateral blend through the corner (soft turn instead of a hard snap)
    if (c.blend > 0) {
      c.blend = Math.max(0, c.blend - dt * 2.2);
      const k = 1 - c.blend; // 0 -> from, 1 -> to
      const lat = c.blendFrom + (c.blendTo - c.blendFrom) * k;
      if (c.axis === "z") c.root.position.x = lat;
      else c.root.position.z = lat;
    }
    // ease the heading toward the travel direction (no instant 90° snap)
    const targetRot =
      c.axis === "z"
        ? (c.dir > 0 ? -Math.PI / 2 : Math.PI / 2)
        : (c.dir > 0 ? 0 : Math.PI);
    let d = targetRot - c.root.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    c.root.rotation.y += d * Math.min(1, dt * 6);
    c.root.position.y = Math.abs(Math.sin(t * 8 + c.root.position.x)) * 0.015;
  }

  // cars that pull in to the curb, park for a while, then pull back out
  for (const p of anim.parkers) {
    const heading = p.axis === "z" ? (p.dir > 0 ? -Math.PI / 2 : Math.PI / 2) : (p.dir > 0 ? 0 : Math.PI);
    if (p.state === "drive") {
      const next = p.along + p.dir * p.speed * dt;
      const nx = p.axis === "z" ? p.laneA : next;
      const nz = p.axis === "z" ? next : p.laneA;
      if (
        !carYields(anim, nx, nz, p.axis, p.dir) &&
        !blockedByVehicle(veh, nx, nz, p.axis, p.dir, p.laneA, p) &&
        !intersectionYield(veh, nx, nz, p.axis, p.dir, p, anim.sig)
      ) {
        p.along = next;
        if (p.dir > 0 && p.along > p.max) p.along = p.min;
        if (p.dir < 0 && p.along < p.min) p.along = p.max;
      }
      if (Math.abs(p.along - p.parkTrigger) < 1.5) {
        p.state = "parking";
        p.timer = 0;
      }
      const lat = p.laneA;
      if (p.axis === "z") p.root.position.set(lat, 0, p.along);
      else p.root.position.set(p.along, 0, lat);
      p.root.rotation.y = heading;
    } else if (p.state === "parking") {
      p.timer += dt;
      const k = Math.min(1, p.timer / 1.6);
      const lat = THREE.MathUtils.lerp(p.laneA, p.curbA, k);
      if (p.axis === "z") p.root.position.set(lat, 0, p.along);
      else p.root.position.set(p.along, 0, lat);
      p.root.rotation.y = heading;
      if (k >= 1) {
        p.state = "parked";
        p.timer = 0;
        setHeadlights(p.root, false);
      }
    } else if (p.state === "parked") {
      p.timer += dt;
      const lat = p.curbA;
      if (p.axis === "z") p.root.position.set(lat, 0, p.along);
      else p.root.position.set(p.along, 0, lat);
      p.root.rotation.y = heading;
      if (p.timer > p.hold) {
        p.state = "leaving";
        p.timer = 0;
        setHeadlights(p.root, true);
      }
    } else {
      p.timer += dt;
      const k = Math.min(1, p.timer / 1.6);
      const lat = THREE.MathUtils.lerp(p.curbA, p.laneA, k);
      if (p.axis === "z") p.root.position.set(lat, 0, p.along);
      else p.root.position.set(p.along, 0, lat);
      p.root.rotation.y = heading;
      if (k >= 1) {
        p.state = "drive";
        p.timer = 0;
      }
    }
    p.root.position.y = Math.abs(Math.sin(t * 8 + p.along)) * 0.015;
  }

  // bus: drives along the EW road, stops at the bus stop, passengers board/alight
  if (anim.bus) {
    const b = anim.bus;
    const next = b.along + b.dir * b.speed * dt;
    if (
      !carYields(anim, next, b.lane, "x", b.dir) &&
      !blockedByVehicle(veh, next, b.lane, "x", b.dir, b.lane, b) &&
      !intersectionYield(veh, next, b.lane, "x", b.dir, b, anim.sig)
    ) {
      b.along = next;
      if (b.along > b.max) b.along = b.min;
      if (b.along < b.min) b.along = b.max;
    }
    if (b.state === "drive" && !b.cool && Math.abs(b.along - b.stopX) < 0.4) {
      b.along = b.stopX;
      b.state = "stop";
      b.timer = 0;
      triggerBusStop(anim);
    } else if (b.state === "stop") {
      b.timer += dt;
      if (b.timer > b.dwell) {
        b.state = "drive";
        b.cool = true;
        b.along += 1.6 * b.dir;
        endBusStop(anim);
      }
    }
    if (b.cool && Math.abs(b.along - b.stopX) > 4) b.cool = false;
    b.root.position.set(b.along, 0, b.lane);
    b.root.rotation.y = b.dir > 0 ? 0 : Math.PI;
  }

  // bus passengers: waiting riders board, alighters walk away
  if (anim.busPeds.length) {
    const survivors: BusPed[] = [];
    for (const pe of anim.busPeds) {
      if (pe.state === "boarded") {
        pe.root.visible = false;
        survivors.push(pe);
        continue;
      }
      if (pe.state === "gone") {
        pe.root.removeFromParent();
        continue;
      }
      const pos = pe.root.position;
      const dx = pe.target.x - pos.x;
      const dz = pe.target.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.12) {
        const step = Math.min(dist, pe.speed * dt);
        pos.x += (dx / dist) * step;
        pos.z += (dz / dist) * step;
        const targetRot = Math.atan2(dx, dz);
        let diff = targetRot - pe.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        pe.root.rotation.y += diff * Math.min(1, dt * 5);
        pe.gait += dt * (pe.speed * 8);
        const sw = Math.sin(pe.gait) * 0.5;
        const u = pe.root.userData;
        if (u.legL && u.legR) {
          u.legL.rotation.x = sw;
          u.legR.rotation.x = -sw;
        }
        if (u.armL && u.armR) {
          u.armL.rotation.x = -sw * 0.8;
          u.armR.rotation.x = sw * 0.8;
        }
        pos.y = Math.abs(Math.sin(pe.gait)) * 0.045;
      } else {
        pos.y = 0;
        if (pe.state === "board") pe.state = "boarded";
        else if (pe.state === "alight") pe.state = "gone";
      }
      survivors.push(pe);
    }
    anim.busPeds = survivors;
  }

  const desired: THREE.Vector3[] = [];
  for (let i = 0; i < anim.people.length; i++) {
    const p = anim.people[i];
    const a = p.path[p.idx];
    const b = p.path[(p.idx + 1) % p.path.length];
    p.t += (p.speed * dt) / Math.max(0.1, a.distanceTo(b));
    if (p.t >= 1) {
      p.t = 0;
      p.idx = (p.idx + 1) % p.path.length;
    }
    const from = p.path[p.idx];
    const to = p.path[(p.idx + 1) % p.path.length];
    const pos = new THREE.Vector3().lerpVectors(from, to, p.t);

    // pedestrians obey the lights at the central intersection (x=-14, z=14)
    {
      const cx = -14, cz = 14;
      const segx = to.x - from.x, segz = to.z - from.z;
      const segLen = Math.hypot(segx, segz) || 1;
      const ux = segx / segLen, uz = segz / segLen;
      const cur = p.root.position;
      if (Math.abs(pos.x - cx) < 3 && Math.abs(pos.z - cz) < 3) {
        if (Math.abs(uz) > Math.abs(ux)) {
          // crossing the EW road (walking N-S): only when EW is red
          if (anim.sig.ew === "green") {
            if (uz > 0 && cur.z <= 10.8 && pos.z > 10.8) pos.z = 10.4;
            if (uz < 0 && cur.z >= 17.2 && pos.z < 17.2) pos.z = 17.6;
          }
        } else {
          // crossing the NS road (walking E-W): only when NS is red
          if (anim.sig.ns === "green") {
            if (ux > 0 && cur.x <= -17.6 && pos.x > -17.6) pos.x = -17.9;
            if (ux < 0 && cur.x >= -10.4 && pos.x < -10.4) pos.x = -10.1;
          }
        }
      }
    }
    desired.push(pos);

    const dx = to.x - from.x;
    const dz = to.z - from.z;
    if (Math.abs(dx) + Math.abs(dz) > 0.01) {
      const target = Math.atan2(dx, dz);
      let diff = target - p.root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      p.root.rotation.y += diff * Math.min(1, dt * 4);
    }
  }

  // separation so pedestrians don't walk through each other
  for (let i = 0; i < anim.people.length; i++) {
    for (let j = i + 1; j < anim.people.length; j++) {
      const a = desired[i];
      const b = desired[j];
      const minDist = anim.people[i].radius + anim.people[j].radius;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist < minDist && dist > 1e-4) {
        const push = ((minDist - dist) / dist) * 0.5;
        a.x -= dx * push;
        a.z -= dz * push;
        b.x += dx * push;
        b.z += dz * push;
      } else if (dist <= 1e-4) {
        a.x -= 0.2;
        b.x += 0.2;
      }
    }
  }

  for (let i = 0; i < anim.people.length; i++) {
    const p = anim.people[i];

    if (p.fallen) {
      p.root.rotation.x += (Math.PI / 2 - p.root.rotation.x) * Math.min(1, dt * 6);
      if (p.fallDir !== undefined) p.root.rotation.z += (p.fallDir - p.root.rotation.z) * Math.min(1, dt * 6);
      p.root.position.y = 0;
      continue;
    }

    p.root.position.x = desired[i].x;
    p.root.position.z = desired[i].z;

    // walking gait: swing legs/arms alternately and bounce the body
    const moving = p.speed > 0.05;
    p.gait += dt * (moving ? 7 + p.speed * 2.5 : 0);
    const sw = Math.sin(p.gait) * (moving ? 0.5 : 0);
    const u = p.root.userData;
    if (u.legL && u.legR) {
      u.legL.rotation.x = sw;
      u.legR.rotation.x = -sw;
    }
    if (u.armL && u.armR) {
      u.armL.rotation.x = -sw * 0.8;
      u.armR.rotation.x = sw * 0.8;
    }
    p.root.position.y = moving ? Math.abs(Math.sin(p.gait)) * 0.045 : 0;
  }

  // Galloping / running horses in the farm
  if (anim.horses && anim.horses.length) {
    for (const h of anim.horses) {
      const target = h.path[h.idx];
      const pos = h.root.position;
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 2.5) {
        h.idx = (h.idx + 1) % h.path.length;
      }
      const dirX = dx / (dist || 1);
      const dirZ = dz / (dist || 1);
      pos.x += dirX * h.speed * dt;
      pos.z += dirZ * h.speed * dt;

      // Smooth heading rotation
      const targetRot = Math.atan2(dirX, dirZ) - Math.PI / 2;
      let dRot = targetRot - h.root.rotation.y;
      while (dRot > Math.PI) dRot -= Math.PI * 2;
      while (dRot < -Math.PI) dRot += Math.PI * 2;
      h.root.rotation.y += dRot * Math.min(1, dt * 4);

      // Gallop stride animation
      h.gait += dt * (h.speed * 2.2);
      const strideF = Math.sin(h.gait) * 0.65;
      const strideB = Math.sin(h.gait + 1.2) * 0.65;
      const u = h.root.userData as {
        legFL?: THREE.Group;
        legFR?: THREE.Group;
        legBL?: THREE.Group;
        legBR?: THREE.Group;
        head?: THREE.Group;
        tail?: THREE.Group;
      };
      if (u.legFL) u.legFL.rotation.z = strideF;
      if (u.legFR) u.legFR.rotation.z = -strideF * 0.85;
      if (u.legBL) u.legBL.rotation.z = strideB;
      if (u.legBR) u.legBR.rotation.z = -strideB * 0.85;
      if (u.tail) u.tail.rotation.y = Math.sin(h.gait * 0.7) * 0.25;
      if (u.head) u.head.rotation.z = Math.sin(h.gait * 1.4) * 0.12;
      pos.y = Math.abs(Math.sin(h.gait)) * 0.16;
    }
  }
}

/* ── Statik şehir geometrisini birleştir ──
   Yol, kaldırım, ağaç, sokak mobilyası ve silüet hiç kıpırdamıyor ama her biri
   ayrı mesh olduğu için ayrı bir çizim çağrısına mal oluyordu. Aynı materyali
   kullananlar tek geometride toplanınca on binlerce çağrı birkaç yüze iniyor.

   Birleştirmenin bedeli görüş piramidi elemesi: birleşmiş mesh, parçalarından
   biri bile görünürse tamamen çiziliyor. Şehrin bütün statik geometrisi 200 bin
   üçgen civarında olduğu için bu takas rahatlıkla kârda — o kadar üçgeni her
   kare çizmek modern bir GPU için sorun değil, on bin çizim çağrısı ise CPU
   tarafında asıl darboğazdı.

   İki kademe var. Üst kademede sahnenin gerçekten sabit parçaları tek bir
   "static-city" grubunda toplanıyor. İmar modunda taşınabilen binalar ile ışık
   taşıyan lamba direkleri oraya giremez; onlar da kendi içlerinde, kendi yerel
   uzaylarında katlanıyor — grup hâlâ taşınıp silinebiliyor ama içindeki
   onlarca parça birkaç mesh'e iniyor. */

interface MergeBucket {
  material: THREE.Material;
  cast: boolean;
  receive: boolean;
  geoms: THREE.BufferGeometry[];
}

/** Alt ağacında ışık, örneklenmiş mesh, çok materyalli mesh ya da çalışma
 *  zamanında tek tek aranan bir işaret (pompa kimliği gibi) varsa katlanamaz. */
function foldable(
  root: THREE.Object3D,
  blockedMaterials: Set<THREE.Material>,
  keep?: Set<THREE.Object3D>,
): boolean {
  if (keep?.has(root)) return false;
  let ok = true;
  root.traverse((o) => {
    if (!ok) return;
    if (keep?.has(o)) {
      ok = false;
      return;
    }
    // Işık, örneklenmiş mesh, nokta bulutu ve çizgi katlanamaz: birleştirme
    // yalnızca mesh geometrisi topluyor, diğerleri sessizce kaybolurdu.
    const any = o as unknown as { isLight?: boolean; isInstancedMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean };
    if (any.isLight || any.isInstancedMesh || any.isPoints || any.isLine || any.isSprite) {
      ok = false;
      return;
    }
    if (o !== root && Object.keys(o.userData).length > 0) {
      ok = false;
      return;
    }
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && (Array.isArray(mesh.material) || blockedMaterials.has(mesh.material))) ok = false;
  });
  return ok;
}

/** Alt ağaçtaki meshleri materyal + gölge bayraklarına göre kovalara dağıtır. */
function collectMeshes(
  buckets: Map<string, MergeBucket>,
  root: THREE.Object3D,
  toLocal: THREE.Matrix4,
): number {
  let n = 0;
  const m = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as THREE.Material;
    const key = `${material.uuid}|${mesh.castShadow}|${mesh.receiveShadow}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material, cast: mesh.castShadow, receive: mesh.receiveShadow, geoms: [] };
      buckets.set(key, bucket);
    }
    m.multiplyMatrices(toLocal, mesh.matrixWorld);
    // geometriler havuzdan paylaşımlı: kopyala, yoksa dönüşüm kaynağı bozar
    bucket.geoms.push(mesh.geometry.clone().applyMatrix4(m));
    n++;
  });
  return n;
}

function flushBuckets(buckets: Map<string, MergeBucket>): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  for (const bucket of buckets.values()) {
    const geometry = bucket.geoms.length === 1 ? bucket.geoms[0] : mergeGeometries(bucket.geoms, false);
    if (!geometry) continue; // uyumsuz öznitelik seti: bu kovayı atla
    if (bucket.geoms.length > 1) for (const g of bucket.geoms) g.dispose();
    const mesh = new THREE.Mesh(geometry, bucket.material);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.receive;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    out.push(mesh);
  }
  return out;
}

/** Bir grubun içindeki hareketsiz parçaları grubun yerel uzayında katlar.
 *  Grup taşınmaya, döndürülmeye ve silinmeye devam edebilir. */
export function foldGroup(
  group: THREE.Object3D,
  blockedMaterials: Set<THREE.Material>,
  keep?: Set<THREE.Object3D>,
) {
  group.updateMatrixWorld(true);
  const toLocal = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map<string, MergeBucket>();
  const consumed: THREE.Object3D[] = [];

  for (const child of [...group.children]) {
    if (!foldable(child, blockedMaterials, keep)) continue;
    if (collectMeshes(buckets, child, toLocal)) consumed.push(child);
  }
  if (consumed.length < 2) return; // tek parçayı katlamanın kazancı yok

  const merged = flushBuckets(buckets);
  if (!merged.length) return;
  for (const child of consumed) group.remove(child);
  for (const mesh of merged) group.add(mesh);
}

function mergeStaticCity(parent: THREE.Group, anim: CityAnim) {
  // Şehir planı sıfırlandığında ikinci kez çağrılıyor: önceki turun ürettiği
  // birleşik geometriler artık kimsenin işine yaramaz, GPU tamponlarını bırak.
  const previous = parent.getObjectByName("static-city");
  if (previous) {
    previous.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    parent.remove(previous);
  }

  const moving = new Set<THREE.Object3D>();
  for (const c of anim.cars) moving.add(c.root);
  for (const p of anim.parkers) moving.add(p.root);
  for (const p of anim.people) moving.add(p.root);
  for (const h of anim.horses) moving.add(h.root);
  if (anim.bus) moving.add(anim.bus.root);

  // rengi her kare güncellenen trafik lambası materyalleri
  const blocked = new Set<THREE.Material>();
  for (const h of anim.sig.heads) {
    blocked.add(h.r);
    blocked.add(h.y);
    blocked.add(h.g);
  }

  const identity = new THREE.Matrix4();
  const buckets = new Map<string, MergeBucket>();
  const consumed: THREE.Object3D[] = [];
  const deferred: THREE.Object3D[] = [];

  for (const child of [...parent.children]) {
    if (moving.has(child)) continue;
    if (child.userData.buildingId || !foldable(child, blocked)) {
      deferred.push(child);
      continue;
    }
    child.updateMatrixWorld(true);
    if (collectMeshes(buckets, child, identity)) consumed.push(child);
  }

  const merged = flushBuckets(buckets);
  if (merged.length) {
    const group = new THREE.Group();
    group.name = "static-city";
    // Bu grup bir daha asla kıpırdamıyor: three.js'in her kare bütün alt ağacı
    // gezip dünya matrislerini tazelemesine gerek yok.
    group.matrixAutoUpdate = false;
    group.matrixWorldAutoUpdate = false;
    group.updateMatrix();
    group.updateMatrixWorld(true);
    for (const mesh of merged) group.add(mesh);
    for (const child of consumed) parent.remove(child);
    parent.add(group);
  }

  // taşınabilir binalar ve lamba direkleri: kendi içlerinde katlan
  for (const child of deferred) foldGroup(child, blocked);
}

/** Tek bir bina/ağaç/lamba grubunu kendi içinde katlar. mergeStaticCity yalnızca
 *  ilk kurulumda çalıştığı için sonradan eklenen ve şehir planı sıfırlandığında
 *  yeniden kurulan gruplar bu çağrı olmadan katlanmadan kalıyordu. */
export function foldBuilding(group: THREE.Object3D) {
  foldGroup(group, new Set());
}
