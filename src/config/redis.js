import { createClient } from "redis";

const MAX_RECONNECT_DELAY_MS = 2000;

let hasConnected = false;

const redisClient = createClient({
    url: process.env.REDIS_URL || "redis://localhost:6379",
    // While disconnected, reject commands immediately instead of holding requests open.
    disableOfflineQueue: true,
    socket: {
        reconnectStrategy: (retries) => {
            // Fail fast at startup; only retry once a connection has been established.
            if (!hasConnected) {
                return false;
            }

            const jitter = Math.floor(Math.random() * 100);
            return Math.min(2 ** retries * 50, MAX_RECONNECT_DELAY_MS) + jitter;
        }
    }
});

redisClient.on("ready", () => {
    console.log(hasConnected ? "Redis reconnected" : "Redis connected");
    hasConnected = true;
});

redisClient.on("error", (error) => {
    console.error("Redis client error:", error.message || error.code || String(error));
});

export default redisClient;
