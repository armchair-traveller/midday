import { createApiApp } from "./app";

const app = createApiApp();

export default {
  port: process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 3000,
  fetch: app.fetch,
};
