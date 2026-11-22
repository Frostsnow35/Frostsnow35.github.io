import * as THREE from 'three';

type SchoolResources = {
  geo: <T extends THREE.BufferGeometry>(geometry: T) => T;
  mat: <T extends THREE.Material>(material: T) => T;
};

type Part = {
  position: [number, number, number];
  scale: [number, number, number];
  rotation?: [number, number, number];
  color?: THREE.ColorRepresentation;
};

export const MEMORY_SCALE = .48;
export const MEMORY_ORIGIN = [65, 17, -125] as const;

export function createMemorySchool(scene: THREE.Scene, resources: SchoolResources): {
  group: THREE.Group;
  forecourt: THREE.Group;
  update: (sunset: number, daylight?: number) => void;
  updateEnvironment: (time: number, strength?: number) => void;
} {
  const { geo, mat } = resources;
  const group = new THREE.Group();
  group.name = 'memory-school';
  group.position.set(...MEMORY_ORIGIN);
  group.scale.setScalar(MEMORY_SCALE);
  group.visible = false;
  scene.add(group);
  const forecourt = new THREE.Group();
  forecourt.name = 'memory-forecourt';
  forecourt.position.set(...MEMORY_ORIGIN);
  forecourt.scale.setScalar(MEMORY_SCALE);
  scene.add(forecourt);

  const palette: Array<{ material: THREE.MeshStandardMaterial; day: THREE.Color; dusk: THREE.Color }> = [];
  const material = (day: string, dusk: string, roughness = .92, metalness = 0) => {
    const result = mat(new THREE.MeshStandardMaterial({ color: day, roughness, metalness }));
    palette.push({ material: result, day: new THREE.Color(day), dusk: new THREE.Color(dusk) });
    return result;
  };
  const brick = material('#b88560', '#b77d65');
  const mortar = material('#95745b', '#906956');
  const ivory = material('#e6d7bf', '#dfbcae');
  const wall = material('#cbbfa8', '#c6a291');
  const roof = material('#55443b', '#5b4247');
  const recess = material('#51443e', '#5e444b');
  const soffit = material('#a18d77', '#a27d75');
  const brickEdge = material('#a47455', '#99674f');
  const glass = material('#718481', '#977d81', .47, .12);
  const glassWarm = material('#b6aa8b', '#d5a181', .55, .07);
  const frames = material('#c6bca5', '#c6aa9b', .76);
  const rails = material('#eee5ce', '#ead1bd', .7, .1);
  const bark = material('#6c5347', '#72535a');
  const foliage = material('#fff8f5', '#f0c4c6');
  const greenFoliage = material('#e6edc6', '#d1bd99');
  foliage.emissive.set('#f0bab4');
  foliage.emissiveIntensity = .16;
  greenFoliage.emissive.set('#aeb989');
  greenFoliage.emissiveIntensity = .10;
  const gateStone = material('#efeee6', '#dbbdb2');
  const paving = material('#e1cbb0', '#d5b3a1');
  const curb = material('#b6a994', '#bca092');
  const bronze = material('#aa8f82', '#ac8b91', .7, .18);
  const entranceWall = material('#eddfa1', '#d5b48d');
  const entranceGlass = material('#aebdb2', '#9f9290', .34, .12);
  const glassJoint = material('#d6d7bf', '#beb0a0', .7);
  const crestBlue = material('#293f70', '#3c4165', .72);
  const crestWhite = material('#f4faf6', '#eadcd3', .8);
  const crestRim = material('#9cafbb', '#9d98a5', .63, .12);
  const crestAqua = material('#a0d6df', '#8eb5bd', .8);
  const crestPale = material('#d8edf0', '#b8c8c9', .8);
  const citrus = material('#f4c91c', '#deb03a', .7);
  const citrusLight = material('#ffe36a', '#e6c069', .76);
  const leafGreen = material('#80bb49', '#83934c', .85);
  const leafVein = material('#bddc80', '#a9b17a', .9);
  const roofTile = material('#aa7b63', '#a27369');
  const tableStone = material('#d4c8ae', '#d4bca8', .92);
  const tableTop = material('#e7d9c1', '#e4c9b4', .84);
  const forecourtGround = material('#cbbca4', '#cbb09a', 1);
  const forecourtStone = material('#d9cbb5', '#d2b49f', .96);
  const fallenPetals = material('#fff8f5', '#efc6c4');
  const environmentTime = { value: 0 };
  const environmentStrength = { value: 0 };
  const dustLight = { value: 1 };
  const petalDay = new THREE.Color('#fff1e9');
  const petalDusk = new THREE.Color('#f5b5a9');
  const petalTint = { value: petalDay.clone() };
  const windBounds = .9;
  const breezeState = {
    time: 0, strength: 0, crownDisplacement: .68, boundsPadding: windBounds,
    petalCount: 18, dustCount: 44,
  };
  group.userData.breeze = breezeState;
  const breezeField = `
    float schoolBreeze(vec2 center) {
      float phase = center.x * 0.045 + center.y * 0.035;
      return sin(uSchoolTime * 0.83 + phase)
        + 0.28 * sin(uSchoolTime * 1.41 + phase * 1.7);
    }
  `;

  // 树冠与绘制枝影共用缓起缓落的风场，顶端摆幅在停滚几秒内可见。
  const windVertex = `
    #include <begin_vertex>
    #ifdef USE_INSTANCING
      vec3 crownCenter = instanceMatrix[3].xyz;
      float crownPhase = crownCenter.x * 0.045 + crownCenter.z * 0.035;
      float breeze = schoolBreeze(crownCenter.xz);
      float crownWeight = smoothstep(4.0, 14.0, crownCenter.y);
      vec3 windOffset = vec3(breeze * 0.48, sin(uSchoolTime * 0.71 + crownPhase) * 0.045, breeze * 0.20)
        * crownWeight * uSchoolStrength;
      transformed += vec3(
        dot(instanceMatrix[0].xyz, windOffset) / dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz),
        dot(instanceMatrix[1].xyz, windOffset) / dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz),
        dot(instanceMatrix[2].xyz, windOffset) / dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)
      );
    #endif
  `;
  const applyWind = (target: THREE.Material) => {
    target.onBeforeCompile = (shader) => {
      shader.uniforms.uSchoolTime = environmentTime;
      shader.uniforms.uSchoolStrength = environmentStrength;
      shader.vertexShader = `uniform float uSchoolTime;\nuniform float uSchoolStrength;\n${breezeField}\n${shader.vertexShader}`
        .replace('#include <begin_vertex>', windVertex);
      if (target === foliage || target === greenFoliage) {
        shader.vertexShader = `varying vec3 vCrownPaint;\n${shader.vertexShader}`
          .replace('#include <project_vertex>', `
            vec4 crownPaint = vec4(position, 1.0);
            #ifdef USE_INSTANCING
              crownPaint = instanceMatrix * crownPaint;
            #endif
            vCrownPaint = crownPaint.xyz;
            #include <project_vertex>
          `);
        shader.fragmentShader = `varying vec3 vCrownPaint;\n${shader.fragmentShader}`
          .replace('#include <color_fragment>', `
            #include <color_fragment>
            float brush = sin(vCrownPaint.x * 8.3 + sin(vCrownPaint.z * 4.7))
              * sin(vCrownPaint.y * 6.1 + vCrownPaint.z * 2.9);
            float wash = sin(vCrownPaint.x * 1.7 + vCrownPaint.y * 2.1 - vCrownPaint.z * 1.3);
            float fine = 1.0 - smoothstep(0.3, 1.4, length(fwidth(vCrownPaint * 4.0)));
            diffuseColor.rgb *= 0.97 + brush * fine * 0.055 + wash * 0.035;
          `);
      }
    };
    target.customProgramCacheKey = () => target === foliage || target === greenFoliage
      ? 'memory-school-painted-crown-wind-v3' : 'memory-school-crown-wind-v2';
  };
  applyWind(foliage);
  applyWind(greenFoliage);
  const crownDepth = mat(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  const crownDistance = mat(new THREE.MeshDistanceMaterial());
  applyWind(crownDepth);
  applyWind(crownDistance);

  // 连续的低对比颗粒与缓慢色块变化，让砖石保留绘景感，不引入贴图资源。
  for (const surface of [brick, mortar, ivory, wall, roof, recess, soffit, brickEdge, entranceWall, roofTile, gateStone]) {
    surface.onBeforeCompile = (shader) => {
      shader.vertexShader = `varying vec3 vSchoolPaintPosition;\n${shader.vertexShader}`
        .replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vec4 paintPosition = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            paintPosition = instanceMatrix * paintPosition;
          #endif
          vSchoolPaintPosition = paintPosition.xyz;
        `);
      shader.fragmentShader = `
        varying vec3 vSchoolPaintPosition;
        float schoolGrain(vec3 p) {
          vec3 cell = floor(p);
          vec3 blend = fract(p);
          blend = blend * blend * (3.0 - 2.0 * blend);
          vec3 q = cell + vec3(17.0, 59.0, 113.0);
          float a = dot(q, vec3(127.1, 311.7, 74.7));
          return mix(
            mix(mix(fract(sin(a) * 43758.5453), fract(sin(a + 127.1) * 43758.5453), blend.x),
                mix(fract(sin(a + 311.7) * 43758.5453), fract(sin(a + 438.8) * 43758.5453), blend.x), blend.y),
            mix(mix(fract(sin(a + 74.7) * 43758.5453), fract(sin(a + 201.8) * 43758.5453), blend.x),
                mix(fract(sin(a + 386.4) * 43758.5453), fract(sin(a + 513.5) * 43758.5453), blend.x), blend.y), blend.z);
        }
        ${shader.fragmentShader}`
        .replace('#include <color_fragment>', `
          #include <color_fragment>
          float paintWash = schoolGrain(vSchoolPaintPosition * 0.72);
          float paintGrain = schoolGrain(vSchoolPaintPosition * 23.0);
          diffuseColor.rgb *= 0.962 + 0.047 * paintWash + 0.018 * paintGrain;
        `)
        .replace('#include <aomap_fragment>', `
          #include <aomap_fragment>
          float footOcclusion = mix(0.95, 1.0, smoothstep(0.0, 2.2, vSchoolPaintPosition.y));
          reflectedLight.indirectDiffuse *= footOcclusion * (0.976 + 0.024 * paintWash);
        `);
    };
    surface.customProgramCacheKey = () => 'memory-school-painted-masonry-v1';
  }

  const cube = geo(new THREE.BoxGeometry(1, 1, 1));
  const cylinder = geo(new THREE.CylinderGeometry(1, 1, 1, 7));
  const canopy = geo(new THREE.IcosahedronGeometry(1, 0));
  // Small overlapping crowns need a soft light response, not subdivided hidden faces.
  const crownPositions = canopy.getAttribute('position');
  const crownNormals = canopy.getAttribute('normal');
  const crownNormal = new THREE.Vector3();
  for (let i = 0; i < crownPositions.count; i++) {
    crownNormal.fromBufferAttribute(crownPositions, i).normalize();
    crownNormals.setXYZ(i, crownNormal.x, crownNormal.y, crownNormal.z);
  }
  const petal = geo(new THREE.IcosahedronGeometry(1, 0));
  const batches = new Map<THREE.Group, Map<THREE.Material, Part[]>>();
  const box = (m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, color?: THREE.ColorRepresentation, parent = group) => {
    let materials = batches.get(parent);
    if (!materials) { materials = new Map(); batches.set(parent, materials); }
    let parts = materials.get(m);
    if (!parts) { parts = []; materials.set(m, parts); }
    parts.push({ position: [x, y, z], scale: [w, h, d], rotation: [0, ry, 0], color });
  };
  const dummy = new THREE.Object3D();
  const instanceColor = new THREE.Color();
  const instances = (name: string, geometry: THREE.BufferGeometry, m: THREE.Material, parts: Part[], shadow = true, parent = group) => {
    if (!parts.length) return;
    const mesh = new THREE.InstancedMesh(geometry, m, parts.length);
    mesh.name = name;
    parts.forEach((part, i) => {
      dummy.position.set(...part.position);
      dummy.scale.set(...part.scale);
      dummy.rotation.set(...(part.rotation ?? [0, 0, 0]));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, instanceColor.set(part.color ?? '#ffffff'));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    if (m === foliage || m === greenFoliage) {
      mesh.customDepthMaterial = crownDepth;
      mesh.customDistanceMaterial = crownDistance;
    }
    mesh.computeBoundingSphere();
    if (m === foliage || m === greenFoliage) mesh.boundingSphere!.radius += windBounds;
    parent.add(mesh);
    return mesh;
  };
  const solid = (name: string, geometry: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, m);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const noise = (n: number) => {
    const value = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return value - Math.floor(value);
  };

  // 三段窄基础埋入山肩，只承接后排、校舍与前庭。
  box(curb, 0, -1.01, -30.85, 50.8, 1.98, 3.7);
  box(curb, 0, -1.01, -11.05, 60, 1.98, 35.9);
  box(curb, 0, -1.01, 15.3, 34, 1.98, 16.8);
  box(mortar, 0, -.035, 4, 32, .05, 39);
  for (let row = 0; row < 47; row++) {
    const z = 22.5 - row * .79;
    for (let col = 0; col < 34; col++) {
      const x = -16 + col * .96 + (row % 2) * .48;
      if (x > 16) continue;
      const shade = .87 + noise(row * 59 + col) * .13;
      box(paving, x, -.014, z, .925, .028, .75, 0, new THREE.Color(shade, shade, shade));
    }
  }
  for (const side of [-1, 1]) {
    box(curb, side * 16.7, .12, 6.5, .38, .25, 33);
    box(curb, side * 23, .07, -11, 12, .16, 35);
    box(ivory, side * 19, .22, -8, 5.2, .4, 7.5);
  }
  box(ivory, 0, .15, -9.9, 19.8, .3, 3.2);
  box(curb, 0, .07, -8.45, 20.7, .14, .65);

  // 中央砖墙独立于两侧退进的阳台，侧向移动时能看见真实进深。
  box(mortar, 0, 9.05, -15, 15.2, 10.7, 7);
  const brickTints = ['#fff4e7', '#f3e2ce', '#f9ead8', '#e8d2bd', '#efddc6'];
  for (let row = 0; row < 51; row++) {
    const y = 3.83 + row * .207;
    for (let col = 0; col < 30; col++) {
      const left = -7.58 + col * .54 - (row % 2) * .27;
      const right = Math.min(left + .528, 7.58);
      const clippedLeft = Math.max(left, -7.58);
      if (right <= clippedLeft) continue;
      box(brick, (clippedLeft + right) / 2, y, -11.478, right - clippedLeft, .194, .06, 0, brickTints[Math.floor(noise(row * 37 + col) * brickTints.length)]);
    }
  }
  // 砖墙侧返面保持同一错缝节奏，侧移时不会露出整块灰色盒体。
  for (const side of [-1, 1]) {
    for (let row = 0; row < 51; row++) {
      for (let col = 0; col < 11; col++) {
        const front = -11.5 - col * .54 - (row % 2) * .27;
        box(brickEdge, side * 7.609, 3.83 + row * .207, front - .264, .025, .194, .528);
      }
    }
  }

  // 浅黄门厅与上部砖墙分层；窄竖窗和玻璃砖都留有真实凹进。
  box(entranceWall, 0, 1.85, -15.45, 15.2, 3.7, 6.1);
  for (const [x, width] of [[-5.35, 4.5], [0, 1.35], [5.35, 4.5]]) {
    box(entranceWall, x, 1.85, -11.87, width, 3.7, 1.06);
  }
  box(ivory, 0, 3.68, -11.52, 20.3, .72, 1.08);
  box(soffit, 0, 3.29, -11.62, 20.05, .06, .86);
  box(ivory, 0, 4.07, -11.53, 20.4, .1, 1.15);
  box(curb, 0, .14, -11.18, 15.55, .28, 1.38);
  box(frames, 0, .31, -11.21, 15.35, .08, .6);
  const glassBlocks: Part[] = [];
  for (const side of [-1, 1]) {
    const panelX = side * 2.12;
    box(recess, side * 1.9, 1.78, -12.27, 2.45, 2.94, .12);
    box(glassJoint, panelX, 1.79, -12.18, 1.9, 2.92, .15);
    for (let row = 0; row < 13; row++) {
      for (let col = 0; col < 8; col++) {
        const shade = .88 + noise(row * 31 + col + side * 71) * .12;
        glassBlocks.push({ position: [panelX - .805 + col * .23, .45 + row * .223, -12.066], scale: [.205, .198, .085], color: new THREE.Color(shade, shade, shade) });
      }
    }
    const slitX = side * .9;
    box(glass, slitX, 1.79, -12.09, .43, 2.9, .08);
    for (const dx of [-.24, .24]) box(frames, slitX + dx, 1.79, -12.02, .045, 2.96, .1);
    for (const y of [.33, 1.03, 2.25, 3.25]) box(frames, slitX, y, -12.015, .49, .045, .1);
    for (const dx of [-.98, .98]) box(frames, panelX + dx, 1.79, -12.035, .06, 2.99, .12);
    for (const y of [.3, 3.28]) box(frames, panelX, y, -12.025, 2.02, .07, .14);
  }
  instances('门厅两侧玻璃砖小格', cube, entranceGlass, glassBlocks, false);
  const clockY = 3.72;
  solid('檐口小钟白色表盘', geo(new THREE.CircleGeometry(.32, 32)), crestWhite, 1.6, clockY, -10.962);
  solid('檐口小钟金属边框', geo(new THREE.TorusGeometry(.335, .023, 5, 32)), crestRim, 1.6, clockY, -10.945);
  const clockMarks: Part[] = [];
  for (let tick = 0; tick < 12; tick++) {
    const angle = tick * Math.PI / 6;
    clockMarks.push({ position: [1.6 + Math.sin(angle) * .267, clockY + Math.cos(angle) * .267, -10.928], scale: [.014, tick % 3 ? .035 : .058, .012], rotation: [0, 0, -angle] });
  }
  clockMarks.push({ position: [1.558, clockY + .068, -10.911], scale: [.02, .17, .015], rotation: [0, 0, .55] });
  clockMarks.push({ position: [1.646, clockY + .1, -10.91], scale: [.014, .235, .015], rotation: [0, 0, -.42] });
  instances('檐口时钟刻度与双针', cube, crestBlue, clockMarks, false);
  for (const side of [-1, 1]) {
    box(recess, side * 8.85, 6.68, -17.95, 2.5, 13.36, .42);
    box(recess, side * 10.05, 6.65, -15.1, .18, 13.3, 5.4);
    // 上下两层开敞阳台，楼板从前缘一直延伸到背墙。
    for (const y of [3.68, 8.6, 13.2]) {
      box(ivory, side * 8.85, y, -14.62, 3.05, .27, 6.45);
      box(soffit, side * 8.85, y - .16, -14.6, 2.9, .055, 6.2);
      box(ivory, side * 8.85, y + .035, -11.35, 3.35, .4, .38);
      box(wall, side * 8.85, y - .19, -11.43, 3.25, .055, .2);
    }
    box(ivory, side * 9.75, 6.85, -11.85, .24, 13.7, .3);
    box(soffit, side * 9.92, 6.85, -12.01, .09, 13.7, .31);
    box(ivory, side * 7.85, 6.8, -13.4, .15, 13.6, .22);
    for (const floor of [3.9, 8.82]) {
      box(recess, side * 8.8, floor + 1.75, -17.69, 1.9, 3.5, .12);
      box(glass, side * 8.8, floor + 1.67, -17.6, 1.55, 3.18, .045);
      for (const dx of [-.79, 0, .79]) box(frames, side * 8.8 + dx, floor + 1.67, -17.56, .035, 3.22, .045);
      for (const dy of [.08, 2.18, 3.28]) box(frames, side * 8.8, floor + dy, -17.55, 1.6, .035, .045);
      for (const y of [.12, 1.2]) box(rails, side * 8.75, floor + y, -11.68, 2.1, .036, .042);
      for (let bar = 0; bar < 10; bar++) box(frames, side * 8.75 - 1 + bar * 2 / 9, floor + .66, -11.68, .025, 1.08, .032);
      for (const depth of [-12.5, -13.4, -14.3, -15.2]) box(soffit, side * 8.8, floor -.03, depth, 2.35, .018, .025);
    }
  }

  const roofProfile = new THREE.Shape();
  roofProfile.moveTo(-10.3, 13.55);
  roofProfile.lineTo(-10.3, 13.78);
  roofProfile.lineTo(-7.8, 14.5);
  roofProfile.lineTo(7.8, 14.5);
  roofProfile.lineTo(10.3, 13.78);
  roofProfile.lineTo(10.3, 13.55);
  roofProfile.lineTo(7.75, 14.3);
  roofProfile.lineTo(-7.75, 14.3);
  roofProfile.closePath();
  solid('折角深棕屋檐', geo(new THREE.ExtrudeGeometry(roofProfile, { depth: 7.7, bevelEnabled: false })), roof, 0, 0, -19.1);
  box(roof, 0, 14.44, -15.1, 15.9, .12, 7.7);
  box(bronze, -6.85, 9.07, -11.29, .065, 10.6, .08);

  // 近门两翼为一层平檐门廊，后排教室退到树影之后。
  for (const side of [-1, 1]) {
    const cx = side * 17.3;
    box(entranceWall, cx, 1.64, -19.5, 14.5, 3.28, 10.4);
    box(ivory, cx, 3.34, -19.3, 15.2, .48, 11.3);
    box(soffit, cx, 3.06, -18.9, 14.8, .065, 11.5);
    box(ivory, cx, 3.63, -13.57, 15.4, .12, .55);
    for (let col = 0; col < 5; col++) {
      const x = cx - 5.8 + col * 2.9;
      box(recess, x, 1.58, -14.35, 2.52, 2.89, .12);
      box(col % 3 === 0 ? glassWarm : glass, x, 1.58, -14.27, 2.39, 2.77, .045);
      for (const dx of [-1.23, 0, 1.23]) box(frames, x + dx, 1.58, -14.21, .044, 2.88, .075);
      for (const y of [.15, 1.78, 3.01]) box(frames, x, y, -14.2, 2.5, .04, .075);
      box(entranceWall, x - 1.4, 1.53, -13.8, .22, 3.06, 1.1);
    }
    // 瓦屋顶仅在平檐后露出窄带。
    box(roofTile, cx, 3.76, -20.4, 14.5, .14, 5.5);
    for (let tile = 0; tile < 48; tile++) box(roof, cx - 7.05 + tile * .3, 3.84, -20.4, .032, .035, 5.35);
    const rearX = side * 14.8;
    box(wall, rearX, 3.38, -29.5, 10.8, 6.76, 5);
    box(roof, rearX, 6.85, -29.5, 11.2, .18, 5.4);
    for (const y of [3.48, 6.58]) box(ivory, rearX, y, -26.94, 10.9, .13, .16);
    for (let col = 0; col < 5; col++) {
      const x = rearX - 4.3 + col * 2.15;
      box(recess, x, 5.08, -26.94, 1.93, 2.53, .12);
      box(glass, x, 5.08, -26.855, 1.8, 2.38, .045);
      for (const dx of [-.93, -.31, .31, .93]) box(frames, x + dx, 5.08, -26.81, .027, 2.47, .055);
      box(frames, x, 5.37, -26.8, 1.88, .035, .065);
    }
  }

  // 按主图案轮廓描绘层叠浮雕，坐标对应参考图笔画；不加载照片或字体贴图。
  type CrestPoint = [number, number];
  const crestScale = .00525;
  const crestShape = (points: CrestPoint[], holes: CrestPoint[][] = []) => {
    const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2((x - 275) * crestScale, (295 - y) * crestScale)));
    shape.closePath();
    for (const hole of holes) {
      const path = new THREE.Path(hole.map(([x, y]) => new THREE.Vector2((x - 275) * crestScale, (295 - y) * crestScale)));
      path.closePath();
      shape.holes.push(path);
    }
    return shape;
  };
  const crestLayer = (name: string, shape: THREE.Shape, m: THREE.Material, z: number, depth = .012) =>
    solid(name, geo(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 12 })), m, 0, 10.75, z);
  const shield = new THREE.Shape();
  shield.moveTo(0, 1.53);
  shield.bezierCurveTo(.64, 1.42, 1.08, .99, 1.28, .5);
  shield.bezierCurveTo(1.5, .27, 1.39, -.42, 1.11, -.85);
  shield.bezierCurveTo(.81, -1.21, .38, -1.51, 0, -1.54);
  shield.bezierCurveTo(-.38, -1.51, -.81, -1.21, -1.11, -.85);
  shield.bezierCurveTo(-1.39, -.42, -1.5, .27, -1.28, .5);
  shield.bezierCurveTo(-1.08, .99, -.64, 1.42, 0, 1.53);
  shield.closePath();
  crestLayer('盾形圆底校徽金属边', shield, crestRim, -11.39, .11);
  const shieldField = crestLayer('盾形校徽白色底', shield, crestWhite, -11.271);
  shieldField.scale.set(.955, .965, 1);
  const shieldInset = crestLayer('校徽浅青内沿', shield, crestPale, -11.253);
  shieldInset.scale.set(.89, .925, 1);
  const shieldCenter = crestLayer('校徽白色主图案底', shield, crestWhite, -11.235);
  shieldCenter.scale.set(.84, .89, 1);

  // 浪纹从两侧上卷，向下收成叶尾，保留内部白色涡眼。
  for (const side of [-1, 1]) {
    const wave = new THREE.Shape();
    wave.moveTo(.68, .77);
    wave.bezierCurveTo(.92, .57, .85, .27, 1.08, .41);
    wave.bezierCurveTo(1.27, .55, 1.13, .78, .99, .69);
    wave.bezierCurveTo(1.07, .91, 1.4, .85, 1.36, .55);
    wave.bezierCurveTo(1.37, .33, 1.17, .23, 1.06, .2);
    wave.bezierCurveTo(1.24, .2, 1.36, .27, 1.43, .17);
    wave.bezierCurveTo(1.27, -.05, 1.1, -.14, .98, -.1);
    wave.lineTo(1.08, -.2);
    wave.lineTo(.97, -.24);
    wave.bezierCurveTo(1.07, -.48, .91, -.62, .74, -.76);
    wave.lineTo(.85, -.91);
    wave.bezierCurveTo(.42, -.68, .31, -.24, .53, .1);
    wave.bezierCurveTo(.38, .18, .43, .42, .6, .42);
    wave.bezierCurveTo(.78, .46, .88, .24, .72, .18);
    wave.bezierCurveTo(.79, .4, .51, .36, .6, .17);
    wave.bezierCurveTo(.83, -.12, .66, -.4, .87, -.54);
    wave.bezierCurveTo(.77, -.12, 1.04, .17, .8, .33);
    wave.bezierCurveTo(.64, .45, .72, .64, .68, .77);
    wave.closePath();
    const waveMesh = crestLayer('浅青回卷浪纹', wave, crestAqua, -11.211);
    waveMesh.scale.x = side;
    const wake = crestShape([[47, 345], [72, 327], [104, 349], [126, 393], [157, 444], [132, 417], [101, 398], [78, 381], [57, 384], [79, 360]]);
    const wakeMesh = crestLayer('浪尾浅青层纹', wake, crestPale, -11.19);
    wakeMesh.scale.x = side;
  }

  const glyph = (name: string, outline: CrestPoint[], inset: CrestPoint[], holes: CrestPoint[][] = [], insetHoles: CrestPoint[][] = []) => {
    crestLayer(`${name}深蓝描边`, crestShape(outline, holes), crestBlue, -11.159, .018);
    crestLayer(`${name}白色笔画`, crestShape(inset, insetHoles), crestWhite, -11.137, .012);
  };
  glyph('浦字水旁上点', [[150, 81], [164, 61], [217, 88], [202, 113]], [[158, 79], [167, 69], [208, 91], [199, 104]]);
  glyph('浦字水旁中点', [[141, 142], [153, 117], [207, 145], [194, 169]], [[150, 139], [156, 126], [198, 148], [191, 160]]);
  glyph('浦字水旁提', [[136, 255], [164, 221], [186, 180], [210, 193], [190, 239], [165, 277]], [[145, 254], [170, 225], [190, 189], [202, 196], [183, 235], [163, 268]]);
  const fuHoles: CrestPoint[][] = [
    [[257, 151], [294, 151], [294, 165], [257, 165]],
    [[321, 151], [358, 151], [358, 165], [321, 165]],
    [[257, 187], [294, 187], [294, 201], [257, 201]],
    [[321, 187], [358, 187], [358, 201], [321, 201]],
  ];
  const fuInsetHoles: CrestPoint[][] = [
    [[251, 145], [300, 145], [300, 171], [251, 171]],
    [[315, 145], [364, 145], [364, 171], [315, 171]],
    [[251, 181], [300, 181], [300, 207], [251, 207]],
    [[315, 181], [364, 181], [364, 207], [315, 207]],
  ];
  glyph('浦字甫部',
    [[294, 50], [322, 50], [322, 86], [405, 86], [405, 114], [322, 114], [322, 126], [391, 126], [391, 260], [386, 273], [344, 278], [337, 247], [360, 247], [360, 220], [322, 220], [322, 276], [294, 276], [294, 220], [256, 220], [256, 278], [227, 278], [227, 126], [294, 126], [294, 114], [214, 114], [214, 86], [294, 86]],
    [[300, 56], [316, 56], [316, 92], [399, 92], [399, 108], [316, 108], [316, 132], [385, 132], [385, 259], [381, 267], [349, 271], [345, 253], [366, 253], [366, 214], [316, 214], [316, 270], [300, 270], [300, 214], [250, 214], [250, 272], [233, 272], [233, 132], [300, 132], [300, 108], [220, 108], [220, 92], [300, 92]],
    fuHoles, fuInsetHoles);
  glyph('浦字右上点', [[332, 78], [343, 56], [358, 55], [386, 69], [376, 90]], [[341, 75], [348, 62], [357, 62], [378, 72], [373, 82]]);
  glyph('女字交叉撇捺',
    [[254, 285], [284, 293], [265, 343], [399, 343], [399, 376], [345, 376], [320, 438], [388, 485], [374, 516], [290, 467], [260, 485], [165, 520], [156, 486], [236, 466], [270, 452], [224, 432], [208, 456], [184, 441], [219, 376], [150, 376], [150, 343], [233, 343]],
    [[258, 293], [276, 298], [256, 349], [393, 349], [393, 370], [341, 370], [312, 440], [380, 488], [371, 507], [290, 460], [257, 479], [170, 512], [164, 491], [239, 472], [282, 452], [222, 424], [206, 448], [192, 439], [229, 370], [156, 370], [156, 349], [237, 349]],
    [[[252, 377], [313, 377], [294, 416], [286, 427], [234, 410]]],
    [[[248, 371], [321, 371], [300, 420], [288, 435], [226, 413]]]);

  // 右下两枚蜜柑压在「女」字旁，叶片和果皮高光各自独立分层。
  const leaves: Array<{ points: CrestPoint[]; vein: CrestPoint[] }> = [
    { points: [[386, 404], [363, 389], [393, 380], [417, 386]], vein: [[373, 390], [401, 392], [400, 395]] },
    { points: [[444, 395], [462, 381], [490, 384], [469, 406], [451, 411]], vein: [[454, 402], [480, 388], [466, 402]] },
    { points: [[430, 420], [455, 416], [476, 436], [452, 439], [428, 430]], vein: [[439, 425], [465, 433], [449, 431]] },
    { points: [[365, 449], [340, 430], [317, 436], [336, 451]], vein: [[325, 438], [352, 446], [341, 446]] },
    { points: [[376, 463], [400, 470], [416, 496], [397, 498], [375, 479]], vein: [[384, 475], [407, 490], [393, 484]] },
  ];
  leaves.forEach(({ points, vein }) => {
    crestLayer('蜜柑绿叶', crestShape(points), leafGreen, -11.115);
    crestLayer('蜜柑浅绿叶脉', crestShape(vein), leafVein, -11.099, .004);
  });
  for (const [cx, cy, radius] of [[387, 443, 32], [424, 400, 35]]) {
    const fruit = new THREE.Shape();
    fruit.absellipse((cx - 275) * crestScale, (295 - cy) * crestScale, radius * crestScale, radius * crestScale * .94, 0, Math.PI * 2, false, -.15);
    crestLayer('橙黄蜜柑浅绿果缘', fruit, leafGreen, -11.089, .014);
    const flesh = new THREE.Shape();
    flesh.absellipse((cx - 275) * crestScale, (295 - cy) * crestScale, (radius - 2) * crestScale, (radius - 2) * crestScale * .94, 0, Math.PI * 2, false, -.15);
    crestLayer('橙黄蜜柑果皮', flesh, citrus, -11.071, .024);
    const shine = new THREE.Shape();
    shine.absellipse((cx - 282) * crestScale, (304 - cy) * crestScale, radius * crestScale * .31, radius * crestScale * .24, 0, Math.PI * 2, false, .3);
    crestLayer('蜜柑果皮柔亮斑', shine, citrusLight, -11.043, .004);
  }

  // 人物预留在 z=0；所有栏杆严格位于人物身后。
  box(wall, 0, .12, -.65, 18.1, .24, .38);
  for (const y of [.36, 1.9, 2.02]) box(rails, 0, y, -.65, 18, .065, .075);
  for (let i = 0; i <= 64; i++) box(rails, -9 + i * 18 / 64, 1.08, -.65, .045, 1.72, .05);
  for (const side of [-1, 1]) {
    box(gateStone, side * 9.5, 1.75, -.45, .85, 3.5, .95);
    box(ivory, side * 9.5, 1.72, .035, .66, 3.18, .035);
    box(ivory, side * 9.5, 3.52, -.45, 1.02, .12, 1.12);
    box(curb, side * 9.5, .22, -.45, .98, .44, 1.07);
    const wallAngle = side * -.382;
    const wallX = side * 13.85;
    const wallZ = 1.3;
    // 斜墙两端分别落在内外门柱上，细盖石沿同一方向延伸。
    box(gateStone, wallX, 1.25, wallZ, 9.4, 2.5, .48, wallAngle);
    box(ivory, wallX, 2.53, wallZ, 9.5, .085, .61, wallAngle);
    box(curb, wallX, .15, wallZ, 9.45, .3, .61, wallAngle);
    for (let joint = 1; joint < 8; joint++) {
      const offset = -4.7 + joint * 1.175;
      box(soffit, wallX + Math.cos(wallAngle) * offset, 1.27, wallZ - Math.sin(wallAngle) * offset + .246, .018, 2.35, .012, wallAngle);
    }
    box(wall, side * 18.2, 1.68, 3.05, .74, 3.36, .85);
    box(ivory, side * 18.2, 3.4, 3.05, .9, .09, 1);
    box(wall, side * 24, 1.22, 3.05, 11.2, 2.44, .48);
    box(ivory, side * 24, 2.49, 3.05, 11.4, .085, .62);
    box(bronze, side * 9.5, 2.32, .062, .34, .64, .035);
    // 收拢的白色门扇贴在内门柱背后，不侵入人物站位。
    box(rails, side * 10.24, 1.53, -1.35, 1.02, 2.9, .11);
    for (let slat = 0; slat < 6; slat++) box(soffit, side * 10.24 - .4 + slat * .16, 1.53, -1.278, .036, 2.68, .025);
    for (const y of [.16, 2.9]) box(rails, side * 10.24, y, -1.26, 1.07, .065, .06);
  }
  box(bronze, -13.9, 2.1, 1.62, 3.15, .49, .065, .382);

  // 明信片桌台单独保留在近景，顶面严格为 y=.8，局部地面仅 8×7。
  box(forecourtGround, 0, -.8025, 13, 8, 1.395, 7, 0, undefined, forecourt);
  box(forecourtGround, 0, -.055, 13, 8, .1, 7, 0, undefined, forecourt);
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 8; col++) {
      const shade = .94 + noise(row * 19 + col) * .06;
      box(forecourtStone, -3.5 + col, .002, 10 + row, .984, .016, .984, 0, new THREE.Color(shade, shade, shade), forecourt);
    }
  }
  box(tableStone, 0, .67, 13, 6.5, .26, 4.5, 0, undefined, forecourt);
  box(tableTop, 0, .795, 13, 6.43, .01, 4.43, 0, undefined, forecourt);
  box(forecourtGround, 0, .43, 13, 5.45, .22, 2.5, 0, undefined, forecourt);
  for (const x of [-2.25, 2.25]) box(tableStone, x, .27, 13, .48, .54, 2.15, 0, undefined, forecourt);

  const branches: Part[] = [];
  // Each tree has its own culling volume; all original cluster centers remain fixed.
  const branch = (a: THREE.Vector3, b: THREE.Vector3, width: number) => {
    const center = a.clone().add(b).multiplyScalar(.5);
    const rotation = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    branches.push({ position: [center.x, center.y, center.z], scale: [width, a.distanceTo(b), width * .86], rotation: [rotation.x, rotation.y, rotation.z] });
  };
  const cherryColors = ['#f5e4eb', '#efcfdf', '#f9e9ef', '#e9c9db', '#fff1f3', '#e1bfd2'];
  const greenColors = ['#81904f', '#939f5f', '#708448', '#a5b26b', '#698044'];
  const tree = (x: number, z: number, height: number, radius: number, cherry: boolean, seed: number) => {
    const crowns: Part[] = [];
    const base = new THREE.Vector3(x, .12, z);
    const fork = new THREE.Vector3(x + .4, height * .48, z - .2);
    branch(base, fork, height * .034);
    for (let b = 0; b < 7; b++) {
      const angle = b * 2.399 + seed;
      const spread = radius * (.55 + noise(seed + b) * .35);
      const end = new THREE.Vector3(x + Math.cos(angle) * spread, height * (.74 + noise(seed + b + 5) * .22), z + Math.sin(angle) * spread * .7);
      const elbow = fork.clone().lerp(end, .55);
      elbow.y -= .35;
      branch(fork, elbow, height * .018);
      branch(elbow, end, height * .009);
      for (let twig = 0; twig < 3; twig++) {
        const tip = end.clone().add(new THREE.Vector3((noise(seed + b * 11 + twig) - .5) * 2.8, .4 + noise(seed + twig * 7) * 1.2, (noise(seed + b * 5 + twig) - .5) * 2.2));
        branch(end.clone().lerp(elbow, .25), tip, height * .0035);
      }
      for (let cluster = 0; cluster < (cherry ? 156 : 120); cluster++) {
        const ca = cluster * 2.399 + b;
        const r = Math.sqrt(noise(seed + b * 57 + cluster)) * radius * .45;
        const size = (cherry ? .16 : .22) + noise(seed + cluster * 17 + b) * (cherry ? .24 : .29);
        const colors = cherry ? cherryColors : greenColors;
        crowns.push({
          position: [end.x + Math.cos(ca) * r, end.y + (noise(seed + cluster * 13 + b) - .5) * radius * .27 + Math.cos(ca) * .13, end.z + Math.sin(ca) * r * .83],
          scale: [size * (1.08 + noise(seed + cluster * 3) * .45), size * (.60 + .28 * noise(seed + cluster * 5)), size * .92],
          rotation: [(noise(seed + cluster * 7) - .5) * 1.2, ca, (noise(seed + cluster * 13) - .5) * .8],
          color: colors[Math.floor(noise(seed + cluster + b * 9) * colors.length)],
        });
      }
    }
    instances(`${cherry ? '粉紫樱花' : '门边深绿'}树冠-${seed}`, canopy, cherry ? foliage : greenFoliage, crowns);
    box(curb, x, .15, z, 3.7, .3, 3.7);
  };
  tree(-16, -3.4, 15.6, 6.2, true, 11);
  tree(16.8, -2.6, 16.2, 6.4, true, 29);
  tree(-21.8, -9.6, 10.2, 5.8, false, 47);
  tree(21.7, -7.5, 11.6, 6.1, false, 68);
  tree(-19, -27, 12.6, 5.1, true, 83);
  tree(21, -29, 12, 5.5, false, 96);
  instances('树干与分叉', cylinder, bark, branches);

  const petals: Part[] = [];
  for (let i = 0; i < 90; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (6 + noise(i + 333) * 11);
    petals.push({ position: [x, .025, -8 + noise(i + 589) * 25], scale: [.07, .012, .115], rotation: [0, i * 2.4, 0], color: cherryColors[i % cherryColors.length] });
  }
  instances('静止散落樱瓣', petal, fallenPetals, petals, false);

  // 单批花瓣分散穿过近景两侧；中央仅在人物身后，循环换位时已完全渐隐。
  const flyingPetalCount = breezeState.petalCount;
  const flyingPetalGeometry = geo(new THREE.PlaneGeometry(.24, .34, 1, 2));
  const petalPositions = flyingPetalGeometry.getAttribute('position');
  for (let i = 0; i < petalPositions.count; i++) {
    const y = petalPositions.getY(i);
    petalPositions.setZ(i, .025 * (1 - Math.abs(y) / .17));
  }
  flyingPetalGeometry.computeVertexNormals();
  const petalFlights = new Float32Array(flyingPetalCount * 4);
  const flyingPetalMaterial = mat(new THREE.ShaderMaterial({
    uniforms: {
      uSchoolTime: environmentTime,
      uSchoolStrength: environmentStrength,
      uPetalTint: petalTint,
      uDustLight: dustLight,
    },
    vertexShader: `
      uniform float uSchoolTime;
      uniform float uSchoolStrength;
      attribute vec4 aFlight;
      varying vec2 vPetalUv;
      varying float vPetalAlpha;
      varying float vPetalLight;
      ${breezeField}
      void main() {
        float cycle = fract(uSchoolTime / aFlight.x + aFlight.y);
        float phase = aFlight.w * 6.2831853;
        float flutter = uSchoolTime * (1.1 + aFlight.w * 0.6) + phase;
        float roll = phase + sin(flutter * 0.65) * 0.85;
        float tilt = 0.35 + sin(flutter) * 0.75;
        vec3 folded = position;
        folded.yz = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * folded.yz;
        folded.xy = mat2(cos(roll), -sin(roll), sin(roll), cos(roll)) * folded.xy;
        vec4 center = instanceMatrix * vec4(folded, 1.0);
        float breeze = schoolBreeze(instanceMatrix[3].xz);
        vec3 drift = vec3(
          (cycle - 0.5) * aFlight.z + sin(flutter * 0.47) * 0.55 + breeze * 0.28,
          11.5 - cycle * 10.8 + sin(flutter * 0.72) * 0.35,
          sin(flutter * 0.38) * 0.45 + breeze * 0.12
        );
        center.xyz += drift;
        gl_Position = projectionMatrix * modelViewMatrix * center;
        vPetalUv = uv;
        vPetalAlpha = smoothstep(0.0, 0.12, cycle)
          * (1.0 - smoothstep(0.82, 1.0, cycle)) * uSchoolStrength;
        vPetalLight = 0.86 + 0.14 * cos(tilt);
      }
    `,
    fragmentShader: `
      uniform vec3 uPetalTint;
      uniform float uDustLight;
      varying vec2 vPetalUv;
      varying float vPetalAlpha;
      varying float vPetalLight;
      void main() {
        vec2 petal = vPetalUv * 2.0 - 1.0;
        float edge = length(vec2(petal.x / (0.78 - 0.23 * petal.y), petal.y));
        float alpha = (1.0 - smoothstep(0.88, 1.0, edge)) * vPetalAlpha * 0.87;
        if (alpha < 0.015) discard;
        float wash = 0.96 + 0.04 * sin(petal.y * 6.0 + petal.x * 2.0);
        vec3 color = uPetalTint * vPetalLight * wash * mix(0.18, 1.0, uDustLight);
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  }));
  const flyingPetals = new THREE.InstancedMesh(flyingPetalGeometry, flyingPetalMaterial, flyingPetalCount);
  flyingPetals.name = '微风掠过前庭的稀疏樱瓣';
  for (let i = 0; i < flyingPetalCount; i++) {
    const foreground = i < 10;
    const seed = noise(i + 947);
    const side = i % 2 ? 1 : -1;
    dummy.position.set(
      foreground ? side * (14.3 + noise(i + 953) * 4.5) : (noise(i + 967) - .5) * 39,
      0,
      foreground ? 3 + noise(i + 977) * 6 : -3.5 - noise(i + 983) * 7,
    );
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(.7 + seed * .65);
    dummy.updateMatrix();
    flyingPetals.setMatrixAt(i, dummy.matrix);
    petalFlights.set([15 + seed * 9, i / flyingPetalCount, foreground ? 4.2 : 10, seed], i * 4);
  }
  flyingPetalGeometry.setAttribute('aFlight', new THREE.InstancedBufferAttribute(petalFlights, 4));
  flyingPetals.instanceMatrix.needsUpdate = true;
  flyingPetals.computeBoundingSphere();
  flyingPetals.boundingSphere!.radius += 14;
  group.add(flyingPetals);

  const dustPositions: number[] = [];
  const dustSeeds: number[] = [];
  for (let i = 0; i < 44; i++) {
    const foreground = i < 12;
    const side = i % 2 ? 1 : -1;
    // 近侧微尘绕开人物；其余置于人物身后的逆光层。
    dustPositions.push(
      foreground ? side * (11.4 + noise(i + 701) * 7) : (noise(i + 733) - .5) * 39,
      .7 + noise(i + 761) * 10.5,
      foreground ? 1.8 + noise(i + 797) * 5 : -3 - noise(i + 829) * 14,
    );
    dustSeeds.push(noise(i + 863));
  }
  const dustGeometry = geo(new THREE.BufferGeometry());
  dustGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dustPositions, 3));
  dustGeometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(dustSeeds, 1));
  dustGeometry.computeBoundingSphere();
  dustGeometry.boundingSphere!.radius += 1.8;
  const dustMaterial = mat(new THREE.ShaderMaterial({
    uniforms: {
      uSchoolTime: environmentTime,
      uSchoolStrength: environmentStrength,
      uDustLight: dustLight,
    },
    vertexShader: `
      uniform float uSchoolTime;
      uniform float uSchoolStrength;
      attribute float aSeed;
      varying float vDustAlpha;
      ${breezeField}
      void main() {
        float phase = aSeed * 6.2831853;
        float breeze = schoolBreeze(position.xz);
        vec3 drift = vec3(
          sin(uSchoolTime * 0.29 + phase) * 0.9 + breeze * 0.22,
          sin(uSchoolTime * 0.23 + phase * 1.7) * 0.46,
          cos(uSchoolTime * 0.19 + phase) * 0.30 + breeze * 0.09
        ) * uSchoolStrength;
        vec4 viewPosition = modelViewMatrix * vec4(position + drift, 1.0);
        gl_Position = projectionMatrix * viewPosition;
        float perspectiveSize = projectionMatrix[1][1] * 160.0 / max(1.0, -viewPosition.z);
        gl_PointSize = clamp((1.4 + aSeed * 1.8) * perspectiveSize, 1.5, 4.5);
        vDustAlpha = (0.23 + 0.20 * aSeed)
          * (0.8 + 0.2 * sin(uSchoolTime * 0.29 + phase)) * uSchoolStrength;
      }
    `,
    fragmentShader: `
      uniform float uDustLight;
      varying float vDustAlpha;
      void main() {
        float radius = length(gl_PointCoord - vec2(0.5)) * 2.0;
        float softDisc = 1.0 - smoothstep(0.08, 1.0, radius);
        gl_FragColor = vec4(vec3(1.0, 0.87, 0.66), softDisc * softDisc * vDustAlpha * uDustLight);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  }));
  const dust = new THREE.Points(dustGeometry, dustMaterial);
  dust.name = '夕光逆光微尘';
  dust.renderOrder = 2;
  group.add(dust);

  // 用接近铺砖的低对比色补足长影。
  const shadowMaterial = material('#d4c0a7', '#b99890', 1);
  shadowMaterial.polygonOffset = true;
  shadowMaterial.polygonOffsetFactor = -1;
  shadowMaterial.polygonOffsetUnits = -1;
  const shadowPositions: number[] = [];
  const shadowSway: number[] = [];
  const shadowSources: number[] = [];
  const shadowLimits: number[] = [];
  const shadowStrip = (x: number, z: number, dx: number, dz: number, width: number, sway = 0, sourceX = x, sourceZ = z) => {
    const length = Math.hypot(dx, dz);
    const px = -dz / length * width * .5;
    const pz = dx / length * width * .5;
    const outline = [
      { x: x + px, z: z + pz, sway: 0 },
      { x: x + dx + px * .55, z: z + dz + pz * .55, sway },
      { x: x + dx - px * .55, z: z + dz - pz * .55, sway },
      { x: x - px, z: z - pz, sway: 0 },
    ];
    // A painted shadow ends at the paving edge instead of floating over the hillside.
    for (const [minX, maxX, minZ, maxZ] of [[-25.2,25.2,-32.5,-29],[-29.8,29.8,-29,6.9],[-16.8,16.8,6.9,23.5]]) {
      let polygon = outline;
      for (const [axis, edge, direction] of [['x',minX,1],['x',maxX,-1],['z',minZ,1],['z',maxZ,-1]] as const) {
        const clipped: typeof polygon = [];
        for (let i = 0; i < polygon.length; i++) {
          const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!;
          const da = (a[axis] - edge) * direction, db = (b[axis] - edge) * direction;
          if (da >= 0) clipped.push(a);
          if ((da >= 0) !== (db >= 0)) {
            const t = da / (da - db);
            clipped.push({ x: THREE.MathUtils.lerp(a.x,b.x,t), z: THREE.MathUtils.lerp(a.z,b.z,t), sway: THREE.MathUtils.lerp(a.sway,b.sway,t) });
          }
        }
        polygon = clipped;
      }
      for (let i = 1; i < polygon.length - 1; i++) for (const point of [polygon[0]!,polygon[i]!,polygon[i + 1]!]) {
        shadowPositions.push(point.x,.014,point.z);
        shadowSway.push(point.sway);
        shadowSources.push(sourceX, sourceZ);
        shadowLimits.push(minX, maxX, minZ, maxZ);
      }
    }
  };
  for (const x of [-9.5, 9.5]) shadowStrip(x, -.45, 9, 12, .7);
  for (let i = 0; i < 27; i++) shadowStrip(-9 + i * .69, -.65, 4.6, 6.4, .035);
  for (const [x, z] of [[-16, -3.4], [16.8, -2.6], [-21.8, -9.6], [21.7, -7.5]]) {
    shadowStrip(x, z, 17, 20, .8);
    for (let b = 0; b < 5; b++) shadowStrip(x + 4 + b * 1.3, z + 5 + b, 6 + b, 5, .3 + b * .08, 1, x, z);
  }
  shadowMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uSchoolTime = environmentTime;
    shader.uniforms.uSchoolStrength = environmentStrength;
    shader.vertexShader = `
      uniform float uSchoolTime;
      uniform float uSchoolStrength;
      attribute float aShadowSway;
      attribute vec2 aShadowSource;
      attribute vec4 aShadowLimits;
      ${breezeField}
      ${shader.vertexShader}`
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float shadowBreeze = schoolBreeze(aShadowSource);
        transformed.xz += vec2(0.58, 0.24) * shadowBreeze * aShadowSway * uSchoolStrength;
        transformed.x = clamp(transformed.x, aShadowLimits.x, aShadowLimits.y);
        transformed.z = clamp(transformed.z, aShadowLimits.z, aShadowLimits.w);
      `);
  };
  shadowMaterial.customProgramCacheKey = () => 'memory-school-tree-shadow-wind-v2';
  const shadows = geo(new THREE.BufferGeometry());
  shadows.setAttribute('position', new THREE.Float32BufferAttribute(shadowPositions, 3));
  shadows.setAttribute('aShadowSway', new THREE.Float32BufferAttribute(shadowSway, 1));
  shadows.setAttribute('aShadowSource', new THREE.Float32BufferAttribute(shadowSources, 2));
  shadows.setAttribute('aShadowLimits', new THREE.Float32BufferAttribute(shadowLimits, 4));
  shadows.computeVertexNormals();
  shadows.computeBoundingSphere();
  shadows.boundingSphere!.radius += windBounds;
  const shadowMesh = solid('夕阳长影', shadows, shadowMaterial, 0, 0, 0);
  shadowMesh.castShadow = false;

  batches.forEach((materials, parent) => materials.forEach((parts, m) => instances(parent === forecourt ? '前景桌台构件' : '学校环境构件', cube, m, parts, true, parent)));

  const night = new THREE.Color('#122c3d');
  const update = (sunset: number, daylight = 1) => {
    const t = THREE.MathUtils.clamp(sunset, 0, 1);
    const dark = 1 - THREE.MathUtils.clamp(daylight, 0, 1);
    dustLight.value = (1 - dark) * (.65 + .35 * t);
    petalTint.value.copy(petalDay).lerp(petalDusk, t).lerp(night, dark);
    palette.forEach(({ material: m, day, dusk }) => {
      m.color.copy(day).lerp(dusk, t).lerp(night, dark);
    });
  };
  const updateEnvironment = (time: number, strength = 1) => {
    environmentTime.value = time;
    environmentStrength.value = THREE.MathUtils.clamp(strength, 0, 1);
    breezeState.time = time;
    breezeState.strength = environmentStrength.value;
  };
  update(0);
  return { group, forecourt, update, updateEnvironment };
}
