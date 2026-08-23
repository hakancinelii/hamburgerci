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

// Lake with a road bridge crossing it on the EW main road (z = 14, width 6.4).
// Keep EW_Z / EW_W in sync with EW_ROADS in city.ts.
function addLakeAndBridge(
  group: THREE.Group,
  concreteMat: THREE.MeshStandardMaterial,
  roadMat: THREE.MeshStandardMaterial,
) {
  const EW_Z = 14;
  const EW_W = 6.4;
  const cx = 40;
  const cz = EW_Z;
  const R = 24;

  // lake bed (slightly below water so the grass never bleeds through)
  const bed = new THREE.Mesh(
    new THREE.CircleGeometry(R + 1.5, 56),
    new THREE.MeshStandardMaterial({ color: 0x12404f, roughness: 1 }),
  );
  bed.rotation.x = -Math.PI / 2;
  bed.position.set(cx, -0.35, cz);
  bed.receiveShadow = true;
  group.add(bed);

  // water surface (just above the grass so it reads as a lake, below the road)
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(R, 56),
    new THREE.MeshStandardMaterial({
      color: 0x2a7fa0,
      roughness: 0.12,
      metalness: 0.15,
      transparent: true,
      opacity: 0.82,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(cx, 0.0, cz);
  water.receiveShadow = true;
  group.add(water);

  // bridge deck: raised asphalt slab spanning the lake, sitting on the road line
  const deckLen = R * 2 + 7;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.32, EW_W + 1.4), roadMat);
  deck.position.set(cx, 0.07, cz);
  deck.castShadow = true;
  deck.receiveShadow = true;
  group.add(deck);

  // side rails / parapets
  for (const sz of [-(EW_W / 2 + 0.8), EW_W / 2 + 0.8]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(deckLen, 0.55, 0.18), concreteMat);
    rail.position.set(cx, 0.4, cz + sz);
    rail.castShadow = true;
    group.add(rail);
  }

  // support piers descending into the water
  for (const px of [cx - 14, cx, cx + 14]) {
    const pier = new THREE.Mesh(
      new THREE.CylinderGeometry(0.7, 0.85, 1.0, 14),
      concreteMat,
    );
    pier.position.set(px, -0.12, cz);
    pier.castShadow = true;
    group.add(pier);
  }

  // short approach ramps blend the deck into the surrounding grass
  for (const sx of [-(deckLen / 2 + 3), deckLen / 2 + 3]) {
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(6, 0.2, EW_W + 1.4), concreteMat);
    ramp.position.set(cx + sx, 0.0, cz);
    ramp.receiveShadow = true;
    group.add(ramp);
  }
}

