import crypto from "node:crypto";

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function encryptSensitive(plaintext: string, keyHex: string): string {
  const key = Buffer.from(keyHex.slice(0, 64).padEnd(64, "0"), "hex");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSensitive(ciphertext: string, keyHex: string): string {
  const [ivHex, tagHex, dataHex] = ciphertext.split(":");
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Malformed encrypted payload");
  }
  const key = Buffer.from(keyHex.slice(0, 64).padEnd(64, "0"), "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function verifyRsaSha1Signature(
  payload: string,
  base64Signature: string,
  publicKeyPemOrBase64: string
): boolean {
  if (!publicKeyPemOrBase64 || !base64Signature) return false;
  const pem = publicKeyPemOrBase64.includes("BEGIN PUBLIC KEY")
    ? publicKeyPemOrBase64
    : `-----BEGIN PUBLIC KEY-----\n${publicKeyPemOrBase64}\n-----END PUBLIC KEY-----`;
  try {
    const verifier = crypto.createVerify("RSA-SHA1");
    verifier.update(payload);
    verifier.end();
    return verifier.verify(pem, base64Signature, "base64");
  } catch {
    return false;
  }
}
