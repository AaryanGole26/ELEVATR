/** Where the resume tools live: their own dev server locally, and part of this site once deployed (scripts/build-live.js). */
const toolsUrl = process.env.NEXT_PUBLIC_CLIENT_SIDE_FRONTEND_URL || (process.env.NODE_ENV === "production" ? "/tools" : "http://localhost:8080");

export function getClientSideFrontendRoute(route: string) {
  return `${toolsUrl.replace(/\/$/, "")}/#${route.startsWith("/") ? route : `/${route}`}`;
}
