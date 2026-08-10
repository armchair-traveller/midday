import type { RuntimeFeature } from "@api/utils/runtime-features";
import {
  isRuntimeFeatureEnabled,
  runtimeFeatureDisabledMessage,
} from "@api/utils/runtime-features";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

export function withRuntimeFeature(feature: RuntimeFeature): MiddlewareHandler {
  return async (_context, next) => {
    if (!isRuntimeFeatureEnabled(feature)) {
      throw new HTTPException(503, {
        message: runtimeFeatureDisabledMessage(feature),
      });
    }

    await next();
  };
}
