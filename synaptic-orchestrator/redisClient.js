// /synaptic-orchestrator/redisClient.js
import Redis from 'ioredis';

const redisOptions = {
  maxRetriesPerRequest: null,
};

const publisher = new Redis(redisOptions);
const subscriber = publisher.duplicate();

publisher.on('connect', () => {
  console.log('[REDIS-PUB L2] Terhubung ke Redis Server (Publisher).');
});
publisher.on('error', (err) => {
  console.error('[REDIS-PUB L2] Error Koneksi Redis (Publisher):', err.message);
});

subscriber.on('connect', () => {
  console.log('[REDIS-SUB L2] Terhubung ke Redis Server (Subscriber).');
});
subscriber.on('error', (err) => {
  console.error('[REDIS-SUB L2] Error Koneksi Redis (Subscriber):', err.message);
});

export { publisher, subscriber };