import * as THREE from 'three';
import { createCoastalTown, OBSERVATORY_SCALE } from './coastal-town';
import { createMemorySchool, MEMORY_ORIGIN, MEMORY_SCALE } from './memory-school';
import { createInnMemory } from './inn-memory';
// Original-image crop coordinates; kept with the scene so no metadata fetch gates the ending.
const characterData = {
  sourceWidth: 1920, sourceHeight: 1080,
  characters: [
    [522,740,109,340], [636,720,103,360], [742,732,105,348],
    [847,715,94,365], [949,730,101,350], [1056,731,91,349],
    [1149,728,93,352], [1233,738,129,342], [1356,728,87,352],
  ].map(([x,y,width,height],index)=>({file:`character-${String(index+1).padStart(2,'0')}.png`,x,y,width,height})),
};

const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));
const smooth = (a: number, b: number, n: number) => { const t = clamp((n - a) / (b - a)); return t * t * (3 - 2 * t); };
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
let openingHasPlayed = false;

type Anchor = {
  node: HTMLAnchorElement;
  object: THREE.Object3D;
  material?: THREE.LineBasicMaterial;
  detail?: boolean;
  maxDistance?: number;
};

/** Native scroll drives the main journey; clicking the inn opens a reversible visit. */
export function createObservatory(root: HTMLElement, options: { reducedMotion?: boolean; onFallback?: (reason: 'context-lost' | 'render-error') => void } = {}) {
  const canvas = root.querySelector<HTMLCanvasElement>('[data-world]')!;
  const viewport = root.querySelector<HTMLElement>('[data-viewport]')!;
  const flow = root.querySelector<HTMLElement>('[data-content-flow]')!;
  const meta = root.querySelector<HTMLElement>('[data-world-meta]')!;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  renderer.debug.onShaderError = () => { throw new Error('观测站着色器编译或链接失败'); };
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  const scene = new THREE.Scene();
  const cold = new THREE.Color('#102e41');
  const afternoon = new THREE.Color('#c9dfe0');
  const evening = new THREE.Color('#d88b89');
  scene.background = afternoon.clone();
  scene.fog = new THREE.Fog(afternoon.clone(), 160, 700);
  const camera = new THREE.PerspectiveCamera(46, 1, .12, 1400);
  const sceneGeometries = new Set<THREE.BufferGeometry>();
  const sceneMaterials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const renderTargets = new Set<THREE.WebGLRenderTarget>();
  const anchors: Anchor[] = [];
  const terrain: THREE.Mesh[] = [];
  let disposed = false;
  let frame = 0;
  let activeMemory = false;
  let lastScroll = scrollY;
  let renderCount = 0;
  let stateDirty = true;
  let environmentTime = 0;
  let lastEnvironmentFrame = 0;
  let environmentRemainder = 0;
  const environmentInterval = 1000 / 30;
  let memoryReveal = 0;
  let postcardReveal = 0;
  let sunsetAmount = 0;
  const waveToggle = root.querySelector<HTMLButtonElement>('[data-wave-toggle]');
  let wavesPaused = Boolean(options.reducedMotion);
  let openingActive = !options.reducedMotion && !openingHasPlayed && root.dataset.openingPlayed !== 'true' && Math.abs(root.getBoundingClientRect().top) < 3;
  openingHasPlayed = true;
  let openingTime = 0;
  let openingLastFrame = 0;
  let openingTexture: THREE.FramebufferTexture | undefined;
  const openingDuration = 2800;
  const observatoryOrigin = v(0, 24, 7);
  const observatoryPoint = (point: THREE.Vector3) => point.clone().sub(observatoryOrigin).multiplyScalar(OBSERVATORY_SCALE).add(observatoryOrigin);
  const memoryOrigin = v(...MEMORY_ORIGIN);
  const memoryPoint = (point: THREE.Vector3) => point.clone().sub(memoryOrigin).multiplyScalar(MEMORY_SCALE).add(memoryOrigin);

  const mat = <T extends THREE.Material>(material: T) => { sceneMaterials.add(material); return material; };
  const geo = <T extends THREE.BufferGeometry>(geometry: T) => { sceneGeometries.add(geometry); return geometry; };
  let memoryBackground: THREE.FramebufferTexture | undefined;
  let initializationCleanup: (() => void) | undefined;
  try {
  const memoryBlend = mat(new THREE.ShaderMaterial({
    uniforms: { background: { value: null as THREE.Texture | null }, opacity: { value: 0 } },
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 screenUV;void main(){screenUV=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: 'uniform sampler2D background;uniform float opacity;varying vec2 screenUV;void main(){gl_FragColor=vec4(texture2D(background,screenUV).rgb,opacity);}',
  }));
  const memoryComposite = new THREE.Scene();
  const compositeCamera = new THREE.Camera();
  const memoryQuad = new THREE.Mesh(geo(new THREE.PlaneGeometry(2, 2)), memoryBlend);
  memoryQuad.frustumCulled = false;
  memoryComposite.add(memoryQuad);
  const openingMaterial = mat(new THREE.ShaderMaterial({
    uniforms:{uImage:{value:null as THREE.Texture|null},uProgress:{value:0}},
    transparent:true,depthTest:false,depthWrite:false,toneMapped:false,
    vertexShader:'varying vec2 screenUV;void main(){screenUV=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform sampler2D uImage;uniform float uProgress;varying vec2 screenUV;
      void main(){
        vec3 c=texture2D(uImage,screenUV).rgb;
        float paper=(sin(screenUV.x*1513.)*sin(screenUV.y*1037.)+sin((screenUV.x+screenUV.y)*793.))*.007;
        float paperAmount=1.-smoothstep(.03,.16,uProgress);
        c=mix(c,c*.94+vec3(.055,.041,.024)+paper,paperAmount);
        float liftDistance=(screenUV.y-(1.-uProgress*1.7))/.12;
        float lift=exp(-liftDistance*liftDistance)*sin(uProgress*3.14159);
        c+=vec3(.025,.018,.008)*lift;
        gl_FragColor=vec4(c,1.-smoothstep(.08,.17,uProgress));
      }`,
  }));
  const openingComposite = new THREE.Scene();
  const openingQuad = new THREE.Mesh(geo(new THREE.PlaneGeometry(2,2)),openingMaterial);
  openingQuad.frustumCulled=false;openingComposite.add(openingQuad);
  const lineMat = (color = '#e6eeeb', opacity = .78) => mat(new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
  const white = lineMat();
  const secondary = lineMat('#c0dfe1', .4);
  const ghost = lineMat('#9abfc8', .14);
  const amber = lineMat('#e8915f', .58);
  const addLine = (points: THREE.Vector3[], parent: THREE.Object3D = scene, material = white, closed = false) => {
    const geometry = geo(new THREE.BufferGeometry().setFromPoints(points));
    const line = closed ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material);
    parent.add(line); return line;
  };
  const circle = (radius: number, parent: THREE.Object3D, material = white, segments = 80) => {
    const points = Array.from({ length: segments }, (_, i) => { const a = i / segments * Math.PI * 2; return v(Math.cos(a) * radius, Math.sin(a) * radius, 0); });
    return addLine(points, parent, material, true);
  };
  const edges = (geometry: THREE.BufferGeometry, parent: THREE.Object3D, material = white) => {
    geo(geometry);
    const result = new THREE.LineSegments(geo(new THREE.EdgesGeometry(geometry, 28)), material);
    parent.add(result); return result;
  };
  const register = (name: string, object: THREE.Object3D, material?: THREE.LineBasicMaterial, detail = false, maxDistance = 34) => {
    const node = root.querySelector<HTMLAnchorElement>(`[data-anchor="${name}"]`);
    if (node) anchors.push({ node, object, material, detail, maxDistance: maxDistance * OBSERVATORY_SCALE });
  };

  const warmSkyLight=new THREE.Color('#fff1d4'),coldSkyLight=new THREE.Color('#96c4d3');
  const warmGroundLight=new THREE.Color('#667f68'),coldGroundLight=new THREE.Color('#142e3e');
  const skyLight=new THREE.HemisphereLight(warmSkyLight,warmGroundLight,2.3); scene.add(skyLight);
  const sun = new THREE.DirectionalLight('#ffe0ad', 3.1);
  sun.position.set(-95, 95, 70); scene.add(sun);
  const sunDirection = { value: sun.position.clone().normalize() };
  const skyMaterial=mat(new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,fog:false,
    uniforms:{uDaylight:{value:1},uSunset:{value:0},uTime:{value:0},uSunDirection:sunDirection},
    vertexShader:`varying vec3 direction;void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 direction;uniform float uDaylight;uniform float uSunset;uniform float uTime;uniform vec3 uSunDirection;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
      float clouds(vec2 p){return noise(p)*.54+noise(p*2.03+3.7)*.27+noise(p*4.11-8.3)*.13+noise(p*8.2)*.06;}
      void main(){
        vec3 d=normalize(direction);float h=smoothstep(-.08,.78,d.y);
        vec3 day=mix(vec3(.90,.82,.63),vec3(.25,.52,.62),h);
        float duskHeight=smoothstep(-.08,.65,d.y);
        vec3 dusk=mix(vec3(.94,.39,.16),vec3(.62,.235,.30),smoothstep(.02,.48,duskHeight));
        dusk=mix(dusk,vec3(.115,.105,.225),smoothstep(.34,.94,duskHeight));
        dusk+=vec3(.022,.009,.006)*sin(uTime*.047)*exp(-duskHeight*3.);
        vec3 c=mix(day,dusk,uSunset);
        vec2 q=d.xz/max(.15,d.y+.22);q*=vec2(2.4,6.8);q+=vec2(uTime*mix(.005,.021,uSunset),-uTime*mix(.0016,.004,uSunset));
        float cloudField=clouds(q);
        float cloud=smoothstep(.46,.72,cloudField)*smoothstep(-.005,.16,d.y)*(1.-smoothstep(.67,.9,d.y));
        float edge=smoothstep(.46,.61,cloudField)-smoothstep(.61,.72,cloudField);
        vec3 duskCloud=mix(vec3(.98,.46,.31),vec3(.39,.20,.32),smoothstep(.10,.58,d.y));
        vec3 cloudColor=mix(vec3(.98,.94,.81),duskCloud,uSunset);
        c=mix(c,cloudColor,cloud*(.56+uSunset*.18));
        c+=edge*vec3(.33,.14,.055)*uSunset*.38;
        float veil=clouds(q*vec2(.38,3.7)+7.4)*smoothstep(.08,.6,d.y);
        c=mix(c,mix(vec3(.88,.91,.85),vec3(.76,.36,.39),uSunset),veil*.15);
        float sunDot=max(dot(d,uSunDirection),0.);
        float glow=pow(sunDot,28.),disc=smoothstep(.99935,.99965,sunDot);
        c+=vec3(.65,.29,.075)*(glow*.52+disc*1.1)*(.22+uSunset*.78)*(1.-cloud*.45);
        c=mix(vec3(.006,.021,.037),c,uDaylight);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  const sky=new THREE.Mesh(geo(new THREE.SphereGeometry(1100,48,24)),skyMaterial);
  // Fill the remaining depth only after opaque land and water have covered the screen.
  sky.renderOrder=2;scene.add(sky);

  // The environmental clock moves water, cloud wash and wind, never the scroll story.
  const shoreline = Array.from({length:64},()=>new THREE.Vector2());
  const seaMaterial = mat(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uWarm: { value: 0 }, uDaylight: { value: 1 }, uSunDirection:sunDirection,
      uShore:{value:shoreline},uShoreCount:{value:0} },
    vertexShader: `varying vec3 world; uniform float uTime;
      void main(){
        vec4 w=modelMatrix*vec4(position,1.);
        w.y+=.16*sin(w.x*.093+w.z*.051-uTime*.71)+.065*sin(w.z*.17-w.x*.061-uTime*.93);
        world=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `varying vec3 world;uniform float uTime;uniform float uWarm;uniform float uDaylight;
      uniform vec3 uSunDirection;uniform vec2 uShore[64];uniform int uShoreCount;
      float waterHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float waterNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(waterHash(i),waterHash(i+vec2(1.,0.)),f.x),mix(waterHash(i+vec2(0.,1.)),waterHash(i+vec2(1.,1.)),f.x),f.y)*2.-1.;}
      float segmentDistance(vec2 p,vec2 a,vec2 b){vec2 ab=b-a;return length(p-a-ab*clamp(dot(p-a,ab)/max(.001,dot(ab,ab)),0.,1.));}
      void main(){
        vec2 q=world.xz;
        float swell=sin(q.x*.093+q.y*.051-uTime*.71);
        float crossWave=sin(q.y*.17-q.x*.061-uTime*.93);
        float warp=waterNoise(q*.035);
        float ripplePhase=q.y*.66+q.x*.21-uTime*1.36+warp*2.4;
        float crossPhase=q.x*.82-q.y*.39-uTime*1.04+waterNoise(q*.043+11.3)*2.8;
        float ripple=sin(ripplePhase),rippleCross=sin(crossPhase);
        float distanceToEye=length(world-cameraPosition);
        float fineFade=1.-smoothstep(120.,500.,distanceToEye);
        vec3 n=normalize(vec3(-.09*cos(q.x*.093+q.y*.051-uTime*.71)-fineFade*.055*cos(crossPhase),1.,
          -.075*cos(q.y*.17-q.x*.061-uTime*.93)-fineFade*.085*cos(ripplePhase)));
        vec3 eye=normalize(cameraPosition-world);
        float fresnel=pow(1.-max(0.,dot(n,eye)),3.);
        float shore=10000.;
        if(uShoreCount>1){
          vec2 alongDirection=normalize(vec2(.86,-.51));
          float shoreU=dot(q,alongDirection);
          int lower=0,upper=uShoreCount-1;
          for(int step=0;step<6;step++){
            if(upper-lower<=1)break;
            int middle=(lower+upper)/2;
            if(dot(uShore[middle],alongDirection)<shoreU)lower=middle;else upper=middle;
          }
          for(int offset=-1;offset<=1;offset++){
            int segment=clamp(lower+offset,0,uShoreCount-2);
            shore=min(shore,segmentDistance(q,uShore[segment],uShore[segment+1]));
          }
        }
        float shallows=exp(-shore*.095);
        vec3 deep=mix(vec3(.035,.205,.255),vec3(.095,.165,.202),uWarm);
        vec3 nearWater=mix(vec3(.11,.37,.34),vec3(.20,.30,.28),uWarm);
        vec3 reflection=mix(vec3(.43,.62,.63),vec3(.67,.43,.31),uWarm);
        vec3 c=mix(deep,nearWater,shallows*.65);
        c=mix(c,reflection,fresnel*.62);
        c+=(swell*.011+crossWave*.008+ripple*.014*fineFade)*vec3(.66,.89,.88);
        float glintMask=smoothstep(-.20,.68,waterNoise(q*.14+vec2(uTime*.013,0.)));
        float crest=pow(max(0.,ripple*.72+rippleCross*.28),12.)*fineFade*glintMask;
        c+=vec3(.095,.14,.13)*crest*(.5+fresnel*.5);
        vec3 halfLight=normalize(eye+uSunDirection);
        float specular=pow(max(dot(n,halfLight),0.),100.);
        c+=mix(vec3(.85,.84,.61),vec3(1.,.66,.30),uWarm)*specular*(.30+.45*uWarm);
        float reflectedSun=pow(max(dot(reflect(-eye,n),uSunDirection),0.),19.);
        c+=vec3(.34,.20,.075)*reflectedSun*(.25+.75*uWarm)*(crest*.9+.07);
        float washPhase=shore*2.15-uTime*1.15+waterNoise(q*.22)*.64;
        float wash=exp(-shore*.43)*pow(max(0.,sin(washPhase)),10.);
        c=mix(c,vec3(.68,.77,.65),wash*.38);
        c=mix(vec3(.009,.035,.052),c,uDaylight);
        float farFade=smoothstep(180.,720.,distanceToEye);
        c=mix(c,mix(vec3(.04,.11,.13),reflection,uDaylight),farFade*.40);
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  // The distant ocean surrounds the near mesh instead of shading its entire area again.
  const oceanShape = new THREE.Shape();
  oceanShape.moveTo(-3000,-3000);oceanShape.lineTo(3000,-3000);oceanShape.lineTo(3000,3000);oceanShape.lineTo(-3000,3000);oceanShape.closePath();
  const oceanHole = new THREE.Path();
  oceanHole.moveTo(-898,-898);oceanHole.lineTo(-898,898);oceanHole.lineTo(898,898);oceanHole.lineTo(898,-898);oceanHole.closePath();
  oceanShape.holes.push(oceanHole);
  const farSeaMaterial = mat(seaMaterial.clone());
  farSeaMaterial.uniforms = seaMaterial.uniforms;
  farSeaMaterial.fragmentShader = farSeaMaterial.fragmentShader
    .replace('if(uShoreCount>1){','if(false){')
    .replace('float warp=waterNoise(q*.035);','float warp=0.;')
    .replace('waterNoise(q*.043+11.3)*2.8','0.')
    .replace('float glintMask=smoothstep(-.20,.68,waterNoise(q*.14+vec2(uTime*.013,0.)));','float glintMask=0.;')
    .replace('waterNoise(q*.22)*.64','0.');
  const farSea = new THREE.Mesh(geo(new THREE.ShapeGeometry(oceanShape)),farSeaMaterial);
  farSea.rotation.x=-Math.PI/2;farSea.position.set(0,-7.62,-80);scene.add(farSea);
  const sea = new THREE.Mesh(geo(new THREE.PlaneGeometry(1800,1800,128,128)), seaMaterial);
  sea.rotation.x = -Math.PI / 2; sea.position.set(0, -7.2, -80); scene.add(sea);

  const town=createCoastalTown(scene,{geo,mat}); terrain.push(...town.occluders);
  const innMemory=createInnMemory({geo,mat},town.inn.origin,town.inn.angle);
  innMemory.group.visible=false;scene.add(innMemory.group);
  const innEnter=root.querySelector<HTMLButtonElement>('[data-inn-enter]');
  const innReturn=root.querySelector<HTMLButtonElement>('[data-inn-return]');
  const innStatus=root.querySelector<HTMLElement>('[data-inn-status]');
  const innCharacterHit=root.querySelector<HTMLButtonElement>('[data-inn-character-hit]');
  const innDialogue=root.querySelector<HTMLButtonElement>('[data-inn-dialogue]');
  let innPhase:'idle'|'approaching'|'exterior'|'fading'|'revealing'|'inside'|'return-dark'|'return-light'='idle';
  let innTime=0,innLastFrame=0,innEntryScroll=0;
  let innHovered=false,innReturnInside=false,innReturnShade=0;
  const innReturnPosition=new THREE.Vector3(),innReturnFocus=new THREE.Vector3();
  let innAlpha:Uint8ClampedArray|undefined,innImageWidth=0,innImageHeight=0;
  const innStartPosition=new THREE.Vector3(),innStartFocus=new THREE.Vector3();
  const currentFocus=new THREE.Vector3();
  const innBounds=new THREE.Box3().setFromObject(town.inn.group);
  const innScreenPoint=new THREE.Vector3(),innRay=new THREE.Raycaster();
  const innPointer=new THREE.Vector2();
  let innReady=false;
  root.dataset.innCharacter='loading';root.dataset.innView='idle';
  const innTexture=new THREE.TextureLoader().load('/images/dream/inn-character.png',loaded=>{
    if(disposed){loaded.dispose();return;}
    const image=loaded.image as HTMLImageElement;
    const alphaCanvas=document.createElement('canvas');
    alphaCanvas.width=innImageWidth=image.naturalWidth;alphaCanvas.height=innImageHeight=image.naturalHeight;
    const context=alphaCanvas.getContext('2d',{willReadFrequently:true});
    if(context){
      context.drawImage(image,0,0);
      const pixels=context.getImageData(0,0,innImageWidth,innImageHeight).data;
      innAlpha=new Uint8ClampedArray(innImageWidth*innImageHeight);
      for(let i=0;i<innAlpha.length;i++)innAlpha[i]=pixels[i*4+3]!;
    }
    innReady=true;root.dataset.innCharacter='ready';schedule();
  },undefined,()=>{
    if(disposed)return;
    root.dataset.innCharacter='error';
    if(innStatus)innStatus.textContent='人物图片未能加载，请重新打开三维场景。';
    schedule();
  });
  textures.add(innTexture);innTexture.colorSpace=THREE.SRGBColorSpace;
  const innCharacter=new THREE.Mesh(geo(new THREE.PlaneGeometry(innMemory.character.width,innMemory.character.height)),mat(new THREE.MeshBasicMaterial({map:innTexture,transparent:true,alphaTest:.08,side:THREE.DoubleSide,forceSinglePass:true,toneMapped:false,depthWrite:true})));
  innCharacter.position.copy(innMemory.character.center);innCharacter.quaternion.copy(innMemory.character.quaternion);
  innCharacter.name='original-inn-character';innCharacter.renderOrder=2;innMemory.group.add(innCharacter);
  // A silhouette mask gives the whole building a screen-space amber rim without outlining every tile.
  const innMaskScene=new THREE.Scene();
  const innMaskGroup=town.inn.group.clone(true);innMaskScene.add(innMaskGroup);
  innMaskScene.overrideMaterial=mat(new THREE.MeshBasicMaterial({color:'#ffffff',toneMapped:false}));
  const innMask=new THREE.WebGLRenderTarget(1,1,{depthBuffer:true});renderTargets.add(innMask);
  const innRimMaterial=mat(new THREE.ShaderMaterial({
    uniforms:{uMask:{value:innMask.texture},uPixel:{value:new THREE.Vector2(1,1)}},
    transparent:true,depthTest:false,depthWrite:false,toneMapped:false,
    vertexShader:'varying vec2 maskUV;void main(){maskUV=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform sampler2D uMask;uniform vec2 uPixel;varying vec2 maskUV;
      void main(){
        float center=texture2D(uMask,maskUV).r,nearEdge=0.,halo=0.;
        for(int i=0;i<8;i++){
          float angle=float(i)*.78539816;vec2 d=vec2(cos(angle),sin(angle))*uPixel;
          nearEdge=max(nearEdge,texture2D(uMask,maskUV+d*1.5).r);
          halo=max(halo,texture2D(uMask,maskUV+d*4.).r);
        }
        float edge=max(0.,nearEdge-center),glow=max(0.,halo-center);
        gl_FragColor=vec4(1.,.43,.10,edge*.92+glow*.24);
      }`,
  }));
  const innRimScene=new THREE.Scene();
  const innRimQuad=new THREE.Mesh(memoryQuad.geometry,innRimMaterial);innRimQuad.frustumCulled=false;innRimScene.add(innRimQuad);
  town.shoreSamples.slice(0,64).forEach((point,index)=>shoreline[index]!.set(point.x,point.z));
  seaMaterial.uniforms.uShoreCount.value=Math.min(64,town.shoreSamples.length);
  const school=createMemorySchool(scene,{geo,mat});
  const eveningVeilMaterial=mat(new THREE.ShaderMaterial({
    uniforms:{uTime:{value:0},uStrength:{value:0}},
    transparent:true,depthWrite:false,depthTest:true,side:THREE.DoubleSide,
    vertexShader:'varying vec2 rayUV;void main(){rayUV=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 rayUV;uniform float uTime;uniform float uStrength;
      void main(){
        float taper=mix(.16,.55,rayUV.y);
        float edge=1.-smoothstep(taper*.25,taper,abs(rayUV.x-.5));
        float ends=smoothstep(0.,.25,rayUV.y)*(1.-smoothstep(.80,1.,rayUV.y));
        float passing=.77+.16*sin(uTime*.19+rayUV.y*1.2)+.07*sin(uTime*.33+1.4);
        gl_FragColor=vec4(1.,.78,.46,edge*ends*passing*.058*uStrength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  for(const [x,y,width,height,angle] of [[-24,12,7,27,.57],[-16,15,4.5,30,.54]] as const){
    const shaft=new THREE.Mesh(geo(new THREE.PlaneGeometry(width,height)),eveningVeilMaterial);
    shaft.position.set(x,y,-5.5);shaft.rotation.z=angle;school.group.add(shaft);
  }
  const dome=new THREE.Group();dome.position.set(0,32.2,7);scene.add(dome);
  const crown=new THREE.Group();crown.scale.y=.78;dome.add(crown);
  const shellMaterial=mat(new THREE.MeshStandardMaterial({color:'#d6dcdb',roughness:.57,metalness:.28,side:THREE.DoubleSide,transparent:true}));
  const baseMaterial=mat(new THREE.MeshStandardMaterial({color:'#bcb9ac',roughness:.88,transparent:true}));
  const glassMaterial=mat(new THREE.MeshStandardMaterial({color:'#536f71',roughness:.3,metalness:.28,transparent:true,opacity:.86}));
  const innerShell=mat(new THREE.MeshStandardMaterial({color:'#34494a',roughness:.9,side:THREE.BackSide,transparent:true}));
  const innerFloor=mat(new THREE.MeshStandardMaterial({color:'#303e3f',roughness:.92,transparent:true}));
  const interiorMetal=mat(new THREE.MeshStandardMaterial({color:'#9b9479',roughness:.7,metalness:.24,transparent:true}));
  const shellPieces:{mesh:THREE.Mesh;out:THREE.Vector3}[]=[];
  const openingAxis=v(.22,.63,.75).normalize();
  const shellRadius=14.2;
  // A hemispherical enclosure with a large tilted optical aperture, not an uncovered ring.
  for(let sector=0;sector<16;sector++) {
    const positions:number[]=[],normals:number[]=[];
    const rows=44,cols=12;
    const point=(row:number,col:number)=>{
      const theta=row/rows*Math.PI*.5,phi=(sector+col/cols)/16*Math.PI*2;
      return v(Math.sin(theta)*Math.cos(phi),Math.cos(theta),Math.sin(theta)*Math.sin(phi)).multiplyScalar(shellRadius);
    };
    const cutTriangle=(vertices:THREE.Vector3[])=>{
      const clipped:THREE.Vector3[]=[];
      for(let j=0;j<vertices.length;j++) {
        const a=vertices[j],b=vertices[(j+1)%vertices.length];
        const da=a.dot(openingAxis)-shellRadius*.84,db=b.dot(openingAxis)-shellRadius*.84;
        if(da<=0)clipped.push(a);
        if((da<=0)!==(db<=0))clipped.push(a.clone().lerp(b,da/(da-db)));
      }
      for(let j=1;j<clipped.length-1;j++)for(const vertex of [clipped[0],clipped[j],clipped[j+1]]) {
        positions.push(vertex.x,vertex.y,vertex.z);const n=vertex.clone().normalize();normals.push(n.x,n.y,n.z);
      }
    };
    for(let row=0;row<rows;row++)for(let col=0;col<cols;col++) {
      const a=point(row,col),b=point(row,col+1),c=point(row+1,col),d=point(row+1,col+1);
      cutTriangle([a,b,c]);cutTriangle([b,d,c]);
    }
    const geometry=geo(new THREE.BufferGeometry());geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    const mesh=new THREE.Mesh(geometry,shellMaterial);crown.add(mesh);
    const lining=new THREE.Mesh(geometry,innerShell);lining.scale.setScalar(.994);mesh.add(lining);
    const a=(sector+.5)/16*Math.PI*2;shellPieces.push({mesh,out:v(Math.cos(a),.4,Math.sin(a))});
  }
  // A low service drum supports the compact, flattened observing enclosure.
  const base=new THREE.Mesh(geo(new THREE.CylinderGeometry(14.35,14.55,8.2,64)),baseMaterial);base.position.y=-4.1;dome.add(base);
  const metal=mat(new THREE.MeshStandardMaterial({color:'#b5bebb',roughness:.5,metalness:.5,transparent:true}));
  const windows=new THREE.Mesh(geo(new THREE.CylinderGeometry(14.59,14.59,1.4,64,1,true)),glassMaterial);windows.position.y=-3.5;dome.add(windows);
  for(const y of [-4.26,-2.74,-.18]) {
    const band=new THREE.Mesh(geo(new THREE.TorusGeometry(14.6,.11,6,80)),metal);
    band.rotation.x=Math.PI/2;band.position.y=y;dome.add(band);
  }
  for(let i=0;i<40;i++) {
    const a=i/40*Math.PI*2;
    const post=new THREE.Mesh(geo(new THREE.BoxGeometry(.13,1.48,.17)),metal);
    post.position.set(Math.cos(a)*14.63,-3.5,Math.sin(a)*14.63);post.rotation.y=-a;dome.add(post);
    if(i%5===0) {
      const seam=new THREE.Mesh(geo(new THREE.BoxGeometry(.035,2.95,.04)),metal);
      seam.position.set(Math.cos(a)*14.54,-6.68,Math.sin(a)*14.54);dome.add(seam);
    }
  }
  const rim=new THREE.Mesh(geo(new THREE.TorusGeometry(shellRadius*Math.sqrt(1-.84*.84),.16,8,80)),metal);
  rim.position.copy(openingAxis).multiplyScalar(shellRadius*.84);rim.quaternion.setFromUnitVectors(v(0,0,1),openingAxis);crown.add(rim);
  const shutterTrack=new THREE.Mesh(geo(new THREE.TorusGeometry(shellRadius*Math.sqrt(1-.84*.84)+.48,.055,5,80)),metal);
  shutterTrack.position.copy(rim.position).addScaledVector(openingAxis,.035);shutterTrack.quaternion.copy(rim.quaternion);crown.add(shutterTrack);
  const apertureFrame=new THREE.Group();apertureFrame.position.copy(rim.position);apertureFrame.quaternion.copy(rim.quaternion);crown.add(apertureFrame);
  const apertureRadius=shellRadius*Math.sqrt(1-.84*.84);
  const chamberFloor=new THREE.Mesh(geo(new THREE.CircleGeometry(14.15,64)),innerFloor);
  chamberFloor.rotation.x=-Math.PI/2;chamberFloor.position.y=.04;dome.add(chamberFloor);
  const apertureInterior=new THREE.Group();
  apertureInterior.position.copy(rim.position).addScaledVector(openingAxis,-1.4);
  apertureInterior.quaternion.copy(rim.quaternion);crown.add(apertureInterior);
  const shadowPocket=new THREE.Mesh(geo(new THREE.CircleGeometry(apertureRadius*.98,64)),innerFloor);
  shadowPocket.position.z=-.9;apertureInterior.add(shadowPocket);
  for(const angle of [.3,2.4,4.45]) {
    const rib=new THREE.Mesh(geo(new THREE.BoxGeometry(.12,apertureRadius*1.75,.16)),interiorMetal);
    rib.rotation.z=angle;rib.position.z=-.68;apertureInterior.add(rib);
  }
  const innerOptic=new THREE.Mesh(geo(new THREE.TorusGeometry(2.25,.1,6,40)),interiorMetal);
  innerOptic.position.set(-.8,-.9,-.4);apertureInterior.add(innerOptic);
  for(let i=0;i<12;i++) {
    const a=i/12*Math.PI*2;
    const hinge=new THREE.Mesh(geo(new THREE.BoxGeometry(.16,.5,.21)),metal);
    hinge.position.set(Math.cos(a)*(apertureRadius+.25),Math.sin(a)*(apertureRadius+.25),.12);hinge.rotation.z=a-Math.PI/2;apertureFrame.add(hinge);
  }
  const domeBlueprint=new THREE.Group();domeBlueprint.position.copy(dome.position);scene.add(domeBlueprint);
  for(const y of [0,5.2,9.8]){const r=Math.sqrt(shellRadius*shellRadius-y*y);const ring=circle(r,domeBlueprint,secondary,64);ring.rotation.x=Math.PI/2;ring.position.y=y*.78;}
  for(let i=0;i<8;i++){const phi=i/8*Math.PI*2;addLine(Array.from({length:19},(_,j)=>{const a=j/18*Math.PI*.5;return v(Math.sin(a)*Math.cos(phi)*shellRadius,Math.cos(a)*shellRadius*.78,Math.sin(a)*Math.sin(phi)*shellRadius)}),domeBlueprint,secondary);}
  const annex=new THREE.Mesh(geo(new THREE.BoxGeometry(15,3.6,7.5)),baseMaterial);annex.position.set(-12,-6.4,-10.5);dome.add(annex);
  const annexRoof=new THREE.Mesh(geo(new THREE.BoxGeometry(15.5,.28,8)),metal);annexRoof.position.set(-12,-4.46,-10.5);dome.add(annexRoof);
  const serviceDoor=new THREE.Mesh(geo(new THREE.BoxGeometry(1.35,2.5,.08)),metal);serviceDoor.position.set(-15,-6.9,-6.7);dome.add(serviceDoor);
  for(let i=0;i<4;i++) {
    const vent=new THREE.Mesh(geo(new THREE.BoxGeometry(1.1,.6,.06)),glassMaterial);vent.position.set(-12+i*1.4,-5.4,-6.68);dome.add(vent);
  }
  const instrument = new THREE.Group(); instrument.position.y=24; scene.add(instrument);
  const mount = new THREE.Group(); mount.position.set(0, 7, 14); mount.rotation.set(.12, -.15, -.12); instrument.add(mount);
  circle(13.5, mount); circle(12.85, mount, secondary);
  const ringBack = new THREE.Group(); ringBack.position.z = -1.3; mount.add(ringBack); circle(13.5, ringBack, secondary);
  for (const a of [.1, 1.15, 2.2, 3.25, 4.3, 5.35]) {
    const p = v(Math.cos(a) * 13.5, Math.sin(a) * 13.5, 0);
    addLine([p, p.clone().add(v(0, 0, -1.3))], mount, secondary);
  }
  addLine([v(-17,-1,19),v(-8,-1,14),v(-8,5,14)], instrument, secondary);
  addLine([v(-16,-1,10),v(0,-1,10),v(0,2,14)], instrument, secondary);
  addLine([v(-8,-1,14),v(-3,8,14)], instrument);
  addLine([v(0,-1,10),v(5,7,14)], instrument);

  const barrel = new THREE.Group(); barrel.position.set(0, 7, 14); barrel.rotation.x = -.035; instrument.add(barrel);
  const barrelSections = [{z:9,r:4.15},{z:1,r:4.6},{z:-14,r:4.9},{z:-30,r:5.2},{z:-47,r:5.8}];
  barrelSections.forEach(({z,r}, index) => {
    const ring = new THREE.Group(); ring.position.z = z; barrel.add(ring); circle(r, ring, index === 0 || index === 4 ? white : secondary, 56);
  });
  for (const angle of [0, Math.PI/2, Math.PI, Math.PI*1.5]) {
    addLine(barrelSections.map(({z,r}) => v(Math.cos(angle)*r,Math.sin(angle)*r,z)), barrel);
  }
  for (const angle of [Math.PI/4,Math.PI*1.25]) {
    addLine([v(Math.cos(angle)*4.6,Math.sin(angle)*4.6,1),v(Math.cos(angle+Math.PI/2)*4.9,Math.sin(angle+Math.PI/2)*4.9,-14),v(Math.cos(angle)*5.2,Math.sin(angle)*5.2,-30)], barrel, secondary);
  }
  // Primary mirror, radial supports and a sparse maintenance spine make it an optical instrument.
  const primary = new THREE.Group(); primary.position.set(0, 7, 23); instrument.add(primary);
  circle(4.15, primary); circle(3.85, primary, secondary);
  const mirrorGlass = new THREE.Mesh(geo(new THREE.CircleGeometry(3.85, 48)), mat(new THREE.MeshBasicMaterial({ color: '#a5c8cc', transparent: true, opacity: .045, side: THREE.DoubleSide, depthWrite: false })));
  primary.add(mirrorGlass);
  for (const angle of [0, Math.PI*2/3, Math.PI*4/3]) addLine([v(0,0,-.4),v(Math.cos(angle)*4.15,Math.sin(angle)*4.15,0)], primary, secondary);
  const secondaryMirror = new THREE.Group(); secondaryMirror.position.z = -46.9; barrel.add(secondaryMirror); circle(.75, secondaryMirror, secondary, 28);
  for (const angle of [0, Math.PI*2/3, Math.PI*4/3]) addLine([v(0,0,0),v(Math.cos(angle)*5.8,Math.sin(angle)*5.8,0)], secondaryMirror, secondary);
  const walkway = new THREE.Group(); instrument.add(walkway);
  for (const x of [-6.9,-5.1]) {
    addLine([v(x,1,19),v(x,1,-34)],walkway,secondary);
    addLine([v(x,2,19),v(x,2,-34)],walkway,secondary);
  }
  for (const z of [17,9,1,-7,-15,-23,-31]) {
    addLine([v(-6.9,1,z),v(-5.1,1,z)],walkway,secondary);
    addLine([v(-6.9,1,z),v(-6.9,2,z)],walkway,secondary);
  }

  const mainMirrorMaterial = lineMat('#edf4ef', .9);
  const about = new THREE.Group(); about.position.set(7, 7.3, 20); instrument.add(about);
  circle(1.75, about, mainMirrorMaterial, 44); circle(1.35, about, secondary, 36);
  addLine([v(-1.75,0,0),v(1.75,0,0)],about,secondary);
  addLine([v(0,-1.75,0),v(0,1.75,0)],about,secondary);
  addLine([v(0,-1.75,0),v(0,-5,0),v(-3,-5,0)],about,secondary);
  register('about',about,mainMirrorMaterial,false,46);

  const recordMaterial = lineMat('#edf4ef', .88);
  const recordRack = new THREE.Group(); recordRack.position.set(-5.4,6.3,1); instrument.add(recordRack);
  addLine([v(-2,-3,1),v(-2,3,-3),v(2,3,-3),v(2,-3,1)],recordRack,secondary);
  for (let i=0;i<4;i++) {
    const record = new THREE.Group(); record.position.set(i%2 ? .9 : -1,1.9-i*1.4,-i*.6); record.rotation.y = -.12+i*.07;
    recordRack.add(record); edges(new THREE.BoxGeometry(2.8,.9,.12),record,recordMaterial);
    const anchor = new THREE.Object3D(); anchor.position.set(1.1,0,.3); record.add(anchor); register(`article-${i}`,anchor,undefined,true,22);
  }
  const rackAnchor = new THREE.Object3D(); rackAnchor.position.set(-2.8,2.1,0); recordRack.add(rackAnchor);
  register('articles',rackAnchor,recordMaterial,false,40);

  const alignMaterial = lineMat('#edf4ef', .88);
  const alignment = new THREE.Group(); alignment.position.set(5.1,5,-19); instrument.add(alignment);
  circle(2.1,alignment,alignMaterial,48); circle(2.5,alignment,secondary,48);
  for (let i=0;i<4;i++) {
    const a = Math.PI/4 + i*Math.PI/2;
    const part = new THREE.Group(); part.position.set(Math.cos(a)*3.8,Math.sin(a)*3.8,-(i%2)*.6); alignment.add(part);
    edges(new THREE.OctahedronGeometry(.4),part,alignMaterial);
    addLine([v(0,0,0),part.position],alignment,secondary);
    register(`pr-${i}`,part,undefined,true,23);
  }
  register('source',alignment,alignMaterial,false,37);
  const gitcode = new THREE.Object3D(); gitcode.position.set(0,-5,0); alignment.add(gitcode); register('gitcode',gitcode,undefined,true,22);

  const echoMaterial = lineMat('#edf4ef', .88);
  const well = new THREE.Group(); well.position.set(-4,3.9,-39); well.rotation.y = .2; instrument.add(well);
  for (let i=0;i<4;i++) { const r=new THREE.Group(); r.position.z=-i*.75; well.add(r); circle(1.8-i*.12,r,i===0?echoMaterial:secondary,48); }
  for (const a of [0,Math.PI/2,Math.PI,Math.PI*1.5]) addLine([v(Math.cos(a)*1.8,Math.sin(a)*1.8,0),v(Math.cos(a)*1.44,Math.sin(a)*1.44,-2.25)],well,secondary);
  addLine([v(-2,0,.1),v(0,0,-3),v(2,0,.1)],well,ghost);
  register('guestbook',well,echoMaterial,false,36);

  // Delayed outlines are stationary in the world: only the observer moves.
  const echoRing = new THREE.Group(); echoRing.position.copy(mount.position).add(v(-.55,.25,-3)); echoRing.rotation.copy(mount.rotation); instrument.add(echoRing);
  circle(13.5,echoRing,ghost);
  const lightPath = addLine(new THREE.CatmullRomCurve3([v(-3,7,24),v(-2,7,-12),v(0,5,-45)]).getPoints(100),instrument,amber);
  const opticalReturn = addLine(new THREE.CatmullRomCurve3([v(2.4,7,-33),v(.25,7,22),v(-1.1,6,-30)]).getPoints(100),instrument,amber);
  const apertureGlow = mat(new THREE.MeshBasicMaterial({ color: '#f1c28f', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  const apertureLight = new THREE.Mesh(geo(new THREE.CircleGeometry(4.4,48)),apertureGlow);
  apertureLight.position.copy(openingAxis).multiplyScalar(shellRadius*.845);
  apertureLight.quaternion.copy(rim.quaternion);crown.add(apertureLight);
  const incidentMaterial = lineMat('#efd3a9',0);
  const apertureCenter = observatoryPoint(dome.position.clone().add(apertureLight.position.clone().multiply(crown.scale)));
  const incidentRay = addLine([v(-43,67,102),apertureCenter,observatoryPoint(v(-3,31,24))],scene,incidentMaterial);
  for (const part of [dome,domeBlueprint,instrument]) {
    part.position.copy(observatoryPoint(part.position));
    part.scale.setScalar(OBSERVATORY_SCALE);
  }
  const returnMaterial = lineMat('#ecc596',0);
  const returnCurve = new THREE.CatmullRomCurve3([
    observatoryPoint(v(0,29,-36)),v(12,52,-42),v(43,70,-64),
    v(69,44,-94),memoryPoint(v(65,17.87,-112)),
  ],false,'centripetal');
  const returnThread = addLine(returnCurve.getPoints(180),scene,returnMaterial);

  const postcard=new THREE.Group();postcard.position.copy(memoryPoint(v(65,17.825,-112)));postcard.scale.setScalar(MEMORY_SCALE);postcard.rotation.set(-Math.PI/2,0,-.08);postcard.visible=false;school.forecourt.visible=false;scene.add(postcard);
  const cardPaper=mat(new THREE.MeshStandardMaterial({color:'#fff3d8',roughness:.95,side:THREE.DoubleSide}));
  const card=new THREE.Mesh(geo(new THREE.BoxGeometry(5.6,3.65,.045)),cardPaper);postcard.add(card);
  const imageTexture=new THREE.TextureLoader().load('/images/dream/ushimizu-sunset.jpg',texture=>{
    if(disposed){texture.dispose();return;}
    texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
    const photograph=new THREE.Mesh(geo(new THREE.PlaneGeometry(5.12,5.12/(texture.image.width/texture.image.height))),mat(new THREE.MeshBasicMaterial({map:texture,toneMapped:false,side:THREE.DoubleSide})));
    photograph.position.set(0,.14,.027);postcard.add(photograph);schedule();
  });textures.add(imageTexture);
  const characters=new THREE.Group();characters.name='original-nine-characters';characters.position.copy(school.group.position);characters.scale.setScalar(MEMORY_SCALE);characters.visible=false;scene.add(characters);
  // Bundle the crop metadata so a separate JSON request cannot silently remove the entire cast.
  let charactersLoaded=0;
  let characterFailed=false;
  root.dataset.characterAssets='loading';
  const characterScale=21.12/characterData.sourceWidth;
  const characterOrigin=characterData.sourceWidth*(555/1080);
  const characterLoader=new THREE.TextureLoader();
  characterData.characters.forEach((crop,index)=>{
    const texture=characterLoader.load(`/images/dream/characters/${crop.file}`,loaded=>{
      if(disposed){loaded.dispose();return;}
      charactersLoaded++;
      root.dataset.characterAssets=characterFailed?'error':charactersLoaded===9?'ready':'loading';schedule();
    },undefined,error=>{
      if(disposed)return;
      characterFailed=true;
      root.dataset.characterAssets='error';
      console.error(`人物素材加载失败：${crop.file}`,error);schedule();
    });
    textures.add(texture);texture.colorSpace=THREE.SRGBColorSpace;
    const material=mat(new THREE.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.18,side:THREE.DoubleSide,forceSinglePass:true,toneMapped:false,depthWrite:true}));
    const mesh=new THREE.Mesh(geo(new THREE.PlaneGeometry(crop.width*characterScale,crop.height*characterScale)),material);
    mesh.name=`original-character-${index+1}`;
    mesh.position.set((crop.x+crop.width/2-characterOrigin)*characterScale,(characterData.sourceHeight-crop.y-crop.height/2)*characterScale+.025,index%2*.035);
    characters.add(mesh);
  });
  // Scroll-keyed views share one continuous world. A high aerial return leads down to the postcard, then the school gate.
  const keys=[
    {p:0,pos:v(132,78,174),look:v(-18,8,-35)},
    {p:.105,pos:v(70,66,95),look:observatoryPoint(v(0,29,7))},
    {p:.205,pos:v(23,47,46),look:v(0,32,7)},
    {p:.28,pos:v(10,33,29),look:v(0,31,5)},
    {p:.33,pos:v(2.5,30.2,17),look:v(-1.2,30.1,-1)},
    {p:.41,pos:v(1,30.2,13),look:v(-1.5,30.1,-1.5)},
    {p:.475,pos:v(-.2,30.1,9.5),look:v(-1.5,30,-3)},
    {p:.52,pos:v(-.8,30,5),look:v(-.5,30,-12)},
    {p:.56,pos:v(.5,29.5,-8),look:v(2,29,-26)},
    {p:.595,pos:v(1.2,28.6,-22),look:v(-1,28,-39)},
    {p:.625,pos:v(-.2,27.8,-36),look:v(0,30,-57)},
    {p:.64,pos:v(12,46,-58),look:v(5,18,-25)},
    {p:.72,pos:v(174,208,214),look:v(8,5,-76)},
    {p:.795,pos:v(112,112,-14),look:memoryPoint(v(65,17.87,-112))},
    {p:.85,pos:v(67,35,-103),look:v(65,17.9,-112)},
    {p:.895,pos:v(65,21.8,-108),look:v(65,17.87,-112)},
    {p:.904,pos:v(65,21.8,-108),look:v(65,17.87,-112)},
    {p:.925,pos:v(65,20.5,-108),look:v(65,20,-119)},
    {p:.97,pos:v(65,21.5,-110),look:v(65,24.5,-137)},
    {p:1,pos:v(65,21.5,-110),look:v(65,24.5,-137)},
  ].map(key=>{
    if(key.p>=.205&&key.p<=.64)return {...key,pos:observatoryPoint(key.pos),look:observatoryPoint(key.look)};
    if(key.p>=.85)return {...key,pos:memoryPoint(key.pos),look:memoryPoint(key.look)};
    return key;
  });
  function cameraPath(p:number) {
    let i=keys.findIndex((_,index)=>index<keys.length-1&&p<=keys[index+1].p);if(i<0)i=keys.length-2;
    const a=keys[i],b=keys[i+1],t=clamp((p-a.p)/(b.p-a.p));
    const sample=(field:'pos'|'look')=>{
      if(a[field].equals(b[field]))return a[field].clone();
      const before=keys[Math.max(0,i-1)],after=keys[Math.min(keys.length-1,i+2)];
      const m0=b[field].clone().sub(before[field]).multiplyScalar((b.p-a.p)/(b.p-before.p||1)*.62);
      const m1=after[field].clone().sub(a[field]).multiplyScalar((b.p-a.p)/(after.p-a.p||1)*.62);
      const t2=t*t,t3=t2*t;
      return a[field].clone().multiplyScalar(2*t3-3*t2+1).addScaledVector(m0,t3-2*t2+t).addScaledVector(b[field],-2*t3+3*t2).addScaledVector(m1,t3-t2);
    };
    return {position:sample('pos'),focus:sample('look')};
  }
  const worldPosition=new THREE.Vector3();
  const screenPosition=new THREE.Vector3();
  const cameraDirection=new THREE.Vector3();
  const toObject=new THREE.Vector3();
  const occlusionRay=new THREE.Raycaster();
  const frustum=new THREE.Frustum();
  const clipMatrix=new THREE.Matrix4();
  const targetByLink=new Map(anchors.map(anchor=>[anchor.node,anchor]));
  const originals=new Map(anchors.map(anchor=>[anchor.material,anchor.material?.opacity]));

  const guides=new Map([...root.querySelectorAll<SVGLineElement>('[data-guide]')].map(line=>[line.dataset.guide,line]));
  type LabelBox={x:number;y:number;width:number;height:number};
  const overlaps=(a:LabelBox,b:LabelBox)=>a.x<b.x+b.width+16 && a.x+a.width+16>b.x && a.y<b.y+b.height+14 && a.y+a.height+14>b.y;

  const labelElements=new Map(anchors.map(anchor=>[anchor,anchor.detail?anchor.node:anchor.node.querySelector<HTMLElement>('.part-caption')!]));
  const labelSizes=new Map<Anchor,{width:number;height:number}>();
  const prNotes=[...root.querySelectorAll<HTMLElement>('.pr-note')];
  let labelSizesDirty=true;
  function labelsChanged(){labelSizesDirty=true;schedule();}
  function measureLabels(){
    // A single preparation, read and restore phase replaces per-label forced layouts.
    const previous=anchors.map(({node})=>({hidden:node.hidden,visibility:node.style.visibility}));
    anchors.forEach(({node})=>{node.hidden=false;node.style.visibility='hidden';});
    anchors.forEach(anchor=>{const label=labelElements.get(anchor)!;labelSizes.set(anchor,{width:label.offsetWidth,height:label.offsetHeight});});
    anchors.forEach(({node},index)=>{node.hidden=previous[index]!.hidden;node.style.visibility=previous[index]!.visibility;});
    labelSizesDirty=false;
  }
  function projectAnchors(isMemory:boolean,progress:number) {
    if(!isMemory&&labelSizesDirty)measureLabels();
    const width=viewport.clientWidth, height=viewport.clientHeight;
    guides.forEach(line=>line.setAttribute('visibility','hidden'));
    if(isMemory){anchors.forEach(({node})=>{node.hidden=true;});prNotes.forEach(node=>{node.hidden=true;});return;}
    camera.getWorldDirection(cameraDirection);
    clipMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse); frustum.setFromProjectionMatrix(clipMatrix);
    const placed:LabelBox[]=[];
    const articleOpacity=smooth(.29,.325,progress)*(1-smooth(.475,.515,progress));
    const labels:{anchor:Anchor;label:HTMLElement;x:number;y:number;fade:number;preferred:LabelBox}[]=[];
    let prVisible=false;
    for(const anchor of anchors) {
      anchor.object.getWorldPosition(worldPosition);
      const distance=camera.position.distanceTo(worldPosition);
      toObject.copy(worldPosition).sub(camera.position);
      const normalizedDistance=distance/OBSERVATORY_SCALE;
      const readingArticles=articleOpacity>.01;
      const belongsToSource=anchor.node.dataset.anchor==='source'||anchor.node.dataset.anchor==='gitcode'||anchor.node.dataset.anchor?.startsWith('pr-');
      let visible=!(readingArticles&&belongsToSource)&&!anchor.node.hasAttribute('data-empty') && normalizedDistance>2.3 && distance<(anchor.maxDistance||34*OBSERVATORY_SCALE) && cameraDirection.dot(toObject)>0 && frustum.containsPoint(worldPosition);
      if(visible) {
        occlusionRay.set(camera.position,toObject.normalize()); occlusionRay.far=Math.max(.05,distance-.6*OBSERVATORY_SCALE);
        if(occlusionRay.intersectObjects(terrain,false).length) visible=false;
      }
      const fade=smooth(2.3,5,normalizedDistance)*(1-smooth((anchor.maxDistance||34*OBSERVATORY_SCALE)*.72,anchor.maxDistance||34*OBSERVATORY_SCALE,distance));
      anchor.node.hidden=!visible || fade<.08;
      if(anchor.node.hidden) continue;
      screenPosition.copy(worldPosition).project(camera);
      const x=(screenPosition.x*.5+.5)*width, y=(-screenPosition.y*.5+.5)*height;
      anchor.node.style.setProperty('--visibility',String(Math.max(.78,fade)));
      anchor.node.style.setProperty('--hit-scale',String(clamp(19/normalizedDistance,.6,1.8)));
      const label=labelElements.get(anchor)!;
      const name=anchor.node.dataset.anchor!;
      const index=Number(name.split('-')[1]);
      const left=name.startsWith('pr-')?(index===1||index===2):name.startsWith('article-')?index%2===0:x>width*.66;
      const {width:w,height:h}=labelSizes.get(anchor)!;
      const preferred={x:clamp(x+(left?-w-30:30),24,width-w-24),y:clamp(y-h*.4,52,height-h-64),width:w,height:h};
      if(!anchor.detail) anchor.node.style.transform=`translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
      labels.push({anchor,label,x,y,fade,preferred});
    }
    labels.sort((a,b)=>Number(!!a.anchor.detail)-Number(!!b.anchor.detail)||b.fade-a.fade||a.preferred.y-b.preferred.y);
    for(const item of labels) {
      const preferred=item.preferred;
      const ys=[preferred.y,52,height-preferred.height-64,...placed.flatMap(box=>[box.y-preferred.height-16,box.y+box.height+16])];
      const xs=[preferred.x,24,width-preferred.width-24,...placed.flatMap(box=>[box.x-preferred.width-18,box.x+box.width+18])];
      let box:LabelBox|undefined,bestDistance=Infinity;
      if(preferred.width<=width-48&&preferred.height<=height-116)for(const x of xs)for(const y of ys){
        const cx=clamp(x,24,width-preferred.width-24),cy=clamp(y,52,height-preferred.height-64);
        const distance=(cx-preferred.x)**2+(cy-preferred.y)**2;
        if(distance>=bestDistance)continue;
        const candidate={...preferred,x:cx,y:cy};
        if(placed.some(other=>overlaps(candidate,other)))continue;
        box=candidate;bestDistance=distance;
      }
      if(!box){item.anchor.node.hidden=true;continue;}
      placed.push(box);
      if(item.anchor.node.hasAttribute('data-pr'))prVisible=true;
      const lx=item.anchor.detail?box.x:box.x-item.x, ly=item.anchor.detail?box.y:box.y-item.y;
      item.label.style.transform=`translate3d(${lx.toFixed(2)}px,${ly.toFixed(2)}px,0)`;
      const guide=guides.get(item.anchor.node.dataset.anchor);
      if(guide) {
        guide.setAttribute('x1',String(item.x)); guide.setAttribute('y1',String(item.y));
        guide.setAttribute('x2',String(clamp(item.x,box.x,box.x+box.width)));
        guide.setAttribute('y2',String(clamp(item.y,box.y+8,box.y+box.height-8)));
        guide.setAttribute('opacity',String(item.fade*.55)); guide.setAttribute('visibility','visible');
      }
    }
    prNotes.forEach(node=>{node.hidden=!prVisible;});
  }

  function setInnHover(on:boolean) {
    if(innHovered===on)return;
    innHovered=on;root.dataset.innHovered=String(on);schedule();
  }
  function openInn() {
    if(disposed)return;
    if(innPhase==='exterior'){beginInnEntry();return;}
    if(innPhase!=='idle')return;
    if(openingActive)finishOpening(true);
    innStartPosition.copy(camera.position);innStartFocus.copy(currentFocus);
    innEntryScroll=scrollY;innTime=0;innLastFrame=0;
    innPhase=options.reducedMotion?'exterior':'approaching';setInnHover(false);
    root.classList.add('is-inn-scene');
    if(innEnter)innEnter.hidden=true;
    if(innReturn){innReturn.hidden=false;innReturn.focus({preventScroll:true});}
    if(innStatus)innStatus.textContent='旅馆外观。点击建筑进入缘侧，使用返回按钮离开。';
    schedule();
  }
  function finishInnReturn() {
    innPhase='idle';innTime=0;innLastFrame=0;
    innMemory.group.visible=false;town.group.visible=true;town.inn.group.visible=true;
    root.classList.remove('is-inn-scene');root.style.removeProperty('--inn-shade');
    root.dataset.innView='idle';root.dataset.innCharacterVisible='false';canvas.style.cursor='';
    if(innEnter)innEnter.setAttribute('aria-label','查看旅馆');
    if(innCharacterHit)innCharacterHit.hidden=true;
    if(innReturn){innReturn.hidden=true;innReturn.disabled=false;}
    if(innStatus)innStatus.textContent='已返回俯瞰视角。';
    schedule();root.focus({preventScroll:true});
  }
  function closeInn() {
    if(innPhase==='idle'||innPhase==='return-dark'||innPhase==='return-light')return;
    dismissInnDialogue(false);setInnHover(false);
    if(innEnter)innEnter.hidden=true;
    if(innCharacterHit)innCharacterHit.hidden=true;
    if(options.reducedMotion){finishInnReturn();return;}
    innReturnInside=innMemory.group.visible;
    innReturnPosition.copy(camera.position);innReturnFocus.copy(currentFocus);
    innReturnShade=Number(root.style.getPropertyValue('--inn-shade'))||0;
    innPhase='return-dark';innTime=0;innLastFrame=0;canvas.style.cursor='';
    if(innReturn)innReturn.disabled=true;
    if(innStatus)innStatus.textContent='正在返回俯瞰视角。';
    schedule();
  }
  function beginInnEntry() {
    if(innPhase!=='exterior')return;
    setInnHover(false);
    if(innEnter)innEnter.hidden=true;
    if(innReturn)innReturn.focus({preventScroll:true});
    canvas.style.cursor='';
    if(options.reducedMotion){enterInnInterior();return;}
    innPhase='fading';innTime=0;innLastFrame=0;schedule();
  }
  function enterInnInterior() {
    innPhase=options.reducedMotion?'inside':'revealing';innTime=0;innLastFrame=0;
    if(innStatus)innStatus.textContent=root.dataset.innCharacter==='error'?'人物图片未能加载，请重新打开三维场景。':'缘侧与庭院。可以点击千歌交谈，使用返回按钮离开。';
    schedule();
  }
  function innKey(event:KeyboardEvent) {
    if(innPhase==='idle')return;
    if(event.key==='Escape'){
      if(innDialogue&&!innDialogue.hidden){event.preventDefault();dismissInnDialogue();}
      return;
    }
    if(['ArrowDown','PageDown','ArrowUp','PageUp','Home','End'].includes(event.key))event.preventDefault();
    else if(event.key===' '&&![innEnter,innReturn,innCharacterHit,innDialogue].includes(document.activeElement as HTMLButtonElement))event.preventDefault();
  }
  function innWheel(event:WheelEvent) {
    if(innPhase!=='idle'&&!event.ctrlKey)event.preventDefault();
  }
  function innTouchMove(event:TouchEvent) {
    if(innPhase!=='idle'&&event.touches.length===1)event.preventDefault();
  }
  function pointInnRay(event:PointerEvent|MouseEvent) {
    const bounds=canvas.getBoundingClientRect();
    innPointer.set((event.clientX-bounds.left)/bounds.width*2-1,-(event.clientY-bounds.top)/bounds.height*2+1);
    // Use the current inverse projection, including the flat-to-perspective opening.
    const near=new THREE.Vector3(innPointer.x,innPointer.y,-1).unproject(camera);
    const far=new THREE.Vector3(innPointer.x,innPointer.y,1).unproject(camera);
    innRay.set(near,far.sub(near).normalize());
  }
  function innHit(event:PointerEvent|MouseEvent) {
    if((innPhase!=='idle'&&innPhase!=='exterior')||innEnter?.hidden)return false;
    pointInnRay(event);
    const hits=innRay.intersectObject(town.inn.group,true);
    if(!hits.length)return false;
    if(innPhase==='exterior'){
      const point=town.inn.group.worldToLocal(hits[0]!.point.clone());
      if(point.y<.75||point.x<-5.55||point.x>7.1||point.z>5.1)return false;
    }
    innRay.far=Math.max(.05,hits[0]!.distance-.1);
    const blocked=innRay.intersectObjects(terrain,false).length>0;
    innRay.far=Infinity;
    return !blocked;
  }
  function characterHit(event:PointerEvent|MouseEvent) {
    if(innPhase!=='inside'||!innReady||!innAlpha)return false;
    pointInnRay(event);
    const hit=innRay.intersectObject(innCharacter,false)[0];
    if(!hit?.uv)return false;
    const x=clamp(Math.floor(hit.uv.x*innImageWidth),0,innImageWidth-1);
    const y=clamp(Math.floor((1-hit.uv.y)*innImageHeight),0,innImageHeight-1);
    return innAlpha[y*innImageWidth+x]!>=21;
  }
  function openInnDialogue() {
    if(innPhase!=='inside'||!innReady||!innDialogue)return;
    innDialogue.hidden=false;innCharacterHit?.setAttribute('aria-expanded','true');
    innDialogue.focus({preventScroll:true});
    if(innStatus)innStatus.textContent='千歌：一起乘凉吧~';
  }
  function dismissInnDialogue(restoreFocus=true) {
    if(!innDialogue)return;
    const wasOpen=!innDialogue.hidden;innDialogue.hidden=true;
    innCharacterHit?.setAttribute('aria-expanded','false');
    if(wasOpen&&restoreFocus)innCharacterHit?.focus({preventScroll:true});
  }
  const innDismiss=()=>dismissInnDialogue();
  function innClick(event:MouseEvent) { if(innHit(event))openInn();else if(characterHit(event))openInnDialogue(); }
  function innHover(event:PointerEvent) {
    const building=innHit(event);setInnHover(building);
    canvas.style.cursor=building||characterHit(event)?'pointer':'';
  }
  const innPointerLeave=()=>{setInnHover(false);canvas.style.cursor='';};
  const innFocus=()=>setInnHover(true),innBlur=()=>setInnHover(false);
  const innBack=()=>closeInn();
  function projectInn(daylight:number) {
    if(!innEnter)return;
    if((innPhase!=='idle'&&innPhase!=='exterior')||daylight<.65){innEnter.hidden=true;setInnHover(false);return;}
    innEnter.setAttribute('aria-label',innPhase==='exterior'?'进入缘侧':'查看旅馆');
    const center=innBounds.getCenter(new THREE.Vector3());
    const direction=center.clone().sub(camera.position);
    if(direction.length()>480||camera.getWorldDirection(new THREE.Vector3()).dot(direction)<=0){innEnter.hidden=true;return;}
    innRay.set(camera.position,direction.clone().normalize());innRay.far=Math.max(.1,direction.length()-4);
    const blocked=innRay.intersectObjects(terrain,false).length>0;innRay.far=Infinity;
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    for(const x of [innBounds.min.x,innBounds.max.x])for(const y of [innBounds.min.y,innBounds.max.y])for(const z of [innBounds.min.z,innBounds.max.z]){
      innScreenPoint.set(x,y,z).project(camera);
      left=Math.min(left,(innScreenPoint.x*.5+.5)*viewport.clientWidth);right=Math.max(right,(innScreenPoint.x*.5+.5)*viewport.clientWidth);
      top=Math.min(top,(-innScreenPoint.y*.5+.5)*viewport.clientHeight);bottom=Math.max(bottom,(-innScreenPoint.y*.5+.5)*viewport.clientHeight);
    }
    const width=Math.max(44,right-left),height=Math.max(44,bottom-top);
    left=(left+right-width)/2;top=(top+bottom-height)/2;
    innEnter.hidden=blocked||left>=viewport.clientWidth||top>=viewport.clientHeight||left+width<=0||top+height<=0;
    if(!innEnter.hidden){
      const visibleWidth=Math.min(viewport.clientWidth,Math.max(44,Math.min(left+width,viewport.clientWidth)-Math.max(0,left)));
      const visibleHeight=Math.min(viewport.clientHeight,Math.max(44,Math.min(top+height,viewport.clientHeight)-Math.max(0,top)));
      Object.assign(innEnter.style,{left:`${clamp(left,0,viewport.clientWidth-visibleWidth)}px`,top:`${clamp(top,0,viewport.clientHeight-visibleHeight)}px`,width:`${visibleWidth}px`,height:`${visibleHeight}px`});
    }
  }
  function projectInnCharacter() {
    if(!innCharacterHit)return;
    innCharacterHit.hidden=innPhase!=='inside'||!innReady;
    if(innCharacterHit.hidden)return;
    const point=innMemory.group.localToWorld(innMemory.character.imageToLocal(.51,.48)).project(camera);
    innCharacterHit.style.left=`${(point.x*.5+.5)*viewport.clientWidth-24}px`;
    innCharacterHit.style.top=`${(-point.y*.5+.5)*viewport.clientHeight-24}px`;
    innCharacterHit.style.width='48px';innCharacterHit.style.height='48px';
  }
  function updateWorld() {
    const rect=root.getBoundingClientRect();
    const span=Math.max(1,root.offsetHeight-innerHeight);
    const journeyProgress=clamp(-rect.top/span);
    const p=innPhase==='idle'||innPhase==='return-light'?journeyProgress:0;
    const path=cameraPath(p);
    camera.position.copy(path.position);
    // Scaling the final camera and its subjects equally preserves the existing close composition.
    const finalPullback=Math.max(0,1.65/camera.aspect-1)*8*MEMORY_SCALE*smooth(.92,.97,p);
    camera.position.z+=finalPullback;
    camera.updateProjectionMatrix();
    if(openingActive&&p<.002){
      const relief=smooth(.16,1,openingTime/openingDuration);
      const remaining=1-relief;
      camera.position.add(v(22,17,26).multiplyScalar(remaining));
      const distance=camera.position.distanceTo(path.focus);
      const halfHeight=Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*distance;
      const parallel=new THREE.Matrix4().makeOrthographic(-halfHeight*camera.aspect,halfHeight*camera.aspect,halfHeight,-halfHeight,-Math.max(180,halfHeight),camera.far,THREE.WebGLCoordinateSystem);
      for(let i=0;i<16;i++)camera.projectionMatrix.elements[i]=THREE.MathUtils.lerp(parallel.elements[i]!,camera.projectionMatrix.elements[i]!/distance,relief);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    currentFocus.copy(path.focus);
    let innShade=0;
    const inside=innPhase==='inside'||innPhase==='revealing'||(innPhase==='return-dark'&&innReturnInside);
    if(innPhase==='return-light'){
      innShade=1-smooth(100,750,innTime);
    }else if(innPhase==='return-dark'){
      camera.position.copy(innReturnPosition);currentFocus.copy(innReturnFocus);
      innShade=THREE.MathUtils.lerp(innReturnShade,1,smooth(0,550,innTime));
    }else if(innPhase!=='idle'&&!inside){
      const t=innPhase==='approaching'?smooth(0,2200,innTime):1;
      camera.position.lerpVectors(innStartPosition,town.inn.exteriorPosition,t);
      currentFocus.lerpVectors(innStartFocus,town.inn.exteriorFocus,t);
      innShade=innPhase==='fading'?smooth(0,500,innTime):0;
    }else if(inside){
      camera.position.copy(innMemory.getCameraPosition(camera.aspect));currentFocus.copy(innMemory.cameraFocus);
      innShade=innPhase==='inside'?0:1-smooth(100,650,innTime);
    }
    innMemory.group.visible=inside;town.inn.group.visible=!inside;town.group.visible=!inside;
    sea.visible=farSea.visible=!inside;
    if(innPhase!=='idle'){
      root.style.setProperty('--inn-shade',String(innShade));
      root.dataset.innView=innPhase==='return-light'?'overview':inside?'interior':'exterior';
      root.dataset.innCharacterVisible=String(inside&&innReady);
    }
    camera.lookAt(currentFocus);camera.updateMatrixWorld();sky.position.copy(camera.position);
    const entering=smooth(.11,.30,p),returning=smooth(.605,.73,p);
    const daylight=1-entering*(1-returning),sunset=smooth(.65,.96,p);
    sunsetAmount=sunset;
    const skyColor=afternoon.clone().lerp(evening,sunset);
    (scene.background as THREE.Color).copy(cold).lerp(skyColor,daylight);
    const fog=scene.fog as THREE.Fog;fog.color.copy(scene.background as THREE.Color);
    fog.near=70+daylight*100;fog.far=300+daylight*450;
    skyMaterial.uniforms.uDaylight.value=daylight;skyMaterial.uniforms.uSunset.value=sunset;
    skyLight.color.copy(coldSkyLight).lerp(warmSkyLight,daylight);skyLight.groundColor.copy(coldGroundLight).lerp(warmGroundLight,daylight);skyLight.intensity=1.6+daylight*.65;
    sun.intensity=(1.25+daylight*1.65)*(1-sunset*.16);sun.color.setRGB(1,.74+daylight*.12-sunset*.075,.49+daylight*.12-sunset*.12);
    sun.position.set(-95,95-sunset*70,70-sunset*190);
    sunDirection.value.copy(sun.position).normalize();
    seaMaterial.uniforms.uWarm.value=sunset;seaMaterial.uniforms.uDaylight.value=daylight;
    const reveal=smooth(.914,.947,p);
    memoryReveal=reveal;
    postcardReveal=smooth(.825,.872,p);
    town.update(daylight,sunset);school.update(sunset,daylight);
    const dismantle=smooth(.13,.29,p)*(1-smooth(.63,.72,p));
    shellMaterial.opacity=baseMaterial.opacity=innerShell.opacity=innerFloor.opacity=interiorMetal.opacity=metal.opacity=1-dismantle;
    glassMaterial.opacity=.78*(1-dismantle);
    shellMaterial.depthWrite=baseMaterial.depthWrite=innerShell.depthWrite=innerFloor.depthWrite=interiorMetal.depthWrite=glassMaterial.depthWrite=metal.depthWrite=dismantle<.01;
    shellPieces.forEach(({mesh,out})=>mesh.position.copy(out).multiplyScalar(dismantle*15));
    dome.visible=dismantle<.995;domeBlueprint.visible=p>.12&&p<.68;
    const blueprint=smooth(.12,.28,p)*(1-smooth(.6,.7,p));
    instrument.visible=blueprint>.001;
    white.opacity=.86*blueprint;secondary.opacity=.48*blueprint;ghost.opacity=.12*blueprint;
    amber.opacity=(.38+smooth(.27,.52,p)*.32)*blueprint;
    lightPath.geometry.setDrawRange(0,Math.floor(smooth(.18,.36,p)*100)+1);
    opticalReturn.geometry.setDrawRange(0,Math.floor(smooth(.37,.58,p)*100)+1);
    incidentMaterial.opacity=.24*smooth(.045,.11,p)*(1-smooth(.25,.32,p));
    incidentRay.visible=incidentMaterial.opacity>.001;
    apertureGlow.opacity=.17*smooth(.04,.11,p)*(1-smooth(.18,.28,p));
    returnMaterial.opacity=.24*smooth(.605,.66,p)*(1-smooth(.875,.905,p));
    returnThread.visible=returnMaterial.opacity>.001;
    returnThread.geometry.setDrawRange(0,Math.floor(smooth(.605,.85,p)*180)+1);
    characters.visible=reveal>.001;school.group.visible=reveal>.001;
    postcard.visible=school.forecourt.visible=postcardReveal>.001;
    root.style.setProperty('--daylight',String(daylight));
    const inMemory=p>.935;
    if(inMemory!==activeMemory) {
      activeMemory=inMemory;
      document.dispatchEvent(new CustomEvent('bgm:scene',{detail:{active:inMemory}}));
    }
    meta.classList.toggle('is-memory',p>.635);
    root.classList.toggle('is-memory-scene',p>.935);
    root.classList.toggle('is-daylight-scene',daylight>.65);
    meta.classList.toggle('is-daylight',daylight>.65);
    meta.style.setProperty('--progress',String(p));
    projectAnchors(innPhase!=='idle'||p<.235||p>.635,p);
    projectInn(daylight);projectInnCharacter();
    root.dataset.innStage=innPhase;
    root.dataset.progress=journeyProgress.toFixed(5);
    root.dataset.camera=camera.position.toArray().map(n=>n.toFixed(3)).join(',');
    root.dataset.memoryReveal=reveal.toFixed(3);
    root.dataset.postcardReveal=postcardReveal.toFixed(3);
    root.dataset.postcardVisible=String(postcard.visible);
    root.dataset.schoolVisible=String(school.group.visible);
    root.dataset.characters=String(characters.visible?charactersLoaded:0);
    root.dataset.houses=String(town.group.userData.houseCount);
    root.dataset.villageBuildings=String(town.group.userData.villageBuildingCount);
    root.dataset.vehicles=String(town.group.userData.vehicleCount);
    root.dataset.movingBoats=String(town.group.userData.movingBoatCount);
    root.dataset.sailboats=String(town.group.userData.sailboatCount);
  }
  function requestFrame() {
    if(!frame&&!disposed&&!document.hidden)frame=requestAnimationFrame(now=>{frame=0;render(now);});
  }
  function drawInnRim() {
    if(!innHovered||(innPhase!=='idle'&&innPhase!=='exterior')||innEnter?.hidden)return;
    const width=Math.max(1,viewport.clientWidth),height=Math.max(1,viewport.clientHeight);
    if(innMask.width!==width||innMask.height!==height)innMask.setSize(width,height);
    innRimMaterial.uniforms.uPixel.value.set(1/width,1/height);
    const target=renderer.getRenderTarget(),autoClear=renderer.autoClear;
    const clearColor=renderer.getClearColor(new THREE.Color()),clearAlpha=renderer.getClearAlpha();
    try{
      renderer.setRenderTarget(innMask);renderer.setClearColor('#000000',0);renderer.autoClear=true;
      renderer.render(innMaskScene,camera);
      renderer.setRenderTarget(target);renderer.autoClear=false;renderer.render(innRimScene,compositeCamera);
    }finally{
      renderer.setRenderTarget(target);renderer.setClearColor(clearColor,clearAlpha);renderer.autoClear=autoClear;
    }
  }
  function drawWorld() {
    const cardTransition=postcardReveal>.001&&postcardReveal<1;
    const schoolTransition=memoryReveal>.001&&memoryReveal<1;
    if(cardTransition||schoolTransition) {
      // Each stage blends two complete depth-tested views, keeping walls and the nine silhouettes solid.
      const subjects=cardTransition?[postcard,school.forecourt]:[school.group,characters];
      const reveal=cardTransition?postcardReveal:memoryReveal;
      const size=renderer.getDrawingBufferSize(new THREE.Vector2());
      if(!memoryBackground||memoryBackground.image.width!==size.x||memoryBackground.image.height!==size.y) {
        memoryBackground?.dispose();
        memoryBackground=new THREE.FramebufferTexture(size.x,size.y);
        memoryBlend.uniforms.background.value=memoryBackground;
      }
      const visibility=scene.children.map(object=>object.visible);
      const autoClear=renderer.autoClear,background=scene.background;
      try {
        subjects.forEach(subject=>{subject.visible=false;});
        renderer.render(scene,camera);
        renderer.copyFramebufferToTexture(memoryBackground);
        if(schoolTransition){
          // Preserve scenery depth and add the school once. Its foreground contains no optical thread.
          scene.children.forEach((object,index)=>{object.visible=visibility[index]!&&(subjects.includes(object as THREE.Group)||object instanceof THREE.Light);});
          scene.background=null;renderer.autoClear=false;
        }else{
          // The translucent return ray crosses the postcard; keep its original full-view ordering.
          scene.children.forEach((object,index)=>{object.visible=visibility[index]!;});
        }
        renderer.render(scene,camera);
        memoryBlend.uniforms.opacity.value=1-reveal;
        renderer.autoClear=false;renderer.render(memoryComposite,compositeCamera);
      } finally {
        scene.children.forEach((object,index)=>{object.visible=visibility[index]!;});
        scene.background=background;renderer.autoClear=autoClear;
      }
    } else {
      if(memoryBackground) {
        memoryBackground.dispose();memoryBackground=undefined;
        memoryBlend.uniforms.background.value=null;
      }
      renderer.render(scene,camera);
    }
    if(openingActive){
      const size=renderer.getDrawingBufferSize(new THREE.Vector2());
      if(!openingTexture||openingTexture.image.width!==size.x||openingTexture.image.height!==size.y){
        openingTexture?.dispose();openingTexture=new THREE.FramebufferTexture(size.x,size.y);
        renderer.copyFramebufferToTexture(openingTexture);openingMaterial.uniforms.uImage.value=openingTexture;
      }
      openingMaterial.uniforms.uProgress.value=clamp(openingTime/openingDuration);
      const autoClear=renderer.autoClear;
      try {
        renderer.autoClear=false;
        renderer.render(openingComposite,compositeCamera);
      } finally {
        renderer.autoClear=autoClear;
      }
    }
    drawInnRim();
  }
  function finishOpening(cancelled=false){
    if(!openingActive)return;
    openingActive=false;openingTime=openingDuration;openingLastFrame=0;
    openingTexture?.dispose();openingTexture=undefined;openingMaterial.uniforms.uImage.value=null;
    root.dataset.opening=cancelled?'skipped':'complete';root.dataset.openingProgress='1';stateDirty=true;
  }
  function render(now=performance.now()) {
    if(disposed||document.hidden)return;
    try { renderFrame(now); }
    catch (error) {
      cleanup();
      root.classList.remove('is-spatial');
      flow.inert=false;flow.removeAttribute('aria-hidden');
      options.onFallback?.('render-error');
      console.warn('风景已切换为内容视图。',error);
    }
  }
  function innAnimating() {
    return innPhase==='approaching'||innPhase==='fading'||innPhase==='revealing'||innPhase==='return-dark'||innPhase==='return-light';
  }
  function renderFrame(now:number) {
    if(innAnimating()){
      innTime+=innLastFrame?Math.min(80,now-innLastFrame):0;innLastFrame=now;stateDirty=true;
      if(innPhase==='approaching'&&innTime>=2200){innPhase='exterior';innTime=0;innLastFrame=0;}
      else if(innPhase==='fading'&&innTime>=600)enterInnInterior();
      else if(innPhase==='revealing'&&innTime>=650){innPhase='inside';innTime=0;innLastFrame=0;}
      else if(innPhase==='return-dark'&&innTime>=650){innPhase='return-light';innTime=0;innLastFrame=0;}
      else if(innPhase==='return-light'&&innTime>=750)finishInnReturn();
    }
    if(openingActive){
      if(!wavesPaused){
        openingTime+=openingLastFrame?Math.min(80,now-openingLastFrame):0;
        stateDirty=true;
      }
      openingLastFrame=now;
      root.dataset.openingProgress=clamp(openingTime/openingDuration).toFixed(3);
      if(openingTime>=openingDuration)finishOpening();
    }
    const changed=stateDirty;
    if(changed){stateDirty=false;updateWorld();}
    const elapsed=lastEnvironmentFrame?Math.max(0,now-lastEnvironmentFrame):0;
    lastEnvironmentFrame=now;
    if(!wavesPaused)environmentTime+=Math.min(elapsed/1000,.1);
    environmentRemainder+=elapsed;
    // Keep the fractional rAF remainder; scroll changes still render in the next frame.
    if(changed||renderCount===0||environmentRemainder>=environmentInterval-.5) {
      environmentRemainder=changed?0:Math.max(0,environmentRemainder-environmentInterval)%environmentInterval;
      seaMaterial.uniforms.uTime.value=environmentTime;
      skyMaterial.uniforms.uTime.value=environmentTime;
      town.updateEnvironment(environmentTime);
      school.updateEnvironment(environmentTime,memoryReveal);
      if(innMemory.group.visible)innMemory.updateEnvironment(environmentTime);
      root.dataset.townMotion=[...town.group.userData.vehiclePositions,...town.group.userData.movingBoatPositions,...town.group.userData.sailboatPositions].map((point:THREE.Vector3)=>point.toArray().map(n=>n.toFixed(3)).join(',')).join(';');
      root.dataset.petals=String(school.group.userData.breeze.petalCount);
      eveningVeilMaterial.uniforms.uTime.value=environmentTime;
      eveningVeilMaterial.uniforms.uStrength.value=memoryReveal*sunsetAmount;
      drawWorld();renderCount++;
      root.dataset.frames=String(renderCount);root.dataset.waterTime=environmentTime.toFixed(3);
      root.dataset.environmentTime=environmentTime.toFixed(3);
    }
    if(!wavesPaused||innAnimating())requestFrame();
  }
  function schedule() { stateDirty=true;requestFrame(); }
  function scroll() {
    if(innPhase!=='idle'){
      if(scrollY!==innEntryScroll){lastScroll=innEntryScroll;window.scrollTo({top:innEntryScroll,behavior:'instant'});}
      return;
    }
    if(scrollY===lastScroll)return;
    lastScroll=scrollY;setInnHover(false);canvas.style.cursor='';
    if(openingActive)finishOpening(true);
    schedule();
  }
  function visibility() {
    cancelAnimationFrame(frame);frame=0;lastEnvironmentFrame=0;environmentRemainder=0;openingLastFrame=0;innLastFrame=0;
    if(!document.hidden)schedule();
  }
  function toggleWaves() {
    wavesPaused=!wavesPaused;lastEnvironmentFrame=0;openingLastFrame=0;
    const label=wavesPaused?'恢复环境动态':'暂停环境动态';
    waveToggle?.setAttribute('aria-pressed',String(wavesPaused));
    waveToggle?.setAttribute('aria-label',label);
    if(waveToggle){
      waveToggle.title=label;
      const text=waveToggle.querySelector('[data-motion-label]');
      if(text)text.textContent=wavesPaused?'恢复动态':'暂停动态';
    }
    root.dataset.wavesPaused=String(wavesPaused);schedule();
  }
  function resize() {
    if(disposed)return;
    labelSizesDirty=true;
    const width=viewport.clientWidth||innerWidth, height=viewport.clientHeight||innerHeight;
    renderer.setSize(width,height,false); camera.aspect=width/height; camera.updateProjectionMatrix(); schedule();
  }
  function emphasize(event:Event,on:boolean) {
    const node=(event.target as HTMLElement).closest<HTMLAnchorElement>('[data-anchor]');
    const anchor=node&&targetByLink.get(node); if(!anchor?.material)return;
    anchor.material.color.set(on?'#f2ab7c':'#edf4ef');
    anchor.material.opacity=on?1:(originals.get(anchor.material)||.88); schedule();
  }
  const enter=(event:Event)=>emphasize(event,true);
  const leave=(event:Event)=>emphasize(event,false);
  const overlay=root.querySelector<HTMLElement>('[data-world-links]')!;
  const contextLost=(event:Event)=>{ event.preventDefault(); cleanup(); root.classList.remove('is-spatial'); flow.inert=false; flow.removeAttribute('aria-hidden'); options.onFallback?.('context-lost'); };
  initializationCleanup=cleanup;
  overlay.addEventListener('pointerover',enter); overlay.addEventListener('pointerout',leave);
  overlay.addEventListener('focusin',enter); overlay.addEventListener('focusout',leave);
  root.addEventListener('observatory:labels',labelsChanged);
  document.fonts.addEventListener('loadingdone',labelsChanged);
  canvas.addEventListener('webglcontextlost',contextLost);
  document.addEventListener('visibilitychange',visibility);
  waveToggle?.addEventListener('click',toggleWaves);
  innEnter?.addEventListener('click',openInn);innReturn?.addEventListener('click',innBack);
  innEnter?.addEventListener('focus',innFocus);innEnter?.addEventListener('blur',innBlur);
  innCharacterHit?.addEventListener('click',openInnDialogue);innDialogue?.addEventListener('click',innDismiss);
  canvas.addEventListener('click',innClick);canvas.addEventListener('pointermove',innHover);canvas.addEventListener('pointerleave',innPointerLeave);
  window.addEventListener('keydown',innKey);window.addEventListener('wheel',innWheel,{passive:false});
  viewport.addEventListener('touchmove',innTouchMove,{passive:false});
  window.addEventListener('scroll',scroll,{passive:true}); window.addEventListener('resize',resize,{passive:true});
  root.classList.add('is-spatial');flow.inert=true;flow.setAttribute('aria-hidden','true');
  root.dataset.wavesPaused=String(wavesPaused);
  if(waveToggle){
    const label=wavesPaused?'恢复环境动态':'暂停环境动态';
    waveToggle.setAttribute('aria-pressed',String(wavesPaused));waveToggle.setAttribute('aria-label',label);waveToggle.title=label;
    const text=waveToggle.querySelector('[data-motion-label]');if(text)text.textContent=wavesPaused?'恢复动态':'暂停动态';
  }
  root.dataset.opening=openingActive?'playing':'skipped';root.dataset.openingPlayed='true';
  root.dataset.openingProgress=openingActive?'0':'1';
  scene.updateMatrixWorld(true);resize();schedule();

  function cleanup() {
    if(disposed)return; disposed=true;
    if(viewport.contains(document.activeElement))root.focus({preventScroll:true});
    cancelAnimationFrame(frame); window.removeEventListener('scroll',scroll); window.removeEventListener('resize',resize);
    canvas.removeEventListener('webglcontextlost',contextLost);
    document.removeEventListener('visibilitychange',visibility);
    waveToggle?.removeEventListener('click',toggleWaves);
    innEnter?.removeEventListener('click',openInn);innReturn?.removeEventListener('click',innBack);
    innEnter?.removeEventListener('focus',innFocus);innEnter?.removeEventListener('blur',innBlur);
    innCharacterHit?.removeEventListener('click',openInnDialogue);innDialogue?.removeEventListener('click',innDismiss);
    canvas.removeEventListener('click',innClick);canvas.removeEventListener('pointermove',innHover);canvas.removeEventListener('pointerleave',innPointerLeave);canvas.style.cursor='';
    window.removeEventListener('keydown',innKey);window.removeEventListener('wheel',innWheel);
    viewport.removeEventListener('touchmove',innTouchMove);
    innAlpha=undefined;
    if(innEnter){innEnter.hidden=true;innEnter.setAttribute('aria-label','查看旅馆');}if(innReturn){innReturn.hidden=true;innReturn.disabled=false;}
    if(innCharacterHit){innCharacterHit.hidden=true;innCharacterHit.setAttribute('aria-expanded','false');}if(innDialogue)innDialogue.hidden=true;
    if(innStatus)innStatus.textContent='';root.style.removeProperty('--inn-shade');
    root.removeEventListener('observatory:labels',labelsChanged);
    document.fonts.removeEventListener('loadingdone',labelsChanged);
    guides.forEach(line=>line.setAttribute('visibility','hidden'));
    overlay.removeEventListener('pointerover',enter); overlay.removeEventListener('pointerout',leave);
    overlay.removeEventListener('focusin',enter); overlay.removeEventListener('focusout',leave);
    anchors.forEach(({node})=>{node.hidden=true;node.style.removeProperty('transform');});
    scene.traverse(object=>{if(object instanceof THREE.InstancedMesh)object.dispose();});
    sceneGeometries.forEach(geometry=>geometry.dispose()); sceneMaterials.forEach(material=>material.dispose()); textures.forEach(texture=>texture.dispose());renderTargets.forEach(target=>target.dispose());
    memoryBackground?.dispose();memoryBackground=undefined;
    openingTexture?.dispose();openingTexture=undefined;
    root.classList.remove('is-memory-scene','is-daylight-scene','is-inn-scene');
    waveToggle?.setAttribute('aria-pressed','false');
    renderer.dispose(); document.dispatchEvent(new CustomEvent('bgm:scene',{detail:{active:false}}));
    for(const key of ['progress','camera','frames','memoryReveal','postcardReveal','postcardVisible','schoolVisible','characters','characterAssets','houses','waterTime','environmentTime','wavesPaused','opening','openingProgress','townMotion','petals','villageBuildings','vehicles','movingBoats','sailboats','innView','innCharacter','innCharacterVisible','innStage','innHovered'])delete root.dataset[key];
  }
  return cleanup;
  } catch(error) {
    if(initializationCleanup) initializationCleanup();
    else {
      disposed=true;cancelAnimationFrame(frame);
      scene.traverse(object=>{if(object instanceof THREE.InstancedMesh)object.dispose();});
      sceneGeometries.forEach(geometry=>geometry.dispose());sceneMaterials.forEach(material=>material.dispose());textures.forEach(texture=>texture.dispose());renderTargets.forEach(target=>target.dispose());
      memoryBackground?.dispose();openingTexture?.dispose();renderer.dispose();
    }
    throw error;
  }
}
