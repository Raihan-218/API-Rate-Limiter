import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { launchServer } from "./helpers.js";

// Nothing listens on port 1, so these tests don't need Redis.
const NO_REDIS = "redis://127.0.0.1:1";

async function runUntilExit(settings) {
    const server = await launchServer({ REDIS_URL: NO_REDIS, ...settings });
    const timer = setTimeout(server.stop, 30000);
    await server.exited;
    clearTimeout(timer);
    return server;
}

describe("startup", { concurrency: true }, () => {
    const invalidSettings = [
        ["RATE_LIMIT_REFILL_RATE", "0"],
        ["RATE_LIMIT_REFILL_RATE", "-1"],
        ["RATE_LIMIT_REFILL_RATE", "abc"],
        ["RATE_LIMIT_CAPACITY", "0.5"],
        ["RATE_LIMIT_CAPACITY", "Infinity"]
    ];

    for (const [name, value] of invalidSettings) {
        test(`refuses to start with ${name}=${value}`, async () => {
            const server = await runUntilExit({ [name]: value });

            assert.equal(server.exitCode, 1);
            assert.match(server.output, new RegExp(`${name} must be .* but it is "${value}"`));
        });
    }

    test("refuses to start with TRUST_PROXY=true, which would let clients fake their IP", async () => {
        const server = await runUntilExit({ TRUST_PROXY: "true" });

        assert.equal(server.exitCode, 1);
        assert.match(server.output, /invalid IP address: true/);
    });

    test("exits with an error if Redis isn't available", async () => {
        const server = await runUntilExit();

        assert.equal(server.exitCode, 1);
        assert.match(server.output, /Unable to connect to Redis/);
    });
});
