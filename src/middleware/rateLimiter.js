import RateLimiter from "../services/rateLimiter.service.js";

const limiter = new RateLimiter({
    capacity: Number(process.env.RATE_LIMIT_CAPACITY || 5),
    refillRate: Number(process.env.RATE_LIMIT_REFILL_RATE || 0.5)
});

export default async function rateLimiter(req, res, next) {
    // Only use the IP address: query parameters and headers can be set to anything by the client.
    const result = await limiter.allowRequest(req.ip || "unknown");

    if (!result.allowed) {
        res.set("Retry-After", String(result.retryAfter));
        return res.status(429).json({ message: "Too many requests" });
    }

    next();
}