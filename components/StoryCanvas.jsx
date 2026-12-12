'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Scene, viewWidthFor } from '@/lib/scene';
import { tokens, isEvent, VOCAB_LIST } from '@/lib/vocab';
import { W, H } from '@/lib/figures';
import { useSpeech } from '@/lib/useSpeech';
import { createAI } from '@/lib/ai';
import { createDirector } from '@/lib/director';
import { createCharacters } from '@/lib/characters';
import { APP_VERSION } from '@/lib/version';
// Mientras la IA esté abierta a todos, la app usa este código público (está en FAMILY_CODES del Worker). Vacío = solo con código.
const PUBLIC_CODE = process.env.NEXT_PUBLIC_PUBLIC_CODE ?? 'publico';

const STORY = [
  'Había una vez una princesa que vivía en un castillo grande.',
  'Junto al castillo crecía un bosque lleno de flores.',
  'Un día llegó un perro y un conejo a jugar.',
  'Volaban mariposas y un pájaro sobre la casa.',
  'La princesa caminó hacia el castillo.',
  'Cuando llegó la noche salieron la luna y las estrellas.',
  'Y colorín colorado, este cuento se ha acabado.',
];
// localStorage puede no existir (prerender) o lanzar al tocarlo (modo privado, datos bloqueados): entonces solo memoria
function safeLocalStorage() {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

const OPENING = 'Había una vez una niña que vivía en una casa junto a un árbol. El sol brillaba, una nube pasaba y un gato jugaba.';
// En el móvil se ve menos mundo: una apertura más corta deja sitio a lo primero que cuente el niño
const OPENING_MOBILE = 'Había una vez una niña que vivía en una casa. El sol brillaba y una nube pasaba.';

export default function StoryCanvas() {
  const canvasRef = useRef(null);
  const sceneRef = useRef(null);
  const demoRef = useRef(null);
  const [words, setWords] = useState([]);   // subtítulos confirmados
  const [interim, setInterim] = useState('');
  const [codeStatus, setCodeStatus] = useState('none'); // código de familia: 'none' | 'ok' | 'rejected' (solo lo ve el adulto)
  const [ownCode, setOwnCode] = useState(false); // código propio guardado (con el público no se dice nada de códigos)
  const [forgotten, setForgotten] = useState(false);
  const [viewW, setViewW] = useState(W); // anchura de mundo visible: en móvil menos (más cerca) y la hoja más alta

  if (!sceneRef.current) sceneRef.current = new Scene();
  const directorRef = useRef(null), aiRef = useRef(null);
  if (!directorRef.current) {
    aiRef.current = createAI({ fetchImpl: (...a) => fetch(...a), storage: safeLocalStorage(), apiBase: process.env.NEXT_PUBLIC_API_BASE || '', defaultCode: PUBLIC_CODE });
    // personajes con nombre: se guardan solo en este dispositivo (localStorage) y sobreviven a "Hoja nueva"
    directorRef.current = createDirector({ scene: sceneRef.current, ai: aiRef.current, characters: createCharacters(safeLocalStorage()) });
  }

  const onEvents = useCallback(evs => directorRef.current.onEvents(evs), []);
  // la vía rápida reconoce los nombres ya registrados ("Toby") como referencia a su personaje
  // v1.6 (con comprensión): "se llamaba Toby. Toby saltó" dicho de una vez ya sabe quién es Toby; sin código, como siempre
  const tokenize = useCallback(text => tokens(text, { names: directorRef.current.names(), soon: aiRef.current.enabled() }), []);
  const onFinal = useCallback(text => directorRef.current.sentence(text), []);
  const onCaption = useCallback((finalText, live) => {
    if (finalText) setWords(w => w.concat(tokens(finalText)).slice(-14));
    setInterim(live);
  }, []);
  // understand: false para los textos de la app (apertura y cuento de ejemplo): no gastan comprensión
  const tell = useCallback((text, understand = true) => {
    onCaption(text, ''); onEvents(tokenize(text).filter(isEvent)); directorRef.current.sentence(text, { understand });
  }, [onCaption, onEvents, tokenize]);

  const { listening, supported, status, toggle } = useSpeech({ tokenize, onEvents, onCaption, onFinal });

  // tamaño del lienzo: píxeles reales (nítido en móvil) y, en pantallas estrechas, cámara más cerca (lib/scene viewWidthFor)
  const fit = useCallback(() => {
    const cv = canvasRef.current; if (!cv) return;
    const css = cv.parentElement.clientWidth || W, vw = viewWidthFor(css), dpr = Math.min(window.devicePixelRatio || 1, 2);
    sceneRef.current.setView(css); setViewW(vw);
    const w = Math.round(css * dpr), h = Math.round(css * H / vw * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  }, []);
  useEffect(() => {
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(canvasRef.current.parentElement);
    window.addEventListener('resize', fit);
    return () => { ro?.disconnect(); window.removeEventListener('resize', fit); };
  }, [fit]);

  // bucle de dibujo
  useEffect(() => {
    fit(); // antes de la apertura: lo primero ya se coloca dentro de lo que se ve
    const ctx = canvasRef.current.getContext('2d');
    // enlace /?codigo=…: se guarda el código y se quita de la URL (que no quede en el historial ni al compartir);
    // un ?codigo= vacío no borra el código bueno que ya hubiera
    const ai = aiRef.current, url = new URL(window.location.href), fromUrl = url.searchParams.get('codigo');
    const unsubscribe = ai.subscribe(setCodeStatus);
    if (fromUrl !== null) {
      if (fromUrl.trim()) ai.setCode(fromUrl);
      url.searchParams.delete('codigo');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
    setCodeStatus(ai.codeStatus()); setOwnCode(ai.hasOwnCode());
    // v1.6: con "reducir movimiento" no hay vida en reposo; con la pestaña oculta no se dibuja (ni se anima)
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotion = () => { sceneRef.current.reduced = !!mq?.matches; }; onMotion(); mq?.addEventListener?.('change', onMotion);
    let raf = 0; const loop = now => { sceneRef.current.frame(ctx, now); raf = requestAnimationFrame(loop); };
    const onVis = () => { cancelAnimationFrame(raf); raf = document.hidden ? 0 : requestAnimationFrame(loop); };
    document.addEventListener('visibilitychange', onVis);
    raf = requestAnimationFrame(loop);
    tell(sceneRef.current.viewW < W ? OPENING_MOBILE : OPENING, false);
    return () => { cancelAnimationFrame(raf); unsubscribe(); document.removeEventListener('visibilitychange', onVis); mq?.removeEventListener?.('change', onMotion); };
  }, [tell, fit]);

  // "Hoja nueva": borra la escena pero no los personajes guardados (vuelven si se les nombra)
  const clear = () => { clearTimeout(demoRef.current); directorRef.current.reset(); sceneRef.current.clear(); setWords([]); setInterim(''); };
  const forget = () => { directorRef.current.forget(); setForgotten(true); };
  const demo = () => {
    clear(); let i = 0;
    const step = () => { if (i < STORY.length) { tell(STORY[i++], false); demoRef.current = setTimeout(step, 2800); } };
    step();
  };
  const onCode = e => {
    e.preventDefault(); const i = e.target.elements.codigo;
    aiRef.current.setCode(i.value); i.value = ''; setOwnCode(aiRef.current.hasOwnCode()); // subscribe actualiza el estado
  };
  const onType = e => { e.preventDefault(); const i = e.target.elements.frase; if (i.value.trim()) { tell(i.value); i.value = ''; } };

  return (
    <main className="wrap">
      <header>
        <h1>Your Story<small>Cuenta un cuento en voz alta y se dibuja solo</small></h1>
        <div className="micbar">
          <button id="mic" type="button" className={'mic' + (listening ? ' on' : '')} onClick={toggle} disabled={!supported} aria-pressed={listening}>
            <span className="dot" aria-hidden="true" />
            {listening ? 'Escuchando… (parar)' : 'Empezar a contar'}
          </button>
          <span className="ver" aria-label={'Versión ' + APP_VERSION}>v{APP_VERSION}</span>
        </div>
      </header>

      <div className="sheet"><canvas ref={canvasRef} width={W} height={H} style={{ aspectRatio: `${viewW} / ${H}` }} aria-label="Dibujo del cuento" /></div>

      <div className="caption" aria-live="polite">
        {words.map((t, i) => <span key={i} className={t.kind === 'noun' ? 'k' : (t.kind === 'none' || t.kind === 'art') ? 'w' : 'c'}>{t.raw} </span>)}
        {interim && <span className="live">{interim}</span>}
      </div>
      <div className={'status' + (status.error ? ' err' : '')}>{status.text}</div>

      <div className="controls">
        <button type="button" onClick={demo}>Cuento de ejemplo</button>
        <button type="button" onClick={clear}>Hoja nueva</button>
      </div>

      <details>
        <summary>Palabras que sabe dibujar y trucos</summary>
        <p>{VOCAB_LIST.join(', ')}.</p>
        <p>“Noche” oscurece la hoja y “día” la aclara. Los plurales dibujan varios. “Bosque” planta árboles y “jardín” flores. Un pez o un barco traen el mar.</p>
        <p>Colocar: “un gato <b>sobre</b> la casa”, “una niña <b>junto a</b> un perro”, “un oso <b>dentro de</b> la casa”. Tamaño: “un dragón <b>grande</b>”, “una casita <b>pequeña</b>”.</p>
        <p>Cámara: “miro a la <b>izquierda</b>”, “<b>caminamos hacia</b> el castillo”, “<b>volvemos</b>”.</p>
        <p>Acciones: los personajes se mueven si dices lo que hacen: “el perro <b>saltó</b>”, “el conejo <b>corrió</b> hacia la casa”, “un pájaro <b>voló</b>”, “la princesa <b>bailaba</b>”, “Toby <b>se durmió</b>” (también caminar, nadar, girar, esconderse, reír y llorar).</p>
        <p>{codeStatus === 'ok' ? 'También' : 'Con código,'} entiende el cuento: “un perro que <b>se llamaba Toby</b>” y luego “<b>Toby</b> saltó sobre el coche” es el mismo perro; “un monstruo <b>con tres ojos</b>” se redibuja con tres ojos; “había dinosaurios” dibuja dinosaurios. Los personajes con nombre se recuerdan en este dispositivo, también en otros cuentos.</p>
        <p><button type="button" onClick={forget}>Olvidar personajes</button> {forgotten && 'Listo: ya no recuerda a ningún personaje.'}</p>
        <form onSubmit={onType}><input id="frase" name="frase" placeholder="Sin micrófono: escribe una frase" autoComplete="off" /><button type="submit">Dibujar</button></form>
        {/* El código nunca se enseña. Con el código público (IA abierta a todos) solo queda el campo opcional. */}
        <form onSubmit={onCode} className="code">
          <label htmlFor="codigo">Código de familia (opcional)</label>
          <span className="row"><input id="codigo" name="codigo" placeholder={ownCode ? 'Cambiar código (vacío para quitarlo)' : 'Código de familia'} autoComplete="off" autoCapitalize="none" spellCheck={false} /><button type="submit">Guardar</button></span>
        </form>
        {ownCode && codeStatus === 'ok' && <p>Código guardado en este dispositivo.</p>}
        {ownCode && codeStatus === 'rejected' && <p>El código no vale: revísalo o pide uno nuevo. Mientras, dibuja las palabras de la lista y las que ya aprendió.</p>}
        {codeStatus === 'none' && <p>Sin código, dibuja solo las palabras de la lista.</p>}
        <p><b>Privacidad.</b> El reconocimiento de voz lo hace el navegador: en Chrome y Safari, el audio lo procesa el servicio de voz del fabricante (Google o Apple). A la IA se envía la palabra que hay que dibujar y, al terminar cada frase, esa frase y la anterior (para entender nombres y detalles). No guardamos el audio ni el cuento; los nombres de los personajes se guardan solo en este dispositivo.</p>
      </details>
    </main>
  );
}
