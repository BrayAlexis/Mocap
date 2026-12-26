// Línea de tiempo de la toma: regla, cabezal, tramo que se exporta (asas arrastrables) y una pista
// por cámara con su «onda» de movimiento. Las pistas secundarias se arrastran para sincronizarlas.
const FPS_ONDA = 30, REGLA = 28, PISTA = 38, MARGEN = 10, ETIQUETA = 150, ASA = 9;

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const formato = (s) => { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(1).padStart(4, '0')}`; };

export class Linea {
  constructor(contenedor, eventos) {
    this.ev = eventos;
    this.lienzo = document.createElement('canvas');
    this.lienzo.className = 'linea-lienzo';
    this.lienzo.tabIndex = 0;
    this.lienzo.setAttribute('role', 'slider');
    this.lienzo.setAttribute('aria-label', 'Línea de tiempo. Flechas para moverte, I y O para marcar inicio y fin.');
    contenedor.append(this.lienzo);
    this.datos = null; this.t = 0; this.arrastre = null; this.encima = null;
    new ResizeObserver(() => this.dibujar()).observe(contenedor);
    this.lienzo.addEventListener('pointerdown', (e) => this._bajar(e));
    this.lienzo.addEventListener('pointermove', (e) => this._mover(e));
    this.lienzo.addEventListener('pointerup', (e) => this._soltar(e));
    this.lienzo.addEventListener('pointercancel', (e) => this._soltar(e));
    this.lienzo.addEventListener('pointerleave', () => { this.encima = null; this.dibujar(); });
  }

  // datos: { dur, entrada, salida, pistas: [{ nombre, energia, desfase }] } (la pista 0 es la principal)
  cargar(datos) {
    this.datos = datos;
    if (datos) for (const p of datos.pistas) {
      const orden = [...p.energia].sort((a, b) => a - b);
      p.tope = orden[Math.floor(orden.length * 0.98)] || 1;
    }
    this.dibujar();
  }
  set tiempo(t) { if (Math.abs(t - this.t) > 1e-4) { this.t = t; this.dibujar(); } }

  get alto() { return REGLA + (this.datos?.pistas.length ?? 1) * PISTA + MARGEN; }
  _x(t) { const w = this.lienzo.clientWidth - ETIQUETA - 2 * MARGEN; return ETIQUETA + MARGEN + (t / (this.datos?.dur || 1)) * w; }
  _t(x) { const w = this.lienzo.clientWidth - ETIQUETA - 2 * MARGEN; return Math.min(this.datos.dur, Math.max(0, ((x - ETIQUETA - MARGEN) / w) * this.datos.dur)); }

  _zona(e) {
    const r = this.lienzo.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (!this.datos) return null;
    if (y < REGLA) {
      if (Math.abs(x - this._x(this.datos.entrada) + 5) <= ASA) return { tipo: 'entrada', x };
      if (Math.abs(x - this._x(this.datos.salida) - 5) <= ASA) return { tipo: 'salida', x };
      return { tipo: 'buscar', x };
    }
    const k = Math.floor((y - REGLA) / PISTA);
    if (k <= 0 || k >= this.datos.pistas.length || x < ETIQUETA) return { tipo: 'buscar', x };
    return { tipo: 'pista', k, x, d0: this.datos.pistas[k].desfase };
  }
  _bajar(e) {
    const z = this._zona(e);
    if (!z) return;
    this.lienzo.setPointerCapture(e.pointerId);
    this.arrastre = z;
    this._mover(e);
  }
  _mover(e) {
    const z = this.arrastre;
    if (!z) {
      const sobre = this._zona(e);
      this.lienzo.style.cursor = !sobre ? 'default' : sobre.tipo === 'pista' ? 'grab' : sobre.tipo === 'buscar' ? 'pointer' : 'ew-resize';
      if (sobre?.tipo !== this.encima?.tipo || sobre?.k !== this.encima?.k) { this.encima = sobre; this.dibujar(); }
      return;
    }
    const x = e.clientX - this.lienzo.getBoundingClientRect().left, t = this._t(x), d = this.datos;
    if (z.tipo === 'buscar') this.ev.alBuscar?.(t);
    if (z.tipo === 'entrada') { d.entrada = Math.min(t, d.salida - 0.2); this.ev.alCambiarTramo?.(d.entrada, d.salida); }
    if (z.tipo === 'salida') { d.salida = Math.max(t, d.entrada + 0.2); this.ev.alCambiarTramo?.(d.entrada, d.salida); }
    if (z.tipo === 'pista') {
      // Arrastrar a la derecha = esta cámara va por detrás. Se ajusta a fotogramas enteros.
      const dt = this._t(x) - this._t(z.x), desfase = Math.round((z.d0 - dt) * FPS_ONDA) / FPS_ONDA;
      d.pistas[z.k].desfase = desfase;
      this.lienzo.style.cursor = 'grabbing';
      this.ev.alMoverPista?.(z.k, desfase);
    }
    this.dibujar();
  }
  _soltar(e) {
    const z = this.arrastre;
    this.arrastre = null;
    if (!z) return;
    this.lienzo.releasePointerCapture?.(e.pointerId);
    if (z.tipo === 'pista') this.ev.alSoltarPista?.(z.k, this.datos.pistas[z.k].desfase);
    if (z.tipo === 'entrada' || z.tipo === 'salida') this.ev.alSoltarTramo?.(this.datos.entrada, this.datos.salida);
  }

  dibujar() {
    const c = this.lienzo, dpr = Math.min(2, devicePixelRatio || 1), W = c.parentElement.clientWidth, H = this.alto;
    c.style.height = `${H}px`;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const d = this.datos;
    if (!d || W < ETIQUETA + 40) return;
    const col = { texto: css('--texto-2'), linea: css('--borde'), acento: css('--acento'), rec: css('--rojo'), fondo: css('--superficie-2'), fuerte: css('--texto') };
    g.font = '500 12px "Outfit Variable", system-ui, sans-serif';
    g.textBaseline = 'middle';

    // Regla: marcas cada 0,5, 1, 2, 5… s según el espacio.
    const ancho = this._x(d.dur) - this._x(0), paso = [0.5, 1, 2, 5, 10, 15, 30, 60].find((p) => (ancho / d.dur) * p >= 64) ?? 60;
    g.fillStyle = col.texto; g.strokeStyle = col.linea; g.lineWidth = 1;
    for (let s = 0; s <= d.dur + 1e-6; s += paso / 2) {
      const x = Math.round(this._x(s)) + 0.5, mayor = Math.abs(s / paso - Math.round(s / paso)) < 1e-6;
      g.beginPath(); g.moveTo(x, mayor ? 14 : 20); g.lineTo(x, REGLA); g.stroke();
      if (mayor) g.fillText(formato(s), x + 4, 9);
    }

    // Tramo exportado: lo de fuera queda en sombra.
    const xa = this._x(d.entrada), xb = this._x(d.salida), arriba = REGLA, abajo = REGLA + d.pistas.length * PISTA;
    d.pistas.forEach((p, k) => {
      const y = REGLA + k * PISTA + 4, h = PISTA - 8;
      g.fillStyle = col.fondo;
      g.beginPath(); g.roundRect(ETIQUETA + MARGEN, y, this._x(d.dur) - this._x(0), h, 6); g.fill();
      // Onda de movimiento, desplazada según el desfase de la cámara.
      g.fillStyle = k ? col.texto : col.acento;
      g.globalAlpha = k && this.encima?.k === k ? 0.95 : 0.7;
      const n = p.energia.length, paso2 = Math.max(1, Math.floor(n / Math.max(1, ancho / 2)));
      for (let i = 0; i < n; i += paso2) {
        const t = i / FPS_ONDA - p.desfase;
        if (t < 0 || t > d.dur) continue;
        const v = Math.min(1, p.energia[i] / p.tope), alto = Math.max(1, v * (h - 6));
        g.fillRect(this._x(t), y + h / 2 - alto / 2, Math.max(1, (ancho / d.dur) * paso2 / FPS_ONDA - 0.5), alto);
      }
      g.globalAlpha = 1;
      // Etiqueta
      g.fillStyle = k ? col.texto : col.fuerte;
      g.font = `${k ? 500 : 650} 13px "Outfit Variable", system-ui, sans-serif`;
      const nombre = p.nombre.length > 15 ? p.nombre.slice(0, 14) + '…' : p.nombre;
      g.fillText(`${k ? '' : '★ '}${nombre}`, 12, y + h / 2 - (k ? 7 : 0));
      if (k) {
        g.font = '500 11px "Outfit Variable", system-ui, sans-serif';
        g.fillStyle = col.texto;
        g.fillText(`${p.desfase >= 0 ? '+' : '−'}${Math.abs(p.desfase).toFixed(2)} s · arrastra`, 12, y + h / 2 + 8);
      }
    });
    g.fillStyle = 'rgba(0,0,0,.42)';
    g.fillRect(this._x(0), arriba, xa - this._x(0), abajo - arriba);
    g.fillRect(xb, arriba, this._x(d.dur) - xb, abajo - arriba);
    // Asas de entrada y salida
    for (const [x, tipo] of [[xa, 'entrada'], [xb, 'salida']]) {
      g.fillStyle = this.encima?.tipo === tipo || this.arrastre?.tipo === tipo ? col.fuerte : col.acento;
      g.fillRect(x - 1, arriba, 2, abajo - arriba);
      // Las pestañas miran hacia fuera del tramo para no tapar la regla.
      g.beginPath(); g.roundRect(x - (tipo === 'entrada' ? 10 : 0), 2, 10, REGLA - 6, 3); g.fill();
    }
    // Cabezal
    const xc = this._x(this.t);
    g.fillStyle = col.rec;
    g.fillRect(xc - 1, 6, 2, abajo - 6);
    g.beginPath(); g.moveTo(xc - 6, 4); g.lineTo(xc + 6, 4); g.lineTo(xc, 12); g.fill();
    this.lienzo.setAttribute('aria-valuenow', this.t.toFixed(1));
    this.lienzo.setAttribute('aria-valuetext', `${formato(this.t)} de ${formato(d.dur)}`);
  }
}
export { formato };
