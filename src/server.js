import "dotenv/config";
import express from "express";
import redisClient from "./config/redis.js";
import testRoutes from "./routes/test.routes.js";

const app = express();
const port = Number(process.env.PORT || 3000);
const trustProxy = process.env.TRUST_PROXY;

// Behind a proxy, req.ip is the proxy's address unless Express is told which proxies to trust.
if (trustProxy) {
    app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
}

app.use(testRoutes);

redisClient.connect()
    .then(() => {
        app.listen(port, () => {
            console.log(`Server running on port ${port}`);
        });
    })
    .catch((error) => {
        console.error("Unable to connect to Redis:", error.message);
        process.exitCode = 1;
    });