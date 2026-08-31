import * as THREE from "three";
import { ING_MAP, type IngId } from "./data";
import type { Customer, GameState } from "./state";
import { getActive, moodOf } from "./state";
import { buildKasabaTerrain, KASABA, tickWater } from "./terrain";
import {
  updateCity,
  makeCar,
  loadCarTemplate,
  loadHorseTemplates,
  setHeadlights,
  type CityAnim,
  ROAD_BANDS,
  removeBuildingById,
  moveBuildingById,
  rotateBuildingById,
  addCustomBuilding,
  addCustomParkingLot,
  addCustomLamp,
  addCustomTree,
  addCustomGasStation,
  resetCityBuildings,
  type BuildingInfo,
  setCityNightMode,
  foldGroup,
} from "./city";
import * as sfx from "./audio";
import { loadPorscheTemplate, makePorscheCar, getPorscheTemplate } from "./porsche";

/** Çizim çözünürlüğünün üst sınırı. Uyarlamalı ölçekleyici bu tavanın
 *  altına iner, üstüne çıkmaz — iki yerde ayrı ayrı yazıldığında biri
 *  diğerini sessizce ezdiği için tek kaynaktan okunuyor. */
const PIXEL_RATIO_CAP = 1.0;

function makeLabelSprite(text: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.fillRect(2, 14, 124, 36);
  ctx.fillStyle = "#d7ffd0";
  ctx.font = "bold 30px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 64, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(2.4, 1.2, 1);
  return sp;
}


interface CustMesh {
  id: number;
  root: THREE.Group;
  head: THREE.Mesh;
  body: THREE.Mesh;
  target: THREE.Vector3;
  faceCanvas: HTMLCanvasElement;
  faceTex: THREE.CanvasTexture;
  mood: string;
  car: THREE.Group | null;
  spot: { x: number; z: number; ry: number } | null;
  phase: "arrive" | "walkIn" | "queue" | "walkOut" | "depart" | "done";
  carFrom: THREE.Vector3 | null;
  carTo: THREE.Vector3 | null;
  carT: number;
  carDur: number;
  walkPhase: number;
  legL: THREE.Group | null;
  legR: THREE.Group | null;
  armL: THREE.Group | null;
  armR: THREE.Group | null;
}

function tex(draw: (ctx: CanvasRenderingContext2D, s: number) => void, size = 256): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function woodTex(): THREE.CanvasTexture {
  return tex((ctx, s) => {
    ctx.fillStyle = "#6b4423";
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 40; i++) {
      const y = (i / 40) * s;
      ctx.strokeStyle = `rgba(${80 + (i % 5) * 8},${45 + (i % 3) * 6},${20},0.35)`;
      ctx.lineWidth = 2 + (i % 3);
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x < s; x += 8) {
        ctx.lineTo(x, y + Math.sin(x * 0.04 + i) * 3);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = `rgba(40,20,8,${0.04 + Math.random() * 0.06})`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 20 + Math.random() * 40, 4);
    }
  }, 512);
}

function tileTex(): THREE.CanvasTexture {
  return tex((ctx, s) => {
    const n = 8;
    const ts = s / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const base = (x + y) % 2 === 0 ? 245 : 232;
        ctx.fillStyle = `rgb(${base},${base - 4},${base - 12})`;
        ctx.fillRect(x * ts + 1, y * ts + 1, ts - 2, ts - 2);
        ctx.strokeStyle = "rgba(180,170,150,0.9)";
        ctx.lineWidth = 2;
        ctx.strokeRect(x * ts + 0.5, y * ts + 0.5, ts - 1, ts - 1);
        ctx.fillStyle = "rgba(255,255,255,0.15)";
        ctx.fillRect(x * ts + 3, y * ts + 3, ts * 0.35, 3);
      }
    }
  }, 512);
}

function checkerTex(): THREE.CanvasTexture {
  return tex((ctx, s) => {
    const n = 10;
    const ts = s / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#1a1a1a" : "#f5f0e6";
        ctx.fillRect(x * ts, y * ts, ts + 0.5, ts + 0.5);
      }
    }
  }, 512);
}

function brickTex(): THREE.CanvasTexture {
  return tex((ctx, s) => {
    ctx.fillStyle = "#8a5a44";
    ctx.fillRect(0, 0, s, s);
    const bw = s / 6;
    const bh = s / 10;
    for (let row = 0; row < 12; row++) {
      const off = row % 2 === 0 ? 0 : bw * 0.5;
      for (let col = -1; col < 8; col++) {
        const x = col * bw + off;
        const y = row * bh;
        const r = 140 + Math.random() * 40;
        const g = 70 + Math.random() * 30;
        const b = 50 + Math.random() * 20;
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x + 1, y + 1, bw - 2, bh - 2);
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fillRect(x + 2, y + 2, bw * 0.5, 2);
      }
    }
  }, 512);
}

function plasterTex(): THREE.CanvasTexture {
  return tex((ctx, s) => {
    ctx.fillStyle = "#f3ebe0";
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 1200; i++) {
      const v = 220 + Math.random() * 25;
      ctx.fillStyle = `rgba(${v},${v - 5},${v - 15},0.35)`;
      ctx.fillRect(Math.random() * s, Math.random() * s, 3, 3);
    }
  }, 256);
}

function metalMat(color: number, rough = 0.35, metal = 0.7): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

