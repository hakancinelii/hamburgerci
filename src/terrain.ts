import * as THREE from "three";
import { buildCity, type CityAnim } from "./city";

export const KASABA = {
  id: "kasaba",
  name: "Kasaba",
  ground: {
    grass: "/gen/ground_grass.png",
    concrete: "/gen/ground_concrete.png",
    road: "/gen/ground_asphalt.png",
    grassTint: "#86b06a",
    concreteTint: "#9aa1a9",
    roadTint: "#4a5058",
  },
  sky: { day: 0xbfe0ee, night: 0x1a2a44 },
  palette: {
    line: 0xe0d0be,
    accent: 0xd64545,
    vegetation: 0x6d8a54,
  },
  lane: {
    kind: "road" as const,
    count: 1,
    median: false,
    width: 7.2,
    centerZ: 9.5,
  },
  lot: {
    width: 16,
    depth: 20.3,
    x: 0,
    z: 0.65,
  },
};

const loader = new THREE.TextureLoader();

function loadMap(url: string, repX: number, repY: number, fallback: THREE.Texture): THREE.Texture {
  const tex = fallback;
  loader.load(
    url,
    (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repX, repY);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      t.needsUpdate = true;
      tex.image = t.image;
      tex.needsUpdate = true;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repX, repY);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
    },
    undefined,
    () => {
      /* keep procedural fallback */
    },
  );
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function speckled(base: string, dots: [string, number][], repeat: number): THREE.CanvasTexture {
  const a = document.createElement("canvas");
  a.width = a.height = 256;
  const s = a.getContext("2d")!;
  s.fillStyle = base;
  s.fillRect(0, 0, 256, 256);
  for (const [o, l] of dots) {
    s.fillStyle = o;
    for (let c = 0; c < l; c++) {
      s.globalAlpha = 0.2 + Math.random() * 0.35;
      const u = 0.6 + Math.random() * 1.8;
      s.fillRect(Math.random() * 256, Math.random() * 256, u, u);
    }
  }
  s.globalAlpha = 1;
  const r = new THREE.CanvasTexture(a);
  r.wrapS = r.wrapT = THREE.RepeatWrapping;
  r.repeat.set(repeat, repeat);
  r.colorSpace = THREE.SRGBColorSpace;
  return r;
}

function matFrom(
  url: string,
  repX: number,
  repY: number,
  tint: string,
  dots: [string, number][],
  fallbackRepeat: number,
  rough: number,
): THREE.MeshStandardMaterial {
  const fallback = speckled(tint, dots, fallbackRepeat);
  const map = loadMap(url, repX, repY, fallback);
  return new THREE.MeshStandardMaterial({
    map,
    color: new THREE.Color(tint),
    roughness: rough,
    metalness: 0.02,
  });
}

function plane(
  w: number,
  h: number,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  rotY = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = rotY;
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
}

export function buildKasabaTerrain(scene: THREE.Scene): {
  grassMat: THREE.MeshStandardMaterial;
  concreteMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  group: THREE.Group;
  cityAnim: CityAnim;
} {
  const theme = KASABA;
  const group = new THREE.Group();
  group.name = "kasaba-terrain";

  scene.background = new THREE.Color(theme.sky.day);
  scene.fog = new THREE.FogExp2(theme.sky.day, 0.0022);

  const grassMat = matFrom(
    theme.ground.grass,
    146,
    159,
    theme.ground.grassTint,
    [
      ["#79a25e", 900],
      ["#93bd77", 900],
      ["#" + theme.palette.vegetation.toString(16).padStart(6, "0"), 300],
    ],
    30,
    1,
  );

  const concreteMat = matFrom(
    theme.ground.concrete,
    2.5,
    4.5,
    theme.ground.concreteTint,
    [
      ["#8d949c", 700],
      ["#a8afb7", 700],
      ["#7e858d", 200],
    ],
    8,
    0.85,
  );

  const roadMat = matFrom(
    theme.ground.road,
    1.5,
    84,
    theme.ground.roadTint,
    [
      ["#555c66", 800],
      ["#3f454c", 800],
      ["#606874", 200],
    ],
    6,
    0.95,
  );

  // base ground (~5x larger city extent)
  // Push it slightly down + apply polygon offset so every overlay (roads,
  // sidewalks, lot, parks) always wins the depth test and the green grass
  // never bleeds through as flickering at a distance.
  grassMat.polygonOffset = true;
  grassMat.polygonOffsetFactor = 2;
  grassMat.polygonOffsetUnits = 2;
  group.add(plane(3200, 3000, grassMat, 0, -0.05, 0));

  // shop lot + apron (kept clear for gameplay)
  group.add(plane(theme.lot.width, theme.lot.depth, concreteMat, theme.lot.x, 0.015, theme.lot.z));
  group.add(plane(16, 6.5, concreteMat, 0, 0.018, 5.2));

  // Lake + bridge (crosses the EW main road at z=14; aligned to city.ts EW_ROADS)
  addLakeAndBridge(group, concreteMat, roadMat);

  // joint lines on lot
  addPaveJoints(
    group,
    -theme.lot.width / 2 + 0.2,
    theme.lot.width / 2 - 0.2,
    -theme.lot.depth / 2 + theme.lot.z,
    theme.lot.depth / 2 + theme.lot.z,
    0.02,
  );
  addPaveJoints(group, -7, 7, 3.5, 7.8, 0.028);

  // hedges framing shop front
  addShopHedges(group, theme.palette.vegetation);

  // full city layer
  const cityAnim = buildCity(scene, group);

  scene.add(group);
  return { grassMat, concreteMat, roadMat, group, cityAnim };
}

