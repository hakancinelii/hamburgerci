/**
 * Sahne grafiği denetimi — tarayıcı olmadan.
 *
 * Şehri/araziyi Node içinde kurar ve render maliyetini belirleyen sayıları
 * çıkarır: çizilebilir mesh (≈ draw call), üçgen, geometri tekrarı, ışık
 * sayısı, gölge yükü ve kamera açılarına göre frustum sonrası görünür mesh.
 *
 *   node tools/scene-audit.mjs            # özet
 *   node tools/scene-audit.mjs --json     # makine okunur (önce/sonra kıyas)
 */

/* ── WebGL/DOM olmayan ortam için asgari stub'lar ── */
const noop = () => {};
const fakeGradient = { addColorStop: noop };

function fake2dContext() {
  return new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "createLinearGradient" || k === "createRadialGradient") return () => fakeGradient;
        if (k === "createPattern") return () => ({});
        if (k === "measureText") return () => ({ width: 40 });
        if (k === "getImageData")
          return (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
        if (k === "createImageData")
          return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
        if (k === "canvas") return { width: 256, height: 256 };
        if (typeof k === "string") return noop;
        return undefined;
      },
      set: () => true,
    },
  );
}

class FakeCanvas {
  constructor() {
    this.width = 256;
    this.height = 256;
    this.style = {};
  }
  getContext() {
    return fake2dContext();
  }
  toDataURL() {
    return "data:,";
  }
  addEventListener() {}
  removeEventListener() {}
}

const fakeElement = () =>
  new Proxy(
    { style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false } },
    {
      get(t, k) {
        if (k in t) return t[k];
        if (["appendChild", "addEventListener", "removeEventListener", "setAttribute", "remove"].includes(k))
          return noop;
        if (k === "getContext") return () => fake2dContext();
        if (k === "children") return [];
        return undefined;
      },
      set(t, k, v) {
        t[k] = v;
        return true;
      },
    },
  );

global.document = {
  createElement: (tag) => (tag === "canvas" ? new FakeCanvas() : fakeElement()),
  createElementNS: () => new FakeCanvas(),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: noop,
  body: fakeElement(),
};
global.window = {
  devicePixelRatio: 1,
  addEventListener: noop,
  innerWidth: 1920,
  innerHeight: 1080,
  localStorage: { getItem: () => null, setItem: noop },
};
global.localStorage = global.window.localStorage;
global.self = global.window;
global.HTMLCanvasElement = FakeCanvas;
global.Image = class {
  constructor() {
    this.width = 1;
    this.height = 1;
  }
  addEventListener() {}
};
global.ImageData = class {
  constructor(w, h) {
    this.width = w;
    this.height = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }
};
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "node", maxTouchPoints: 0 },
  configurable: true,
});

/* ── src/ modüllerini Vite'ın SSR yükleyicisiyle al ── */
const { createServer } = await import("vite");
const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const THREE = await server.ssrLoadModule("three");
const { buildKasabaTerrain } = await server.ssrLoadModule("/src/terrain.ts");

const scene = new THREE.Scene();
const buildStart = process.hrtime.bigint();
const { cityAnim } = buildKasabaTerrain(scene);
const buildMs = Number(process.hrtime.bigint() - buildStart) / 1e6;
scene.updateMatrixWorld(true);

/* ── Sayım ── */
const triangleCount = (g) => {
  if (g.index) return g.index.count / 3;
  if (g.attributes.position) return g.attributes.position.count / 3;
  return 0;
};

const stats = {
  buildMs: +buildMs.toFixed(1),
  objects: 0,
  drawables: 0,
  instancedMeshes: 0,
  batchedMeshes: 0,
  instancedDraws: 0,
  triangles: 0,
  uniqueGeometries: new Set(),
  uniqueMaterials: new Set(),
  castShadow: 0,
  receiveShadow: 0,
  transparent: 0,
  doubleSided: 0,
  matrixAutoUpdate: 0,
  lights: {},
  activeLights: {},
  shadowLights: 0,
};
const geometrySignatures = new Map();
const geometryTypes = new Map();

scene.traverse((o) => {
  stats.objects++;
  if (o.matrixAutoUpdate) stats.matrixAutoUpdate++;

  if (o.isLight) {
    stats.lights[o.type] = (stats.lights[o.type] || 0) + 1;
    // three.js yalnızca görünür ışıkları shader'a bağlar; asıl maliyet budur
    if (o.visible) stats.activeLights[o.type] = (stats.activeLights[o.type] || 0) + 1;
    if (o.castShadow) stats.shadowLights++;
  }

  if (!(o.isMesh || o.isInstancedMesh || o.isBatchedMesh || o.isLine || o.isPoints)) return;

  stats.drawables++;
  if (o.isInstancedMesh) {
    stats.instancedMeshes++;
    stats.instancedDraws += o.count;
  }
  if (o.isBatchedMesh) stats.batchedMeshes++;
  if (o.castShadow) stats.castShadow++;
  if (o.receiveShadow) stats.receiveShadow++;

  const g = o.geometry;
  stats.uniqueGeometries.add(g.uuid);
  const instances = o.isInstancedMesh ? o.count : 1;
  if (o.isMesh || o.isInstancedMesh) stats.triangles += triangleCount(g) * instances;

  geometryTypes.set(g.type, (geometryTypes.get(g.type) || 0) + 1);
  const sig = `${g.type}|${g.parameters ? JSON.stringify(g.parameters) : g.uuid}`;
  geometrySignatures.set(sig, (geometrySignatures.get(sig) || 0) + 1);

  for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
    if (!m) continue;
    stats.uniqueMaterials.add(m.uuid);
    if (m.transparent) stats.transparent++;
    if (m.side === THREE.DoubleSide) stats.doubleSided++;
  }
});

