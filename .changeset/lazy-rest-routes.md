---
"@porulle/core": minor
---

Lazily import and mount each core REST domain router on its first matching request in production (`lazyRoutes`, default `true` when `NODE_ENV === "production"` and `exposeOpenApiSpec` is false), and pre-split guard/route path segments in `findUncoveredRoutes` to reduce cold-isolate `createServer()` CPU and heap overhead without altering route-coverage enforcement or request behavior.