function addPaveJoints(
  group: THREE.Group,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
) {
  const joint = new THREE.MeshStandardMaterial({
    color: 0xb0a898,
    roughness: 0.9,
    transparent: true,
    opacity: 0.55,
  });
  const step = 1.6;
  for (let x = x0; x <= x1; x += step) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.03, z1 - z0), joint);
    line.rotation.x = -Math.PI / 2;
    line.position.set(x, y, (z0 + z1) / 2);
    group.add(line);
  }
  for (let z = z0; z <= z1; z += step) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, 0.03), joint);
    line.rotation.x = -Math.PI / 2;
    line.position.set((x0 + x1) / 2, y, z);
    group.add(line);
  }
}

function addShopHedges(group: THREE.Group, vegColor: number) {
  const hedgeMat = new THREE.MeshStandardMaterial({ color: vegColor, roughness: 0.9 });
  const hedge = (x: number, z: number, lx: number, lz: number) => {
    const body = new THREE.Mesh(new THREE.BoxGeometry(lx, 0.45, lz), hedgeMat);
    body.position.set(x, 0.22, z);
    body.castShadow = true;
    group.add(body);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), hedgeMat);
    top.scale.set(lx / 0.48, 0.6, lz / 0.48);
    top.position.set(x, 0.5, z);
    group.add(top);
  };
  hedge(-6.9, 5.2, 1.8, 0.8);
  hedge(6.9, 5.2, 1.8, 0.8);
  hedge(-6.9, 6.6, 1.8, 0.8);
  hedge(6.9, 6.6, 1.8, 0.8);
}

// ── Lake + overpass viaduct ──
// Lake is ~2x the farm (A11·P2 ≈ 119 x 68) and the EW main road (z=14)
// crosses it; a raised viaduct (üst geçit) carries the road over the water.
let waterMatRef: THREE.MeshStandardMaterial | null = null;

function makeNoiseTexture(): THREE.Texture {
  const s = 256;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const x = c.getContext("2d")!;
  x.fillStyle = "#808080";
  x.fillRect(0, 0, s, s);
  for (let i = 0; i < 6000; i++) {
    const v = Math.floor(128 + Math.random() * 90 - 45);
    x.fillStyle = `rgb(${v},${v},${v})`;
    const r = 1 + Math.random() * 2;
    x.fillRect(Math.random() * s, Math.random() * s, r, r);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  return t;
}

export function tickWater(t: number) {
  if (waterMatRef && waterMatRef.bumpMap) {
    (waterMatRef.bumpMap as THREE.Texture).offset.set(t * 0.01, t * 0.014);
  }
}

function addSimpleTree(group: THREE.Group, x: number, z: number, color: number) {
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25, 0.35, 2.2, 8),
    new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1 }),
  );
  trunk.position.set(x, 1.1, z);
  trunk.castShadow = true;
  group.add(trunk);
  const top = new THREE.Mesh(
    new THREE.SphereGeometry(1.6, 12, 10),
    new THREE.MeshStandardMaterial({ color, roughness: 0.9 }),
  );
  top.position.set(x, 2.8, z);
  top.castShadow = true;
  group.add(top);
}

