export function createRoutes(_deps: unknown) {
  return {
    "/api/health": { GET: () => Response.json({ ok: true }) },
  };
}
