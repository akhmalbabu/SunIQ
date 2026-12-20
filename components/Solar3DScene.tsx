"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  type PanelLayoutPreferences,
  sanitizePanelLayoutPrefs,
} from "@/lib/solar-3d-config";
import {
  computeSunPathPoints,
  solarAnglesToWorldPoint,
  type RoofFacingDirection,
} from "@/lib/sun-astronomy";
import type {
  RecurringShadowWindow,
  ShadowEdge,
} from "@/lib/shadow-profiler";

export interface Solar3DSceneProps {
  latitude: number;
  longitude: number;
  dateStr: string;
  plantTimezone?: string | null;
  sunriseMinute?: number;
  sunsetMinute?: number;
  activeMinute?: number;
  elevationDeg: number;
  azimuthDeg: number;
  isDaylight: boolean;
  cloudCoverPct: number;
  hasExternalCt: boolean;
  pvDcW: number;
  inverterAcW: number;
  homeLoadW: number | null;
  exportW: number;
  importW: number;
  gridVoltageV: number;
  voltageNominalV?: number;
  voltageThresholdV: number;
  isVoltageAlert?: boolean;
  pvVoltageV?: number;
  pvCurrentA?: number;
  acCurrentA?: number;
  efficiencyPct?: number;
  gridStatusLabel?: string;
  panelLayout: PanelLayoutPreferences;
  shadowWindows?: RecurringShadowWindow[];
  showShadowProfile?: boolean;
  onWebGLFailure?: (reason: string) => void;
}

const SUN_ARC_RADIUS = 7.4;

function createShadowGradientTexture(edge: ShadowEdge): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    let grad: CanvasGradient;
    if (edge === "west") {
      grad = ctx.createLinearGradient(0, 0, 210, 0);
    } else if (edge === "east") {
      grad = ctx.createLinearGradient(256, 0, 46, 0);
    } else if (edge === "north") {
      grad = ctx.createLinearGradient(0, 0, 0, 210);
    } else {
      grad = ctx.createLinearGradient(0, 256, 0, 46);
    }
    grad.addColorStop(0, "rgba(2, 6, 23, 0.85)");
    grad.addColorStop(0.55, "rgba(2, 6, 23, 0.42)");
    grad.addColorStop(1, "rgba(2, 6, 23, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSolarCellTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#0b1f48";
    ctx.fillRect(0, 0, 256, 128);

    const grad = ctx.createLinearGradient(0, 0, 256, 128);
    grad.addColorStop(0, "rgba(56, 189, 248, 0.16)");
    grad.addColorStop(0.5, "rgba(15, 23, 42, 0.04)");
    grad.addColorStop(1, "rgba(59, 130, 246, 0.18)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 128);

    ctx.strokeStyle = "rgba(186, 230, 253, 0.36)";
    ctx.lineWidth = 2;
    for (let x = 32; x < 256; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 128);
      ctx.stroke();
    }
    for (let y = 32; y < 128; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCardinalSprite(label: string, accent = false): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 128, 128);
    ctx.beginPath();
    ctx.arc(64, 64, 42, 0, Math.PI * 2);
    ctx.fillStyle = accent
      ? "rgba(16, 185, 129, 0.9)"
      : "rgba(15, 23, 42, 0.72)";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = accent
      ? "rgba(167, 243, 208, 0.95)"
      : "rgba(255, 255, 255, 0.45)";
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 46px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 64, 67);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.76, 0.76, 1);
  return sprite;
}

type TelemetryTone = "amber" | "emerald" | "red" | "slate";

interface TelemetryBadgeSprite {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  lastKey: string;
  update: (
    title: string,
    primary: string,
    secondary: string,
    tone: TelemetryTone
  ) => void;
  dispose: () => void;
}

function createTelemetryBadgeSprite(widthPx = 360, heightPx = 128): TelemetryBadgeSprite {
  const canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = heightPx;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.55, 0.91, 1);
  sprite.renderOrder = 20;

  let lastKey = "";
  const ctx = canvas.getContext("2d");

  const accentMap: Record<TelemetryTone, { dot: string; text: string; line: string }> = {
    amber: { dot: "#f59e0b", text: "#fbbf24", line: "rgba(245, 158, 11, 0.55)" },
    emerald: { dot: "#10b981", text: "#34d399", line: "rgba(16, 185, 129, 0.55)" },
    red: { dot: "#ef4444", text: "#f87171", line: "rgba(239, 68, 68, 0.75)" },
    slate: { dot: "#94a3b8", text: "#cbd5e1", line: "rgba(148, 163, 184, 0.35)" },
  };

  const update = (
    title: string,
    primary: string,
    secondary: string,
    tone: TelemetryTone
  ) => {
    const key = `${title}|${primary}|${secondary}|${tone}`;
    if (key === lastKey || !ctx) return;
    lastKey = key;

    const palette = accentMap[tone];
    ctx.clearRect(0, 0, widthPx, heightPx);

    // Minimal borderless frosted dark badge (blends with #090d16 & light pages)
    const r = 20;
    const pad = 6;
    const w = widthPx - pad * 2;
    const h = heightPx - pad * 2;
    ctx.beginPath();
    ctx.roundRect(pad, pad, w, h, r);
    ctx.fillStyle = "rgba(9, 13, 22, 0.78)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.line;
    ctx.stroke();

    // Accent dot
    ctx.beginPath();
    ctx.arc(pad + 24, pad + 26, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = palette.dot;
    ctx.fill();

    // Title
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(203, 213, 225, 0.92)";
    ctx.font = "600 18px system-ui, -apple-system, sans-serif";
    ctx.fillText(title, pad + 40, pad + 27);

    // Primary metric (tabular look)
    ctx.fillStyle = palette.text;
    ctx.font = "700 32px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(primary, pad + 20, pad + 64);

    // Secondary voltage/current/limit line
    ctx.fillStyle = "rgba(226, 232, 240, 0.88)";
    ctx.font = "500 19px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(secondary, pad + 20, pad + 98);

    texture.needsUpdate = true;
  };

  return {
    sprite,
    canvas,
    texture,
    lastKey,
    update,
    dispose: () => {
      texture.dispose();
      mat.dispose();
    },
  };
}

