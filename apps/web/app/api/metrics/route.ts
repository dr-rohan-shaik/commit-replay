import { NextResponse } from "next/server";
import client from 'prom-client';

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Initialize Prometheus metrics for the web app
const httpRequestsTotal = new client.Counter({
  name: 'cr_http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['method', 'path', 'status'],
});

const httpRequestDuration = new client.Histogram({
  name: 'cr_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  buckets: [0.01, 0.05, 0.1, 0.5, 1, 3, 5],
  labelNames: ['method', 'path'],
});

client.collectDefaultMetrics();

export async function GET() {
  // Increment request counter
  httpRequestsTotal.inc({ method: 'GET', path: '/api/metrics', status: '200' });

  const metrics = await client.register.metrics();
  return new NextResponse(metrics, {
    status: 200,
    headers: {
      'Content-Type': client.register.contentType,
      'Cache-Control': 'no-store',
    },
  });
}