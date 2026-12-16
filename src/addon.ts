import { config } from "../package.json";
import type { Backend } from "./backend/zotero/createBackend";
import hooks from "./hooks";
import { createZToolkit } from "./utils/ztoolkit";

class Addon {
  public data: {
    alive: boolean;
    config: typeof config;
    // Env type, see build.js
    env: "development" | "production";
    initialized?: boolean;
    ztoolkit: ZToolkit;
    locale?: {
      current: any;
    };
  };
  // Lifecycle hooks
  public hooks: typeof hooks;
  /**
   * The backend, set during startup. The UI uses `addon.api.service` (see
   * docs/backend.md). Also reachable as `Zotero.TagDeclutter.api`.
   */
  public api: Backend | null;

  constructor() {
    this.data = {
      alive: true,
      config,
      env: __env__,
      initialized: false,
      ztoolkit: createZToolkit(),
    };
    this.hooks = hooks;
    this.api = null;
  }
}

export default Addon;
