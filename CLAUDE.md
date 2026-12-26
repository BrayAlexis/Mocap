# Mocap en casa: contexto del proyecto

Página web local que captura movimiento con la webcam (o un video), lo pasa a un personaje 3D low-poly con rig y lo exporta a `.glb`. Todo el proceso ocurre en el navegador.

Responde en español y con pasos sencillos. La interfaz, los comentarios y los nombres del código también están en español.

## Entorno del usuario
- Windows, **sin permisos de administrador**. No propongas instaladores que los pidan.
- Node.js portátil en `%USERPROFILE%\node-v22.24.0-win-x64`. No está en el PATH permanente: hay que activarlo en cada terminal nueva.
  - cmd: `set "PATH=%USERPROFILE%\node-v22.24.0-win-x64;%PATH%"`
  - PowerShell: `$env:Path = "$env:USERPROFILE\node-v22.24.0-win-x64;$env:Path"` (si bloquea `npm`, usa `npm.cmd`)
- Proyecto en `%USERPROFILE%\Downloads\mocap-en-casa\mocap-en-casa` (carpeta doble por el .zip; la buena es la que tiene `package.json`).
- No se abre `index.html` con doble clic: hace falta `npm run dev`.

## Comandos
- `npm install`: dependencias (una vez).
- `npm run dev`: ejecuta `setup` y abre Vite en `http://localhost:5173`.
- `npm run setup`: copia el motor de MediaPipe a `public/wasm` y descarga los modelos a `public/models`. Solo baja lo que falta.
- `npm test`: prueba numérica de la conversión de puntos a huesos. Ejecutar tras tocar `retarget.js`, `animacion.js`, `suavizado.js` o `esqueleto.js`.
- `npm run build`: versión de producción.

## Estado actual
Primera etapa terminada: solo cuerpo, una persona.

**Por confirmar en la PC del usuario:**
1. Que `npm run dev` descargue los tres modelos. La primera versión de `scripts/setup.mjs` los rechazaba con «el archivo recibido no es un modelo», porque exigía que empezaran por `PK`. Los reales llevan 2 bytes antes (`00 00 50 4b 03 04`). La función `esValido` debe leer los primeros bytes y buscar `PK` dentro de ellos. Si todavía contiene `buffer.toString() === 'PK'`, falta aplicar la corrección.
2. Que la webcam funcione y la fluidez en vivo sea aceptable.
3. Cuánto tarda el modelo `heavy`. Sin GPU tardó más de 1 s por fotograma y nunca se completó un video entero con él.

**Ya probado** en Chrome con cámara simulada: seguimiento en vivo, grabar, «Mejorar» y subir video (estos dos con el modelo `full`), guardar tomas, exportar y reimportar el `.glb`. El validador de glTF no da errores.

## Arquitectura
Vite + Three.js + `@mediapipe/tasks-vision` (Pose Landmarker). JavaScript sin framework.

| Archivo | Función |
|---|---|
| `src/esqueleto.js` | Tabla de huesos y proporciones |
| `src/personaje.js` | Malla, colores de vértice y pesos, por código |
| `src/detector.js` | MediaPipe y recorrido del video fotograma a fotograma |
| `src/suavizado.js` | One Euro (en vivo), gaussiana (tomas), relleno de huecos |
| `src/retarget.js` | De 33 puntos a rotaciones locales; cinemática directa |
| `src/animacion.js` | Procesa la toma a 30 fps, traslación, saltos y `AnimationClip` |
| `src/exportar.js` | Genera y descarga el `.glb` |
| `src/adaptador.js` | Traduce nuestras rotaciones a los ejes de reposo de cualquier personaje |
| `src/modelo.js` | Personaje básico o propio (.fbx/.glb de Mixamo), con `nuevo()` para exportar |
| `src/almacen.js` | Tomas y personaje propio en IndexedDB |
| `src/demo.js` | Toma sintética, usada por la demo y las pruebas |
| `src/escena.js` | Cámara, luces y suelo de Three.js |
| `src/camaras.js` | Hasta 4 webcams en vivo (`Vista`: video + detector propio) y `Grabacion` de todas a la vez |
| `src/multivista.js` | Varias cámaras: `sincronizar` (energía de movimiento), `calibrar` (Horn sobre tu esqueleto, sin tablero), `Fusion`/`fusionar` |
| `src/linea.js` | Línea de tiempo en canvas: cabezal, asas de tramo y pistas por cámara arrastrables (desfase) |
| `src/main.js` | Interfaz (biblioteca · escenario · inspector · mesa), cámaras, grabación y reproducción |

