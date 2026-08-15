import * as THREE from "three";

const rng = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
};

function mat(color: number, rough = 0.75, metal = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

function box(
  w: number,
  h: number,
  d: number,
  m: THREE.Material,
  x: number,
  y: number,
  z: number,
  cast = true,
  receive = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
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
  seg = 12,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function planeY(w: number, d: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  return mesh;
}

const FACADE = [0xe8ddd0, 0xd9cfc2, 0xc8bdb0, 0xb8c4c8, 0xd4c8b8, 0xc0c8c4, 0xe0d4c4, 0xb0a898];
const ACCENT = [0x8b4513, 0x5d4037, 0x37474f, 0x6d4c41, 0x455a64, 0x795548];
const ROOF = [0x3d4450, 0x4a3728, 0x5c4033, 0x2c3540, 0x6b3a2a];
const CAR = [
  0xc0392b, 0x2980b9, 0xf39c12, 0x27ae60, 0x8e44ad, 0x1abc9c, 0x34495e, 0xecf0f1,
  0xe67e22, 0x2c3e50, 0xbdc3c7, 0x7f8c8d, 0x0d47a1, 0x6d4c41, 0xaa00ff, 0x00897b,
  0xc62828, 0x1565c0, 0x37474f, 0x5d4037,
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
  buildings: Map<string, BuildingInfo>;
  blocksGroup: THREE.Group | null;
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
  type?: "building" | "parking";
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
    buildings: new Map(),
    blocksGroup: null,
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
  placeBus(parent, anim, rand);
  buildTrafficLights(parent, anim);
  buildSkyline(parent, rand);
  buildFootballField(parent);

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
    c.axis = "x";
    c.dir = newDir;
    c.root.position.z = lane;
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
    c.axis = "z";
    c.dir = newDir;
    c.root.position.x = lane;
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

function makeTurkishFlagTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 300;
  c.height = 200;
  const x = c.getContext("2d")!;
  x.fillStyle = "#E30A17";
  x.fillRect(0, 0, 300, 200);
  // crescent: official proportions (white disc r=G/2, carve disc offset G/2,
  // star outer r=G/4 at distance G) — crescent tilted 90° as requested
  x.save();
  x.translate(50, 100);
  x.rotate((90 * Math.PI) / 180);
  x.translate(-50, -100);
  x.fillStyle = "#ffffff";
  x.beginPath();
  x.arc(50, 100, 50, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#E30A17";
  x.beginPath();
  x.arc(100, 100, 50, 0, Math.PI * 2);
  x.fill();
  x.restore();
  // star (realistic size + distance from the crescent)
  drawStar(x, 150, 100, 5, 25, 10);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  spikes: number,
  outer: number,
  inner: number,
) {
  let rot = -Math.PI / 2;
  const step = Math.PI / spikes;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(rot) * outer, cy + Math.sin(rot) * outer);
  for (let i = 0; i < spikes; i++) {
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * inner, cy + Math.sin(rot) * inner);
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * outer, cy + Math.sin(rot) * outer);
  }
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
}

// hang a Turkish flag banner on a building's blank facade (local -x face)
function addTurkishFlag(g: THREE.Group, bw: number, h: number) {
  const H = Math.min(h - 4, 3.6);
  const W = H * 1.5;
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshStandardMaterial({
      map: makeTurkishFlagTexture(),
      side: THREE.DoubleSide,
      roughness: 0.85,
    }),
  );
  flag.position.set(-bw / 2 - 0.08, h - H / 2 - 1.2, 0);
  flag.rotation.y = -Math.PI / 2;
  flag.castShadow = false;
  g.add(flag);
}

// full-facade Turkish flag with crescent on TOP and star on the BOTTOM
function makeTurkishFlagVertTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 200;
  c.height = 300;
  const x = c.getContext("2d")!;
  x.fillStyle = "#E30A17";
  x.fillRect(0, 0, 200, 300);
  // crescent on TOP, star BELOW, official proportions, crescent tilted 90°
  x.save();
  x.translate(100, 105);
  x.rotate(0);
  x.translate(-100, -105);
  x.fillStyle = "#ffffff";
  x.beginPath();
  x.arc(100, 105, 50, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = "#E30A17";
  x.beginPath();
  x.arc(100, 155, 50, 0, Math.PI * 2);
  x.fill();
  x.restore();
  // star below, realistic size and distance (centre 100 px below the crescent)
  drawStar(x, 100, 205, 5, 25, 10);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addTurkishFlagFull(g: THREE.Group, bw: number, bd: number, h: number) {
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(bw * 0.96, h * 0.96),
    new THREE.MeshStandardMaterial({
      map: makeTurkishFlagVertTexture(),
      side: THREE.DoubleSide,
      roughness: 0.85,
    }),
  );
  flag.position.set(0, h / 2, -bd / 2 - 0.06);
  flag.rotation.y = Math.PI;
  flag.castShadow = false;
  g.add(flag);
}

