import { Exam, StudentSubmission } from "@/types/exam";

export interface MemoryUserRow {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: "teacher" | "admin";
  department: string;
}

export interface InMemoryRelationalState {
  users: MemoryUserRow[];
  exams: Exam[];
  examOwners: Record<string, string>;
  submissions: StudentSubmission[];
}

const globalForMem = globalThis as unknown as {
  __examVisionMemoryState?: InMemoryRelationalState;
};

/** Temporary store used only when no database is configured. Starts empty. */
export function getInMemoryStore(): InMemoryRelationalState {
  if (!globalForMem.__examVisionMemoryState) {
    globalForMem.__examVisionMemoryState = {
      users: [],
      exams: [],
      examOwners: {},
      submissions: [],
    };
  }
  return globalForMem.__examVisionMemoryState;
}
