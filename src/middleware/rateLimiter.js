import { capacity, refillRate } from "../config/rateLimit.js";
import RateLimiter from "../services/rateLimiter.service.js";

const limiter = new RateLimiter({ capacity, refillRate });

export default async function rateLimiter(req, res, next) {
    let result;

    try {
        // Only use the IP address: query parameters and headers can be set to anything by the client.
        result = await limiter.allowRequest(req.ip || "unknown");
    } catch (error) {
        // Without Redis the limit can't be checked, so reject the request rather than let it through.
        console.error("Rate limit check failed:", error.message || error.name);
        return res.status(503).json({ message: "Service temporarily unavailable" });
    }

    if (!result.allowed) {
        res.set("Retry-After", String(result.retryAfter));
        return res.status(429).json({ message: "Too many requests" });
    }

    next();
}
