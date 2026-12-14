import bcrypt from "bcryptjs";
import { Exam, StudentSubmission } from "@/types/exam";
import { INITIAL_EXAMS, INITIAL_SUBMISSIONS } from "@/lib/seedData";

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
  submissions: StudentSubmission[];
}

const globalForMem = globalThis as unknown as {
  __examVisionMemoryState?: InMemoryRelationalState;
};

export function getInMemoryStore(): InMemoryRelationalState {
  if (!globalForMem.__examVisionMemoryState) {
    const teacherHash = bcrypt.hashSync("Teacher@2026", 10);
    const adminHash = bcrypt.hashSync("Admin@2026", 10);

    globalForMem.__examVisionMemoryState = {
      users: [
        {
          id: "usr-maya-lin",
          name: "Dr. Maya Lin",
          email: "maya.lin@examvision.edu.pk",
          passwordHash: teacherHash,
          role: "teacher",
          department: "AP & BISE STEM Dept",
        },
        {
          id: "usr-bise-admin",
          name: "Prof. Tariq Mehmood",
          email: "admin@examvision.edu.pk",
          passwordHash: adminHash,
          role: "admin",
          department: "Controller of Examinations",
        },
      ],
      exams: JSON.parse(JSON.stringify(INITIAL_EXAMS)),
      submissions: JSON.parse(JSON.stringify(INITIAL_SUBMISSIONS)),
    };
  }
  return globalForMem.__examVisionMemoryState;
}
