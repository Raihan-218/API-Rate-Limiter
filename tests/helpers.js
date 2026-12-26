import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { createClient } from "redis";

// Database 15 keeps the tests away from the app's own data in database 0.
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL || "redis://localhost:6379/15";

const serverPath = fileURLToPath(new URL("../src/server.js", import.meta.url));
const START_TIMEOUT_MS = 30000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function connectToTestRedis() {
    const client = createClient({ url: TEST_REDIS_URL, socket: { reconnectStrategy: false } });
    client.on("error", () => {});

    try {
        await client.connect();
    } catch (error) {
        const { host } = new URL(TEST_REDIS_URL);
        throw new Error(
            `These tests need Redis, but connecting to ${host} failed (${error.message || error.code}). ` +
            "Start Redis or set TEST_REDIS_URL."
        );
    }

    return client;
}

async function getFreePort() {
    const server = net.createServer().listen(0);
    await once(server, "listening");
    const { port } = server.address();
    server.close();
    await once(server, "close");
    return port;
}

// Runs src/server.js in its own process. Every setting is passed explicitly so a local .env has no effect.
export async function launchServer(settings = {}) {
    const port = await getFreePort();
    const child = spawn(process.execPath, [serverPath], {
        env: {
            ...process.env,
            PORT: String(port),
            REDIS_URL: TEST_REDIS_URL,
            RATE_LIMIT_CAPACITY: "",
            RATE_LIMIT_REFILL_RATE: "",
            TRUST_PROXY: "",
            ...settings
        }
    });

    const server = { port, output: "", exitCode: null };
    server.exited = new Promise((resolve) => {
        child.on("close", (code) => {
            server.exitCode = code;
            resolve(code);
        });
    });
    server.stop = async () => {
        child.kill();
        await server.exited;
    };
    server.ready = new Promise((resolve) => {
        const onOutput = (data) => {
            server.output += data;
            if (server.output.includes("Server running")) {
                resolve(true);
            }
        };
        child.stdout.on("data", onOutput);
        child.stderr.on("data", onOutput);
    });

    return server;
}

export async function startServer(settings) {
    const server = await launchServer(settings);
    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(resolve, START_TIMEOUT_MS, false);
    });
    const started = await Promise.race([server.ready, server.exited.then(() => false), timeout]);
    clearTimeout(timer);

    if (!started) {
        await server.stop();
        throw new Error(`The server did not start:\n${server.output}`);
    }

    return server;
}

export function get(server, { path = "/api/test", headers = {} } = {}) {
    const startedAt = performance.now();

    return new Promise((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port: server.port, path, headers, agent: false }, (response) => {
            let body = "";
            response.setEncoding("utf8");
            response.on("data", (chunk) => { body += chunk; });
            response.on("end", () => resolve({
                status: response.statusCode,
                headers: response.headers,
                body: JSON.parse(body),
                ms: performance.now() - startedAt
            }));
        });
        request.setTimeout(10000, () => request.destroy(new Error("No response within 10 seconds")));
        request.on("error", reject);
    });
}

export async function getStatuses(server, count, optionsFor = () => ({})) {
    const statuses = [];
    for (let i = 0; i < count; i++) {
        statuses.push((await get(server, optionsFor(i))).status);
    }
    return statuses;
}

// A random address gives each test its own bucket. Needs a server started with TRUST_PROXY=1.
export function newClient() {
    const part = () => Math.floor(Math.random() * 256);
    return { headers: { "X-Forwarded-For": `10.${part()}.${part()}.${part()}` } };
}

// Sits between the server and Redis so tests can cause outages without stopping Redis itself.
export async function startRedisProxy() {
    const target = new URL(TEST_REDIS_URL);
    const sockets = new Set();
    let frozen = false;
    let held = [];

    const forward = (from, to) => from.on("data", (data) => {
        if (frozen) {
            held.push(() => to.write(data));
        } else {
            to.write(data);
        }
    });

    const proxy = net.createServer((client) => {
        const redis = net.connect(Number(target.port || 6379), target.hostname);
        forward(client, redis);
        forward(redis, client);
        for (const [socket, other] of [[client, redis], [redis, client]]) {
            sockets.add(socket);
            socket.on("error", () => {});
            socket.on("close", () => {
                sockets.delete(socket);
                other.destroy();
            });
        }
    });

    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const { port } = proxy.address();

    const url = new URL(TEST_REDIS_URL);
    url.hostname = "127.0.0.1";
    url.port = String(port);

    return {
        url: url.href,
        freeze() {
            frozen = true;
        },
        unfreeze() {
            frozen = false;
            held.forEach((send) => send());
            held = [];
        },
        async cut() {
            const closed = once(proxy, "close");
            proxy.close();
            sockets.forEach((socket) => socket.destroy());
            await closed;
            frozen = false;
            held = [];
        },
        async restore() {
            proxy.listen(port, "127.0.0.1");
            await once(proxy, "listening");
        },
        close() {
            proxy.close();
            sockets.forEach((socket) => socket.destroy());
        }
    };
}
