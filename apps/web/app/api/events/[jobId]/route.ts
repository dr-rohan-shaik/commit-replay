// GET /api/events/[jobId] — Server-Sent Events stream of indexing progress.
//
// Protocol: first a `snapshot` event (current DB state, in case the client
// connected late), then live `index.progress` / `index.complete` /
// `index.failed` events relayed from the worker's Redis pub/sub channel.
// The stream ends after a terminal event, on client disconnect, or after a
// 15-minute lifetime cap.

import { prisma } from '@commit-replay/database';
import { QueueKeys, type IndexEvent } from '@commit-replay/shared';
import { redisSubscriber } from '@/lib/redis';
import { getCurrentUser, requireRepoAccess } from '@/lib/session';

export const dynamic = 'force-dynamic';

const MAX_STREAM_MS = 15 * 60 * 1000;

export async function GET(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;

  // Authenticate user
  const user = await getCurrentUser(request.headers);
  if (!user) {
    return new Response('unauthorized', { status: 401 });
  }

  const job = await prisma.indexingJob.findUnique({
    where: { id: jobId },
    select: { id: true, repositoryId: true, status: true, progress: true, checkpoint: true, totalCommits: true, error: true },
  });
  if (!job) return new Response('not found', { status: 404 });

  // Verify user has access to the repository this job belongs to
  if (job.repositoryId) {
    try {
      await requireRepoAccess(job.repositoryId, user);
    } catch {
      return new Response('forbidden', { status: 403 });
    }
  }

  const encoder = new TextEncoder();
  const sub = redisSubscriber();
  await sub.subscribe(QueueKeys.events);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(lifetime);
        try {
          controller.close();
        } catch {
          // already closed
        }
        sub.disconnect();
      };

      const send = (event: string, data: unknown) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      const lifetime = setTimeout(close, MAX_STREAM_MS);
      request.signal.addEventListener('abort', close);
      sub.on('error', close);

      send('snapshot', {
        jobId: job.id,
        repositoryId: job.repositoryId,
        status: job.status,
        progress: job.progress,
        checkpoint: job.checkpoint,
        totalCommits: job.totalCommits,
        error: job.error,
      });
      if (job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') {
        close();
        return;
      }

      sub.on('message', (_channel: string, raw: string) => {
        let event: IndexEvent;
        try {
          event = JSON.parse(raw) as IndexEvent;
        } catch {
          return;
        }
        if (event.jobId !== jobId) return;

        if (event.type === 'index.progress') {
          send('progress', event);
        } else {
          send(event.type === 'index.complete' ? 'complete' : 'failed', event);
          close();
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
