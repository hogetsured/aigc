import * as THREE from 'three'

const maxIslands = 8
const vertexShader = /* glsl */ `
  out vec2 sceneUv;
  void main() {
    sceneUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const backdropShader = /* glsl */ `
  in vec2 sceneUv;
  out vec4 fragment;
  uniform vec3 iceCenter;
  uniform vec3 iceEdge;
  uniform vec3 cyanMist;
  uniform vec3 blueMist;

  void main() {
    vec2 uv = vec2(sceneUv.x, 1.0 - sceneUv.y);
    float edge = smoothstep(0.0, 1.0, length((uv - vec2(0.48, 0.42)) * vec2(1.55, 1.34)));
    vec3 color = mix(iceCenter, iceEdge, edge);
    vec2 cyan = (uv - vec2(0.34, 0.57)) * vec2(3.2, 3.0);
    vec2 blue = (uv - vec2(0.85, 0.20)) * vec2(3.9, 2.9);
    color = mix(color, cyanMist, 0.36 * exp(-dot(cyan, cyan)));
    color = mix(color, blueMist, 0.42 * exp(-dot(blue, blue)));
    fragment = vec4(color, 1.0);
  }
`

const glassShader = /* glsl */ `
  #define MAX_ISLANDS ${maxIslands}
  in vec2 sceneUv;
  out vec4 fragment;
  #define gl_FragColor fragment
  uniform sampler2D stage;
  uniform vec2 viewport;
  uniform int islandCount;
  uniform vec4 bounds[MAX_ISLANDS];
  uniform vec3 glass[MAX_ISLANDS];

  float roundedBox(vec2 p, vec2 halfSize, float radius) {
    vec2 q = abs(p) - halfSize + radius;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }

  vec3 softFocus(vec2 uv, vec2 pixel, float radius) {
    vec2 r = pixel * radius;
    vec3 sum = texture(stage, uv).rgb * 4.0;
    vec2 d = r * 0.70710678;
    sum += texture(stage, uv + vec2(r.x, 0.0)).rgb + texture(stage, uv - vec2(r.x, 0.0)).rgb;
    sum += texture(stage, uv + vec2(0.0, r.y)).rgb + texture(stage, uv - vec2(0.0, r.y)).rgb;
    sum += texture(stage, uv + d).rgb + texture(stage, uv - d).rgb;
    sum += texture(stage, uv + vec2(d.x, -d.y)).rgb + texture(stage, uv + vec2(-d.x, d.y)).rgb;
    return sum / 12.0;
  }

  void main() {
    vec2 px = vec2(sceneUv.x, 1.0 - sceneUv.y) * viewport;
    vec2 pixel = vec2(1.0, -1.0) / viewport;
    vec3 color = texture(stage, sceneUv).rgb;
    float shadow = 0.0;
    float surface = 1e5;
    int selected = -1;

    for (int i = 0; i < MAX_ISLANDS; ++i) {
      if (i >= islandCount) break;
      vec2 p = px - bounds[i].xy;
      vec2 halfSize = bounds[i].zw;
      float radius = glass[i].x;
      if (any(greaterThan(abs(p), halfSize + 22.0))) continue;
      float d = roundedBox(p, halfSize, radius);
      float air = roundedBox(p - vec2(0.0, 4.0), halfSize, radius);
      shadow = max(shadow, (1.0 - smoothstep(0.0, 19.0, air)) * 0.13 * glass[i].z);
      if (d < 0.85) {
        selected = i;
        surface = d;
      }
    }

    color = mix(color, color * vec3(0.64, 0.73, 0.83), shadow);
    if (selected >= 0) {
      vec2 p = px - bounds[selected].xy;
      vec2 halfSize = bounds[selected].zw;
      vec2 q = abs(p) - halfSize + glass[selected].x;
      // Analytic gradient of the rounded rectangle, including its flat sides.
      vec2 side = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
      vec2 normal = (max(q.x, q.y) > 0.0 ? normalize(max(q, 0.0)) : side) * sign(p);
      float reading = glass[selected].y;
      float band = mix(18.0, 24.0, reading);
      float bevel = 1.0 - smoothstep(0.0, band, -surface);
      vec3 lensNormal = normalize(vec3(normal * bevel * 1.65, 1.0));
      vec3 incoming = vec3(0.0, 0.0, -1.0);
      vec3 ray = refract(incoming, lensNormal, 1.0 / 1.47);
      vec2 displacement = ray.xy / max(0.2, -ray.z);
      vec2 center = sceneUv + displacement * pixel * mix(29.0, 35.0, reading);
      vec3 frost = softFocus(center, pixel, mix(4.0, 9.0, reading) - bevel * 2.5);
      if (bevel > 0.005) {
        vec3 redRay = refract(incoming, lensNormal, 1.0 / 1.455);
        vec3 blueRay = refract(incoming, lensNormal, 1.0 / 1.49);
        // Opposite channel offsets reach about 1.5 CSS px at the rim.
        vec2 red = (redRay.xy - ray.xy) * pixel * 105.0;
        vec2 blue = (blueRay.xy - ray.xy) * pixel * 105.0;
        vec3 dispersed = vec3(texture(stage, center + red).r, texture(stage, center).g, texture(stage, center + blue).b);
        frost = mix(frost, dispersed, bevel * 0.70);
      }

      vec3 lens = mix(frost, vec3(1.0), mix(0.17, 0.43, reading));
      float facing = clamp(dot(normal, normalize(vec2(-0.56, -0.83))), 0.0, 1.0);
      float fresnel = 0.04 + 0.96 * pow(1.0 - lensNormal.z, 5.0);
      float rim = exp(-abs(surface + 0.85) * 1.25);
      lens = mix(lens, vec3(1.0), rim * (0.22 + facing * 0.62) + fresnel * bevel * facing);
      lens = mix(lens, vec3(0.69, 0.78, 0.88), rim * (1.0 - facing) * 0.32);
      color = mix(color, lens, (1.0 - smoothstep(-0.7, 0.85, surface)) * glass[selected].z);
    }

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`

export class LiquidGlassPass {
  private target: THREE.WebGLRenderTarget
  private quad = new THREE.PlaneGeometry(2, 2)
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private backdrop: THREE.Mesh
  private composite = new THREE.Scene()
  private size = new THREE.Vector2()
  private backdropMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader, fragmentShader: backdropShader,
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: {
      iceCenter: { value: new THREE.Color('#F7F9FD') }, iceEdge: { value: new THREE.Color('#E5EDF7') },
      cyanMist: { value: new THREE.Color('#D9EEF4') }, blueMist: { value: new THREE.Color('#DCE7F9') },
    },
  })
  private bounds = Array.from({ length: maxIslands }, () => new THREE.Vector4())
  private glass = Array.from({ length: maxIslands }, () => new THREE.Vector3())
  private compositeMaterial: THREE.ShaderMaterial
  readingLeft: number | null = null

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      samples: Math.min(4, renderer.capabilities.maxSamples),
      resolveDepthBuffer: false,
    })
    this.compositeMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader, fragmentShader: glassShader,
      depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: {
        stage: { value: this.target.texture }, viewport: { value: this.size },
        islandCount: { value: 0 }, bounds: { value: this.bounds }, glass: { value: this.glass },
      },
    })
    this.backdrop = new THREE.Mesh(this.quad, this.backdropMaterial)
    this.backdrop.frustumCulled = false
    this.backdrop.renderOrder = -100
    scene.add(this.backdrop)
    const composite = new THREE.Mesh(this.quad, this.compositeMaterial)
    composite.frustumCulled = false
    this.composite.add(composite)
  }

  resize(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.size.set(width, height)
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2())
    this.target.setSize(buffer.x, buffer.y)
  }

  syncIslands(root: HTMLElement, host: HTMLElement) {
    const viewport = host.getBoundingClientRect()
    let count = 0
    let changed = false
    const layerOpacity = new Map<HTMLElement, number>()
    this.readingLeft = null
    for (const element of root.querySelectorAll<HTMLElement>('[data-liquid-glass]')) {
      if (count === maxIslands) break
      const style = getComputedStyle(element)
      if (style.visibility !== 'visible') continue
      const layer = element.closest<HTMLElement>('[data-glass-layer]')
      if (layer && !layerOpacity.has(layer)) layerOpacity.set(layer, Number(getComputedStyle(layer).opacity))
      const opacity = Number(style.opacity) * (layer ? layerOpacity.get(layer) ?? 1 : 1)
      if (opacity === 0) continue
      const { left, top, width, height } = element.getBoundingClientRect()
      if (!width || !height || left >= viewport.right || top >= viewport.bottom || left + width <= viewport.left || top + height <= viewport.top) continue
      const x = left - viewport.left + width / 2, y = top - viewport.top + height / 2
      const radius = Math.min(width / 2, height / 2, parseFloat(style.borderTopLeftRadius) || 0)
      const reading = element.dataset.liquidGlass === 'reading' ? 1 : 0
      if (reading) this.readingLeft = left - viewport.left
      const rect = this.bounds[count], optics = this.glass[count]
      changed ||= rect.x !== x || rect.y !== y || rect.z !== width / 2 || rect.w !== height / 2 || optics.x !== radius || optics.y !== reading || optics.z !== opacity
      rect.set(x, y, width / 2, height / 2)
      optics.set(radius, reading, opacity)
      count++
    }
    const uniform = this.compositeMaterial.uniforms.islandCount
    changed ||= uniform.value !== count
    uniform.value = count
    return changed
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const autoClear = renderer.autoClear
    renderer.autoClear = false
    try {
      renderer.setRenderTarget(this.target)
      renderer.clearDepth()
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      renderer.render(this.composite, this.camera)
    } finally {
      renderer.setRenderTarget(null)
      renderer.autoClear = autoClear
    }
  }

  dispose() {
    this.backdrop.removeFromParent()
    this.target.dispose()
    this.quad.dispose()
    this.backdropMaterial.dispose()
    this.compositeMaterial.dispose()
  }
}
