import { WarehouseLayout, WhBox, WhVec } from './WarehouseLayout';

/** What `WarehouseGL.viewProjection` needs from a `Camera3DFrame` (z-up, so internal = world). */
export interface WhCameraFrame {
    readonly eye: Readonly<WhVec>;
    readonly right: Readonly<WhVec>;
    readonly up: Readonly<WhVec>;
    readonly forward: Readonly<WhVec>;
    readonly focal: number;
    readonly cx: number;
    readonly cy: number;
}

interface Layer {
    vao: WebGLVertexArrayObject;
    buffer: WebGLBuffer;
    count: number;
}

interface LineLayer {
    vao: WebGLVertexArrayObject;
    buffer: WebGLBuffer;
    count: number;
    color: [number, number, number, number];
}

/**
 * Instanced box renderer (WebGL2) for `WarehouseView`: one unit cube drawn per
 * instance (centre, size, colour, pattern, flag), lit per face, outlined at
 * its edges and pattern lines in screen-space width (fwidth), fogged with the
 * distance. Clip per instance flag (vertex shader, so slicing never re-uploads):
 * 0 = hidden when the centre lies outside the clip box, 1 = never clipped,
 * 2 = cut to the clip box (long parts: uprights, beams, masts). `seeThrough`
 * also hides centre-tested instances on the line of sight eye → target. Plus plain line layers
 * for the floor grid and plan. Layers are named and drawn in insertion order.
 */
export class WarehouseGL {

    /** Floats per instance: centre 3, size 3, colour 4, pattern 3, flag 1. */
    public static readonly STRIDE = 14;

