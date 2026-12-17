import { handleApiRequest } from '../../worker/index';
import type { Env } from '../../worker/types';

/** Catch-all Cloudflare Pages Function routing all /api/* requests to the shared API handler. */
export const onRequest: PagesFunction<Env> = (context) => {
  return handleApiRequest(context.request, context.env, context);
};
