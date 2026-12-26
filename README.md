# Distributed API Rate Limiter

A simple distributed API rate limiter built with **Node.js, Express, and Redis**.

It limits how many requests each client IP address can make, using a **token bucket**. The buckets are stored in Redis instead of application memory, so several API servers can share the same limits.

## Features

* Token bucket rate limiting: allows short bursts, then a steady rate
* Separate limit for each client IP address
* Atomic updates with a Redis Lua script, so simultaneous requests can't exceed the limit
* Limits shared across multiple server instances
* HTTP `429 Too Many Requests` with a `Retry-After` header
* Automatic reconnection if the Redis connection drops
* Optional support for running behind a proxy or load balancer

## Architecture

Each server checks Redis before handling a request:

```text
                    Client
                       |
                 Load Balancer
                       |
          +------------+------------+
          |            |            |
          v            v            v
      Node.js      Node.js      Node.js
       Server 1     Server 2     Server 3
          |            |            |
          +------------+------------+
                       |
                       v
                     Redis
```

If each server kept its own counters in memory, a client could get a fresh limit from every server. With Redis, they all use the same bucket for a client.

This repository contains the API server and a Docker Compose file for Redis. It does not include a load balancer.

## How It Works

Each IP address has a bucket of tokens:

1. A new bucket starts full, with 5 tokens by default.
2. Each request takes 1 token.
3. Tokens refill continuously, at 0.5 per second by default, up to the bucket's capacity.
4. If less than 1 token is left, the request is rejected with HTTP `429`.

With the default settings, a client can send 5 requests at once, then 1 more every 2 seconds:

```text
Request 1 → 200 OK
Request 2 → 200 OK
Request 3 → 200 OK
Request 4 → 200 OK
Request 5 → 200 OK
Request 6 → 429 Too Many Requests (Retry-After: 2)
```

The refill and the check run together in one Lua script (`src/scripts/tokenBucket.lua`). It uses the Redis server's clock, so differences between the API servers' clocks don't matter. Unused buckets expire once they would have fully refilled.

## Project Structure

```text
API-Rate-Limiter/
├── src/
│   ├── config/
│   │   ├── rateLimit.js             # Reads and checks the rate limit settings
│   │   └── redis.js                 # Redis client and reconnection
│   ├── middleware/
│   │   └── rateLimiter.js           # Express middleware
│   ├── routes/
│   │   └── test.routes.js           # Test endpoint
│   ├── scripts/
│   │   └── tokenBucket.lua          # Token bucket algorithm
│   ├── services/
│   │   └── rateLimiter.service.js   # Runs the Lua script
│   └── server.js                    # Entry point
├── tests/                           # Tests, run with npm test
├── .env.example
├── docker-compose.yml
├── package.json
└── README.md
```

## Getting Started

You need:

* Node.js 18.19 or later
* Redis, either through Docker or installed directly

### 1. Clone and install

```bash
git clone https://github.com/Raihan-218/API-Rate-Limiter.git
cd API-Rate-Limiter
npm install
```

### 2. Create the `.env` file

```bash
cp .env.example .env
```

### 3. Start Redis

With Docker:

```bash
docker compose up -d
```

Or, on Windows with Redis installed in WSL, run this and leave the window open:

```bash
wsl redis-server
```

### 4. Start the server

```bash
npm start
```

The server runs on `http://localhost:3000`. Redis must be running first, otherwise the server exits with an error.

## API

### `GET /api/test`

A sample endpoint protected by the rate limiter.

```bash
curl -i http://localhost:3000/api/test
```

In Windows PowerShell, use `curl.exe` instead of `curl`.

**Allowed:** `200 OK`

```json
{ "message": "Request allowed" }
```

**Limit exceeded:** `429 Too Many Requests`

```json
{ "message": "Too many requests" }
```

A `429` response includes a `Retry-After` header with the number of seconds to wait before trying again.

**Redis unavailable:** `503 Service Unavailable`

```json
{ "message": "Service temporarily unavailable" }
```

The limit can't be checked without Redis, so requests are rejected until it is available again. The same happens if Redis takes longer than 1 second to respond.

To see the limit in action, send 6 requests in a row from a Bash shell:

```bash
for i in 1 2 3 4 5 6; do
  curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/test
done
```

## Configuration

Settings are read from environment variables or the `.env` file:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Port the server listens on |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection URL |
| `RATE_LIMIT_CAPACITY` | `5` | Bucket size: the most requests a client can send at once. Must be 1 or more |
| `RATE_LIMIT_REFILL_RATE` | `0.5` | Tokens added per second. Must be greater than 0 |
| `TRUST_PROXY` | empty | Proxies to trust when finding the client's IP address |

The server won't start if either rate limit setting is invalid.

For example, to allow bursts of 100 requests and an average of 60 requests per minute:

```env
RATE_LIMIT_CAPACITY=100
RATE_LIMIT_REFILL_RATE=1
```

### Running behind a proxy or load balancer

Set `TRUST_PROXY` to the number of proxies in front of the server, such as `1`, or to a comma-separated list of their IP addresses or subnets. Without it, every client appears to have the proxy's IP address and shares one limit.

Leave it empty if clients connect directly. Otherwise they can fake their IP address with an `X-Forwarded-For` header.

## Using the Limiter on Other Routes

Add the middleware to any route:

```javascript
import rateLimiter from "../middleware/rateLimiter.js";

router.get("/api/example", rateLimiter, (req, res) => {
    res.json({ message: "Hello" });
});
```

All routes that use it share one bucket per client.

## Tests

The tests run the real server against Redis, so start Redis first:

```bash
npm test
```

By default they use database 15 of the Redis at `localhost:6379`, which keeps them away from the app's own data in database 0. To use a different Redis, set `TEST_REDIS_URL`:

```bash
TEST_REDIS_URL=redis://localhost:6380 npm test
```

In Windows PowerShell, run `$env:TEST_REDIS_URL = "redis://localhost:6380"` first, then `npm test`.

They cover the limit and refill, simultaneous requests, limits shared between servers, attempts to avoid the limit, invalid settings, and Redis outages. The outage tests cut the connection between the server and Redis, so Redis itself keeps running.

## Limitations

* Clients that share an IP address, such as an office network, share one limit.
* IPv6 addresses are limited individually, so a client with a large IPv6 range can avoid the limit by switching addresses.
* While Redis is unavailable, rate-limited routes reject every request.
* Every route has the same limit.

## Possible Improvements

* `X-RateLimit-*` response headers
* Different limits for each route
* Limits per user or API key, once the API has authentication
* Dockerized application servers and a load balancer
* Metrics and monitoring

## License

This project is licensed under the MIT License.
