import { NextRequest, NextResponse } from 'next/server';
import { answerRepositoryQuestion } from '@commit-replay/ai';
import { resolveRepo, isResponse } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/** POST /api/repos/[id]/ai/ask — repository Q&A grounded in full-text search. */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id: repoId } = await context.params;
  const resolved = await resolveRepo(req, repoId);
  if (isResponse(resolved)) return resolved;
  const { repoId: rid, repoName } = resolved;

  const body = (await req.json().catch(() => ({}))) as { question?: string };
  const question = body.question?.trim();
  if (!question) {
    return NextResponse.json({ error: 'question is required' }, { status: 400 });
  }
  if (question.length > 500) {
    return NextResponse.json({ error: 'question is too long (max 500 chars)' }, { status: 400 });
  }

  const result = await answerRepositoryQuestion(rid, repoName, question);

  return NextResponse.json({
    question,
    answer: result.text,
    generatedBy: result.generatedBy,
  });
}
