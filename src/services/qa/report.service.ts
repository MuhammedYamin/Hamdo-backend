import { prisma } from '../../lib/prisma.js';
import { QaError, RATE_WINDOW_MS } from './errors.js';

// ─────────────────────────────────────────────
// reportContent
//
// Handles three target types: question, answer, private message (the
// last is a no-op placeholder for Phase A2). Prevents self-reports,
// deduplicates within 24h, and verifies the private-message reporter
// is one of the two participants.
// ─────────────────────────────────────────────

export interface ReportContentInput {
  reporterId: string;
  targetType: 'PUBLIC_QUESTION' | 'PUBLIC_ANSWER' | 'PRIVATE_MESSAGE';
  targetId: string;
  reason: 'SPAM' | 'ABUSE' | 'OFF_TOPIC' | 'PII' | 'OTHER';
  notes?: string | undefined;
}

export const reportContent = async (input: ReportContentInput): Promise<void> => {
  if (input.targetType === 'PUBLIC_QUESTION') {
    const q = await prisma.publicQuestion.findUnique({
      where: { id: input.targetId },
      select: { askerId: true },
    });
    if (!q) throw new QaError('QUESTION_NOT_FOUND', 'Question not found');
    if (q.askerId === input.reporterId) {
      throw new QaError('CANNOT_REPORT_OWN_CONTENT', 'You cannot report your own content');
    }
  } else if (input.targetType === 'PUBLIC_ANSWER') {
    const a = await prisma.publicAnswer.findUnique({
      where: { id: input.targetId },
      select: { scholarId: true },
    });
    if (!a) throw new QaError('QUESTION_NOT_FOUND', 'Answer not found');
    if (a.scholarId === input.reporterId) {
      throw new QaError('CANNOT_REPORT_OWN_CONTENT', 'You cannot report your own content');
    }
  } else {
    const m = await prisma.privateMessage.findUnique({
      where: { id: input.targetId },
      include: { thread: { select: { askerId: true, scholarId: true } } },
    });
    if (!m) throw new QaError('QUESTION_NOT_FOUND', 'Message not found');
    if (m.senderId === input.reporterId) {
      throw new QaError('CANNOT_REPORT_OWN_CONTENT', 'You cannot report your own content');
    }
    const isParty =
      m.thread.askerId === input.reporterId ||
      m.thread.scholarId === input.reporterId;
    if (!isParty) throw new QaError('QUESTION_NOT_FOUND', 'Message not found');
  }

  // Dedupe: same reporter + same target within 24h → no-op.
  const recent = await prisma.report.findFirst({
    where: {
      reportedById: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      createdAt: { gte: new Date(Date.now() - RATE_WINDOW_MS) },
    },
  });
  if (recent) return;

  await prisma.report.create({
    data: {
      reportedById: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      notes: input.notes ?? null,
    },
  });
};
