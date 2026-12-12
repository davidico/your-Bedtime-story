'use client';
// /semilla: la dueña pide de una en una las palabras de la siembra para que la caché global ya las tenga en el estilo
// nuevo. Usa el mismo código de familia que la app (guardado o ?codigo=), nunca lo muestra, y se puede reanudar.
import { useEffect, useRef, useState } from 'react';
import { createAI } from '@/lib/ai';
import { runSeed, trackedFetch, pauseMessage } from '@/lib/seed-runner';
import { SEED_WORDS } from '@/lib/seed-words';
import { lookupNoun, norm } from '@/lib/vocab';
import { normalizeConcept } from '@/lib/figure-format';
import { drawThumbnail } from '@/lib/scene';
import { APP_VERSION } from '@/lib/version';
// Mientras la IA esté abierta a todos, la app usa este código público (está en FAMILY_CODES del Worker). Vacío = solo con código.
const PUBLIC_CODE = process.env.NEXT_PUBLIC_PUBLIC_CODE ?? 'publico';

const FETCH_TIMEOUT_MS = 60000; // la siembra puede esperar más que el cuento
const isLocal = w => !!lookupNoun(norm(w));
const STOP_MSG = {
  401: 'El código de familia no vale. Abre esta página con el enlace de tu código y vuelve a pulsar Empezar.',
  503: 'El servicio no está disponible ahora mismo. Inténtalo dentro de un rato; lo hecho queda guardado.',
};
const LABEL = { ok: 'nuevo', cached: 'ya estaba', builtin: 'dibujo propio', local: 'de la lista', not_drawable: 'no se dibuja', blocked: 'bloqueado', error: 'falló' };

function safeLocalStorage() {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

function Thumb({ figKey }) {
  const ref = useRef(null);
  useEffect(() => { const c = ref.current; if (c) drawThumbnail(c.getContext('2d'), figKey, { w: c.width, h: c.height }); }, [figKey]);
  return <canvas ref={ref} width={120} height={120} aria-hidden="true" />;
}

export default function SeedPage() {
  const aiRef = useRef(null), fetchRef = useRef(null), stopRef = useRef(false);
  const [codeStatus, setCodeStatus] = useState('none');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, word: '' });
  const [items, setItems] = useState([]);
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(null);
  const [pausedUntil, setPausedUntil] = useState(0); // pausa por 429: el botón espera hasta entonces

  if (!aiRef.current) {
    fetchRef.current = trackedFetch((...a) => fetch(...a));
    aiRef.current = createAI({ fetchImpl: fetchRef.current, storage: safeLocalStorage(), apiBase: process.env.NEXT_PUBLIC_API_BASE || '', defaultCode: PUBLIC_CODE, timeoutMs: FETCH_TIMEOUT_MS });
  }
  const countPending = () => SEED_WORDS.filter(w => !isLocal(w) && !aiRef.current.cached(normalizeConcept(w))).length;

  useEffect(() => {
    // mismo enlace que la app: /semilla/?codigo=… guarda el código y lo quita de la barra de direcciones
    const ai = aiRef.current, url = new URL(window.location.href), fromUrl = url.searchParams.get('codigo');
    const off = ai.subscribe(setCodeStatus);
    if (fromUrl !== null) {
      if (fromUrl.trim()) ai.setCode(fromUrl);
      url.searchParams.delete('codigo');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
    setCodeStatus(ai.codeStatus()); setPending(countPending());
    return off;
  }, []);

  useEffect(() => { // al acabar la pausa, el botón vuelve a estar activo
    if (!pausedUntil) return;
    const t = setTimeout(() => setPausedUntil(0), Math.max(0, pausedUntil - Date.now()) + 500);
    return () => clearTimeout(t);
  }, [pausedUntil]);

  async function start() {
    stopRef.current = false; setRunning(true); setResult(null); setItems([]); setProgress({ done: 0, word: '' });
    const r = await runSeed({
      words: SEED_WORDS, ai: aiRef.current, fetch: fetchRef.current, isLocal, shouldStop: () => stopRef.current,
      onStep: st => {
        setProgress({ done: st.i + 1, word: st.word });
        setItems(list => [...list, st]);
      },
    });
    setResult(r); setRunning(false); setPending(countPending()); setPausedUntil(r.retryAt || 0);
  }

  const total = SEED_WORDS.length, pct = Math.round(100 * progress.done / total);
  const c = result?.counts || {};
  return (
    <main className="wrap seed">
      <header><h1>Sembrar dibujos<small>Pide a la IA, una a una, {total} palabras de cuento en el estilo nuevo</small></h1></header>
      <p>Cada palabra se dibuja una vez y queda guardada para todos los dispositivos: luego, en el cuento, sale al instante.
        Puede tardar un buen rato (unos segundos por palabra). Si se para, vuelve a pulsar <b>Empezar</b>: sigue donde lo dejó.</p>
      {codeStatus === 'none' && <p className="msg err">Falta el código de familia. Abre esta página con tu enlace (el mismo de la app, terminado en <code>/semilla/?codigo=…</code>).</p>}
      {codeStatus === 'rejected' && result?.stopped !== 401 && <p className="msg err">{STOP_MSG[401]}</p>}
      {pending !== null && !running && <p>Quedan <b>{pending}</b> de {total} palabras por sembrar en este dispositivo.</p>}

      <div className="controls">
        {!running
          ? <button type="button" className="big" onClick={start} disabled={codeStatus !== 'ok' || pending === 0 || pausedUntil > 0}>Empezar</button>
          : <button type="button" className="big" onClick={() => { stopRef.current = true; }}>Parar</button>}
      </div>

      {(running || result) && (
        <div className="progress" aria-live="polite">
          <div className="bar"><span style={{ width: pct + '%' }} /></div>
          <span>{progress.done} / {total}{running && progress.word ? ` · ${progress.word}` : ''}</span>
        </div>
      )}

      {result && (
        <div className={'msg' + (result.stopped && result.stopped !== 'user' ? ' err' : '')}>
          {result.stopped === 429 ? <p>{pauseMessage(result.retryAt)}</p> : null}
          {result.stopped === 401 || result.stopped === 503 ? <p>{STOP_MSG[result.stopped]}</p> : null}
          {result.stopped === 'user' ? <p>Parado. Pulsa Empezar para seguir.</p> : null}
          {!result.stopped ? <p><b>¡Terminado!</b></p> : null}
          <p>Nuevas: {c.ok || 0} · Ya estaban: {c.cached || 0} · Dibujos propios: {(c.builtin || 0) + (c.local || 0)} · No se dibujan: {(c.not_drawable || 0) + (c.blocked || 0)} · Fallaron: {c.error || 0}</p>
          {result.failed.length > 0 && <p>Fallaron (se reintentan al volver a pulsar Empezar): {result.failed.join(', ')}.</p>}
        </div>
      )}

      <ul className="thumbs">
        {items.map(st => (
          <li key={st.i} className={'s-' + st.state}>
            {st.key ? <Thumb figKey={st.key} /> : <div className="empty" />}
            <span>{st.word}</span><small>{LABEL[st.state] || st.state}</small>
          </li>
        ))}
      </ul>
      <p className="ver">Your Story v{APP_VERSION}</p>
    </main>
  );
}