// enclose a parcel rectangle with a wooden fence + a gate on the south side
function addPlotFence(g: THREE.Group, r: { x0: number; x1: number; z0: number; z1: number }) {
  const post = mat(0x6d4c41, 0.8);
  const rail = mat(0x8d6e63, 0.85);
  const gateM = mat(0x5d4037, 0.8);
  const x0 = r.x0;
  const x1 = r.x1;
  const z0 = r.z0;
  const z1 = r.z1;
  const GAP = 4;
  const gapCx = gapCenter(x0, x1);

  const postsX = (z: number) => {
    for (let x = x0; x <= x1 + 0.01; x += 6) g.add(box(0.3, 1.8, 0.3, post, x, 0.9, z));
  };
  const postsZ = (x: number) => {
    for (let z = z0; z <= z1 + 0.01; z += 6) g.add(box(0.3, 1.8, 0.3, post, x, 0.9, z));
  };
  const railX = (xs: number, xe: number, z: number) => {
    const len = xe - xs;
    if (len <= 0) return;
    const cx = (xs + xe) / 2;
    g.add(box(len, 0.12, 0.12, rail, cx, 0.6, z));
    g.add(box(len, 0.12, 0.12, rail, cx, 1.4, z));
  };
  const railZ = (zs: number, ze: number, x: number) => {
    const len = ze - zs;
    if (len <= 0) return;
    const cz = (zs + ze) / 2;
    g.add(box(0.12, 0.12, len, rail, x, 0.6, cz));
    g.add(box(0.12, 0.12, len, rail, x, 1.4, cz));
  };

  // south side (gate gap in the middle)
  postsX(z0);
  railX(x0, gapCx - GAP / 2, z0);
  railX(gapCx + GAP / 2, x1, z0);
  // north side
  postsX(z1);
  railX(x0, x1, z1);
  // west + east sides
  postsZ(x0);
  railZ(z0, z1, x0);
  postsZ(x1);
  railZ(z0, z1, x1);

  // gate: two pillars + two leaves
  g.add(box(0.4, 2.2, 0.4, post, gapCx - GAP / 2, 1.1, z0));
  g.add(box(0.4, 2.2, 0.4, post, gapCx + GAP / 2, 1.1, z0));
  const leafW = GAP / 2 - 0.2;
  g.add(box(leafW, 1.7, 0.12, gateM, gapCx - GAP / 4, 0.95, z0 + 0.12));
  g.add(box(leafW, 1.7, 0.12, gateM, gapCx + GAP / 4, 0.95, z0 + 0.12));
}

function gapCenter(a: number, b: number): number {
  return (a + b) / 2;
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
  anim.colliders = anim.colliders.filter((c) => c.id !== b.id);
  if (b.deleted) return;
  // parking lots don't block vehicles from driving over them
  if (b.type === "parking") return;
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
  const asphalt = mat(0x2b3036, 0.95);
  const line = mat(0xe8e4da, 0.7);
  line.emissive = new THREE.Color(0x222222);
  line.emissiveIntensity = 0.05;

  // Ground asphalt pad
  g.add(planeY(padW, padD, asphalt, 0, 0.013, 0));

  // Outer border lines
  g.add(planeY(padW, 0.12, line, 0, 0.02, -padD / 2));
  g.add(planeY(padW, 0.12, line, 0, 0.02, padD / 2));
  g.add(planeY(0.12, padD, line, -padW / 2, 0.02, 0));
  g.add(planeY(0.12, padD, line, padW / 2, 0.02, 0));

  // Parking sign with "P"
  const signPole = box(0.12, 2.4, 0.12, mat(0x444444, 0.8), -padW / 2 + 0.6, 1.2, -padD / 2 + 0.6);
  g.add(signPole);
  const pSign = box(0.7, 0.7, 0.1, mat(0x1976d2, 0.5), -padW / 2 + 0.6, 2.4, -padD / 2 + 0.6);
  g.add(pSign);

  // Divider lines between parking bays
  const rowSpacing = padD / rowCount;
  for (let r = 0; r < rowCount; r++) {
    const rowZ = -padD / 2 + (r + 0.5) * rowSpacing;
    for (let i = 0; i <= carsPerRow; i++) {
      const bayX = -padW / 2 + (i * padW) / carsPerRow;
      g.add(planeY(0.08, rowSpacing * 0.8, line, bayX, 0.02, rowZ));
    }
  }

  return g;
}

export function registerParkingSpots(anim: CityAnim) {
  const spots: { x: number; z: number; ry: number }[] = [];
  // default lot
  const cx = 12, cz = -4.5;
  const rows = [cz - 7.5, cz - 4.5, cz - 1.5, cz + 1.5];
  const faces = [-Math.PI / 2, Math.PI / 2];
  for (let r = 0; r < rows.length; r++) {
    for (let i = 0; i < 4; i++) {
      spots.push({ x: cx - 3 + i * 2, z: rows[r], ry: faces[r % 2] });
    }
  }
  // custom lots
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
  b.x += dx;
  b.z += dz;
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
  const bInfo: BuildingInfo = {
    id,
    x,
    z,
    w,
    d,
    face: 0,
    seed,
    type: "building",
  };
  const grp = makeBuilding(bInfo, seed, rng(seed), false);
  grp.userData.buildingId = id;
  bInfo.group = grp;
  anim.blocksGroup.add(grp);
  anim.buildings.set(id, bInfo);
  updateBuildingCollider(anim, bInfo);
  saveCityBuildings(anim);
  return bInfo;
}

export function addCustomParkingLot(anim: CityAnim, x: number, z: number, capacity = 8): BuildingInfo | null {
  if (!anim.blocksGroup) return null;
  const id = "lot_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  const carsPerRow = 4;
  const rowCount = Math.max(1, Math.ceil(capacity / carsPerRow));
  const w = 9.2;
  const d = rowCount * 5.2;
  const bInfo: BuildingInfo = {
    id,
    x,
    z,
    w,
    d,
    face: 0,
    seed: 0,
    type: "parking",
    capacity,
  };
  const grp = makeCustomParkingLot(bInfo);
  bInfo.group = grp;
  anim.blocksGroup.add(grp);
  anim.buildings.set(id, bInfo);
  registerParkingSpots(anim);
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
  }
}

