import { createApp, type Bindings } from "../../server/app";
import { verifyGoogle } from "../../server/google";

const app = createApp({ verifyGoogle });

export const onRequest: PagesFunction<Bindings> = (context) =>
  app.fetch(context.request, context.env);
