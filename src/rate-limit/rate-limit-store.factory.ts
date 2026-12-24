import { FallbackRateLimitStore } from './fallback-rate-limit.store';
import type { RateLimitConfig } from './rate-limit.config';
import { MemoryRateLimitStore } from './rate-limit.store';
import type { RateLimitStore } from './rate-limit.store';
import { RedisRateLimitStore } from './redis-rate-limit.store';

/** Does not fail when Redis is unreachable, so that an outage cannot keep instances from starting. */
export async function createRateLimitStore({
  redisUrl,
}: Pick<RateLimitConfig, 'redisUrl'>): Promise<RateLimitStore> {
  if (!redisUrl) {
    return new MemoryRateLimitStore();
  }
  const redis = new RedisRateLimitStore(redisUrl);
  await redis.connect();
  return new FallbackRateLimitStore(redis);
}
