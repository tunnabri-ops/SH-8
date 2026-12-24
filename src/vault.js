'use strict';

// Passphrase-encrypted export of the whole store, so servers and snippets
// can move between machines as one file. AES-256-GCM with a scrypt-derived
// key; the file carries its own salt and IV, never the passphrase.

const crypto = require('node:crypto');

const FORMAT = 'sh8-vault-1';

function derive(passphrase, salt) {
  return crypto.scryptSync(String(passphrase), salt, 32, { N: 16384, r: 8, p: 1 });
}

function encrypt(data, passphrase) {
  if (!passphrase) throw new Error('a passphrase is required');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derive(passphrase, salt), iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
  ]);
  return JSON.stringify({
    format: FORMAT,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: body.toString('base64'),
  }, null, 2) + '\n';
}

function decrypt(text, passphrase) {
  if (!passphrase) throw new Error('a passphrase is required');
  let box;
  try { box = JSON.parse(text); } catch { throw new Error('not a vault file (invalid JSON)'); }
  if (box.format !== FORMAT) throw new Error(`not a vault file (format ${box.format || 'missing'})`);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    derive(passphrase, Buffer.from(box.salt, 'base64')),
    Buffer.from(box.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  try {
    const plain = Buffer.concat([
      decipher.update(Buffer.from(box.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(plain.toString('utf8'));
  } catch {
    throw new Error('cannot open vault: wrong passphrase or damaged file');
  }
}

module.exports = { encrypt, decrypt, FORMAT };
