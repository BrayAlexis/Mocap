// En vivo: filtro One Euro. Suaviza mucho cuando estás quieto y poco cuando te mueves rápido.
export class OneEuro {
  constructor(n, corte = 1.4, beta = 1.2) { Object.assign(this, { n, corte, beta }); this.reiniciar(); }
  reiniciar() { this.x = null; this.dx = new Float32Array(this.n); this.t = 0; }
  filtrar(v, t) {
    if (!this.x || t - this.t > 0.5) { this.x = Float32Array.from(v); this.dx.fill(0); this.t = t; return this.x.slice(); }
    const dt = Math.max(1e-3, t - this.t);
    this.t = t;
    const alfa = (fc) => 1 / (1 + 1 / (2 * Math.PI * fc * dt));
    for (let i = 0; i < this.n; i++) {
      this.dx[i] += ((v[i] - this.x[i]) / dt - this.dx[i]) * alfa(1);
      this.x[i] += (v[i] - this.x[i]) * alfa(this.corte + this.beta * Math.abs(this.dx[i]));
    }
    return this.x.slice();
  }
}

// Tomas grabadas: media gaussiana centrada, que no introduce retraso.
export function gaussiana(serie, sigma) {
  if (sigma < 0.3) return Float32Array.from(serie);
  const r = Math.ceil(sigma * 3), k = Array.from({ length: r + 1 }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)));
  return Float32Array.from(serie, (_, i) => {
    let s = 0, w = 0;
    for (let j = -r; j <= r; j++) {
      const a = i + j;
      if (a < 0 || a >= serie.length) continue;
      s += serie[a] * k[Math.abs(j)]; w += k[Math.abs(j)];
    }
    return s / w;
  });
}

// Gaussiana que solo promedia los fotogramas válidos (peso 1), para no arrastrar huecos.
export function gaussianaPonderada(serie, peso, sigma) {
  if (sigma < 0.3) return Float32Array.from(serie);
  const v = gaussiana(serie.map((x, i) => x * peso[i]), sigma), w = gaussiana(peso, sigma);
  return v.map((x, i) => (w[i] > 1e-3 ? x / w[i] : serie[i]));
}

const MANO = 21 * 4;
// Manos entre dos muestras: cada mano se interpola solo si está en las dos; si no, la más cercana.
function mezclarManos(a, b, f) {
  const r = new Float32Array(2 * MANO);
  for (let k = 0; k < 2; k++) {
    const o = k * MANO, va = a?.[o + 3] >= 0.5, vb = b?.[o + 3] >= 0.5;
    if (va && vb) for (let j = o; j < o + MANO; j++) r[j] = a[j] + (b[j] - a[j]) * f;
    else if (va || vb) r.set((vb && (!va || f > 0.5) ? b : a).subarray(o, o + MANO), o);
  }
  return r;
}

// Lleva las muestras a una cadencia fija y rellena los fotogramas sin detección.
export function remuestrear(muestras, dur, fps) {
  const buenas = muestras.filter((s) => s.m);
  if (!buenas.length) return null;
  const n = Math.max(2, Math.round(dur * fps) + 1);
  const m = [], img = [], h = [], r = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    while (k < buenas.length - 1 && buenas[k + 1].t <= t) k++;
    const a = buenas[k], b = buenas[Math.min(k + 1, buenas.length - 1)];
    const f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    m.push(a.m.map((v, j) => v + (b.m[j] - v) * f));
    img.push(a.i.map((v, j) => v + (b.i[j] - v) * f));
    h.push(mezclarManos(a.h, b.h, f));
    r.push(a.r && b.r ? a.r.map((v, j) => v + (b.r[j] - v) * f) : (a.r ?? b.r ?? null));
  }
  // Posición en la sala (solo con varias cámaras): los huecos toman el valor válido más cercano.
  const validos = r.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
  if (!validos.length) return { n, m, img, h, r: null };
  let v = 0;
  for (let i = 0; i < n; i++) {
    while (v < validos.length - 1 && Math.abs(validos[v + 1] - i) <= Math.abs(validos[v] - i)) v++;
    r[i] ??= r[validos[v]];
  }
  return { n, m, img, h, r };
}

// Si un punto se tapa durante poco tiempo, une en línea recta el antes y el después.
// puntos: 33 para la pose, 42 para las dos manos.
export function rellenarTapados(m, maxCuadros, umbral = 0.45, puntos = 33) {
  for (let j = 0; j < puntos; j++) {
    let previo = -1;
    for (let i = 0; i < m.length; i++) {
      if (m[i][j * 4 + 3] < umbral) continue;
      if (previo >= 0 && i - previo > 1 && i - previo <= maxCuadros) {
        for (let c = previo + 1; c < i; c++) {
          const f = (c - previo) / (i - previo);
          for (let d = 0; d < 4; d++) m[c][j * 4 + d] = m[previo][j * 4 + d] * (1 - f) + m[i][j * 4 + d] * f;
        }
      }
      previo = i;
    }
  }
}
