import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { connectToTestRedis, get, getStatuses, newClient, sleep, startRedisProxy, startServer } from "./helpers.js";

describe("Redis outages", () => {
    let proxy;
    let server;

    before(async () => {
        await (await connectToTestRedis()).close();
        proxy = await startRedisProxy();
        server = await startServer({
            REDIS_URL: proxy.url,
            RATE_LIMIT_CAPACITY: "5",
            RATE_LIMIT_REFILL_RATE: "0.01",
            TRUST_PROXY: "1"
        });
    });

    after(async () => {
        await server?.stop();
        proxy?.close();
    });

    async function assertUnavailable() {
        const response = await get(server, newClient());
        assert.equal(response.status, 503);
        assert.deepEqual(response.body, { message: "Service temporarily unavailable" });
        return response;
    }

    async function assertRecovers() {
        const deadline = Date.now() + 10000;
        while ((await get(server, newClient())).status !== 200) {
            assert.ok(Date.now() < deadline, "The server did not recover within 10 seconds");
            await sleep(100);
        }

        const client = newClient();
        assert.deepEqual(await getStatuses(server, 6, () => client), [200, 200, 200, 200, 200, 429]);
    }

    test("responds with 503 while Redis is down, then recovers without a restart", async () => {
        await proxy.cut();
        const { ms } = await assertUnavailable();
        assert.ok(ms < 900, `The response took ${Math.round(ms)} ms instead of failing immediately`);

        await proxy.restore();
        await assertRecovers();
    });

    test("responds with 503 after about 1 second while Redis is frozen, then recovers", async () => {
        proxy.freeze();
        const { ms } = await assertUnavailable();
        assert.ok(ms > 900 && ms < 3000, `The response took ${Math.round(ms)} ms`);

        proxy.unfreeze();
        await assertRecovers();
    });

    test("keeps running if the connection drops after a request has timed out", async () => {
        proxy.freeze();
        await assertUnavailable();
        await proxy.cut();
        await sleep(200);
        assert.equal(server.exitCode, null);

        await proxy.restore();
        await assertRecovers();
    });
});
