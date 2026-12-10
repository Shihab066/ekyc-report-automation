import { constants, publicEncrypt } from "node:crypto";
import { config } from "../config";

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

function getPublicKey(configuredValue: string): string {
  const configuredKey = configuredValue.trim().replace(/\\n/g, "\n");
  if (!configuredKey) {
    throw new AuthConfigurationError(
      "The server is missing DEXTER_AUTH_PUBLIC_KEY.",
    );
  }

  if (configuredKey.includes("-----BEGIN PUBLIC KEY-----")) {
    return configuredKey;
  }

  const decodedKey = Buffer.from(configuredKey, "base64").toString("utf8");
  if (!decodedKey.includes("-----BEGIN PUBLIC KEY-----")) {
    throw new AuthConfigurationError(
      "DEXTER_AUTH_PUBLIC_KEY must contain a PEM public key.",
    );
  }

  return decodedKey;
}

export function encryptCredential(
  value: string,
  configuredKey = config.dexterAuthPublicKey,
): string {
  return publicEncrypt(
    {
      key: getPublicKey(configuredKey),
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    Buffer.from(value, "utf8"),
  ).toString("base64");
}
