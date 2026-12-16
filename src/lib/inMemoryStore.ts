import { Exam, StudentSubmission } from "@/types/exam";
import { DEFAULT_APP_CONFIG, GlobalAppConfig, SubscriptionPlanId } from "@/lib/appConfig";

export interface MemoryUserRow {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: "teacher" | "admin";
  department: string;
  plan?: SubscriptionPlanId;
  dailyPagesUsed?: number;
  dailyResetDate?: string;
  monthlyPagesUsed?: number;
  monthlyResetMonth?: string;
  customPageLimit?: number | null;
  autoRenew?: boolean;
  subscriptionStatus?: string;
  subscriptionRenewsAt?: string | null;
}

export interface MemorySubscriptionRequest {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  requestedPlan: SubscriptionPlanId;
  amountUsd: number;
  amountPkr: number;
  paymentMethod: string;
  receivingAccountId: string;
  receivingProvider: string;
  receivingAccountNumber: string;
  autoRenewRequested: boolean;
  transactionId: string;
  senderAccount: string;
  receiptUrl: string;
  organizationName: string;
  notes: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export interface MemoryTrainingSample {
  id: string;
  sourceSubmissionId: string;
  questionId: string;
  questionType: string;
  questionPrompt: string;
  referenceAnswer: string;
  sanitizedStudentAnswer: string;
  rubricKeywords: string[];
  awardedMarks: number;
  maxMarks: number;
  normalizedScore: number;
  teacherVerified: boolean;
  trainedInModel: boolean;
  createdAt: string;
}

export interface InMemoryRelationalState {
  users: MemoryUserRow[];
  exams: Exam[];
  examOwners: Record<string, string>;
  submissions: StudentSubmission[];
  appConfig: GlobalAppConfig;
  subscriptionRequests: MemorySubscriptionRequest[];
  trainingSamples: MemoryTrainingSample[];
}

const globalForMem = globalThis as unknown as {
  __examVisionMemoryState?: InMemoryRelationalState;
};

export function getInMemoryStore(): InMemoryRelationalState {
  if (!globalForMem.__examVisionMemoryState) {
    globalForMem.__examVisionMemoryState = {
      users: [],
      exams: [],
      examOwners: {},
      submissions: [],
      appConfig: JSON.parse(JSON.stringify(DEFAULT_APP_CONFIG)),
      subscriptionRequests: [],
      trainingSamples: [],
    };
  }
  return globalForMem.__examVisionMemoryState;
}
