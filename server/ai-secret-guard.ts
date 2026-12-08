import { AccessError } from './identity';

const privatePath = /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.pypirc|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|credentials|service-account[^/]*\.json|[^/]+\.(?:pem|p12|pfx|key))$/i;
const credentialPatterns = [
  /-----BEGIN (?:OPENSSH |RSA |EC |DSA )?PRIVATE KEY-----/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/,
];

// This is a high-confidence guard, not a guarantee that all credentials are found.
// Never include matching source or prompt text in an error or log.
export function assertAiSafeInput(prompt: string, files: { path: string; text: string }[]) {
  if (credentialPatterns.some(pattern => pattern.test(prompt))) throw new AccessError('Your AI request appears to contain a credential. Remove it before sending.', 400);
  for (const file of files) {
    if (privatePath.test(file.path.replace(/\\/g, '/'))) throw new AccessError(`AI cannot send ${file.path}: this file type may contain credentials. Choose another file.`, 400);
    if (credentialPatterns.some(pattern => pattern.test(file.text))) throw new AccessError(`AI cannot send ${file.path}: recognizable credential material was found. Remove it or choose another file.`, 400);
  }
}
