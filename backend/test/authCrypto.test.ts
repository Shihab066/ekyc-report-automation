import assert from "node:assert/strict";
import { generateKeyPairSync, privateDecrypt, constants } from "node:crypto";
import test from "node:test";
import { encryptCredential } from "../src/auth/authCrypto";
import { sessionStore } from "../src/auth/sessionStore";

test("encrypts credentials with RSA-OAEP SHA-256 using base64 PEM configuration", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const publicKeyPem = publicKey.export({ format: "pem", type: "spki" }).toString();
  const encrypted = encryptCredential(
    "temporary-test-value",
    Buffer.from(publicKeyPem).toString("base64"),
  );
  const decrypted = privateDecrypt(
    {
      key: privateKey,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    Buffer.from(encrypted, "base64"),
  );

  assert.equal(decrypted.toString("utf8"), "temporary-test-value");
});

test("rejects an invalid or missing public key instead of sending plaintext", () => {
  assert.throws(
    () => encryptCredential("temporary-test-value", ""),
    /missing DEXTER_AUTH_PUBLIC_KEY/,
  );
  assert.throws(
    () => encryptCredential("temporary-test-value", "not-a-public-key"),
    /must contain a PEM public key/,
  );
});

test("rotates the OTP challenge session when authentication succeeds", () => {
  const challengeSessionId = sessionStore.createChallenge("test-user", "OTP sent");
  const authenticatedSessionId = sessionStore.setAuthenticated(
    challengeSessionId,
    {
      accessToken: "test-access-token",
      user: {
        userId: "test-user",
        username: "test-user",
        name: null,
        userType: null,
        userCategory: null,
        scope: null,
      },
    },
  );

  assert.ok(authenticatedSessionId);
  assert.notEqual(authenticatedSessionId, challengeSessionId);
  assert.equal(sessionStore.getAuth(challengeSessionId), undefined);
  assert.equal(
    sessionStore.getAuth(authenticatedSessionId)?.accessToken,
    "test-access-token",
  );
  sessionStore.delete(authenticatedSessionId);
});
