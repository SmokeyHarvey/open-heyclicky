import { main } from "./cli";

// The entry the launcher runs (bin/heyclicky.js imports the built copy).
main().then((code) => {
  if (code) process.exitCode = code;
});
