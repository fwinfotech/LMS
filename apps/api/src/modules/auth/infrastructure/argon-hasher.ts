import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

import type { PasswordHasher } from '../domain/ports';

/** argon2id password hashing (Art. V). Never store or log plaintext. */
@Injectable()
export class ArgonHasher implements PasswordHasher {
  hash(plain: string): Promise<string> {
    return hash(plain);
  }

  async verify(hashed: string, plain: string): Promise<boolean> {
    try {
      return await verify(hashed, plain);
    } catch {
      return false;
    }
  }
}
