import { generateKeyPairSync, sign } from 'node:crypto';
import { proofInput, token } from '../apps/api/src/core/security';

export function syntheticCaptureClient() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    key: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    request(path: string, credential: string, body: object, timestamp: number, nonce = token()) {
      const raw = JSON.stringify(body);
      const signature = sign(null, Buffer.from(proofInput(path, credential, raw, timestamp, nonce)), privateKey)
        .toString('base64url');
      return {
        raw, proof: { timestamp, nonce, signature },
        headers: {
          Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json',
          'X-Capture-Time': String(timestamp), 'X-Capture-Nonce': nonce, 'X-Capture-Signature': signature
        }
      };
    }
  };
}
