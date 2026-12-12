// Worker: /api/* pasa por handleApi; todo lo demás son los assets estáticos del export de Next.
import { handleApi } from './api.js';
import Anthropic from '@anthropic-ai/sdk';
import { mockGenerateFigure, createFigureGenerator, createWorkersAIGenerator } from './figure-ai.js';
import { mockUnderstand, createUnderstander, createWorkersAIUnderstander } from './understand-ai.js';

// Generador de Claude: uno por isolate, creado al generar la primera figura (no antes), así ni las pruebas
// ni MOCK_AI ni las peticiones rechazadas tocan el SDK. Si la llamada falla, generate da null (502),
// y si algo lanzara aquí, handleApi también lo trata como fallo de generación. Sonnet 5.5 por defecto (CLAUDE_MODEL
// lo cambia). Tiempo máximo 25 s (en ms) y sin reintentos: el navegador espera 20 s y, si se cansa, handleApi deja la
// generación en ctx.waitUntil para que la figura (ya pagada) se guarde en KV; más allá de 25 s no seguimos pagando.
// Un solo cliente de Anthropic por isolate, compartido por figura y comprensión (la comprensión pone su propio
// tiempo máximo por petición, mucho más corto).
let anthropic, claudeGenerate, claudeUnderstand;
const client = env => (anthropic ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 25_000, maxRetries: 0 }));
const generateWithClaude = (env, word, opts) =>
  (claudeGenerate ??= createFigureGenerator({ client: client(env), ...(env.CLAUDE_MODEL ? { model: env.CLAUDE_MODEL } : {}) }))(word, opts);
// Comprensión (fase 1b): Haiku 5.5, rápido y barato; se crea al entender la primera frase.
const understandWithClaude = (env, input) => (claudeUnderstand ??= createUnderstander({ client: client(env) }))(input);

// Workers AI (gratis, binding AI): tarda 12–43 s por figura, a veces más que los 20 s que espera el navegador.
// No pasa nada: handleApi entrega la generación a ctx.waitUntil, que sigue viva ~30 s después de que el
// navegador corte; la figura queda en KV y la siguiente mención es un acierto de caché. Lo que tarde más de
// ~20 + 30 s se cancela (no se guarda; la siguiente mención lo vuelve a intentar y gasta otro hueco del tope diario).
const generateWithWorkersAI = (env, word, opts) =>
  createWorkersAIGenerator({ ai: env.AI, ...(env.AI_MODEL ? { model: env.AI_MODEL } : {}) })(word, opts);

/** Elige el generador: MOCK_AI=1 → simulado; clave de Anthropic → Claude; binding AI → Workers AI; si no, null (502). */
export function pickGenerator(env) {
  if (env.MOCK_AI === '1') return mockGenerateFigure;
  if (env.ANTHROPIC_API_KEY) return (word, opts) => generateWithClaude(env, word, opts);
  if (env.AI) return (word, opts) => generateWithWorkersAI(env, word, opts);
  return async () => null;
}
/** Igual para la comprensión (Workers AI con el mismo gpt-oss-120b, mismo esquema). */
export function pickUnderstander(env) {
  if (env.MOCK_AI === '1') return mockUnderstand;
  if (env.ANTHROPIC_API_KEY) return input => understandWithClaude(env, input);
  if (env.AI) return input => createWorkersAIUnderstander({ ai: env.AI, ...(env.AI_MODEL ? { model: env.AI_MODEL } : {}) })(input);
  return async () => null;
}

async function fetch(request, env, ctx) {
  if (new URL(request.url).pathname.startsWith('/api/')) return handleApi(request, env, { generate: pickGenerator(env), understand: pickUnderstander(env) }, ctx);
  return env.ASSETS.fetch(request);
}

export default { fetch };
