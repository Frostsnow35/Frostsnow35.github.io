import * as THREE from 'three';

type Resources = {
  geo: <T extends THREE.BufferGeometry>(geometry: T) => T;
  mat: <T extends THREE.Material>(material: T) => T;
};

type Point = readonly [number, number];
type PaletteEntry = {
  material: THREE.MeshStandardMaterial;
  afternoon: THREE.Color;
  evening: THREE.Color;
  night: THREE.Color;
  glow: number;
};
type Batch = { positions: number[]; normals: number[] };
type ColoredBatch = Batch & { colors: number[] };
type BuildingKind = 'house' | 'flat' | 'shop' | 'storehouse' | 'yasudaya' | 'station';
type FoothillLot = {
  x: number; z: number; angle: number; width: number; depth: number;
  kind: 'house' | 'flat' | 'shop' | 'station'; floors: 1 | 2;
};
type District = {
  from: number;
  to: number;
  blocks: number;
  layers: number;
  character: 'village' | 'port' | 'inn' | 'distant';
};

const SEA = -7.2;
const WATERLINE_DEPTH = 9.7 * Math.log1p((SEA + 3.8) / 9.9);
const MITO_U = -80;
const NAGAHAMA_U = 45;
export const OBSERVATORY_SCALE = .48;
const SUMMIT_RADIUS = 23.7 * OBSERVATORY_SCALE;
const SCHOOL_X = 65;
const SCHOOL_Z = -125;
const SCHOOL_SCALE = .48;
const SCHOOL_GROUND_Y = 16.685;
const SCHOOL_BOUNDS = { minX: 49.16, maxX: 80.84, minZ: -143.72, maxZ: -113 };
const SCHOOL_SUPPORT_LOCAL = [
  [-25.4, 25.4, -32.7, -29],
  [-30, 30, -29, 6.9],
  [-17, 17, 6.9, 23.7],
] as const;
const schoolSupport = SCHOOL_SUPPORT_LOCAL.map(([minX, maxX, minZ, maxZ]) =>
  [minX * SCHOOL_SCALE, maxX * SCHOOL_SCALE, minZ * SCHOOL_SCALE, maxZ * SCHOOL_SCALE] as const);
const SCHOOL_GRID_MARGIN = 4.5;
const SCHOOL_FEATHER = { negativeX: 8, positiveX: 14, negativeZ: 10, positiveZ: 16 };
const schoolInfluence = {
  minX: schoolSupport[1]![0] - SCHOOL_GRID_MARGIN - SCHOOL_FEATHER.negativeX,
  maxX: schoolSupport[1]![1] + SCHOOL_GRID_MARGIN + SCHOOL_FEATHER.positiveX,
  minZ: schoolSupport[0]![2] - SCHOOL_GRID_MARGIN - SCHOOL_FEATHER.negativeZ,
  maxZ: schoolSupport[2]![3] + SCHOOL_GRID_MARGIN + SCHOOL_FEATHER.positiveZ,
};
const MAX_HOUSING_GROUND = 3.8;
const MAX_HOUSING_RELIEF = 1.02;
const FLOOR_HEIGHT = 1.97;
const SHORE_ROAD_DEPTH = 4.25;
const clamp01 = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;
const beachWeight = (u: number) => 1 - smooth(Math.abs(u - MITO_U), 3, 17);

// 以平行和垂直于海湾的轴取样，一条向两侧开放的岸线定义陆地。
const axisLength = Math.hypot(.86, .51);
const ux = .86 / axisLength, uz = -.51 / axisLength;
const nx = uz, nz = -ux;
const along = (x: number, z: number) => x * ux + z * uz;
const inward = (x: number, z: number) => x * nx + z * nz;
const coastControl: Point[] = [
  [-2840, 40], [-1820, 115], [-1050, 68], [-680, 97], [-410, 62], [-250, 88],
  [-140, 47], [-85, 45], [-35, 47], [8, 43], [34, 27], [43, -8], [57, -37],
  [81, -58], [112, -80], [128, -125], [118, -160], [111, -190], [135, -226],
  [159, -267], [198, -315], [225, -355], [245, -450], [329, -565], [505, -884],
  [675, -1280], [906, -1860], [1310, -2930],
];
const coastKnots = coastControl.map(([x, z]) => [along(x, z), inward(x, z)] as const);

function interval(values: readonly number[], value: number) {
  let lo = 0, hi = values.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! > value) hi = mid;
    else lo = mid;
  }
  return lo;
}

const coastUs = coastKnots.map(knot => knot[0]);
const shoreSecants = coastKnots.slice(1).map(([u, n], i) => (n - coastKnots[i]![1]) / (u - coastUs[i]!));
const shoreTangents = coastKnots.map((_, i) => {
  const a = shoreSecants[Math.max(0, i - 1)]!, b = shoreSecants[Math.min(i, shoreSecants.length - 1)]!;
  return a * b > 0 ? 2 * a * b / (a + b) : 0;
});

function shoreAt(u: number) {
  const i = interval(coastUs, u);
  const [u0, n0] = coastKnots[i]!, [u1, n1] = coastKnots[i + 1]!;
  const width = u1 - u0, t = (u - u0) / width, t2 = t * t;
  return lerp(n0, n1, t2 * (3 - 2 * t))
    + width * (shoreTangents[i]! * t * (1 - t) ** 2 - shoreTangents[i + 1]! * t2 * (1 - t));
}

function coastFrame(u: number, depth: number) {
  const n = shoreAt(u) + depth;
  const derivative = shoreAt(u + .35) - shoreAt(u - .35);
  const tx = ux + nx * derivative / .7, tz = uz + nz * derivative / .7;
  return { center: new THREE.Vector3(ux * u + nx * n, 0, uz * u + nz * n), angle: Math.atan2(-tz, tx), stretch: Math.hypot(tx, tz) };
}

function vegetation(u: number, depth: number) {
  return .49 * Math.sin(u * .037 + depth * .051 + .9 * Math.sin(depth * .018))
    + .3 * Math.cos(u * .079 - depth * .067 + .8 * Math.sin(u * .034))
    + .15 * Math.sin(u * .17 - depth * .151) + .06 * Math.cos(u * .32 + depth * .24);
}

function terrainHeight(u: number, depth: number, x: number, z: number) {
  if (depth < 0) {
    const seabed = -3.8 + 9.9 * (Math.exp(depth / 9.7) - 1);
    return lerp(seabed, -3.8 + depth * .27, beachWeight(u));
  }
  const shelf = -3.8 + 2.05 * (1 - Math.exp(-depth / 3.5)) + .019 * depth;
  const villageValley = 4.1 * Math.sin(u * .028 + .6) + 2.8 * Math.sin(u * .009 - .7);
  const foothillStart = 29 + villageValley;
  const foothillLine = 89 + 19 * Math.sin(u * .012) + 10 * Math.sin(u * .033 + 1);
  const mountainLine = 225 + 39 * Math.sin(u * .0068 - .75) + 22 * Math.sin(u * .021 + .4);
  const footHeight = 21 + 7 * Math.cos(u * .019 - 1.1) + 5 * Math.sin(u * .041 + .9);
  const ridgeHeight = 48 + 14 * Math.sin(u * .009 - .7) + 11 * Math.cos(u * .023 + 1.2);
  const ridge = (center: number, spread: number) => Math.exp(-(((depth - center) / spread) ** 2));
  const drainage = Math.sin(u * .026 + depth * .006 + .45 * Math.sin(u * .008));
  const valley = 1 - .36 * Math.exp(-((drainage / .29) ** 2));
  const slopeGrowth = smooth(depth, foothillStart - 2, foothillStart + 76);
  const foothills = footHeight * ridge(foothillLine, 63) * valley;
  const firstRidge = ridgeHeight * ridge(mountainLine, 105) * (.8 + .2 * valley);
  const interior = smooth(depth, 245, 440) * (53 + 19 * Math.sin(u * .006 + depth * .008) + 13 * Math.cos(u * .016 - depth * .010));
  const gullies = (3.8 * Math.sin(u * .051 + depth * .039 + .7 * Math.sin(u * .03))
    + 2.1 * Math.cos(u * .092 - depth * .061) + 1.65 * vegetation(u, depth)) * smooth(depth, 39, 95);
  const spurs = (1.25 * Math.sin(u * .141 + depth * .071) + .8 * Math.cos(u * .21 - depth * .10))
    * smooth(depth, 41, 82) * (1 - smooth(depth, 290, 480));
  let y = shelf - .018 * Math.max(0, depth - 36) + slopeGrowth * (foothills + firstRidge + gullies) + interior + spurs;
  y += .28 * Math.sin(u * .169 + depth * .19) * smooth(depth, 0, 10);

  // 小型观测台落在前山脊的海侧肩部，后方山脊沿不规则方向接回大陆。
  const fromSummitZ = z - 7;
  const summitRadius = Math.hypot(x, fromSummitZ);
  const inlandSummit = inward(x, fromSummitZ);
  const peakBlend = 1 - smooth(summitRadius, SUMMIT_RADIUS + .65, 37 + 14 * smooth(inlandSummit, -10, 25));
  const shoulderSpine = 23.5 + 1.2 * Math.sin(x * .08 - z * .045) + .8 * smooth(inlandSummit, -2, 28);
  y = lerp(y, lerp(24, shoulderSpine, smooth(summitRadius, SUMMIT_RADIUS + .65, 22)), peakBlend);

  const sx = x - SCHOOL_X, sz = z - SCHOOL_Z;
  if (sx <= schoolInfluence.minX || sx >= schoolInfluence.maxX ||
      sz <= schoolInfluence.minZ || sz >= schoolInfluence.maxZ) return y;

  // 将三段承接面连成一体，并给覆盖校舍边缘的网格三角形预留余量。
  let naturalWeight = 1;
  for (const [minX, maxX, minZ, maxZ] of schoolSupport) {
    const dx = Math.max(0, minX - SCHOOL_GRID_MARGIN - sx) / SCHOOL_FEATHER.negativeX
      + Math.max(0, sx - maxX - SCHOOL_GRID_MARGIN) / SCHOOL_FEATHER.positiveX;
    const dz = Math.max(0, minZ - SCHOOL_GRID_MARGIN - sz) / SCHOOL_FEATHER.negativeZ
      + Math.max(0, sz - maxZ - SCHOOL_GRID_MARGIN) / SCHOOL_FEATHER.positiveZ;
    naturalWeight *= smooth(Math.hypot(dx, dz), 0, 1);
  }
  const schoolHeight = SCHOOL_GROUND_Y + .065 * Math.sin(sx * .11 - sz * .09) + .05 * Math.cos(sz * .19 + sx * .04);
  return lerp(schoolHeight, y, naturalWeight);
}

function sampleRange(start: number, end: number, step: number) {
  const count = Math.ceil((end - start) / step);
  return Array.from({ length: count }, (_, i) => lerp(start, end, i / count));
}

