import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [out] = process.argv.slice(2);
const key = createPrivateKey(process.env.FIXTURE_SIGNING_KEY ?? '');
for (const name of readdirSync(out).filter((each) => /\.(AppImage|zip|deb|exe)$/.test(each))) {
  const signature = sign(null, readFileSync(join(out, name)), key);
  writeFileSync(join(out, `${name}.sig`), `${signature.toString('base64')}\n`);
}
writeFileSync(join(out, 'signing-key.pub'), createPublicKey(key).export({ type: 'spki', format: 'pem' }));
