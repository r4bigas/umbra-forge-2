// Network for the Exilado tools. Requests go through the engine host (api.http_get), which only allows
// poe.ninja, www.pathofexile.com and web.poecdn.com over https and sends a generic User-Agent.
import { engine } from '../engine.js';

export async function httpGet(url) {
  if (!engine) throw new Error('Sem acesso à internet neste modo: abra o app Umbra Forge 2 para buscar dados online.');
  return engine.call('http_get', { url }); // { status, body }
}

export async function json(url) {
  const r = await httpGet(url);
  if (r.status !== 200) throw new Error(`Resposta ${r.status} de ${new URL(url).host}`);
  return JSON.parse(r.body);
}