export function createCoastalTown(
  scene: THREE.Scene,
  resources: Resources,
): {
  group: THREE.Group;
  occluders: THREE.Mesh[];
  shoreSamples: readonly { x: number; z: number }[];
  update: (daylight: number, sunset: number) => void;
  updateEnvironment: (time: number) => void;
  inn: { group: THREE.Group; origin: THREE.Vector3; angle: number; base: number; exteriorPosition: THREE.Vector3; exteriorFocus: THREE.Vector3 };
} {
  const group = new THREE.Group();
  group.name = 'coastal-town';
  const occluders: THREE.Mesh[] = [];
  const palette: PaletteEntry[] = [];
  const batches = new Map<THREE.MeshStandardMaterial, Batch>();
  let seed = 1847;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const material = (afternoon: string, evening: string, night = '#132c42', glow = 0) => {
    const result = resources.mat(new THREE.MeshStandardMaterial({
      color: afternoon,
      roughness: .94,
      flatShading: true,
      emissive: glow ? '#ffc585' : '#000000',
      emissiveIntensity: glow * .12,
    }));
    palette.push({ material: result, afternoon: new THREE.Color(afternoon), evening: new THREE.Color(evening), night: new THREE.Color(night), glow });
    return result;
  };
  // 绘景固定在世界坐标，细节按屏幕导数退去，避免远山的纹理游动与闪烁。
  function paintedSurface(paint: THREE.MeshStandardMaterial, surface: 'land' | 'wall' | 'roof') {
    paint.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
        varying vec3 vPaintWorld;
        varying vec3 vPaintNormal;
      `).replace('#include <begin_vertex>', `#include <begin_vertex>
        vPaintWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vPaintNormal = normalize(mat3(modelMatrix) * objectNormal);
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vPaintWorld;
        varying vec3 vPaintNormal;
        float paintHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float paintNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 t = f * f * (3.0 - 2.0 * f);
          return mix(mix(paintHash(i), paintHash(i + vec2(1.0, 0.0)), t.x),
            mix(paintHash(i + vec2(0.0, 1.0)), paintHash(i + vec2(1.0)), t.x), t.y);
        }
      `).replace('#include <color_fragment>', `#include <color_fragment>
        vec2 p = vPaintWorld.xz;
        float wash = paintNoise(p * 0.043);
        float brush = paintNoise(p * 0.22 + wash * 1.7);
        float brushFade = 1.0 - smoothstep(0.30, 1.25, length(fwidth(p * 0.22)));
        ${surface === 'land' ? `
          vec3 slopeNormal = normalize(vPaintNormal);
          float slope = 1.0 - abs(slopeNormal.y);
          float altitude = vPaintWorld.y;
          float forest = smoothstep(-0.8, 7.0, altitude);
          float detailFade = 1.0 - smoothstep(0.27, 1.4, length(fwidth(p * 0.72)));
          float canopy = paintNoise(p * 0.72 + vec2(brush * 1.4, wash));
          float crown = smoothstep(0.24, 0.78, canopy);
          float crownShade = (crown - 0.49) * detailFade;
          float mass = paintNoise(p * 0.085 + vec2(wash, brush));
          vec3 forestTint = mix(vec3(0.66, 0.83, 0.73), vec3(0.86, 0.96, 0.77), mass);
          forestTint *= 0.96 + 0.23 * crownShade + 0.08 * (brush - 0.5) * brushFade;
          vec2 grove = (p - vec2(34.0, -103.0)) * vec2(0.038, 0.035);
          float orchardPatch = max(1.0 - smoothstep(0.56, 1.03, length(grove)),
            smoothstep(0.57, 0.74, paintNoise(p * 0.028 + 11.7)) * 0.68)
            * smoothstep(1.8, 6.0, altitude) * (1.0 - smoothstep(24.0, 36.0, altitude))
            * (1.0 - smoothstep(0.25, 0.55, slope));
          float contour = altitude * 0.62 + dot(p, vec2(0.082, 0.051)) + wash * 0.77;
          float rowAA = max(fwidth(contour), 0.033);
          float row = 1.0 - smoothstep(0.18, 0.18 + rowAA, abs(fract(contour) - 0.5));
          row = mix(row, 0.36, smoothstep(0.25, 0.85, rowAA));
          float brokenRows = mix(0.25, 1.0, smoothstep(0.30, 0.70, paintNoise(p * 0.19 + wash * 1.4)));
          forestTint = mix(forestTint, mix(vec3(1.02, 1.045, 0.83), vec3(0.79, 0.91, 0.74), row), orchardPatch * brokenRows * 0.62);
          float strata = paintNoise(vec2(dot(p, vec2(0.06, 0.025)), altitude * 0.21));
          float rock = smoothstep(0.27, 0.55, slope) * smoothstep(0.42, 0.68, brush * 0.4 + wash * 0.6);
          vec3 rockTint = vec3(0.97, 0.95, 0.86) * (0.91 + strata * 0.13);
          forestTint = mix(forestTint, rockTint, rock * 0.67);
          float sheltered = 0.96 + 0.055 * dot(slopeNormal.xz, normalize(vec2(-0.6, 0.8)));
          diffuseColor.rgb *= mix(vec3(1.0 + (brush - 0.5) * 0.045), forestTint * sheltered, forest);
        ` : surface === 'roof' ? `
          float courses = vPaintWorld.y * 10.5 + dot(p, vec2(0.055, 0.037));
          float tileAA = max(fwidth(courses), 0.045);
          float seam = 1.0 - smoothstep(0.07, 0.07 + tileAA, abs(fract(courses) - 0.5));
          float tileFade = 1.0 - smoothstep(0.18, 0.70, tileAA);
          diffuseColor.rgb *= 0.975 + (wash - 0.5) * 0.09 + (brush - 0.5) * 0.035 * brushFade - seam * tileFade * 0.075;
        ` : `
          float grainFade = 1.0 - smoothstep(0.4, 1.6, length(fwidth(p * 0.22)));
          float lowerWash = 0.975 + 0.025 * sin(vPaintWorld.y * 1.6 + wash);
          diffuseColor.rgb *= lowerWash + (wash - 0.5) * 0.055 + (brush - 0.5) * 0.025 * grainFade;
        `}
      `);
    };
    paint.customProgramCacheKey = () => `coastal-painted-${surface}-v2`;
  }
  const landPaint = material('#819573', '#999280', '#173443');
  landPaint.flatShading = false;
  landPaint.vertexColors = true;
  paintedSurface(landPaint, 'land');
  const stone = material('#a9a799', '#ba9f93', '#20394d');
  const stoneTop = material('#c5bfb0', '#cbb2a1', '#233e51');
  const revetment = material('#858d83', '#9b8d83', '#1b3448');
  const road = material('#92958b', '#a79895', '#1c3347');
  road.side = THREE.DoubleSide;
  const lane = material('#aaab9a', '#b4a390', '#20384a');
  lane.side = THREE.DoubleSide;
  const marking = material('#e5ddc8', '#e6c4aa', '#29465a');
  const walls = [
    material('#ece6d7', '#f0d7c9', '#263d51'),
    material('#dcd7ca', '#e0c9bf', '#21394c'),
    material('#d4bba2', '#dab7a6', '#24384b'),
    material('#c8ccc5', '#c9c3b9', '#20394b'),
  ];
  const tile = material('#576c72', '#747583', '#132b40');
  const blueTile = material('#657984', '#80808f', '#172e45');
  const greyTile = material('#6c716b', '#807675', '#152b3e');
  const brownTile = material('#936f59', '#a27c70', '#222f42');
  const roofEdge = material('#4c5756', '#68636c', '#11283b');
  const wood = material('#78604d', '#856557', '#183044');
  const frames = material('#d7d1be', '#dfbdab', '#263d50');
  const glass = material('#6d8589', '#92959d', '#173950');
  const canvas = material('#a6b5ad', '#b6aaa0', '#213a4e');
  const boatBlue = material('#548c9b', '#8497a8', '#16374d');
  const boatRed = material('#bf7d63', '#ce9388', '#25374b');
  const light = material('#ffe6ae', '#ffd6a5', '#82694f', .48);
  const sand = material('#c7bea2', '#ceb59d', '#263c4b');
  const innTile = material('#555e61', '#6c6870', '#162c3b');
  const innTimber = material('#393731', '#57483f', '#142638');
  const innCurtain = material('#eee8d8', '#e9d8cb', '#263a49');
  const innSign = material('#344b3a', '#5a4b3d', '#263b38');
  const innGold = material('#d1b970', '#dfbd83', '#4f4938');
  const innRed = material('#a65343', '#c17668', '#4b3540');
  const innFoliage = material('#55724e', '#7f805f', '#1e3540');
  for (const paint of [...walls, stone, stoneTop, revetment, wood, sand, innTimber, innCurtain, innSign, innGold, innRed, innFoliage]) paintedSurface(paint, 'wall');
  for (const paint of [tile, blueTile, greyTile, brownTile, innTile]) paintedSurface(paint, 'roof');

  const cube = resources.geo(new THREE.BoxGeometry(1, 1, 1));
  const cylinder = resources.geo(new THREE.CylinderGeometry(1, 1, 1, 7));
  const crown = resources.geo(new THREE.IcosahedronGeometry(1, 0));
  const transform = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const scaling = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const vertex = new THREE.Vector3();

  let mobileBatch: ColoredBatch | undefined;
  let innCapture: Map<THREE.MeshStandardMaterial, Batch> | undefined;
  function append(geometry: THREE.BufferGeometry, paint: THREE.MeshStandardMaterial, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, angle = 0) {
    const destination=innCapture??batches;
    let batch=mobileBatch??destination.get(paint);
    if(!batch){batch={positions:[],normals:[]};destination.set(paint,batch);}
    position.set(x, y, z);
    scaling.set(sx, sy, sz);
    quaternion.setFromEuler(euler.set(0, angle, 0));
    transform.compose(position, quaternion, scaling);
    normalMatrix.getNormalMatrix(transform);
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const indices = geometry.getIndex();
    const count = indices ? indices.count : positions.count;
    for (let i = 0; i < count; i++) {
      const index = indices ? indices.getX(i) : i;
      vertex.fromBufferAttribute(positions, index).applyMatrix4(transform);
      normal.fromBufferAttribute(normals, index).applyMatrix3(normalMatrix).normalize();
      if (innCapture && !mobileBatch) {
        const dx = vertex.x - innFrame.center.x, dz = vertex.z - innFrame.center.z;
        const nx = normal.x, nz = normal.z;
        vertex.set(dx * Math.cos(innFrame.angle) - dz * Math.sin(innFrame.angle), vertex.y - innBase,
          dx * Math.sin(innFrame.angle) + dz * Math.cos(innFrame.angle));
        normal.set(nx * Math.cos(innFrame.angle) - nz * Math.sin(innFrame.angle), normal.y,
          nx * Math.sin(innFrame.angle) + nz * Math.cos(innFrame.angle));
      }
      batch.positions.push(vertex.x, vertex.y, vertex.z);
      batch.normals.push(normal.x, normal.y, normal.z);
      if (mobileBatch) mobileBatch.colors.push(paint.color.r, paint.color.g, paint.color.b);
    }
  }

  const box = (paint: THREE.MeshStandardMaterial, x: number, y: number, z: number, width: number, height: number, depth: number, angle = 0) => {
    append(cube, paint, x, y, z, width, height, depth, angle);
  };

  function geometryFromTriangles(values: number[]) {
    const geometry = resources.geo(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(values, 3));
    geometry.computeVertexNormals();
    return geometry;
  }

  const columns = [
    ...sampleRange(coastUs[0]!, -660, 62), ...sampleRange(-660, -275, 8.8),
    ...sampleRange(-275, -58, 4.05), ...sampleRange(-58, 173, 1.9), ...sampleRange(173, 430, 4.05),
    ...sampleRange(430, 680, 8.8), ...sampleRange(680, coastUs.at(-1)!, 62), coastUs.at(-1)!,
  ];
  const depths = [
    ...sampleRange(-38, -6, 4), ...sampleRange(-6, 46, 1.55), ...sampleRange(46, 170, 2.7),
    ...sampleRange(170, 355, 5), ...sampleRange(355, 665, 13), ...sampleRange(665, 2640, 35), 2640,
  ];
  const shoreOffsets = columns.map(shoreAt);
  const rowSize = columns.length;
  const pointCount = rowSize * depths.length;
  const positions = new Float32Array(pointCount * 3);
  const colors = new Float32Array(pointCount * 3);
  const indices = new Uint32Array((rowSize - 1) * (depths.length - 1) * 6);
  let indexOffset = 0;
  for (let row = 0; row < depths.length; row++) {
    for (let col = 0; col < rowSize; col++) {
      const depth = depths[row]!, u = columns[col]!, n = shoreOffsets[col]! + depth;
      const x = ux * u + nx * n, z = uz * u + nz * n;
      const i = row * rowSize + col;
      positions.set([x, terrainHeight(u, depth, x, z), z], i * 3);
      if (row < depths.length - 1 && col < rowSize - 1) {
        indices.set([i, i + 1, i + rowSize, i + 1, i + 1 + rowSize, i + rowSize], indexOffset);
        indexOffset += 6;
      }
    }
  }
  const terrain = resources.geo(new THREE.BufferGeometry());
  terrain.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrain.setIndex(new THREE.BufferAttribute(indices, 1));
  terrain.computeVertexNormals();
  const terrainNormals = terrain.getAttribute('normal');
  for (let i = 0; i < pointCount; i++) {
    const depth = depths[Math.floor(i / rowSize)]!, u = columns[i % rowSize]!;
    const grain = vegetation(u, depth);
    const lowland = 1 - smooth(depth, 10, 35);
    const shore = 1 - smooth(depth, -5, 3.5);
    const exposed = smooth(1 - terrainNormals.getY(i), .065, .41) * (.51 + .49 * grain);
    const shade = .86 + grain * (.145 - .08 * lowland);
    colors.set([
      shade + .065 * lowland + .18 * exposed - .09 * shore,
      shade + .008 * lowland + .01 * exposed - .16 * shore,
      shade + .008 * lowland - .08 * exposed - .13 * shore,
    ], i * 3);
  }
  terrain.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrain.computeBoundingSphere();
  const mainland = new THREE.Mesh(terrain, landPaint);
  // 标签遮挡只检查射线段可能经过的网格，并在检查完后恢复完整索引范围。
  mainland.raycast = function (raycaster, hits) {
    const end = raycaster.ray.at(raycaster.far, new THREE.Vector3());
    if (!Number.isFinite(end.x + end.z) || !this.matrixWorld.equals(identityMatrix)) {
      THREE.Mesh.prototype.raycast.call(this, raycaster, hits);
      return;
    }
    const origin = raycaster.ray.origin;
    const u0 = along(origin.x, origin.z), u1 = along(end.x, end.z);
    const n0 = inward(origin.x, origin.z), n1 = inward(end.x, end.z);
    const firstCol = interval(columns, Math.min(u0, u1));
    const lastCol = interval(columns, Math.max(u0, u1));
    let minShore = Infinity, maxShore = -Infinity;
    for (let col = firstCol; col <= lastCol + 1; col++) {
      minShore = Math.min(minShore, shoreOffsets[col]!);
      maxShore = Math.max(maxShore, shoreOffsets[col]!);
    }
    const firstRow = interval(depths, Math.min(n0, n1) - maxShore);
    const lastRow = interval(depths, Math.max(n0, n1) - minShore);
    const { start, count } = terrain.drawRange;
    try {
      for (let row = firstRow; row <= lastRow; row++) {
        terrain.setDrawRange((row * (rowSize - 1) + firstCol) * 6, (lastCol - firstCol + 1) * 6);
        THREE.Mesh.prototype.raycast.call(this, raycaster, hits);
      }
    } finally {
      terrain.setDrawRange(start, count);
    }
  };
  const identityMatrix = new THREE.Matrix4();
  mainland.name = 'continuous-mainland';
  mainland.receiveShadow = true;
  mainland.visible = false;
  group.add(mainland);
  occluders.push(mainland);

  // 分块复用完整地形的顶点与法线，只复制覆盖范围内的索引。
  const tileWidth = 48, tileDepth = 32;
  const terrainPositions = terrain.getAttribute('position');
  const terrainColors = terrain.getAttribute('color');
  const tilePoint = new THREE.Vector3();
  for (let row = 0; row < depths.length - 1; row += tileDepth) {
    const endRow = Math.min(row + tileDepth, depths.length - 1);
    for (let col = 0; col < rowSize - 1; col += tileWidth) {
      const endCol = Math.min(col + tileWidth, rowSize - 1);
      const rowIndexCount = (endCol - col) * 6;
      const tileIndices = new Uint32Array((endRow - row) * rowIndexCount);
      for (let r = row; r < endRow; r++) {
        const offset = (r * (rowSize - 1) + col) * 6;
        tileIndices.set(indices.subarray(offset, offset + rowIndexCount), (r - row) * rowIndexCount);
      }

      // 边界上最后一行和最后一列也被本块三角形引用。
      const box = new THREE.Box3();
      for (let r = row; r <= endRow; r++) {
        for (let c = col; c <= endCol; c++) {
          box.expandByPoint(tilePoint.fromBufferAttribute(terrainPositions, r * rowSize + c));
        }
      }
      const center = box.getCenter(new THREE.Vector3());
      let radiusSquared = 0;
      for (let r = row; r <= endRow; r++) {
        for (let c = col; c <= endCol; c++) {
          tilePoint.fromBufferAttribute(terrainPositions, r * rowSize + c);
          radiusSquared = Math.max(radiusSquared, center.distanceToSquared(tilePoint));
        }
      }

      const geometry = resources.geo(new THREE.BufferGeometry());
      geometry.setAttribute('position', terrainPositions);
      geometry.setAttribute('normal', terrainNormals);
      geometry.setAttribute('color', terrainColors);
      geometry.setIndex(new THREE.BufferAttribute(tileIndices, 1));
      geometry.boundingBox = box;
      geometry.boundingSphere = new THREE.Sphere(center, Math.sqrt(radiusSquared));
      const tile = new THREE.Mesh(geometry, landPaint);
      tile.name = `mainland-tile-${row / tileDepth}-${col / tileWidth}`;
      tile.receiveShadow = true;
      group.add(tile);
    }
  }

  // 沿网格三角形插值，建筑与街面采样实际可见的地表。
  function ground(x: number, z: number) {
    const u = along(x, z), n = inward(x, z);
    const col = interval(columns, u);
    const s = (u - columns[col]!) / (columns[col + 1]! - columns[col]!);
    const depth = n - lerp(shoreOffsets[col]!, shoreOffsets[col + 1]!, s);
    const row = interval(depths, depth);
    const t = (depth - depths[row]!) / (depths[row + 1]! - depths[row]!);
    const a = (row * rowSize + col) * 3 + 1;
    const b = a + 3, c = a + rowSize * 3, d = c + 3;
    return s + t <= 1
      ? positions[a]! * (1 - s - t) + positions[b]! * s + positions[c]! * t
      : positions[d]! * (s + t - 1) + positions[b]! * (1 - t) + positions[c]! * (1 - s);
  }

  function beam(paint: THREE.MeshStandardMaterial, a: THREE.Vector3, b: THREE.Vector3, width: number, height: number) {
    const dx = b.x - a.x, dz = b.z - a.z;
    box(paint, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, width, height, Math.hypot(dx, dz), Math.atan2(dx, dz));
  }

  const roadFaces: number[] = [], laneFaces: number[] = [], seawallFaces: number[] = [], capFaces: number[] = [], beachFaces: number[] = [];
  function quad(values: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
    values.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, b.x, b.y, b.z, d.x, d.y, d.z, c.x, c.y, c.z);
  }
  function streetPoint(u: number, depth: number, clearance = .095) {
    const p = coastFrame(u, depth).center;
    return p.setY(ground(p.x, p.z) + clearance);
  }
  function streetRibbon(faces: number[], from: number, to: number, depthAt: (u: number) => number, width: number, clearance = .095) {
    const samples = [...sampleRange(from, to, 1.65), to];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1]!, b = samples[i]!;
      const nearA = depthAt(a), nearB = depthAt(b);
      for (const offset of [-width / 2, 0]) {
        quad(faces, streetPoint(a, nearA + offset, clearance), streetPoint(b, nearB + offset, clearance),
          streetPoint(a, nearA + offset + width / 2, clearance), streetPoint(b, nearB + offset + width / 2, clearance));
      }
    }
  }
  const roadDepth = (u: number) => SHORE_ROAD_DEPTH + .22 * Math.sin(u * .071);
  streetRibbon(roadFaces, -600, 626, roadDepth, 3.65, .34);
  for (let u = MITO_U - 15; u < MITO_U + 15; u += .8) {
    const extentA = 15.4 * beachWeight(u), extentB = 15.4 * beachWeight(u + .8);
    for (let row = 0; row < 8; row++) {
      quad(beachFaces, streetPoint(u, -extentA * row / 8, .028), streetPoint(u + .8, -extentB * row / 8, .028),
        streetPoint(u, -extentA * (row + 1) / 8, .028), streetPoint(u + .8, -extentB * (row + 1) / 8, .028));
    }
  }
  const climbStart = coastFrame(133, 9).center;
  const climbCurve = new THREE.CatmullRomCurve3([
    climbStart, new THREE.Vector3(104, 0, -137), new THREE.Vector3(96, 0, -153),
    new THREE.Vector3(84.6, 0, -151.6), new THREE.Vector3(83.2, 0, -137),
    new THREE.Vector3(78.5, 0, -121), new THREE.Vector3(73.45, 0, -116),
  ], false, 'centripetal');
  const climbPoints = climbCurve.getPoints(110);
  const climbEdges = climbPoints.map((p, i) => {
    const a = climbPoints[Math.max(0, i - 1)]!, b = climbPoints[Math.min(i + 1, climbPoints.length - 1)]!;
    const side = new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize().multiplyScalar(.87);
    const left = p.clone().sub(side), right = p.clone().add(side);
    return [left.setY(ground(left.x, left.z) + .11), right.setY(ground(right.x, right.z) + .11)] as const;
  });
  for (let i = 1; i < climbEdges.length; i++) {
    const [leftA, rightA] = climbEdges[i - 1]!, [leftB, rightB] = climbEdges[i]!;
    quad(laneFaces, rightA, rightB, leftA, leftB);
  }
  for (const [from, to] of [[-395, -278], [-250, -112], [-82, 194], [222, 352], [395, 446]] as const) {
    const samples = [...sampleRange(from, to, 2.4), to];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1]!, b = samples[i]!;
      if (beachWeight((a + b) / 2) > .02) continue;
      const topA = coastFrame(a, -.62).center.setY(-2.59 + .12 * Math.sin(a * .033));
      const topB = coastFrame(b, -.62).center.setY(-2.59 + .12 * Math.sin(b * .033));
      const footA = coastFrame(a, -4.85).center.setY(SEA - .35);
      const footB = coastFrame(b, -4.85).center.setY(SEA - .35);
      const backA = streetPoint(a, 2.7, .05);
      const backB = streetPoint(b, 2.7, .05);
      quad(seawallFaces, footA, footB, topA, topB);
      quad(capFaces, topA, topB, backA, backB);
      if (i % 6 === 0) box(stoneTop, topA.x, topA.y + .16, topA.z, .15, .32, .3);
    }
  }
  const roadEdgeFaces: number[] = [];
  for (let u = -600; u < 626; u += 8.1) {
    const depth = roadDepth(u);
    const { angle } = coastFrame(u, depth);
    const p = streetPoint(u, depth, .36);
    box(marking, p.x, p.y, p.z, 1.05, .025, .075, angle);
  }
  for (const side of [-1, 1]) {
    streetRibbon(roadEdgeFaces, -600, 626, u => roadDepth(u) + side * 1.72, .075, .345);
  }
  for (const [from, to] of [[-184, -108], [218, 294]] as const) {
    for (const side of [-1, 1] as const) {
      let previous: THREE.Vector3 | undefined;
      for (let u = from; u <= to + .01; u += 5.2) {
        const depth = roadDepth(u) + side * 2.16;
        const p = streetPoint(u, depth, .46);
        const { angle } = coastFrame(u, depth);
        box(stoneTop, p.x, p.y + .34, p.z, .12, .68, .12, angle);
        if (previous) beam(roofEdge, previous.clone().setY(previous.y + .59), p.clone().setY(p.y + .59), .10, .11);
        previous = p;
      }
    }
  }

  // 借助同一套棱柱顶点生成双坡与四坡屋顶。
  const roofValues = [
    -.5, 0, -.5, .5, 1, 0, .5, 0, -.5, -.5, 0, -.5, -.5, 1, 0, .5, 1, 0,
    -.5, 1, 0, .5, 0, .5, .5, 1, 0, -.5, 1, 0, -.5, 0, .5, .5, 0, .5,
    -.5, 0, -.5, -.5, 0, .5, -.5, 1, 0,
    .5, 0, -.5, .5, 1, 0, .5, 0, .5,
    -.5, 0, -.5, .5, 0, .5, -.5, 0, .5, -.5, 0, -.5, .5, 0, -.5, .5, 0, .5,
  ];
  const gable = geometryFromTriangles(roofValues);
  const hip = geometryFromTriangles(roofValues.map((v, i) => i % 3 === 0 && roofValues[i + 1] === 1 ? v * .62 : v));
  const footprints: {
    x: number; z: number; angle: number; width: number; depth: number; floors: number;
    height: number; base: number; groundMin: number; groundMax: number; foundationHeight: number;
    corners: Point[]; kind: BuildingKind; district: District['character'];
  }[] = [];
  const lampPositions: THREE.Vector3[] = [];

  function overlaps(a: readonly Point[], b: readonly Point[]) {
    for (const polygon of [a, b]) {
      for (let i = 0; i < 2; i++) {
        const p = polygon[i]!, q = polygon[i + 1]!;
        const normalX = q[1] - p[1], normalZ = p[0] - q[0];
        const pa = a.map(([x, z]) => x * normalX + z * normalZ);
        const pb = b.map(([x, z]) => x * normalX + z * normalZ);
        if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
      }
    }
    return true;
  }

  const foothillRoadBounds: Point[][] = [];
  function house(u: number, inset: number, layer: number, district: District, lot?: FoothillLot) {
    const roll = random();
    const kind: BuildingKind = lot?.kind ?? (district.character === 'port' && layer === 0 && roll < .23 ? 'storehouse'
      : layer === 0 && roll < .29 ? 'shop'
      : roll > .79 ? 'flat' : 'house');
    const inn = false, flat = kind === 'flat', shop = kind === 'shop', storehouse = kind === 'storehouse';
    const station = kind === 'station';
    const distant = district.character === 'distant';
    const { center, angle: coastAngle } = coastFrame(u, inset);
    if (lot) center.set(lot.x, 0, lot.z);
    const angle = lot?.angle ?? (coastAngle + (random() - .5) * (layer === 0 ? .055 : .13) + (layer > 1 && random() < .065 ? Math.PI / 2 : 0));
    const width = lot?.width ?? ((inn ? 5.3 : storehouse ? 4.4 : 3.25) + random() * (inn ? 1.2 : storehouse ? 1.6 : 1.32));
    const depth = lot?.depth ?? ((inn ? 4.1 : storehouse ? 4 : 3.2) + random() * 1.28);
    const floors = lot?.floors ?? (storehouse ? 1 : inn || flat || shop || random() < .64 ? 2 : 1);
    const height = station ? 1.62 : storehouse ? 2.08 + .31 * random() : floors * FLOOR_HEIGHT + .14 * (random() - .5);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const local = (x: number, z: number): Point => [center.x + x * cos + z * sin, center.z - x * sin + z * cos];
    const facade = depth / 2;
    const eaves = station ? .23 : inn ? .58 : .38;
    const frontClearance = station ? .48 : shop ? 1.03 : .7;
    const corners = [local(-width / 2 - eaves - .065, -facade - eaves - .08),
      local(width / 2 + eaves + .065, -facade - eaves - .08),
      local(width / 2 + eaves + .065, facade + frontClearance),
      local(-width / 2 - eaves - .065, facade + frontClearance)];
    if (Math.hypot(center.x, center.z - 7) < SUMMIT_RADIUS + 5) return;
    if (overlaps(corners, [[SCHOOL_BOUNDS.minX - .6, SCHOOL_BOUNDS.minZ - .6],
      [SCHOOL_BOUNDS.maxX + .6, SCHOOL_BOUNDS.minZ - .6], [SCHOOL_BOUNDS.maxX + .6, SCHOOL_BOUNDS.maxZ + .6],
      [SCHOOL_BOUNDS.minX - .6, SCHOOL_BOUNDS.maxZ + .6]])) return;
    if (corners.some(([x, z]) => {
      const v = along(x, z);
      return inward(x, z) - shoreAt(v) < roadDepth(v) + 1.98;
    })) return;
    if (footprints.some(other => Math.hypot(center.x - other.x, center.z - other.z)
      < Math.hypot(width + 2, depth + 2) / 2 + Math.hypot(other.width + 2, other.depth + 2) / 2
      && overlaps(corners, other.corners))) return;
    const samples: number[] = [];
    for (let ix = 0; ix <= 4; ix++) {
      for (let iz = 0; iz <= 4; iz++) {
        const [x, z] = local((ix / 4 - .5) * (width + .45), (iz / 4 - .5) * (depth + .45));
        samples.push(ground(x, z));
      }
    }
    if (lot && foothillRoadBounds.some(section => overlaps(corners, section))) return;
    const groundMin = Math.min(...samples), groundMax = Math.max(...samples);
    if (groundMin < -2.55 || groundMax > MAX_HOUSING_GROUND || groundMax - groundMin > MAX_HOUSING_RELIEF) return;
    const base = groundMax + .12, bottom = groundMin - .14;
    const foundationHeight = base - bottom;
    const put = (paint: THREE.MeshStandardMaterial, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const [px, pz] = local(x, z);
      box(paint, px, y, pz, w, h, d, angle);
    };
    const wall = walls[storehouse ? 3 : Math.floor(random() * walls.length)]!;
    const roofRoll = random();
    const tiles = storehouse ? greyTile : roofRoll < .11 && !inn ? brownTile : roofRoll < .3 ? greyTile : roofRoll < .58 ? blueTile : tile;
    const top = base + height;
    put(stone, 0, (base + bottom) / 2, 0, width + .38, foundationHeight, depth + .38);
    if (station) {
      put(wall, 0, base + .72, -facade + .06, width, 1.44, .12);
      put(wood, 0, base + .35, -.24, width * .65, .11, .32);
      for (const side of [-1, 1]) put(wood, side * width * .43, base + .76, facade - .11, .095, 1.52, .095);
      put(roofEdge, 0, top - .06, 0, width + .46, .15, depth + .46);
      append(hip, brownTile, center.x, top, center.z, width + .46, .37, depth + .46, angle);
      put(canvas, 0, base + 1.38, facade + .14, .67, .22, .065);
      put(stoneTop, 0, base - .06, facade + .15, width + .25, .13, .39);
      footprints.push({ x: center.x, z: center.z, angle, width, depth, floors, height, base,
        groundMin, groundMax, foundationHeight, corners, kind, district: district.character });
      return;
    }
    put(wall, 0, base + height / 2, 0, width, height, depth);

    if (flat) {
      put(frames, 0, top + .12, 0, width + .23, .24, depth + .23);
      put(greyTile, 0, top + .245, 0, width - .16, .04, depth - .16);
      if (random() < .62) put(wall, width * .29, top + .49, -depth * .22, .76, .55, .8);
    } else {
      const roofHeight = storehouse ? .67 : inn ? 1.13 : .72 + random() * .56;
      const hipped = inn || (!storehouse && random() < .44);
      const roofWidth = width + eaves * 2, roofDepth = depth + eaves * 2;
      put(roofEdge, 0, top + .035, 0, roofWidth + .02, .12, roofDepth + .015);
      append(hipped ? hip : gable, tiles, center.x, top + .07, center.z, roofWidth, roofHeight, roofDepth, angle);
      if (!distant) put(tiles, 0, top + roofHeight + .085, 0, roofWidth * (hipped ? .66 : 1.02), .13, .19);
    }

    if (storehouse) {
      const doors = width > 5 ? [-width * .24, width * .24] : [0];
      for (const x of doors) {
        put(roofEdge, x, base + .82, facade + .03, width / (doors.length + .62), 1.6, .075);
        put(stone, x, base + 1.59, facade + .075, width / (doors.length + .62), .10, .06);
      }
    } else {
      for (let floor = 0; floor < floors; floor++) {
        const windowY = base + FLOOR_HEIGHT * floor + 1.17;
        const broad = inn || flat || (shop && floor === 0);
        const windowWidth = broad ? width * .33 : .73 + random() * .24;
        for (const side of [-1, 1]) {
          if (side === -1 && floor === 0 && !inn && !shop) continue;
          const x = side * width * (broad ? .22 : .25);
          put(inn ? wood : frames, x, windowY, facade + .034, windowWidth + .14, .89, .08);
          put((shop || inn) && floor === 0 || random() < .09 ? light : glass,
            x, windowY, facade + .084, windowWidth, .73, .045);
          if (!distant && broad) put(inn ? wood : frames, x, windowY, facade + .113, .055, .76, .035);
        }
        if (!distant) put(glass, width / 2 + .035, windowY, -.4, .075, .68, floor ? .87 : .67);
      }
      if (!shop && !inn) put(wood, -width * .25, base + .81, facade + .07, .69, 1.62, .11);
    }

    if (inn || shop) {
      const awningY = base + (inn ? 2.26 : 2.03);
      const awningW = inn ? width * .83 : width * .92;
      const awningZ = facade + (inn ? .6 : .41);
      put(inn ? wood : tiles, 0, awningY, awningZ, awningW, .15, inn ? 1.48 : .96);
      if (inn) {
        const [entryX, entryZ] = local(-width * .11, awningZ + .05);
        append(hip, tiles, entryX, awningY + .075, entryZ, awningW * .78, .68, 1.65, angle + Math.PI / 2);
        for (const side of [-1, 1]) {
          put(wood, side * awningW * .43, (awningY + base) / 2, facade + 1.16, .13, awningY - base, .13);
          put(wood, side * width * .47, base + height * .49, facade + .095, .13, height * .98, .14);
        }
        put(wood, 0, base + .38, facade + .08, width * .95, .73, .11);
        put(wood, 0, base + 3.37, facade + .18, width * .83, .10, .10);
        for (let slat = -3; slat <= 3; slat++) put(wood, slat * width * .11, base + 3.1, facade + .16, .07, .54, .07);
      } else {
        put(canvas, 0, awningY + .43, facade + .07, awningW * .57, .28, .13);
      }
    } else if (!distant && floors === 2 && random() < (flat ? .68 : .29)) {
      const balconyWidth = width * (.48 + .33 * random());
      put(stoneTop, 0, base + FLOOR_HEIGHT + .035, facade + .27, balconyWidth, .17, .63);
      put(roofEdge, 0, base + FLOOR_HEIGHT + .62, facade + .56, balconyWidth, .065, .07);
      for (const offset of [-.46, -.15, .15, .46]) put(roofEdge, balconyWidth * offset,
        base + FLOOR_HEIGHT + .33, facade + .56, .062, .54, .065);
    }
    footprints.push({ x: center.x, z: center.z, angle, width, depth, floors, height, base,
      groundMin, groundMax, foundationHeight, corners, kind, district: district.character });
  }

  // 三津沙滩背后保留低矮、横向铺开的木造旅馆，不把地标放大成主角。
  const innFrame = coastFrame(MITO_U, 13.1);
  const innWidth = 13.7, innDepth = 11.9;
  const innCos = Math.cos(innFrame.angle), innSin = Math.sin(innFrame.angle);
  const innLocal = (x: number, z: number): Point => [
    innFrame.center.x + x * innCos + z * innSin,
    innFrame.center.z - x * innSin + z * innCos,
  ];
  const innCorners = [innLocal(-6.1, -6.5), innLocal(7.6, -6.5), innLocal(7.6, 5.4), innLocal(-6.1, 5.4)];
  const innGround: number[] = [];
  for (let x = 0; x <= 4; x++) for (let z = 0; z <= 4; z++) {
    const p = innLocal(-5.9 + x * 3.3, -6.3 + z * 2.85);
    innGround.push(ground(...p));
  }
  const innMin = Math.min(...innGround), innMax = Math.max(...innGround);
  const innBase = innMax + .12, innBottom = innMin - .14;
  const innPut = (paint: THREE.MeshStandardMaterial, x: number, y: number, z: number, w: number, h: number, d: number) => {
    const [px, pz] = innLocal(x, z);
    box(paint, px, y, pz, w, h, d, innFrame.angle);
  };
  type InnPoint = readonly [number, number, number];
  const innSurfaces = new Map<THREE.MeshStandardMaterial, number[]>();
  const innFace = (paint: THREE.MeshStandardMaterial, a: InnPoint, b: InnPoint, c: InnPoint, d?: InnPoint) => {
    let faces = innSurfaces.get(paint);
    if (!faces) { faces = []; innSurfaces.set(paint, faces); }
    faces.push(...a, ...b, ...c);
    if (d) faces.push(...b, ...d, ...c);
  };
  const innMember = (paint: THREE.MeshStandardMaterial, a: InnPoint, b: InnPoint, radius: number) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const direction = end.clone().sub(start).normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(direction).normalize().multiplyScalar(radius);
    const up = direction.clone().cross(side).normalize().multiplyScalar(radius);
    const ring = (p: THREE.Vector3) => [p.clone().add(side).add(up), p.clone().sub(side).add(up),
      p.clone().sub(side).sub(up), p.clone().add(side).sub(up)].map(v => v.toArray() as [number, number, number]);
    const front = ring(start), back = ring(end);
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      innFace(paint, front[i]!, front[next]!, back[i]!, back[next]!);
    }
    innFace(paint, front[0]!, front[3]!, front[1]!, front[2]!);
    innFace(paint, back[0]!, back[1]!, back[3]!, back[2]!);
  };
  // 四段缓弧屋面和连续瓦垄共用材质批次，不逐片创建瓦片网格。
  const innRoof = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    const roofPoint = (u: number, t: number, side: number): InnPoint => [
      x + u * w * (.31 + .19 * t), y + h * (1 - t) ** 1.18 + .055 * t ** 8,
      z + side * d * .5 * t,
    ];
    for (const side of [-1, 1]) {
      for (let row = 0; row < 4; row++) {
        const a = row / 4, b = (row + 1) / 4;
        const p = roofPoint(-1, a, side), q = roofPoint(1, a, side);
        const r = roofPoint(-1, b, side), s = roofPoint(1, b, side);
        if (side > 0) innFace(innTile, p, r, q, s);
        else innFace(innTile, p, q, r, s);
      }
      const columns = Math.ceil(w / .28);
      for (let col = 0; col <= columns; col++) {
        const u = -1 + 2 * col / columns;
        for (let row = 0; row < 4; row++) {
          const a = roofPoint(u, row / 4, side), b = roofPoint(u, (row + 1) / 4, side);
          const leftA: InnPoint = [a[0] - .032, a[1] + .012, a[2]];
          const leftB: InnPoint = [b[0] - .032, b[1] + .012, b[2]];
          const ridgeA: InnPoint = [a[0], a[1] + .055, a[2]];
          const ridgeB: InnPoint = [b[0], b[1] + .055, b[2]];
          const rightA: InnPoint = [a[0] + .032, a[1] + .012, a[2]];
          const rightB: InnPoint = [b[0] + .032, b[1] + .012, b[2]];
          if (side > 0) {
            innFace(innTile, leftA, leftB, ridgeA, ridgeB);
            innFace(innTile, ridgeA, ridgeB, rightA, rightB);
          } else {
            innFace(innTile, leftA, ridgeA, leftB, ridgeB);
            innFace(innTile, ridgeA, rightA, ridgeB, rightB);
          }
        }
      }
      innMember(roofEdge, roofPoint(-1, 1, side), roofPoint(1, 1, side), .055);
    }
    for (const end of [-1, 1]) {
      const tip: InnPoint = [x + end * w * .31, y + h, z];
      const a = roofPoint(end, 1, -1), b = roofPoint(end, 1, 1);
      if (end > 0) innFace(innTile, tip, b, a);
      else innFace(innTile, tip, a, b);
      for (let col = 1; col < 7; col++) {
        const foot: InnPoint = [a[0], a[1], lerp(a[2], b[2], col / 7)];
        innMember(innTile, tip, foot, .024);
      }
      innMember(innTile, [x + end * w * .25, y + h + .07, z],
        [x + end * w * .34, y + h + .19, z], .065);
    }
    innMember(innTile, [x - w * .31, y + h + .065, z], [x + w * .31, y + h + .065, z], .07);
  };
  const innParts = new Map<THREE.MeshStandardMaterial, Batch>();
  innCapture = innParts;
  innPut(stone, .5, (innBase + innBottom) / 2, -.45, 12.4, innBase - innBottom, 10.4);
  innPut(walls[0]!, -.5, innBase + 2.03, .3, 10.0, 4.06, 6.3);
  innPut(walls[1]!, 4.75, innBase + 1.96, -2.65, 4.4, 3.92, 5.8);
  innRoof(-.5, innBase + 4.10, .3, 11.13, .92, 7.6);
  innRoof(4.75, innBase + 3.98, -2.65, 5.55, .76, 7.0);
  // 后方白墙与长横窗露在宽门厅上方，右厢房保留不对称的大窗。
  for (const x of [-5.43, -2.35, 1.15, 4.43]) {
    innPut(innTimber, x, innBase + 2.05, 3.50, .14, 4.02, .18);
  }
  innPut(innTimber, -.5, innBase + 3.95, 3.53, 10.04, .16, .18);
  for (const [x, width] of [[-3.8, 2.8], [-.45, 3.15], [2.98, 2.7]] as const) {
    innPut(innTimber, x, innBase + 3.62, 3.55, width, .52, .13);
    innPut(glass, x, innBase + 3.62, 3.63, width - .17, .34, .035);
    for (const offset of [-.25, .25]) innPut(innTimber, x + width * offset, innBase + 3.62, 3.66, .045, .36, .04);
  }
  for (const z of [-4.9, -2.6, -.3]) innPut(innTimber, 7.0, innBase + 1.98, z, .14, 3.88, .14);
  innPut(innTimber, 7.0, innBase + 2.15, -2.65, .15, .13, 5.8);
  for (const y of [1.2, 3.03]) {
    innPut(innTimber, 7.02, innBase + y, -2.6, .14, 1.24, 3.8);
    innPut(glass, 7.10, innBase + y, -2.6, .035, 1.06, 3.6);
    for (const z of [-3.8, -2.6, -1.4]) innPut(innTimber, 7.13, innBase + y, z, .04, 1.08, .055);
  }
  innPut(innTimber, 4.5, innBase + 1.48, 3.55, 1.5, 2.65, .13);
  innPut(glass, 4.5, innBase + 1.57, 3.64, 1.27, 2.22, .035);
  innPut(innTimber, 4.5, innBase + 1.57, 3.68, .055, 2.22, .045);

  const entryX = -1.25, entryZ = 4.52;
  innPut(walls[1]!, entryX, innBase + 1.60, 3.02, 8.45, 2.88, 2.9);
  innPut(innTimber, entryX, innBase + .52, entryZ, 8.5, .62, .16);
  innPut(innTimber, entryX, innBase + 2.97, entryZ, 8.52, .20, .19);
  innPut(innTimber, entryX, innBase + 2.39, entryZ + .035, 8.48, .13, .18);
  innRoof(entryX, innBase + 3.05, 2.93, 9.28, .60, 4.34);
  // 正面小山墙沿进深起脊，形成入母屋式的前后三层剪影。
  const gableX = entryX, gableY = innBase + 3.39, gableZ = 4.94;
  innFace(walls[0]!, [gableX - 1.68, gableY, gableZ], [gableX + 1.68, gableY, gableZ],
    [gableX, gableY + .72, gableZ]);
  innPut(innTimber, gableX, gableY + .035, gableZ + .02, 3.45, .12, .11);
  for (const side of [-1, 1]) {
    const profile = (t: number, z: number): InnPoint => [gableX + side * 1.87 * t,
      gableY + .82 * (1 - t) ** 1.16 + .065 * t ** 8, z];
    for (let row = 0; row < 4; row++) {
      const a = profile(row / 4, gableZ + .06), b = profile((row + 1) / 4, gableZ + .06);
      const c = profile(row / 4, 2.38), d = profile((row + 1) / 4, 2.38);
      if (side > 0) innFace(innTile, a, c, b, d);
      else innFace(innTile, a, b, c, d);
      innMember(innTimber, a, b, .05);
    }
    for (let col = 0; col <= 10; col++) {
      const z = lerp(2.4, gableZ + .07, col / 10);
      for (let row = 0; row < 3; row++) {
        const a = profile(row / 3, z), b = profile((row + 1) / 3, z);
        innMember(innTile, [a[0], a[1] + .025, a[2]], [b[0], b[1] + .025, b[2]], .024);
      }
    }
    innMember(innTimber, [gableX + side * 1.57, gableY + .12, gableZ + .025],
      [gableX, gableY + .69, gableZ + .025], .045);
  }
  innMember(innTile, [gableX, gableY + .88, 2.35], [gableX, gableY + .88, gableZ], .085);
  innMember(innTile, [gableX, gableY + .88, gableZ - .18], [gableX, gableY + 1.02, gableZ + .12], .075);
  innPut(innTimber, gableX, gableY + .35, gableZ + .04, .07, .54, .07);

  for (const x of [-5.42, -2.04, -.79, 2.94]) {
    innPut(innTimber, x, innBase + 1.64, entryZ + .08, .16, 2.90, .20);
  }
  for (const [x, width] of [[-3.73, 3.15], [1.07, 3.48]] as const) {
    innPut(innTimber, x, innBase + 1.47, entryZ + .035, width + .09, 1.91, .13);
    innPut(glass, x, innBase + 1.48, entryZ + .115, width - .10, 1.74, .04);
    innPut(glass, x, innBase + 2.68, entryZ + .11, width - .08, .38, .045);
    innPut(innTimber, x, innBase + 2.68, entryZ + .15, .055, .39, .045);
    // 薄折面帘布略有垂坠，留出窗下的深色玻璃和中间的入口。
    for (let panel = 0; panel < 4; panel++) {
      const left = x - width / 2 + .07 + panel * (width - .10) / 4;
      const panelWidth = (width - .10) / 4 - .026;
      for (let fold = 0; fold < 2; fold++) {
        const x0 = left + panelWidth * fold / 2, x1 = left + panelWidth * (fold + 1) / 2;
        const bottom0 = innBase + .79 + .035 * Math.sin(panel * 1.7 + fold);
        const bottom1 = innBase + .79 + .035 * Math.sin(panel * 1.7 + fold + 1);
        const z0 = entryZ + .175 + (fold === 1 ? .026 : 0);
        const z1 = entryZ + .175 + (fold === 0 ? .026 : 0);
        innFace(innCurtain, [x0, bottom0, z0], [x1, bottom1, z1],
          [x0, innBase + 2.31, z0], [x1, innBase + 2.31, z1]);
      }
    }
    for (const side of [-1, 1]) innPut(innTimber, x + side * width * .25,
      innBase + 1.47, entryZ + .155, .04, 1.74, .04);
  }
  innPut(innTimber, -1.42, innBase + 1.40, entryZ - .015, 1.12, 2.21, .14);
  innPut(glass, -1.42, innBase + 1.47, entryZ + .07, .91, 1.93, .04);
  innPut(innTimber, -1.42, innBase + 1.46, entryZ + .105, .055, 1.94, .04);
  innPut(innGold, -1.12, innBase + 1.19, entryZ + .14, .035, .19, .035);

  innPut(stone, entryX, innBase + .035, 4.75, 8.95, .13, 1.19);
  innPut(stoneTop, entryX, innBase + .14, 4.63, 8.62, .12, 1.18);
  innPut(stoneTop, entryX, innBase + .27, 4.38, 8.30, .14, .92);
  innPut(innRed, .89, innBase + .64, 4.83, 1.77, .12, .35);
  for (const x of [.19, 1.59]) innPut(innTimber, x, innBase + .46, 4.83, .085, .31, .25);
  innPut(innTimber, -.5, innBase + 2.69, entryZ + .19, 1.85, .54, .14);
  innPut(innSign, -.5, innBase + 2.69, entryZ + .27, 1.69, .40, .04);
  const signStroke=(x:number,y:number,w:number,h:number)=>innPut(innGold,x,innBase+2.69+y,entryZ+.301,w,h,.018);
  signStroke(-1.02,0,.30,.026);signStroke(-1.02,0,.026,.31);
  signStroke(-.55,.12,.25,.025);signStroke(-.55,.015,.30,.025);signStroke(-.55,-.005,.026,.31);
  signStroke(-.07,.14,.31,.026);signStroke(-.08,.055,.22,.025);signStroke(-.16,-.045,.026,.19);
  signStroke(.025,-.045,.026,.20);signStroke(-.02,-.14,.105,.025);

  // 洞口由侧壁、斜角和深处背板围成，正面不封盒，屋脊与主门厅呼应。
  const dogX = 4.39, dogZ = 4.56;
  for (const side of [-1, 1]) {
    innPut(innTimber, dogX + side * .49, innBase + .57, dogZ, .15, 1.02, .93);
    innMember(walls[1]!, [dogX + side * .57, innBase + .99, dogZ + .53],
      [dogX, innBase + 1.52, dogZ + .53], .065);
    innFace(innTimber, [dogX + side * .42, innBase + .99, dogZ + .48],
      [dogX + side * .42, innBase + .78, dogZ + .48], [dogX + side * .27, innBase + .99, dogZ + .48]);
    const a: InnPoint = [dogX, innBase + 1.53, dogZ + .56];
    const b: InnPoint = [dogX + side * .65, innBase + .98, dogZ + .56];
    const c: InnPoint = [dogX, innBase + 1.53, dogZ - .60];
    const d: InnPoint = [dogX + side * .65, innBase + .98, dogZ - .60];
    if (side > 0) innFace(roofEdge, a, c, b, d);
    else innFace(roofEdge, a, b, c, d);
  }
  innFace(innTimber, [dogX - .49, innBase + 1.01, dogZ + .48], [dogX + .49, innBase + 1.01, dogZ + .48],
    [dogX, innBase + 1.45, dogZ + .48]);
  innPut(innTimber, dogX, innBase + .56, dogZ - .43, .89, .99, .08);
  innPut(innTimber, dogX, innBase + .08, dogZ, 1.06, .11, .99);
  // 同材质的枝干与不规则冠簇，固定相位避免改变全镇随机序列。
  for (const [x, z, size, height] of [[-5.35, 3.75, .65, .52], [-5.23, 2.83, .78, 1.43],
    [-5.10, 2.48, .83, 2.32], [3.43, 4.02, .53, .68], [5.72, 3.48, .79, 1.08],
    [6.17, 2.73, 1.00, 2.08], [6.22, 2.40, 1.08, 3.05], [5.97, -5.35, .79, .78]] as const) {
    const [px, pz] = innLocal(x, z);
    innMember(innTimber, [x, innBase + .08, z], [x + .10, innBase + height, z - .06], .05);
    for (let lobe = 0; lobe < 3; lobe++) {
      const phase = lobe * 2.4 + x;
      const [cx, cz] = innLocal(x + Math.cos(phase) * size * .28, z + Math.sin(phase) * size * .25);
      append(crown, innFoliage, cx, innBase + height + lobe * .12, cz,
        size * .67, size * .55, size * .65, innFrame.angle + phase);
    }
    append(cylinder, stone, px, innBase + .12, pz, size * .40, .24, size * .40, innFrame.angle);
  }
  for (const [paint, faces] of innSurfaces) {
    append(geometryFromTriangles(faces), paint, innFrame.center.x, 0, innFrame.center.z, 1, 1, 1, innFrame.angle);
  }
  const innGroup = new THREE.Group();
  innGroup.name = 'yasudaya-exterior';
  for (const [paint, batch] of innParts) {
    const geometry = resources.geo(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(batch.normals, 3));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, paint);
    mesh.name = `yasudaya-part-${paint.color.getHexString()}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    innGroup.add(mesh);
  }
  innCapture = undefined;
  innGroup.position.copy(innFrame.center);
  innGroup.position.y = innBase;
  innGroup.rotation.y = innFrame.angle;
  group.add(innGroup);
  const innExteriorFocus = new THREE.Vector3(.3, 2.35, .8).applyAxisAngle(new THREE.Vector3(0, 1, 0), innFrame.angle).add(innGroup.position);
  const innExteriorPosition = new THREE.Vector3(7.2, 4.65, 21.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), innFrame.angle).add(innGroup.position);
  footprints.push({ x: innFrame.center.x, z: innFrame.center.z, angle: innFrame.angle, width: innWidth,
    depth: innDepth, floors: 2, height: 5.18, base: innBase, groundMin: innMin, groundMax: innMax,
    foundationHeight: innBase - innBottom, corners: innCorners, kind: 'yasudaya', district: 'inn' });

  // 沿海街区错开尺度和纵深。侧巷之间保留码头入口、谷口和背街空隙。
  const districts: District[] = [
    { from: -565, to: -480, blocks: 3, layers: 2, character: 'distant' },
    { from: -414, to: -357, blocks: 2, layers: 2, character: 'distant' },
    { from: -332, to: -217, blocks: 4, layers: 4, character: 'village' },
    { from: -211, to: -129, blocks: 3, layers: 4, character: 'village' },
    { from: -124, to: -46, blocks: 3, layers: 4, character: 'inn' },
    { from: -41, to: 17, blocks: 2, layers: 4, character: 'inn' },
    { from: 20, to: 93, blocks: 3, layers: 4, character: 'port' },
    { from: 96, to: 174, blocks: 3, layers: 4, character: 'port' },
    { from: 180, to: 260, blocks: 3, layers: 4, character: 'village' },
    { from: 264, to: 358, blocks: 3, layers: 4, character: 'inn' },
    { from: 376, to: 444, blocks: 2, layers: 2, character: 'distant' },
    { from: 516, to: 579, blocks: 2, layers: 2, character: 'distant' },
  ];
  for (const district of districts) {
    const blockSize = (district.to - district.from) / district.blocks;
    for (let block = 0; block < district.blocks; block++) {
      const from = district.from + block * blockSize + 1.45;
      const to = from + blockSize - 2.95 - random() * 1.65;
      const depthShift = random() * 1.2 - .54;
      const rearDepth = (u: number) => 15.7 + depthShift + .34 * Math.sin(u * .105);
      if (district.character !== 'distant') {
        streetRibbon(laneFaces, from - 1.3, to + 1.7, rearDepth, 1.45);
        const alleyU = from - .5;
        const alleyEnd = rearDepth(alleyU) + (block % 2 === 0 ? 10.2 : .4);
        const alleySamples = [...sampleRange(5.7, alleyEnd, 1.1), alleyEnd];
        for (let i = 1; i < alleySamples.length; i++) {
          const a = alleySamples[i - 1]!, b = alleySamples[i]!;
          quad(laneFaces, streetPoint(alleyU - .65, a, .1), streetPoint(alleyU + .64, a, .1),
            streetPoint(alleyU - .65, b, .1), streetPoint(alleyU + .64, b, .1));
        }
      }
      for (let layer = 0; layer < district.layers; layer++) {
        let u = from + 1.65 + random() * 2.65;
        while (u < to - 1.05) {
          const inset = [10.4, 20.0, 26.55, 32.35][layer]! + depthShift + .72 * Math.sin(u * .17 + 1.7 * layer) + .75 * random();
          if (random() > .025 + .035 * layer) house(u, inset, layer, district);
          const stretch = Math.min(1.65, coastFrame(u, inset).stretch);
          u += (4.78 + 1.26 * random() + (layer === 0 ? .42 : 0)) / stretch;
        }
      }
    }
  }
  // 用海岸公路的一段和两个缓弯形成回路，路面沿可见地形逐点铺设。
  const coastLoop = [-49, -47, -44, -41, -38, -35, -32, -30, -29]
    .map(u => coastFrame(u, roadDepth(u) + .42).center);
  const villageLoop = new THREE.CatmullRomCurve3([
    ...coastLoop,
    ...([[-8.6, 41.4], [-10.1, 39.9], [-12.75, 38.15], [-16.75, 35.15], [-19.8, 33.6],
      [-24.65, 33.6], [-27.6, 34.6], [-30, 35.8], [-31.26, 39.55], [-30.8, 41.55]] as const)
      .map(([x, z]) => new THREE.Vector3(x, 0, z)),
  ], true, 'centripetal');
  villageLoop.arcLengthDivisions = 420;
  const villageLane: number[] = [];
  const villagePath: THREE.Vector3[] = [];
  const halfLane = 1.02;
  const laneStart = (coastLoop.length - 1) / villageLoop.points.length;
  const laneSegments = 112;
  const streetClearance = (t: number) => lerp(.096, .16, smooth(Math.min(t - laneStart, 1 - t), 0, .045));
  let previousSection: THREE.Vector3[] | undefined;
  for (let i = 0; i <= laneSegments; i++) {
    const t = lerp(laneStart, 1, i / laneSegments);
    const center = villageLoop.getPoint(t);
    const tangent = villageLoop.getTangent(t);
    const clearance = streetClearance(t);
    const section = [-halfLane, 0, halfLane].map(offset => {
      const x = center.x - tangent.z * offset, z = center.z + tangent.x * offset;
      return new THREE.Vector3(x, ground(x, z) + clearance, z);
    });
    villagePath.push(section[1]!);
    if (previousSection) {
      quad(villageLane, previousSection[2]!, section[2]!, previousSection[1]!, section[1]!);
      quad(villageLane, previousSection[1]!, section[1]!, previousSection[0]!, section[0]!);
      foothillRoadBounds.push([previousSection[0]!, section[0]!, section[2]!, previousSection[2]!].map(p => [p.x, p.z]));
    }
    previousSection = section;
  }
  append(geometryFromTriangles(villageLane), lane, 0, 0, 0);
  const firstVillageBuilding = footprints.length;
  const coastalSeed = seed;
  seed = 5121;
  const foothillDistrict: District = { from: -49, to: -27, blocks: 1, layers: 1, character: 'village' };
  const lots: FoothillLot[] = [
    { x: -30.6, z: 31.15, angle: .17, width: 3.05, depth: 2.75, kind: 'shop', floors: 1 },
    { x: -33.75, z: 26.95, angle: .29, width: 3.05, depth: 2.55, kind: 'house', floors: 1 },
    { x: -37.25, z: 24.2, angle: .87, width: 2.55, depth: 2.15, kind: 'house', floors: 1 },
    { x: -35.95, z: 31.25, angle: 1.57, width: 2.55, depth: 2.15, kind: 'flat', floors: 1 },
    { x: -16, z: 40.35, angle: -.2, width: 2.1, depth: 1.25, kind: 'station', floors: 1 },
    { x: -26.4, z: 38.8, angle: -.15, width: 2.55, depth: 2.15, kind: 'house', floors: 1 },
  ];
  for (const lot of lots) {
    const u = along(lot.x, lot.z);
    house(u, inward(lot.x, lot.z) - shoreAt(u), 0, foothillDistrict, lot);
  }
  seed = coastalSeed;
  const villageBuildings = footprints.slice(firstVillageBuilding);
  group.userData.villageBuildingCount = villageBuildings.length;
  group.userData.villageBuildings = villageBuildings;
  group.userData.villagePath = villagePath;
  append(geometryFromTriangles(roadFaces), road, 0, 0, 0);
  append(geometryFromTriangles(roadEdgeFaces), marking, 0, 0, 0);
  append(geometryFromTriangles(laneFaces), lane, 0, 0, 0);
  append(geometryFromTriangles(seawallFaces), revetment, 0, 0, 0);
  append(geometryFromTriangles(capFaces), stoneTop, 0, 0, 0);
  append(geometryFromTriangles(beachFaces), sand, 0, 0, 0);
  group.userData.houseCount = footprints.length;
  group.userData.footprints = footprints;
  group.userData.housingLimits = { maxGround: MAX_HOUSING_GROUND, maxRelief: MAX_HOUSING_RELIEF, maxFoundationHeight: MAX_HOUSING_RELIEF + .26, floorHeight: FLOOR_HEIGHT };
  group.userData.scatteredTreeCount = 0;

  function breakwater(points: readonly Point[], width: number, top: number) {
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i]!, [bx, bz] = points[i + 1]!;
      beam(revetment, new THREE.Vector3(ax, (top - 9) / 2, az), new THREE.Vector3(bx, (top - 9) / 2, bz), width, top + 9);
      beam(stoneTop, new THREE.Vector3(ax, top, az), new THREE.Vector3(bx, top, bz), width + .15, .24);
      append(cylinder, stone, bx, (top - 9) / 2, bz, width * .49, top + 9, width * .49);
    }
  }
  breakwater([[29, 34], [44, 41], [63, 38], [77, 26], [81, 9]], 2.45, -3.5);
  breakwater([[45, -22], [58, -21], [69, -15], [72, -10.4]], 2.9, -3.34);
  for (const [x, z] of [[80.7, 9], [72, -10.4]] as Point[]) {
    append(cylinder, stoneTop, x, -2.51, z, .51, 1.62, .51);
    append(cylinder, boatRed, x, -1.48, z, .39, .52, .39);
    append(crown, light, x, -1.13, z, .21, .26, .21);
  }
  function dock(x: number, z: number, length: number) {
    box(stoneTop, x, -4.41, z, 1.7, .29, 1.5);
    box(wood, x + length / 2, -5.03, z, length, .28, 1.22);
    for (let i = 0; i <= 4; i++) {
      const px = x + i * length / 4;
      for (const dz of [-.48, .48]) append(cylinder, wood, px, -6.65, z + dz, .13, 3.5, .13);
    }
  }
  dock(40.4, 1.5, 18);
  dock(37.8, 14.5, 23);
  dock(35.1, 25, 18);
  dock(44, -11, 15);

  const hullValues: number[] = [];
  const hullRim: Point[] = [[0, -1], [-.41, -.55], [-.5, .55], [-.32, .93], [.32, .93], [.5, .55], [.41, -.55]];
  for (let i = 0; i < hullRim.length; i++) {
    const a = hullRim[i]!, b = hullRim[(i + 1) % hullRim.length]!;
    hullValues.push(a[0], .35, a[1], b[0] * .58, -.35, b[1] * .84, b[0], .35, b[1]);
    hullValues.push(a[0], .35, a[1], a[0] * .58, -.35, a[1] * .84, b[0] * .58, -.35, b[1] * .84);
    hullValues.push(0, .29, 0, a[0], .35, a[1], b[0], .35, b[1]);
    hullValues.push(0, -.35, 0, b[0] * .58, -.35, b[1] * .84, a[0] * .58, -.35, a[1] * .84);
  }
  const hull = geometryFromTriangles(hullValues);
  const sail = geometryFromTriangles([
    -.025, .26, -.36, -.025, 2.38, -.36, -.025, .28, .46,
    .025, .26, -.36, .025, .28, .46, .025, 2.38, -.36,
    -.025, .30, .48, -.025, 1.49, .48, -.025, .31, 1.02,
    .025, .30, .48, .025, .31, 1.02, .025, 1.49, .48,
  ]);
  function boat(x: number, z: number, length: number, angle: number, index: number) {
    const width = length * .33;
    const y = SEA + .21;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    append(hull, index % 6 === 0 ? boatBlue : index % 9 === 0 ? boatRed : walls[0]!, x, y, z, width, .86, length / 2, angle);
    const cabinZ = length * .11;
    const cabinHeight = index % 5 === 0 ? .82 : .38;
    const cabinX = x + sin * cabinZ;
    box(walls[0]!, cabinX, y + .21 + cabinHeight / 2, z + cos * cabinZ, width * .62, cabinHeight, length * .26, angle);
    box(glass, cabinX + sin * length * .132, y + .26 + cabinHeight * .67, z + cos * (cabinZ + length * .132), width * .5, cabinHeight * .31, .045, angle);
    if (index % 5 !== 0) {
      const mastZ = -length * .13, mastHeight = length * (1.01 + .13 * random());
      const mx = x + sin * mastZ, mz = z + cos * mastZ;
      append(cylinder, frames, mx, y + .28 + mastHeight / 2, mz, .036, mastHeight, .036);
      box(index % 3 === 0 ? boatBlue : canvas, mx + sin * .48, y + mastHeight * .34, mz + cos * .48, .12, .14, 1.08, angle);
    }
  }
  const boats = [
    [47.5, -7.3, 4.7, .12], [51.4, -6.8, 5.4, -.07], [55.5, -6.9, 4.9, .03],
    [49.5, -14.8, 4.4, .06], [54.6, -14.5, 4.1, -.11],
    [46.7, 5.0, 4.9, .06], [50.1, 5.2, 4.5, -.12], [54.1, 5.2, 5.35, .03], [57.7, 5.2, 4.6, .21],
    [49.3, -2.4, 4.4, .05], [54.1, -2.7, 4.7, -.13], [60.6, -.7, 5.28, .11],
    [44.2, 18.4, 5.1, .13], [47.9, 18.2, 5.3, -.07], [51.8, 18.0, 4.4, .02], [56.3, 18.7, 5.7, -.12],
    [45.7, 10.6, 4.5, .12], [50.7, 10.1, 4.43, -.08], [55, 9.9, 4.8, .06],
    [46.3, 28.9, 5.2, .12], [50.3, 28.6, 4.3, -.13], [55.1, 28.7, 5.6, .04],
    [65.4, 15.6, 5.1, -.49], [72.8, 8.7, 4.4, -.24], [98.5, 30, 5.8, -.55],
  ] as const;
  function makeMobile(name: string, paint: THREE.MeshStandardMaterial, build: () => void) {
    const batch: ColoredBatch = { positions: [], normals: [], colors: [] };
    mobileBatch = batch;
    build();
    mobileBatch = undefined;
    const geometry = resources.geo(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(batch.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(batch.colors, 3));
    const mesh = new THREE.Mesh(geometry, paint);
    mesh.name = name;
    group.add(mesh);
    return mesh;
  }

  const mobilePaint = material('#ffffff', '#f3ded5', '#57728b');
  mobilePaint.vertexColors = true;
  const moorings: { mesh: THREE.Mesh; x: number; z: number; angle: number; phase: number }[] = [];
  boats.forEach(([x, z, length, angle], index) => {
    if (index === 1 || index === 8 || index === 16) {
      const mesh = makeMobile(`moored-boat-${index}`, mobilePaint, () => boat(0, 0, length, 0, index));
      mesh.geometry.translate(0, -SEA, 0);
      moorings.push({ mesh, x, z, angle, phase: index * .73 });
    } else {
      boat(x, z, length, angle, index);
    }
  });
  group.userData.boatCount = boats.length;

  // 每个活动模型合并为一个带顶点颜色的网格。
  const wheel = resources.geo(new THREE.CylinderGeometry(1, 1, 1, 8));
  wheel.rotateZ(Math.PI / 2);
  const vehicles = [boatRed, boatBlue, walls[0]!].map((paint, i) => makeMobile(`road-car-${i + 1}`, mobilePaint, () => {
    box(roofEdge, 0, .20, 0, .71, .16, 1.48);
    box(paint, 0, .32, 0, .73, .22, 1.46);
    box(glass, 0, .49, -.12, .61, .18, .71);
    box(paint, 0, .605, -.14, .62, .09, .53);
    for (const side of [-1, 1]) {
      for (const axle of [-.46, .45]) append(wheel, roofEdge, side * .36, .142, axle, .095, .136, .136);
      box(frames, side * .24, .333, .734, .14, .072, .032);
      box(boatRed, side * .25, .322, -.735, .13, .057, .031);
    }
  }));

  const harborCircuit = new THREE.CatmullRomCurve3(([
    [50, 49], [73, 44], [88, 28], [95, 6], [102, -13], [118, -19],
    [130, -3], [127, 22], [115, 44], [91, 62], [64, 69], [48, 62],
  ] as const).map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  harborCircuit.arcLengthDivisions = 360;
  const vessels = [boatBlue, boatRed].map((paint, i) => makeMobile(`harbor-boat-${i + 1}`, mobilePaint, () => {
    const length = i === 0 ? 5.0 : 4.4, width = length * .34;
    append(hull, paint, 0, .22, 0, width, .92, length / 2);
    box(walls[0]!, 0, .78, -.16, width * .67, .66, length * .27);
    box(glass, 0, .87, -.16, width * .68, .27, length * .275);
    box(walls[0]!, 0, 1.14, -.16, width * .73, .14, length * .29);
    append(cylinder, frames, .13, 1.49, .03, .032, .62, .032);
    box(wood, 0, .52, length * .25, width * .68, .08, length * .20);
  }));
  const sailboats = [
    { x: -7.5, z: 78, length: 7.2, angle: -.48, phase: .7 },
    { x: 77.7, z: -13.4, length: 8.0, angle: .88, phase: 2.4 }
  ];
  const movingSails = sailboats.map((boat, i) => {
    const width = boat.length * .34;
    const mesh = makeMobile(`sailing-boat-${i + 1}`, mobilePaint, () => {
      append(hull, i === 0 ? boatBlue : boatRed, 0, .20, 0, width, .9, boat.length / 2);
      box(walls[0]!, 0, .60, boat.length * .16, width * .62, .40, boat.length * .22);
      box(glass, 0, .69, boat.length * .16, width * .58, .22, boat.length * .21);
      append(cylinder,frames,-.025,3.1,-boat.length*.13,.047,5.7,.047);
      append(sail,canvas,0,.3,-boat.length*.13,1,2.35,boat.length*.42);
    });
    mesh.position.set(boat.x, SEA + .24, boat.z);
    mesh.rotation.y = boat.angle;
    return mesh;
  });

  // 尾流仅叠加淡色窄纹，随同一环境时钟贴合水面的两组长波。
  const wakePaint = resources.mat(new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uDay: { value: 1 } },
    vertexShader: `varying vec2 vWake;
      uniform float uTime;
      void main() {
        vWake = uv;
        vec4 world = modelMatrix * vec4(position, 1.0);
        world.y += .16 * sin(world.x * .093 + world.z * .051 - uTime * .71)
          + .065 * sin(world.z * .17 - world.x * .061 - uTime * .93);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `varying vec2 vWake;
      uniform float uTime;
      uniform float uDay;
      void main() {
        float width = abs(vWake.x * 2.0 - 1.0);
        float reach = vWake.y;
        float ridge = abs(width - .52);
        float edge = 1.0 - smoothstep(.065, .18, ridge);
        float breaks = .53 + .47 * sin(reach * 36.0 - uTime * 3.8 + width * 5.0);
        float falloff = (1.0 - smoothstep(.28, 1.0, reach)) * smoothstep(.01, .13, reach);
        vec3 foam = mix(vec3(.13, .30, .39), vec3(.62, .80, .76), uDay);
        gl_FragColor = vec4(foam, edge * breaks * falloff * mix(.12, .46, uDay));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  const wakeGeometry = new THREE.PlaneGeometry(2, 1, 2, 12);
  wakeGeometry.rotateX(Math.PI / 2);
  const wakePosition = wakeGeometry.getAttribute('position');
  for (let i = 0; i < wakePosition.count; i++) {
    const reach = 1 - (wakePosition.getZ(i) + .5);
    wakePosition.setXYZ(i, wakePosition.getX(i) * (.63 + reach * 2.85), 0, 2 + reach * 12);
  }
  resources.geo(wakeGeometry);
  const wakes = vessels.map((_, i) => {
    const wake = new THREE.Mesh(wakeGeometry, wakePaint);
    wake.name = `boat-wake-${i + 1}`;
    group.add(wake);
    return wake;
  });
  group.userData.vehicleCount = vehicles.length;
  group.userData.vehiclePositions = vehicles.map(mesh => mesh.position);
  group.userData.movingBoatCount = vessels.length;
  group.userData.movingBoatPositions = vessels.map(mesh => mesh.position);
  group.userData.sailboatCount = sailboats.length;
  group.userData.sailboatPositions = movingSails.map(mesh => mesh.position);
  group.userData.mooredBoatCount = moorings.length;
  group.userData.mooredBoatPositions = moorings.map(({ mesh }) => mesh.position);

  const before = new THREE.Vector3(), after = new THREE.Vector3();
  const villageLength = villageLoop.getLength(), harborLength = harborCircuit.getLength();
  const routeSample = (curve: THREE.CatmullRomCurve3, phase: number, target: THREE.Vector3) =>
    curve.getPointAt(THREE.MathUtils.euclideanModulo(phase, 1), target);
  const swell = (x: number, z: number, time: number) =>
    .16 * Math.sin(x * .093 + z * .051 - time * .71) + .065 * Math.sin(z * .17 - x * .061 - time * .93);
  function updateEnvironment(time: number) {
    wakePaint.uniforms.uTime!.value = time;
    for (let i = 0; i < vehicles.length; i++) {
      const mesh = vehicles[i]!;
      const phase = time * 2.45 / villageLength + (i + .21) / vehicles.length;
      const routeU = THREE.MathUtils.euclideanModulo(phase, 1);
      const routeT = villageLoop.getUtoTmapping(routeU, routeU * villageLength);
      villageLoop.getPoint(routeT, mesh.position);
      routeSample(villageLoop, phase - .46 / villageLength, before);
      routeSample(villageLoop, phase + .46 / villageLength, after);
      const dx = after.x - before.x, dz = after.z - before.z, span = Math.hypot(dx, dz);
      const y0 = ground(before.x, before.z), y1 = ground(after.x, after.z);
      const { x, z } = mesh.position;
      const sx = -dz / span * .31, sz = dx / span * .31;
      const roll = Math.atan2(ground(x - sx, z - sz) - ground(x + sx, z + sz), .62);
      mesh.position.y = Math.max(ground(x, z), (y0 + y1) / 2) + streetClearance(routeT) + .022;
      mesh.rotation.set(-Math.atan2(y1 - y0, span), Math.atan2(dx, dz), roll, 'YXZ');
    }
    for (let i = 0; i < vessels.length; i++) {
      const mesh = vessels[i]!, wake = wakes[i]!;
      const phase = time * 3 / harborLength + .086 + .54 * i;
      routeSample(harborCircuit, phase, mesh.position);
      routeSample(harborCircuit, phase - .014, before);
      routeSample(harborCircuit, phase + .014, after);
      const { x, z } = mesh.position;
      const yaw = Math.atan2(before.x - after.x, before.z - after.z);
      mesh.position.y = SEA + swell(x, z, time) + .025 * Math.sin(time * 1.25 + i);
      mesh.rotation.set(Math.sin(time * .86 + i) * .016, yaw, Math.sin(time * 1.12 + i) * .029, 'YXZ');
      wake.position.set(x, SEA + .09, z);
      wake.rotation.y = yaw;
    }
    for (const { mesh, x, z, angle, phase } of moorings) {
      const drift = Math.sin(time * .66 + phase) * .085;
      mesh.position.set(x + drift, SEA + swell(x, z, time), z + drift * .61);
      mesh.rotation.set(.021 * Math.sin(time * .86 + phase), angle + .027 * Math.sin(time * .6 + phase),
        .043 * Math.sin(time * 1.04 + phase), 'YXZ');
    }
    for (let i = 0; i < sailboats.length; i++) {
      const { x, z, angle, phase } = sailboats[i]!;
      const sway = Math.sin(time * .43 + phase) * .19;
      const mesh = movingSails[i]!;
      mesh.position.set(x + Math.sin(time * .24 + phase) * .28, SEA + swell(x, z, time) + .24, z + Math.cos(time * .21 + phase) * .18);
      mesh.rotation.set(.025 * Math.sin(time * .69 + phase), angle + sway, .035 * Math.sin(time * .53 + phase), 'YXZ');
    }
  }

  for (const [i, u] of [-150, -124, -93, -67, -48, -26, -7, 17, 40, 62, 87, 111, 142, 162, 190, 218, 247, 281].entries()) {
    const p = streetPoint(u, 6.37);
    const height = 4.05 + random() * .63;
    append(cylinder, i % 3 === 0 ? wood : stone, p.x, p.y + height / 2, p.z, .068, height, .068);
    const { angle } = coastFrame(u, 6.37);
    box(roofEdge, p.x, p.y + height - .13, p.z, .81, .075, .092, angle);
    if (i % 3 === 0 || (u > 21 && u < 140 && i % 2 === 0)) {
      const tip = p.clone().add(new THREE.Vector3(-nx * .95, height - .47, -nz * .95));
      beam(roofEdge, p.clone().setY(tip.y + .1), tip.clone().setY(tip.y + .1), .055, .064);
      append(crown, light, tip.x, tip.y, tip.z, .2, .11, .2);
      lampPositions.push(tip);
    }
  }

  for (const [paint, batch] of batches) {
    const geometry = resources.geo(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(batch.normals, 3));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, paint);
    mesh.name = `town-static-${paint.color.getHexString()}`;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.userData.seaLevel = SEA;
  group.userData.observatoryFoundation = { x: 0, y: 24, z: 7, radius: SUMMIT_RADIUS, scale: OBSERVATORY_SCALE };
  const { minX, maxX, minZ, maxZ } = SCHOOL_BOUNDS;
  group.userData.schoolPlateau = {
    center: { x: SCHOOL_X, z: SCHOOL_Z }, ...SCHOOL_BOUNDS,
    contour: [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]],
    width: maxX - minX, depth: maxZ - minZ, y: SCHOOL_GROUND_Y, scale: SCHOOL_SCALE,
    profile: 'three-part-asymmetric-support',
    supportLocal: SCHOOL_SUPPORT_LOCAL, gridMargin: SCHOOL_GRID_MARGIN, feather: SCHOOL_FEATHER,
  };
  group.userData.harborCenter = { x: 58, y: SEA, z: 10 };
  group.userData.lampPositions = lampPositions.map(p => p.toArray());
  const shoreUs = [-2450, -1400, -800, -500, ...sampleRange(-280, 380, 12), 380, 600, 950, 1500, 2500];
  const shoreSamples = shoreUs.map(u => {
    let seaward = -38, inland = 0;
    for (let i = 0; i < 16; i++) {
      const depth = (seaward + inland) / 2, p = coastFrame(u, depth).center;
      if (ground(p.x, p.z) > SEA) inland = depth;
      else seaward = depth;
    }
    const p = coastFrame(u, (seaward + inland) / 2).center;
    return { x: p.x, z: p.z };
  });
  group.userData.shorelineSampleCount = shoreSamples.length;
  const beachCenter = coastFrame(MITO_U, -6).center;
  group.userData.landmarks = {
    yasudaya: { position: [innFrame.center.x, innBase, innFrame.center.z], along: MITO_U,
      form: 'two-storey timber-and-plaster wings, gray hipped tiles and lattice veranda' },
    mitoBeach: { position: [beachCenter.x, ground(beachCenter.x, beachCenter.z), beachCenter.z], along: MITO_U },
    nagahamaHarbor: { position: [58, SEA, 10], along: NAGAHAMA_U },
    nagaisakiSchool: { position: [SCHOOL_X, 17, SCHOOL_Z], along: along(SCHOOL_X, SCHOOL_Z), setting: 'compact campus terrace on the mainland hillside' },
    schoolApproach: climbPoints.map(p => [p.x, ground(p.x, p.z), p.z]),
    relation: 'Mito beach faces Yasudaya across the coastal road; Nagahama harbor lies along the shore toward the elevated school site; postcard and school share that site.',
    interpretation: 'Locally inspired landscape with compressed distances and rotated view; not surveyed scale or compass geometry. View-O belongs to Numazu Port and is excluded.',
    waterlineDepth: WATERLINE_DEPTH,
  };

  function update(daylight: number, sunset: number) {
    const day = clamp01(daylight), dusk = clamp01(sunset);
    wakePaint.uniforms.uDay!.value = day;
    for (const entry of palette) {
      entry.material.color.copy(entry.afternoon).lerp(entry.evening, dusk).lerp(entry.night, 1 - day);
      entry.material.emissiveIntensity = entry.glow * (.12 + dusk * .48 + (1 - day) * .4);
    }
  }
  update(1, 0);
  updateEnvironment(0);
  scene.add(group);
  group.updateMatrixWorld(true);
  return { group, occluders, shoreSamples, update, updateEnvironment,
    inn: { group: innGroup, origin: innGroup.position.clone(), angle: innFrame.angle, base: innBase,
      exteriorPosition: innExteriorPosition, exteriorFocus: innExteriorFocus } };
}
