// Types `env` from "cloudflare:workers" in the vitest Workers pool as the Worker's own Env.
type WorkerEnv = import("../src/index.ts").Env;
declare namespace Cloudflare {
  interface Env extends WorkerEnv {}
}
