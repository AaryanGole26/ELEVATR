/** Hosts such as Vercel refuse request bodies over 4.5 MB, so uploads stay safely below that. */
export const MAX_RESUME_BYTES = 4 * 1024 * 1024;
export const MAX_RESUME_LABEL = "4 MB";