function facingToYawRad(facing: RoofFacingDirection): number {
  switch (facing) {
    case "South":
      return 0;
    case "South-East":
      return Math.PI / 4;
    case "East":
      return Math.PI / 2;
    case "North":
      return Math.PI;
    case "South-West":
      return -Math.PI / 4;
    case "West":
      return -Math.PI / 2;
    default:
      return Math.PI / 4;
  }
}

/**
 * Builds ONE primary sloped roof plane dynamically sized to fit `columnsCount` side-by-side
 * columns and `max(...rowsPerColumn)` stacked panels with comfortable margins on all sides.
 * Shorter columns align flush along the bottom/eave edge (+Z local) and stack up toward ridge (-Z).
 */
function buildSingleRoofAndColumns(params: {
  layout: PanelLayoutPreferences;
  roofBaseMat: THREE.Material;
  frameMat: THREE.Material;
  cellMat: THREE.Material;
}): {
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  deckW: number;
  deckD: number;
  columnLocalTargets: THREE.Vector3[];
  dcJunctionLocal: THREE.Vector3;
} {
  const safe = sanitizePanelLayoutPrefs(params.layout);
  const cols = safe.columnsCount;
  const rowsPerCol = safe.rowsPerColumn;
  const maxRows = Math.max(...rowsPerCol, 1);

  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];

  const marginX = 0.28;
  const marginZ = 0.24;
  const minDeckW = 4.35;
  const minDeckD = 3.25;
  const maxDeckW = 5.45;
  const maxDeckD = 4.05;

  const gapX = Math.max(0.035, Math.min(0.14, 0.3 / cols));
  const gapZ = Math.max(0.025, Math.min(0.08, 0.22 / maxRows));

  const availMaxW = maxDeckW - marginX * 2;
  const availMaxD = maxDeckD - marginZ * 2;
  const cellW = (availMaxW - (cols - 1) * gapX) / cols;
  const cellD = (availMaxD - (maxRows - 1) * gapZ) / maxRows;

  const panelW = Math.min(1.18, cellW);
  const panelD = Math.min(0.56, cellD);

  const gridWidth = cols * panelW + (cols - 1) * gapX;
  const maxGridDepth = maxRows * panelD + (maxRows - 1) * gapZ;

  const deckW = Math.max(minDeckW, gridWidth + marginX * 2);
  const deckD = Math.max(minDeckD, maxGridDepth + marginZ * 2);
  const deckThickness = 0.12;

  const deckGeo = new THREE.BoxGeometry(deckW, deckThickness, deckD);
  const deckMesh = new THREE.Mesh(deckGeo, params.roofBaseMat);
  deckMesh.castShadow = true;
  deckMesh.receiveShadow = true;
  group.add(deckMesh);

  const frameDepth = 0.042;
  const frameGeo = new THREE.BoxGeometry(panelW, frameDepth, panelD);
  const cellGeo = new THREE.BoxGeometry(
    panelW * 0.9,
    frameDepth + 0.012,
    panelD * 0.9
  );
  geometries.push(deckGeo, frameGeo, cellGeo);

  // Align every column cleanly along the bottom/eave edge (+Z = deckD/2 - marginZ)
  const eaveRowCenterZ = deckD / 2 - marginZ - panelD / 2;
  const columnLocalTargets: THREE.Vector3[] = [];

  for (let c = 0; c < cols; c++) {
    const colRows = rowsPerCol[c] ?? 1;
    const xOffset = -gridWidth / 2 + panelW / 2 + c * (panelW + gapX);
    let colZSum = 0;

    for (let r = 0; r < colRows; r++) {
      const zOffset = eaveRowCenterZ - r * (panelD + gapZ);
      colZSum += zOffset;

      const panelHolder = new THREE.Group();
      panelHolder.position.set(xOffset, deckThickness / 2 + 0.032, zOffset);

      const frameMesh = new THREE.Mesh(frameGeo, params.frameMat);
      frameMesh.castShadow = true;
      frameMesh.receiveShadow = true;

      const cellMesh = new THREE.Mesh(cellGeo, params.cellMat);
      cellMesh.position.y = 0.008;

      panelHolder.add(frameMesh, cellMesh);
      group.add(panelHolder);
    }

    columnLocalTargets.push(
      new THREE.Vector3(xOffset, deckThickness / 2 + 0.08, colZSum / colRows)
    );
  }

  const dcJunctionLocal = new THREE.Vector3(
    Math.min(deckW * 0.34, 1.55),
    -deckThickness / 2 - 0.02,
    0
  );

  return {
    group,
    geometries,
    deckW,
    deckD,
    columnLocalTargets,
    dcJunctionLocal,
  };
}

function disposeObjectSubtree(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => {
        const anyM = m as unknown as { map?: THREE.Texture };
        anyM.map?.dispose();
        m.dispose();
      });
    } else if (mat) {
      const anyM = mat as unknown as { map?: THREE.Texture };
      anyM.map?.dispose();
      mat.dispose();
    }
  });
}

