export const dceTopics = [
  'deadline', 'visit', 'qualifications', 'references', 'turnover', 'team',
  'exclusivity', 'format', 'scoring', 'submission',
] as const;
export type DceTopic = typeof dceTopics[number];
export type DceFinding = { topic: DceTopic; document: string; documentId: string; page: number | null; excerpt: string };
export interface DceReview {
  analyzedAt: string;
  findings: DceFinding[];
  unread: string[];
  partial: string[];
  unverified: number;
}
