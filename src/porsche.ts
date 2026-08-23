import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

/* ── Porsche 718 (Dyad Studios) ──
   The package is a GLTF (Draco) with geometry only; materials live in a
   custom materials.json keyed by <group>-<key> (material key = node name
   after the last "-"). Textures are in textures/. We approximate the look
   with MeshStandardMaterial using the extracted colour/metalness/roughness
   plus the baked AO / normal maps. */

let porscheTemplate: THREE.Object3D | null = null;

function avgCenter(root: THREE.Object3D, patterns: string[]): THREE.Vector3 | null {
  const acc = new THREE.Vector3();
  let n = 0;
  const tmp = new THREE.Box3();
  const c = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!(mesh as any).isMesh) return;
    const nm = (mesh.name || "").toLowerCase();
    if (patterns.some((p) => nm.includes(p))) {
      tmp.setFromObject(mesh);
      tmp.getCenter(c);
      acc.add(c);
      n++;
    }
  });
  if (n === 0) return null;
  acc.multiplyScalar(1 / n);
  return acc;
}

// Bounding box that ignores meshes matching `skip` (e.g. the huge studio
// shadow plane), so model scaling isn't thrown off by background geometry.
function computeBB(root: THREE.Object3D, skip?: RegExp): THREE.Box3 {
  const bb = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!(mesh as any).isMesh) return;
    if (skip && skip.test(mesh.name || "")) return;
    const geo = mesh.geometry;
    if (!geo) return;
    geo.computeBoundingBox();
    const b = geo.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
    bb.union(b);
  });
  return bb;
}

function loadTex(
  loader: THREE.TextureLoader,
  cache: Record<string, THREE.Texture>,
  file: string | undefined,
): THREE.Texture | null {
  if (!file) return null;
  if (cache[file]) return cache[file];
  const t = loader.load("/models/porsche/textures/" + file);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  cache[file] = t;
  return t;
}

function buildMaterial(
  def: any,
  name: string,
  loader: THREE.TextureLoader,
  cache: Record<string, THREE.Texture>,
): THREE.MeshStandardMaterial {
  const low = (name || "").toLowerCase();

  if (!def) {
    if (/glass|window/.test(low))
      return new THREE.MeshStandardMaterial({ color: 0x222a33, transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0 });
    if (/light/.test(low))
      return new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffffff, emissiveIntensity: 0.9 });
    return new THREE.MeshStandardMaterial({ color: 0x444444, roughness: 0.6, metalness: 0.2 });
  }

  const c = def.Color?.color || def.Lcqr_Colour?.color || def.dif_direct_colour?.color;
  let color = 0x888888;
  if (typeof c === "string" && c.startsWith("0x")) color = parseInt(c, 16);

  const m = new THREE.MeshStandardMaterial({ color });
  const t = def.type;

  if (def.Metallic !== undefined) m.metalness = def.Metallic;
  else if (/chrome|alloy|brushed|metal/i.test(low) || t === "AlloyMaterial") m.metalness = 0.9;
  else if (/paint|body|carbon/i.test(low) || t === "BodyMaterial") m.metalness = 0.3;
  else if (/glass|window|rubber|plastic|gum/i.test(low)) m.metalness = 0.0;
  else m.metalness = 0.5;

  if (def.Glossiness !== undefined) m.roughness = 1 - def.Glossiness;
  else if (def.Lcqr_Gloss !== undefined) m.roughness = 1 - def.Lcqr_Gloss;
  else m.roughness = 0.5;

  const bakes = def.bakes?.texture;
  const nrm = def.Lcqr_NRM?.texture || (t === "CarbonMaterial" ? "normalMapCarbon.jpg" : null);
  if (bakes) m.aoMap = loadTex(loader, cache, bakes) as THREE.Texture;
  if (nrm) m.normalMap = loadTex(loader, cache, nrm as string) as THREE.Texture;

  if (/glass|window|privacy/i.test(low) && !/light/.test(low)) {
    m.transparent = true;
    m.opacity = 0.33;
    m.roughness = 0.05;
  }
  if (/light/.test(low)) {
    m.emissive = new THREE.Color(0xffffff);
    m.emissiveIntensity = 0.8;
  }
  return m;
}

