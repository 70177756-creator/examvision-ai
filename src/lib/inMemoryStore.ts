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
}

export interface MemorySubscriptionRequest {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  requestedPlan: SubscriptionPlanId;
  organizationName: string;
  notes: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export interface InMemoryRelationalState {
  users: MemoryUserRow[];
  exams: Exam[];
  examOwners: Record<string, string>;
  submissions: StudentSubmission[];
  appConfig: GlobalAppConfig;
  subscriptionRequests: MemorySubscriptionRequest[];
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
    };
  }
  return globalForMem.__examVisionMemoryState;
}
