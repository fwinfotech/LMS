import { getPool } from '@novaflow/database';

import { buildApp } from './app';

const port = Number(process.env.PORT ?? 3000);
const app = buildApp({ pool: getPool() });

app
  .listen({ port, host: '0.0.0.0' })
  .then((address) => console.log(`NovaFlow sync-server listening on ${address}`))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