function buildBlocks(g: THREE.Group, rand: () => number, anim: CityAnim) {
  anim.blocksGroup = g;
  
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
      } else {
        grp = makeBuilding(bInfo, b.seed, rng(b.seed), b.flag);
      }
      grp.userData.buildingId = b.id;
      bInfo.group = grp;
      g.add(grp);
      anim.buildings.set(b.id, bInfo);
      updateBuildingCollider(anim, bInfo);
    }
    registerParkingSpots(anim);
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
  const A11P2 = { x0: -137, x1: -17.6, z0: 17.2, z1: 85 };
  const inA11P2 = (lot: Lot) =>
    lot.x >= A11P2.x0 && lot.x <= A11P2.x1 && lot.z >= A11P2.z0 && lot.z <= A11P2.z1;

  // Ada 10 — the football stadium plot; clear all buildings so the pitch fits
  const ADA10 = { x0: 20, x1: 120, z0: -175, z1: -75 };
  const inAda10 = (lot: Lot) =>
    lot.x >= ADA10.x0 && lot.x <= ADA10.x1 && lot.z >= ADA10.z0 && lot.z <= ADA10.z1;

  // find the building nearest the requested flag location (world 22,16)
  const FLAG_AT = { x: 22, z: 16 };
  let flagIdx = -1;
  let flagDist = Infinity;
  for (let i = 0; i < lots.length; i++) {
    if (hitsRoad(lots[i]) || inA11P2(lots[i]) || inAda10(lots[i])) continue;
    const d = Math.hypot(lots[i].x - FLAG_AT.x, lots[i].z - FLAG_AT.z);
    if (d < flagDist) {
      flagDist = d;
      flagIdx = i;
    }
  }

  for (let i = 0; i < lots.length; i++) {
    if (hitsRoad(lots[i]) || inA11P2(lots[i]) || inAda10(lots[i])) continue;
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
    g.add(grp);
    anim.buildings.set(id, bInfo);
    updateBuildingCollider(anim, bInfo);
  }

  addPlotFence(g, A11P2);
  buildFarm(g, A11P2);
}

// ── Farm with colored ground, crop rows, and animals ──

function buildFarm(g: THREE.Group, r: { x0: number; x1: number; z0: number; z1: number }) {
  const cx = (r.x0 + r.x1) / 2;
  const cz = (r.z0 + r.z1) / 2;
  const fw = r.x1 - r.x0;
  const fd = r.z1 - r.z0;

  // 1) Farm ground — earthy brown field
  const farmGround = new THREE.MeshStandardMaterial({
    color: 0x8B7355,
    roughness: 0.95,
    metalness: 0,
  });
  farmGround.polygonOffset = true;
  farmGround.polygonOffsetFactor = 1;
  farmGround.polygonOffsetUnits = 1;
  g.add(planeY(fw - 1, fd - 1, farmGround, cx, 0.02, cz));

  // 2) Crop rows (lighter stripes)
  const cropMat = new THREE.MeshStandardMaterial({
    color: 0x9AAF5E,
    roughness: 0.9,
    metalness: 0,
  });
  const rowW = 1.8;
  const rowGap = 4;
  // Left half: crop field rows
  for (let x = r.x0 + 6; x < cx - 10; x += rowGap) {
    const rowLen = fd * 0.6;
    const rowMesh = new THREE.Mesh(
      new THREE.BoxGeometry(rowW, 0.15, rowLen),
      cropMat,
    );
    rowMesh.position.set(x, 0.08, cz + 5);
    rowMesh.receiveShadow = true;
    g.add(rowMesh);
  }

  // 3) Hay bales (scattered)
  const hayMat = mat(0xD4A840, 0.85);
  const hayPositions = [
    { x: r.x0 + 12, z: r.z0 + 10 },
    { x: r.x0 + 16, z: r.z0 + 10 },
    { x: r.x0 + 14, z: r.z0 + 14 },
    { x: r.x1 - 15, z: r.z1 - 12 },
    { x: r.x1 - 20, z: r.z1 - 10 },
  ];
  for (const hp of hayPositions) {
    g.add(cyl(1.2, 1.2, 1.0, hayMat, hp.x, 0.5, hp.z, 16));
  }

  // 4) Animals — Cows
  const cowPositions = [
    { x: cx + 15, z: cz - 8, ry: 0.3 },
    { x: cx + 20, z: cz - 3, ry: -0.5 },
    { x: cx + 10, z: cz + 5, ry: 1.2 },
    { x: cx + 25, z: cz + 10, ry: -0.8 },
    { x: cx + 18, z: cz + 15, ry: 0.6 },
  ];
  for (const cp of cowPositions) {
    g.add(makeCowModel(cp.x, cp.z, cp.ry));
  }

  // 5) Animals — Sheep
  const sheepPositions = [
    { x: cx - 5, z: cz + 15, ry: 0.4 },
    { x: cx - 8, z: cz + 18, ry: -0.7 },
    { x: cx - 3, z: cz + 20, ry: 1.0 },
    { x: cx + 2, z: cz + 22, ry: -0.3 },
    { x: cx - 10, z: cz + 25, ry: 0.8 },
    { x: cx - 6, z: cz + 28, ry: -1.1 },
  ];
  for (const sp of sheepPositions) {
    g.add(makeSheepModel(sp.x, sp.z, sp.ry));
  }

  // 6) Animals — Chickens
  const chickenPositions = [
    { x: r.x0 + 25, z: cz, ry: 0.5 },
    { x: r.x0 + 28, z: cz + 2, ry: -0.4 },
    { x: r.x0 + 23, z: cz + 3, ry: 1.1 },
    { x: r.x0 + 30, z: cz - 1, ry: -0.9 },
    { x: r.x0 + 26, z: cz + 5, ry: 0.2 },
    { x: r.x0 + 32, z: cz + 4, ry: -0.6 },
    { x: r.x0 + 27, z: cz - 3, ry: 0.7 },
  ];
  for (const ch of chickenPositions) {
    g.add(makeChickenModel(ch.x, ch.z, ch.ry));
  }

  // 7) Water trough
  const troughMat = mat(0x5D4037, 0.8);
  const waterMat = mat(0x4FC3F7, 0.3, 0.1);
  const trough = new THREE.Group();
  trough.add(box(3, 0.6, 1, troughMat, 0, 0.3, 0));
  trough.add(box(2.6, 0.1, 0.6, waterMat, 0, 0.55, 0));
  trough.position.set(cx + 15, 0, cz - 15);
  g.add(trough);

  // 8) A small barn/shed
  const barnWall = mat(0x8B0000, 0.85);
  const barnRoof = mat(0x4A3728, 0.9);
  const barnDoor = mat(0x5D4037, 0.8);
  const barn = new THREE.Group();
  barn.add(box(8, 5, 6, barnWall, 0, 2.5, 0));
  // Roof (triangular prism approximation using a rotated box)
  const roofMesh = box(9, 0.3, 7.2, barnRoof, 0, 5.2, 0);
  barn.add(roofMesh);
  const roofL = box(5.2, 0.3, 7.2, barnRoof, -1.8, 5.8, 0);
  roofL.rotation.z = 0.45;
  barn.add(roofL);
  const roofR = box(5.2, 0.3, 7.2, barnRoof, 1.8, 5.8, 0);
  roofR.rotation.z = -0.45;
  barn.add(roofR);
  // Door
  barn.add(box(2, 3.5, 0.2, barnDoor, 0, 1.75, -3.1));
  barn.position.set(r.x1 - 12, 0, r.z0 + 12);
  g.add(barn);
}

