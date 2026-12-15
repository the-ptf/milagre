import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export type Caller = { kind: "person" } | { kind: "computer" };

export interface AccessSettings {
  issuer: string;
  audience: string;
  loadClientId: string;
}

export function accessCheck({ issuer, audience, loadClientId }: AccessSettings, keys?: JWTVerifyGetKey) {
  const keySet = keys ?? createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
  return async (request: Request): Promise<Caller | null> => {
    const token = request.headers.get("cf-access-jwt-assertion");
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, keySet, { issuer, audience, algorithms: ["RS256"] });
      if (typeof payload.email === "string" && payload.email) return { kind: "person" };
      return loadClientId && payload.common_name === loadClientId ? { kind: "computer" } : null;
    } catch {
      return null;
    }
  };
}
