export type AppTab = "overview" | "projects" | "resume" | "interview";

export interface ProjectDoc {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  rawText: string;
  summary: string;
  uploadedAt: string;
  wordCount: number;
  base64Data?: string;
}

export interface QAItem {
  id: string;
  docId: string;
  question: string;
  answer: string;
  category: "Architecture" | "Product" | "Technical" | "Behavioral" | "Custom";
  difficulty: "Core" | "Deep Dive" | "Executive";
  citation: string;
  userDraft?: string;
  feedback?: {
    strengths: string[];
    improvements: string[];
    suggestedAnswer: string;
    verdict: string;
  };
  createdAt: string;
}

export interface ExperienceItem {
  role: string;
  company: string;
  period: string;
  highlights: string[];
}

export interface ProjectHighlight {
  name: string;
  description: string;
  impact: string;
}

export interface ResumeProfile {
  id: string;
  fileName: string;
  uploadedAt: string;
  rawText: string;
  candidateName: string;
  headline: string;
  email?: string;
  location?: string;
  summary: string;
  skills: string[];
  experience: ExperienceItem[];
  projects: ProjectHighlight[];
  education: string[];
  interviewFocusAreas: string[];
}

export interface InterviewPersona {
  id: "elena" | "marcus";
  name: string;
  title: string;
  style: string;
  voiceName: "Kore" | "Charon";
  avatarUrl: string;
  focus: string;
}

export interface TranscriptEntry {
  id: string;
  speaker: "interviewer" | "candidate";
  text: string;
  timestamp: string;
}

export interface InterviewReport {
  id: string;
  personaName: string;
  targetRole: string;
  durationSeconds: number;
  createdAt: string;
  overallSummary: string;
  strengths: string[];
  improvements: string[];
  technicalDepthNote: string;
  communicationNote: string;
  questionNotes: Array<{
    question: string;
    assessment: string;
    betterAnswer: string;
  }>;
  nextSteps: string[];
}

export interface InterviewSessionRecord {
  id: string;
  personaId: "elena" | "marcus";
  targetRole: string;
  difficulty: "Standard" | "Senior" | "Principal";
  durationSeconds: number;
  transcript: TranscriptEntry[];
  report?: InterviewReport;
  createdAt: string;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
}

export const INTERVIEW_PERSONAS: InterviewPersona[] = [
  {
    id: "elena",
    name: "Elena Vance",
    title: "Principal Engineering Lead",
    style: "Structured, empathetic, and sharp on system trade-offs",
    voiceName: "Kore",
    avatarUrl: "/src/assets/images/interviewer_elena_1798171392007.jpg",
    focus: "Architecture depth, ownership, and measurable execution",
  },
  {
    id: "marcus",
    name: "Marcus Reid",
    title: "Staff Systems Architect",
    style: "Direct, analytical, and focused on real-world scale",
    voiceName: "Charon",
    avatarUrl: "/src/assets/images/interviewer_marcus_1798171391990.jpg",
    focus: "Failure modes, cross-team alignment, and technical rigor",
  },
];

export const WORKSPACE_HERO_IMAGE =
  "/src/assets/images/workspace_desk_hero_1798171392755.jpg";
