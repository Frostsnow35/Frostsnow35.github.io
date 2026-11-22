import * as THREE from 'three';

type InnResources = {
  geo: <T extends THREE.BufferGeometry>(geometry: T) => T;
  mat: <T extends THREE.Material>(material: T) => T;
};

type Part = {
  position: [number, number, number];
  scale: [number, number, number];
  rotation?: [number, number, number];
  color?: THREE.ColorRepresentation;
};

type ImageCorners = {
  topLeft: THREE.Vector3;
  topRight: THREE.Vector3;
  bottomLeft: THREE.Vector3;
  bottomRight: THREE.Vector3;
};

export type InnMemory = {
  group: THREE.Group;
  /** 世界坐标；对应 imageAspect，窄屏使用 getCameraPosition(aspect)。 */
  cameraPosition: THREE.Vector3;
  cameraFocus: THREE.Vector3;
  cameraFov: number;
  imageAspect: number;
  getCameraPosition: (viewportAspect: number) => THREE.Vector3;
  character: {
    /** 以下全部为 group 本地坐标；透明 PNG 保留完整 2800×1260 原始画布。 */
    center: THREE.Vector3;
    width: number;
    height: number;
    quaternion: THREE.Quaternion;
    corners: ImageCorners;
    imageToLocal: (u: number, v: number) => THREE.Vector3;
  };
  updateEnvironment: (time: number, strength?: number) => void;
};

