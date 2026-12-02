/*!
 * 용두 사진관 — 서명 패드(02) + 빨간 매직 렌더(05)
 *
 * 02 계산·서명: SignaturePad 가 사용자의 획을 "좌표"로 저장합니다 (이미지 X).
 * 05 영수증:    renderMarkerSignature 가 같은 획을 빨간 매직 질감으로 다시 그립니다.
 *
 * 사용법 (요약)
 *   const pad = new YongduSignature.SignaturePad(canvasEl, { onChange: d => btn.disabled = pad.isEmpty() });
 *   const data = pad.getData();                 // JSON 으로 저장/전달 가능 (sessionStorage 등)
 *   YongduSignature.renderMarkerSignature(receiptCtx, data, { x: 106, y: 790, width: 178 });
 *
 * 외부 라이브러리 없음. 2D canvas filter 를 쓰지 않아 iOS Safari 에서도 같은 결과가 나옵니다.
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* 공통: 부드러운 획 그리기                                              */
  /* ------------------------------------------------------------------ */

  // pts: [[x,y], ...] (픽셀), widthAt(i): i번째 구간의 굵기
  function drawStroke(ctx, pts, widthAt) {
    if (!pts.length) return;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], widthAt(0) / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    let prevMid = pts[0];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      ctx.beginPath();
      ctx.moveTo(prevMid[0], prevMid[1]);
      if (i === 1) ctx.lineTo(mid[0], mid[1]);
      else ctx.quadraticCurveTo(a[0], a[1], mid[0], mid[1]);
      if (i === pts.length - 1) ctx.lineTo(b[0], b[1]);
      ctx.lineWidth = widthAt(i);
      ctx.stroke();
      prevMid = mid;
    }
  }

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ------------------------------------------------------------------ */
  /* 02. 서명 패드                                                       */
  /* ------------------------------------------------------------------ */

  class SignaturePad {
    /**
     * @param {HTMLCanvasElement} canvas  CSS 로 크기를 지정한 캔버스 (예: 334×190)
     * @param {object} [opts]
     * @param {string} [opts.color='#C8102E']  미리보기 펜 색
     * @param {number} [opts.minWidth=1.4]      빠르게 그을 때 굵기(px)
     * @param {number} [opts.maxWidth=3.0]      천천히 그을 때 굵기(px)
     * @param {(data)=>void} [opts.onChange]    획이 끝나거나 지워질 때마다 호출
     */
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = Object.assign(
        { color: '#C8102E', minWidth: 1.4, maxWidth: 3.0, onChange: null },
        opts
      );
      this.strokes = []; // [[{x,y,t,p}, ...], ...]  x,y 는 0~1 정규화 좌표
      this.current = null;
      this.w = 0;
      this.h = 0;

      canvas.style.touchAction = 'none';
      this._down = this._down.bind(this);
      this._move = this._move.bind(this);
      this._up = this._up.bind(this);
      this._resize = this._resize.bind(this);

      canvas.addEventListener('pointerdown', this._down);
      canvas.addEventListener('pointermove', this._move);
      canvas.addEventListener('pointerup', this._up);
      canvas.addEventListener('pointercancel', this._up);

      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(this._resize);
        this._ro.observe(canvas);
      }
      this._resize();
    }

    destroy() {
      const c = this.canvas;
      c.removeEventListener('pointerdown', this._down);
      c.removeEventListener('pointermove', this._move);
      c.removeEventListener('pointerup', this._up);
      c.removeEventListener('pointercancel', this._up);
      if (this._ro) this._ro.disconnect();
    }

    isEmpty() {
      return this.strokes.length === 0;
    }

    clear() {
      this.strokes = [];
      this.current = null;
      this._redraw();
      this._emit();
    }

    undo() {
      this.strokes.pop();
      this._redraw();
      this._emit();
    }

    /** 05 로 넘길 데이터. JSON.stringify 해서 저장해도 됩니다. */
    getData() {
      const r4 = (v) => Math.round(v * 10000) / 10000;
      return {
        version: 1,
        aspect: this.w && this.h ? this.w / this.h : 334 / 190,
        strokes: this.strokes.map((s) => s.map((p) => [r4(p.x), r4(p.y), r4(p.p)])),
      };
    }

    setData(data) {
      this.strokes = (data && data.strokes ? data.strokes : []).map((s) =>
        s.map((p, i) => ({ x: p[0], y: p[1], p: p[2] == null ? 0.5 : p[2], t: i * 16 }))
      );
      this._redraw();
      this._emit();
    }

    _emit() {
      if (this.opts.onChange) this.opts.onChange(this.getData());
    }

    _resize() {
      const r = this.canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.w = r.width;
      this.h = r.height;
      this.canvas.width = Math.round(r.width * dpr);
      this.canvas.height = Math.round(r.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this._redraw();
    }

    _pt(e) {
      const r = this.canvas.getBoundingClientRect();
      return {
        x: (e.clientX - r.left) / r.width,
        y: (e.clientY - r.top) / r.height,
        t: e.timeStamp,
        p: e.pointerType === 'pen' && e.pressure ? e.pressure : 0.5,
      };
    }

    _down(e) {
      if (e.button > 0) return;
      e.preventDefault();
      try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
      this.current = [this._pt(e)];
      this.strokes.push(this.current);
      this._redraw();
    }

    _move(e) {
      if (!this.current) return;
      e.preventDefault();
      const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      for (const ev of list.length ? list : [e]) {
        const p = this._pt(ev);
        const last = this.current[this.current.length - 1];
        const dx = (p.x - last.x) * this.w;
        const dy = (p.y - last.y) * this.h;
        if (dx * dx + dy * dy < 0.6) continue; // 너무 촘촘한 점 제거
        this.current.push(p);
      }
      this._redraw();
    }

    _up() {
      if (!this.current) return;
      this.current = null;
      this._emit();
    }

    _redraw() {
      const { ctx, w, h } = this;
      const { color, minWidth, maxWidth } = this.opts;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      for (const s of this.strokes) {
        const px = s.map((p) => [p.x * w, p.y * h]);
        drawStroke(ctx, px, (i) => {
          if (i === 0) return maxWidth;
          const a = s[i - 1], b = s[i];
          const d = Math.hypot((b.x - a.x) * w, (b.y - a.y) * h);
          const v = d / Math.max(1, b.t - a.t); // px/ms
          const speedW = maxWidth - (maxWidth - minWidth) * clamp(v / 2.5, 0, 1);
          return speedW * (0.75 + 0.5 * b.p);
        });
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 05. 빨간 매직 렌더                                                   */
  /* ------------------------------------------------------------------ */

  // 결정적 노이즈 (같은 서명 = 매번 같은 질감)
  function makeNoise(seed) {
    const hash = (x, y) => {
      let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y);
      const xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
  }

  // 3패스 박스 블러 ≈ 가우시안
  function blur(src, w, h, sigma) {
    const r = Math.max(1, Math.round(sigma * 0.9));
    const n = 2 * r + 1;
    let a = Float32Array.from(src);
    const b = new Float32Array(src.length);
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < h; y++) {
        const o = y * w;
        let acc = 0;
        for (let x = 0; x <= r && x < w; x++) acc += a[o + x];
        for (let x = 0; x < w; x++) {
          b[o + x] = acc / n;
          const add = x + r + 1, rem = x - r;
          if (add < w) acc += a[o + add];
          if (rem >= 0) acc -= a[o + rem];
        }
      }
      for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let y = 0; y <= r && y < h; y++) acc += b[y * w + x];
        for (let y = 0; y < h; y++) {
          a[y * w + x] = acc / n;
          const add = y + r + 1, rem = y - r;
          if (add < h) acc += b[add * w + x];
          if (rem >= 0) acc -= b[rem * w + x];
        }
      }
    }
    return a;
  }

  function seedFrom(data) {
    let h = 2166136261;
    for (const s of data.strokes) for (const p of s) {
      h ^= Math.round(p[0] * 9973 + p[1] * 7919);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % 100000;
  }

  function makeCanvas(w, h) {
    const c = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(w, h);
    c.width = w;
    c.height = h;
    return c;
  }

  /**
   * 02 에서 받은 획을 빨간 매직으로 그립니다.
   * @param {CanvasRenderingContext2D} ctx  영수증 캔버스 (CSS px 기준 transform 이 걸려 있어도 됨)
   * @param {object} data                   SignaturePad#getData() 결과
   * @param {object} opts
   * @param {number} opts.x, opts.y         서명 잉크 박스 왼쪽 위 (CSS px). 피그마 05: x 106, y ≈ 790
   * @param {number} [opts.bottom]          지정하면 서명 아래 끝을 이 y 에 맞춤 (SIGNATURE 라인 y + 약 6px 권장)
   * @param {number} [opts.centerX]         지정하면 서명을 이 x 기준 가운데 정렬
   * @param {number} [opts.width=178]       서명 폭 (피그마 05 기준 178)
   * @param {number} [opts.maxHeight=110]   세로로 긴 서명은 이 높이에 맞춰 축소
   * @param {number} [opts.rotation=-3]     기울기(도)
   * @param {number} [opts.strokeWidth]     매직 굵기(px). 기본: 폭의 3.2% (178 → 약 5.7px)
   * @param {number} [opts.resolution]      내부 렌더 배율. 기본: max(2, devicePixelRatio)
   * @param {string} [opts.blend='multiply']
   * @returns {{canvas: HTMLCanvasElement, x:number, y:number, width:number, height:number} | null}
   */
  function renderMarkerSignature(ctx, data, opts = {}) {
    if (!data || !data.strokes || !data.strokes.length) return null;
    const o = Object.assign(
      {
        x: 0, y: 0, width: 178, maxHeight: 110, rotation: -3, strokeWidth: null,
        resolution: Math.max(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 2),
        colorLight: [230, 36, 52], colorDark: [160, 10, 28], blend: 'multiply',
      },
      opts
    );
    const aspect = data.aspect || 334 / 190;

    // 잉크 영역(bbox)만 잘라서 지정 폭에 맞춤
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const s of data.strokes) for (const p of s) {
      const X = p[0] * aspect, Y = p[1];
      if (X < minx) minx = X; if (X > maxx) maxx = X;
      if (Y < miny) miny = Y; if (Y > maxy) maxy = Y;
    }
    const bw = Math.max(maxx - minx, 0.02), bh = Math.max(maxy - miny, 0.02);
    let W = o.width, Hh = (W * bh) / bw;
    if (Hh > o.maxHeight) { W *= o.maxHeight / Hh; Hh = o.maxHeight; }
    // bottom 을 주면 서명 아래 끝을 그 y(예: SIGNATURE 라인)에 맞춤
    if (typeof o.bottom === 'number') o.y = o.bottom - Hh;
    // centerX 를 주면 가로 가운데 정렬 (축소된 경우에도 중앙 유지)
    if (typeof o.centerX === 'number') o.x = o.centerX - W / 2;

    const K = o.resolution;
    const sw = (o.strokeWidth || clamp(o.width * 0.032, 3, 9)) * K;
    const P = Math.ceil(sw * 1.5 + 6 * K);
    const TW = Math.round(W * K), TH = Math.round(Hh * K);
    const CW = TW + 2 * P, CH = TH + 2 * P;
    const toPx = (p) => [P + ((p[0] * aspect - minx) / bw) * TW, P + ((p[1] - miny) / bh) * TH];

    const seed = seedFrom(data);
    const noise = makeNoise(seed);
    const S = 3 / K; // 피그마 시안(3x) 기준 노이즈 스케일 맞춤

    // 1) 획 마스크 — 매직은 굵기가 거의 일정, 살짝만 흔들림
    const mc = makeCanvas(CW, CH);
    const mx = mc.getContext('2d');
    mx.strokeStyle = '#000';
    mx.fillStyle = '#000';
    data.strokes.forEach((s, si) => {
      const px = s.map(toPx);
      drawStroke(mx, px, (i) => {
        const p = s[Math.min(i, s.length - 1)];
        const jitter = 0.92 + 0.16 * noise(i * 0.35 + si * 17, si * 3.1);
        const press = 0.9 + 0.2 * (p[2] == null ? 0.5 : p[2]);
        return sw * jitter * press;
      });
    });
    const md = mx.getImageData(0, 0, CW, CH).data;
    const A0 = new Float32Array(CW * CH);
    for (let i = 0; i < A0.length; i++) A0[i] = md[i * 4 + 3] / 255;

    // 2) 가장자리를 살짝 울퉁불퉁하게 (펠트 팁 느낌)
    const As = blur(A0, CW, CH, 0.47 * K);
    const A = new Float32Array(CW * CH);
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      const i = y * CW + x;
      const wob = (noise(x * S / 6, y * S / 6) - 0.5) * 0.14;
      const e0 = 0.3 + wob, e1 = 0.62 + wob;
      const t = clamp((As[i] - e0) / (e1 - e0), 0, 1);
      A[i] = t * t * (3 - 2 * t);
    }
    const BL = blur(A, CW, CH, 1.33 * K);   // 가장자리 잉크 고임 계산용
    const HALO = blur(A, CW, CH, 1.17 * K); // 종이에 번지는 테두리

    // 3) 질감 합성
    const oc = makeCanvas(CW, CH);
    const ox = oc.getContext('2d');
    const out = ox.createImageData(CW, CH);
    const od = out.data;
    const cs = Math.cos(0.5), sn = Math.sin(0.5);
    const L = o.colorLight, D = o.colorDark;
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      const i = y * CW + x;
      const a = A[i], halo = HALO[i];
      if (a < 0.003 && halo < 0.01) continue;
      const u = x * S, v = y * S;
      const rx = u * cs + v * sn, ry = -u * sn + v * cs;
      const low = noise(u / 38, v / 38);                                       // 농도 얼룩
      const streak = noise(rx / 90, ry / 2.2) * 0.65 + noise(rx / 40, ry / 1.3) * 0.35; // 결 줄무늬
      const grain = noise(u / 2.1, v / 2.1);                                   // 마른 점
      const edge = clamp((a - BL[i]) * 2.2, 0, 1);                             // 가장자리 고임
      const dens = clamp(0.66 + 0.16 * low - 0.22 * Math.max(0, streak - 0.45) + 0.38 * edge, 0, 1);
      let alpha = a * (0.82 + 0.18 * dens);
      if (grain > 0.85) alpha *= 0.72 + 0.28 * edge;
      const haloA = Math.max(0, halo - a) * 0.2;
      const k = i * 4;
      od[k] = L[0] + (D[0] - L[0]) * dens;
      od[k + 1] = L[1] + (D[1] - L[1]) * dens;
      od[k + 2] = L[2] + (D[2] - L[2]) * dens;
      od[k + 3] = Math.round(clamp(alpha + haloA * (1 - alpha), 0, 1) * 255);
    }
    ox.putImageData(out, 0, 0);

    // 4) 영수증 위에 얹기 (Multiply 로 감열지 질감이 비치게)
    if (ctx) {
      ctx.save();
      ctx.globalCompositeOperation = o.blend;
      ctx.translate(o.x + W / 2, o.y + Hh / 2);
      ctx.rotate((o.rotation * Math.PI) / 180);
      ctx.drawImage(oc, -CW / K / 2, -CH / K / 2, CW / K, CH / K);
      ctx.restore();
    }
    return { canvas: oc, x: o.x, y: o.y, width: W, height: Hh };
  }

  const api = { SignaturePad, renderMarkerSignature };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.YongduSignature = api;
})(typeof window !== 'undefined' ? window : globalThis);
