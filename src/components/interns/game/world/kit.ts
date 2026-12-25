import * as THREE from "three";

/**
 * Общая мастерская мира: материалы, учёт и уборка.
 *
 * Вся краска лежит в вершинах, поэтому остров целиком — ОДИН меш с одним
 * материалом. Что лампочка, что матовое, что глянцевое, говорит атрибут
 * `aFx` = (свечение, фаза мигания, шероховатость). Шейдер у всех один и тот же,
 * у каждого острова свои только числа (`ToyUniforms`).
 */

export interface ToyUniforms {
  /** 0 — серый под чехлом, 1 — в цвете. */
  uOpen: { value: number };
  /** Сила огней. */
  uLight: { value: number };
  uTime: { value: number };
  /** 0 — ничего не мигает («меньше движения»). */
  uLife: { value: number };
  /** Предметы вырастают из пола, как в книжке-раскладушке: 0 — плоско, 1 — на месте. */
  uGrow: { value: number };
  /** Ткань на ветру, 0 — твёрдое. */
  uWind: { value: number };
}

export function toyUniforms(open = 1): ToyUniforms {
  return { uOpen: { value: open }, uLight: { value: open }, uTime: { value: 0 }, uLife: { value: 0 }, uGrow: { value: 1 }, uWind: { value: 0 } };
}

const BLINK = /* glsl */ `
float toyBlink(float phase) {
  return phase > 0.0 ? mix(1.0, 0.3 + 0.7 * smoothstep(-0.35, 0.45, sin(uTime * 3.4 - phase * 6.2832)), uLife) : 1.0;
}`;

/** Встроенная или мобильная видеокарта: ей — меньше кадров, а не меньше красоты. */
export function weakGpu(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
  return /intel|mali|adreno|powervr|videocore|microsoft|llvmpipe|swiftshader/i.test(name) || window.matchMedia("(pointer: coarse)").matches;
}

export class Kit {
  private trash = new Set<{ dispose(): void }>();
  private aoMat: THREE.MeshBasicMaterial | null = null;

  /** Взять на учёт: всё взятое уберёт `dispose()`. */
  own<T extends { dispose(): void }>(x: T): T {
    this.trash.add(x);
    return x;
  }

  /** Сколько вещей на учёте (видеопамять под них занята). */
  get size(): number {
    return this.trash.size;
  }

  /** Убрать досрочно — герой сменился, а мир живёт дальше. */
  release(...xs: Array<{ dispose(): void } | null | undefined>): void {
    for (const x of xs) {
      if (!x || !this.trash.delete(x)) continue;
      x.dispose();
    }
  }

  dispose(): void {
    for (const x of this.trash) x.dispose();
    this.trash.clear();
    this.aoMat = null;
  }

  /** Крашеный винил и картон. */
  toy(u: ToyUniforms): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec3 aFx;\nvarying vec3 vFx;\nuniform float uTime;\nuniform float uWind;\nuniform float uGrow;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vFx = aFx;
          if (uGrow < 1.0 && position.y > 0.09) {
            float grow = clamp(uGrow * 1.8 - length(position.xz + vec2(0.0, 0.8)) * 0.17, 0.0, 1.0) - 1.0;
            // Ещё не начавшие расти — под полом: иначе лежат на нём плоскими блинами.
            transformed.y = 0.09 - 0.3 * (1.0 - smoothstep(-1.0, -0.9, grow)) + (position.y - 0.09) * max(0.02, 1.0 + 2.9 * grow * grow * grow + 1.9 * grow * grow);
          }
          transformed.xz += uWind * position.y * 0.045 * vec2(sin(position.z * 2.6 + position.y * 1.7 - uTime * 2.3), sin(position.x * 2.3 + position.y * 2.1 + uTime * 1.9));`
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vFx;
          uniform float uOpen;
          uniform float uLight;
          uniform float uTime;
          uniform float uLife;
          ${BLINK}`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          vec3 toyColor = diffuseColor.rgb;
          float toyGrey = dot(toyColor, vec3(0.3, 0.55, 0.15));
          diffuseColor.rgb = mix(mix(vec3(toyGrey) * vec3(0.9, 0.9, 1.06) + 0.02, toyColor, 0.16), toyColor, uOpen);`
        )
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vFx.z;")
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          totalEmissiveRadiance = toyColor * vFx.x * uLight * toyBlink(vFx.y);`
        )
        // Светлая кромка по силуэту — то, что отличает винил от пластилина.
        .replace(
          "#include <opaque_fragment>",
          `float toyRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
          outgoingLight += toyRim * (0.05 + 0.22 * diffuseColor.rgb);
          #include <opaque_fragment>`
        );
    };
    mat.customProgramCacheKey = () => "intern-toy";
    return this.own(mat);
  }

  /** Лучи и ореолы ламп: складываются со светом, краёв не видно. */
  beam(u: ToyUniforms): THREE.ShaderMaterial {
    return this.own(
      new THREE.ShaderMaterial({
        uniforms: { uLight: u.uLight, uTime: u.uTime, uLife: u.uLife },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `
          #include <common>
          #include <skinning_pars_vertex>
          attribute vec4 aTint;
          attribute vec4 aGlow;
          varying vec4 vTint;
          varying vec4 vGlow;
          varying vec3 vN;
          varying vec3 vV;
          void main() {
            #include <skinbase_vertex>
            #include <beginnormal_vertex>
            #include <skinnormal_vertex>
            #include <begin_vertex>
            #include <skinning_vertex>
            vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
            if (aGlow.z > 0.0) {
              #ifdef USE_SKINNING
              float k = length(modelMatrix[0].xyz) * length((boneMatX * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
              #else
              float k = length(modelMatrix[0].xyz);
              #endif
              mv.xy += aGlow.xy * aGlow.z * k;
              mv.z += aGlow.z * 0.35 * k;
            }
            vTint = aTint;
            vGlow = aGlow;
            vN = normalMatrix * objectNormal;
            vV = -mv.xyz;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          #include <common>
          uniform float uLight;
          uniform float uTime;
          uniform float uLife;
          varying vec4 vTint;
          varying vec4 vGlow;
          varying vec3 vN;
          varying vec3 vV;
          ${BLINK}
          void main() {
            float a = vTint.a * uLight * toyBlink(vGlow.w);
            if (vGlow.z > 0.0) {
              float d = max(0.0, 1.0 - length(vGlow.xy));
              a *= d * d * (0.55 + 0.45 * d);
            } else {
              float f = abs(dot(normalize(vN), normalize(vV)));
              a *= f * f;
            }
            gl_FragColor = vec4(vTint.rgb * a, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      })
    );
  }

  /** Мягкая тень под предметами: темнота лежит в прозрачности вершин. */
  ao(): THREE.MeshBasicMaterial {
    this.aoMat ??= this.own(
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
    );
    return this.aoMat;
  }
}

export interface IslandModel {
  group: THREE.Group;
  /** Верх площадки в центре, здесь стоит герой */
  stand: THREE.Vector3;
  /** Где висит подпись */
  labelAt: THREE.Vector3;
  /** 0 — заперт (серый, под чехлом), 1 — открыт */
  setOpen(k: number): void;
  /** Каждый кадр; t — секунды, k — 0..1 сила движения (0 под «меньше движения») */
  tick(t: number, k: number): void;
  /** Особые части: ворота кинотеатра 0..1 */
  setGate?(k: number): void;
}

export interface HeroModel {
  group: THREE.Group;
  height: number;
  /** idle | run | cheer */
  setMood(m: "idle" | "run" | "cheer"): void;
  tick(t: number, dt: number, k: number): void;
}
