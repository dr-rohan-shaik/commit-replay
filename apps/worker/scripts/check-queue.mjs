// Inspect the index queue: depths, head payloads, dead-letter entries.
import Redis from 'ioredis';

const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
const jobs = await redis.lrange('cr:queue:index:jobs', 0, -1);
const processing = await redis.lrange('cr:queue:index:processing', 0, -1);
const dead = await redis.lrange('cr:queue:index:dead-letter', 0, -1);
console.log('queue depth:', jobs.length, '| processing:', processing.length, '| dead-letter:', dead.length);
for (const raw of jobs) {
  const p = JSON.parse(raw);
  console.log(' queued:', { jobId: p.jobId, repo: p.repositoryId, attempt: p.attempt });
}
for (const raw of processing) {
  const p = JSON.parse(raw);
  console.log(' processing:', { jobId: p.jobId, repo: p.repositoryId, attempt: p.attempt });
}
for (const raw of dead) {
  const p = JSON.parse(raw);
  console.log(' dead:', { jobId: p.jobId, repo: p.repositoryId, attempt: p.attempt, failedAt: p.failedAt });
}
redis.disconnect();
