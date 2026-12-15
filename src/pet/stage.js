// Escenario de la mascota: un canvas transparente con el modelo, su luz y su sombra.
import * as THREE from "three";

/** Ánimos que toda mascota sabe representar (un clip en bucle por cada uno). */
export const ANIMOS = ["sleep", "idle", "working", "cheer", "alert"];

const SHADOW = 0.24; // opacidad de la sombra en el piso
const FPS = 30; // alcanza para una figura chica y deja la GPU casi en reposo
const BLEND = 0.35; // segundos de transición entre un ánimo y otro
const ZOOM = 0.28; // segundos que tarda la figura en achicarse, y otros tantos en volver

/**
 * Monta `create(THREE)` en `canvas`. Devuelve `setMood(ánimo)` para cambiar de animación.
 * El encuadre va del piso hasta `top` (en metros; la figura mide unos 1,8 y necesita aire
 * para levantar los brazos) y `shift` la corre del centro: 0.5 la deja medio metro a la
 * izquierda.
 */
export function createStage(canvas, create, { top = 2.94, shift = 0 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 40);

  // Reflejos: un estudio de paneles claros, que es lo que hace brillar al metal.
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x303747);
  for (const [x, y, z, width, height, power] of [[-4, 2, 2, 2, 6, 4], [3, 1, -2, 1, 6, 6], [0, 5, 0, 5, 3, 2], [3, 0, 4, 2, 4, 1.8]]) {
    const card = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power * 0.97, power * 0.9), side: THREE.DoubleSide }),
    );
    card.position.set(x, y, z);
    card.lookAt(0, 0, 0);
    studio.add(card);
  }
  const generator = new THREE.PMREMGenerator(renderer);
  scene.environment = generator.fromScene(studio, 0.03).texture;
  generator.dispose();

  scene.add(new THREE.HemisphereLight(0xfffaff, 0x9a8792, 0.82));
  const light = (color, power, x, y, z) => {
    const l = new THREE.DirectionalLight(color, power);
    l.position.set(x, y, z);
    scene.add(l);
    return l;
  };
  const key = light(0xffe3bf, 2.1, -3, 5, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -1.8, right: 1.8, top: 3.4, bottom: -1.8 });
  key.shadow.normalBias = 0.008;
  light(0xc7dbff, 2, 2, 3, -3);
  light(0xd7e7ff, 0.55, 3, 1, 3);

  // El piso no se ve: solo recibe la sombra, para que la figura no flote.
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2.4, 48), new THREE.ShadowMaterial({ opacity: SHADOW }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // La mascota va dentro de un soporte: el zoom escala el soporte y no pisa la
  // escala propia del modelo.
  const pet = create(THREE);
  const holder = new THREE.Group();
  holder.add(pet);
  scene.add(holder);

  const mixer = new THREE.AnimationMixer(pet);
  const actions = new Map((pet.animations ?? []).map((clip) => [clip.name, mixer.clipAction(clip)]));
  let current = null;
  let playing = null; // el ánimo que se está mostrando
  let scenery = null; // la escena de la animación en curso (ver `userData.escena`)
  let pending = null; // ánimo que espera a que la figura termine de achicarse
  let zoom = 1; // tamaño de la figura: 1 normal, 0 desaparecida

  /** Pasa a la animación de `mood`: con un fundido, o de golpe si la figura no se ve. */
  function play(mood, fade) {
    const next = actions.get(mood) ?? actions.get("idle");
    playing = mood;
    scenery = pet.userData.escena?.(mood) ?? null;
    if (!next || next === current) return;
    next.reset().play();
    if (current) {
      if (fade) current.crossFadeTo(next, BLEND, false);
      else current.stop();
    }
    current = next;
  }

  /**
   * Entre dos ánimos de la misma escena, las animaciones se funden. Si cambia la escena
   * (otra figura, otro decorado) fundirlas no tiene sentido: la figura se achica hasta
   * desaparecer, cambia, y vuelve a crecer.
   */
  function setMood(mood) {
    const next = pet.userData.escena?.(mood) ?? null;
    if (playing && next !== scenery) pending = mood;
    else if (pending) pending = mood; // ya se está achicando: cambia a qué va a volver
    else play(mood, true);
  }

  /** Avanza el zoom; en el punto más chico hace el cambio pendiente. */
  function stepZoom(elapsed) {
    if (!pending && zoom === 1) return;
    zoom = Math.max(0, Math.min(1, zoom + (pending ? -1 : 1) * elapsed / ZOOM));
    if (pending && zoom === 0) {
      play(pending, false);
      pending = null;
    }
    const eased = zoom * zoom * (3 - 2 * zoom);
    holder.scale.setScalar(Math.max(0.001, eased));
    floor.material.opacity = SHADOW * eased;
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Encuadre: de los pies a `top`, con un margen para la sombra.
    const bottom = -0.14;
    const middle = (top + bottom) / 2;
    const distance = (top - bottom) / 2 / Math.tan((camera.fov * Math.PI) / 360);
    const tilt = 0.1;
    camera.position.set(shift, middle + distance * Math.sin(tilt), distance * Math.cos(tilt));
    camera.lookAt(shift, middle, 0);
    camera.updateProjectionMatrix();
  }

  const draw = () => renderer.render(scene, camera);

  let last = 0;
  let time = 0;
  function frame(now) {
    const elapsed = (now - last) / 1000;
    if (elapsed < 1 / FPS - 0.004) return;
    last = now;
    time += Math.min(0.1, elapsed);
    stepZoom(Math.min(0.1, elapsed));
    mixer.update(Math.min(0.1, elapsed));
    pet.userData.tick?.(time, playing);
    draw();
  }

  resize();
  new ResizeObserver(resize).observe(canvas);

  return {
    setMood,
    start: () => renderer.setAnimationLoop(frame),
    stop: () => renderer.setAnimationLoop(null),
    pose(mood, phase) {
      mixer.stopAllAction();
      current = actions.get(mood) ?? null;
      playing = mood;
      const seconds = (current?.getClip().duration ?? 12) * phase;
      current?.reset().play();
      mixer.setTime(seconds);
      pet.userData.tick?.(seconds, mood);
      resize();
      draw();
    },
  };
}
