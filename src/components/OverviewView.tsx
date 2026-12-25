import { ArrowRight, CheckCircle2, FileText, Mic, Trash2, Video, MessageSquare } from "lucide-react";
import {
  AppTab,
  InterviewSessionRecord,
  ProjectDoc,
  QAItem,
  ResumeProfile,
  WORKSPACE_HERO_IMAGE,
} from "../types";
import { formatDuration, formatRelativeDate } from "../utils/fileHelpers";

interface OverviewViewProps {
  docs: ProjectDoc[];
  qaItems: QAItem[];
  resume: ResumeProfile | null;
  sessions: InterviewSessionRecord[];
  onNavigate: (tab: AppTab) => void;
  onOpenAssistant: () => void;
  onDeleteSession: (sessionId: string) => void;
}

export function OverviewView({
  docs,
  qaItems,
  resume,
  sessions,
  onNavigate,
  onOpenAssistant,
  onDeleteSession,
}: OverviewViewProps) {
  const readySteps = [
    {
      number: "01",
      title: "Project Documents & Q&A",
      description:
        docs.length > 0
          ? `${docs.length} document${docs.length === 1 ? "" : "s"} indexed with ${qaItems.length} practice Q&A items.`
          : "Upload specs, architecture briefs, or PDFs to generate grounded interview Q&A.",
      actionLabel: docs.length > 0 ? "Open Q&A Studio" : "Upload Document",
      completed: docs.length > 0,
      onClick: () => onNavigate("projects"),
      icon: FileText,
    },
    {
      number: "02",
      title: "Resume Profile",
      description: resume
        ? `${resume.candidateName} · ${resume.skills.length} skills extracted and ready for questioning.`
        : "Upload your resume so the interviewer tailors questions to your experience and projects.",
      actionLabel: resume ? "Review Resume" : "Upload Resume",
      completed: Boolean(resume),
      onClick: () => onNavigate("resume"),
      icon: CheckCircle2,
    },
    {
      number: "03",
      title: "Video Interview Agent",
      description:
        sessions.length > 0
          ? `${sessions.length} completed session${sessions.length === 1 ? "" : "s"} saved with debrief notes.`
          : "Join a live camera-and-voice interview grounded in your resume and project brief.",
      actionLabel: "Start Video Interview",
      completed: sessions.length > 0,
      onClick: () => onNavigate("interview"),
      icon: Video,
    },
  ];

  const completedCount = readySteps.filter((s) => s.completed).length;

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-10 space-y-10">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-2">
            <span>Workspace</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{completedCount}/3 Ready</span>
          </div>
          <h1 className="text-3xl sm:text-[2.6rem] font-bold tracking-tight leading-[1.1] text-slate-900 text-balance">
            Turn project docs and resumes into confident interviews.
          </h1>
          <p className="text-[15px] leading-relaxed text-slate-600 max-w-xl">
            Upload technical specs to practice grounded Q&amp;A, extract your resume profile,
            and step into a real-time video interview with live feedback and an AI coach by your side.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              onClick={() => onNavigate("interview")}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Video className="w-4 h-4" />
              <span>Start Video Interview</span>
            </button>
            <button
              onClick={() => onNavigate(docs.length === 0 ? "projects" : resume ? "projects" : "resume")}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{docs.length === 0 ? "Upload Project Doc" : "Explore Project Q&A"}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="lg:col-span-6 relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 min-h-[260px]">
          <img
            src={WORKSPACE_HERO_IMAGE}
            alt="Minimalist sunlit workspace with laptop and project specification brief"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/65 via-slate-950/10 to-transparent" />
          <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between text-white">
            <div>
              <p className="text-xs text-slate-200">Active Preparation</p>
              <p className="text-base font-semibold font-display mt-0.5">
                {resume ? resume.candidateName : "No resume uploaded yet"}
              </p>
            </div>
            <div className="text-right text-xs text-slate-200 font-mono tabular-nums">
              <span>{docs.length} docs</span>
              <span className="mx-1.5">·</span>
              <span>{qaItems.length} Q&amp;A</span>
            </div>
          </div>
        </div>
      </section>

      {/* 3-Step Workflow Strip */}
      <section className="border-t border-slate-200 pt-8">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold text-slate-900">Preparation Workflow</h2>
          <button
            onClick={onOpenAssistant}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquare className="w-4 h-4" />
            <span>Ask AI Assistant</span>
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {readySteps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.number}
                className="flex flex-col justify-between bg-white border border-slate-200 rounded-xl p-6 transition-colors hover:border-slate-300"
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {step.number}. {step.completed ? "Ready" : "Pending"}
                    </span>
                    <Icon
                      className={`w-4 h-4 ${step.completed ? "text-emerald-700" : "text-slate-400"}`}
                    />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mb-2">
                    {step.title}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {step.description}
                  </p>
                </div>
                <button
                  onClick={step.onClick}
                  className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:text-blue-800 w-fit cursor-pointer"
                >
                  <span>{step.actionLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Metrics & Recent Sessions */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 border-t border-slate-200 pt-8">
        <div className="lg:col-span-5 space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Workspace Snapshot</h2>
          <dl className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl">
            <div className="flex items-center justify-between px-5 py-3.5">
              <dt className="text-sm text-slate-600">Indexed Project Docs</dt>
              <dd className="text-sm font-mono tabular-nums font-medium text-slate-900">
                {docs.length}
              </dd>
            </div>
            <div className="flex items-center justify-between px-5 py-3.5">
              <dt className="text-sm text-slate-600">Generated &amp; Custom Q&amp;A</dt>
              <dd className="text-sm font-mono tabular-nums font-medium text-slate-900">
                {qaItems.length}
              </dd>
            </div>
            <div className="flex items-center justify-between px-5 py-3.5">
              <dt className="text-sm text-slate-600">Extracted Resume Skills</dt>
              <dd className="text-sm font-mono tabular-nums font-medium text-slate-900">
                {resume ? resume.skills.length : 0}
              </dd>
            </div>
            <div className="flex items-center justify-between px-5 py-3.5">
              <dt className="text-sm text-slate-600">Practice Interviews</dt>
              <dd className="text-sm font-mono tabular-nums font-medium text-slate-900">
                {sessions.length}
              </dd>
            </div>
          </dl>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">Recent Interview Sessions</h2>
            {sessions.length > 0 && (
              <button
                onClick={() => onNavigate("interview")}
                className="text-sm font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
              >
                View All
              </button>
            )}
          </div>

          {sessions.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 flex flex-col items-start justify-center space-y-3">
              <Mic className="w-5 h-5 text-slate-400" />
              <h3 className="text-base font-semibold text-slate-900">
                No mock interviews recorded yet
              </h3>
              <p className="text-sm text-slate-600 max-w-md leading-relaxed">
                Start a live video interview once your resume is uploaded to receive
                transcript notes, strengths, and tailored follow-up suggestions.
              </p>
              <button
                onClick={() => onNavigate("interview")}
                className="mt-1 px-4 py-2 text-sm font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Open Interview Room
              </button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
              {sessions.slice(0, 4).map((session) => (
                <div
                  key={session.id}
                  className="px-5 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {session.targetRole}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                      <span>{session.personaId === "elena" ? "Elena Vance" : "Marcus Reid"}</span>
                      <span aria-hidden="true">·</span>
                      <span>{session.difficulty}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatDuration(session.durationSeconds)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeDate(session.createdAt)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onNavigate("interview")}
                      className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {session.report ? "View Debrief" : "Open Room"}
                    </button>
                    <button
                      onClick={() => onDeleteSession(session.id)}
                      aria-label={`Remove debrief for ${session.targetRole}`}
                      title="Remove debrief"
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