function makeCowModel(x: number, z: number, ry: number): THREE.Group {
  const cow = new THREE.Group();
  const bodyMat = mat(0xF5F5F5, 0.85);
  const spotMat = mat(0x2C2C2C, 0.85);
  const legMat = mat(0xF5F5F5, 0.8);
  const headMat = mat(0xF5F5F5, 0.85);
  const noseMat = mat(0xFFB6C1, 0.7);

  // Body
  cow.add(box(2.2, 1.4, 1.2, bodyMat, 0, 1.4, 0));
  // Spots
  cow.add(box(0.7, 0.5, 0.6, spotMat, -0.4, 1.7, 0.35));
  cow.add(box(0.5, 0.4, 0.5, spotMat, 0.5, 1.5, -0.3));
  // Head
  cow.add(box(0.7, 0.7, 0.7, headMat, 1.3, 1.8, 0));
  // Nose
  cow.add(box(0.4, 0.3, 0.4, noseMat, 1.7, 1.6, 0));
  // Legs
  cow.add(box(0.25, 0.7, 0.25, legMat, -0.7, 0.35, 0.35));
  cow.add(box(0.25, 0.7, 0.25, legMat, -0.7, 0.35, -0.35));
  cow.add(box(0.25, 0.7, 0.25, legMat, 0.7, 0.35, 0.35));
  cow.add(box(0.25, 0.7, 0.25, legMat, 0.7, 0.35, -0.35));
  // Tail
  cow.add(cyl(0.04, 0.02, 1.2, spotMat, -1.3, 1.6, 0, 6));

  cow.position.set(x, 0, z);
  cow.rotation.y = ry;
  return cow;
}

function makeSheepModel(x: number, z: number, ry: number): THREE.Group {
  const sheep = new THREE.Group();
  const woolMat = mat(0xFAFAFA, 0.95);
  const faceMat = mat(0x3E3E3E, 0.85);
  const legMat = mat(0x3E3E3E, 0.8);

  // Fluffy body (sphere-ish)
  const bodyGeo = new THREE.SphereGeometry(0.7, 10, 8);
  bodyGeo.scale(1.3, 0.9, 1.0);
  const body = new THREE.Mesh(bodyGeo, woolMat);
  body.position.set(0, 1.0, 0);
  body.castShadow = true;
  sheep.add(body);

  // Head
  sheep.add(box(0.4, 0.45, 0.4, faceMat, 0.9, 1.1, 0));
  // Legs
  sheep.add(box(0.15, 0.5, 0.15, legMat, -0.4, 0.25, 0.3));
  sheep.add(box(0.15, 0.5, 0.15, legMat, -0.4, 0.25, -0.3));
  sheep.add(box(0.15, 0.5, 0.15, legMat, 0.4, 0.25, 0.3));
  sheep.add(box(0.15, 0.5, 0.15, legMat, 0.4, 0.25, -0.3));

  sheep.position.set(x, 0, z);
  sheep.rotation.y = ry;
  return sheep;
}

