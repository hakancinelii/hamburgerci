/**
 * Araç modellerini oyun için hazırlar.
 *
 * ferrari.glb bir vitrin modeli: 358 bin üçgen, ve bunun 117 bini camdan asla
 * görünmeyen iç mekan (koltuk, direksiyon, halı, döşeme). Trafikte 30 kopyası
 * dolaşıyor, yani sahnenin tek başına 10.7 milyon üçgeni.
 *
 * Modelin FBX kökeninden gelen bir tuhaflığı var: köşe normalleri ayrık
 * tutulduğu için 242 bin üçgen 224 bin ayrı vertex kullanıyor ve hiçbir kenar
 * birleştirilemiyor — sadeleştirici bu haliyle %13'ten fazlasını indiremiyor.
 * Bu yüzden normaller atılıp geometri kaynatılıyor (224 bin → 72 bin vertex),
 * sadeleştirme ondan sonra yapılıyor ve normaller yeniden hesaplanıyor.
 *
 * Üretilenler:
 *   ferrari.glb      → yakın plan
 *   ferrari_far.glb  → uzak plan (LOD1)
 *
 * Kaynak dosyalar public/models/_src/ altında saklanır; betik her çalıştığında
 * onlardan üretir, kendi çıktısını tekrar işlemez.
 *
 *   node tools/optimize-models.mjs
 */
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, weld, simplify, normals, draco, textureCompress } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import draco3d from "draco3dgltf";
import sharp from "sharp";
import { mkdirSync, copyFileSync, existsSync, statSync, cpSync, rmSync, readdirSync, readFileSync } from "node:fs";

const SRC_DIR = "public/models/_src";
const OUT_DIR = "public/models";

// Camın ardında kalan, trafikte hiçbir kamera açısından okunmayan parçalar.
const INTERIOR_NODES = new Set([
  "trim", // kırmızı deri döşeme
  "leather", // koltuklar
  "interior_light",
  "interior_dark",
  "carpet",
  "steering_wheel", // grup: direksiyon + kolon + göstergeler
]);

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  "draco3d.decoder": await draco3d.createDecoderModule(),
  "draco3d.encoder": await draco3d.createEncoderModule(),
});
await MeshoptSimplifier.ready;

const triangles = (doc) => {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      n += (idx ? idx.getCount() : prim.getAttribute("POSITION").getCount()) / 3;
    }
  }
  return Math.round(n);
};
const kb = (p) => Math.round(statSync(p).size / 1024);

async function build({ src, out, strip, stripPrefix, ratio, error, label, rebuildNormals = true, maxTexture }) {
  const doc = await io.read(src);
  const before = triangles(doc);

  // 1. Görünmeyen alt ağaçları at
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName();
    const drop = (strip && strip.has(name)) || (stripPrefix && name.startsWith(stripPrefix));
    if (!drop) continue;
    node.traverse((n) => {
      n.setMesh(null);
      n.dispose();
    });
  }

  // 2. Ferrari'de ayrık köşe verilerini bırak ki kaynatma birleştirebilsin.
  //    Porsche'de gerekmiyor: onun köşeleri zaten paylaşımlı ve pişmiş
  //    dokularının UV'leri korunmak zorunda.
  if (rebuildNormals) {
    for (const mesh of doc.getRoot().listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        for (const semantic of prim.listSemantics()) {
          if (semantic !== "POSITION") prim.setAttribute(semantic, null);
        }
      }
    }
  }

  const steps = [
    dedup(),
    prune({ keepAttributes: false }),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: false }),
  ];
  if (rebuildNormals) steps.push(normals({ overwrite: true })); // 3. sadeleşmiş yüzey için normalleri yeniden kur
  if (maxTexture) {
    steps.push(
      textureCompress({ encoder: sharp, targetFormat: "webp", quality: 88, resize: [maxTexture, maxTexture] }),
    );
  }
  steps.push(draco());
  await doc.transform(...steps);

  await io.write(out, doc);
  console.log(
    `  ${label.padEnd(20)} ${String(before).padStart(9)} → ${String(triangles(doc)).padStart(8)} üçgen` +
      `   ${String(kb(out)).padStart(5)} KB`,
  );
}

mkdirSync(SRC_DIR, { recursive: true });
if (!existsSync(`${SRC_DIR}/ferrari.glb`)) copyFileSync(`${OUT_DIR}/ferrari.glb`, `${SRC_DIR}/ferrari.glb`);
if (!existsSync(`${SRC_DIR}/porsche`)) cpSync(`${OUT_DIR}/porsche`, `${SRC_DIR}/porsche`, { recursive: true });

console.log("Ferrari — trafik aracı, sahnede 30 kopya:");
await build({
  src: `${SRC_DIR}/ferrari.glb`,
  out: `${OUT_DIR}/ferrari.glb`,
  strip: INTERIOR_NODES,
  ratio: 0.35,
  error: 0.01,
  label: "yakın plan",
});
await build({
  src: `${SRC_DIR}/ferrari.glb`,
  out: `${OUT_DIR}/ferrari_far.glb`,
  strip: INTERIOR_NODES,
  ratio: 0.04,
  error: 0.1,
  label: "uzak plan (LOD1)",
});

