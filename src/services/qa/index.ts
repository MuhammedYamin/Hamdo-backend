// Re-exports for callers (controllers, tests). Keeps import paths simple.
export { QaError } from './errors.js';

export type {
  ScholarPublicShape,
  PublicAnswerShape,
  PublicQuestionSummary,
  PublicQuestionDetail,
  ScholarQueueItem,
  MyQuestionItem,
  Pagination,
  Paginated,
} from './shared.js';

export {
  createPublicQuestion,
  closePublicQuestion,
  deletePublicQuestion,
  getPublicQuestionById,
  listMyPublicQuestions,
  type CreatePublicQuestionInput,
  type ClosePublicQuestionInput,
  type DeletePublicQuestionInput,
  type ListMyPublicQuestionsInput,
} from './questions.service.js';

export {
  listPublicFeed,
  searchPublicQuestions,
  type ListPublicFeedInput,
  type SearchPublicQuestionsInput,
} from './discover.service.js';

export {
  claimPublicQuestion,
  heartbeatClaim,
  submitPublicAnswer,
  listScholarQueue,
  type ClaimPublicQuestionInput,
  type HeartbeatClaimInput,
  type HeartbeatClaimResult,
  type SubmitPublicAnswerInput,
  type ListScholarQueueInput,
} from './answers.service.js';

export {
  reportContent,
  type ReportContentInput,
} from './report.service.js';
