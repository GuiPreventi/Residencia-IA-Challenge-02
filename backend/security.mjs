import { randomBytes, scrypt, scryptSync, timingSafeEqual, createCipheriv, createDecipheriv, createHmac, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { runtimeDir } from './config.mjs';

const derive = promisify(scrypt);
let hexKey = process.env.NIKSEN_MASTER_KEY;
if (!hexKey) {
  const keyFile = path.join(runtimeDir, 'key.hex');
  try { hexKey = fs.readFileSync(keyFile, 'utf8').trim(); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    hexKey = randomBytes(32).toString('hex');
    try { fs.writeFileSync(keyFile, hexKey, { flag: 'wx', mode: 0o600 }); }
    catch (conflict) { if (conflict.code !== 'EEXIST') throw conflict; hexKey = fs.readFileSync(keyFile, 'utf8').trim(); }
  }
}
if (!/^[a-f0-9]{64}$/i.test(hexKey)) throw new Error('NIKSEN_MASTER_KEY deve conter 32 bytes em hexadecimal.');
const master = Buffer.from(hexKey, 'hex');
const encryptionKey = createHmac('sha256', master).update('niksen-encryption-v1').digest();
const indexKey = createHmac('sha256', master).update('niksen-login-index-v1').digest();
export const normalizeEmail = value => String(value || '').trim().toLowerCase();
export const loginIndex = email => createHmac('sha256', indexKey).update(normalizeEmail(email)).digest('hex');
export const digestToken = token => createHash('sha256').update(token).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export const randomPassword = () => randomBytes(18).toString('base64url');
export const randomPublicId = () => `NKS-${randomBytes(16).toString('hex').toUpperCase()}`;
export function encrypt(value) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce);
  const body = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return ['enc1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join(':');
}
export function decrypt(value) {
  const [version, nonce, tag, body] = value.split(':');
  if (version !== 'enc1') throw new Error('Formato de criptografia desconhecido.');
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(nonce, 'base64url'));
  cipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([cipher.update(Buffer.from(body, 'base64url')), cipher.final()]).toString('utf8');
}
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  return `scrypt1:${salt}:${hash.toString('hex')}`;
}
export function migrateLegacyPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  return `scrypt1:${salt}:${hash.toString('hex')}`;
}
export async function verifyPassword(password, stored) {
  const [version, salt, hash] = stored.split(':');
  if (version !== 'scrypt1' || !/^[a-f0-9]{128}$/.test(hash || '')) return false;
  const actual = await derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}