export function loadPorscheTemplate(): Promise<void> {
  return new Promise((resolve) => {
    if (porscheTemplate) {
      resolve();
      return;
    }
    const draco = new DRACOLoader();
    draco.setDecoderPath("/draco/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    const texLoader = new THREE.TextureLoader();
    const texCache: Record<string, THREE.Texture> = {};
    Promise.all([
      loader.loadAsync("/models/porsche/porsche_full.gltf"),
      fetch("/models/porsche/materials.json").then((r) => r.json()),
    ])
      .then(([gltf, mats]) => {
        const src = gltf.scene;
        src.updateMatrixWorld(true);

        // orient forward (+X) using front vs rear light clusters
        const fC = avgCenter(src, ["lights_front", "xeon_headlight_outer", "headlight"]);
        const rC = avgCenter(src, ["lights_rear", "rear_red"]);
        if (fC && rC) src.rotation.y = Math.atan2(fC.z - rC.z, fC.x - rC.x);

        src.updateMatrixWorld(true);
        const skipShadow = /shadow/i;
        const bb = computeBB(src, skipShadow);
        const size = new THREE.Vector3();
        bb.getSize(size);
        const longest = Math.max(size.x, size.y, size.z) || 1;
        src.scale.setScalar(3.9 / longest);

        const bb2 = computeBB(src, skipShadow);
        src.position.y -= bb2.min.y;

        // assign approximated materials by node name
        src.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!(mesh as any).isMesh) return;
          const nm = mesh.name || (mesh.parent && mesh.parent.name) || "";
          const key = nm.includes("-") ? nm.substring(nm.lastIndexOf("-") + 1) : nm;
          const def = mats[key];
          if (/shadow/.test(nm.toLowerCase())) {
            mesh.visible = false;
            return;
          }
          const mat = buildMaterial(def, nm, texLoader, texCache);
          mesh.material = mat;
          if (mat.aoMap && mesh.geometry && !mesh.geometry.attributes.uv1 && mesh.geometry.attributes.uv) {
            mesh.geometry.setAttribute("uv1", mesh.geometry.attributes.uv);
          }
        });

        porscheTemplate = src;
        resolve();
      })
      .catch(() => resolve());
  });
}

export function getPorscheTemplate(): THREE.Object3D | null {
  return porscheTemplate;
}

export function makePorscheCar(): THREE.Group {
  const g = new THREE.Group();
  const tpl = getPorscheTemplate();
  if (!tpl) return g;
  const m = tpl.clone(true);
  g.add(m);

  const wheel = m.getObjectByName("e_wheels_tyres-test");
  g.userData.frontWheels = wheel ? [wheel] : [];

  // Player car: metallic red body
  m.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!(mesh as any).isMesh) return;
    const nm = mesh.name || (mesh.parent && mesh.parent.name) || "";
    if (!/paint|body/i.test(nm)) return;
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    if (mat && (mat as any).isMeshStandardMaterial) {
      const cm = mat.clone();
      cm.color = new THREE.Color(0xb1120f);
      cm.metalness = 0.9;
      cm.roughness = 0.22;
      mesh.material = cm;
    }
  });

  // Use the model's own headlight material for night-mode toggling
  // (no extra front "headlight" meshes added).
  const headMesh =
    m.getObjectByName("e_car_glass-e_lights_front") ||
    m.getObjectByName("e_car_glass-e_xeon_headlight_outer");
  const hm = headMesh && ((headMesh as THREE.Mesh).material as THREE.MeshStandardMaterial);
  g.userData.hlMat = hm && (hm as any).isMeshStandardMaterial ? hm : undefined;
  g.userData.isPorsche = true;
  return g;
}
