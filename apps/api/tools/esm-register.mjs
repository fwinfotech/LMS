// Registers the extensionless-resolve hook for the ESM build. Use as: node --import ./tools/esm-register.mjs dist/main.js
import { register } from 'node:module';

register('./esm-resolve-hook.mjs', import.meta.url);