function std(color: number, rough = 0.7, metal = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

export class ShopScene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  clock = new THREE.Clock();
  customers = new Map<number, CustMesh>();
  burgerRoot = new THREE.Group();
  prepLight: THREE.PointLight;
  neonLight: THREE.PointLight;
  ambientLight!: THREE.AmbientLight;
  hemiLight!: THREE.HemisphereLight;
  sunLight!: THREE.DirectionalLight;
  fillLight!: THREE.DirectionalLight;
  warmLight!: THREE.PointLight;
  starsGroup: THREE.Points | null = null;
  moonGroup: THREE.Group | null = null;
  nightMode = false;
  nightBtn: HTMLButtonElement | null = null;
  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();
  animT = 0;
  onCustomerClick: ((id: number) => void) | null = null;
  gasStationCars = new Map<number, THREE.Group>();
  onPumpClick: ((id: number) => void) | null = null;
  steamParticles: THREE.Points | null = null;
  camBase = new THREE.Vector3(0, 14, 26);
  camTarget = new THREE.Vector3(0, 1.2, -0.5);
  zoom = 1;
  minZoom = 0.35;
  maxZoom = 15;
  // orbit camera state (azimuth + elevation around camTarget)
  camAzimuth = 0;
  camElevation = 0.45;
  camDist0 = 29.5;
  private camDragging = false;
  private camMoved = false;
  private camLastX = 0;
  private camLastY = 0;
  private lastPointer: PointerEvent | null = null;
  menuBoard: THREE.Mesh | null = null;
  cityAnim: CityAnim | null = null;
  terrainGroup: THREE.Group | null = null;
  private parkSpotIdx = 0;
  private pointerCount = 0;
  private pinchDist = 0;
  private keys = new Set<string>();
  driveMode = false;
  playerCar: THREE.Group | null = null;
  private playerHeading = 0;
  private playerSteer = 0;
  private vx = 0;
  private vz = 0;
  private driveHud: HTMLElement | null = null;
  private driveBtn: HTMLButtonElement | null = null;
  // ── Fuel system ──
  private playerFuel = 60;
  private playerFuelCapacity = 60;
  private fuelHudEl: HTMLElement | null = null;
  private refuelBtnEl: HTMLElement | null = null;
  private nearGasStation = false;
  private gameState: GameState | null = null;
  private fuelEmptyToastShown = false;
  hover = new THREE.Vector2();
  private audioCtx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private musicOn = false;
  private musicTimer: number | null = null;
  private nextNote = 0;
  private beat = 0;
  private musicBtn: HTMLButtonElement | null = null;
  footballMode = false;
  avatar: THREE.Group | null = null;
  ball: THREE.Mesh | null = null;
  private avatarHeading = 0;
  private avGait = 0;
  private ballVel = new THREE.Vector3();
  private spaceWasDown = false;
  private passWasDown = false;
  private footballBtn: HTMLButtonElement | null = null;
  private footHint: HTMLElement | null = null;
  private footPlayers: THREE.Group[] = [];
  scoreA = 0;
  scoreB = 0;
  private goalCd = 0;
  private scoreHud: HTMLElement | null = null;
  private scoreTextCache = "";
  private fieldCenter = new THREE.Vector3(70, 0, -125);
  private pay = { mode: 6, fee: 100, started: false, finished: false, winner: 0 };
  private payEl: HTMLElement | null = null;
  private payOverlay: HTMLElement | null = null;
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private coordGroup: THREE.Group | null = null;
  private hudEl: HTMLElement | null = null;
  coordVisible = false;
  prepGroup: THREE.Group | null = null;
  private buildTarget: THREE.Object3D | null = null;
  private resizing = false;
  private handle: THREE.Mesh | null = null;
  private prepAnchor = new THREE.Vector3();
  private prepHandleRest = new THREE.Vector3();
  private resizePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.25);
  private parcelGroup: THREE.Group | null = null;
  private parcelMeshes: THREE.Mesh[] = [];
  private selectedParcel: { ada: number; parsel: number } | null = null;
  private parcelPin: THREE.Mesh | null = null;
  private selectedAda: number | null = null;
  parcelsVisible = false;
  // large custom plots that live outside the 9x9 grid (one "ada" each)
  private specialPlots: { ada: number; x: number; z: number; w: number; d: number }[] = [
    { ada: 10, x: 70, z: -125, w: 100, d: 100 },
    { ada: 11, x: -59.5, z: 47.5, w: 155, d: 75 },
  ];
  // each custom plot is split by roads into numbered "parsels"
  private specialRects: { ada: number; parsel: number; x0: number; x1: number; z0: number; z1: number }[] = [];
  joystickX = 0;
  joystickY = 0;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(KASABA.sky.day);
    this.scene.fog = new THREE.FogExp2(KASABA.sky.day, 0.0022);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.5, 2000);
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camTarget);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, PIXEL_RATIO_CAP));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    // Preload both the Ferrari (traffic/park/gas cars) and the Porsche
    // (player car) models, then build the world and the player car.
    // Each loader resolves even on error (falls back to box cars).
    Promise.all([loadCarTemplate(), loadPorscheTemplate(), loadHorseTemplates()]).finally(() => {
      this.buildWorld();
      this.setupDrive(container);
    });
    this.burgerRoot.position.set(0.15, 1.28, 0.15);
    this.scene.add(this.burgerRoot);

    this.prepLight = new THREE.PointLight(0xffd9a0, 1.4, 7, 2);
    this.prepLight.position.set(0.2, 2.8, 0.3);
    // Nokta ışığın gölgesi cube map'tir: her kare altı ayrı gölge geçişi
    // demek. Tezgahın gölgesini zaten güneş ışığı veriyor, bu altı geçiş
    // görsele neredeyse hiçbir şey katmadan kareyi uzatıyordu.
    this.prepLight.castShadow = false;
    this.scene.add(this.prepLight);

    this.neonLight = new THREE.PointLight(0xff4466, 1.8, 10, 2);
    this.neonLight.position.set(0, 3.9, 3.8);
    this.scene.add(this.neonLight);

    window.addEventListener("resize", () => this.resize());
    this.resize();
    this.bindZoomControls();
    this.bindCameraControls();
    window.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === " " || e.code === "Space") e.preventDefault();
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (k === "g") this.toggleCoords();
      if (k === "p") this.toggleParcels();
      if (k === "m" && !e.repeat) this.toggleMusic();
      if (k === "c" && !e.repeat) this.toggleDrive();
      if (k === "f" && !e.repeat) this.toggleFootball();
      if (k === "b" && !e.repeat) this.togglePayment();
      if (k === "n" && !e.repeat) this.toggleNight();
      if (k === "escape") this.exitDrive();
      if (e.key === "F3" && !e.repeat) {
        e.preventDefault();
        this.togglePerfHud();
      }
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    this.setupCoords(container);
    this.setupParcels(container);
    this.setupAudio(container);
    this.setupFootball(container);
    this.setupPayment(container);
    this.setupNightMode(container);
    this.setupJoystick();
    this.setupMobileActionButtons();
  }

  bindCameraControls() {
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", (e) => {
      if (this.driveMode) return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      if (this.handle && this.raycaster.intersectObject(this.handle, false).length) {
        this.resizing = true;
        this.pointerCount++;
        e.preventDefault();
        return;
      }
      this.pointerCount++;
      if (this.pointerCount > 1) return;
      this.camDragging = true;
      this.camMoved = false;
      this.camLastX = e.clientX;
      this.camLastY = e.clientY;
      this.lastPointer = e;
    });
    el.addEventListener("pointermove", (e) => {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.hover.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.hover.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      if (this.resizing) {
        this.doResize();
        return;
      }
      if (!this.camDragging || this.pointerCount > 1) return;
      const dx = e.clientX - this.camLastX;
      const dy = e.clientY - this.camLastY;
      this.camLastX = e.clientX;
      this.camLastY = e.clientY;
      this.lastPointer = e;
      if (Math.abs(dx) + Math.abs(dy) < 2) return;
      this.camMoved = true;
      this.camAzimuth -= dx * 0.005;
      this.camElevation = Math.min(1.45, Math.max(0.06, this.camElevation + dy * 0.005));
    });
    const endDrag = () => {
      if (this.camDragging && !this.camMoved && this.pointerCount <= 1 && this.lastPointer)
        this.onPointer(this.lastPointer);
      this.camDragging = false;
      this.resizing = false;
      this.pointerCount = Math.max(0, this.pointerCount - 1);
      if (this.pointerCount < 2) this.pinchDist = 0;
    };
    el.addEventListener("pointerup", endDrag);
    el.addEventListener("pointercancel", endDrag);
    el.addEventListener("pointerleave", () => {
      this.camDragging = false;
    });
  }

  bindZoomControls() {
    const el = this.renderer.domElement;
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.setZoom(this.zoom * Math.exp(e.deltaY * 0.0015));
      },
      { passive: false },
    );

    el.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2) this.pinchDist = this.touchDist(e);
      },
      { passive: true },
    );
    el.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches.length === 2 && this.pinchDist > 0) {
          const d = this.touchDist(e);
          this.setZoom(this.zoom * (this.pinchDist / d));
          this.pinchDist = d;
        }
      },
      { passive: true },
    );
  }

  private touchDist(e: TouchEvent): number {
    const [a, b] = [e.touches[0], e.touches[1]];
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  setZoom(z: number) {
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, z));
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  box(
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    cast = true,
    receive = true,
  ): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = cast;
    m.receiveShadow = receive;
    (this.buildTarget ?? this.scene).add(m);
    return m;
  }

  cyl(
    rt: number,
    rb: number,
    h: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    seg = 20,
  ): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    (this.buildTarget ?? this.scene).add(m);
    return m;
  }

  buildWorld() {
    this.lights();
    const terrain = buildKasabaTerrain(this.scene);
    this.cityAnim = terrain.cityAnim;
    this.terrainGroup = terrain.group;
    this.buildingShell();
    this.interior();
    this.counterArea();
    this.kitchen();
    this.facade();
    this.shopDressing();
    this.outdoorProps();
    this.makeSteam();
    this.makeNightSky();
    // the main avenue in front of the shop is named after Atatürk
    this.makeStreetSign("Mustafa Kemal Atatürk Caddesi", 8.5, 11.5);
    this.foldShopGeometry();
  }

  /* ── Dükkânın sabit parçalarını katla ──
     Duvarlar, tezgâh gövdesi, mutfak, cephe ve dış donatı 450 küsur ayrı mesh
     ediyor ve hiçbiri kıpırdamıyor. Aynı materyali kullananlar tek geometride
     birleşiyor.

     Katlama, işareti olan hiçbir şeye dokunmuyor (foldGroup, userData taşıyan
     alt ağaçları ve ışıkları atlar); burada ayrıca çalışma zamanında referansı
     tutulan gruplar da elle korunuyor — hamburger yığını, buhar, sipariş
     tezgâhı, menü tabelası, gece göğü ve şehrin kendisi. */
  private foldShopGeometry() {
    const keep = new Set<THREE.Object3D>();
    for (const o of [
      this.burgerRoot,
      this.terrainGroup,
      this.prepGroup,
      this.handle,
      this.menuBoard,
      this.steamParticles,
      this.starsGroup,
      this.moonGroup,
      this.coordGroup,
      this.parcelGroup,
    ]) {
      if (o) keep.add(o);
    }
    foldGroup(this.scene, new Set(), keep);
  }

  private makeStreetSign(text: string, x: number, z: number) {
    const group = new THREE.Group();

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 4.2, 12),
      new THREE.MeshStandardMaterial({ color: 0x37474f, metalness: 0.5, roughness: 0.5 }),
    );
    pole.position.y = 2.1;
    pole.castShadow = true;
    group.add(pole);

    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 160;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#0d3b66";
    ctx.fillRect(0, 0, 1024, 160);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 1008, 144);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "bold 62px sans-serif";
    ctx.fillText(text, 512, 84);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 1.25),
      new THREE.MeshStandardMaterial({
        map: tex,
        side: THREE.DoubleSide,
        roughness: 0.6,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    sign.position.set(0, 3.6, 0.25);
    group.add(sign);

    group.position.set(x, 0, z);
    this.scene.add(group);
  }

  private setupJoystick() {
    const zone = document.getElementById("joystick-zone");
    const stick = document.getElementById("joystick-stick");
    if (!zone || !stick) return;

    let startX = 0;
    let startY = 0;
    let maxDist = 40;

    const onStart = (e: TouchEvent | PointerEvent) => {
      const rect = zone.getBoundingClientRect();
      startX = rect.left + rect.width / 2;
      startY = rect.top + rect.height / 2;
      onTouch(e);
    };

    const onTouch = (e: TouchEvent | PointerEvent) => {
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
      let dx = clientX - startX;
      let dy = clientY - startY;
      const dist = Math.hypot(dx, dy);
      if (dist > maxDist) {
        dx = (dx / dist) * maxDist;
        dy = (dy / dist) * maxDist;
      }
      stick.style.transform = `translate(${dx}px, ${dy}px)`;
      this.joystickX = dx / maxDist;
      this.joystickY = -dy / maxDist;
    };

    const onEnd = () => {
      stick.style.transform = "translate(0px, 0px)";
      this.joystickX = 0;
      this.joystickY = 0;
    };

    zone.addEventListener("touchstart", (e) => { e.preventDefault(); onStart(e); }, { passive: false });
    zone.addEventListener("touchmove", (e) => { e.preventDefault(); onTouch(e); }, { passive: false });
    zone.addEventListener("touchend", (e) => { e.preventDefault(); onEnd(); });
    zone.addEventListener("touchcancel", (e) => { e.preventDefault(); onEnd(); });
  }

  private setupMobileActionButtons() {
    const btn1 = document.getElementById("btn-mobile-action1");
    const btn2 = document.getElementById("btn-mobile-action2");
    if (btn1) {
      btn1.addEventListener("pointerdown", () => {
        if (this.driveMode) this.keys.add(" ");
        if (this.footballMode) {
          this.doPass();
          sfx.playPass();
        }
      });
      btn1.addEventListener("pointerup", () => {
        if (this.driveMode) this.keys.delete(" ");
      });
    }
    if (btn2) {
      btn2.addEventListener("pointerdown", () => {
        if (this.footballMode && this.avatar) {
          const fx = Math.cos(this.avatarHeading);
          const fz = -Math.sin(this.avatarHeading);
          this.ballVel.set(fx * 22, 0, fz * 22);
          sfx.playKick();
        }
      });
    }
  }

  private updateMobileControlsVisibility() {
    const joystick = document.getElementById("joystick-zone");
    const actBtns = document.getElementById("mobile-action-buttons");
    const btn1 = document.getElementById("btn-mobile-action1");
    const btn2 = document.getElementById("btn-mobile-action2");

    const isMobile = window.innerWidth <= 768;

    if ((this.driveMode || this.footballMode) && isMobile) {
      if (joystick) joystick.style.display = "flex";
      if (actBtns) actBtns.style.display = "flex";
      
      if (this.driveMode) {
        if (btn1) {
          btn1.style.display = "block";
          btn1.textContent = "FREN";
        }
        if (btn2) btn2.style.display = "none";
      } else if (this.footballMode) {
        if (btn1) {
          btn1.style.display = "block";
          btn1.textContent = "PAS";
        }
        if (btn2) {
          btn2.style.display = "block";
          btn2.textContent = "ŞUT";
        }
      }
    } else {
      if (joystick) joystick.style.display = "none";
      if (actBtns) actBtns.style.display = "none";
    }
  }

  // world-space reference: a grid (each cell = 5 units = S), origin + intersection axes,
  // and a live HUD showing the cursor's ground (X, Z) coordinates. Toggle with the "g" key.
  private setupCoords(container: HTMLElement) {
    const g = new THREE.Group();
    const grid = new THREE.GridHelper(600, 120, 0x88aaff, 0x39414e);
    const gm = grid.material as THREE.Material;
    gm.transparent = true;
    gm.opacity = 0.35;
    grid.position.y = 0.02;
    g.add(grid);

    const origin = new THREE.AxesHelper(12);
    g.add(origin);
    const junc = new THREE.AxesHelper(5);
    junc.position.set(-14, 0.05, 14);
    g.add(junc);

    g.visible = this.coordVisible;
    this.scene.add(g);
    this.coordGroup = g;

    const hud = document.createElement("div");
    hud.style.cssText =
      "position:absolute;left:10px;bottom:10px;padding:6px 10px;background:rgba(0,0,0,0.55);" +
      "color:#bfe3ff;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;border-radius:6px;" +
      "pointer-events:none;z-index:50;white-space:pre;";
    hud.textContent = "X: –   Z: –\nAda: –  Parsel: –";
    hud.style.display = this.coordVisible ? "" : "none";
    container.appendChild(hud);
    this.hudEl = hud;
  }

  toggleCoords() {
    this.coordVisible = !this.coordVisible;
    if (this.coordGroup) this.coordGroup.visible = this.coordVisible;
    if (this.hudEl) this.hudEl.style.display = this.coordVisible ? "" : "none";
  }

  private setupDrive(container: HTMLElement) {
    const pc = getPorscheTemplate() ? makePorscheCar() : makeCar(0xc0392b, 0);
    pc.position.set(0, 0, 14);
    this.playerHeading = 0;
    pc.rotation.y = 0;
    setHeadlights(pc, true);
    this.scene.add(pc);
    this.playerCar = pc;

    const btn = document.createElement("button");
    btn.textContent = "Sür (C)";
    btn.style.cssText =
      "position:fixed;right:10px;bottom:10px;z-index:200;padding:9px 12px;cursor:pointer;" +
      "font:14px ui-monospace,monospace;border-radius:8px;border:1px solid #5d4037;" +
      "background:#fff3e0;color:#3d2b1f;";
    btn.addEventListener("click", () => { this.toggleDrive(); btn.blur(); });
    container.appendChild(btn);
    this.driveBtn = btn;

    const hud = document.createElement("div");
    hud.style.cssText =
      "position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:200;" +
      "padding:7px 12px;background:rgba(0,0,0,0.6);color:#ffe082;font:13px ui-monospace,monospace;" +
      "border-radius:8px;display:none;pointer-events:none;";
    hud.textContent = "Sürüş modu  •  W A S D / Ok tuşları  •  C ile çık";
    container.appendChild(hud);
    this.driveHud = hud;

    // Fuel gauge: use the chip in the HUD bar
    this.fuelHudEl = document.getElementById("hud-fuel-chip");

    // Refuel button (visible near gas station)
    const refBtn = document.createElement("button");
    refBtn.textContent = "⛽ Yakıt Al (F)";
    refBtn.style.cssText =
      "position:fixed;right:10px;bottom:220px;z-index:200;padding:9px 14px;cursor:pointer;" +
      "font:bold 14px ui-monospace,monospace;border-radius:8px;border:1px solid #4caf50;" +
      "background:linear-gradient(135deg,#1b5e20,#2e7d32);color:#c8e6c9;display:none;" +
      "box-shadow:0 2px 8px rgba(0,0,0,0.4);";
    refBtn.addEventListener("click", () => { this.openRefuelModal(); refBtn.blur(); });
    container.appendChild(refBtn);
    this.refuelBtnEl = refBtn;
  }

  toggleDrive() {
    this.driveMode = !this.driveMode;
    if (this.driveHud) this.driveHud.style.display = this.driveMode ? "block" : "none";
    if (this.fuelHudEl) this.fuelHudEl.style.display = this.driveMode ? "block" : "none";
    if (!this.driveMode && this.refuelBtnEl) this.refuelBtnEl.style.display = "none";
    if (this.driveBtn) this.driveBtn.textContent = this.driveMode ? "Bırak (C)" : "Sür (C)";
    if (this.driveMode && this.playerCar) {
      this.camTarget.set(this.playerCar.position.x, 1.2, this.playerCar.position.z);
      this.vx = 0;
      this.vz = 0;
    }
    this.updateMobileControlsVisibility();
  }

  toggleDrivePublic() {
    this.toggleDrive();
  }

  exitDrive() {
    if (!this.driveMode) return;
    this.driveMode = false;
    if (this.driveHud) this.driveHud.style.display = "none";
    if (this.fuelHudEl) this.fuelHudEl.style.display = "none";
    if (this.refuelBtnEl) this.refuelBtnEl.style.display = "none";
    if (this.driveBtn) this.driveBtn.textContent = "Sür (C)";
    this.updateMobileControlsVisibility();
  }

  exitDrivePublic() {
    this.exitDrive();
  }

  // ── Fuel: refuel modal ──
  private openRefuelModal() {
    const modal = document.getElementById("modal-refuel");
    if (!modal) return;
    modal.classList.add("show");
    const needed = Math.ceil(this.playerFuelCapacity - this.playerFuel);
    const infoEl = document.getElementById("refuel-info");
    if (infoEl) infoEl.textContent = `Mevcut: ${this.playerFuel.toFixed(1)}L / ${this.playerFuelCapacity}L`;
    const inputEl = document.getElementById("refuel-amount") as HTMLInputElement | null;
    if (inputEl) {
      inputEl.max = String(needed);
      inputEl.value = String(Math.min(10, needed));
      inputEl.oninput = () => this.updateRefuelCost();
    }
    this.updateRefuelCost();
  }

  private updateRefuelCost() {
    const inputEl = document.getElementById("refuel-amount") as HTMLInputElement | null;
    const costEl = document.getElementById("refuel-cost");
    if (inputEl && costEl) {
      const litres = Math.max(0, parseInt(inputEl.value) || 0);
      costEl.textContent = `${litres * 2} ₺`;
    }
  }

  doRefuel() {
    const inputEl = document.getElementById("refuel-amount") as HTMLInputElement | null;
    if (!inputEl || !this.gameState) return;
    const needed = this.playerFuelCapacity - this.playerFuel;
    const litres = Math.max(0, Math.min(parseInt(inputEl.value) || 0, Math.ceil(needed)));
    if (litres <= 0) return;
    const cost = litres * 2;
    if (this.gameState.money < cost) {
      const toasts = document.getElementById("toasts");
      if (toasts) {
        const el = document.createElement("div");
        el.className = "toast bad";
        el.textContent = "Yetersiz bakiye!";
        toasts.appendChild(el);
        setTimeout(() => el.remove(), 3000);
      }
      return;
    }
    this.gameState.money -= cost;
    this.playerFuel = Math.min(this.playerFuelCapacity, this.playerFuel + litres);
    this.fuelEmptyToastShown = false;
    const modal = document.getElementById("modal-refuel");
    if (modal) modal.classList.remove("show");
    const toasts = document.getElementById("toasts");
    if (toasts) {
      const el = document.createElement("div");
      el.className = "toast good";
      el.textContent = `⛽ ${litres}L yakıt alındı! (-${cost} ₺)`;
      toasts.appendChild(el);
      setTimeout(() => el.remove(), 3000);
    }
    const moneyEl = document.getElementById("hud-money");
    if (moneyEl) moneyEl.textContent = String(this.gameState.money);
  }

  editorMode = false;
  selectedBuildingId: string | null = null;
  selectionBox: THREE.BoxHelper | null = null;
  addingBuildingMode = false;
  addingParkingMode = false;
  addingLampMode = false;
  addingTreeMode = false;
  addingGasStationMode = false;
  selectedTreeType = 0;
  parkingCapacity = 8;
  onBuildingSelect: ((bldg: BuildingInfo | null) => void) | null = null;

  toggleEditor(force?: boolean) {
    this.editorMode = force !== undefined ? force : !this.editorMode;
    if (!this.editorMode) {
      this.clearBuildingSelection();
      this.addingBuildingMode = false;
      this.addingParkingMode = false;
      this.addingLampMode = false;
      this.addingTreeMode = false;
      this.addingGasStationMode = false;
    }
    const panel = document.getElementById("editor-panel");
    if (panel) panel.style.display = this.editorMode ? "block" : "none";
    if (this.editorMode) {
      if (this.driveMode) this.exitDrive();
      if (this.footballMode) this.toggleFootball();
      sfx.playClick();
      this.camDist0 = 45;
      this.camElevation = 0.55;
    }
    this.updateMobileControlsVisibility();
  }

  selectBuilding(id: string | null) {
    this.selectedBuildingId = id;
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.dispose();
      this.selectionBox = null;
    }
    if (!id || !this.cityAnim) {
      this.onBuildingSelect?.(null);
      return;
    }
    const b = this.cityAnim.buildings.get(id);
    if (b && b.group && !b.deleted) {
      this.selectionBox = new THREE.BoxHelper(b.group, 0xffff00);
      this.selectionBox.renderOrder = 999;
      (this.selectionBox.material as THREE.Material).depthTest = false;
      this.scene.add(this.selectionBox);
      this.camTarget.set(b.x, 2, b.z);
      this.onBuildingSelect?.(b);
      sfx.playClick();
    } else {
      this.onBuildingSelect?.(null);
    }
  }

  clearBuildingSelection() {
    this.selectBuilding(null);
  }

  moveSelectedBuilding(dx: number, dz: number) {
    if (!this.selectedBuildingId || !this.cityAnim) return;
    const ok = moveBuildingById(this.cityAnim, this.selectedBuildingId, dx, dz);
    if (ok && this.selectionBox && this.cityAnim.buildings.get(this.selectedBuildingId)?.group) {
      this.selectionBox.update();
      const b = this.cityAnim.buildings.get(this.selectedBuildingId);
      if (b) this.camTarget.set(b.x, 2, b.z);
      sfx.playClick();
    }
  }

  rotateSelectedBuilding() {
    if (!this.selectedBuildingId || !this.cityAnim) return;
    const ok = rotateBuildingById(this.cityAnim, this.selectedBuildingId);
    if (ok && this.selectionBox) {
      this.selectionBox.update();
      sfx.playClick();
    }
  }

  demolishSelectedBuilding() {
    if (!this.selectedBuildingId || !this.cityAnim) return;
    const id = this.selectedBuildingId;
    const ok = removeBuildingById(this.cityAnim, id);
    if (ok) {
      this.clearBuildingSelection();
      sfx.playServe();
    }
  }

  addNewBuildingAt(x: number, z: number) {
    if (!this.cityAnim) return;
    const b = addCustomBuilding(this.cityAnim, x, z);
    if (b) {
      this.selectBuilding(b.id);
      sfx.playAdd();
    }
  }

  addParkingLotAt(x: number, z: number, capacity: number) {
    if (!this.cityAnim) return;
    const b = addCustomParkingLot(this.cityAnim, x, z, capacity);
    if (b) {
      this.selectBuilding(b.id);
      sfx.playAdd();
    }
  }

  addLampAt(x: number, z: number) {
    if (!this.cityAnim) return;
    const b = addCustomLamp(this.cityAnim, x, z);
    if (b) {
      this.selectBuilding(b.id);
      sfx.playAdd();
      if (this.nightMode) setCityNightMode(this.cityAnim, true);
    }
  }

  addTreeAt(x: number, z: number, treeType = 0) {
    if (!this.cityAnim) return;
    const b = addCustomTree(this.cityAnim, x, z, treeType);
    if (b) {
      this.selectBuilding(b.id);
      sfx.playAdd();
    }
  }

  addGasStationAt(x: number, z: number) {
    if (!this.cityAnim) return;
    const b = addCustomGasStation(this.cityAnim, x, z);
    if (b) {
      this.selectBuilding(b.id);
      sfx.playAdd();
    }
  }

  resetCityLayout() {
    if (!this.cityAnim) return;
    resetCityBuildings(this.cityAnim);
    this.clearBuildingSelection();
    sfx.playServe();
  }

  private updateDrive(dt: number) {
    const car = this.playerCar!;
    const accel = 20;
    const maxSpeed = 30;
    const turnRate = 1.9;
    const handbrake = this.keys.has(" ") || this.keys.has("spacebar");

    let throttle = 0;
    if (this.keys.has("w") || this.keys.has("arrowup")) throttle += 1;
    if (this.keys.has("s") || this.keys.has("arrowdown")) throttle -= 1;
    if (Math.abs(this.joystickY) > 0.15) throttle += this.joystickY;
    if (this.playerFuel <= 0) throttle = 0; // no fuel = no throttle

    let targetSteer = 0;
    if (this.keys.has("a") || this.keys.has("arrowleft")) targetSteer += 1;
    if (this.keys.has("d") || this.keys.has("arrowright")) targetSteer -= 1;
    if (Math.abs(this.joystickX) > 0.15) targetSteer -= this.joystickX;
    this.playerSteer += (targetSteer - this.playerSteer) * Math.min(1, dt * 6);

    const speed = Math.hypot(this.vx, this.vz);
    const fwdNow = this.vx * Math.cos(this.playerHeading) + this.vz * -Math.sin(this.playerHeading);
    const movingFwd = fwdNow >= 0;

    if (speed > 0.3) {
      const dir = movingFwd ? 1 : -1;
      const gripScale = Math.min(1, speed / 6);
      this.playerHeading += this.playerSteer * turnRate * dt * dir * gripScale;
    }

    const nfx = Math.cos(this.playerHeading);
    const nfz = -Math.sin(this.playerHeading);

    if (throttle > 0) {
      this.vx += nfx * accel * dt;
      this.vz += nfz * accel * dt;
    } else if (throttle < 0) {
      if (fwdNow > 0.5) {
        this.vx -= nfx * accel * 1.3 * dt;
        this.vz -= nfz * accel * 1.3 * dt;
      } else {
        this.vx -= nfx * accel * 0.6 * dt;
        this.vz -= nfz * accel * 0.6 * dt;
      }
    }

    // grip: kill lateral velocity; handbrake keeps lateral (slide/drift)
    const fwdComp = this.vx * nfx + this.vz * nfz;
    const latx = this.vx - nfx * fwdComp;
    const latz = this.vz - nfz * fwdComp;
    const latKeep = handbrake ? 0.97 : 0.8;
    const latDamp = Math.pow(latKeep, dt * 60);
    this.vx = nfx * fwdComp + latx * latDamp;
    this.vz = nfz * fwdComp + latz * latDamp;

    const drag = Math.pow(handbrake ? 0.995 : 0.985, dt * 60);
    this.vx *= drag;
    this.vz *= drag;

    const sp = Math.hypot(this.vx, this.vz);
    if (sp > maxSpeed) {
      this.vx *= maxSpeed / sp;
      this.vz *= maxSpeed / sp;
    }

    // integrate with axis-separated collision so the car slides along walls / other cars
    const r = 0.65;
    const nx = car.position.x + this.vx * dt;
    if (!this.hitsCollider(nx, car.position.z, r) && !this.hitsVehicle(nx, car.position.z, r)) {
      car.position.x = nx;
    } else {
      this.vx *= -0.1;
    }
    const nz = car.position.z + this.vz * dt;
    if (!this.hitsCollider(car.position.x, nz, r) && !this.hitsVehicle(car.position.x, nz, r)) {
      car.position.z = nz;
    } else {
      this.vz *= -0.1;
    }

    car.position.x = THREE.MathUtils.clamp(car.position.x, -290, 290);
    car.position.z = THREE.MathUtils.clamp(car.position.z, -290, 290);
    car.rotation.y = this.playerHeading;
    car.position.y = Math.abs(Math.sin(this.animT * 8 + car.position.x)) * 0.015;

    const dist = 9;
    const height = 5;
    const look = 7;
    const desired = new THREE.Vector3(car.position.x - nfx * dist, height, car.position.z - nfz * dist);
    this.camera.position.lerp(desired, 1 - Math.pow(0.0006, dt));
    this.camera.lookAt(car.position.x + nfx * look, 1.4, car.position.z + nfz * look);

    // ── Fuel consumption: 0.02 L/s when moving ──
    const curSpeed = Math.hypot(this.vx, this.vz);
    if (curSpeed > 0.5 && this.playerFuel > 0) {
      this.playerFuel -= 0.02 * dt;
      if (this.playerFuel < 0) this.playerFuel = 0;
    }
    if (this.playerFuel <= 0 && !this.fuelEmptyToastShown) {
      this.fuelEmptyToastShown = true;
      const toasts = document.getElementById("toasts");
      if (toasts) {
        const el = document.createElement("div");
        el.className = "toast bad";
        el.textContent = "⛽ Yakıt bitti! Benzin istasyonuna gidin.";
        toasts.appendChild(el);
        setTimeout(() => el.remove(), 4000);
      }
    }
    const fuelValEl = document.getElementById("hud-fuel");
    if (fuelValEl) {
      fuelValEl.textContent = `${this.playerFuel.toFixed(1)}/${this.playerFuelCapacity} L`;
      fuelValEl.style.color = this.playerFuel < 10 ? "#ef5350" : this.playerFuel < 25 ? "#ffb74d" : "";
    }
    if (this.keys.has("f") && this.nearGasStation && this.playerFuel < this.playerFuelCapacity) {
      this.keys.delete("f");
      this.openRefuelModal();
    }
  }

  private hitsCollider(x: number, z: number, r: number): boolean {
    // 1. Static City Colliders (curbs, walls, fences)
    const cols = this.cityAnim?.colliders;
    if (cols) {
      for (const b of cols) {
        if (x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r) return true;
      }
    }

    // 2. Main Hamburger Shop Building Shell
    if (x > -5.8 - r && x < 5.8 + r && z > -5.8 - r && z < 3.6 + r) return true;

    // 3. All City & Imar Editor Buildings / Structures
    if (this.cityAnim?.buildings) {
      for (const b of this.cityAnim.buildings.values()) {
        if (b.deleted) continue;
        // gas stations have their own precise colliders (store + pump islands);
        // skip the full-footprint box so the player car can drive in
        if (b.type === "gas_station") continue;
        const hw = (b.w || 4) / 2;
        const hd = (b.d || 4) / 2;
        if (x > b.x - hw - r && x < b.x + hw + r && z > b.z - hd - r && z < b.z + hd + r) {
          return true;
        }
      }
    }

    return false;
  }

  private hitsVehicle(x: number, z: number, r: number): boolean {
    const vs = this.cityAnim?.vehicles;
    if (!vs) return false;
    const rr = (r + 0.65) * (r + 0.65);
    for (const v of vs) {
      if (v === this.playerCar || !v.visible) continue;
      const dx = x - v.position.x;
      const dz = z - v.position.z;
      if (dx * dx + dz * dz < rr) return true;
    }
    return false;
  }

  private checkPedestrianHits() {
    const car = this.playerCar;
    const people = this.cityAnim?.people;
    if (!car || !people) return;
    const px = car.position.x;
    const pz = car.position.z;
    for (const p of people) {
      if (p.fallen) continue;
      const dx = p.root.position.x - px;
      const dz = p.root.position.z - pz;
      if (dx * dx + dz * dz < 3.0 * 3.0) {
        p.fallen = true;
        p.fallDir = (Math.random() - 0.5) * 0.7;
      }
    }
  }

  private setupAudio(container: HTMLElement) {
    const btn = document.createElement("button");
    btn.textContent = "Müzik (M)";
    btn.style.cssText =
      "position:fixed;right:10px;bottom:46px;z-index:200;padding:9px 12px;cursor:pointer;" +
      "font:14px ui-monospace,monospace;border-radius:8px;border:1px solid #1565c0;" +
      "background:#e3f2fd;color:#0d47a1;";
    btn.addEventListener("click", () => this.toggleMusic());
    container.appendChild(btn);
    this.musicBtn = btn;
  }

  private toggleMusic() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new Ctx();
      this.musicGain = this.audioCtx.createGain();
      this.musicGain.gain.value = 0.12;
      this.musicGain.connect(this.audioCtx.destination);
    }
    void this.audioCtx.resume();
    this.musicOn = !this.musicOn;
    if (this.musicBtn) this.musicBtn.textContent = this.musicOn ? "Müzik kapalı (M)" : "Müzik (M)";
    if (this.musicOn) {
      this.nextNote = this.audioCtx.currentTime + 0.1;
      this.beat = 0;
      this.scheduleMusic();
    } else if (this.musicTimer !== null) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private scheduleMusic() {
    if (!this.audioCtx || !this.musicGain || !this.musicOn) return;
    const beatDur = 0.5;
    while (this.nextNote < this.audioCtx.currentTime + 0.25) {
      this.playBeat(this.nextNote);
      this.nextNote += beatDur;
      this.beat++;
    }
    this.musicTimer = window.setTimeout(() => this.scheduleMusic(), 60);
  }

  private playBeat(t: number) {
    if (!this.audioCtx || !this.musicGain) return;
    const prog = [
      [220.0, 261.63, 329.63],
      [174.61, 220.0, 261.63],
      [261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66],
    ];
    const chord = prog[Math.floor(this.beat / 4) % prog.length];
    const idx = this.beat % 4;
    if (idx === 0) this.tone(t, chord[0] / 2, 1.6, "sine", 0.5);
    this.tone(t, chord[idx], 0.45, "triangle", 0.32);
  }

  private tone(t: number, freq: number, dur: number, type: OscillatorType, gain: number) {
    if (!this.audioCtx || !this.musicGain) return;
    const o = this.audioCtx.createOscillator();
    const g = this.audioCtx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.musicGain);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private setupFootball(container: HTMLElement) {
    const blue = 0x1565c0;
    const red = 0xc62828;
    const cx = this.fieldCenter.x;
    const cz = this.fieldCenter.z;
    const av = this.makeAvatar(blue);
    av.position.set(cx - 30, 0, cz);
    av.rotation.y = Math.PI / 2;
    this.scene.add(av);
    this.avatar = av;

    // static team players for ambience (formation) — relative to field center
    const aPos: [number, number][] = [
      [cx - 42, cz],
      [cx - 22, cz - 18],
      [cx - 22, cz + 18],
      [cx - 2, cz],
    ];
    const bPos: [number, number][] = [
      [cx + 42, cz],
      [cx + 22, cz - 18],
      [cx + 22, cz + 18],
      [cx + 2, cz],
    ];
    for (const [x, z] of aPos) {
      const p = this.makeAvatar(blue);
      p.position.set(x, 0, z);
      p.rotation.y = Math.PI / 2;
      this.scene.add(p);
      this.footPlayers.push(p);
    }
    for (const [x, z] of bPos) {
      const p = this.makeAvatar(red);
      p.position.set(x, 0, z);
      p.rotation.y = -Math.PI / 2;
      this.scene.add(p);
    }

    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.35, 18, 14),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }),
    );
    ball.position.set(this.fieldCenter.x, 0.35, this.fieldCenter.z + 8);
    ball.castShadow = true;
    this.scene.add(ball);
    this.ball = ball;

    const btn = document.createElement("button");
    btn.textContent = "Futbol (F)";
    btn.style.cssText =
      "position:fixed;right:10px;bottom:82px;z-index:200;padding:9px 12px;cursor:pointer;" +
      "font:14px ui-monospace,monospace;border-radius:8px;border:1px solid #2e7d32;" +
      "background:#e8f5e9;color:#1b5e20;";
    btn.addEventListener("click", () => { this.toggleFootball(); btn.blur(); });
    container.appendChild(btn);
    this.footballBtn = btn;

    // scoreboard HUD (shown only during football mode)
    const sb = document.createElement("div");
    sb.style.cssText =
      "position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:200;display:none;" +
      "padding:8px 16px;font:700 20px ui-monospace,monospace;border-radius:10px;" +
      "border:1px solid #2e7d32;background:rgba(232,245,233,0.95);color:#1b5e20;text-align:center;";
    container.appendChild(sb);
    this.scoreHud = sb;

    // controls hint (shown only during football mode)
    const hint = document.createElement("div");
    hint.style.cssText =
      "position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:200;display:none;" +
      "padding:4px 12px;font:12px ui-monospace,monospace;border-radius:8px;" +
      "background:rgba(255,255,255,0.85);color:#333;text-align:center;";
    hint.textContent = "WASD: hareket   ·   BOŞLUK: şut   ·   E: pas   ·   F: çık";
    container.appendChild(hint);
    this.footHint = hint;
  }

  private updateScoreboard() {
    if (!this.scoreHud) return;
    const txt =
      `TAKIM A  ${this.scoreA} - ${this.scoreB}  TAKIM B` +
      (this.goalCd > 0 ? "   GOL!" : "");
    if (txt !== this.scoreTextCache) {
      this.scoreHud.textContent = txt;
      this.scoreTextCache = txt;
    }
  }

  private onGoal() {
    const fc = this.fieldCenter;
    if (this.ball) this.ball.position.set(fc.x, 0.35, fc.z);
    this.ballVel.set(0, 0, 0);
    this.goalCd = 1.5;
    sfx.playGoal();
  }

  // PAS: topu en yakın takım arkadaşına (mavi) veya bakılan yöne orta sertlikte gönderir
  private doPass() {
    if (!this.ball || !this.avatar) return;
    const bx = this.ball.position.x, bz = this.ball.position.z;
    let best: THREE.Group | null = null;
    let bestD = Infinity;
    for (const p of this.footPlayers) {
      if (p === this.avatar) continue;
      const d = Math.hypot(p.position.x - bx, p.position.z - bz);
      if (d < bestD) { bestD = d; best = p; }
    }
    const passSpeed = 14;
    if (best && bestD < 80) {
      const dx = best.position.x - bx;
      const dz = best.position.z - bz;
      const len = Math.hypot(dx, dz) || 1;
      this.ballVel.set((dx / len) * passSpeed, 0, (dz / len) * passSpeed);
    } else {
      const fx = Math.cos(this.avatarHeading);
      const fz = -Math.sin(this.avatarHeading);
      this.ballVel.set(fx * 11, 0, fz * 11);
    }
  }

  private makeAvatar(jersey = 0x1565c0): THREE.Group {
    const g = new THREE.Group();
    const M = (c: number, r = 0.8) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
    const skin = 0xffcc99;
    const hair = 0x3e2723;
    const shortsC = 0x101820;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 16), M(skin, 0.7));
    head.position.y = 1.6;
    head.castShadow = true;
    g.add(head);
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.62),
      M(hair, 0.95),
    );
    hairCap.position.y = 1.62;
    g.add(hairCap);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 10), M(skin, 0.7));
    neck.position.y = 1.46;
    g.add(neck);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.42, 6, 14), M(jersey, 0.8));
    torso.position.y = 1.18;
    torso.castShadow = true;
    g.add(torso);
    const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.1, 4, 12), M(shortsC, 0.85));
    hips.position.y = 0.9;
    g.add(hips);

    const mkLeg = (side: number) => {
      const grp = new THREE.Group();
      grp.position.set(0.1 * side, 0.86, 0);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.32, 4, 10), M(skin, 0.7));
      thigh.position.y = -0.22;
      thigh.castShadow = true;
      grp.add(thigh);
      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.28, 4, 10), M(0xffffff, 0.6));
      shin.position.y = -0.6;
      grp.add(shin);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.09, 0.27), M(0x111111, 0.5));
      shoe.position.set(0, -0.78, 0.05);
      grp.add(shoe);
      g.add(grp);
      return grp;
    };
    const legL = mkLeg(-1);
    const legR = mkLeg(1);

    const mkArm = (side: number) => {
      const grp = new THREE.Group();
      grp.position.set(0.23 * side, 1.34, 0);
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.26, 4, 8), M(skin, 0.7));
      upper.position.y = -0.16;
      upper.castShadow = true;
      grp.add(upper);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), M(skin, 0.7));
      hand.position.y = -0.33;
      grp.add(hand);
      g.add(grp);
      return grp;
    };
    const armL = mkArm(-1);
    const armR = mkArm(1);

    g.userData = { legL, legR, armL, armR };
    return g;
  }

  toggleFootball() {
    this.footballMode = !this.footballMode;
    if (this.footballMode && this.driveMode) this.exitDrive();
    if (this.footballMode && this.avatar) this.camTarget.set(this.avatar.position.x, 1.2, this.avatar.position.z);
    if (this.footballBtn)
      this.footballBtn.textContent = this.footballMode ? "Futbolu bırak (F)" : "Futbol (F)";
    if (this.scoreHud) this.scoreHud.style.display = this.footballMode ? "block" : "none";
    if (this.footHint) this.footHint.style.display = this.footballMode ? "block" : "none";
    if (this.footballMode) {
      this.scoreA = 0;
      this.scoreB = 0;
      this.goalCd = 0;
      this.updateScoreboard();
    }
    this.updateMobileControlsVisibility();
  }

  toggleFootballPublic() {
    this.toggleFootball();
  }

  private setupPayment(container: HTMLElement) {
    const btn = document.createElement("button");
    btn.textContent = "Maç Ücreti (B)";
    btn.style.cssText =
      "position:fixed;right:10px;bottom:118px;z-index:200;padding:9px 12px;cursor:pointer;" +
      "font:14px ui-monospace,monospace;border-radius:8px;border:1px solid #6a1b9a;" +
      "background:#f3e5f5;color:#4a148c;";
    btn.addEventListener("click", () => { this.togglePayment(); btn.blur(); });
    container.appendChild(btn);

    const ov = document.createElement("div");
    ov.style.cssText =
      "position:fixed;inset:0;z-index:300;display:none;align-items:center;justify-content:center;" +
      "background:rgba(0,0,0,0.55);";
    const panel = document.createElement("div");
    panel.style.cssText =
      "width:360px;max-width:92vw;background:#fff;color:#222;border-radius:12px;padding:16px;" +
      "font:14px ui-monospace,monospace;box-shadow:0 10px 40px rgba(0,0,0,0.4);";
    ov.appendChild(panel);
    container.appendChild(ov);
    this.payEl = panel;
    this.payOverlay = ov;
    this.renderPayment();
  }

  private togglePayment() {
    if (!this.payOverlay) return;
    const show = this.payOverlay.style.display !== "flex";
    this.payOverlay.style.display = show ? "flex" : "none";
    if (show) this.renderPayment();
  }

  private renderPayment() {
    const p = this.payEl;
    if (!p) return;
    const s = this.pay;
    const btn = (id: string, label: string, color: string) =>
      `<button id="${id}" style="margin:4px 4px 0 0;padding:7px 10px;cursor:pointer;border-radius:7px;border:1px solid ${color};background:#fff;color:${color};font:13px ui-monospace,monospace;">${label}</button>`;
    let html = `<div style="font-weight:800;font-size:16px;margin-bottom:4px;">⚽ MAÇ ÜCRETİ <span style="font-weight:400;color:#888;">(prototip)</span></div>`;
    html += `<div style="color:#666;font-size:11px;margin-bottom:10px;">Gerçek ödeme sonra bağlanır (Stripe / Iyzico). Şimdi yerel simülasyon.</div>`;

    if (!s.started) {
      html += `<div>Mod: ${btn("m6", "3-3 (6)", "#1565c0")} ${btn("m10", "5-5 (10)", "#c62828")}</div>`;
      html += `<div style="margin:8px 0;">Katılım ücreti: <input id="fee" type="number" value="${s.fee}" style="width:72px;padding:3px;"/> ₺</div>`;
      html += btn("start", `Maçı Başlat — Herkes Öder (${s.mode} × ${s.fee} = ${s.mode * s.fee}₺)`, "#2e7d32");
    } else {
      html += `<div>Pot: <b>${s.mode * s.fee} ₺</b> &nbsp;(${s.mode} oyuncu × ${s.fee}₺)</div>`;
      if (!s.finished) {
        html += `<div style="margin-top:10px;">Maç bitti — kazanan:</div>`;
        html += btn("winA", "Takım A Kazandı", "#1565c0") + btn("winB", "Takım B Kazandı", "#c62828");
      } else {
        const winners = s.mode / 2;
        const losers = s.mode - winners;
        const each = (losers * s.fee) / winners;
        html += `<div style="margin-top:8px;color:#2e7d32;"><b>Takım ${s.winner === 1 ? "A" : "B"} kazandı.</b></div>`;
        html += `<div>Kaybeden ${losers} oyuncunun ${losers * s.fee}₺'si, ${winners} kazanana paylaştırıldı.</div>`;
        html += `<div>Her kazanan: <b>${each.toFixed(2)} ₺</b> aldı.</div>`;
      }
      html += btn("reset", "Yeni Maç", "#555");
    }
    html += `<div style="margin-top:12px;text-align:right;">${btn("close", "Kapat", "#999")}</div>`;
    p.innerHTML = html;

    const q = (id: string) => p.querySelector("#" + id);
    q("close")?.addEventListener("click", () => this.togglePayment());
    q("m6")?.addEventListener("click", () => { this.pay.mode = 6; this.renderPayment(); });
    q("m10")?.addEventListener("click", () => { this.pay.mode = 10; this.renderPayment(); });
    const feeEl = q("fee") as HTMLInputElement | null;
    feeEl?.addEventListener("change", () => {
      const v = parseInt(feeEl.value, 10) || 0;
      this.pay.fee = v;
      this.renderPayment();
    });
    q("start")?.addEventListener("click", () => { this.pay.started = true; this.renderPayment(); });
    q("winA")?.addEventListener("click", () => { this.pay.finished = true; this.pay.winner = 1; this.renderPayment(); });
    q("winB")?.addEventListener("click", () => { this.pay.finished = true; this.pay.winner = 2; this.renderPayment(); });
    q("reset")?.addEventListener("click", () => {
      this.pay = { mode: this.pay.mode, fee: this.pay.fee, started: false, finished: false, winner: 0 };
      this.renderPayment();
    });
  }

  private updateFootball(dt: number) {
    const av = this.avatar!;
    const ball = this.ball!;
    const fx = Math.cos(this.avatarHeading);
    const fz = -Math.sin(this.avatarHeading);

    let inF = 0;
    if (this.keys.has("w") || this.keys.has("arrowup")) inF += 1;
    if (this.keys.has("s") || this.keys.has("arrowdown")) inF -= 1;
    if (Math.abs(this.joystickY) > 0.15) inF += this.joystickY;
    let st = 0;
    if (this.keys.has("a") || this.keys.has("arrowleft")) st += 1;
    if (this.keys.has("d") || this.keys.has("arrowright")) st -= 1;
    if (Math.abs(this.joystickX) > 0.15) st -= this.joystickX;

    this.avatarHeading += st * 2.8 * dt;
    const speed = 6;
    const fc = this.fieldCenter;
    av.position.x = THREE.MathUtils.clamp(av.position.x + fx * inF * speed * dt, fc.x - 52.5, fc.x + 52.5);
    av.position.z = THREE.MathUtils.clamp(av.position.z + fz * inF * speed * dt, fc.z - 34, fc.z + 34);
    av.rotation.y = this.avatarHeading;

    const u = av.userData as { legL: THREE.Mesh; legR: THREE.Mesh; armL: THREE.Mesh; armR: THREE.Mesh };
    if (inF !== 0) this.avGait += dt * 10;
    const sw = Math.sin(this.avGait) * (inF !== 0 ? 0.6 : 0);
    u.legL.rotation.x = sw;
    u.legR.rotation.x = -sw;
    u.armL.rotation.x = -sw * 0.7;
    u.armR.rotation.x = sw * 0.7;

    // ball: dribble when close & moving, else free roll, Space = kick
    const dx = ball.position.x - av.position.x;
    const dz = ball.position.z - av.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.4 && inF !== 0) {
      const tx = av.position.x + fx * 0.9;
      const tz = av.position.z + fz * 0.9;
      ball.position.x += (tx - ball.position.x) * Math.min(1, dt * 10);
      ball.position.z += (tz - ball.position.z) * Math.min(1, dt * 10);
      this.ballVel.set(0, 0, 0);
    } else {
      ball.position.x += this.ballVel.x * dt;
      ball.position.z += this.ballVel.z * dt;
      this.ballVel.multiplyScalar(Math.pow(0.86, dt * 60));
      const fc = this.fieldCenter;
      const minX = fc.x - 52.5, maxX = fc.x + 52.5, minZ = fc.z - 34, maxZ = fc.z + 34;
      if (ball.position.x < minX) { ball.position.x = minX; this.ballVel.x *= -0.6; }
      if (ball.position.x > maxX) { ball.position.x = maxX; this.ballVel.x *= -0.6; }
      if (ball.position.z < minZ) { ball.position.z = minZ; this.ballVel.z *= -0.6; }
      if (ball.position.z > maxZ) { ball.position.z = maxZ; this.ballVel.z *= -0.6; }
    }
    ball.position.y = 0.35 + Math.abs(Math.sin(this.animT * 4)) * 0.02;

    // goal detection: ball crosses a goal line within the goal mouth
    this.goalCd = Math.max(0, this.goalCd - dt);
    const goalZ = 3.66;
    if (this.goalCd <= 0 && Math.abs(ball.position.z - fc.z) < goalZ) {
      if (ball.position.x < fc.x - 52.5) { this.scoreB++; this.onGoal(); }
      else if (ball.position.x > fc.x + 52.5) { this.scoreA++; this.onGoal(); }
    }
    this.updateScoreboard();

    if (this.keys.has(" ") && !this.spaceWasDown) {
      // ŞUT: güçlü vuruş, bakılan yöne
      this.ballVel.set(fx * 22, 0, fz * 22);
      this.spaceWasDown = true;
      sfx.playKick();
    }
    if (!this.keys.has(" ")) this.spaceWasDown = false;

    if (this.keys.has("e") && !this.passWasDown) {
      this.doPass();
      this.passWasDown = true;
      sfx.playPass();
    }
    if (!this.keys.has("e")) this.passWasDown = false;

    const distC = 6, heightC = 3.6, look = 4;
    const desired = new THREE.Vector3(av.position.x - fx * distC, heightC, av.position.z - fz * distC);
    this.camera.position.lerp(desired, 1 - Math.pow(0.0008, dt));
    this.camera.lookAt(av.position.x + fx * look, 1.2, av.position.z + fz * look);
  }

  updateCoordHud() {
    if (!this.hudEl || !this.coordVisible) return;
    this.raycaster.setFromCamera(this.hover, this.camera);
    const pt = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, pt)) return;
    const { ada, parsel } = this.worldToParcel(pt.x, pt.z);
    let txt = `X: ${pt.x.toFixed(1)}   Z: ${pt.z.toFixed(1)}\nAda: ${ada}   Parsel: ${parsel}`;
    if (this.selectedAda) txt += `\nSeçili Ada: ${this.selectedAda} (tüm parseller)`;
    else if (this.selectedParcel)
      txt += `\nSeçili: A${this.selectedParcel.ada} P${this.selectedParcel.parsel}`;
    this.hudEl.textContent = txt;
  }


  lights() {
    this.ambientLight = new THREE.AmbientLight(0xfff0e0, 0.28);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0xb8d4ef, 0x6b5344, 0.45);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff2d8, 1.35);
    this.sunLight.position.set(8, 16, 10);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 110;
    this.sunLight.shadow.camera.left = -36;
    this.sunLight.shadow.camera.right = 36;
    this.sunLight.shadow.camera.top = 32;
    this.sunLight.shadow.camera.bottom = -28;
    this.sunLight.shadow.bias = -0.00025;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);

    this.fillLight = new THREE.DirectionalLight(0xa8c8e8, 0.35);
    this.fillLight.position.set(-6, 6, -4);
    this.scene.add(this.fillLight);

    this.warmLight = new THREE.PointLight(0xffb060, 0.7, 12, 2);
    this.warmLight.position.set(-2.5, 3.2, -2);
    this.scene.add(this.warmLight);
  }

  private makeNightSky() {
    // 1. Glittering Starfield Dome
    const starCount = 1500;
    const starGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * (Math.PI / 2 - 0.04);
      const r = 460 + Math.random() * 60;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const tint = Math.random();
      if (tint > 0.8) {
        colors[i * 3] = 0.75; colors[i * 3 + 1] = 0.88; colors[i * 3 + 2] = 1.0;
      } else if (tint > 0.6) {
        colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.94; colors[i * 3 + 2] = 0.75;
      } else {
        colors[i * 3] = 1.0; colors[i * 3 + 1] = 1.0; colors[i * 3 + 2] = 1.0;
      }
    }
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const starMat = new THREE.PointsMaterial({
      size: 2.4,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      sizeAttenuation: false,
    });
    this.starsGroup = new THREE.Points(starGeo, starMat);
    this.starsGroup.visible = false;
    this.scene.add(this.starsGroup);

    // 2. Luminous Realistic 3D Moon
    const moonGroup = new THREE.Group();
    const moonMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const moon = new THREE.Mesh(new THREE.SphereGeometry(14, 20, 16), moonMat);
    moonGroup.add(moon);

    // Soft celestial atmospheric halo around moon
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x9dc6f2,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
    });
    const halo = new THREE.Mesh(new THREE.SphereGeometry(18, 20, 16), haloMat);
    moonGroup.add(halo);

    moonGroup.position.set(-180, 240, -220);
    moonGroup.visible = false;
    this.moonGroup = moonGroup;
    this.scene.add(moonGroup);
  }

  private setupNightMode(container: HTMLElement) {
    const btn = document.createElement("button");
    btn.id = "btn-night-desktop";
    btn.textContent = "🌙 Gece (N)";
    btn.style.cssText =
      "position:fixed;right:10px;bottom:154px;z-index:200;padding:9px 12px;cursor:pointer;" +
      "font:14px ui-monospace,monospace;border-radius:8px;border:1px solid #5c6bc0;" +
      "background:#ede7f6;color:#311b92;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,0.15);";
    btn.addEventListener("click", () => {
      this.toggleNight();
      sfx.playClick();
    });
    container.appendChild(btn);
    this.nightBtn = btn;
  }

  toggleNight(force?: boolean) {
    this.nightMode = typeof force === "boolean" ? force : !this.nightMode;
    const isNight = this.nightMode;

    // 1. Sky background & Atmospheric fog
    const skyCol = isNight ? 0x0c1527 : KASABA.sky.day;
    this.scene.background = new THREE.Color(skyCol);
    this.scene.fog = new THREE.FogExp2(skyCol, isNight ? 0.0018 : 0.0022);

    // 2. Sunlight vs Luminous Moonlight
    if (this.sunLight) {
      this.sunLight.color.setHex(isNight ? 0x9ec4ed : 0xfff2d8);
      this.sunLight.intensity = isNight ? 1.05 : 1.35;
      if (isNight) {
        this.sunLight.position.set(-20, 30, -25);
      } else {
        this.sunLight.position.set(8, 16, 10);
      }
    }
    if (this.ambientLight) {
      this.ambientLight.color.setHex(isNight ? 0x3d5880 : 0xfff0e0);
      this.ambientLight.intensity = isNight ? 0.72 : 0.28;
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(isNight ? 0x2e466c : 0xb8d4ef);
      this.hemiLight.groundColor.setHex(isNight ? 0x1a2638 : 0x6b5344);
      this.hemiLight.intensity = isNight ? 0.45 : 0.45;
    }
    if (this.fillLight) {
      this.fillLight.color.setHex(isNight ? 0x1e2e48 : 0xa8c8e8);
      this.fillLight.intensity = isNight ? 0.28 : 0.35;
    }

    // 3. Shop & Neon illumination
    if (this.prepLight) {
      this.prepLight.intensity = isNight ? 2.6 : 1.4;
    }
    if (this.neonLight) {
      this.neonLight.intensity = isNight ? 3.6 : 1.8;
    }

    // 4. Stars & Moon visibility
    if (this.starsGroup) this.starsGroup.visible = isNight;
    if (this.moonGroup) this.moonGroup.visible = isNight;

    // 5. City vehicles & streetlights
    if (this.cityAnim) {
      setCityNightMode(this.cityAnim, isNight);
    }

    // 6. UI Button updates
    if (this.nightBtn) {
      this.nightBtn.textContent = isNight ? "☀️ Gündüz (N)" : "🌙 Gece (N)";
      this.nightBtn.style.background = isNight ? "#283593" : "#ede7f6";
      this.nightBtn.style.color = isNight ? "#ffffff" : "#311b92";
      this.nightBtn.style.borderColor = isNight ? "#7986cb" : "#5c6bc0";
    }

    const bnavNight = document.getElementById("bnav-night");
    if (bnavNight) {
      bnavNight.innerHTML = isNight
        ? `<span class="bnav-icon">☀️</span>Gündüz`
        : `<span class="bnav-icon">🌙</span>Gece`;
    }
  }

  buildingShell() {
    const plaster = plasterTex();
    plaster.repeat.set(3, 2);
    const wallMat = new THREE.MeshStandardMaterial({ map: plaster, roughness: 0.88, color: 0xfff8f0 });

    const brick = brickTex();
    brick.repeat.set(2.5, 1.5);
    const brickMat = new THREE.MeshStandardMaterial({ map: brick, roughness: 0.92 });

    const wood = woodTex();
    wood.repeat.set(2, 1);
    const woodMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.75 });

    const floorCheck = checkerTex();
    floorCheck.repeat.set(6, 5);
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(11.2, 0.18, 9.2),
      new THREE.MeshStandardMaterial({ map: floorCheck, roughness: 0.55 }),
    );
    floor.position.set(0, 0.09, -1.1);
    floor.receiveShadow = true;
    this.scene.add(floor);

    const base = this.box(11.4, 0.55, 9.4, brickMat, 0, 0.28, -1.1);
    base.receiveShadow = true;

    this.box(11.2, 3.8, 0.28, wallMat, 0, 2.4, -5.55);
    this.box(0.28, 3.8, 9.0, wallMat, -5.55, 2.4, -1.1);
    this.box(0.28, 3.8, 9.0, wallMat, 5.55, 2.4, -1.1);

    const frontL = this.box(2.4, 3.8, 0.28, wallMat, -4.3, 2.4, 3.4);
    const frontR = this.box(2.4, 3.8, 0.28, wallMat, 4.3, 2.4, 3.4);
    void frontL;
    void frontR;
    this.box(11.2, 0.9, 0.28, wallMat, 0, 4.0, 3.4);
    this.box(11.2, 0.7, 0.28, wallMat, 0, 0.9, 3.4);

    const roofMat = std(0x3d4450, 0.7, 0.2);
    this.box(12.0, 0.28, 10.0, roofMat, 0, 4.45, -1.0);
    this.box(12.2, 0.35, 0.4, std(0xd64545, 0.5), 0, 4.7, 3.55);
    this.box(12.2, 0.35, 0.4, std(0xd64545, 0.5), 0, 4.7, -5.7);
    this.box(0.4, 0.35, 10.0, std(0xd64545, 0.5), -5.9, 4.7, -1.0);
    this.box(0.4, 0.35, 10.0, std(0xd64545, 0.5), 5.9, 4.7, -1.0);

    const awningMat = new THREE.MeshStandardMaterial({ color: 0xd64545, roughness: 0.55 });
    const awningWhite = new THREE.MeshStandardMaterial({ color: 0xfaf6ec, roughness: 0.55 });
    for (let i = 0; i < 9; i++) {
      const m = i % 2 === 0 ? awningMat : awningWhite;
      this.box(1.15, 0.1, 1.9, m, -4.6 + i * 1.15, 3.55, 4.2);
    }
    const awningBar = metalMat(0x444444, 0.4, 0.8);
    this.box(10.5, 0.06, 0.06, awningBar, 0, 3.5, 5.1);
    for (const x of [-4.8, -2.4, 0, 2.4, 4.8]) {
      this.cyl(0.03, 0.03, 0.55, awningBar, x, 3.75, 5.05, 6);
    }

    const trim = std(0x5d4037, 0.6);
    this.box(11.5, 0.2, 0.2, trim, 0, 0.65, 3.55);
    this.box(11.5, 0.15, 0.15, woodMat, 0, 3.15, 3.55);

    // 🍔 GIANT 3D HAMBURGER SCULPTURE ON MAIN SHOP ROOF
    const burgerSign = new THREE.Group();
    burgerSign.position.set(0, 5.0, 3.2);
    // Bottom Bun
    const bunBottom = this.cyl(1.4, 1.3, 0.4, std(0xd4a574, 0.6), 0, 0.2, 0, 16);
    burgerSign.add(bunBottom);
    // Patty
    const patty = this.cyl(1.45, 1.45, 0.35, std(0x4a2e18, 0.8), 0, 0.55, 0, 16);
    burgerSign.add(patty);
    // Cheese Layer (rotated square)
    const cheese = this.box(1.9, 0.08, 1.9, std(0xffc107, 0.4), 0, 0.75, 0);
    cheese.rotation.y = Math.PI / 4;
    burgerSign.add(cheese);
    // Lettuce
    const lettuce = this.cyl(1.55, 1.55, 0.08, std(0x4caf50, 0.6), 0, 0.82, 0, 16);
    burgerSign.add(lettuce);
    // Tomato
    const tomato = this.cyl(1.4, 1.4, 0.12, std(0xe53935, 0.5), 0, 0.92, 0, 16);
    burgerSign.add(tomato);
    // Top Bun (Dome)
    const bunTop = new THREE.Mesh(
      new THREE.SphereGeometry(1.45, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
      std(0xd4a574, 0.6)
    );
    bunTop.position.y = 0.95;
    burgerSign.add(bunTop);
    // Sesame seeds on top bun
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI * 2) / 8;
      const sr = 0.7;
      const seed = this.box(0.12, 0.04, 0.06, std(0xffffff, 0.3), Math.cos(angle) * sr, 1.8, Math.sin(angle) * sr);
      seed.rotation.y = angle;
      burgerSign.add(seed);
    }
    this.scene.add(burgerSign);
  }

  interior() {
    const tile = tileTex();
    tile.repeat.set(4, 2);
    const wallTile = new THREE.MeshStandardMaterial({ map: tile, roughness: 0.35, metalness: 0.05 });

    const backTile = new THREE.Mesh(new THREE.PlaneGeometry(10.6, 2.2), wallTile);
    backTile.position.set(0, 1.8, -5.38);
    this.scene.add(backTile);

    this.makeMenuBoard();

    const wood = woodTex();
    const shelfMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.7 });
    for (let i = 0; i < 3; i++) {
      this.box(4.2, 0.08, 0.55, shelfMat, -2.4, 2.4 + i * 0.55, -5.1);
    }

    const jarColors = [0xe53935, 0xf4c430, 0x4caf50, 0xff9800, 0x8d6e63, 0xffffff, 0xd32f2f, 0xffeb3b];
    for (let i = 0; i < 8; i++) {
      const j = this.cyl(0.12, 0.12, 0.28, std(jarColors[i], 0.3, 0.1), -4.0 + i * 0.5, 2.6, -5.05, 10);
      j.castShadow = true;
      this.cyl(0.13, 0.13, 0.05, metalMat(0xc0c0c0), -4.0 + i * 0.5, 2.76, -5.05, 10);
    }
    for (let i = 0; i < 6; i++) {
      this.box(0.28, 0.32, 0.28, std([0xd4a574, 0xffcc80, 0xa1887f, 0xffab91, 0xce93d8, 0x80cbc4][i], 0.7), -3.6 + i * 0.55, 3.2, -5.05);
    }

    const poster = this.makePoster();
    poster.position.set(4.2, 2.5, -5.38);
    this.scene.add(poster);

    const clock = this.makeClock();
    clock.position.set(-4.5, 3.5, -5.38);
    this.scene.add(clock);

    for (const x of [-3.5, 0, 3.5]) {
      const lamp = new THREE.Group();
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.7, 6), std(0x333333));
      cord.position.y = 4.0;
      lamp.add(cord);
      const shade = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.5, 0.3, 16, 1, true),
        new THREE.MeshStandardMaterial({ color: 0xfaf0e0, roughness: 0.6, side: THREE.DoubleSide, emissive: 0xffe0b0, emissiveIntensity: 0.15 }),
      );
      shade.position.y = 3.55;
      lamp.add(shade);
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.1, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xfff8e1, emissive: 0xffe082, emissiveIntensity: 1.2 }),
      );
      bulb.position.y = 3.5;
      lamp.add(bulb);
      lamp.position.set(x, 0, -1.5);
      this.scene.add(lamp);

      const pl = new THREE.PointLight(0xffe0b0, 0.55, 6, 2);
      pl.position.set(x, 3.3, -1.5);
      this.scene.add(pl);
    }
  }

  makeMenuBoard(): void {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 640;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#1a1410";
    ctx.fillRect(0, 0, 512, 640);
    ctx.fillStyle = "#2a2018";
    ctx.fillRect(12, 12, 488, 616);
    ctx.strokeStyle = "#d4a017";
    ctx.lineWidth = 6;
    ctx.strokeRect(20, 20, 472, 600);

    ctx.fillStyle = "#f1c40f";
    ctx.font = "bold 42px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText("MENU", 256, 70);

    ctx.strokeStyle = "#d4a017";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(80, 90);
    ctx.lineTo(432, 90);
    ctx.stroke();

    const items = [
      ["Sade Burger", "35₺"],
      ["Cheeseburger", "45₺"],
      ["Klasik", "55₺"],
      ["Bacon Special", "70₺"],
      ["Full House", "75₺"],
      ["Şef Özel", "95₺"],
      ["Mega Stack", "120₺"],
      ["Patates", "25₺"],
      ["İçecek", "15₺"],
    ];
    ctx.textAlign = "left";
    items.forEach(([name, price], i) => {
      const y = 140 + i * 48;
      ctx.fillStyle = "#f5e6d3";
      ctx.font = "600 26px Georgia, serif";
      ctx.fillText(name, 55, y);
      ctx.fillStyle = "#888";
      ctx.font = "20px monospace";
      const dots = " . . . . . . . . .";
      ctx.fillText(dots, 230, y);
      ctx.fillStyle = "#f1c40f";
      ctx.font = "bold 26px Georgia, serif";
      ctx.textAlign = "right";
      ctx.fillText(price, 455, y);
      ctx.textAlign = "left";
    });

    const texMap = new THREE.CanvasTexture(c);
    texMap.colorSpace = THREE.SRGBColorSpace;
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 2.75),
      new THREE.MeshStandardMaterial({ map: texMap, roughness: 0.55, emissive: 0x221800, emissiveIntensity: 0.25 }),
    );
    board.position.set(2.8, 2.55, -5.37);
    this.scene.add(board);
    this.menuBoard = board;

    const frame = this.box(2.35, 2.9, 0.08, std(0x3e2723, 0.6), 2.8, 2.55, -5.42, true, false);
    void frame;
  }

  makePoster(): THREE.Mesh {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 320;
    const ctx = c.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 0, 320);
    g.addColorStop(0, "#e74c3c");
    g.addColorStop(1, "#c0392b");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 320);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 36px Georgia";
    ctx.textAlign = "center";
    ctx.fillText("BUGÜNÜN", 128, 80);
    ctx.fillText("ÖZELİ", 128, 125);
    ctx.beginPath();
    ctx.ellipse(128, 200, 70, 55, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#f4a460";
    ctx.fill();
    ctx.fillStyle = "#5c3a21";
    ctx.beginPath();
    ctx.ellipse(128, 200, 60, 20, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffd700";
    ctx.font = "bold 28px Georgia";
    ctx.fillText("%20", 128, 280);

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 1.4),
      new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }),
    );
  }

  makeClock(): THREE.Group {
    const g = new THREE.Group();
    const face = new THREE.Mesh(
      new THREE.CircleGeometry(0.35, 32),
      new THREE.MeshStandardMaterial({ color: 0xfff8e7, roughness: 0.4 }),
    );
    g.add(face);
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.35, 0.04, 8, 32),
      metalMat(0xd4a017, 0.35, 0.8),
    );
    g.add(rim);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, 0.02), std(0x222));
    hand.position.y = 0.08;
    g.add(hand);
    const hand2 = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.16, 0.02), std(0x444));
    hand2.position.set(0.05, 0.05, 0.01);
    hand2.rotation.z = -0.8;
    g.add(hand2);
    return g;
  }

  counterArea() {
    const prepGroup = new THREE.Group();
    this.buildTarget = prepGroup;

    const wood = woodTex();
    wood.repeat.set(1.5, 0.5);
    const bodyMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.65, color: 0x8d6e63 });
    const topMarble = tex((ctx, s) => {
      ctx.fillStyle = "#e8e4dc";
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 30; i++) {
        ctx.strokeStyle = `rgba(160,150,140,${0.15 + Math.random() * 0.2})`;
        ctx.lineWidth = 1 + Math.random() * 2;
        ctx.beginPath();
        let x = Math.random() * s;
        let y = Math.random() * s;
        ctx.moveTo(x, y);
        for (let j = 0; j < 8; j++) {
          x += (Math.random() - 0.5) * 60;
          y += (Math.random() - 0.5) * 60;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }, 512);
    topMarble.repeat.set(2, 0.6);
    const topMat = new THREE.MeshStandardMaterial({ map: topMarble, roughness: 0.25, metalness: 0.1 });

    this.box(7.2, 1.0, 1.5, bodyMat, 0, 0.6, 0.55);
    this.box(7.4, 0.1, 1.7, topMat, 0, 1.15, 0.55);

    const panelMat = std(0x4e342e, 0.55);
    for (let i = 0; i < 5; i++) {
      this.box(1.2, 0.7, 0.06, panelMat, -2.8 + i * 1.4, 0.55, 1.32);
      this.box(1.05, 0.08, 0.04, metalMat(0xc9a227, 0.4, 0.7), -2.8 + i * 1.4, 0.85, 1.36);
    }

    const boardMat = new THREE.MeshStandardMaterial({ map: woodTex(), roughness: 0.55, color: 0xc4a574 });
    const board = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.05, 48), boardMat);
    board.position.set(0.15, 1.22, 0.15);
    board.receiveShadow = true;
    board.castShadow = true;
    prepGroup.add(board);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.58, 0.02, 8, 48),
      metalMat(0x8d6e63, 0.5, 0.3),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0.15, 1.25, 0.15);
    prepGroup.add(ring);

    this.makeRegister(2.5, 1.2, 0.4);
    this.makeNapkinHolder(-2.4, 1.2, 0.3);
    this.makeSauceBottles(-1.5, 1.2, 0.55);
    this.makeDisplayCase(3.8, 0, -0.2);

    this.buildTarget = null;
    this.scene.add(prepGroup);
    this.prepGroup = prepGroup;

    // assembled burger rides along with the counter
    this.scene.remove(this.burgerRoot);
    prepGroup.add(this.burgerRoot);

    // remember each piece's transform so the whole counter can scale about a corner
    this.prepAnchor.set(-3.7, 1.25, -0.3);
    this.prepHandleRest.set(3.7, 1.25, 1.4);
    for (const c of prepGroup.children) {
      c.userData.origPos = (c.position as THREE.Vector3).clone();
      c.userData.origScale = (c.scale as THREE.Vector3).clone();
    }

    // draggable resize handle at the +X/+Z corner of the counter top
    const handle = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 16, 12),
      new THREE.MeshStandardMaterial({
        color: 0xff7043,
        emissive: 0xff3300,
        emissiveIntensity: 0.6,
        roughness: 0.4,
      }),
    );
    handle.position.copy(this.prepHandleRest);
    handle.castShadow = true;
    this.scene.add(handle);
    this.handle = handle;

    // Hidden by default; the "Sipariş Tezgâhı" button toggles it on.
    this.prepGroup.visible = false;
    this.handle.visible = false;
    const svc = document.getElementById("service-panel");
    if (svc) svc.dataset.hidden = "1";
  }

  private applyPrepScale(s: number) {
    const g = this.prepGroup;
    if (!g) return;
    const a = this.prepAnchor;
    for (const c of g.children) {
      const op = c.userData.origPos as THREE.Vector3;
      const os = c.userData.origScale as THREE.Vector3;
      if (!op || !os) continue;
      c.position.set(a.x + (op.x - a.x) * s, a.y + (op.y - a.y) * s, a.z + (op.z - a.z) * s);
      c.scale.set(os.x * s, os.y * s, os.z * s);
    }
    if (this.handle) {
      this.handle.position.set(
        a.x + (this.prepHandleRest.x - a.x) * s,
        this.prepHandleRest.y,
        a.z + (this.prepHandleRest.z - a.z) * s,
      );
    }
  }

  private doResize() {
    this.raycaster.setFromCamera(this.hover, this.camera);
    const pt = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.resizePlane, pt)) return;
    const ax = this.prepAnchor.x;
    const az = this.prepAnchor.z;
    const dRest = Math.hypot(this.prepHandleRest.x - ax, this.prepHandleRest.z - az);
    const dPt = Math.hypot(pt.x - ax, pt.z - az);
    let s = dPt / dRest;
    s = Math.max(0.35, Math.min(1.6, s));
    this.applyPrepScale(s);
  }

  // --- Ada / Parsel land grid ---------------------------------------------
  // The buildable ground is a 9x9 grid of 5x5 land blocks (centres on
  // multiples of 5 from -20..20). Every block is one "parsel"; blocks are
  // grouped 3x3 into nine "ada" (1..9). This overlay lets you click a plot
  // to select it and read its ada/parsel reference.
  private worldToParcel(x: number, z: number): { ada: number; parsel: number } {
    for (const sp of this.specialPlots) {
      if (
        Math.abs(x - sp.x) <= sp.w / 2 &&
        Math.abs(z - sp.z) <= sp.d / 2 &&
        !this.pointInRoad(x, z)
      ) {
        const r = this.specialRects.find(
          (s) => s.ada === sp.ada && x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1,
        );
        if (r) return { ada: r.ada, parsel: r.parsel };
      }
    }
    const ix = Math.max(-4, Math.min(4, Math.round(x / 5)));
    const iz = Math.max(-4, Math.min(4, Math.round(z / 5)));
    const col = ix + 4;
    const row = iz + 4;
    const ada = Math.floor(row / 3) * 3 + Math.floor(col / 3) + 1;
    const parsel = (row % 3) * 3 + (col % 3) + 1;
    return { ada, parsel };
  }

  private pointInRoad(x: number, z: number): boolean {
    for (const b of ROAD_BANDS) {
      if (b.axis === "x" && x >= b.min && x <= b.max) return true;
      if (b.axis === "z" && z >= b.min && z <= b.max) return true;
    }
    return false;
  }

  // subtract road bands from a rectangle so a custom "ada" never covers asphalt
  private clipRectToRoads(
    x0: number,
    x1: number,
    z0: number,
    z1: number,
  ): { x0: number; x1: number; z0: number; z1: number }[] {
    let rects = [{ x0, x1, z0, z1 }];
    for (const b of ROAD_BANDS) {
      const next: { x0: number; x1: number; z0: number; z1: number }[] = [];
      for (const r of rects) {
        if (b.axis === "x") {
          if (b.max <= r.x0 || b.min >= r.x1) {
            next.push(r);
            continue;
          }
          if (b.min > r.x0) next.push({ ...r, x1: b.min });
          if (b.max < r.x1) next.push({ ...r, x0: b.max });
        } else {
          if (b.max <= r.z0 || b.min >= r.z1) {
            next.push(r);
            continue;
          }
          if (b.min > r.z0) next.push({ ...r, z1: b.min });
          if (b.max < r.z1) next.push({ ...r, z0: b.max });
        }
      }
      rects = next;
    }
    return rects;
  }

  private parcelCenter(ada: number, parsel: number): { x: number; z: number } {
    const sr = this.specialRects.find((s) => s.ada === ada && s.parsel === parsel);
    if (sr) return { x: (sr.x0 + sr.x1) / 2, z: (sr.z0 + sr.z1) / 2 };
    const sp = this.specialPlots.find((s) => s.ada === ada);
    if (sp) return { x: sp.x, z: sp.z };
    const a = ada - 1;
    const adaRow = Math.floor(a / 3);
    const adaCol = a % 3;
    const p = parsel - 1;
    const localRow = Math.floor(p / 3);
    const localCol = p % 3;
    const col = adaCol * 3 + localCol;
    const row = adaRow * 3 + localRow;
    const ix = col - 4;
    const iz = row - 4;
    return { x: ix * 5, z: iz * 5 };
  }

  setupParcels(container: HTMLElement) {
    const g = new THREE.Group();
    g.visible = this.parcelsVisible;
    const borderMat = new THREE.LineBasicMaterial({ color: 0x223018, transparent: true, opacity: 0.55 });
    for (let ix = -4; ix <= 4; ix++) {
      for (let iz = -4; iz <= 4; iz++) {
        const x = ix * 5;
        const z = iz * 5;
        const { ada, parsel } = this.worldToParcel(x, z);
        const fill = new THREE.Mesh(
          new THREE.PlaneGeometry(4.8, 4.8),
          new THREE.MeshBasicMaterial({ color: 0x66bb6a, transparent: true, opacity: 0.12 }),
        );
        fill.rotation.x = -Math.PI / 2;
        fill.position.set(x, 0.04, z);
        fill.userData = { ada, parsel, baseColor: 0x66bb6a, baseOpacity: 0.12 };
        g.add(fill);
        this.parcelMeshes.push(fill);

        const hw = 2.4;
        const pts = [
          new THREE.Vector3(x - hw, 0.05, z - hw),
          new THREE.Vector3(x + hw, 0.05, z - hw),
          new THREE.Vector3(x + hw, 0.05, z + hw),
          new THREE.Vector3(x - hw, 0.05, z + hw),
          new THREE.Vector3(x - hw, 0.05, z - hw),
        ];
        g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), borderMat));

        const label = makeLabelSprite(`A${ada}·P${parsel}`);
        label.position.set(x, 1.4, z);
        g.add(label);
      }
    }

    // large custom plots (one ada each); each is clipped to roads and every
    // road-separated piece becomes its own numbered "parsel"
    const bigBorder = new THREE.LineBasicMaterial({ color: 0x8d6e00, transparent: true, opacity: 0.7 });
    for (const sp of this.specialPlots) {
      const rects = this.clipRectToRoads(
        sp.x - sp.w / 2,
        sp.x + sp.w / 2,
        sp.z - sp.d / 2,
        sp.z + sp.d / 2,
      );
      rects.forEach((r, i) => {
        const parsel = i + 1;
        this.specialRects.push({ ada: sp.ada, parsel, x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 });
        const w = r.x1 - r.x0;
        const d = r.z1 - r.z0;
        const cx = (r.x0 + r.x1) / 2;
        const cz = (r.z0 + r.z1) / 2;
        const fill = new THREE.Mesh(
          new THREE.PlaneGeometry(w - 0.4, d - 0.4),
          new THREE.MeshBasicMaterial({ color: 0x9ccc65, transparent: true, opacity: 0.1 }),
        );
        fill.rotation.x = -Math.PI / 2;
        fill.position.set(cx, 0.06, cz);
        fill.userData = { ada: sp.ada, parsel, baseColor: 0x9ccc65, baseOpacity: 0.1 };
        g.add(fill);
        this.parcelMeshes.push(fill);

        const hw = w / 2 - 0.2;
        const hd = d / 2 - 0.2;
        const outline = [
          new THREE.Vector3(cx - hw, 0.07, cz - hd),
          new THREE.Vector3(cx + hw, 0.07, cz - hd),
          new THREE.Vector3(cx + hw, 0.07, cz + hd),
          new THREE.Vector3(cx - hw, 0.07, cz + hd),
          new THREE.Vector3(cx - hw, 0.07, cz - hd),
        ];
        g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(outline), bigBorder));

        const label = makeLabelSprite(`A${sp.ada}·P${parsel}`);
        label.position.set(cx, 2.2, cz);
        label.scale.set(2.6, 1.3, 1);
        g.add(label);
      });
    }

    this.scene.add(g);
    this.parcelGroup = g;

    // place a 3D advertising billboard on each large custom plot
    for (const sp of this.specialPlots) {
      if (sp.ada === 10) this.makeBillboard(133, 184); // Ada 10 billboard relocated
      else this.makeBillboard(sp.x, sp.z);
    }

    // ada/parsel search box: type e.g. "5 3" or "A5 P3" and press Enter
    const search = document.createElement("input");
    search.type = "text";
    search.placeholder = "Ada ara: 3  |  Ada Parsel: 3 5";
    search.style.cssText =
      "position:absolute;left:10px;bottom:84px;width:190px;padding:7px 9px;z-index:80;" +
      "background:rgba(0,0,0,0.6);color:#d7ffd0;border:1px solid #4a6a4a;border-radius:6px;" +
      "font:14px ui-monospace,Menlo,Consolas,monospace;outline:none;";
    search.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const nums = search.value.match(/\d+/g);
      if (!nums || nums.length < 1) return;
      const a = parseInt(nums[0], 10);
      const maxAda = 9 + this.specialPlots.length;
      if (a < 1 || a > maxAda) return;
      if (nums.length >= 2) {
        const p = parseInt(nums[1], 10);
        if (p >= 1 && p <= 9) {
          this.selectParcel(a, p);
          search.blur();
        }
      } else {
        // a single number means "whole ada"
        this.selectAda(a);
        search.blur();
      }
    });
    container.appendChild(search);

    this.makePrepToggle();
  }

  private makePrepToggle() {
    const btn = document.createElement("button");
    btn.id = "btn-prep-toggle";
    btn.type = "button";
    btn.className = "btn off";
    btn.innerHTML = "🍔 Sipariş Tezgâhı";
    btn.title = "Sipariş tezgâhını aç/kapat";
    btn.addEventListener("click", () => {
      if (!this.prepGroup) return;
      const vis = !this.prepGroup.visible;
      this.prepGroup.visible = vis;
      if (this.handle) this.handle.visible = vis;
      const panel = document.getElementById("service-panel");
      if (panel) panel.dataset.hidden = vis ? "" : "1";
      btn.classList.toggle("on", vis);
      btn.classList.toggle("off", !vis);
    });
    const hud = document.getElementById("hud");
    (hud ?? document.body).appendChild(btn);
  }

  private clearParcelHighlight() {
    for (const m of this.parcelMeshes) {
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(m.userData.baseColor);
      mat.opacity = m.userData.baseOpacity;
    }
    this.selectedParcel = null;
    this.selectedAda = null;
  }

  private ensureParcelOverlay() {
    if (!this.parcelsVisible) {
      this.parcelsVisible = true;
      if (this.parcelGroup) this.parcelGroup.visible = true;
    }
  }

  private selectParcel(ada: number, parsel: number) {
    this.clearParcelHighlight();
    this.ensureParcelOverlay();
    const m = this.parcelMeshes.find((mm) => mm.userData.ada === ada && mm.userData.parsel === parsel);
    if (m) {
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(0xffb300);
      mat.opacity = 0.5;
    }
    this.selectedParcel = { ada, parsel };
    if (!this.parcelPin) {
      this.parcelPin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.12, 2.2, 12),
        new THREE.MeshStandardMaterial({ color: 0xff7043, emissive: 0x551a00, emissiveIntensity: 0.6 }),
      );
      this.parcelPin.castShadow = true;
      this.scene.add(this.parcelPin);
    }
    const c = this.parcelCenter(ada, parsel);
    this.parcelPin.position.set(c.x, 1.1, c.z);
    this.parcelPin.visible = true;
    this.camTarget.set(c.x, 1.2, c.z);
    this.updateCoordHud();
  }

  private selectAda(ada: number) {
    this.clearParcelHighlight();
    this.ensureParcelOverlay();
    for (const m of this.parcelMeshes) {
      if (m.userData.ada === ada) {
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.color.setHex(0x42a5f5);
        mat.opacity = 0.4;
      }
    }
    this.selectedAda = ada;
    if (!this.parcelPin) {
      this.parcelPin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.12, 2.2, 12),
        new THREE.MeshStandardMaterial({ color: 0xff7043, emissive: 0x551a00, emissiveIntensity: 0.6 }),
      );
      this.parcelPin.castShadow = true;
      this.scene.add(this.parcelPin);
    }
    const c = this.parcelCenter(ada, 5);
    this.parcelPin.position.set(c.x, 1.1, c.z);
    this.parcelPin.visible = true;
    this.camTarget.set(c.x, 1.2, c.z);
    this.updateCoordHud();
  }

  toggleParcels() {
    this.parcelsVisible = !this.parcelsVisible;
    if (this.parcelGroup) this.parcelGroup.visible = this.parcelsVisible;
    this.updateCoordHud();
  }

  private makeAdTexture(): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 512;
    const ctx = c.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 1024, 512);
    g.addColorStop(0, "#ff6f3c");
    g.addColorStop(1, "#d64545");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 512);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 14;
    ctx.strokeRect(20, 20, 984, 472);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "bold 110px ui-monospace, monospace";
    ctx.fillText("REKLAM ALANI", 512, 170);
    ctx.font = "bold 60px ui-monospace, monospace";
    ctx.fillText("BURAYA REKLAM VERİLİR", 512, 300);
    ctx.font = "38px ui-monospace, monospace";
    ctx.fillText("KİRALIK · FOR RENT · İLETİŞİM", 512, 380);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // 3D advertising billboard placed on a special plot (Ada 10 etc.)
  private makeBillboard(x: number, z: number) {
    const group = new THREE.Group();

    const footing = new THREE.Mesh(
      new THREE.BoxGeometry(4, 0.6, 4),
      new THREE.MeshStandardMaterial({ color: 0x9e9e9e, roughness: 0.9 }),
    );
    footing.position.y = 0.3;
    footing.castShadow = true;
    footing.receiveShadow = true;
    group.add(footing);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x607d8b, metalness: 0.6, roughness: 0.4 });
    const poleH = 9;
    for (const px of [-3, 3]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, poleH, 12), poleMat);
      pole.position.set(px, 0.6 + poleH / 2, 0);
      pole.castShadow = true;
      group.add(pole);
    }

    const panelW = 18;
    const panelH = 9;
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(panelW + 0.8, panelH + 0.8, 0.4),
      new THREE.MeshStandardMaterial({
        color: 0x37474f,
        roughness: 0.6,
        metalness: 0.3,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    frame.position.y = 0.6 + poleH;
    frame.castShadow = true;
    group.add(frame);

    const adTex = this.makeAdTexture();
    const adMat = new THREE.MeshStandardMaterial({
      map: adTex,
      emissive: 0xffffff,
      emissiveMap: adTex,
      emissiveIntensity: 0.4,
      roughness: 0.7,
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), adMat);
    face.position.set(0, 0.6 + poleH, 0.35);
    group.add(face);

    const back = new THREE.Mesh(
      new THREE.PlaneGeometry(panelW, panelH),
      new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 0.8 }),
    );
    back.position.set(0, 0.6 + poleH, -0.35);
    back.rotation.y = Math.PI;
    group.add(back);

    const lamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 12, 8),
      new THREE.MeshStandardMaterial({ color: 0xfff2c0, emissive: 0xffd54f, emissiveIntensity: 0.9 }),
    );
    lamp.position.set(0, 0.6 + poleH + panelH / 2 + 0.6, 0);
    group.add(lamp);

    // face the billboard toward the town (origin)
    group.rotation.y = Math.atan2(-x, -z);
    group.position.set(x, 0, z);
    this.scene.add(group);
  }

  makeRegister(x: number, y: number, z: number) {
    const body = metalMat(0x2c3e50, 0.4, 0.5);
    this.box(0.85, 0.4, 0.55, body, x, y + 0.2, z);
    const screen = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.45, 0.05),
      new THREE.MeshStandardMaterial({
        color: 0x1a2332,
        emissive: 0x0a4d3c,
        emissiveIntensity: 0.6,
        roughness: 0.3,
      }),
    );
    screen.position.set(x, y + 0.55, z - 0.15);
    screen.rotation.x = -0.35;
    (this.buildTarget ?? this.scene).add(screen);

    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 80;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#0a2a22";
    ctx.fillRect(0, 0, 128, 80);
    ctx.fillStyle = "#2ecc71";
    ctx.font = "bold 22px monospace";
    ctx.fillText("₺ 0.00", 20, 48);
    const st = new THREE.CanvasTexture(c);
    st.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(0.6, 0.38),
      new THREE.MeshBasicMaterial({ map: st }),
    );
    face.position.set(x, y + 0.55, z - 0.12);
    face.rotation.x = -0.35;
    (this.buildTarget ?? this.scene).add(face);

    this.box(0.5, 0.08, 0.35, std(0x1a1a1a), x, y + 0.42, z + 0.1);
    for (let i = 0; i < 4; i++) {
      this.box(0.08, 0.02, 0.08, std(0x555), x - 0.15 + (i % 2) * 0.12, y + 0.47, z + 0.05 + Math.floor(i / 2) * 0.1, false, false);
    }
  }

  makeNapkinHolder(x: number, y: number, z: number) {
    this.box(0.35, 0.2, 0.2, metalMat(0xb0bec5), x, y + 0.1, z);
    this.box(0.28, 0.18, 0.02, std(0xfff8e7), x, y + 0.12, z + 0.05, false, false);
  }

  makeSauceBottles(x: number, y: number, z: number) {
    const colors = [0xc62828, 0xf9a825, 0xffffff];
    colors.forEach((col, i) => {
      const b = this.cyl(0.06, 0.07, 0.28, std(col, 0.35, 0.1), x + i * 0.18, y + 0.14, z, 10);
      b.castShadow = true;
      this.cyl(0.03, 0.04, 0.08, std(0x222), x + i * 0.18, y + 0.32, z, 8);
    });
  }

  makeDisplayCase(x: number, y: number, z: number) {
    const glass = new THREE.MeshStandardMaterial({
      color: 0xdef0ff,
      transparent: true,
      opacity: 0.25,
      roughness: 0.1,
      metalness: 0.3,
    });
    const frame = metalMat(0x90a4ae, 0.3, 0.7);
    this.box(1.6, 0.08, 1.0, frame, x, y + 1.15, z);
    this.box(1.6, 0.9, 0.06, glass, x, y + 1.6, z + 0.47);
    this.box(0.06, 0.9, 1.0, glass, x - 0.77, y + 1.6, z);
    this.box(0.06, 0.9, 1.0, glass, x + 0.77, y + 1.6, z);
    this.box(1.6, 0.06, 1.0, frame, x, y + 2.05, z);

    for (let i = 0; i < 3; i++) {
      this.makeDisplayBurger(x - 0.4 + i * 0.4, y + 1.25, z);
    }
  }

  makeDisplayBurger(x: number, y: number, z: number) {
    const g = new THREE.Group();
    const parts: { h: number; r: number; color: number; type?: string }[] = [
      { h: 0.07, r: 0.16, color: 0xd4a574 },
      { h: 0.05, r: 0.15, color: 0x5c3a21 },
      { h: 0.02, r: 0.155, color: 0xf4c430 },
      { h: 0.03, r: 0.16, color: 0x4caf50 },
      { h: 0.08, r: 0.16, color: 0xe8b86d, type: "top" },
    ];
    let yy = 0;
    for (const p of parts) {
      let m: THREE.Mesh;
      if (p.type === "top") {
        m = new THREE.Mesh(
          new THREE.SphereGeometry(p.r, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
          std(p.color, 0.7),
        );
        m.scale.y = 0.65;
        m.position.y = yy;
      } else {
        m = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r * 1.02, p.h, 14), std(p.color, 0.7));
        m.position.y = yy + p.h / 2;
        yy += p.h;
      }
      g.add(m);
    }
    g.position.set(x, y, z);
    g.scale.setScalar(0.9);
    (this.buildTarget ?? this.scene).add(g);
  }

  kitchen() {
    const steel = metalMat(0xcfd8dc, 0.3, 0.75);
    const darkSteel = metalMat(0x546e7a, 0.4, 0.7);

    this.box(2.8, 0.95, 1.3, steel, -3.0, 0.55, -3.2);
    this.box(2.7, 0.08, 1.2, darkSteel, -3.0, 1.08, -3.2);

    for (let i = 0; i < 4; i++) {
      const grate = this.box(0.5, 0.02, 1.0, metalMat(0x37474f, 0.5, 0.6), -3.9 + i * 0.6, 1.14, -3.2, false, true);
      void grate;
    }

    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.2, 0.06, 16),
        std(0x4a2c0a, 0.85),
      );
      p.position.set(-3.6 + i * 0.45, 1.18, -3.15);
      p.castShadow = true;
      this.scene.add(p);
      if (i < 2) {
        const sizzle = new THREE.PointLight(0xff6600, 0.35, 1.5, 2);
        sizzle.position.set(-3.6 + i * 0.45, 1.3, -3.15);
        this.scene.add(sizzle);
      }
    }

    const hood = this.box(3.0, 0.5, 1.4, metalMat(0x90a4ae, 0.35, 0.7), -3.0, 3.0, -3.2);
    void hood;
    this.box(1.0, 1.2, 1.0, metalMat(0x78909c, 0.4, 0.7), -3.0, 3.7, -3.2);
    this.box(0.7, 0.15, 0.7, metalMat(0x607d8b), -3.0, 4.35, -3.2);

    const fridge = this.box(1.5, 2.5, 1.1, metalMat(0xeceff1, 0.25, 0.55), 4.0, 1.35, -3.8);
    void fridge;
    this.box(1.35, 0.04, 0.04, metalMat(0xb0bec5), 4.0, 1.5, -3.22);
    this.box(0.08, 0.5, 0.06, metalMat(0x90a4ae), 4.55, 1.5, -3.22);
    const fridgeLight = new THREE.Mesh(
      new THREE.PlaneGeometry(1.2, 0.15),
      new THREE.MeshStandardMaterial({ color: 0xaaddff, emissive: 0x88ccff, emissiveIntensity: 0.5 }),
    );
    fridgeLight.position.set(4.0, 2.4, -3.22);
    this.scene.add(fridgeLight);

    this.box(2.0, 1.0, 0.9, steel, 1.5, 0.55, -4.0);
    this.box(1.9, 0.05, 0.7, darkSteel, 1.5, 1.08, -4.0);
    this.cyl(0.15, 0.12, 0.12, metalMat(0xb0bec5), 1.2, 1.18, -4.0, 12);
    this.cyl(0.03, 0.03, 0.35, metalMat(0x78909c), 1.2, 1.4, -4.0, 6);

    const crateMat = std(0xd4a017, 0.7);
    for (let i = 0; i < 3; i++) {
      this.box(0.55, 0.4, 0.45, crateMat, 3.5 + (i % 2) * 0.5, 0.3 + Math.floor(i / 2) * 0.45, -1.8);
    }
  }

  facade() {
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xcfe8f5,
      metalness: 0.1,
      roughness: 0.05,
      transmission: 0.55,
      thickness: 0.2,
      transparent: true,
      opacity: 0.85,
    });
    const frameMat = metalMat(0x37474f, 0.4, 0.7);
    const redFrame = std(0xd64545, 0.45);

    for (const x of [-2.0, 2.0]) {
      this.box(2.6, 2.2, 0.1, frameMat, x, 2.15, 3.42);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.9), glassMat);
      glass.position.set(x, 2.15, 3.5);
      this.scene.add(glass);
      this.box(2.6, 0.12, 0.18, redFrame, x, 3.3, 3.5);
      this.box(2.6, 0.12, 0.18, redFrame, x, 1.0, 3.5);
      this.box(0.12, 2.2, 0.18, redFrame, x - 1.25, 2.15, 3.5);
      this.box(0.12, 2.2, 0.18, redFrame, x + 1.25, 2.15, 3.5);
      this.box(0.08, 1.9, 0.05, frameMat, x, 2.15, 3.52, false, false);
    }

    this.box(1.5, 2.4, 0.12, std(0x5d4037, 0.6), 0, 1.7, 3.42);
    this.box(1.35, 2.2, 0.04, std(0x3e2723, 0.55), 0, 1.7, 3.5);
    const doorHandle = this.cyl(0.03, 0.03, 0.25, metalMat(0xd4a017, 0.3, 0.85), 0.45, 1.7, 3.55, 8);
    doorHandle.rotation.x = Math.PI / 2;

    this.makeNeonSign();
    this.makeOpenSign();
  }

  makeNeonSign() {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, 1024, 256);
    ctx.fillStyle = "#1a0a0a";
    ctx.beginPath();
    ctx.roundRect(20, 20, 984, 216, 24);
    ctx.fill();

    ctx.shadowColor = "#ff2244";
    ctx.shadowBlur = 30;
    ctx.strokeStyle = "#ff4466";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(40, 40, 944, 176, 18);
    ctx.stroke();

    ctx.shadowBlur = 24;
    ctx.fillStyle = "#ff6b81";
    ctx.font = "bold 100px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("HAMBURGERCI", 512, 130);
    ctx.shadowBlur = 8;
    ctx.fillStyle = "#ffe0e6";
    ctx.fillText("HAMBURGERCI", 512, 130);

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(5.2, 1.3),
      new THREE.MeshStandardMaterial({
        map: t,
        transparent: true,
        emissive: 0xff2244,
        emissiveIntensity: 0.45,
        roughness: 0.4,
      }),
    );
    sign.position.set(0, 4.0, 3.7);
    this.scene.add(sign);

    const back = this.box(5.4, 1.4, 0.2, std(0x1a0a0a, 0.6), 0, 4.0, 3.55);
    void back;
  }

  makeOpenSign() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#0a2a12";
    ctx.fillRect(0, 0, 256, 128);
    ctx.shadowColor = "#22ff66";
    ctx.shadowBlur = 16;
    ctx.fillStyle = "#33ff77";
    ctx.font = "bold 52px Georgia";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("AÇIK", 128, 64);

    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(0.7, 0.35),
      new THREE.MeshStandardMaterial({ map: t, emissive: 0x11aa44, emissiveIntensity: 0.5, roughness: 0.4 }),
    );
    sign.position.set(0, 2.7, 3.55);
    this.scene.add(sign);
  }

  shopDressing() {
    // roof cap
    this.box(11.8, 0.4, 9.4, std(0xcfc4b4, 0.85), 0, 4.5, -1.1);
    this.box(12.4, 0.3, 10.0, std(0x6b4a3a, 0.8), 0, 4.78, -1.1);

    // striped awning over the storefront
    const stripeA = std(0xd64545, 0.6);
    const stripeB = std(0xfaf6ec, 0.6);
    for (let i = 0; i < 9; i++) {
      const m = i % 2 === 0 ? stripeA : stripeB;
      this.box(0.98, 0.1, 1.5, m, -4.0 + i * 1.0, 3.25, 3.95);
    }
    for (const x of [-4.2, 4.2]) {
      this.cyl(0.05, 0.05, 3.2, metalMat(0x444444, 0.4, 0.6), x, 1.6, 4.6, 8);
    }

    // side windows on the side walls
    const winMat = new THREE.MeshStandardMaterial({
      color: 0xcfe8f5,
      metalness: 0.1,
      roughness: 0.1,
      transparent: true,
      opacity: 0.8,
    });
    for (const z of [-4.0, -1.5, 1.0]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.3), winMat);
      w.position.set(5.57, 2.2, z);
      w.rotation.y = Math.PI / 2;
      this.scene.add(w);
      const w2 = w.clone();
      w2.position.x = -5.57;
      w2.rotation.y = -Math.PI / 2;
      this.scene.add(w2);
    }
  }

  outdoorProps() {
    for (const x of [-5.4, 5.4]) {
      this.makePlanter(x, 0, 4.2);
    }
    for (const x of [-3.6, 3.6]) {
      this.makeCafeTable(x, 0, 5.6);
    }
    this.makeStreetLamp(-7.2, 0, 6.8);
    this.makeStreetLamp(7.2, 0, 6.8);
    this.cyl(0.25, 0.28, 0.7, metalMat(0x455a64, 0.5, 0.6), -6.2, 0.35, 4.6, 12);
  }

  makePlanter(x: number, y: number, z: number) {
    this.cyl(0.4, 0.32, 0.5, std(0x6d4c41, 0.8), x, y + 0.25, z, 12);
    const leaf = std(0x6d8a54, 0.85);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), leaf);
      s.position.set(x + Math.cos(a) * 0.15, y + 0.7, z + Math.sin(a) * 0.15);
      s.castShadow = true;
      this.scene.add(s);
    }
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), leaf);
    top.position.set(x, y + 0.95, z);
    top.castShadow = true;
    this.scene.add(top);
  }

  makeCafeTable(x: number, y: number, z: number) {
    const wood = std(0x5d4037, 0.7);
    this.cyl(0.02, 0.02, 0.75, metalMat(0x666666), x, y + 0.4, z, 6);
    this.cyl(0.45, 0.45, 0.05, wood, x, y + 0.8, z, 20);
    for (const side of [-1, 1]) {
      this.cyl(0.22, 0.22, 0.05, wood, x + side * 0.7, y + 0.45, z, 12);
      this.cyl(0.03, 0.03, 0.45, metalMat(0x555555), x + side * 0.7, y + 0.22, z, 6);
    }
  }

  makeStreetLamp(x: number, y: number, z: number) {
    this.cyl(0.08, 0.1, 3.2, metalMat(0x37474f, 0.5, 0.6), x, y + 1.6, z, 8);
    this.box(0.8, 0.08, 0.08, metalMat(0x37474f), x + 0.3, y + 3.2, z, false, false);
    const lamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xfff8e1, emissive: 0xffe082, emissiveIntensity: 1.0 }),
    );
    lamp.position.set(x + 0.55, y + 3.1, z);
    this.scene.add(lamp);
    const pl = new THREE.PointLight(0xffe0a0, 0.8, 8, 2);
    pl.position.set(x + 0.55, y + 3.0, z);
    this.scene.add(pl);
  }

  makeSteam() {
    const count = 40;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = -3.6 + Math.random() * 1.2;
      pos[i * 3 + 1] = 1.2 + Math.random() * 0.3;
      pos[i * 3 + 2] = -3.4 + Math.random() * 0.4;
      phases[i] = Math.random() * Math.PI * 2;
    }
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("phase", new THREE.BufferAttribute(phases, 1));
    const mat = new THREE.PointsMaterial({
      color: 0xdddddd,
      size: 0.12,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
this.steamParticles = new THREE.Points(geo, mat);
    this.scene.add(this.steamParticles);
  }

  makePerson(c: Customer): CustMesh {
    const root = new THREE.Group();
    root.userData.customerId = c.id;
    const style = c.id % 5;
    const tall = 1.12 + (c.id % 3) * 0.04;

    const skinMat = std(c.skin, 0.72);
    const shirtMat = std(c.shirt, 0.68);
    const pantsMat = std([0x2c3e50, 0x1a237e, 0x3e2723, 0x37474f, 0x4a148c][c.id % 5], 0.78);
    const shoeMat = std([0x1a1a1a, 0x3e2723, 0xb71c1c, 0x1565c0, 0xfafafa][c.id % 5], 0.55, 0.15);

    const legL = new THREE.Group();
    const legR = new THREE.Group();
    for (const [i, lx] of [-0.16, 0.16].entries()) {
      const leg = i === 0 ? legL : legR;
      leg.position.set(lx, 0.74, 0);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.38, 5, 12), pantsMat);
      thigh.position.set(0, -0.19, 0);
      thigh.castShadow = true;
      leg.add(thigh);
      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.36, 5, 12), pantsMat);
      shin.position.set(0, -0.52, 0.02);
      shin.castShadow = true;
      leg.add(shin);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.36), shoeMat);
      shoe.position.set(0, -0.67, 0.06);
      shoe.castShadow = true;
      leg.add(shoe);
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.38), std(0x111111, 0.9));
      sole.position.set(0, -0.72, 0.06);
      leg.add(sole);
      root.add(leg);
    }

    const hips = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 12), pantsMat);
    hips.position.y = 0.82;
    hips.scale.set(1.15, 0.65, 0.95);
    hips.castShadow = true;
    root.add(hips);

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.62, 8, 16), shirtMat);
    body.position.y = 1.28 * tall / 1.15;
    body.scale.set(1.05, tall, 0.95);
    body.castShadow = true;
    root.add(body);

    const torsoY = body.position.y;

    if (style === 0 || style === 3) {
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.04, 8, 20), std(0xffffff, 0.5));
      collar.position.set(0, torsoY + 0.42, 0.02);
      collar.rotation.x = Math.PI / 2;
      collar.scale.set(1, 1, 0.6);
      root.add(collar);
    }
    if (style === 1 || style === 4) {
      const hoodie = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), shirtMat);
      hoodie.position.set(0, torsoY + 0.38, -0.18);
      hoodie.scale.set(1.1, 0.7, 0.8);
      root.add(hoodie);
    }
    if (style === 2) {
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.35, 0.04), std(0xb71c1c, 0.5));
      tie.position.set(0, torsoY + 0.15, 0.34);
      root.add(tie);
    }

    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.04), std(c.shirt, 0.6));
    pocket.position.set(0.18, torsoY - 0.05, 0.32);
    root.add(pocket);

    const btnMat = metalMat(0xd4a017, 0.35, 0.7);
    for (let i = 0; i < 3; i++) {
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 10), btnMat);
      btn.rotation.x = Math.PI / 2;
      btn.position.set(0, torsoY + 0.2 - i * 0.14, 0.35);
      root.add(btn);
    }

    const armL = new THREE.Group();
    const armR = new THREE.Group();
    for (const side of [-1, 1] as const) {
      const arm = side < 0 ? armL : armR;
      arm.position.set(side * 0.4, torsoY + 0.28, 0);
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), shirtMat);
      shoulder.position.set(0, 0, 0);
      shoulder.castShadow = true;
      arm.add(shoulder);

      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.36, 5, 12), shirtMat);
      upper.position.set(side * 0.08, -0.26, 0.02);
      upper.rotation.z = side * 0.22;
      upper.castShadow = true;
      arm.add(upper);

      const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.34, 5, 12), skinMat);
      lower.position.set(side * 0.18, -0.6, 0.06);
      lower.rotation.z = side * 0.12;
      lower.castShadow = true;
      arm.add(lower);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), skinMat);
      hand.position.set(side * 0.22, -0.83, 0.1);
      hand.scale.set(1, 0.85, 1.15);
      hand.castShadow = true;
      arm.add(hand);
      root.add(arm);
    }

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.16, 12), skinMat);
    neck.position.y = torsoY + 0.5;
    neck.castShadow = true;
    root.add(neck);

    const faceCanvas = document.createElement("canvas");
    faceCanvas.width = faceCanvas.height = 256;
    const faceTex = new THREE.CanvasTexture(faceCanvas);
    faceTex.colorSpace = THREE.SRGBColorSpace;
    this.drawFace(faceCanvas, "happy", c.skin);

    const headMat = new THREE.MeshStandardMaterial({
      map: faceTex,
      roughness: 0.65,
      color: 0xffffff,
    });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.38, 28, 22), headMat);
    head.position.y = torsoY + 0.88;
    head.scale.set(1, 1.05, 0.95);
    head.castShadow = true;
    root.add(head);

    const earMat = skinMat;
    for (const side of [-1, 1] as const) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), earMat);
      ear.position.set(side * 0.36, head.position.y, 0);
      ear.scale.set(0.55, 1, 0.7);
      root.add(ear);
    }

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), skinMat);
    nose.position.set(0, head.position.y - 0.02, 0.34);
    nose.scale.set(0.9, 0.8, 1.2);
    root.add(nose);

    this.addHair(root, c.hair, head.position.y, style);

    if (style === 0) {
      const glasses = new THREE.Group();
      const gMat = metalMat(0x222222, 0.4, 0.5);
      for (const sx of [-0.12, 0.12]) {
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.015, 6, 16), gMat);
        rim.position.set(sx, 0, 0);
        glasses.add(rim);
        const lens = new THREE.Mesh(
          new THREE.CircleGeometry(0.08, 16),
          new THREE.MeshStandardMaterial({ color: 0x88ccee, transparent: true, opacity: 0.25, metalness: 0.3, roughness: 0.1 }),
        );
        lens.position.set(sx, 0, 0.01);
        glasses.add(lens);
      }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.02), gMat);
      glasses.add(bridge);
      glasses.position.set(0, head.position.y + 0.04, 0.34);
      root.add(glasses);
    }
    if (style === 3) {
      const hat = new THREE.Group();
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.04, 24), std(0x1a1a1a, 0.7));
      hat.add(brim);
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.28, 20), std(0x1a1a1a, 0.7));
      crown.position.y = 0.16;
      hat.add(crown);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.345, 0.345, 0.05, 20), std(0xd64545, 0.5));
      band.position.y = 0.06;
      hat.add(band);
      hat.position.set(0, head.position.y + 0.32, 0);
      root.add(hat);
    }
    if (style === 4) {
      const cap = new THREE.Group();
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.4, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
        std(c.shirt, 0.65),
      );
      dome.position.y = 0.02;
      cap.add(dome);
      const bill = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.04, 0.28), std(c.shirt, 0.65));
      bill.position.set(0, -0.02, 0.28);
      bill.rotation.x = -0.2;
      cap.add(bill);
      cap.position.set(0, head.position.y + 0.22, 0);
      root.add(cap);
    }

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.45, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    root.add(shadow);

    root.scale.setScalar(1.35);
    root.position.set(-9, 0, 5);
    this.scene.add(root);

    return {
      id: c.id,
      root,
      head,
      body,
      target: new THREE.Vector3(-2.2, 0, 2.6),
      faceCanvas,
      faceTex,
      mood: "happy",
      car: null,
      spot: null,
      phase: "arrive",
      carFrom: null,
      carTo: null,
      carT: 0,
      carDur: 2,
      walkPhase: Math.random() * Math.PI * 2,
      legL,
      legR,
      armL,
      armR,
    };
  }

  addHair(root: THREE.Group, color: number, headY: number, style: number) {
    const mat = std(color, 0.88);
    const base = new THREE.Mesh(
      new THREE.SphereGeometry(0.4, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
      mat,
    );
    base.position.set(0, headY + 0.06, -0.02);
    base.castShadow = true;
    root.add(base);

    if (style === 0 || style === 2) {
      for (let i = 0; i < 7; i++) {
        const a = -0.7 + i * 0.23;
        const bang = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), mat);
        bang.position.set(Math.sin(a) * 0.28, headY + 0.18, 0.28 + Math.cos(a) * 0.05);
        bang.scale.set(1.1, 0.7, 0.9);
        root.add(bang);
      }
    }
    if (style === 1) {
      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), mat);
      bun.position.set(0, headY + 0.38, -0.12);
      bun.castShadow = true;
      root.add(bun);
      const strand = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.35, 4, 8), mat);
      strand.position.set(0.3, headY - 0.05, 0.05);
      strand.rotation.z = -0.4;
      root.add(strand);
      const strand2 = strand.clone();
      strand2.position.x = -0.3;
      strand2.rotation.z = 0.4;
      root.add(strand2);
    }
    if (style === 3) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 0.35), mat);
      side.position.set(0, headY + 0.02, -0.05);
      root.add(side);
    }
    if (style === 4) {
      for (let i = 0; i < 5; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 8), mat);
        const a = -0.6 + i * 0.3;
        spike.position.set(Math.sin(a) * 0.15, headY + 0.42, Math.cos(a) * 0.1 - 0.05);
        spike.rotation.x = -0.3 + (i % 2) * 0.15;
        root.add(spike);
      }
    }
  }

  drawFace(canvas: HTMLCanvasElement, mood: string, skin: number) {
    const ctx = canvas.getContext("2d")!;
    const s = canvas.width;
    const r = (skin >> 16) & 255;
    const g = (skin >> 8) & 255;
    const b = skin & 255;

    const grd = ctx.createRadialGradient(s * 0.5, s * 0.45, 10, s * 0.5, s * 0.5, s * 0.55);
    grd.addColorStop(0, `rgb(${Math.min(255, r + 18)},${Math.min(255, g + 12)},${Math.min(255, b + 8)})`);
    grd.addColorStop(1, `rgb(${r},${g},${b})`);
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, s, s);

    ctx.fillStyle = `rgba(${Math.max(0, r - 30)},${Math.max(0, g - 45)},${Math.max(0, b - 35)},0.18)`;
    ctx.beginPath();
    ctx.ellipse(s * 0.28, s * 0.58, 22, 14, 0, 0, Math.PI * 2);
    ctx.ellipse(s * 0.72, s * 0.58, 22, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    const eyeY = s * 0.46;
    const eyeLX = s * 0.35;
    const eyeRX = s * 0.65;

    if (mood === "mad") {
      ctx.strokeStyle = "#1a1a1a";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(eyeLX - 16, eyeY - 10);
      ctx.lineTo(eyeLX + 16, eyeY - 2);
      ctx.moveTo(eyeRX + 16, eyeY - 10);
      ctx.lineTo(eyeRX - 16, eyeY - 2);
      ctx.stroke();
      ctx.fillStyle = "#1a1a1a";
      ctx.beginPath();
      ctx.ellipse(eyeLX, eyeY + 4, 7, 5, 0, 0, Math.PI * 2);
      ctx.ellipse(eyeRX, eyeY + 4, 7, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.ellipse(eyeLX, eyeY, 14, mood === "ok" ? 10 : 13, 0, 0, Math.PI * 2);
      ctx.ellipse(eyeRX, eyeY, 14, mood === "ok" ? 10 : 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.15)";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = "#3e2723";
      ctx.beginPath();
      ctx.arc(eyeLX + 1, eyeY + 1, 7, 0, Math.PI * 2);
      ctx.arc(eyeRX + 1, eyeY + 1, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#111";
      ctx.beginPath();
      ctx.arc(eyeLX + 2, eyeY + 2, 3.5, 0, Math.PI * 2);
      ctx.arc(eyeRX + 2, eyeY + 2, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(eyeLX + 4, eyeY - 1, 2.2, 0, Math.PI * 2);
      ctx.arc(eyeRX + 4, eyeY - 1, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgb(${Math.max(0, r - 50)},${Math.max(0, g - 60)},${Math.max(0, b - 50)})`;
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(eyeLX - 16, eyeY - 16);
      ctx.quadraticCurveTo(eyeLX, eyeY - 22, eyeLX + 16, eyeY - 14);
      ctx.moveTo(eyeRX + 16, eyeY - 16);
      ctx.quadraticCurveTo(eyeRX, eyeY - 22, eyeRX - 16, eyeY - 14);
      ctx.stroke();
    }

    ctx.strokeStyle = "#1a1a1a";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (mood === "happy") {
      ctx.arc(s * 0.5, s * 0.58, 22, 0.12 * Math.PI, 0.88 * Math.PI);
    } else if (mood === "ok") {
      ctx.moveTo(s * 0.38, s * 0.68);
      ctx.lineTo(s * 0.62, s * 0.68);
    } else {
      ctx.arc(s * 0.5, s * 0.78, 18, 1.12 * Math.PI, 1.88 * Math.PI);
    }
    ctx.stroke();

    if (mood === "happy") {
      ctx.strokeStyle = `rgba(${r - 20},${g - 40},${b - 30},0.45)`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(s * 0.5, s * 0.6, 14, 0.2 * Math.PI, 0.8 * Math.PI);
      ctx.stroke();
    }
  }

  carBlockedByPed(pos: THREE.Vector3): boolean {
    const people = this.cityAnim?.people ?? [];
    for (const p of people) {
      const dx = p.root.position.x - pos.x;
      const dz = p.root.position.z - pos.z;
      if (dx * dx + dz * dz < 2.0 * 2.0) return true;
    }
    return false;
  }

  customerCarBlocked(self: CustMesh, pos: THREE.Vector3): boolean {
    const r2 = (d: number) => d * d < 2.7 * 2.7;
    const cars = this.cityAnim?.cars ?? [];
    for (const c of cars) {
      if (r2(c.root.position.x - pos.x) && r2(c.root.position.z - pos.z)) return true;
    }
    const bus = this.cityAnim?.bus;
    if (bus && r2(bus.along - pos.x) && r2(bus.lane - pos.z)) return true;
    for (const [, m] of this.customers) {
      if (m === self || !m.car) continue;
      if (r2(m.car.position.x - pos.x) && r2(m.car.position.z - pos.z)) return true;
    }
    return false;
  }

  syncCustomers(state: GameState) {
    const live = new Set(state.customers.map((c) => c.id));
    for (const [id, mesh] of this.customers) {
      if (!live.has(id)) {
        this.scene.remove(mesh.root);
        if (mesh.car) this.scene.remove(mesh.car);
        this.customers.delete(id);
      }
    }

    for (const c of state.customers) {
      let mesh = this.customers.get(c.id);
      if (!mesh) {
        mesh = this.makePerson(c);
        // assign a parking spot and spawn the customer's car arriving at it
        const spots = this.cityAnim?.parkingSpots ?? [];
        const spot = spots.length ? spots[this.parkSpotIdx++ % spots.length] : { x: 11, z: -4, ry: -Math.PI / 2 };
        const car = makeCar(
          [0xc0392b, 0x2980b9, 0xf39c12, 0x27ae60, 0x8e44ad, 0x1abc9c, 0x34495e, 0xecf0f1, 0xe74c3c, 0x3498db, 0xf1c40f][c.id % 11],
          c.id % 11,
        );
        const fromZ = spot.ry === -Math.PI / 2 ? -14 : 12;
        car.position.set(spot.x, 0, fromZ);
        car.rotation.y = spot.ry;
        this.scene.add(car);
        mesh.car = car;
        mesh.spot = spot;
        mesh.carFrom = new THREE.Vector3(spot.x, 0, fromZ);
        mesh.carTo = new THREE.Vector3(spot.x, 0, spot.z);
        mesh.carT = 0;
        mesh.carDur = 2.2;
        mesh.phase = "arrive";
        mesh.root.visible = false;
        mesh.root.position.set(spot.x, 0, spot.z + (spot.ry === -Math.PI / 2 ? 0.8 : -0.8));
        this.customers.set(c.id, mesh);
      }

      const off = mesh.spot ? (mesh.spot.ry === -Math.PI / 2 ? 0.8 : -0.8) : 0;
      if (c.leaving && mesh.spot) {
        mesh.target.set(mesh.spot.x, 0, mesh.spot.z + off);
      } else {
        mesh.target.set(-2.4 + (c.slot % 3) * 0.35, 0, 2.3 + c.slot * 0.95);
      }

      const mood = moodOf(c);
      if (mesh.mood !== mood) {
        mesh.mood = mood;
        this.drawFace(mesh.faceCanvas, mood, c.skin);
        mesh.faceTex.needsUpdate = true;
      }

      const active = state.activeId === c.id;
      const base = 1.35;
      mesh.root.scale.setScalar(active ? base * 1.08 : base);
    }
  }

  syncGasStation(state: GameState) {
    const gs = state.gasStation;
    // Get set of live GasCar IDs
    const liveCarIds = new Set<number>();
    for (const pump of gs.pumps) {
      if (pump.car) {
        liveCarIds.add(pump.car.id);
      }
    }

    // Remove meshes of cars that left or changed
    for (const [id, mesh] of this.gasStationCars) {
      if (!liveCarIds.has(id)) {
        this.scene.remove(mesh);
        this.gasStationCars.delete(id);
      }
    }

    // Find Gas Station building in world space
    let gsBldg: BuildingInfo | null = null;
    if (this.cityAnim) {
      for (const [, b] of this.cityAnim.buildings) {
        if (b.type === "gas_station" && !b.deleted) {
          gsBldg = b;
          break;
        }
      }
    }
    const gX = gsBldg ? gsBldg.x : 35;
    const gZ = gsBldg ? gsBldg.z : 32;
    const gRot = gsBldg ? gsBldg.face : 0;

    // Add or update active pump cars
    for (const pump of gs.pumps) {
      if (!pump.car) continue;

      let mesh = this.gasStationCars.get(pump.car.id);
      if (!mesh) {
        mesh = makeCar(pump.car.color, pump.car.kind);
        mesh.userData.pumpId = pump.id; // Allow clicking the car to select the pump!
        this.scene.add(mesh);
        this.gasStationCars.set(pump.car.id, mesh);
      }

      // Local positions (relative to station center).
      // Station FRONT faces local +Z (south); the main road is on that side.
      // Cars arrive ALONG the main road, turn into the service road, then reach the pump.
      const pumpX = pump.id < 3 ? -3.5 : 3.5;
      const pumpZ = -4.5 + (pump.id % 3) * 4.5;
      const ROAD_Z = 19;       // local z where the service road meets the main road (world z=14)
      const APPROACH_X = 16;    // car travels this far along the main road before turning in
      let baseX = pumpX, baseZ = pumpZ;
      let headX = 0, headZ = -1; // facing north (into the station) by default

      if (pump.carState === "parking") {
        const p = pump.parkProgress;
        const a = 0.35; // first 35%: drive along the main road toward the mouth
        if (p < a) {
          const t = p / a;
          baseX = APPROACH_X + (0 - APPROACH_X) * t;
          baseZ = ROAD_Z;
          headX = -1; headZ = 0; // driving west along the road
        } else {
          const t = (p - a) / (1 - a);
          baseX = 0 + (pumpX - 0) * t;
          baseZ = ROAD_Z + (pumpZ - ROAD_Z) * t;
          headX = 0; headZ = -1; // turning & driving north into the pump
        }
      } else if (pump.carState === "leaving") {
        const p = pump.leaveProgress;
        const b = 0.6; // first 60%: back out of the pump to the road mouth
        if (p < b) {
          const t = p / b;
          baseX = pumpX + (0 - pumpX) * t;
          baseZ = pumpZ + (ROAD_Z - pumpZ) * t;
          headX = 0; headZ = 1; // driving south toward the road
        } else {
          const t = (p - b) / (1 - b);
          baseX = 0 + (APPROACH_X - 0) * t;
          baseZ = ROAD_Z;
          headX = 1; headZ = 0; // driving east away along the road
        }
      }

      // Swerve around a parked car on the same island
      let steerAngle = 0;
      const islandStartIndex = pump.id < 3 ? 0 : 3;
      for (let idx = islandStartIndex; idx < islandStartIndex + 3; idx++) {
        if (idx === pump.id) continue;
        const other = gs.pumps[idx];
        if (other.car && (other.carState === "waiting" || other.carState === "filling" || other.carState === "done")) {
          const otherLocalZ = -4.5 + (idx % 3) * 4.5;
          const distZ = baseZ - otherLocalZ;
          if (distZ > -3.5 && distZ < 3.5) {
            const factor = Math.exp(-Math.pow(distZ / 2.0, 2));
            baseX += (pump.id < 3 ? 1 : -1) * 2.0 * factor; // swerve toward center
            steerAngle = -0.55 * (distZ / 2.0) * factor * (pump.id < 3 ? 1 : -1);
          }
        }
      }

      // Transform local coordinates (baseX, baseZ) to world space coordinates
      // taking the building's rotation (gRot) and world center (gX, gZ) into account.
      const cosR = Math.cos(gRot);
      const sinR = Math.sin(gRot);
      mesh.position.x = gX + baseX * cosR + baseZ * sinR;
      mesh.position.z = gZ - baseX * sinR + baseZ * cosR;
      mesh.position.y = 0;

      // Orient the car along its local travel direction (car forward is +X).
      const localHeading = Math.atan2(-headZ, headX);
      mesh.rotation.y = gRot + localHeading;

      // Animate vertical bouncing & headlights
      if (pump.carState === "parking" || pump.carState === "leaving") {
        mesh.position.y = Math.abs(Math.sin(this.animT * 12)) * 0.02;
        setHeadlights(mesh, true);
      } else if (pump.carState === "waiting" || pump.carState === "done") {
        setHeadlights(mesh, false);
      } else if (pump.carState === "filling") {
        mesh.position.y = Math.abs(Math.sin(this.animT * 20)) * 0.008; // Vibrate while filling
        setHeadlights(mesh, false);
      }

      // Animate front wheel steering
      if (mesh.userData.frontWheels) {
        for (const fw of mesh.userData.frontWheels as THREE.Group[]) {
          fw.rotation.y = steerAngle;
        }
      }
    }
  }

  lastBurgerBuild = "";
  syncBurger(state: GameState) {
    const key = state.build.join(",");
    if (key === this.lastBurgerBuild) return;
    this.lastBurgerBuild = key;

    while (this.burgerRoot.children.length) {
      const ch = this.burgerRoot.children[0];
      this.burgerRoot.remove(ch);
      ch.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    }

    let y = 0;
    for (const id of state.build) {
      const mesh = this.makeIngredientMesh(id);
      const h = ING_MAP[id].stackH;
      if (id === "top") {
        mesh.position.y = y;
      } else {
        mesh.position.y = y + h / 2;
      }
      this.burgerRoot.add(mesh);
      y += h * (id === "top" ? 0.7 : 1);
    }
  }

  makeIngredientMesh(id: IngId): THREE.Object3D {
    const ing = ING_MAP[id];
    const mat = std(parseInt(ing.color.slice(1), 16), 0.65);
    const g = new THREE.Group();

    if (id === "bottom") {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.44, ing.stackH, 28), mat);
      m.castShadow = true;
      g.add(m);
      const sesame = std(0xf5e6c8, 0.6);
      for (let i = 0; i < 0; i++) g.add(new THREE.Mesh(new THREE.SphereGeometry(0.02), sesame));
    } else if (id === "top") {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.44, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
        mat,
      );
      m.scale.y = 0.72;
      m.castShadow = true;
      g.add(m);
      const seedMat = std(0xf5e6c8, 0.55);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + 0.3;
        const r = 0.18 + (i % 3) * 0.05;
        const seed = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 4), seedMat);
        seed.position.set(Math.cos(a) * r, 0.12 + (i % 2) * 0.04, Math.sin(a) * r);
        g.add(seed);
      }
    } else if (id === "patty") {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.4, ing.stackH, 24), mat);
      m.castShadow = true;
      g.add(m);
      const grill = std(0x3e2723, 0.9);
      for (let i = -2; i <= 2; i++) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.01, 0.03), grill);
        line.position.set(0, ing.stackH / 2 + 0.005, i * 0.08);
        g.add(line);
      }
    } else if (id === "cheese") {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.82, ing.stackH, 0.82), mat);
      m.castShadow = true;
      g.add(m);
      for (const [sx, sz] of [[0.35, 0.35], [-0.35, 0.35], [0.35, -0.35], [-0.35, -0.35]] as const) {
        const drip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.12), mat);
        drip.position.set(sx, -ing.stackH / 2 - 0.02, sz);
        g.add(drip);
      }
    } else if (id === "lettuce") {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, ing.stackH, 8), mat);
      m.castShadow = true;
      g.add(m);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), std(0x66bb6a, 0.7));
        leaf.position.set(Math.cos(a) * 0.38, 0, Math.sin(a) * 0.38);
        leaf.scale.set(1.2, 0.4, 0.8);
        g.add(leaf);
      }
    } else if (id === "tomato") {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, ing.stackH, 20), mat);
      m.castShadow = true;
      g.add(m);
      const seed = std(0xffcdd2, 0.5);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const s = new THREE.Mesh(new THREE.CircleGeometry(0.05, 8), seed);
        s.rotation.x = -Math.PI / 2;
        s.position.set(Math.cos(a) * 0.12, ing.stackH / 2 + 0.002, Math.sin(a) * 0.12);
        g.add(s);
      }
    } else if (id === "onion") {
      const m = new THREE.Mesh(
        new THREE.TorusGeometry(0.28, 0.045, 10, 24),
        new THREE.MeshStandardMaterial({ color: 0xe8d5bc, roughness: 0.5, transparent: true, opacity: 0.85 }),
      );
      m.rotation.x = Math.PI / 2;
      m.castShadow = true;
      g.add(m);
    } else if (id === "pickle") {
      for (let i = 0; i < 3; i++) {
        const p = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.18, 4, 8), mat);
        p.rotation.z = Math.PI / 2;
        p.position.set(-0.15 + i * 0.15, 0, (i - 1) * 0.05);
        p.castShadow = true;
        g.add(p);
      }
    } else if (id === "bacon") {
      for (let i = 0; i < 2; i++) {
        const strip = new THREE.Mesh(
          new THREE.BoxGeometry(0.7, ing.stackH * 0.45, 0.22),
          std(i === 0 ? 0xa0522d : 0xd2691e, 0.7),
        );
        strip.position.set((i - 0.5) * 0.08, i * 0.02, (i - 0.5) * 0.1);
        strip.rotation.y = (i - 0.5) * 0.3;
        strip.castShadow = true;
        g.add(strip);
      }
    } else {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, ing.stackH, 16), mat);
      m.castShadow = true;
      g.add(m);
    }

    return g;
  }

  onPointer(e: PointerEvent) {
    if (this.pointerCount > 1) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const roots = [...this.customers.values()].map((c) => c.root);
    const hits = this.raycaster.intersectObjects(roots, true);
    if (hits.length && this.onCustomerClick) {
      let obj: THREE.Object3D | null = hits[0].object;
      while (obj && obj.userData.customerId === undefined) obj = obj.parent;
      if (obj?.userData.customerId !== undefined) {
        this.onCustomerClick(obj.userData.customerId as number);
        return;
      }
    }

    // Raycast gas station pumps or parked cars
    if (this.onPumpClick) {
      const gasHits = this.raycaster.intersectObjects(this.scene.children, true);
      for (const hit of gasHits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj) {
          if (obj.userData.pumpId !== undefined) {
            this.onPumpClick(obj.userData.pumpId as number);
            return;
          }
          obj = obj.parent;
        }
      }
    }

    // In editor mode, raycast buildings to select, or ground to add building
    if (this.editorMode) {
      if (this.addingBuildingMode) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.groundPlane, pt)) {
          this.addNewBuildingAt(pt.x, pt.z);
          this.addingBuildingMode = false;
          return;
        }
      }

      if (this.addingParkingMode) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.groundPlane, pt)) {
          this.addParkingLotAt(pt.x, pt.z, this.parkingCapacity);
          this.addingParkingMode = false;
          return;
        }
      }

      if (this.addingLampMode) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.groundPlane, pt)) {
          this.addLampAt(pt.x, pt.z);
          this.addingLampMode = false;
          return;
        }
      }

      if (this.addingTreeMode) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.groundPlane, pt)) {
          this.addTreeAt(pt.x, pt.z, this.selectedTreeType);
          this.addingTreeMode = false;
          return;
        }
      }

      if (this.addingGasStationMode) {
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.groundPlane, pt)) {
          this.addGasStationAt(pt.x, pt.z);
          this.addingGasStationMode = false;
          return;
        }
      }

      if (this.cityAnim?.blocksGroup) {
        const bHits = this.raycaster.intersectObjects(this.cityAnim.blocksGroup.children, true);
        if (bHits.length) {
          let obj: THREE.Object3D | null = bHits[0].object;
          while (obj && !obj.userData.buildingId && obj.parent && obj.parent !== this.cityAnim.blocksGroup) {
            obj = obj.parent;
          }
          if (obj?.userData.buildingId) {
            this.selectBuilding(obj.userData.buildingId as string);
            return;
          }
        } else {
          // Clicked on empty ground in editor mode
          this.clearBuildingSelection();
        }
      }
    }
    // when the parcel overlay is on, a click selects the plot under the cursor
    if (this.parcelsVisible) {
      const pt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.groundPlane, pt)) {
        const { ada, parsel } = this.worldToParcel(pt.x, pt.z);
        this.selectParcel(ada, parsel);
        return;
      }
    }
    // otherwise focus the camera on the clicked point in the world
    if (this.terrainGroup) {
      const world = this.raycaster.intersectObjects(this.terrainGroup.children, true);
      if (world.length) {
        const p = world[0].point;
        this.camTarget.set(
          THREE.MathUtils.clamp(p.x, -280, 280),
          THREE.MathUtils.clamp(p.y + 1.2, 0.5, 12),
          THREE.MathUtils.clamp(p.z, -280, 280),
        );
      }
    }
  }

  update(state: GameState, dt: number) {
    this.animT += dt;
    tickWater(this.animT);
    if (!this.cityAnim) return; // world not built yet (model still loading)
    if (this.cityAnim) updateCity(this.cityAnim, dt, this.animT);
    this.checkPedestrianHits();
    this.gameState = state;
    // ── Gas station proximity check ──
    if (this.driveMode && this.playerCar && this.cityAnim) {
      let nearGas = false;
      for (const [, b] of this.cityAnim.buildings) {
        if (b.type === "gas_station" && !b.deleted) {
          const dx = this.playerCar.position.x - b.x;
          const dz = this.playerCar.position.z - b.z;
          if (dx * dx + dz * dz < 100) {
            nearGas = true;
            break;
          }
        }
      }
      this.nearGasStation = nearGas;
      if (this.refuelBtnEl) {
        this.refuelBtnEl.style.display = (nearGas && this.playerFuel < this.playerFuelCapacity) ? "block" : "none";
      }
    } else if (this.refuelBtnEl) {
      this.refuelBtnEl.style.display = "none";
    }
    this.syncCustomers(state);
    this.syncGasStation(state);
    this.syncBurger(state);

    // keyboard walk navigation: move the look-at target along the ground
    const fwdX = -Math.sin(this.camAzimuth);
    const fwdZ = -Math.cos(this.camAzimuth);
    const rightX = Math.cos(this.camAzimuth);
    const rightZ = -Math.sin(this.camAzimuth);
    let mx = 0;
    let mz = 0;
    if (this.keys.has("w") || this.keys.has("arrowup")) {
      mx += fwdX;
      mz += fwdZ;
    }
    if (this.keys.has("s") || this.keys.has("arrowdown")) {
      mx -= fwdX;
      mz -= fwdZ;
    }
    if (this.keys.has("d") || this.keys.has("arrowright")) {
      mx += rightX;
      mz += rightZ;
    }
    if (this.keys.has("a") || this.keys.has("arrowleft")) {
      mx -= rightX;
      mz -= rightZ;
    }
    if (!this.driveMode && !this.footballMode && (mx !== 0 || mz !== 0)) {
      const len = Math.hypot(mx, mz);
      const speed = 18 * this.zoom;
      this.camTarget.x = THREE.MathUtils.clamp(this.camTarget.x + (mx / len) * speed * dt, -280, 280);
      this.camTarget.z = THREE.MathUtils.clamp(this.camTarget.z + (mz / len) * speed * dt, -280, 280);
    }


    const custMap = new Map(state.customers.map((cc) => [cc.id, cc]));
    for (const mesh of this.customers.values()) {
      const c = custMap.get(mesh.id);
      const leaving = !!(c && c.leaving);

      // car arriving at / departing from the parking lot
      if (mesh.car && (mesh.phase === "arrive" || mesh.phase === "depart")) {
        const kNext = Math.min(1, mesh.carT + dt / mesh.carDur);
        const nextPos = mesh.carFrom && mesh.carTo
          ? new THREE.Vector3().lerpVectors(mesh.carFrom, mesh.carTo, kNext)
          : null;
        const blocked = nextPos ? this.carBlockedByPed(nextPos) || this.customerCarBlocked(mesh, nextPos) : false;
        if (!blocked) mesh.carT += dt / mesh.carDur;
        const k = Math.min(1, mesh.carT);
        if (mesh.carFrom && mesh.carTo) mesh.car.position.lerpVectors(mesh.carFrom, mesh.carTo, k);
        if (mesh.phase === "arrive" && k >= 1) {
          mesh.phase = "walkIn";
          mesh.root.visible = true;
          if (mesh.spot)
            mesh.root.position.set(mesh.spot.x, 0, mesh.spot.z + (mesh.spot.ry === -Math.PI / 2 ? 0.8 : -0.8));
        } else if (mesh.phase === "depart" && k >= 1) {
          this.scene.remove(mesh.car);
          mesh.car = null;
          mesh.phase = "done";
          if (c) c.departed = true;
        }
      }

      // pedestrian walking phases
      if (mesh.phase === "walkIn" || mesh.phase === "queue" || mesh.phase === "walkOut") {
        const px = mesh.root.position.x;
        const pz = mesh.root.position.z;
        mesh.root.position.lerp(mesh.target, 1 - Math.pow(0.0008, dt));
        const speed = Math.hypot(mesh.root.position.x - px, mesh.root.position.z - pz) / Math.max(dt, 1e-4);

        // gait: alternate legs/arms + body bounce
        mesh.walkPhase += dt * (speed > 0.05 ? 9 : 0);
        const sw = Math.sin(mesh.walkPhase) * (speed > 0.05 ? 0.5 : 0);
        if (mesh.legL && mesh.legR) {
          mesh.legL.rotation.x = sw;
          mesh.legR.rotation.x = -sw;
        }
        if (mesh.armL && mesh.armR) {
          mesh.armL.rotation.x = -sw * 0.8;
          mesh.armR.rotation.x = sw * 0.8;
        }
        mesh.root.position.y = speed > 0.05 ? Math.abs(Math.sin(mesh.walkPhase)) * 0.05 : 0;

        const dx = mesh.target.x - mesh.root.position.x;
        const dz = mesh.target.z - mesh.root.position.z;
        if (Math.abs(dx) + Math.abs(dz) > 0.08) {
          const targetRot = Math.atan2(dx, dz);
          let diff = targetRot - mesh.root.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          mesh.root.rotation.y += diff * Math.min(1, dt * 5);
        } else if (mesh.phase === "queue") {
          let diff = Math.PI - mesh.root.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          mesh.root.rotation.y += diff * Math.min(1, dt * 3);
        }

        if (mesh.phase === "walkIn" && !leaving) mesh.phase = "queue";
        if (mesh.phase === "queue" && leaving) mesh.phase = "walkOut";
        if (mesh.phase === "walkOut" && Math.abs(dx) + Math.abs(dz) <= 0.08) {
          mesh.root.visible = false;
          mesh.phase = "depart";
          if (mesh.spot) {
            mesh.carFrom = new THREE.Vector3(mesh.spot.x, 0, mesh.spot.z);
            const exitZ = mesh.spot.ry === -Math.PI / 2 ? -13 : mesh.spot.z + 12;
            mesh.carTo = new THREE.Vector3(mesh.spot.x, 0, exitZ);
            mesh.carT = 0;
            mesh.carDur = 2.2;
          }
        }
      }
    }

    if (this.steamParticles) {
      const pos = this.steamParticles.geometry.attributes.position as THREE.BufferAttribute;
      const phase = this.steamParticles.geometry.attributes.phase as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const p = phase.getX(i);
        let y = pos.getY(i) + dt * (0.25 + (i % 5) * 0.05);
        let x = -3.6 + (i % 7) * 0.18 + Math.sin(this.animT + p) * 0.08;
        if (y > 2.8) y = 1.2;
        pos.setXYZ(i, x, y, -3.2 + Math.cos(this.animT * 0.7 + p) * 0.1);
      }
      pos.needsUpdate = true;
    }

    const active = getActive(state);
    this.prepLight.intensity = active ? 1.5 + Math.sin(this.animT * 3) * 0.2 : 0.7;
    this.neonLight.intensity = 1.5 + Math.sin(this.animT * 2.2) * 0.25;
    if (this.menuBoard) this.menuBoard.visible = state.open && state.phase === "play";
    if (this.menuBoard) (this.menuBoard.material as THREE.MeshStandardMaterial).emissiveIntensity = state.open ? 0.25 : 0.0;

    if (this.driveMode && this.playerCar) {
      this.updateDrive(dt);
    } else if (this.footballMode && this.avatar && this.ball) {
      this.updateFootball(dt);
    } else {
      const t = this.animT * 0.12;
      const R = this.camDist0 * this.zoom;
      const ce = Math.cos(this.camElevation);
      const se = Math.sin(this.camElevation);
      const ca = Math.cos(this.camAzimuth);
      const sa = Math.sin(this.camAzimuth);
      this.camera.position.set(
        this.camTarget.x + R * ce * sa,
        this.camTarget.y + R * se + Math.sin(t * 0.7) * 0.08,
        this.camTarget.z + R * ce * ca,
      );
      this.camera.position.x += Math.sin(t) * 0.25;
      this.camera.lookAt(this.camTarget);
    }

    // live cursor coordinates + ada/parsel reference in world space
    this.updateCoordHud();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
    this.adaptResolution();
    if (this.perfEl) this.updatePerfHud();
  }

  /* ── Uyarlanır çözünürlük ──
     Geometri tarafında ne yapılırsa yapılsın, kare bütçesini asıl belirleyen
     şey donanım: aynı sahne bir dizüstünün tümleşik kartında masaüstünün
     dörtte biri hızda çizilebiliyor. Kareler uzamaya başlarsa çizim
     çözünürlüğü sessizce düşüyor, rahatladığında geri yükseliyor. Böylece
     akıcılık sabit kalıyor, bedeli keskinlikten ödeniyor.

     Ölçüt kare süresinin ortalaması değil: ortalama, arada bir gelen uzun
     kareleri gizler ve asıl rahatsız eden onlardır. */
  private resScale = 1;
  private resSamples: number[] = [];
  private resLastChange = 0;
  private resPrevFrame = 0;
  private resFailedAt = Infinity; // bu ölçekte bir kez zorlandık, geri dönme
  private resWarmupUntil = 0;
  private resPrograms = -1;
  private readonly resCeiling = Math.min(window.devicePixelRatio, PIXEL_RATIO_CAP);

  private adaptResolution() {
    const now = performance.now();
    const frameMs = now - this.resPrevFrame;
    this.resPrevFrame = now;
    // ilk kare ve sekme arka plandayken biriken sıçramalar ölçüme girmesin
    if (frameMs <= 0 || frameMs > 100) return;

    // Isınma: ilk saniyeler gölgelendirici derlemesi ve doku yüklemesiyle
    // geçiyor, kareler doğal olarak uzun. Bunları ölçüme katmak çözünürlüğü
    // daha oyun başlamadan düşürürdü.
    if (this.resWarmupUntil === 0) this.resWarmupUntil = now + 4000;
    if (now < this.resWarmupUntil) return;

    // Gölgelendirici sayısı değiştiyse (gece moduna geçiş gibi) yeni programlar
    // derleniyor demektir; o turun kareleri ölçüyü bozar.
    const programs = this.renderer.info.programs?.length ?? 0;
    if (programs !== this.resPrograms) {
      this.resPrograms = programs;
      this.resSamples.length = 0;
      this.resWarmupUntil = now + 1500;
      return;
    }

    this.resSamples.push(frameMs);
    if (this.resSamples.length < 60) return;

    const sorted = [...this.resSamples].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)];
    const p90 = sorted[Math.floor(sorted.length * 0.9)];
    this.resSamples.length = 0;

    if (now - this.resLastChange < 1500) return; // sık sık ölçek değiştirip titretme

    // Zorlanılan ölçek sonsuza kadar yasaklı kalmasın: yük geçiciyse (bir kerelik
    // yükleme, arka planda bir sekme) yarım dakika sonra yeniden denenir.
    if (now - this.resLastChange > 30000) this.resFailedAt = Infinity;

    let next = this.resScale;
    if (p90 > 20) {
      // uzun kareler asıl rahatsız eden şey: onlar için tepe ölçüsüne bakılır
      this.resFailedAt = this.resScale;
      next = Math.max(0.6, this.resScale - 0.15);
    } else if (p50 < 17.2 && this.resScale < 1) {
      // Yükselme kararı tipik kareye bakar. Ekran senkronu kare süresini
      // 16.7 ms'ye sabitlediği için eşik bunun hemen üstünde olmak zorunda;
      // ayrıca tepe ölçüsüne bakılsaydı tek bir sıçrama yükselmeyi süresiz
      // engeller, çözünürlük bir kez indikten sonra bir daha çıkmazdı.
      const candidate = Math.min(1, this.resScale + 0.1);
      if (candidate < this.resFailedAt) next = candidate;
    }

    if (next === this.resScale) return;
    this.resScale = next;
    this.resLastChange = now;
    this.renderer.setPixelRatio(this.resCeiling * next);
  }

  /* ── Performans göstergesi (F3) ──
     Kare süresi ve çizim çağrısı olmadan optimizasyonun işe yarayıp
     yaramadığı tahminden ibaret kalıyor. Varsayılan kapalı. */
  private perfEl: HTMLDivElement | null = null;
  private perfFrames = 0;
  private perfLast = 0;
  private perfWorst = 0;
  private perfPrevFrame = 0;

  togglePerfHud() {
    if (this.perfEl) {
      this.perfEl.remove();
      this.perfEl = null;
      return;
    }
    const el = document.createElement("div");
    el.id = "perf-hud";
    el.style.cssText =
      "position:fixed;left:8px;bottom:8px;z-index:9999;background:rgba(12,16,22,.82);" +
      "color:#9fe8b0;font:11px/1.5 ui-monospace,Menlo,monospace;padding:8px 10px;" +
      "border-radius:8px;border:1px solid rgba(159,232,176,.25);white-space:pre;pointer-events:none";
    el.textContent = "ölçülüyor…";
    document.body.appendChild(el);
    this.perfEl = el;
    this.perfFrames = 0;
    this.perfLast = performance.now();
    this.perfWorst = 0;
    this.perfPrevFrame = performance.now();
  }

  private updatePerfHud() {
    const now = performance.now();
    const frameMs = now - this.perfPrevFrame;
    this.perfPrevFrame = now;
    if (frameMs > this.perfWorst) this.perfWorst = frameMs;
    this.perfFrames++;

    const elapsed = now - this.perfLast;
    if (elapsed < 500) return;

    const fps = (this.perfFrames * 1000) / elapsed;
    const info = this.renderer.info;
    const mem = info.memory;
    this.perfEl!.textContent =
      `${fps.toFixed(0)} FPS   ort ${(elapsed / this.perfFrames).toFixed(1)} ms   en kötü ${this.perfWorst.toFixed(1)} ms\n` +
      `çizim çağrısı ${info.render.calls}   üçgen ${info.render.triangles.toLocaleString("tr-TR")}\n` +
      `geometri ${mem.geometries}   doku ${mem.textures}   program ${info.programs?.length ?? 0}   ` +
      `çözünürlük ×${this.resScale.toFixed(2)}`;
    this.perfFrames = 0;
    this.perfLast = now;
    this.perfWorst = 0;
  }

  dispose() {
    this.renderer.dispose();
  }
}
