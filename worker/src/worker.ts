/**
 * Cloudflare entry point (wrangler.toml `main`). It must export ONLY the default handler: the Workers runtime treats
 * every named export of the entry module as an entrypoint and refuses to start on a constant
 * ("Incorrect type for map entry 'MAX_TRANSCRIPT_CHARS'"). Everything else lives in index.ts.
 */
import { makeHandler } from './index'

export default makeHandler()
