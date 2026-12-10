import { createApp, port } from "./app";

const app = createApp();
const server = app.listen(port, () => {
  console.log(`eKYC report page listening on http://localhost:${port}`);
});

server.on("error", (error) => {
  console.error("Could not start the eKYC report server.", error);
  process.exitCode = 1;
});
