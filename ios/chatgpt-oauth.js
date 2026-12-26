import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import TcpSocket from 'react-native-tcp-socket';
import QuickCrypto from 'react-native-quick-crypto';

const AUTHORITY = 'https://auth.openai.com/api/accounts/authorize';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
if (!globalThis.crypto?.subtle) globalThis.crypto = QuickCrypto.webcrypto || QuickCrypto;

const base64Url = (value) => value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
const random = async () => {
  const bytes = await Crypto.getRandomBytesAsync(32);
  return base64Url(btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')));
};

export async function getHostId() {
  const saved = await SecureStore.getItemAsync('trdapp-host-id');
  if (saved) return saved;
  const created = `urn:uuid:${Crypto.randomUUID()}`;
  await SecureStore.setItemAsync('trdapp-host-id', created);
  return created;
}

export async function getChatGPTConnection() {
  const raw = await SecureStore.getItemAsync('trdapp-chatgpt-session');
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (!saved.clientId || !saved.accessToken || !saved.scopes?.includes('chatgpt.tokens.use.direct')) return null;
    return saved;
  } catch {
    return null;
  }
}

export async function beginChatGPTSignIn() {
  const hostId = await getHostId();
  const existing = await getChatGPTConnection();
  const state = await random();
  const nonce = await random();
  const verifier = await random();
  const challenge = base64Url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }));
  const server = TcpSocket.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen({ host: '127.0.0.1', port: 0 }, resolve); });
  const port = server.address().port;
  const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
  const clientId = existing?.clientId || 'dynamic_agent_client';
  const query = new URLSearchParams({ client_id: clientId, ext_agent_host_id: hostId, response_type: 'code', redirect_uri: redirectUri, scope: SCOPES, resource: 'https://api.openai.com/v1', state, nonce, code_challenge_method: 'S256', code_challenge: challenge });
  if (!existing) query.set('agent_name_hint', 'TRDapp');
  if (existing?.idToken) query.set('id_token_hint', existing.idToken);
  if (existing?.email) query.set('login_hint', existing.email);
  const callback = new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      server.close();
      if (error) reject(error); else resolve(value);
    };
    server.on('error', (error) => finish(error));
    server.on('connection', (socket) => {
      let request = '';
      socket.on('data', (buffer) => {
        request += buffer.toString();
        if (!request.includes('\r\n\r\n')) return;
        const path = request.split('\r\n')[0]?.split(' ')[1] || '';
        socket.end('HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<html><body>Sign-in complete. You can return to TRDapp.</body></html>');
        try {
          const received = new URL(`http://127.0.0.1${path}`);
          if (received.pathname !== '/auth/callback') return finish(new Error('Unexpected ChatGPT sign-in callback.'));
          if (received.searchParams.get('state') !== state) return finish(new Error('Sign-in state did not match.'));
          if (received.searchParams.get('error')) return finish(new Error(received.searchParams.get('error_description') || 'ChatGPT plan usage was not approved.'));
          finish(null, { code: received.searchParams.get('code'), clientId: received.searchParams.get('client_id') || (existing?.clientId || ''), verifier, redirectUri, nonce });
        } catch { finish(new Error('ChatGPT sign-in callback could not be read.')); }
      });
    });
  });
  WebBrowser.openBrowserAsync(`${AUTHORITY}?${query.toString()}`).catch(() => {});
  return callback;
}

export async function completeChatGPTSignIn(callback) {
  if (!callback.code || !callback.clientId) throw new Error('ChatGPT did not return a complete authorization response.');
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: callback.clientId, code: callback.code, code_verifier: callback.verifier, redirect_uri: callback.redirectUri, resource: 'https://api.openai.com/v1' });
  const response = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  const token = await response.json();
  if (!response.ok || !token.access_token || !token.id_token) throw new Error('ChatGPT did not grant the required plan credentials.');
  const { createRemoteJWKSet, jwtVerify } = await import('jose');
  const jwks = createRemoteJWKSet(new URL('https://auth.openai.com/.well-known/jwks.json'));
  const identity = await jwtVerify(token.id_token, jwks, { issuer: 'https://auth.openai.com', audience: callback.clientId, nonce: callback.nonce });
  const scopes = String(token.scope || '').split(/\s+/);
  if (!scopes.includes('chatgpt.tokens.use.direct')) throw new Error('ChatGPT account connected, but plan usage was not granted.');
  const record = { clientId: callback.clientId, accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: Date.now() + Number(token.expires_in || 0) * 1000, idToken: token.id_token, email: identity.payload.email || '', scopes };
  await SecureStore.setItemAsync('trdapp-chatgpt-session', JSON.stringify(record));
  return { email: record.email, sharing: true };
}
