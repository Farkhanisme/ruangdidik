import { hash, verify } from '@node-rs/argon2';

// Parameter OWASP Argon2id: 19 MiB, t=2, p=1. `algorithm` sengaja tidak diisi:
// nilainya const enum yang tidak bisa diakses dengan verbatimModuleSyntax, dan
// default library ini memang Argon2id. password.test.ts menjaga prefix `$argon2id$`.
const options = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (plain: string): Promise<string> => hash(plain, options);

/** Hash rusak/asing mengembalikan false, bukan error 500. */
export async function verifyPassword(plain: string, digest: string): Promise<boolean> {
  try {
    return await verify(digest, plain, options);
  } catch {
    return false;
  }
}