function addLakeAndBridge(
  group: THREE.Group,
  concreteMat: THREE.MeshStandardMaterial,
  roadMat: THREE.MeshStandardMaterial,
) {
  const cx = 140;
  const cz = 14; // EW main road (keep in sync with EW_ROADS in city.ts)
  const RX = 119; // ~farm width
  const RZ = 68; // ~farm depth  -> lake ~2x the farm
  const deckH = 3.1;
  const deckW = 9;

  // lake bed + sandy beach shore
  const bed = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64),
    new THREE.MeshStandardMaterial({ color: 0x12414f, roughness: 1 }),
  );
  bed.rotation.x = -Math.PI / 2;
  bed.scale.set(RX + 2, RZ + 2, 1);
  bed.position.set(cx, -0.4, cz);
  group.add(bed);

  const beach = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64),
    new THREE.MeshStandardMaterial({ color: 0xcdb892, roughness: 1 }),
  );
  beach.rotation.x = -Math.PI / 2;
  beach.scale.set(RX + 7, RZ + 7, 1);
  beach.position.set(cx, -0.04, cz);
  group.add(beach);

  // animated water
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x2f86ad,
    roughness: 0.18,
    metalness: 0.2,
    transparent: true,
    opacity: 0.87,
    bumpMap: makeNoiseTexture(),
    bumpScale: 0.09,
  });
  waterMatRef = waterMat;
  const water = new THREE.Mesh(new THREE.CircleGeometry(1, 64), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.scale.set(RX, RZ, 1);
  water.position.set(cx, 0.02, cz);
  water.receiveShadow = true;
  group.add(water);

  // small island with trees (off the bridge line)
  const ix = cx + 38;
  const iz = cz - 32;
  const island = new THREE.Mesh(
    new THREE.CircleGeometry(8, 24),
    new THREE.MeshStandardMaterial({ color: 0x8d9b5a, roughness: 1 }),
  );
  island.rotation.x = -Math.PI / 2;
  island.position.set(ix, 0.04, iz);
  group.add(island);
  addSimpleTree(group, ix + 2, iz + 1, 0x4e7a2f);
  addSimpleTree(group, ix - 3, iz - 2, 0x5c8a36);
  addSimpleTree(group, ix + 1, iz - 4, 0x3f6b2a);

  // ── viaduct (üst geçit) on the EW road line ──
  const deckLen = RX * 2 - 30;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.45, deckW), roadMat);
  deck.position.set(cx, deckH, cz);
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);

  // parapets
  for (const sz of [-(deckW / 2 + 0.25), deckW / 2 + 0.25]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.7, 0.35), concreteMat);
    rail.position.set(cx, deckH + 0.45, cz + sz);
    rail.castShadow = true;
    group.add(rail);
  }

  // twin piers + cross-beams (placed beside the road so they don't clip it)
  const pierTop = deckH - 0.25;
  const pierBot = -0.4;
  const pierH = pierTop - pierBot;
  const pierCY = (pierTop + pierBot) / 2;
  const pierZ = deckW / 2 + 1;
  const xs: number[] = [];
  for (let x = cx - RX + 18; x <= cx + RX - 18; x += 28) xs.push(x);
  for (const x of xs) {
    for (const sz of [cz - pierZ, cz + pierZ]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(1.8, pierH, 1.8), concreteMat);
      pier.position.set(x, pierCY, sz);
      pier.castShadow = true;
      group.add(pier);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, pierZ * 2), concreteMat);
    beam.position.set(x, deckH - 0.4, cz);
    group.add(beam);
  }

  // approach ramps from the flat road up onto the deck (at each shore)
  for (const side of [-1, 1] as const) {
    const shoreX = side < 0 ? cx - RX : cx + RX;
    const deckEndX = side < 0 ? cx - deckLen / 2 : cx + deckLen / 2;
    const rl = Math.abs(deckEndX - shoreX);
    const rcx = (shoreX + deckEndX) / 2;
    const ang = Math.atan2(deckH - 0.02, rl);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(rl, 0.4, deckW), roadMat);
    ramp.rotation.z = Math.sign(deckEndX - shoreX) * ang;
    ramp.position.set(rcx, (deckH + 0.02) / 2, cz);
    ramp.castShadow = true;
    group.add(ramp);
  }

  // lamp posts along the parapets
  for (let x = cx - deckLen / 2 + 10; x <= cx + deckLen / 2 - 10; x += 32) {
    for (const sz of [cz - deckW / 2 - 0.3, cz + deckW / 2 + 0.3]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.1, 1.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 }),
      );
      post.position.set(x, deckH + 1.1, sz);
      group.add(post);
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xfff2c0, emissive: 0xffe9a8, emissiveIntensity: 0.7 }),
      );
      lamp.position.set(x, deckH + 1.85, sz);
      group.add(lamp);
    }
  }
}