function makeChickenModel(x: number, z: number, ry: number): THREE.Group {
  const chicken = new THREE.Group();
  const bodyMat = mat(0xD2691E, 0.85);
  const headMat = mat(0xD2691E, 0.85);
  const beakMat = mat(0xFFA500, 0.7);
  const combMat = mat(0xFF0000, 0.7);
  const legMat = mat(0xFFA500, 0.75);

  // Body
  const bodyGeo = new THREE.SphereGeometry(0.3, 8, 6);
  bodyGeo.scale(1.2, 1.0, 0.9);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.set(0, 0.45, 0);
  body.castShadow = true;
  chicken.add(body);

  // Head
  const headGeo = new THREE.SphereGeometry(0.15, 8, 6);
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.set(0.35, 0.65, 0);
  head.castShadow = true;
  chicken.add(head);

  // Beak
  chicken.add(box(0.12, 0.06, 0.06, beakMat, 0.52, 0.62, 0));
  // Comb
  chicken.add(box(0.08, 0.1, 0.06, combMat, 0.35, 0.78, 0));
  // Legs
  chicken.add(cyl(0.02, 0.02, 0.2, legMat, -0.08, 0.1, 0, 4));
  chicken.add(cyl(0.02, 0.02, 0.2, legMat, 0.08, 0.1, 0, 4));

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
    new THREE.PlaneGeometry(bw * 0.55, 0.55),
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
    new THREE.CircleGeometry(1.2, 24),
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
    [-5.5, 7.0], [5.5, 7.0], [-6, 10.2], [6, 10.2],
     [-19.2, 18], [12, 18], [-20, 18], [20, 18],
     [-5.5, 30], [5.5, 30], [-18, 30], [18, 30],
     [-19.2, 6], [12, 6], [-22, 22], [22, 22],
    [-8, -10], [8, -10],
    [-28 * S, 10.4], [28 * S, 10.4], [-28 * S, 40 * S], [28 * S, 40 * S],
    [0, 48 * S], [-40 * S, 10.4], [40 * S, 10.4], [0, -18 * S],
  ];
  for (let i = 0; i < lamps.length; i++) {
    const [x, z] = lamps[i];
    const lg = new THREE.Group();
    lg.add(cyl(0.07, 0.1, 3.8, pole, 0, 1.9, 0, 8));
    lg.add(box(0.08, 0.08, 0.85, pole, 0, 3.75, 0.35, false, false));
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), head);
    bulb.position.set(0, 3.65, 0.75);
    lg.add(bulb);
    lg.position.set(x, 0, z);
    g.add(lg);
    if (i < 8) {
      const pl = new THREE.PointLight(0xffe0a0, 0.55, 12, 2);
      pl.position.set(x, 3.5, z + 0.7);
      g.add(pl);
    }
  }

  const bin = mat(0x455a64, 0.5, 0.4);
  for (const [x, z] of [
     [-4.5, 5.5], [4.5, 5.5], [-8, 9.5], [8, 9.5], [-19.2, 18], [15, 18],
    [-28 * S, 16], [28 * S, 16],
  ] as const) {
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
    [-9, 4.2], [9, 4.2], [-11, 1], [11, 1],      [-10, -4], [18, -10],
     [-14, 8], [14, 8], [-8, 18], [8, 18],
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
    spots.push([sx, 18.5, 0]);
    spots.push([sx, 30.5 * S / 2, rand() > 0.5 ? 1 : 0]);
    spots.push([sx, 48 * S, 0]);
  }
  for (const z of [-8, 2, 10, 26, 38, 60, -30]) {
    const sz = Math.abs(z) > 20 ? z * S / 2.5 : z;
    spots.push([-31 * S / 2, sz, 0]);
    spots.push([31 * S / 2, sz, 0]);
    spots.push([-56 * S / 2, sz, 0]);
    spots.push([56 * S / 2, sz, 0]);
  }

  for (const [x, z, type] of spots) {
    // keep the central intersection (x=-14, z=14) clear of trees
    if (x > -20 && x < -7 && z > 7 && z < 19.5) continue;
    const t = new THREE.Group();
    if (type === 1) {
      t.add(cyl(0.09, 0.13, 1.2, trunk, 0, 0.6, 0, 8));
      for (let i = 0; i < 3; i++) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.55 - i * 0.12, 1.0, 10), pine);
        c.position.y = 1.15 + i * 0.55;
        c.castShadow = true;
        t.add(c);
      }
    } else {
      t.add(cyl(0.12, 0.16, 1.5, trunk, 0, 0.75, 0, 8));
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 10), leafA);
      canopy.position.y = 2.15;
      canopy.castShadow = true;
      t.add(canopy);
      const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), leafB);
      c2.position.set(0.45, 1.7, 0.2);
      c2.castShadow = true;
      t.add(c2);
      const c3 = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), leafA);
      c3.position.set(-0.4, 1.85, -0.25);
      c3.castShadow = true;
      t.add(c3);
    }
    t.position.set(x, 0, z);
    g.add(t);
  }
}