/* ── Kamera açılarına göre frustum sonrası görünür mesh ── */
const V = THREE.Vector3;
const VIEWS = [
  ["dükkân / varsayılan", new V(0, 14, 26), new V(0, 1.2, -0.5)],
  ["geniş açı (zoom out)", new V(0, 60, 110), new V(0, 0, 0)],
  ["sürüş: şehir merkezi", new V(-14, 8, 20), new V(-14, 1, 0)],
  ["sürüş: kuzey bulvarı", new V(-14, 8, 200), new V(-14, 1, 160)],
  ["sürüş: siluete bakış", new V(0, 10, -200), new V(0, 5, -280)],
  ["çiftlik yönü", new V(-140, 20, 200), new V(-140, 0, 160)],
];

const views = VIEWS.map(([name, pos, target]) => {
  const cam = new THREE.PerspectiveCamera(38, 1920 / 1080, 0.5, 2000);
  cam.position.copy(pos);
  cam.lookAt(target);
  cam.updateMatrixWorld(true);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
  );
  let meshes = 0;
  let triangles = 0;
  scene.traverse((o) => {
    if (!(o.isMesh || o.isInstancedMesh)) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    const sphere = o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld);
    if (!frustum.intersectsSphere(sphere)) return;
    meshes++;
    triangles += triangleCount(o.geometry) * (o.isInstancedMesh ? o.count : 1);
  });
  return { name, meshes, triangles: Math.round(triangles) };
});

/* ── Her frame dönen CPU döngüleri ── */
const moving = {
  cars: cityAnim.cars.length,
  parkers: cityAnim.parkers.length,
  people: cityAnim.people.length,
  horses: cityAnim.horses.length,
  colliders: cityAnim.colliders.length,
  buildings: cityAnim.buildings.size,
};
moving.pedestrianPairsPerFrame = (moving.people * (moving.people - 1)) / 2;
moving.carYieldTestsPerFrame = (moving.cars + moving.parkers) * moving.people;

const out = {
  ...stats,
  uniqueGeometries: stats.uniqueGeometries.size,
  uniqueMaterials: stats.uniqueMaterials.size,
  triangles: Math.round(stats.triangles),
  geometrySignatures: geometrySignatures.size,
  wastedGeometryAllocs: stats.drawables - geometrySignatures.size,
  views,
  moving,
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(out, null, 2));
} else {
  const n = (v) => v.toLocaleString("tr-TR");
  console.log("=== SAHNE GRAFİĞİ (şehir + arazi; GLB araç modelleri hariç) ===");
  console.log("  inşa süresi          :", out.buildMs, "ms");
  console.log("  toplam Object3D      :", n(out.objects));
  console.log("  çizilebilir mesh     :", n(out.drawables));
  console.log("  InstancedMesh        :", n(out.instancedMeshes), `(${n(out.instancedDraws)} örnek)`);
  console.log("  BatchedMesh          :", n(out.batchedMeshes));
  console.log("  toplam üçgen         :", n(out.triangles));
  console.log("  benzersiz geometri   :", n(out.uniqueGeometries));
  console.log("  benzersiz materyal   :", n(out.uniqueMaterials));
  console.log("  geometri imzası      :", n(out.geometrySignatures), `(israf: ${n(out.wastedGeometryAllocs)})`);
  console.log("  matrixAutoUpdate     :", n(out.matrixAutoUpdate), "/", n(out.objects));
  console.log("  castShadow mesh      :", n(out.castShadow));
  console.log("  transparent materyal :", n(out.transparent));
  console.log("  DoubleSide materyal  :", n(out.doubleSided));
  console.log("  ışıklar (toplam)     :", JSON.stringify(out.lights), `gölge yayan: ${out.shadowLights}`);
  console.log("  ışıklar (shader'da)  :", JSON.stringify(out.activeLights));

  console.log("\n=== GEOMETRİ TİPİ ===");
  [...geometryTypes.entries()]
    .sort((a, b) => b[1] - a[1])
    .forEach(([k, v]) => console.log("  ", String(n(v)).padStart(7), k));

  console.log("\n=== FRUSTUM SONRASI GÖRÜNÜR (1920×1080) ===");
  for (const v of views) {
    console.log("  ", v.name.padEnd(24), "mesh:", String(n(v.meshes)).padStart(6), " üçgen:", n(v.triangles));
  }

  console.log("\n=== HER FRAME CPU ===");
  console.log("  araç:", moving.cars, " park:", moving.parkers, " yaya:", moving.people, " at:", moving.horses);
  console.log("  yaya ayrışma çifti  :", n(moving.pedestrianPairsPerFrame), "/frame");
  console.log("  carYields testi     :", n(moving.carYieldTestsPerFrame), "/frame");
}

await server.close();
process.exit(0);
