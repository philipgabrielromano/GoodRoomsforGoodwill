import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
// The logo upload route receives the image as a base64 string in a JSON body.
// (The Replit deployment edge WAF blocks raw multipart/binary uploads with a 403
// before they reach the app, so the image is base64-encoded into JSON instead.)
// A base64-encoded 2MB image is ~2.7MB, so this one route needs a larger body
// limit; every other route keeps the default (~100kb) to limit pre-auth parsing.
app.use((req, res, next) => {
  if (req.method === "POST" && req.path === "/api/admin/branding/logo") {
    express.json({ limit: "6mb" })(req, res, next);
  } else {
    express.json()(req, res, next);
  }
});
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

export default app;
