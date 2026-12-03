import type { IRouter } from 'express';

export interface HealthChecks {
  /** May be async (Postgres). A throw counts as "down". */
  database: () => boolean | Promise<boolean>;
}

/**
 * GET /health: 200 when the process and database are fine, 503 otherwise.
 * Unauthenticated by design (for load balancers and uptime checks), so it reports
 * nothing beyond up/down.
 */
export function registerHealthRoute(router: IRouter, checks: HealthChecks): void {
  router.get('/health', (_req, res) => {
    void (async () => {
      let up: boolean;
      try {
        up = await checks.database();
      } catch {
        up = false;
      }
      const database = up ? 'ok' : 'error';
      res
        .status(up ? 200 : 503)
        .set('Cache-Control', 'no-store')
        .json({
          status: up ? 'ok' : 'error',
          checks: { database },
          uptimeSeconds: Math.round(process.uptime()),
        });
    })();
  });
}
