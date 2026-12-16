import {
  Color,
  Mesh,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  type Texture,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import type { Palette } from "../../shared/theme/Theme";

/*
 * キャラクタを青焼きに刷り直す後処理。いったん別の絵に描いたキャラクタを、
 * カメラ映像(CyanotypeCamera)と同じく、明るさを網点で 5 段階に落として影の青・地の青・紙の白に置き換える。
 * 透けている所(キャラクタの外)は透けたまま残す。
 */

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uRes;
uniform float uCell;
uniform float uExposure;
uniform vec3 uDeep;
uniform vec3 uField;
uniform vec3 uPaper;
varying vec2 vUv;

float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }

void main() {
  vec4 own = texture2D(tScene, vUv);
  if (own.a < 0.004) { gl_FragColor = vec4(0.0); return; }
  // 網点 1 つ分は同じ色にする(網点の中心の色。中心が透けていれば自分の色)
  vec2 cell = floor(gl_FragCoord.xy / uCell);
  vec4 center = texture2D(tScene, (cell + 0.5) * uCell / uRes);
  vec4 s = center.a > 0.05 ? center : own;
  // 描いた絵は透ける割合を掛けた色なので、元の色に戻してから明るさを測る
  vec3 rgb = s.rgb / max(s.a, 1e-4);
  float l = dot(rgb, vec3(0.2126, 0.7152, 0.0722)) * uExposure;
  l = pow(clamp(l, 0.0, 1.0), 1.0 / 2.2);
  float q = clamp(floor(l * 4.0 + bayer4(cell)) / 4.0, 0.0, 1.0);
  vec3 col = q < 0.5 ? mix(uDeep, uField, q * 2.0) : mix(uField, uPaper, (q - 0.5) * 2.0);
  gl_FragColor = vec4(col * own.a, own.a);
}
`;

export class CyanotypePass {
  readonly target: WebGLRenderTarget;
  private readonly uniforms = {
    tScene: { value: null as Texture | null },
    uRes: { value: [1, 1] },
    uCell: { value: 2 },
    uExposure: { value: 1 },
    uDeep: { value: new Color() },
    uField: { value: new Color() },
    uPaper: { value: new Color() },
  };
  private readonly material: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor() {
    this.target = new WebGLRenderTarget(1, 1, { samples: 4 });
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
      uniforms: this.uniforms,
    });
    this.uniforms.tScene.value = this.target.texture;
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
  }

  setSize(width: number, height: number) {
    this.target.setSize(width, height);
    this.uniforms.uRes.value = [width, height];
  }

  /** 色と網点の大きさ(デバイスピクセル)を決める */
  configure(palette: Palette, cell: number, exposure: number) {
    const u = this.uniforms;
    // 設定の色は画面に出す色そのもの(sRGB)なので、変換せずにそのまま渡す
    u.uDeep.value.setRGB(...palette.deep);
    u.uField.value.setRGB(...palette.field);
    u.uPaper.value.setRGB(...palette.paper);
    u.uCell.value = Math.max(1, cell);
    u.uExposure.value = exposure;
  }

  /** target に描いたものを、刷り直して画面に描く */
  render(renderer: WebGLRenderer) {
    renderer.setRenderTarget(null);
    renderer.render(this.quad, this.camera);
  }

  dispose() {
    this.target.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
