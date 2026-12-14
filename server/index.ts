import { createApiServer } from './http.ts';

const server = createApiServer();
server.listen(4318, '127.0.0.1', () => console.log('STANDBY API http://127.0.0.1:4318 — configured demo signers (local or testnet only)'));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