export function makeCar(color: number, kind = 0): THREE.Group {
  const g = new THREE.Group();
  let col = color;
  let L = 2.3, W = 1.12, hBody = 0.5;
  let cabLen = 1.15, cabH = 0.52, cabY = 0.95, bed = false, van = false, taxi = false, police = false;
  if (kind === 1) { L = 2.7; W = 1.16; hBody = 0.58; cabLen = 1.95; cabH = 0.95; cabY = 1.25; }
  else if (kind === 2) { L = 2.55; W = 1.22; hBody = 0.6; cabLen = 1.4; cabH = 0.6; cabY = 1.15; }
  else if (kind === 3) { L = 2.8; W = 1.16; hBody = 0.55; cabLen = 1.0; cabH = 0.6; cabY = 1.05; bed = true; }
  else if (kind === 4) { L = 2.95; W = 1.32; hBody = 0.72; cabLen = 1.75; cabH = 0.95; cabY = 1.4; }
  else if (kind === 5) { L = 3.4; W = 1.3; hBody = 0.72; cabLen = 2.7; cabH = 1.0; cabY = 1.32; van = true; }
  else if (kind === 6) { L = 2.5; W = 1.28; hBody = 0.4; cabLen = 1.5; cabH = 0.5; cabY = 0.85; }
  else if (kind === 7) { L = 2.5; W = 1.2; hBody = 0.5; cabLen = 1.4; cabH = 0.55; cabY = 1.0; taxi = true; col = 0xf1c40f; }
  else if (kind === 8) { L = 2.7; W = 1.2; hBody = 0.55; cabLen = 1.6; cabH = 0.6; cabY = 1.1; police = true; col = 0xf2f2f2; }

  const bodyM = mat(col, 0.35, 0.45);
  const dark = mat(0x1a1a1a, 0.6, 0.3);
  const chrome = mat(0xc0c0c0, 0.3, 0.85);
  const glassM = new THREE.MeshStandardMaterial({
    color: 0x9fd2ec,
    transparent: true,
    opacity: 0.5,
    metalness: 0.3,
    roughness: 0.08,
  });
  const wheelM = mat(0x111111, 0.9);

  // lower body + shoulder
  g.add(box(L, hBody, W, bodyM, 0, 0.42, 0));
  g.add(box(L * 0.98, hBody * 0.7, W * 0.95, bodyM, 0, 0.42 + hBody * 0.5, 0));

  if (bed) {
    // pickup: cabin up front, open bed at the back
    g.add(box(cabLen, cabH, W * 0.94, bodyM, -L * 0.26, cabY, 0));
    g.add(box(cabLen * 0.82, cabH * 0.7, W * 0.82, glassM, -L * 0.26, cabY + 0.04, 0, false, false));
    g.add(box(L * 0.52, 0.18, W * 0.96, mat(0x2b2b2b, 0.7), L * 0.22, 0.62, 0));
    g.add(box(L * 0.52, 0.42, 0.1, bodyM, L * 0.22, 0.8, W * 0.47));
    g.add(box(L * 0.52, 0.42, 0.1, bodyM, L * 0.22, 0.8, -W * 0.47));
    g.add(box(0.1, 0.5, W * 0.94, bodyM, -L * 0.02, 0.8, 0));
  } else if (van) {
    // continuous long greenhouse with big side windows
    g.add(box(L * 0.94, cabH, W * 0.92, bodyM, 0, cabY, 0));
    g.add(box(L * 0.88, cabH * 0.78, W * 0.82, glassM, 0, cabY + 0.03, 0, false, false));
    g.add(box(L * 0.96, 0.1, W * 0.9, bodyM, 0, cabY + cabH / 2 + 0.05, 0));
    g.add(box(0.1, cabH * 0.7, W * 0.8, glassM, L * 0.44, cabY, 0, false, false));
  } else {
    // cabin / greenhouse with glass
    g.add(box(cabLen, cabH, W * 0.92, bodyM, 0, cabY, 0));
    g.add(box(cabLen * 0.9, cabH * 0.78, W * 0.82, glassM, 0, cabY + 0.03, 0, false, false));
    g.add(box(cabLen * 0.96, 0.1, W * 0.9, bodyM, 0, cabY + cabH / 2 + 0.05, 0));
    // slanted windshield / rear glass
    g.add(box(0.12, cabH * 0.7, W * 0.8, glassM, cabLen / 2, cabY, 0, false, false));
    g.add(box(0.12, cabH * 0.7, W * 0.8, glassM, -cabLen / 2, cabY, 0, false, false));
  }

  if (taxi) {
    g.add(box(0.34, 0.14, 0.5, dark, 0, cabY + cabH + 0.12, 0, false, false));
    const sig = mat(0xffe082, 0.2);
    sig.emissive = new THREE.Color(0xffd54f);
    sig.emissiveIntensity = 0.6;
    g.add(box(0.3, 0.08, 0.42, sig, 0, cabY + cabH + 0.22, 0, false, false));
  }
  if (police) {
    g.add(box(0.5, 0.14, 0.26, dark, 0, cabY + cabH + 0.1, 0, false, false));
    const rl = mat(0xff1744, 0.4);
    rl.emissive = new THREE.Color(0xff1744);
    rl.emissiveIntensity = 0.8;
    const bl = mat(0x2979ff, 0.4);
    bl.emissive = new THREE.Color(0x2979ff);
    bl.emissiveIntensity = 0.8;
    // roof light bar: rotated 90° and shifted to the right side of the roof
    const bar = new THREE.Group();
    bar.add(box(0.24, 0.1, 0.26, rl, -0.13, 0, 0, false, false));
    bar.add(box(0.24, 0.1, 0.26, bl, 0.13, 0, 0, false, false));
    bar.rotation.y = Math.PI / 2;
    bar.position.set(0, cabY + cabH + 0.2, 0.22);
    g.add(bar);
    g.add(box(L * 0.22, hBody * 0.9, 0.04, dark, 0.4, 0.45, W / 2 + 0.01, false, false));
    g.add(box(L * 0.22, hBody * 0.9, 0.04, dark, 0.4, 0.45, -W / 2 - 0.01, false, false));
  }

  // hood / trunk caps
  g.add(box(L * 0.22, 0.14, W * 0.96, bodyM, L * 0.42, 0.42 + hBody * 0.55, 0));
  g.add(box(L * 0.22, 0.14, W * 0.96, bodyM, -L * 0.42, 0.42 + hBody * 0.55, 0));

  // headlights + tail lights
  const hl = mat(0xfff8e1, 0.3);
  hl.emissive = new THREE.Color(0xffe082);
  hl.emissiveIntensity = 0.5;
  g.add(box(0.08, 0.14, 0.3, hl, L / 2 + 0.02, 0.5, 0.34, false, false));
  g.add(box(0.08, 0.14, 0.3, hl, L / 2 + 0.02, 0.5, -0.34, false, false));
  g.userData.hlMat = hl;
  const tl = mat(0xc62828, 0.4);
  tl.emissive = new THREE.Color(0xff1744);
  tl.emissiveIntensity = 0.4;
  g.add(box(0.07, 0.14, 0.3, tl, -L / 2 - 0.02, 0.52, 0.34, false, false));
  g.add(box(0.07, 0.14, 0.3, tl, -L / 2 - 0.02, 0.52, -0.34, false, false));

  // bumpers + mirrors
  g.add(box(0.16, 0.2, W * 0.96, dark, L / 2 + 0.04, 0.3, 0, false, false));
  g.add(box(0.16, 0.2, W * 0.96, dark, -L / 2 - 0.04, 0.3, 0, false, false));
  g.add(box(0.1, 0.1, 0.06, dark, cabLen / 2 - 0.1, cabY + 0.05, W / 2 + 0.02, false, false));
  g.add(box(0.1, 0.1, 0.06, dark, cabLen / 2 - 0.1, cabY + 0.05, -W / 2 - 0.02, false, false));

  // wheels with arches
  const wx = L / 2 - 0.45;
  const wz = W / 2 - 0.04;
  for (const [sx, sz] of [[wx, wz], [wx, -wz], [-wx, wz], [-wx, -wz]] as const) {
    g.add(box(0.5, 0.18, 0.12, dark, sx, 0.4, sz > 0 ? W / 2 + 0.02 : -W / 2 - 0.02, false, false));
    const wh = cyl(0.29, 0.29, 0.2, wheelM, sx, 0.29, sz, 16);
    wh.rotation.x = Math.PI / 2;
    g.add(wh);
    const rim = cyl(0.15, 0.15, 0.22, chrome, sx, 0.29, sz, 10);
    rim.rotation.x = Math.PI / 2;
    g.add(rim);
  }

  // headlight beams (subtle volumetric glow)
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff2c0,
    transparent: true,
    opacity: 0.09,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beams: THREE.Object3D[] = [];
  for (const sz of [0.34, -0.34]) {
    const beam = new THREE.Mesh(new THREE.ConeGeometry(0.5, 3.0, 14, 1, true), beamMat);
    beam.rotation.z = Math.PI / 2;
    beam.position.set(L / 2 + 1.5, 0.5, sz);
    g.add(beam);
    beams.push(beam);
  }
  g.userData.beams = beams;

  // under shadow
  const sh = new THREE.Mesh(
    new THREE.CircleGeometry(L * 0.5, 16),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22 }),
  );
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.02;
  sh.scale.set(1, 0.55, 1);
  g.add(sh);

  return g;
}

