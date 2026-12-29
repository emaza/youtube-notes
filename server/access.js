// Quién puede usar la app. Cloudflare Access pide el inicio de sesión antes de llegar aquí y firma cada petición;
// esta comprobación es la segunda barrera. Si falta algo por configurar, no entra nadie.
import { createRemoteJWKSet, jwtVerify } from 'jose';

// En el propio ordenador no hay Access. Cloudflare nunca entrega a un Worker publicado una petición con estos nombres.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

let accessKeys;

export function isLocal(request) {
  return LOCAL_HOSTS.has(new URL(request.url).hostname);
}

export async function hasValidSession(request, env) {
  if (isLocal(request)) return true;

  const { ACCESS_TEAM_URL: teamUrl, ACCESS_AUD: audience } = env;
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!teamUrl || !audience || !token) return false;

  accessKeys ??= createRemoteJWKSet(new URL('/cdn-cgi/access/certs', teamUrl));
  try {
    await jwtVerify(token, accessKeys, { issuer: teamUrl, audience });
    return true;
  } catch {
    return false;
  }
}
