import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { connectToTestRedis, get, getStatuses, newClient, sleep, startServer } from "./helpers.js";

const FIVE_THEN_LIMITED = [200, 200, 200, 200, 200, 429];

describe("rate limiter", () => {
    const servers = [];
    let redis;
    let direct;
    let proxied;
    let secondProxied;
    let fastRefill;

    // Requests without a trusted proxy all come from this computer, so they share one bucket.
    const resetLocalClient = () => redis.del([
        "rate-limit:127.0.0.1", "rate-limit:::ffff:127.0.0.1", "rate-limit:::1"
    ]);

    before(async () => {
        redis = await connectToTestRedis();

        // A very slow refill keeps the results the same however long the requests take.
        const slowRefill = { RATE_LIMIT_CAPACITY: "5", RATE_LIMIT_REFILL_RATE: "0.01" };
        const start = async (settings) => {
            const server = await startServer(settings);
            servers.push(server);
            return server;
        };

        [direct, proxied, secondProxied, fastRefill] = await Promise.all([
            start(slowRefill),
            start({ ...slowRefill, TRUST_PROXY: "1" }),
            start({ ...slowRefill, TRUST_PROXY: "1" }),
            start({ RATE_LIMIT_CAPACITY: "2", RATE_LIMIT_REFILL_RATE: "1", TRUST_PROXY: "1" })
        ]);
    });

    after(async () => {
        await Promise.all(servers.map((server) => server.stop()));
        if (redis?.isOpen) {
            await resetLocalClient();
            await redis.close();
        }
    });

    test("allows requests up to the capacity, then responds with 429 and Retry-After", async () => {
        const client = newClient();

        for (let i = 0; i < 5; i++) {
            const allowed = await get(proxied, client);
            assert.equal(allowed.status, 200);
            assert.deepEqual(allowed.body, { message: "Request allowed" });
        }

        const limited = await get(proxied, client);
        assert.equal(limited.status, 429);
        assert.deepEqual(limited.body, { message: "Too many requests" });
        // One token takes 100 seconds at 0.01 per second, minus the time the test has taken.
        const retryAfter = Number(limited.headers["retry-after"]);
        assert.ok(retryAfter > 50 && retryAfter <= 100, `Retry-After was ${retryAfter}`);
    });

    test("allows another request once a token has refilled", async () => {
        const client = newClient();
        assert.deepEqual(await getStatuses(fastRefill, 3, () => client), [200, 200, 429]);

        await sleep(1100);
        assert.deepEqual(await getStatuses(fastRefill, 2, () => client), [200, 429]);
    });

    test("allows exactly the capacity when requests arrive at the same time", async () => {
        const client = newClient();
        const responses = await Promise.all(Array.from({ length: 50 }, () => get(proxied, client)));

        assert.equal(responses.filter(({ status }) => status === 200).length, 5);
        assert.equal(responses.filter(({ status }) => status === 429).length, 45);
    });

    test("shares the limit between servers", async () => {
        const client = newClient();
        assert.deepEqual(await getStatuses(proxied, 3, () => client), [200, 200, 200]);
        assert.deepEqual(await getStatuses(secondProxied, 3, () => client), [200, 200, 429]);
    });

    test("gives each client its own limit", async () => {
        const client = newClient();
        assert.deepEqual(await getStatuses(proxied, 6, () => client), FIVE_THEN_LIMITED);
        assert.equal((await get(proxied, newClient())).status, 200);
    });

    test("can't be avoided by changing ?user= or X-User-ID", async () => {
        await resetLocalClient();
        const statuses = await getStatuses(direct, 6, (i) => ({
            path: `/api/test?user=user${i}`,
            headers: { "X-User-ID": `user${i}` }
        }));
        assert.deepEqual(statuses, FIVE_THEN_LIMITED);
    });

    test("ignores X-Forwarded-For when TRUST_PROXY is empty", async () => {
        await resetLocalClient();
        assert.deepEqual(await getStatuses(direct, 6, newClient), FIVE_THEN_LIMITED);
    });

    test("ignores addresses added by the client before the trusted proxy's", async () => {
        const realAddress = newClient().headers["X-Forwarded-For"];
        const statuses = await getStatuses(proxied, 6, (i) => ({
            headers: { "X-Forwarded-For": `192.0.2.${i}, ${realAddress}` }
        }));
        assert.deepEqual(statuses, FIVE_THEN_LIMITED);
    });
});