    private static readonly VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 iC;
layout(location=3) in vec3 iS;
layout(location=4) in vec4 iColor;
layout(location=5) in vec3 iPat;
layout(location=6) in float iFlag;
uniform mat4 uM;
uniform vec3 uClipMin;
uniform vec3 uClipMax;
uniform vec3 uEye;
uniform vec4 uSee;
out vec3 vLocal;
out vec3 vN;
out vec3 vS;
out vec4 vColor;
out vec3 vPat;
out float vDist;
void main() {
    vec3 c = iC;
    vec3 sz = iS;
    vColor = iColor;
    vDist = 0.0;
    vLocal = aPos + 0.5;
    vN = aNormal;
    if (iFlag > 1.5) {
        vec3 lo = max(iC - iS * 0.5, uClipMin);
        vec3 hi = min(iC + iS * 0.5, uClipMax);
        if (any(lessThan(hi, lo))) {
            vS = iS; vPat = iPat;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
        }
        c = (lo + hi) * 0.5;
        sz = hi - lo;
    } else if (iFlag < 0.5) {
        bool inside = all(greaterThanEqual(iC, uClipMin)) && all(lessThanEqual(iC, uClipMax));
        if (inside && uSee.w > 0.0) {
            vec3 ab = uSee.xyz - uEye;
            float t = clamp(dot(iC - uEye, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
            inside = distance(iC, uEye + ab * t) >= uSee.w || distance(iC, uSee.xyz) < 0.35 || t > 0.985;
        }
        if (!inside) {
            vS = iS; vPat = iPat;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
        }
    }
    vS = sz;
    vPat = iPat * sz / max(iS, vec3(1e-6));
    if (iColor.a <= 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
    }
    vec3 w = c + aPos * sz;
    vDist = distance(w, uEye);
    gl_Position = uM * vec4(w, 1.0);
}`;

    private static readonly FRAG = `#version 300 es
precision highp float;
in vec3 vLocal;
in vec3 vN;
in vec3 vS;
in vec4 vColor;
in vec3 vPat;
in float vDist;
uniform vec3 uLight;
uniform vec3 uFog;
uniform float uFogDist;
out vec4 outColor;
float edgePx(float c, float size) {
    float w = max(fwidth(c), 1e-5);
    if (size / w < 7.0) { return 99.0; }
    return min(c, size - c) / w;
}
float gridLine(float c, float count) {
    if (count < 1.5) { return 0.0; }
    float x = c * count;
    float w = max(fwidth(x), 1e-5);
    if (w > 0.35) { return 0.0; }
    float f = abs(fract(x - 0.5) - 0.5);
    return 1.0 - smoothstep(0.5 * w, 1.5 * w, f);
}
void main() {
    vec3 n = normalize(vN);
    vec3 p = vLocal * vS;
    vec3 an = abs(n);
    vec2 uv; vec2 sz; vec2 pat;
    if (an.x > 0.5) { uv = p.yz; sz = vS.yz; pat = vPat.yz; }
    else if (an.y > 0.5) { uv = p.xz; sz = vS.xz; pat = vPat.xz; }
    else { uv = p.xy; sz = vS.xy; pat = vPat.xy; }
    float e = min(edgePx(uv.x, sz.x), edgePx(uv.y, sz.y));
    float facePx = min(sz.x / max(fwidth(uv.x), 1e-5), sz.y / max(fwidth(uv.y), 1e-5));
    float edge = (1.0 - smoothstep(0.4, 1.4, e)) * smoothstep(6.0, 40.0, facePx);
    float pl = max(gridLine(uv.x / sz.x, pat.x), gridLine(uv.y / sz.y, pat.y));
    float diff = max(dot(n, uLight), 0.0);
    float shade = 0.52 + 0.58 * diff + (n.z > 0.5 ? 0.08 : 0.0);
    vec3 col = vColor.rgb * shade;
    col = mix(col, col * 0.55, pl * 0.8);
    col = mix(col, col * 0.3, edge * 0.85);
    float fog = 1.0 - exp(-max(0.0, vDist - uFogDist * 0.35) / uFogDist);
    col = mix(col, uFog, clamp(fog, 0.0, 0.6));
    outColor = vec4(col * vColor.a, vColor.a);
}`;

    private static readonly LINE_VERT = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uM;
uniform vec3 uClipMin;
uniform vec3 uClipMax;
void main() {
    gl_Position = uM * vec4(aPos, 1.0);
}`;

    private static readonly LINE_FRAG = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
    outColor = vec4(uColor.rgb * uColor.a, uColor.a);
}`;

    public readonly gl: WebGL2RenderingContext | null;
    public failure: string | null = null;
    private boxProgram: WebGLProgram | null = null;
    private lineProgram: WebGLProgram | null = null;
    private cube: WebGLBuffer | null = null;
    private readonly layers = new Map<string, Layer>();
    private readonly lineLayers = new Map<string, LineLayer>();
    private readonly uniforms = new Map<string, WebGLUniformLocation | null>();

    public constructor(public readonly canvas: HTMLCanvasElement) {
        const gl = canvas.getContext('webgl2', {antialias: true, alpha: false, premultipliedAlpha: true});

        this.gl = gl;
        if (gl === null) {
            this.failure = 'WebGL2 is not available in this browser.';

            return;
        }
        try {
            this.boxProgram = this.program(WarehouseGL.VERT, WarehouseGL.FRAG);
            this.lineProgram = this.program(WarehouseGL.LINE_VERT, WarehouseGL.LINE_FRAG);
        } catch (e) {
            this.failure = e instanceof Error ? e.message : String(e);

            return;
        }
        for (const name of ['uM', 'uClipMin', 'uClipMax', 'uEye', 'uSee', 'uLight', 'uFog', 'uFogDist']) {
            this.uniforms.set(`b:${name}`, gl.getUniformLocation(this.boxProgram, name));
        }
        for (const name of ['uM', 'uColor']) {
            this.uniforms.set(`l:${name}`, gl.getUniformLocation(this.lineProgram, name));
        }
        this.cube = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.cube);
        gl.bufferData(gl.ARRAY_BUFFER, WarehouseGL.cubeVertices(), gl.STATIC_DRAW);
    }

    public get ok(): boolean {
        return this.gl !== null && this.failure === null;
    }

    /** Replaces (or adds) a box layer with packed instance data (`pack`). */
    public setBoxes(name: string, data: Float32Array, count = data.length / WarehouseGL.STRIDE): void {
        const gl = this.gl;

        if (!this.ok || gl === null) {
            return;
        }

        let layer = this.layers.get(name);

        if (layer === undefined) {
            const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;

            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.cube);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);

            const B = WarehouseGL.STRIDE * 4;
            const attrs: Array<[number, number, number]> = [[2, 3, 0], [3, 3, 12], [4, 4, 24], [5, 3, 40], [6, 1, 52]];

            for (const [loc, size, off] of attrs) {
                gl.enableVertexAttribArray(loc);
                gl.vertexAttribPointer(loc, size, gl.FLOAT, false, B, off);
                gl.vertexAttribDivisor(loc, 1);
            }
            gl.bindVertexArray(null);
            layer = {vao, buffer, count: 0};
            this.layers.set(name, layer);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        layer.count = count;
    }

    /** Rewrites part of a box layer (instance index `first`). */
    public patchBoxes(name: string, first: number, data: Float32Array): void {
        const gl = this.gl, layer = this.layers.get(name);

        if (gl === null || layer === undefined) {
            return;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, first * WarehouseGL.STRIDE * 4, data);
    }

    /** Replaces (or adds) a line layer: segment end points flattened (x, y, z, x, y, z, …). */
    public setLines(name: string, points: readonly number[] | Float32Array, color: string, alpha: number): void {
        const gl = this.gl;

        if (!this.ok || gl === null) {
            return;
        }

        let layer = this.lineLayers.get(name);

        if (layer === undefined) {
            const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;

            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
            gl.bindVertexArray(null);
            layer = {vao, buffer, count: 0, color: [0, 0, 0, 0]};
            this.lineLayers.set(name, layer);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, points instanceof Float32Array ? points : new Float32Array(points), gl.STATIC_DRAW);
        layer.count = points.length / 3;

        const [r, g, b] = WarehouseLayout.rgb(color);

        layer.color = [r, g, b, alpha];
    }

    /** Draws one frame (canvas size in device px). */
    public render(o: {matrix: Float32Array; eye: Readonly<WhVec>; clipMin: Readonly<WhVec>; clipMax: Readonly<WhVec>; background: string;
        fogDistance: number; width: number; height: number; seeThrough?: {target: Readonly<WhVec>; radius: number} | null}): void {
        const gl = this.gl;

        if (!this.ok || gl === null) {
            return;
        }

        const bg = WarehouseLayout.rgb(o.background);

        gl.viewport(0, 0, o.width, o.height);
        gl.clearColor(bg[0], bg[1], bg[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        // lines first (the floor), without depth writes so boxes standing on them win
        gl.useProgram(this.lineProgram);
        gl.uniformMatrix4fv(this.uniforms.get('l:uM')!, false, o.matrix);
        gl.depthMask(false);
        for (const l of this.lineLayers.values()) {
            if (l.count === 0) {
                continue;
            }
            gl.uniform4f(this.uniforms.get('l:uColor')!, ...l.color);
            gl.bindVertexArray(l.vao);
            gl.drawArrays(gl.LINES, 0, l.count);
        }
        gl.depthMask(true);

        gl.useProgram(this.boxProgram);
        gl.uniformMatrix4fv(this.uniforms.get('b:uM')!, false, o.matrix);
        gl.uniform3f(this.uniforms.get('b:uClipMin')!, o.clipMin[0], o.clipMin[1], o.clipMin[2]);
        gl.uniform3f(this.uniforms.get('b:uClipMax')!, o.clipMax[0], o.clipMax[1], o.clipMax[2]);
        gl.uniform3f(this.uniforms.get('b:uEye')!, o.eye[0], o.eye[1], o.eye[2]);

        const see = o.seeThrough;

        gl.uniform4f(this.uniforms.get('b:uSee')!, see?.target[0] ?? 0, see?.target[1] ?? 0, see?.target[2] ?? 0, see ? see.radius : 0);

        const L = [0.45, -0.62, 0.64], ll = Math.hypot(L[0]!, L[1]!, L[2]!);

        gl.uniform3f(this.uniforms.get('b:uLight')!, L[0]! / ll, L[1]! / ll, L[2]! / ll);
        gl.uniform3f(this.uniforms.get('b:uFog')!, bg[0], bg[1], bg[2]);
        gl.uniform1f(this.uniforms.get('b:uFogDist')!, o.fogDistance);
        for (const l of this.layers.values()) {
            if (l.count === 0) {
                continue;
            }
            gl.bindVertexArray(l.vao);
            gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, l.count);
        }
        gl.bindVertexArray(null);
    }

    public destroy(): void {
        const gl = this.gl;

        if (gl === null) {
            return;
        }
        for (const l of this.layers.values()) {
            gl.deleteBuffer(l.buffer);
            gl.deleteVertexArray(l.vao);
        }
        for (const l of this.lineLayers.values()) {
            gl.deleteBuffer(l.buffer);
            gl.deleteVertexArray(l.vao);
        }
        this.layers.clear();
        this.lineLayers.clear();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
    }

    /** Packs boxes into instance data; `alpha` per box (0 hides it), `flag` 0 centre test / 1 never clipped / 2 cut. */
    public static pack(boxes: readonly WhBox[], options: {alpha?: (b: WhBox, i: number) => number; flag?: (b: WhBox) => number; color?: (b: WhBox, i: number) => string} = {}): Float32Array {
        const out = new Float32Array(boxes.length * WarehouseGL.STRIDE);

        boxes.forEach((b, i) => WarehouseGL.write(out, i, b, options.color?.(b, i) ?? b.color, options.alpha?.(b, i) ?? 1, options.flag?.(b) ?? 0));

        return out;
    }

    /** Writes one instance at index i. */
    public static write(out: Float32Array, i: number, b: WhBox, color: string, alpha: number, flag: number): void {
        const o = i * WarehouseGL.STRIDE;
        const [r, g, bl] = WarehouseLayout.rgb(color);

        out[o] = b.c[0];
        out[o + 1] = b.c[1];
        out[o + 2] = b.c[2];
        out[o + 3] = b.s[0];
        out[o + 4] = b.s[1];
        out[o + 5] = b.s[2];
        out[o + 6] = r;
        out[o + 7] = g;
        out[o + 8] = bl;
        out[o + 9] = alpha;
        out[o + 10] = b.pattern?.[0] ?? 0;
        out[o + 11] = b.pattern?.[1] ?? 0;
        out[o + 12] = b.pattern?.[2] ?? 0;
        out[o + 13] = flag;
    }

    /**
     * Column-major clip matrix that reproduces `Camera3DFrame.project` exactly
     * (screen x = cx + focal·(r·d)/(f·d), y = cy − focal·(u·d)/(f·d), d = p − eye)
     * for a viewport of w × h CSS px, with a near / far depth range.
     */
    public static viewProjection(f: WhCameraFrame, w: number, h: number, near = 0.1, far = 2000): Float32Array {
        const dot = (a: Readonly<WhVec>, b: Readonly<WhVec>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const hw = w / 2, hh = h / 2;
        const ox = f.cx - hw, oy = hh - f.cy;
        const A = (far + near) / (far - near), B = (-2 * far * near) / (far - near);
        const re = dot(f.right, f.eye), ue = dot(f.up, f.eye), fe = dot(f.forward, f.eye);
        // rows: x, y, z, w as (coefficients of p, constant)
        const rx = [0, 1, 2].map((i) => (f.focal * f.right[i]! + ox * f.forward[i]!) / hw);
        const cx = -(f.focal * re + ox * fe) / hw;
        const ry = [0, 1, 2].map((i) => (f.focal * f.up[i]! + oy * f.forward[i]!) / hh);
        const cy = -(f.focal * ue + oy * fe) / hh;
        const rz = [0, 1, 2].map((i) => A * f.forward[i]!);
        const cz = -A * fe + B;
        const rw = [0, 1, 2].map((i) => f.forward[i]!);
        const cw = -fe;
        const m = new Float32Array(16);

        for (let c = 0; c < 3; c++) {
            m[c * 4] = rx[c]!;
            m[c * 4 + 1] = ry[c]!;
            m[c * 4 + 2] = rz[c]!;
            m[c * 4 + 3] = rw[c]!;
        }
        m[12] = cx;
        m[13] = cy;
        m[14] = cz;
        m[15] = cw;

        return m;
    }

    /** 36 vertices (position, normal) of a unit cube centred at 0. */
    public static cubeVertices(): Float32Array {
        const faces: Array<[WhVec, WhVec, WhVec]> = [
            [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
            [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
            [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]
        ];
        const out: number[] = [];

        for (const [n, u, v] of faces) {
            const corner = (a: number, b: number): number[] => [0, 1, 2].map((i) => n[i]! * 0.5 + u[i]! * a + v[i]! * b);
            const quad = [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)];

            for (const k of [0, 1, 2, 0, 2, 3]) {
                out.push(...quad[k]!, ...n);
            }
        }

        return new Float32Array(out);
    }

    private program(vsSrc: string, fsSrc: string): WebGLProgram {
        const gl = this.gl!;
        const compile = (type: number, src: string): WebGLShader => {
            const sh = gl.createShader(type)!;

            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                throw new Error(`Shader: ${gl.getShaderInfoLog(sh) ?? '?'}`);
            }

            return sh;
        };
        const p = gl.createProgram()!;

        gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
        gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            throw new Error(`Link: ${gl.getProgramInfoLog(p) ?? '?'}`);
        }

        return p;
    }
}