export function Solar3DScene(props: Solar3DSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<Solar3DSceneProps>(props);

  useEffect(() => {
    stateRef.current = props;
  });

  const dynamicHandlersRef = useRef<{
    rebuildSunPath?: (
      lat: number,
      lng: number,
      dateStr: string,
      sunriseMinute?: number,
      sunsetMinute?: number,
      plantTimezone?: string | null
    ) => void;
    rebuildSingleRoof?: (layout: PanelLayoutPreferences) => void;
  }>({});

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      stateRef.current.onWebGLFailure?.("WebGL hardware context is unavailable.");
      return;
    }

    const initialW = Math.max(container.clientWidth, 300);
    const initialH = Math.max(container.clientHeight, 260);
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initialW, initialH);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      stateRef.current.onWebGLFailure?.("3D WebGL context was interrupted.");
    };
    renderer.domElement.addEventListener("webglcontextlost", handleContextLost);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, initialW / initialH, 0.1, 100);
    const updateCameraDistance = (w: number, h: number) => {
      const aspect = w / Math.max(1, h);
      const scale = aspect < 1.15 ? 1.32 : aspect < 1.45 ? 1.18 : 1.06;
      camera.position.set(7.2 * scale, 6.7 * scale, 15.0 * scale);
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    };
    updateCameraDistance(initialW, initialH);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0.15, 2.75, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 11;
    controls.maxDistance = 26;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.update();

    // Atmospheric lighting synced to sun elevation, cloud cover, and UI theme
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff4d6, 1.9);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 1024;
    sunLight.shadow.mapSize.height = 1024;
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 30;
    sunLight.shadow.camera.left = -7;
    sunLight.shadow.camera.right = 7;
    sunLight.shadow.camera.top = 7;
    sunLight.shadow.camera.bottom = -7;
    scene.add(sunLight);

    const interiorLight = new THREE.PointLight(0xffb347, 1.4, 5.5, 1.6);
    interiorLight.position.set(-0.3, 1.25, 0.3);
    scene.add(interiorLight);

    // ------------------------------------------------------------------
    // 1. CIRCULAR COMPASS PLATFORM (N, E, S, W)
    // ------------------------------------------------------------------
    const platformGroup = new THREE.Group();
    scene.add(platformGroup);

    const baseDiscMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.85,
      metalness: 0.15,
    });
    const baseDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(5.15, 5.35, 0.22, 64),
      baseDiscMat
    );
    baseDisc.position.y = -0.11;
    baseDisc.receiveShadow = true;
    platformGroup.add(baseDisc);

    const compassRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    });
    const compassRing = new THREE.Mesh(
      new THREE.RingGeometry(4.88, 4.98, 72),
      compassRingMat
    );
    compassRing.rotation.x = -Math.PI / 2;
    compassRing.position.y = 0.01;
    platformGroup.add(compassRing);

    const lawnMat = new THREE.MeshStandardMaterial({
      color: 0x14532d,
      roughness: 0.92,
      metalness: 0.02,
    });
    const lawnDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(4.78, 4.78, 0.04, 64),
      lawnMat
    );
    lawnDisc.position.y = 0.01;
    lawnDisc.receiveShadow = true;
    platformGroup.add(lawnDisc);

    // Subtle North indicator pointer (-Z)
    const northConeMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const northPointer = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.42, 4),
      northConeMat
    );
    northPointer.rotation.x = -Math.PI / 2;
    northPointer.rotation.y = Math.PI / 4;
    northPointer.position.set(0, 0.05, -5.05);
    platformGroup.add(northPointer);

    const cardinalPoints: Array<{ label: string; x: number; z: number; accent?: boolean }> = [
      { label: "N", x: 0, z: -5.68, accent: true },
      { label: "E", x: 5.68, z: 0 },
      { label: "S", x: 0, z: 5.68 },
      { label: "W", x: -5.68, z: 0 },
    ];
    for (const c of cardinalPoints) {
      const sprite = createCardinalSprite(c.label, c.accent);
      sprite.position.set(c.x, 0.25, c.z);
      platformGroup.add(sprite);
    }

    // ------------------------------------------------------------------
    // 2. ISOMETRIC CUTAWAY HOUSE + APPLIANCES + DEYE INVERTER
    // ------------------------------------------------------------------
    const houseGroup = new THREE.Group();
    houseGroup.position.set(-0.65, 0, -0.15);
    scene.add(houseGroup);

    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.78,
    });
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.7,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.3,
    });

    // Foundation slab & cutaway interior floor
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.18, 3.1),
      darkTrimMat
    );
    slab.position.set(0, 0.09, 0);
    slab.receiveShadow = true;
    slab.castShadow = true;
    houseGroup.add(slab);

    const interiorFloor = new THREE.Mesh(
      new THREE.BoxGeometry(3.92, 0.05, 2.86),
      floorMat
    );
    interiorFloor.position.set(0, 0.2, 0);
    interiorFloor.receiveShadow = true;
    houseGroup.add(interiorFloor);

    // Back wall (North -Z) and Left wall (West -X) + partial Right wall (East +X) for cutaway view
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(4.06, 2.15, 0.14),
      wallMat
    );
    backWall.position.set(0, 1.24, -1.43);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    houseGroup.add(backWall);

    const leftWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 2.15, 2.98),
      wallMat
    );
    leftWall.position.set(-1.96, 1.24, 0);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;
    houseGroup.add(leftWall);

    const rightWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 2.15, 2.15),
      wallMat
    );
    rightWall.position.set(1.96, 1.24, -0.4);
    rightWall.castShadow = true;
    rightWall.receiveShadow = true;
    houseGroup.add(rightWall);

    // Interior divider wall
    const dividerWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 1.85, 1.45),
      wallMat
    );
    dividerWall.position.set(-0.15, 1.1, -0.68);
    dividerWall.castShadow = true;
    houseGroup.add(dividerWall);

    // Interior Fridge & Base Appliances
    const fridgeMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.35,
      metalness: 0.45,
    });
    const fridge = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 1.42, 0.56),
      fridgeMat
    );
    fridge.position.set(-1.35, 0.93, -0.95);
    fridge.castShadow = true;
    houseGroup.add(fridge);

    const fridgeLedMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const fridgeLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.05, 0.02),
      fridgeLedMat
    );
    fridgeLed.position.set(-1.35, 1.35, -0.66);
    houseGroup.add(fridgeLed);

    // Kitchen / TV console & glowing warm lamp base appliance
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.55, 0.52),
      darkTrimMat
    );
    counter.position.set(-0.78, 0.49, 0.85);
    counter.castShadow = true;
    houseGroup.add(counter);

    const sofaMat = new THREE.MeshStandardMaterial({
      color: 0x0f766e,
      roughness: 0.8,
    });
    const sofa = new THREE.Mesh(
      new THREE.BoxGeometry(1.45, 0.42, 0.72),
      sofaMat
    );
    sofa.position.set(0.88, 0.42, -0.82);
    sofa.castShadow = true;
    houseGroup.add(sofa);

    const warmBulbMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    const interiorOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 16, 16),
      warmBulbMat
    );
    interiorOrb.position.set(0.25, 1.98, -0.15);
    houseGroup.add(interiorOrb);

    // Cutaway glass front beam edge
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.24,
      roughness: 0.1,
    });
    const frontGlassPanel = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.55, 0.04),
      glassMat
    );
    frontGlassPanel.position.set(-0.98, 0.48, 1.44);
    houseGroup.add(frontGlassPanel);

    // Exterior Wall-Mounted Deye Inverter (mounted on East exterior wall)
    const inverterGroup = new THREE.Group();
    inverterGroup.position.set(2.12, 1.24, 0.08);
    houseGroup.add(inverterGroup);

    const invBodyMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.35,
      metalness: 0.2,
    });
    const invBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.68, 0.46),
      invBodyMat
    );
    invBody.castShadow = true;
    inverterGroup.add(invBody);

    const invStripeMat = new THREE.MeshStandardMaterial({
      color: 0x059669,
      roughness: 0.35,
    });
    const invStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.255, 0.1, 0.44),
      invStripeMat
    );
    invStripe.position.y = 0.22;
    inverterGroup.add(invStripe);

    const invLedMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const invLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.14, 0.22),
      invLedMat
    );
    invLed.position.set(0.12, 0.02, 0);
    inverterGroup.add(invLed);

    // ------------------------------------------------------------------
    // 3. SINGLE-ROOF SLOPE + SIDE-BY-SIDE COLUMNS (DYNAMIC SCALE)
    // ------------------------------------------------------------------
    const roofBaseMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.72,
    });

    const singleRoofPivot = new THREE.Group();
    singleRoofPivot.rotation.order = "YXZ";
    houseGroup.add(singleRoofPivot);

    const cellTexture = createSolarCellTexture();
    const panelFrameMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.75,
      roughness: 0.25,
    });
    const panelCellMat = new THREE.MeshStandardMaterial({
      map: cellTexture,
      roughness: 0.22,
      metalness: 0.55,
    });

    const inverterInWorld = new THREE.Vector3(1.47, 1.38, -0.07);
    const tubeMatDc = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.42,
    });

    let roofDeckAndPanels: THREE.Group | null = null;
    let roofGeos: THREE.BufferGeometry[] = [];
    let shadowOverlayMesh: THREE.Mesh | null = null;
    let shadowOverlayGeo: THREE.BufferGeometry | null = null;
    const shadowTextures: Record<ShadowEdge, THREE.CanvasTexture> = {
      west: createShadowGradientTexture("west"),
      east: createShadowGradientTexture("east"),
      north: createShadowGradientTexture("north"),
      south: createShadowGradientTexture("south"),
    };
    const shadowOverlayMat = new THREE.MeshBasicMaterial({
      map: shadowTextures.west,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    let currentShadowEdge: ShadowEdge = "west";
    let columnTargetsWorld: THREE.Vector3[] = [new THREE.Vector3(-0.65, 2.7, -0.15)];
    let dcCurve: THREE.CatmullRomCurve3 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.4, 2.5, -0.15),
      new THREE.Vector3(1.2, 2.1, -0.1),
      inverterInWorld.clone(),
    ]);
    let dcTubeMesh: THREE.Mesh | null = null;
    let dcTubeGeo: THREE.BufferGeometry | null = null;

    const rebuildSingleRoof = (layout: PanelLayoutPreferences) => {
      if (roofDeckAndPanels) {
        singleRoofPivot.remove(roofDeckAndPanels);
        roofGeos.forEach((g) => g.dispose());
        roofGeos = [];
      }
      if (shadowOverlayMesh) {
        singleRoofPivot.remove(shadowOverlayMesh);
        shadowOverlayGeo?.dispose();
        shadowOverlayMesh = null;
        shadowOverlayGeo = null;
      }
      if (dcTubeMesh) {
        scene.remove(dcTubeMesh);
        dcTubeGeo?.dispose();
        dcTubeMesh = null;
        dcTubeGeo = null;
      }

      const safeLayout = sanitizePanelLayoutPrefs(layout);
      const built = buildSingleRoofAndColumns({
        layout: safeLayout,
        roofBaseMat,
        frameMat: panelFrameMat,
        cellMat: panelCellMat,
      });
      roofDeckAndPanels = built.group;
      roofGeos = built.geometries;
      singleRoofPivot.add(roofDeckAndPanels);

      shadowOverlayGeo = new THREE.PlaneGeometry(
        built.deckW * 0.96,
        built.deckD * 0.94
      );
      shadowOverlayMesh = new THREE.Mesh(shadowOverlayGeo, shadowOverlayMat);
      shadowOverlayMesh.rotation.x = -Math.PI / 2;
      shadowOverlayMesh.position.set(0, 0.145, 0);
      shadowOverlayMesh.visible = false;
      singleRoofPivot.add(shadowOverlayMesh);

      const tiltRad = (Math.min(45, Math.max(0, safeLayout.tiltDeg)) * Math.PI) / 180;
      singleRoofPivot.position.set(
        0,
        2.38 + Math.sin(tiltRad) * (built.deckD * 0.5),
        0
      );
      singleRoofPivot.rotation.set(tiltRad, facingToYawRad(safeLayout.facing), 0);

      houseGroup.updateMatrixWorld(true);
      columnTargetsWorld = built.columnLocalTargets.map((pt) =>
        singleRoofPivot.localToWorld(pt.clone())
      );
      if (columnTargetsWorld.length === 0) {
        columnTargetsWorld = [
          singleRoofPivot.getWorldPosition(new THREE.Vector3()),
        ];
      }

      const roofExitWorld = singleRoofPivot.localToWorld(
        built.dcJunctionLocal.clone()
      );
      dcCurve = new THREE.CatmullRomCurve3([
        roofExitWorld,
        new THREE.Vector3(
          (roofExitWorld.x + inverterInWorld.x) * 0.55 + 0.15,
          (roofExitWorld.y + inverterInWorld.y) * 0.55,
          (roofExitWorld.z + inverterInWorld.z) * 0.5
        ),
        new THREE.Vector3(1.47, 1.78, -0.11),
        inverterInWorld.clone(),
      ]);
      dcTubeGeo = new THREE.TubeGeometry(dcCurve, 28, 0.036, 8, false);
      dcTubeMesh = new THREE.Mesh(dcTubeGeo, tubeMatDc);
      scene.add(dcTubeMesh);
    };

    // ------------------------------------------------------------------
    // 4. 3D KSEB NET METER & UTILITY POLE (Right / East Side)
    // ------------------------------------------------------------------
    const ksebGroup = new THREE.Group();
    ksebGroup.position.set(3.25, 0, 0.55);
    scene.add(ksebGroup);

    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.85,
    });
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.15, 4.15, 16),
      poleMat
    );
    pole.position.set(0.35, 2.08, -0.35);
    pole.castShadow = true;
    ksebGroup.add(pole);

    const crossArm = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 0.08, 0.08),
      darkTrimMat
    );
    crossArm.position.set(0.35, 3.85, -0.35);
    crossArm.castShadow = true;
    ksebGroup.add(crossArm);

    const insulatorMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.3,
    });
    for (const dx of [-0.4, 0, 0.4]) {
      const ins = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.065, 0.14, 12),
        insulatorMat
      );
      ins.position.set(0.35 + dx, 3.94, -0.35);
      ksebGroup.add(ins);
    }

    // KSEB Net Meter Box pedestal / box
    const meterPost = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 1.35, 0.12),
      darkTrimMat
    );
    meterPost.position.set(-0.35, 0.67, 0.32);
    ksebGroup.add(meterPost);

    const meterBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.62, 0.24),
      invBodyMat
    );
    meterBox.position.set(-0.35, 1.25, 0.32);
    meterBox.castShadow = true;
    ksebGroup.add(meterBox);

    const meterScreenMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const meterScreen = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.18, 0.03),
      meterScreenMat
    );
    meterScreen.position.set(-0.35, 1.32, 0.44);
    ksebGroup.add(meterScreen);

    // Build initial single roof & DC tube now that scene items exist
    rebuildSingleRoof(stateRef.current.panelLayout);
    dynamicHandlersRef.current.rebuildSingleRoof = rebuildSingleRoof;

    // ------------------------------------------------------------------
    // 5. SINGLE DYNAMIC SUN-PATH + WEATHER CLOUDS (ZERO EXTRA ARCS)
    // ------------------------------------------------------------------
    const sunOrbMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    const sunOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 24, 24),
      sunOrbMat
    );
    scene.add(sunOrb);

    const sunHaloMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const sunHalo = new THREE.Mesh(
      new THREE.SphereGeometry(0.74, 24, 24),
      sunHaloMat
    );
    scene.add(sunHalo);

    const sunArcMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.72,
    });
    let sunArcMesh: THREE.Mesh | null = null;
    let sunArcGeo: THREE.BufferGeometry | null = null;

    const rebuildSunPath = (
      lat: number,
      lng: number,
      dateStr: string,
      sunriseMinute?: number,
      sunsetMinute?: number,
      plantTimezone?: string | null
    ) => {
      if (sunArcMesh) {
        scene.remove(sunArcMesh);
        sunArcGeo?.dispose();
        sunArcMesh = null;
        sunArcGeo = null;
      }

      const pts = computeSunPathPoints({
        latitude: lat,
        longitude: lng,
        dateStr,
        sunriseMinute,
        sunsetMinute,
        radius: SUN_ARC_RADIUS,
        stepMinutes: 15,
        plantTimezone,
      });

      if (pts.length >= 2) {
        const vecs = pts.map((p) => new THREE.Vector3(p.x, p.y, p.z));
        const curve = new THREE.CatmullRomCurve3(vecs);
        sunArcGeo = new THREE.TubeGeometry(curve, 64, 0.045, 8, false);
        sunArcMesh = new THREE.Mesh(sunArcGeo, sunArcMat);
        scene.add(sunArcMesh);
      }
    };

    rebuildSunPath(
      stateRef.current.latitude,
      stateRef.current.longitude,
      stateRef.current.dateStr,
      stateRef.current.sunriseMinute,
      stateRef.current.sunsetMinute,
      stateRef.current.plantTimezone
    );
    dynamicHandlersRef.current.rebuildSunPath = rebuildSunPath;

    // Subtle weather-synced cloud puffs
    const cloudGroup = new THREE.Group();
    scene.add(cloudGroup);
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0,
      roughness: 0.95,
      depthWrite: false,
    });
    const cloudConfigs = [
      { pos: [-4.2, 6.2, -3.0], scale: 1.0 },
      { pos: [2.8, 6.6, -3.5], scale: 1.15 },
      { pos: [-1.2, 6.9, 2.2], scale: 0.9 },
    ];
    for (const cfg of cloudConfigs) {
      const cluster = new THREE.Group();
      cluster.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
      cluster.scale.setScalar(cfg.scale);
      for (const [dx, dy, dz, r] of [
        [-0.55, 0, 0, 0.45],
        [0, 0.18, 0, 0.58],
        [0.58, -0.02, 0.1, 0.44],
      ]) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 14), cloudMat);
        puff.position.set(dx, dy, dz);
        cluster.add(puff);
      }
      cloudGroup.add(cluster);
    }

    // ------------------------------------------------------------------
    // 6. ANIMATED 3D ENERGY CIRCULATION TUBES & FLOW PULSES
    // ------------------------------------------------------------------
    // Home Load Tube (CT Only): Deye Inverter -> House Interior Appliances
    const homeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.47, 1.1, -0.07),
      new THREE.Vector3(0.85, 0.88, -0.25),
      new THREE.Vector3(-0.25, 0.72, -0.45),
      new THREE.Vector3(-1.45, 0.85, -0.85),
    ]);

    // Green/Amber KSEB Tube: Deye Inverter -> KSEB Net Meter -> Utility Pole
    const ksebCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.62, 1.18, 0.02),
      new THREE.Vector3(2.35, 1.12, 0.55),
      new THREE.Vector3(2.9, 1.25, 0.87),
      new THREE.Vector3(3.6, 2.35, 0.35),
      new THREE.Vector3(3.6, 3.8, 0.2),
    ]);

    const tubeMatHome = new THREE.MeshBasicMaterial({
      color: 0xfb923c,
      transparent: true,
      opacity: 0.42,
    });
    const tubeMatKseb = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.42,
    });

    const homeTubeMesh = new THREE.Mesh(
      new THREE.TubeGeometry(homeCurve, 28, 0.036, 8, false),
      tubeMatHome
    );
    const ksebTubeMesh = new THREE.Mesh(
      new THREE.TubeGeometry(ksebCurve, 34, 0.04, 8, false),
      tubeMatKseb
    );
    scene.add(homeTubeMesh, ksebTubeMesh);

    const pulseGeo = new THREE.SphereGeometry(0.082, 12, 12);
    const makePulses = (count: number, color: number) => {
      const mat = new THREE.MeshBasicMaterial({ color });
      const items: THREE.Mesh[] = [];
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(pulseGeo, mat);
        scene.add(m);
        items.push(m);
      }
      return { items, mat };
    };

    const dcPulses = makePulses(5, 0xf59e0b);
    const homePulses = makePulses(4, 0xfb923c);
    const ksebPulses = makePulses(4, 0x10b981);

    // Floating crisp 3D telemetry badges anchored directly to PV Array, Inverter & Grid Pole
    const pvBadge = createTelemetryBadgeSprite(360, 128);
    pvBadge.sprite.position.set(-1.35, 3.85, 0.1);
    const inverterBadge = createTelemetryBadgeSprite(330, 128);
    inverterBadge.sprite.position.set(1.75, 2.38, -0.55);
    const gridBadge = createTelemetryBadgeSprite(410, 128);
    gridBadge.sprite.position.set(3.85, 4.75, 0.15);
    scene.add(pvBadge.sprite, inverterBadge.sprite, gridBadge.sprite);

    // Yellow Sunbeam pulses (Sun -> Single-Roof Columns)
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.72,
    });
    const sunBeamPulses: THREE.Mesh[] = [];
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(pulseGeo, beamMat);
      scene.add(m);
      sunBeamPulses.push(m);
    }

    // ------------------------------------------------------------------
    // 7. ANIMATION LOOP (Ref-driven, smooth 60 FPS)
    // ------------------------------------------------------------------
    let rafId = 0;
    const startTime = performance.now();

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const elapsed = (performance.now() - startTime) * 0.001;
      const s = stateRef.current;

      // Update Sun 3D position on the single active arc
      const sunPos = solarAnglesToWorldPoint(
        Math.max(1, s.elevationDeg),
        s.azimuthDeg,
        SUN_ARC_RADIUS,
        0.22
      );
      sunOrb.position.set(sunPos.x, sunPos.y, sunPos.z);
      sunHalo.position.copy(sunOrb.position);
      sunOrb.visible = s.isDaylight;
      sunHalo.visible = s.isDaylight;

      const lightDir = sunOrb.position.clone().normalize().multiplyScalar(14);
      sunLight.position.copy(
        s.isDaylight ? lightDir : new THREE.Vector3(-6, 8, 6)
      );

      // Sync weather cloud cover + elevation lighting
      const cloudFrac = Math.min(1, Math.max(0, s.cloudCoverPct / 100));
      const elevBoost = s.isDaylight
        ? Math.max(0.25, Math.sin((Math.max(5, s.elevationDeg) * Math.PI) / 180))
        : 0.14;
      sunLight.intensity = s.isDaylight
        ? (2.1 - cloudFrac * 1.15) * elevBoost
        : 0.28;
      hemiLight.intensity = s.isDaylight
        ? 1.05 - cloudFrac * 0.35
        : 0.45;
      sunHaloMat.opacity = s.isDaylight
        ? Math.max(
            0.08,
            (0.32 - cloudFrac * 0.18) * (0.92 + 0.08 * Math.sin(elapsed * 2))
          )
        : 0;

      cloudMat.opacity = s.isDaylight
        ? Math.min(0.62, Math.max(0, (cloudFrac - 0.12) * 0.72))
        : 0.08;
      cloudGroup.rotation.y = elapsed * 0.015;

      // Directional 3D Roof Shadow Overlay when active time hits shading window or Show Shadow Profile is ON
      if (shadowOverlayMesh) {
        const activeMin = s.activeMinute ?? 720;
        const windows = s.shadowWindows ?? [];
        const matchedWindow =
          windows.find(
            (w) => activeMin >= w.startMinute && activeMin <= w.endMinute
          ) ?? (s.showShadowProfile ? windows[0] : undefined);

        if (matchedWindow && s.isDaylight) {
          if (currentShadowEdge !== matchedWindow.affectedEdge) {
            currentShadowEdge = matchedWindow.affectedEdge;
            shadowOverlayMat.map = shadowTextures[currentShadowEdge];
            shadowOverlayMat.needsUpdate = true;
          }
          shadowOverlayMat.opacity = Math.min(
            0.78,
            Math.max(0.42, matchedWindow.avgLossPct / 100)
          );
          shadowOverlayMesh.visible = true;
        } else if (s.showShadowProfile && s.isDaylight && s.elevationDeg < 35) {
          const sunEdge: ShadowEdge =
            s.azimuthDeg >= 200
              ? "west"
              : s.azimuthDeg <= 160
              ? "east"
              : "south";
          if (currentShadowEdge !== sunEdge) {
            currentShadowEdge = sunEdge;
            shadowOverlayMat.map = shadowTextures[sunEdge];
            shadowOverlayMat.needsUpdate = true;
          }
          shadowOverlayMat.opacity = 0.28;
          shadowOverlayMesh.visible = true;
        } else {
          shadowOverlayMesh.visible = false;
        }
      }

      // Home interior light & optional Orange Home Load flow ONLY when external CT sensor is installed
      const ctEnabled = Boolean(s.hasExternalCt);
      const measuredHomeW = ctEnabled ? Math.max(0, s.homeLoadW ?? 0) : 0;
      const loadActive = ctEnabled && measuredHomeW > 15;
      homeTubeMesh.visible = ctEnabled;
      interiorLight.intensity = ctEnabled
        ? loadActive
          ? Math.min(2.4, 0.7 + measuredHomeW / 1000)
          : 0.25
        : s.isDaylight
        ? 0.45
        : 0.28;
      warmBulbMat.color.setHex(
        ctEnabled ? (loadActive ? 0xfbbf24 : 0x475569) : 0x64748b
      );

      // Inverter & Grid status LEDs (red strictly on over-voltage alert)
      const isOverVolt =
        Boolean(s.isVoltageAlert) ||
        (s.gridVoltageV > 0 && s.gridVoltageV >= s.voltageThresholdV);
      invLedMat.color.setHex(
        isOverVolt ? 0xef4444 : s.inverterAcW >= 25 ? 0x10b981 : 0x64748b
      );

      // Speed modulators proportional to real watts (calm standby at 0 kW / night)
      const dcActive = s.pvDcW > 15;
      const acExporting = s.exportW > 15;
      const acImporting = ctEnabled && s.importW > 15 && !acExporting;

      tubeMatDc.opacity = dcActive ? 0.62 : 0.14;
      tubeMatHome.opacity = loadActive ? 0.56 : 0.14;
      tubeMatKseb.color.setHex(
        isOverVolt ? 0xef4444 : acImporting ? 0xf59e0b : 0x10b981
      );
      tubeMatKseb.opacity = isOverVolt
        ? 0.72
        : acExporting || acImporting
        ? 0.6
        : 0.14;
      meterScreenMat.color.setHex(
        isOverVolt
          ? 0xef4444
          : acExporting
          ? 0x10b981
          : acImporting
          ? 0xf59e0b
          : 0x64748b
      );

      // 1) Yellow Sunbeam Pulses (Sun -> Single Roof Columns)
      const beamActive = s.isDaylight && dcActive;
      const beamSpeed = 0.26 + Math.min(0.45, s.pvDcW / 5500);
      sunBeamPulses.forEach((m, idx) => {
        m.visible = beamActive;
        if (!beamActive) return;
        const t = (elapsed * beamSpeed + idx / sunBeamPulses.length) % 1;
        const target = columnTargetsWorld[idx % columnTargetsWorld.length];
        m.position.lerpVectors(sunOrb.position, target, t);
      });

      // 2) Blue DC Flow Pulses (Single Roof Array -> Deye Inverter)
      const dcSpeed = 0.4 + Math.min(0.65, s.pvDcW / 5500);
      dcPulses.items.forEach((m, idx) => {
        m.visible = dcActive;
        if (!dcActive) return;
        const t = (elapsed * dcSpeed + idx / dcPulses.items.length) % 1;
        m.position.copy(dcCurve.getPointAt(t));
      });

      // 3) Orange Home Load Flow Pulses (Strictly hidden unless External CT is installed)
      const homeSpeed = 0.32 + Math.min(0.55, measuredHomeW / 3000);
      homePulses.items.forEach((m, idx) => {
        m.visible = loadActive;
        if (!loadActive) return;
        const t = (elapsed * homeSpeed + idx / homePulses.items.length) % 1;
        m.position.copy(homeCurve.getPointAt(t));
      });

      // 4) Green Export / Amber Import Flow Pulses (Inverter <-> KSEB Net Meter & Pole)
      const ksebActive = acExporting || acImporting;
      const ksebW = acExporting ? s.exportW : s.importW;
      const ksebSpeed = 0.35 + Math.min(0.65, ksebW / 5000);
      ksebPulses.mat.color.setHex(
        isOverVolt ? 0xef4444 : acImporting ? 0xf59e0b : 0x10b981
      );
      ksebPulses.items.forEach((m, idx) => {
        m.visible = ksebActive;
        if (!ksebActive) return;
        const rawT = (elapsed * ksebSpeed + idx / ksebPulses.items.length) % 1;
        const t = acImporting ? 1 - rawT : rawT;
        m.position.copy(ksebCurve.getPointAt(t));
      });

      // 5) Update anchored floating 3D voltage & flow badges (only redraws on value change)
      const pvKwStr = `${(Math.max(0, s.pvDcW) / 1000).toFixed(2)} kW`;
      const pvVStr = (s.pvVoltageV ?? 0).toFixed(1);
      const pvAStr = (s.pvCurrentA ?? 0).toFixed(2);
      pvBadge.update(
        "PV ARRAY · DC",
        pvKwStr,
        `${pvVStr}V · ${pvAStr}A`,
        dcActive ? "amber" : "slate"
      );

      const invKwStr = `${(Math.max(0, s.inverterAcW) / 1000).toFixed(2)} kW`;
      const effVal = s.efficiencyPct ?? 0;
      const invSub =
        effVal > 0
          ? `${effVal.toFixed(1)}% eff · ${isOverVolt ? "TRIP ALERT" : "ON-GRID"}`
          : isOverVolt
          ? "OVER-VOLTAGE"
          : "Standby";
      inverterBadge.update(
        "INVERTER · AC",
        invKwStr,
        invSub,
        isOverVolt ? "red" : s.inverterAcW >= 25 ? "emerald" : "slate"
      );

      const gridV = Number.isFinite(s.gridVoltageV) ? s.gridVoltageV : 0;
      const limitV = Number.isFinite(s.voltageThresholdV) ? s.voltageThresholdV : 264;
      const acA = Number.isFinite(s.acCurrentA ?? 0) ? (s.acCurrentA ?? 0) : 0;
      const gridTitle = isOverVolt
        ? "GRID · ALERT"
        : s.gridStatusLabel
        ? `GRID · ${s.gridStatusLabel.toUpperCase().slice(0, 14)}`
        : acExporting
        ? "GRID · EXPORT"
        : acImporting
        ? "GRID · IMPORT"
        : "GRID · STANDBY";
      const gridPrimary = gridV > 0 ? `${gridV.toFixed(1)}V / ${limitV.toFixed(0)}V` : `-- / ${limitV.toFixed(0)}V`;
      const headroom = gridV > 0 ? limitV - gridV : null;
      const gridSecondary = isOverVolt
        ? `${acA.toFixed(2)}A · +${Math.abs(headroom ?? 0).toFixed(1)}V OVER`
        : headroom !== null
        ? `${acA.toFixed(2)}A · ${headroom.toFixed(1)}V safe`
        : `${acA.toFixed(2)}A · limit ${limitV.toFixed(1)}V`;
      gridBadge.update(
        gridTitle,
        gridPrimary,
        gridSecondary,
        isOverVolt ? "red" : acExporting ? "emerald" : acImporting ? "amber" : "slate"
      );

      controls.update();
      renderer.render(scene, camera);
    };

    animate();

    // Responsive ResizeObserver
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(260, entry.contentRect.width);
        const h = Math.max(250, entry.contentRect.height);
        renderer.setSize(w, h);
        updateCameraDistance(w, h);
      }
    });
    resizeObserver.observe(container);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", handleContextLost);
      controls.dispose();
      pulseGeo.dispose();
      dcPulses.mat.dispose();
      homePulses.mat.dispose();
      ksebPulses.mat.dispose();
      beamMat.dispose();
      sunArcMat.dispose();
      tubeMatDc.dispose();
      pvBadge.dispose();
      inverterBadge.dispose();
      gridBadge.dispose();
      shadowOverlayMat.dispose();
      Object.values(shadowTextures).forEach((tex) => tex.dispose());
      disposeObjectSubtree(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      dynamicHandlersRef.current = {};
    };
  }, []);

  // Dynamically update ONLY the single active Sun-Path arc when date, sunrise/sunset, GPS, or timezone changes
  useEffect(() => {
    dynamicHandlersRef.current.rebuildSunPath?.(
      props.latitude,
      props.longitude,
      props.dateStr,
      props.sunriseMinute,
      props.sunsetMinute,
      props.plantTimezone
    );
  }, [
    props.latitude,
    props.longitude,
    props.dateStr,
    props.sunriseMinute,
    props.sunsetMinute,
    props.plantTimezone,
  ]);

  // Dynamically update single-roof column-by-column grid, facing direction, and tilt
  const layoutKey = `${props.panelLayout.columnsCount}:${props.panelLayout.rowsPerColumn.join(
    ","
  )}:${props.panelLayout.facing}:${props.panelLayout.tiltDeg}`;
  useEffect(() => {
    dynamicHandlersRef.current.rebuildSingleRoof?.(stateRef.current.panelLayout);
  }, [layoutKey]);

  return (
    <div
      ref={mountRef}
      className="w-full h-full touch-none select-none cursor-grab active:cursor-grabbing [mask-image:radial-gradient(ellipse_92%_90%_at_50%_52%,#000_64%,transparent_100%)] [-webkit-mask-image:radial-gradient(ellipse_92%_90%_at_50%_52%,#000_64%,transparent_100%)]"
      aria-label="Interactive 3D Solar Energy Circulation Canvas"
    />
  );
}
