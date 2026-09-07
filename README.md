# Distributed API Rate Limiter

A simple Redis-backed distributed API rate limiter built with **Node.js, Express, and Redis**.

The project limits the number of API requests a user can make within a fixed time window. Since the request count is stored in Redis instead of application memory, multiple API server instances can share the same rate-limit state.

## Features

* Redis-backed rate limiting
* Per-user request limits
* Fixed-window rate limiting
* Shared state across multiple server instances
* HTTP `429 Too Many Requests` response
* Rate-limit response headers
* Docker-based Redis setup
* Simple Express middleware-style implementation

## Tech Stack

* **Node.js**
* **Express.js**
* **Redis**
* **Docker**
* **JavaScript (ES Modules)**

## Architecture

```text
                    Client
                       |
                       v
                +--------------+
                |   Express    |
                |    Server    |
                +------+-------+
                       |
                       v
                +--------------+
                | Rate Limiter |
                +------+-------+
                       |
                       v
                +--------------+
                |    Redis     |
                +--------------+
```

Because Redis stores the request count, multiple Node.js servers can use the same rate-limit state:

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

## How It Works

The MVP uses a **Fixed Window** rate-limiting algorithm.

For example:

```text
Limit  = 5 requests
Window = 10 seconds
```

For each user, Redis maintains a counter:

```text
rate-limit:raihan → 3
```

When a request arrives:

1. Identify the user using the `X-User-ID` header.
2. Increment the user's Redis counter.
3. If this is the first request, set a TTL of 10 seconds.
4. Allow the request if the counter is within the limit.
5. Otherwise return HTTP `429`.

Example:

```text
Request 1 → 200 OK
Request 2 → 200 OK
Request 3 → 200 OK
Request 4 → 200 OK
Request 5 → 200 OK
Request 6 → 429 Too Many Requests
```

After the 10-second window expires, Redis automatically removes the key and the user gets a fresh window.

## Project Structure

```text
distributed-rate-limiter/
│
├── src/
│   ├── rateLimiter.js
│   └── server.js
│
├── .env
├── docker-compose.yml
├── package.json
└── README.md
```

## Prerequisites

Make sure you have installed:

* Node.js
* npm
* Docker

## Installation

Clone the repository:

```bash
git clone <your-repository-url>
cd distributed-rate-limiter
```

Install dependencies:

```bash
npm install
```

## Start Redis

Start the Redis container:

```bash
docker compose up -d
```

Verify that Redis is running:

```bash
docker ps
```

You should see the `rate-limiter-redis` container running.

## Environment Variables

Create a `.env` file:

```env
PORT=3000
REDIS_URL=redis://localhost:6379
```

## Start the Server

```bash
npm start
```

The server will start on:

```text
http://localhost:3000
```

## API

### Test Endpoint

```http
GET /api/test
```

The user can be identified using:

```http
X-User-ID: raihan
```

Example using cURL:

```bash
curl -H "X-User-ID: raihan" http://localhost:3000/api/test
```

### Successful Response

```json
{
  "success": true,
  "message": "Request allowed"
}
```

### Rate Limit Exceeded

After exceeding the limit:

```json
{
  "success": false,
  "message": "Too many requests"
}
```

HTTP status:

```text
429 Too Many Requests
```

## Rate Limit Headers

The API returns:

```text
X-RateLimit-Limit
X-RateLimit-Remaining
```

Example:

```text
X-RateLimit-Limit: 5
X-RateLimit-Remaining: 2
```

## Configuration

The rate limit can be changed in `server.js`:

```javascript
const LIMIT = 5;
const WINDOW = 10;
```

For example:

```javascript
const LIMIT = 100;
const WINDOW = 60;
```

means:

```text
100 requests / 60 seconds
```

## Why Redis?

An in-memory rate limiter would store counters inside a Node.js process:

```text
Node Server 1
     |
     └── Map
```

This fails when multiple servers are running because every server has its own counter.

Redis provides shared state:

```text
             Redis
               |
       +-------+-------+
       |       |       |
     Node 1  Node 2  Node 3
```

Therefore, requests handled by different servers still use the same rate-limit counter.

## Limitations of the MVP

This project intentionally keeps the implementation simple.

Current limitations:

* Uses a fixed-window algorithm
* No Redis Cluster
* No authentication system
* No persistent analytics
* No monitoring/dashboard
* No advanced per-route configuration
* No atomic Lua-based token bucket
* Basic Redis failure handling

These can be added in future versions.

## Future Improvements

### V2

* Sliding Window algorithm
* Token Bucket algorithm
* Atomic Redis Lua scripts
* Configurable limits per API route
* API-key based rate limiting
* IP-based rate limiting

### V3

* Multiple Node.js instances
* Load balancing
* Dockerized application servers
* Redis high availability
* Redis Cluster
* Prometheus metrics
* Monitoring dashboard
* Load testing

## Learning Goals

This project demonstrates:

* API rate limiting
* Redis
* Distributed state management
* Express middleware
* HTTP status codes
* TTL-based key expiration
* Horizontal scaling concepts
* Basic distributed-system design

## License

This project is open-source and available under the MIT License.