export function createInnMemory(resources: InnResources, origin: THREE.Vector3, angle: number): InnMemory {
  const { geo, mat } = resources;
  const group = new THREE.Group();
  group.name = 'inn-memory';
  group.position.copy(origin);
  group.rotation.y = angle;
  group.visible = true;

  // 人物画幅与相机感光面平行，而不是竖直贴在庭院里；原图座位落在真实木地板上。
  const cameraFov = 46;
  const width = 9.6, height = 4.32, imageAspect = 1080 / 486;
  const floorY = .55;
  const cameraNormal = new THREE.Vector3(0, 2, 7).normalize();
  const imageUp = new THREE.Vector3(0, 7, -2).normalize();
  const center = new THREE.Vector3(0, floorY + (.955 - .5) * height * imageUp.y, 0);
  const planeQuaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.atan2(2, 7));
  const cameraDistance = height / (2 * Math.tan(THREE.MathUtils.degToRad(cameraFov / 2)));
  const imageToLocal = (u: number, v: number) => center.clone()
    .add(new THREE.Vector3((u - .5) * width, 0, 0))
    .addScaledVector(imageUp, (.5 - v) * height);
  const corners: ImageCorners = {
    topLeft: imageToLocal(0, 0), topRight: imageToLocal(1, 0),
    bottomLeft: imageToLocal(0, 1), bottomRight: imageToLocal(1, 1),
  };
  group.updateMatrixWorld(true);
  const cameraFocus = group.localToWorld(center.clone());
  const getCameraPosition = (viewportAspect: number) => {
    const aspect = Number.isFinite(viewportAspect) && viewportAspect > 0 ? viewportAspect : imageAspect;
    return group.localToWorld(center.clone().addScaledVector(cameraNormal, cameraDistance * Math.max(1, imageAspect / aspect)));
  };
  const cameraPosition = getCameraPosition(imageAspect);
  group.userData.imageFrame = { width: 2800, height: 1260, fov: cameraFov, coordinates: 'character:local,camera:world' };

  const environmentTime = { value: 0 };
  const environmentStrength = { value: 1 };
  const deckAngle = Math.atan(.62), c = Math.cos(deckAngle), s = Math.sin(deckAngle);
  const surface = (color: string, roughness = .94, glow = .055) => {
    const result = mat(new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, emissive: color, emissiveIntensity: glow }));
    return result;
  };
  const wood = surface('#b77836');
  const woodLight = surface('#e2ac5b');
  const woodDark = surface('#674329');
  const undercroft = surface('#473629');
  const sand = surface('#eeeee3', 1, .11);
  const stone = surface('#929da3');
  const plaster = surface('#e2e9e3');
  const wallCap = surface('#667b7d');
  const paper = surface('#c4e1e6', .98, .17);
  const tatami = surface('#aabf63');
  const tatamiEdge = surface('#596a3f');
  const bark = surface('#79694a');
  const foliage = surface('#ffffff', .96, .09);
  const lawn = surface('#a0c843', 1, .08);
  const tray = surface('#442d26', .87);
  const clearGlass=mat(new THREE.MeshStandardMaterial({color:'#d6edf0',roughness:.22,transparent:true,opacity:.28,depthWrite:false}));
  const blueLid=surface('#82bdd8',.5,.12);
  const ice=mat(new THREE.MeshStandardMaterial({color:'#e5f7f3',roughness:.3,transparent:true,opacity:.58,depthWrite:false}));
  const tea = surface('#c47e20', .37, .12);
  const watermelon = surface('#ef5447', .87, .09);
  const rind = surface('#4e934b');
  const pith = surface('#e5e9b4');
  const seeds = surface('#503a30');

  // 程序化笔触共用实例前的本地坐标，不产生纹理或额外的 dispose 责任。
  const painted = (target: THREE.MeshStandardMaterial, kind: 'wood' | 'sand' | 'wall' | 'tatami' | 'leaves') => {
    target.onBeforeCompile = shader => {
      shader.uniforms.uInnTime = environmentTime;
      shader.uniforms.uInnStrength = environmentStrength;
      shader.vertexShader = `
        varying vec3 vInnPaint;
        uniform float uInnTime;
        uniform float uInnStrength;
        ${shader.vertexShader}`.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vec4 innPosition = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            innPosition = instanceMatrix * innPosition;
          #endif
          vInnPaint = innPosition.xyz;
          ${kind === 'leaves' ? `
          #ifdef USE_INSTANCING
            vec3 innCenter = instanceMatrix[3].xyz;
            float innPhase = innCenter.x * .83 + innCenter.z * .61;
            float innWind = sin(uInnTime * .77 + innPhase) + .24 * sin(uInnTime * 1.31 + innPhase * 1.8);
            vec3 innOffset = vec3(innWind * .055, sin(uInnTime * .59 + innPhase) * .012, innWind * .024)
              * smoothstep(.2, 3.8, innCenter.y) * uInnStrength;
            transformed += vec3(
              dot(instanceMatrix[0].xyz, innOffset) / dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz),
              dot(instanceMatrix[1].xyz, innOffset) / dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz),
              dot(instanceMatrix[2].xyz, innOffset) / dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)
            );
          #endif` : ''}
        `);
      const grain = kind === 'wood' ? `
        float alongBoard = vInnPaint.x * ${c.toFixed(8)} - (vInnPaint.z + 1.0) * ${s.toFixed(8)};
        float acrossBoard = vInnPaint.x * ${s.toFixed(8)} + (vInnPaint.z + 1.0) * ${c.toFixed(8)};
        float grainPhase = acrossBoard * 148.0 + sin(alongBoard * 2.3 + acrossBoard * 9.0) * .8;
        float fineGrain = sin(grainPhase) * sin(grainPhase * .47 + alongBoard * .6);
        float grainAA = 1.0 - smoothstep(.45, 2.3, fwidth(grainPhase));
        diffuseColor.rgb *= .97 + .035 * fineGrain * grainAA + .035 * sin(acrossBoard * 14.0 + alongBoard * .4);
      ` : kind === 'tatami' ? `
        float weavePhase = vInnPaint.z * 230.0;
        float weaveAA = 1.0 - smoothstep(.5, 2.0, fwidth(weavePhase));
        diffuseColor.rgb *= .97 + .035 * sin(weavePhase) * weaveAA + .02 * sin(vInnPaint.x * 57.0);
      ` : `
        float wash = sin(vInnPaint.x * 2.9 + sin(vInnPaint.z * 3.1)) * sin(vInnPaint.y * 4.7 + vInnPaint.z * 2.0);
        float grainPhase = (vInnPaint.x + vInnPaint.y * 1.7 + vInnPaint.z * .61) * ${kind === 'sand' ? '157.0' : '36.0'};
        float grainAA = 1.0 - smoothstep(.5, 2.0, fwidth(grainPhase));
        diffuseColor.rgb *= .97 + wash * ${kind === 'leaves' ? '.075' : '.025'} + sin(grainPhase) * grainAA * .025;
      `;
      shader.fragmentShader = `varying vec3 vInnPaint;\n${shader.fragmentShader}`
        .replace('#include <color_fragment>', `#include <color_fragment>\n${grain}`);
    };
    target.customProgramCacheKey = () => `inn-memory-painted-${kind}-v1`;
  };
  for (const m of [wood, woodLight, woodDark]) painted(m, 'wood');
  painted(sand, 'sand');
  painted(plaster, 'wall');
  painted(stone, 'wall');
  painted(tatami, 'tatami');
  painted(foliage, 'leaves');

  const cube = geo(new THREE.BoxGeometry(1, 1, 1));
  const cylinder = geo(new THREE.CylinderGeometry(1, 1, 1, 12));
  const sphere = geo(new THREE.SphereGeometry(1, 12, 8));
  const crown = geo(new THREE.IcosahedronGeometry(1, 1));
  const rock = geo(new THREE.IcosahedronGeometry(1, 0));
  const disc = geo(new THREE.CircleGeometry(1, 24));
  disc.rotateX(-Math.PI / 2);
  const handle = geo(new THREE.TorusGeometry(1, .16, 6, 20, Math.PI * 1.65));
  const batches = new Map<THREE.BufferGeometry, Map<THREE.Material, Part[]>>();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, part: Part) => {
    let materials = batches.get(geometry);
    if (!materials) { materials = new Map(); batches.set(geometry, materials); }
    let parts = materials.get(material);
    if (!parts) { parts = []; materials.set(material, parts); }
    parts.push(part);
  };
  const box = (m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, color?: THREE.ColorRepresentation) =>
    add(cube, m, { position: [x, y, z], scale: [w, h, d], rotation: [0, ry, 0], color });
  const blob = (geometry: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, color?: THREE.ColorRepresentation, ry = 0) =>
    add(geometry, m, { position: [x, y, z], scale: [w, h, d], rotation: [0, ry, 0], color });
  const beam = (a: THREE.Vector3, b: THREE.Vector3, radius: number, m = bark) => {
    const mid = a.clone().add(b).multiplyScalar(.5);
    const rotation = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    add(cylinder, m, { position: [mid.x, mid.y, mid.z], scale: [radius, a.distanceTo(b), radius], rotation: [rotation.x, rotation.y, rotation.z] });
  };
  const noise = (n: number) => { const value = Math.sin(n * 127.1 + 311.7) * 43758.5453; return value - Math.floor(value); };
  const deckPoint = (along: number, across: number, y = floorY) => new THREE.Vector3(c * along + s * across, y, -1 - s * along + c * across);
  const deckBox = (m: THREE.Material, along: number, across: number, y: number, w: number, h: number, d: number, color?: THREE.ColorRepresentation) => {
    const p = deckPoint(along, across, y);
    box(m, p.x, p.y, p.z, w, h, d, deckAngle, color);
  };
  const footprint: Array<[number, number]> = [[-6.45, -6.9], [6.45, -6.9], [6.45, 4.9], [-6.45, 4.9]];
  const deckPolygon: Array<[number, number]> = [];
  for (let i = 0; i < footprint.length; i++) {
    const a = footprint[i]!, b = footprint[(i + 1) % footprint.length]!;
    const da = s * a[0] + c * (a[1] + 1), db = s * b[0] + c * (b[1] + 1);
    if (da >= 0) deckPolygon.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      deckPolygon.push([THREE.MathUtils.lerp(a[0], b[0], t), THREE.MathUtils.lerp(a[1], b[1], t)]);
    }
  }
  const slabShape = new THREE.Shape(deckPolygon.map(([x, z]) => new THREE.Vector2(x, -z)));
  const slabGeometry = geo(new THREE.ExtrudeGeometry(slabShape, { depth: .4, bevelEnabled: false }));
  slabGeometry.rotateX(-Math.PI / 2);
  const slab = new THREE.Mesh(slabGeometry, undercroft);
  slab.name = '与旅馆地基相连的斜向缘侧';
  slab.position.y = .115;
  slab.receiveShadow = true;
  group.add(slab);
  box(sand, 0, -.075, -1, 12.9, .15, 11.8);

  // 板缝沿原图斜向廊沿展开；每种材质只提交一次实例绘制。
  for (let row = 0; row < 28; row++) {
    const across = .145 + row * .29;
    const minAlong = Math.max((-6.39 - s * across) / c, (c * across - 5.84) / s) + .11;
    const maxAlong = Math.min((6.39 - s * across) / c, (c * across + 5.84) / s) - .11;
    if (maxAlong <= minAlong) continue;
    const tint = new THREE.Color().setRGB(1, .91 + noise(row + 11) * .09, .79 + noise(row + 23) * .15);
    deckBox(wood, (minAlong + maxAlong) / 2, across, .533, maxAlong - minAlong, .034, .279, tint);
    for (let joint = Math.ceil(minAlong / 2.6); joint * 2.6 < maxAlong; joint++) {
      const along = joint * 2.6 + (row % 3) * .38;
      if (along < minAlong + .08 || along > maxAlong - .08) continue;
      deckBox(woodDark, along, across, .5505, .009, .001, .277);
      for (const offset of [-.105, .105]) {
        const p = deckPoint(along + .045, across + offset, .552);
        blob(disc, woodDark, p.x, p.y, p.z, .009, 1, .009);
      }
    }
  }
  deckBox(woodLight, 0, .015, .53, 14.85, .07, .11);
  deckBox(woodDark, 0, -.016, .3, 14.85, .39, .075);
  // 右侧和室保持真实进深，地板与门轨同高衔接。
  box(woodDark, 4.72, .6, 2.55, 3.34, .1, 4.6);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const x = 3.88 + col * 1.63, z = .98 + row * 1.53;
      box(tatami, x, .662, z, 1.59, .035, 1.49);
      for (const dx of [-.79, .79]) box(tatamiEdge, x + dx, .684, z, .035, .009, 1.49);
    }
  }
  for (const across of [3.1, 3.18, 3.28]) deckBox(woodLight, 3.87, across, .634, 3.3, .08, .035);
  const post = (x: number, z: number, h: number, w: number) => {
    box(woodDark, x, floorY + h / 2, z, w, h, w);
    box(woodLight, x - w * .37, floorY + h / 2, z + w * .505, w * .18, h, .012);
    box(wood, x + w * .11, floorY + h / 2, z + w * .51, w * .69, h, .013);
    box(stone, x, .18, z, w * 1.12, .25, w * 1.12);
  };
  post(-3.48, .92, 5, .55);
  post(2.35, -2.457, 4.75, .35);
  const innerPost = deckPoint(2.32, 3.2);
  post(innerPost.x, innerPost.z, 4.8, .23);
  deckBox(woodDark, .25, .02, 5.22, 14.3, .25, .28);
  deckBox(woodLight, .25, .15, 5.08, 14.3, .065, .06);

  // 障子仅占画面右缘，纸面与木格分层，透明人物伸手区域保持通透。
  for (let panel = 0; panel < 2; panel++) {
    const along = 3.12 + panel * 1.56;
    deckBox(woodDark, along, 3.21, 2.56, 1.52, 3.82, .105);
    deckBox(wood, along, 3.275, 1.24, 1.44, 1.15, .025);
    deckBox(paper, along, 3.278, 3.12, 1.4, 2.35, .025);
    for (const dx of [-.755, -.25, .25, .755]) deckBox(woodDark, along + dx, 3.31, 3.12, .04, 2.43, .045);
    for (const y of [1.91, 2.53, 3.16, 3.79, 4.34]) deckBox(woodDark, along, 3.31, y, 1.52, .039, .045);
    deckBox(woodLight, along, 3.31, 1.86, 1.54, .07, .055);
  }

  box(plaster, 0, 1.5, -6.78, 12.85, 3, .18);
  box(wallCap, 0, 3.025, -6.78, 12.9, .095, .28);
  for (const x of [-6.27, -3.1, .07, 3.24, 6.27]) {
    box(wallCap, x, 1.55, -6.665, .065, 2.9, .04);
  }
  box(wallCap, 0, 2.43, -6.65, 12.7, .055, .045);
  for (const side of [-1, 1]) {
    box(plaster, side * 6.36, 1.04, -4.1, .16, 2.08, 5.3);
    box(wallCap, side * 6.36, 2.1, -4.1, .24, .065, 5.35);
  }
  const greenColors = ['#69a84f', '#78b94c', '#93c55b', '#a7ce65', '#5b9f57'];
  const shrub = (x: number, z: number, radius: number, seed: number) => {
    blob(sphere, lawn, x, .045, z, radius * 1.45, .14, radius * 1.22);
    for (let i = 0; i < 13; i++) {
      const theta = i * 2.399, r = Math.sqrt(noise(seed + i * 11)) * radius * .65;
      const size = radius * (.28 + noise(seed + i * 7) * .22);
      blob(crown, foliage, x + Math.cos(theta) * r, .22 + size * .6, z + Math.sin(theta) * r * .67,
        size, size * .83, size * .9, greenColors[Math.floor(noise(seed + i * 5) * greenColors.length)], theta);
    }
  };
  shrub(-4.25, -4.45, 1.03, 31);
  shrub(-2.35, -4.76, .92, 51);
  shrub(.03, -5.24, .67, 71);
  shrub(3.62, -4.97, .75, 91);
  shrub(5.08, -3.86, .72, 111);
  shrub(-5.66, -.96, .55, 131);

  // 踏石为独立厚度的低多边形实体，不与白砂或木廊共面。
  const steppingStones = [[-3.66, -.65, .57, .1, .38], [-4.08, -2.55, .54, .11, .35], [-4.15, -4.27, .44, .095, .27]] as const;
  steppingStones.forEach(([x, z, w, h, d], i) => {
    blob(rock, stone, x, h * .45, z, w, h, d, '#d5dfd8', i * .7);
  });
  for (const [x, z, w, h, d, ry] of [
    [-1.83, -5.91, .51, 1.47, .47, .3], [-.98, -5.81, .43, 1.78, .39, -.2],
    [-2.52, -5.88, .45, .91, .46, .7], [4.69, -4.62, .61, 1.51, .51, .2],
    [5.4, -4.33, .41, .93, .39, -.5], [4.02, -4.77, .35, .76, .35, -.2],
  ]) blob(rock, stone, x!, h! * .48, z!, w!, h!, d!, '#c9cedf', ry!);

  const pine = (x: number, z: number, h: number, seed: number) => {
    const root = new THREE.Vector3(x, .02, z);
    const elbow = new THREE.Vector3(x + .27, h * .52, z + .1);
    const tip = new THREE.Vector3(x + .08, h * .9, z - .04);
    beam(root, elbow, .105);
    beam(elbow, tip, .065);
    for (let tier = 0; tier < 4; tier++) {
      const side = tier % 2 ? 1 : -1;
      const fork = root.clone().lerp(tip, .49 + tier * .13);
      const branchTip = fork.clone().add(new THREE.Vector3(side * (.9 - tier * .16), .23, .18 * Math.sin(tier + seed)));
      beam(fork, branchTip, .037 - tier * .004);
      for (let i = 0; i < 9; i++) {
        const theta = i * 2.399;
        const spread = .3 + noise(seed + i * 13 + tier) * .3;
        blob(crown, foliage, branchTip.x + Math.cos(theta) * spread, branchTip.y + .05 + noise(seed + i) * .2,
          branchTip.z + Math.sin(theta) * spread * .6, .36 + noise(seed + i * 3) * .16, .18 + noise(seed + i * 5) * .08, .31,
          greenColors[(i + tier) % greenColors.length], theta);
      }
    }
  };
  pine(-4.35, -5.75, 3.73, 171);
  pine(-.64, -6.02, 4.4, 211);
  pine(4.97, -5.59, 4.34, 251);
  // 围墙外的层叠树冠遮住海平线，把近景收束在原图的封闭庭院。
  for(let tree=0;tree<15;tree++){
    const x=-10+tree*1.4,z=-8.5-noise(tree+641)*1.0,top=4.3+noise(tree+601)*1.3;
    beam(new THREE.Vector3(x,.1,z),new THREE.Vector3(x+.15,top-.4,z),.085);
    for(let leaf=0;leaf<21;leaf++){
      const theta=leaf*2.399,r=Math.sqrt(noise(tree*31+leaf+701))*1.15;
      const size=.45+noise(tree*37+leaf+811)*.42;
      blob(sphere,foliage,x+Math.cos(theta)*r,top-.9+noise(tree*41+leaf+911)*1.65,z+Math.sin(theta)*r*.6,size,size*.8,size*.7,['#4a8b69','#5a9f71','#70b67c','#8cc488','#74b89b'][(tree+leaf)%5]);
    }
  }
  const gardenFill=new THREE.HemisphereLight('#e6f4ff','#8b955e',.65);group.add(gardenFill);

  // 茶盘独立在人物右手下方，杯、壶、西瓜均有体积且参与深度测试。
  const trayX = 3.16, trayZ = -.98;
  const teaPoint = (x: number, z: number, y: number) => new THREE.Vector3(trayX + c * x + s * z, y, trayZ - s * x + c * z);
  const trayBox = (m: THREE.Material, x: number, z: number, y: number, w: number, h: number, d: number) => {
    const p = teaPoint(x, z, y);
    box(m, p.x, p.y, p.z, w, h, d, deckAngle);
  };
  trayBox(tray, 0, 0, .594, 1.55, .068, .89);
  for (const x of [-.75, .75]) trayBox(woodLight, x, 0, .654, .032, .054, .86);
  for (const z of [-.42, .42]) trayBox(woodLight, 0, z, .654, 1.52, .054, .03);
  for (const [x, z] of [[.01, .18], [.51, .16]]) {
    const p = teaPoint(x!, z!, .811);
    blob(cylinder, clearGlass, p.x, p.y, p.z, .136, .355, .136);
    blob(cylinder, tea, p.x, .78, p.z, .116, .266, .116);
    blob(cylinder, clearGlass, p.x, .644, p.z, .14, .016, .14);
    box(ice,p.x-.045,.922,p.z,.06,.045,.06,.3);
    box(ice,p.x+.032,.913,p.z-.02,.055,.05,.055,-.4);
  }
  const pitcher=teaPoint(.3,-.22,1.07);
  blob(cylinder,clearGlass,pitcher.x,pitcher.y,pitcher.z,.205,.84,.205);
  blob(cylinder,tea,pitcher.x,1.015,pitcher.z,.177,.7,.177);
  blob(cylinder,blueLid,pitcher.x,1.51,pitcher.z,.225,.075,.225);
  blob(cylinder,blueLid,pitcher.x,1.46,pitcher.z,.21,.025,.21);
  const handlePoint = teaPoint(.54, -.22, 1.19);
  add(handle,blueLid,{position:[handlePoint.x,handlePoint.y,handlePoint.z],scale:[.14,.30,.14],rotation:[0,deckAngle,0]});

  const triangle = (w: number, h: number) => {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(0, h); shape.closePath();
    return geo(new THREE.ExtrudeGeometry(shape, { depth: .055, bevelEnabled: false }));
  };
  const rindSlice = triangle(.29, .43), pithSlice = triangle(.263, .395), redSlice = triangle(.235, .355);
  for (let i = 0; i < 3; i++) {
    const p = teaPoint(-.53 + i * .18, .1 - i * .07, .636);
    const rotation: [number, number, number] = [0, deckAngle + .12 * (i - 1), 0];
    for (const [geometry, material, lift, forward] of [
      [rindSlice, rind, 0, 0], [pithSlice, pith, .017, .002], [redSlice, watermelon, .033, .004],
    ] as const) {
      add(geometry, material, { position: [p.x + Math.sin(rotation[1]) * forward, p.y + lift, p.z + Math.cos(rotation[1]) * forward], scale: [1, 1, 1], rotation });
    }
    for (let j = 0; j < 4; j++) {
      const x = j % 2 ? .045 : -.045, y = .11 + Math.floor(j / 2) * .1;
      const q = p.clone().add(new THREE.Vector3(x, y, .063).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotation[1]));
      blob(sphere, seeds, q.x, q.y, q.z, .009, .02, .005, undefined, rotation[1]);
    }
  }

  const contactMaterial = mat(new THREE.MeshBasicMaterial({ color: '#62442a', transparent: true, opacity: .15, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  const contact = imageToLocal(.51, .932);
  blob(disc, contactMaterial, contact.x - .15, .553, contact.z + .045, 1.06, 1, .26);
  blob(disc, contactMaterial, trayX, .553, trayZ, .91, 1, .51);

  const dappleMaterial = mat(new THREE.ShaderMaterial({
    uniforms: { uInnTime: environmentTime, uInnStrength: environmentStrength },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: `
      uniform float uInnTime;
      uniform float uInnStrength;
      varying vec2 vInnUv;
      varying float vInnDapple;
      void main() {
        vInnUv = uv;
        vec4 p = instanceMatrix * vec4(position, 1.0);
        float phase = instanceMatrix[3].x * .83 + instanceMatrix[3].z * .61;
        float wind = sin(uInnTime * .77 + phase) + .24 * sin(uInnTime * 1.31 + phase * 1.8);
        p.xz += vec2(.055, .024) * wind * uInnStrength;
        vInnDapple = .12 + .022 * sin(uInnTime * .59 + phase) * uInnStrength;
        gl_Position = projectionMatrix * modelViewMatrix * p;
      }
    `,
    fragmentShader: `
      varying vec2 vInnUv;
      varying float vInnDapple;
      void main() {
        float radius = length(vInnUv * 2.0 - 1.0);
        float alpha = (1.0 - smoothstep(.1, 1.0, radius)) * vInnDapple;
        gl_FragColor = vec4(1.0, .91, .63, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  for (let i = 0; i < 20; i++) {
    const along = -4.1 + noise(i + 391) * 9.2, across = .25 + noise(i + 431) * 2.7;
    const p = deckPoint(along, across, .555);
    if (p.x < -5.9 || p.x > 5.9 || p.z > 4.5) continue;
    blob(disc, dappleMaterial, p.x, p.y, p.z, .12 + noise(i + 457) * .28, 1, .06 + noise(i + 479) * .14);
  }

  const dummy = new THREE.Object3D(), tint = new THREE.Color();
  const instanceNames = new Map<THREE.Material, string>([
    [wood, '木廊横向板与门柱'], [woodLight, '门轨和木缘高光'], [woodDark, '木格与板缝'],
    [foliage, '微风中的鲜绿灌木与松冠'], [stone, '庭院岩组和踏石'], [dappleMaterial, '随枝冠缓动的木廊光斑'],
  ]);
  batches.forEach((materials, geometry) => materials.forEach((parts, material) => {
    const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
    mesh.name = instanceNames.get(material) ?? '旅馆内部静态合批';
    parts.forEach((part, i) => {
      dummy.position.set(...part.position);
      dummy.scale.set(...part.scale);
      dummy.rotation.set(...(part.rotation ?? [0, 0, 0]));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (material !== dappleMaterial) mesh.setColorAt(i, tint.set(part.color ?? '#ffffff'));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // 场景自带接触阴影；移动树冠不复用静态阴影贴图，避免风影分离。
    mesh.castShadow = material !== foliage && !material.transparent;
    mesh.receiveShadow = !material.transparent;
    mesh.computeBoundingSphere();
    if (material === foliage || material === dappleMaterial) mesh.boundingSphere!.radius += .11;
    if (material.transparent) mesh.renderOrder = 1;
    group.add(mesh);
  }));
  const breezeState = { time: 0, strength: 1, displacement: .09 };
  group.userData.breeze = breezeState;
  const updateEnvironment = (time: number, strength = 1) => {
    environmentTime.value = Number.isFinite(time) ? time : 0;
    environmentStrength.value = THREE.MathUtils.clamp(Number.isFinite(strength) ? strength : 0, 0, 1);
    breezeState.time = environmentTime.value;
    breezeState.strength = environmentStrength.value;
  };

  return {
    group, cameraPosition, cameraFocus, cameraFov, imageAspect, getCameraPosition,
    character: { center, width, height, quaternion: planeQuaternion, corners, imageToLocal },
    updateEnvironment,
  };
}