// turn a car's headlights (emissive lamps + beams) on/off
export function setHeadlights(car: THREE.Object3D, on: boolean) {
  const ud = car.userData as { hlMat?: THREE.MeshStandardMaterial; beams?: THREE.Object3D[] };
  if (ud.hlMat) ud.hlMat.emissiveIntensity = on ? 0.5 : 0.0;
  if (ud.beams) for (const b of ud.beams) b.visible = on;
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
    const beam = new THREE.Mesh(new THREE.ConeGeometry(0.8, 4.5, 14, 1, true), beamMat);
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
  for (let i = 0; i < 12; i++) {
    const car = makeCar(CAR[Math.floor(rand() * CAR.length)], Math.floor(rand() * 9));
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
    });
  }
  // EW Main Road (z = 14)
  for (let i = 0; i < 10; i++) {
    const car = makeCar(CAR[Math.floor(rand() * CAR.length)], Math.floor(rand() * 9));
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
    });
  }
  // Outer NS Roads (x = -28*S and x = 28*S)
  for (let i = 0; i < 8; i++) {
    const car = makeCar(CAR[Math.floor(rand() * CAR.length)], Math.floor(rand() * 9));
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
    });
  }
}



function buildParkingLot(g: THREE.Group, anim: CityAnim) {
  // bigger parking lot on the empty green land to the right (east) of the shop
  const cx = 12;
  const cz = -4.5;
  const padW = 9;
  const padD = 15;
  const asphalt = mat(0x2f343a, 0.95);
  g.add(planeY(padW, padD, asphalt, cx, 0.012, cz));
  const line = mat(0xe8e4da, 0.7);
  line.emissive = new THREE.Color(0x222222);
  line.emissiveIntensity = 0.05;
  g.add(planeY(padW, 0.1, line, cx, 0.02, cz - padD / 2));
  g.add(planeY(padW, 0.1, line, cx, 0.02, cz + padD / 2));
  g.add(planeY(0.1, padD, line, cx - padW / 2, 0.02, cz));
  g.add(planeY(0.1, padD, line, cx + padW / 2, 0.02, cz));
  g.add(planeY(padW - 1, 0.08, line, cx, 0.02, cz));

  const spots: { x: number; z: number; ry: number }[] = [];
  const rows = [cz - 7.5, cz - 4.5, cz - 1.5, cz + 1.5];
  const faces = [-Math.PI / 2, Math.PI / 2];
  for (let r = 0; r < rows.length; r++) {
    for (let i = 0; i < 4; i++) {
      const x = cx - 3 + i * 2;
      spots.push({ x, z: rows[r], ry: faces[r % 2] });
      g.add(planeY(0.08, 4.4, line, x - 1.5, 0.02, rows[r]));
    }
  }
  anim.parkingSpots = spots;
}

