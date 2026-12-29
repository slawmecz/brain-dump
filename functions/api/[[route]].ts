import { createApp, type Bindings } from "../../server/app";
import { verifyGoogle } from "../../server/google";

const app = createApp({ verifyGoogle });

// The platform's context lets a request hand on work that must end even if the browser goes
// away first.
export const onRequest: PagesFunction<Bindings> = (context) =>
  app.fetch(context.request, context.env, {
    waitUntil: (work) => context.waitUntil(work),
    passThroughOnException: () => context.passThroughOnException(),
    props: {},
  });
