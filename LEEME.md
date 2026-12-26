# Mocap en casa

Graba tu movimiento con la webcam (o sube un video), pásalo a un personaje 3D y expórtalo a `.glb`.

## Ponerlo en marcha

1. Instala [Node.js](https://nodejs.org) versión 22 o posterior.
2. Abre una terminal **en esta carpeta** y ejecuta:

```
npm install
npm run dev
```

La primera vez, `npm run dev` descarga de Google los tres modelos de detección. Después funciona sin internet.
Se abrirá el navegador; si no, entra en la dirección `http://localhost:…` que aparece en la terminal. Usa Chrome o Edge.

**Si falla la descarga de un modelo:** la terminal muestra su enlace. Descárgalo a mano, guárdalo en `public/models/` y vuelve a ejecutar `npm run dev`.

## Uso

1. **Activar cámara** y dar permiso. El personaje te imita en vivo.
2. **Grabar** (o tecla `R`). Hay cuenta atrás y duración fija, para no volver corriendo a la PC.
3. Revisa la toma. `Espacio` reproduce; **Inicio aquí** y **Fin aquí** la recortan.
4. **Mejorar** vuelve a analizar el video con el modelo preciso. Tarda más, pero no se salta fotogramas.
5. **Exportar .glb** descarga una toma. **Exportar todas** las reúne en un archivo, cada una como animación.

**Ver demostración** permite probar el personaje y la exportación sin cámara.

### Para grabar bien
- Cuerpo entero en cuadro, a 2 o 3 metros, con la cámara fija a la altura del pecho o la cintura.
- Luz de frente. Ropa que contraste con el fondo y no muy holgada.
- Si vas sentado o de la cintura para arriba, desactiva **Mover piernas y cadera**.
- Si tiembla, sube el suavizado. Si los golpes o gestos rápidos pierden fuerza, bájalo.

## Límites de esta versión
- Una persona, solo cuerpo. No captura dedos ni cara.
- La profundidad se estima con una sola cámara: los giros completos, los brazos cruzados y el suelo salen peor.
- El personaje se mueve a los lados y salta, pero no avanza ni retrocede.
- Los pies pueden resbalar un poco.

## Privacidad
El video se procesa y se guarda solo en este navegador. MediaPipe intenta enviar estadísticas de uso a Google; la página lo bloquea (por eso verás un aviso en la consola). Si borras los datos del navegador, se borran las tomas: exporta lo que quieras conservar.

## Usar el .glb
- **Blender:** Archivo > Importar > glTF 2.0. Las animaciones aparecen como acciones.
- **Unity:** instala el paquete glTFast. **Unreal** y **Godot** lo importan directamente.
- Los huesos usan los nombres de Mixamo sin los dos puntos (`mixamorigHips`…) y pose T.

## Estructura
| Archivo | Qué hace |
|---|---|
| `src/esqueleto.js` | Huesos y proporciones |
| `src/personaje.js` | Malla, colores y pesos |
| `src/detector.js` | MediaPipe y lectura del video |
| `src/suavizado.js` | Filtros y relleno de huecos |
| `src/retarget.js` | De puntos a rotaciones de huesos |
| `src/animacion.js` | Procesa la toma y crea la animación |
| `src/exportar.js` | Genera el `.glb` |
| `src/escena.js`, `src/main.js` | Vista 3D e interfaz |

`npm test` comprueba la conversión a huesos. MediaPipe tiene licencia Apache 2.0 y Three.js, MIT.