function makePedestrian(seed: number, rand: () => number): THREE.Group {
  const g = new THREE.Group();
  const skins = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0xd4a574];
  const shirts = [0x3498db, 0xe74c3c, 0x2ecc71, 0x9b59b6, 0xf39c12, 0x1abc9c, 0xecf0f1, 0x34495e];
  const pants = [0x2c3e50, 0x1a237e, 0x3e2723, 0x37474f, 0x4a148c, 0x5d4037];
  const hairs = [0x1a1a1a, 0x3e2723, 0x5d4037, 0xd4a574, 0x8d6e63, 0x212121];

  const skin = skins[seed % skins.length];
  const shirt = shirts[Math.floor(rand() * shirts.length)];
  const pant = pants[seed % pants.length];
  const hair = hairs[seed % hairs.length];
  const skinM = mat(skin, 0.72);
  const shirtM = mat(shirt, 0.68);
  const pantsM = mat(pant, 0.78);
  const shoeM = mat(0x1a1a1a, 0.55, 0.1);
  const hairM = mat(hair, 0.88);

  const s = 0.92 + (seed % 5) * 0.03;

  // legs (pivot at hip so they can swing while walking)
  const legL = new THREE.Group();
  const legR = new THREE.Group();
  for (const [i, lx] of [-0.12, 0.12].entries()) {
    const leg = i === 0 ? legL : legR;
    leg.position.set(lx * s, 0.72, 0);
    leg.add(cyl(0.07, 0.08, 0.55, pantsM, 0, -0.27, 0, 8));
    leg.add(box(0.14, 0.1, 0.28, shoeM, 0, -0.66, 0.04));
    g.add(leg);
  }
  // hips + torso
  g.add(box(0.38 * s, 0.22, 0.22, pantsM, 0, 0.78, 0));
  g.add(box(0.42 * s, 0.55, 0.26, shirtM, 0, 1.2, 0));
  // arms (pivot at shoulder)
  const armL = new THREE.Group();
  const armR = new THREE.Group();
  for (const side of [-1, 1]) {
    const arm = side < 0 ? armL : armR;
    arm.position.set(side * 0.28 * s, 1.39, 0);
    arm.add(cyl(0.055, 0.06, 0.48, shirtM, 0, -0.24, 0, 8));
    arm.add(cyl(0.05, 0.05, 0.12, skinM, 0, -0.54, 0.02, 8));
    arm.rotation.z = side * 0.12;
    g.add(arm);
  }
  g.userData.legL = legL;
  g.userData.legR = legR;
  g.userData.armL = armL;
  g.userData.armR = armR;
  // neck + head
  g.add(cyl(0.08, 0.09, 0.12, skinM, 0, 1.55, 0, 8));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 12), skinM);
  head.position.y = 1.78;
  head.castShadow = true;
  g.add(head);
  // hair
  const hairMesh = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hairM);
  hairMesh.position.set(0, 1.82, -0.02);
  g.add(hairMesh);
  // simple face dots
  const eyeM = mat(0x1a1a1a, 0.5);
  g.add(box(0.03, 0.03, 0.02, eyeM, -0.06, 1.8, 0.16, false, false));
  g.add(box(0.03, 0.03, 0.02, eyeM, 0.06, 1.8, 0.16, false, false));

  // shadow
  const sh = new THREE.Mesh(
    new THREE.CircleGeometry(0.28, 12),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.2 }),
  );
  sh.rotation.x = -Math.PI / 2;
  sh.position.y = 0.02;
  g.add(sh);

  g.scale.setScalar(1.05);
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
  for (let i = 0; i < 40; i++) {
    const w = 4 + rand() * 6;
    const h = 8 + rand() * 22;
    const d = 4 + rand() * 5;
    const x = -80 * S * 0.35 + i * 4.2 * S * 0.35 + (rand() - 0.5) * 2;
    const z = -55 * S - rand() * 20 * S * 0.4;
    const b = box(w, h, d, mat(colors[i % colors.length], 0.92), x, h / 2, z, false, true);
    g.add(b);
    const winM = mat(0xffe8a0, 0.35);
    winM.emissive = new THREE.Color(0xffcc66);
    winM.emissiveIntensity = 0.2 + rand() * 0.4;
    const rows = Math.floor(h / 1.3);
    const cols = Math.floor(w / 0.9);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rand() > 0.55) continue;
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.45), winM);
        win.position.set(x - w / 2 + 0.5 + c * 0.85, 0.9 + r * 1.2, z + d / 2 + 0.02);
        g.add(win);
      }
    }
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
    new THREE.PlaneGeometry(LW + 14, WD + 14),
    new THREE.MeshStandardMaterial({ color: 0x1f5e23, roughness: 1 }),
  );
  surround.rotation.x = -Math.PI / 2;
  surround.position.set(cx, 0.02, cz);
  surround.receiveShadow = true;
  g.add(surround);

  // pitch
  const pitch = new THREE.Mesh(
    new THREE.PlaneGeometry(LW, WD),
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
    const back = new THREE.Mesh(new THREE.PlaneGeometry(gd, gh), netM);
    back.position.set(endX + (outDir * gd) / 2, gh / 2, cz);
    back.rotation.y = Math.PI / 2;
    g.add(back);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(gw, gd), netM);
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

// snapshot of every moving vehicle (for following + intersection checks)
function buildVehicles(anim: CityAnim): Veh[] {
  const list: Veh[] = [];
  for (const c of anim.cars) {
    list.push({
      ref: c,
      axis: c.axis,
      dir: c.dir,
      x: c.root.position.x,
      z: c.root.position.z,
      lat: c.axis === "z" ? c.root.position.x : c.root.position.z,
    });
  }
  for (const p of anim.parkers) {
    if (p.state === "parked") continue;
    list.push({
      ref: p,
      axis: p.axis,
      dir: p.dir,
      x: p.root.position.x,
      z: p.root.position.z,
      lat: p.axis === "z" ? p.root.position.x : p.root.position.z,
    });
  }
  if (anim.bus) {
    list.push({
      ref: anim.bus,
      axis: "x",
      dir: anim.bus.dir,
      x: anim.bus.along,
      z: anim.bus.lane,
      lat: anim.bus.lane,
    });
  }
  return list;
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
    const m = mat(color, 0.5);
    m.emissive = new THREE.Color(color);
    m.emissiveIntensity = 0.04;
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), m);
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
    // always face the direction of travel so no car ever drives backwards
    c.root.rotation.y =
      c.axis === "z"
        ? (c.dir > 0 ? -Math.PI / 2 : Math.PI / 2)
        : (c.dir > 0 ? 0 : Math.PI);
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
}