console.log("\nPorsche — oyuncu aracı, sahnede tek kopya:");
// İç mekan (i_* önekli node'lar) 500 bin üçgen tutuyor ve sürüş kamerası
// araca 45 birim uzaktan baktığı için ekranda hiç okunmuyor.
await build({
  src: `${SRC_DIR}/porsche/porsche_full.gltf`,
  out: `${OUT_DIR}/porsche/porsche_full.gltf`,
  stripPrefix: "i_",
  ratio: 0.12,
  error: 0.02,
  rebuildNormals: false,
  label: "tek kademe",
});


/* ── Porsche dokuları ──
   Bu paketin dokuları glTF'e bağlı değil: materials.json onları dosya adıyla
   çağırıyor, yükleme porsche.ts içinde elle yapılıyor. Bu yüzden doku işi
   glTF hattının dışında, dosya dosya yürüyor.

   12 doku 2048² JPEG'di; GPU'da mipmap'leriyle birlikte 250 MB'ın üzerinde
   yer tutuyorlardı. 1024²'ye inip WebP'ye geçiyorlar. İç mekan atıldığı için
   üç pişmiş doku (dash / seats / interior) tamamen gereksiz kaldı. */
const TEX_SRC = `${SRC_DIR}/porsche/textures`;
const TEX_OUT = `${OUT_DIR}/porsche/textures`;

// Kalan geometrinin hangi dokulara dokunduğunu materials.json + node adlarından çıkar
function usedTextures() {
  const mats = JSON.parse(readFileSync(`${OUT_DIR}/porsche/materials.json`, "utf8"));
  const gltf = JSON.parse(readFileSync(`${OUT_DIR}/porsche/porsche_full.gltf`, "utf8"));
  const keys = new Set(gltf.nodes.filter((n) => "mesh" in n).map((n) => n.name.split("-").pop()));
  const used = new Set();
  for (const [key, def] of Object.entries(mats)) {
    if (!keys.has(key.split("-").pop())) continue;
    for (const m of JSON.stringify(def).matchAll(/([A-Za-z0-9_]+\.(?:jpg|png))/g)) used.add(m[1]);
  }
  return used;
}

console.log("\nPorsche dokuları:");
const used = usedTextures();
let texBefore = 0;
let texAfter = 0;
let dropped = 0;
for (const f of readdirSync(TEX_SRC)) {
  if (!/\.(jpg|png)$/i.test(f)) continue;
  texBefore += statSync(`${TEX_SRC}/${f}`).size;
  const webp = f.replace(/\.(jpg|png)$/i, ".webp");
  if (!used.has(f)) {
    if (existsSync(`${TEX_OUT}/${f}`)) rmSync(`${TEX_OUT}/${f}`);
    if (existsSync(`${TEX_OUT}/${webp}`)) rmSync(`${TEX_OUT}/${webp}`);
    dropped++;
    continue;
  }
  await sharp(`${TEX_SRC}/${f}`)
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88 })
    .toFile(`${TEX_OUT}/${webp}`);
  texAfter += statSync(`${TEX_OUT}/${webp}`).size;
  if (existsSync(`${TEX_OUT}/${f}`)) rmSync(`${TEX_OUT}/${f}`);
}
console.log(
  `  ${used.size} doku 1024² webp'ye indi, ${dropped} tanesi (iç mekan) tamamen düştü` +
    `   ${Math.round(texBefore / 1024)} KB → ${Math.round(texAfter / 1024)} KB`,
);

/* ── Zemin dokuları ──
   1024²'lik çim/asfalt/beton yüzeyleri PNG olarak duruyordu; kayıpsız biçim
   burada hiçbir işe yaramıyor, aynı görüntü WebP'de çok daha küçük. */
console.log("\nZemin dokuları:");
const GEN_SRC = "public/_src_gen";
const GEN_OUT = "public/gen";
mkdirSync(GEN_SRC, { recursive: true });
for (const f of readdirSync(GEN_OUT)) {
  if (f.endsWith(".png") && !existsSync(`${GEN_SRC}/${f}`)) copyFileSync(`${GEN_OUT}/${f}`, `${GEN_SRC}/${f}`);
}
let gBefore = 0;
let gAfter = 0;
for (const f of readdirSync(GEN_SRC)) {
  if (!f.endsWith(".png")) continue;
  gBefore += statSync(`${GEN_SRC}/${f}`).size;
  const webp = f.replace(/\.png$/, ".webp");
  await sharp(`${GEN_SRC}/${f}`).webp({ quality: 90 }).toFile(`${GEN_OUT}/${webp}`);
  gAfter += statSync(`${GEN_OUT}/${webp}`).size;
  if (existsSync(`${GEN_OUT}/${f}`)) rmSync(`${GEN_OUT}/${f}`);
}
console.log(`  ${Math.round(gBefore / 1024)} KB → ${Math.round(gAfter / 1024)} KB`);
