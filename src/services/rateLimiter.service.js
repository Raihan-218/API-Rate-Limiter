import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import redisClient from "../config/redis.js";

const scriptPath = fileURLToPath(new URL("../scripts/tokenBucket.lua", import.meta.url));
const tokenBucketScript = await readFile(scriptPath, "utf8");

const REDIS_TIMEOUT_MS = 1000;

// Stops waiting after the time limit. Redis may still run the command later.
function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Redis did not respond within ${ms} ms`)), ms);
    });

    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export default class RateLimiter {
    constructor({ capacity, refillRate }) {
        this.capacity = capacity;
        this.refillRate = refillRate;
    }

    async allowRequest(clientId) {
        const command = redisClient.eval(tokenBucketScript, {
            keys: [`rate-limit:${clientId}`],
            arguments: [String(this.capacity), String(this.refillRate), "1"]
        });
        const result = await withTimeout(command, REDIS_TIMEOUT_MS);

        return {
            allowed: result[0] === 1,
            retryAfter: Number(result[2])
        };
    }
}