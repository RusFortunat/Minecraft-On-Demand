// JSON Web Tokens (RFC 7519) signed with Ed25519 ("EdDSA", RFC 8037). The
// authorization server (auth/) makes them with its private key; anybody with the
// public key can check them, and nobody without the private key can make one.
import { createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

const ALGORITHM = "EdDSA";
const PARTS = 3; // header.payload.signature

/** The kinds of token, in the header's typ. A token of one kind never passes for another. */
export const JwtType = {
  // An access token for a resource server (RFC 9068), e.g. the MCP server
  Access: "at+jwt",
  // The authorization server's own tokens: client IDs, sign-ins, codes, refresh tokens
  Own: "auth+jwt",
} as const;
export type JwtType = (typeof JwtType)[keyof typeof JwtType];

/** A public key as JSON (RFC 7517), as published at /.well-known/jwks.json */
export interface PublicJwk {
  kty: string;
  crv: string;
  x: string;
  /** Its thumbprint (RFC 7638): tokens name the key they were signed with */
  kid: string;
  alg: string;
  use: "sig";
}

/** The public key with this kid, or undefined if there is none */
export type FindKey = (kid: string) => Promise<KeyObject | undefined>;

export type Claims = Record<string, unknown>;

export function signJwt(claims: object, type: JwtType, privateKey: KeyObject, kid: string): string {
  const signed = `${encode({ alg: ALGORITHM, typ: type, kid })}.${encode(claims)}`;
  return `${signed}.${sign(null, Buffer.from(signed), privateKey).toString("base64url")}`;
}

/** The claims of a token of this type, signed by a key that findKey knows; undefined
 *  otherwise. It does not look at exp, iss or aud: the caller checks those. */
export async function verifyJwt(token: string | undefined, type: JwtType, findKey: FindKey): Promise<Claims | undefined> {
  const parts = (token ?? "").split(".");
  if (parts.length !== PARTS) return undefined;
  const [head, body, signature] = parts;
  const header = decode(head);
  if (!header || header.alg !== ALGORITHM || header.typ !== type || typeof header.kid !== "string") return undefined;
  const key = await findKey(header.kid);
  if (!key || !checkSignature(`${head}.${body}`, signature, key)) return undefined;
  return decode(body);
}

/** The public half of a private key, as published */
export function publicJwk(privateKey: KeyObject): PublicJwk {
  const { kty, crv, x } = createPublicKey(privateKey).export({ format: "jwk" }) as { kty: string; crv: string; x: string };
  // RFC 7638: the SHA-256 of the required members, in this order, without spaces
  const kid = createHash("sha256").update(JSON.stringify({ crv, kty, x })).digest("base64url");
  return { kty, crv, x, kid, alg: ALGORITHM, use: "sig" };
}

/** A published public key, ready to check signatures */
export function keyFromJwk(jwk: PublicJwk): KeyObject {
  return createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, format: "jwk" });
}

// --- Helpers -----------------------------------------------------------------

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decode(part: string): Claims | undefined {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString());
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Claims : undefined;
  } catch {
    return undefined;
  }
}

function checkSignature(signed: string, signature: string, key: KeyObject): boolean {
  try {
    return verify(null, Buffer.from(signed), key, Buffer.from(signature, "base64url"));
  } catch {
    return false; // e.g. a key of another type
  }
}
