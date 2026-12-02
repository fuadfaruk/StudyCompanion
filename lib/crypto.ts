import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type EncryptedValue = {
  ciphertext: string;
  iv: string;
  tag: string;
};

function dataDir(): string {
  return process.env.STUDYCOMPANION_DATA_DIR
    ? path.resolve(process.env.STUDYCOMPANION_DATA_DIR)
    : path.join(process.cwd(), "data");
}

let cachedKey: Buffer | null = null;

export function getSecretKey(): Buffer {
  if (cachedKey) return cachedKey;

  const appSecret = process.env.APP_SECRET;
  if (appSecret && appSecret.trim().length > 0) {
    cachedKey = crypto.scryptSync(appSecret, "studycompanion:v1", 32);
    return cachedKey;
  }

  const dir = dataDir();
  const keyPath = path.join(dir, "secret.key");
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, "utf8").trim();
    const key = Buffer.from(raw, "base64");
    if (key.length !== 32) {
      throw new Error(
        `Refusing to use ${keyPath}: expected a 32-byte base64 key. Delete the file to regenerate (this invalidates saved provider keys).`,
      );
    }
    cachedKey = key;
    return key;
  }

  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString("base64"), { mode: 0o600 });
  console.warn(
    `[StudyCompanion] APP_SECRET is not set. Generated ${keyPath}. Deleting this file invalidates saved provider keys.`,
  );
  cachedKey = key;
  return key;
}

export function encryptSecret(plaintext: string): EncryptedValue {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getSecretKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptSecret(value: EncryptedValue): string {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getSecretKey(),
    Buffer.from(value.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(value.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(value.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function randomId(prefix = ""): string {
  return `${prefix}${crypto.randomUUID().replaceAll("-", "")}`;
}
