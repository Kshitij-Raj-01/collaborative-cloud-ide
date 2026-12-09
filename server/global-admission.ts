import { randomUUID } from 'node:crypto';
import IORedis from 'ioredis';

const leaseMs = 15_000;

export function connectionQuota(value: string | undefined, name: string, fallback: number, maximum: number): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) throw new Error(`${name} must be 1–${maximum}.`);
  return parsed;
}

// Redis evaluates each admission against both counters in one operation. Redis
// supplies the clock, so nodes with different system clocks agree on expiry.
const acquireScript = `
local stamp=redis.call('TIME')
local now=tonumber(stamp[1])*1000+math.floor(tonumber(stamp[2])/1000)
local cutoff=now-tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',cutoff)
redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',cutoff)
if redis.call('ZCARD',KEYS[1])>=tonumber(ARGV[3]) then return 0 end
if redis.call('ZCARD',KEYS[2])>=tonumber(ARGV[4]) then return -1 end
redis.call('ZADD',KEYS[1],now,ARGV[1])
redis.call('ZADD',KEYS[2],now,ARGV[1])
redis.call('PEXPIRE',KEYS[1],tonumber(ARGV[2])*2)
redis.call('PEXPIRE',KEYS[2],tonumber(ARGV[2])*2)
return 1`;

const renewScript = `
local stamp=redis.call('TIME')
local now=tonumber(stamp[1])*1000+math.floor(tonumber(stamp[2])/1000)
local cutoff=now-tonumber(ARGV[2])
local global=redis.call('ZSCORE',KEYS[1],ARGV[1])
local account=redis.call('ZSCORE',KEYS[2],ARGV[1])
if not global or not account or tonumber(global)<=cutoff or tonumber(account)<=cutoff then
  redis.call('ZREM',KEYS[1],ARGV[1])
  redis.call('ZREM',KEYS[2],ARGV[1])
  return 0
end
redis.call('ZADD',KEYS[1],now,ARGV[1])
redis.call('ZADD',KEYS[2],now,ARGV[1])
redis.call('PEXPIRE',KEYS[1],tonumber(ARGV[2])*2)
redis.call('PEXPIRE',KEYS[2],tonumber(ARGV[2])*2)
return 1`;

const releaseScript = `redis.call('ZREM',KEYS[1],ARGV[1]); redis.call('ZREM',KEYS[2],ARGV[1]); return 1`;

export type AdmissionResult = { status: 'accepted'; id: string; userId: string } | { status: 'global_limit' | 'account_limit' };

export class GlobalAdmission {
  private readonly redis: IORedis;
  private readonly globalKey: string;
  constructor(host: string, port: number, namespace: string, private readonly globalLimit: number, private readonly accountLimit: number) {
    this.globalKey = `${namespace}:admission:all`;
    this.redis = new IORedis({ host, port, lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 2000, commandTimeout: 2000, retryStrategy: () => 500 });
    this.redis.on('error', () => { /* Admission fails closed in acquire/renew. */ });
  }
  private keys(userId: string): [string, string] { return [this.globalKey, `${this.globalKey}:${userId}`]; }
  async ready() { await this.redis.connect(); await this.redis.ping(); }
  async acquire(userId: string): Promise<AdmissionResult> {
    const id = randomUUID();
    const answer = Number(await this.redis.eval(acquireScript, 2, ...this.keys(userId), id, leaseMs, this.globalLimit, this.accountLimit));
    return answer === 1 ? { status: 'accepted', id, userId } : { status: answer === -1 ? 'account_limit' : 'global_limit' };
  }
  async renew(id: string, userId: string): Promise<boolean> {
    return Number(await this.redis.eval(renewScript, 2, ...this.keys(userId), id, leaseMs)) === 1;
  }
  async release(id: string, userId: string): Promise<void> {
    await this.redis.eval(releaseScript, 2, ...this.keys(userId), id);
  }
  close() { this.redis.disconnect(); }
}
