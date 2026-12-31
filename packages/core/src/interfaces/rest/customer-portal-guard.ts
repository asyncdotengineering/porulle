import type { MiddlewareHandler } from "hono";
import {
  AUTHENTICATION_REQUIRED_MESSAGE,
  isUnauthenticatedActor,
} from "../../auth/permissions.js";
import type { Actor } from "../../auth/types.js";
import { markRoutePermissionGuard } from "./utils.js";

export function customerPortalSessionGuard(): MiddlewareHandler {
  return markRoutePermissionGuard(async (c, next) => {
    const actor = c.get("actor") as Actor | null;
    if (isUnauthenticatedActor(actor)) {
      return c.json(
        { error: { code: "UNAUTHORIZED", message: AUTHENTICATION_REQUIRED_MESSAGE } },
        401,
      );
    }
    if (actor?.type !== "user" || !actor.userId) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: "The customer portal requires a signed-in user, not an API key.",
          },
        },
        403,
      );
    }
    await next();
  });
}