**Varias cámaras:** todo va en coordenadas de cámara de MediaPipe, referido a la principal (vista 0). Cada cámara pesa mucho en x, y y poco en su z (`PROFUNDIDAD = 0.15`). Si una vista confunde izquierda y derecha, se corrige comparándola con el cuadro anterior. Una toma multicámara guarda `vistas: [{ etiqueta, video, muestras, aspecto, dur, desfase }]`, `calib: { R, T, calidad }`, `video: null` y `muestras` ya fusionadas, que añaden `r` (la cadera en la sala). `procesar` usa `r` para X y Z cuando existe. La calibración en vivo se guarda en `localStorage` (`mocap.calibracion`), por id de cámara. Prueba: `pruebas/multivista.test.mjs` (3 cámaras simuladas). Probado en Edge sin ventana con una toma multicámara sintética. **Falta probarlo con varias webcams reales** y con videos reales de varios ángulos.

**Flujo:** video → `Detector.detectar` → muestras crudas → `procesar` (remuestrear, rellenar, suavizar, retarget) → rotaciones por hueso → `posar` o `crearClip` (vía `personaje.adaptador`) → `.glb`.

**Personaje propio probado:** `passive_marker_man.fbx` (Mixamo, cm, pose T, 5 dedos, textura incrustada, sin morph targets). Trae huesos duplicados en cadena con desplazamiento cero (`Spine2`, `Neck`, `Head`, `Shoulder`): `modelo.js` los renombra con `_1`, `_2`… En Node, la dirección de los huesos coincide con la nuestra a 0,2° en las poses de la demo. Falta probar en el navegador la vista y la exportación.

## Reglas que hay que respetar
- **Ejes:** el personaje mira a +Z, Y hacia arriba, metros. MediaPipe usa Y hacia abajo y Z alejándose de la cámara: se convierte con `(x, -y, -z)`.
- **Reposo:** pose T y todos los huesos con rotación de reposo nula. El retarget depende de ello. Los modelos propios se mueven solo a través de `Adaptador` (nunca copiar `L` directamente a sus huesos): conserva su reposo y alinea brazos y piernas con la pose T. Los pies no se alinean.
- **Nombres:** convención de Mixamo sin los dos puntos (`mixamorigHips`). En el código se usa el nombre corto (`Hips`, `LeftArm`).
- **Datos crudos:** las tomas se guardan sin suavizar ni reflejar. El suavizado y el espejo se aplican al procesar, para poder cambiarlos después.
- **Formato de muestra:** `{ t, m: Float32Array(33*4) | null, i: Float32Array(33*2) | null, h: Float32Array(2*21*4) | null, hi: Float32Array(2*21*2) | null }`. `m` son metros y visibilidad; `i`, posición en la imagen de 0 a 1. `h`/`hi` son las manos: hueco 0 = mano izquierda de la persona (muñeca 15 de la pose), hueco 1 = derecha; la confianza 0 significa que no se vio. Las tomas antiguas no tienen `h`.
- **Manos:** `Detector._manos` recorta alrededor de cada muñeca de la pose y junta los dos recortes en un lienzo de 512×256 para una sola llamada a Hand Landmarker. La mano se asigna por el recorte y la cercanía a la muñeca, no por la etiqueta izquierda/derecha de MediaPipe. Los dedos se calculan relativos a la palma medida, con límites anatómicos (`LIMITE` en `retarget.js`). En reposo, la palma (bases del índice y el meñique) y el corazón deben quedar sobre el eje X de la mano.
- **Puntas:** los huesos `…4` de los dedos y `_End` llevan `fin: true` y no se animan.
- **Reloj de MediaPipe:** debe avanzar siempre; lo gestiona `Detector.reloj`.
- **Exportación:** se usa un personaje nuevo para conservar la pose T en el archivo.
- **Privacidad:** la política `connect-src` de `index.html` bloquea las estadísticas que MediaPipe envía a Google. El aviso en la consola es normal. No quitarla.
- **`appType: 'mpa'`** en Vite: hace que un modelo ausente devuelva 404 y no `index.html`.

## Limitaciones conocidas
- La profundidad se estima con una sola cámara: fallan más los giros completos, los brazos cruzados y el suelo.
- Avanzar y retroceder (Z) se estima por el tamaño aparente del torso (`escalaProfundidad` × `FOCO` en `animacion.js`). Es aproximado: depende del campo de visión real de la webcam (se supone ~45° vertical) y tiembla más que X.
- Los pies pueden resbalar un poco.

## Siguientes pasos previstos
1. Confirmar que arranca y ajustar el movimiento con tomas reales del usuario.
2. Dedos: hechos (Hand Landmarker, recorte por muñeca, límites anatómicos). Probado solo en Node con la demo (error 0 mm) y con el FBX (0,2°). Falta probarlo con la cámara real y ajustar `LADO` del recorte y los límites. El personaje básico tiene huesos de dedos, pero su mano sigue siendo una manopla.
3. Cara con Face Landmarker (52 blendshapes). La cabeza actual no tiene morph targets ni geometría suficiente en ojos y boca. `passive_marker_man.fbx` tampoco los tiene.
4. Cargar modelos propios: hecho (.fbx y .glb de Mixamo).
5. Marcas de color para objetos que la IA no reconoce (opcional).
