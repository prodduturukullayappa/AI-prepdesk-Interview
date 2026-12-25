import { useEffect, useState } from "react";
import { Download, MessageSquare } from "lucide-react";
import {
  AppTab,
  AssistantMessage,
  InterviewSessionRecord,
  ProjectDoc,
  QAItem,
  ResumeProfile,
} from "./types";
import { loadStorage, saveStorage } from "./utils/fileHelpers";
import { OverviewView } from "./components/OverviewView";
import { ProjectQAView } from "./components/ProjectQAView";
import { ResumeView } from "./components/ResumeView";
import { VideoInterviewView } from "./components/VideoInterviewView";
import { AIAssistantDrawer } from "./components/AIAssistantDrawer";

const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "projects", label: "Project Q&A" },
  { id: "resume", label: "Resume" },
  { id: "interview", label: "Interview" },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("overview");
  const [docs, setDocs] = useState<ProjectDoc[]>(() =>
    loadStorage<ProjectDoc[]>("prepdesk_docs", [])
  );
  const [selectedDocId, setSelectedDocId] = useState<string | null>(() =>
    loadStorage<string | null>("prepdesk_selected_doc", null)
  );
  const [qaItems, setQaItems] = useState<QAItem[]>(() =>
    loadStorage<QAItem[]>("prepdesk_qa", [])
  );
  const [resume, setResume] = useState<ResumeProfile | null>(() =>
    loadStorage<ResumeProfile | null>("prepdesk_resume", null)
  );
  const [sessions, setSessions] = useState<InterviewSessionRecord[]>(() =>
    loadStorage<InterviewSessionRecord[]>("prepdesk_sessions", [])
  );
  const [assistantMessages, setAssistantMessages] = useState<AssistantMessage[]>(() =>
    loadStorage<AssistantMessage[]>("prepdesk_assistant", [])
  );

  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);
  const [interviewDocId, setInterviewDocId] = useState<string | null>(null);

  useEffect(() => saveStorage("prepdesk_docs", docs), [docs]);
  useEffect(() => saveStorage("prepdesk_selected_doc", selectedDocId), [selectedDocId]);
  useEffect(() => saveStorage("prepdesk_qa", qaItems), [qaItems]);
  useEffect(() => saveStorage("prepdesk_resume", resume), [resume]);
  useEffect(() => saveStorage("prepdesk_sessions", sessions), [sessions]);
  useEffect(() => saveStorage("prepdesk_assistant", assistantMessages), [assistantMessages]);

  const handleAddDoc = (doc: ProjectDoc) => {
    setDocs((prev) => [doc, ...prev]);
    setSelectedDocId(doc.id);
  };

  const handleDeleteDoc = (docId: string) => {
    setDocs((prev) => {
      const next = prev.filter((d) => d.id !== docId);
      if (selectedDocId === docId) {
        setSelectedDocId(next[0]?.id || null);
      }
      return next;
    });
    setQaItems((prev) => prev.filter((q) => q.docId !== docId));
  };

  const handleAddQAItems = (items: QAItem[]) => {
    setQaItems((prev) => [...items, ...prev]);
  };

  const handleUpdateQAItem = (updated: QAItem) => {
    setQaItems((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
  };

  const handleDeleteQAItem = (id: string) => {
    setQaItems((prev) => prev.filter((q) => q.id !== id));
  };

  const handleSaveSession = (session: InterviewSessionRecord) => {
    setSessions((prev) => [session, ...prev]);
  };

  const handleDeleteSession = (sessionId: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
  };

  const handleClearSessions = () => {
    setSessions([]);
  };

  const handleOpenInterviewWithDoc = (docId: string) => {
    setInterviewDocId(docId);
    setActiveTab("interview");
  };

  const handleAskAssistant = (prompt: string) => {
    setQueuedPrompt(prompt);
    setIsAssistantOpen(true);
  };

  const latestReport = sessions.find((s) => s.report)?.report || null;

  return (
    <div className="min-h-screen flex flex-col bg-[#f8f9fa] text-slate-900">
      {/* Top Bar Contract: Zone 1 Brand — Zone 2 4 Nav Links — Zone 3 1 Primary Action */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            onClick={() => setActiveTab("overview")}
            className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            PrepDesk
          </button>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? "border-blue-700 text-slate-900"
                      : "border-transparent text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <button
            onClick={() => setIsAssistantOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>AI Assistant</span>
          </button>
        </div>

        {/* Mobile navigation row */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden flex items-center gap-1 px-4 pb-2 overflow-x-auto border-t border-slate-100 pt-2"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? "bg-blue-50 text-blue-800"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeTab === "overview" && (
          <OverviewView
            docs={docs}
            qaItems={qaItems}
            resume={resume}
            sessions={sessions}
            onNavigate={setActiveTab}
            onOpenAssistant={() => setIsAssistantOpen(true)}
            onDeleteSession={handleDeleteSession}
          />
        )}

        {activeTab === "projects" && (
          <ProjectQAView
            docs={docs}
            selectedDocId={selectedDocId}
            qaItems={qaItems}
            onSelectDoc={setSelectedDocId}
            onAddDoc={handleAddDoc}
            onDeleteDoc={handleDeleteDoc}
            onAddQAItems={handleAddQAItems}
            onUpdateQAItem={handleUpdateQAItem}
            onDeleteQAItem={handleDeleteQAItem}
            onOpenInterviewWithDoc={handleOpenInterviewWithDoc}
          />
        )}

        {activeTab === "resume" && (
          <ResumeView
            resume={resume}
            onSaveResume={setResume}
            onClearResume={() => setResume(null)}
            onStartInterview={() => setActiveTab("interview")}
            onAskAssistantAboutResume={handleAskAssistant}
          />
        )}

        {activeTab === "interview" && (
          <VideoInterviewView
            resume={resume}
            docs={docs}
            initialDocId={interviewDocId}
            sessions={sessions}
            onSaveSession={handleSaveSession}
            onDeleteSession={handleDeleteSession}
            onClearSessions={handleClearSessions}
            onNavigateToResume={() => setActiveTab("resume")}
          />
        )}
      </main>

      {/* Minimalist Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1360px] mx-auto px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>PrepDesk · Project Q&amp;A &amp; Video Interview Studio</span>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <a
              href="/api/download/java-rag-zip"
              download="prepdesk-java-rag-edition.zip"
              className="inline-flex items-center gap-1.5 font-medium text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Java RAG Edition (.zip)</span>
            </a>
            <a
              href="/api/download/project-zip"
              download="prepdesk-full-project.zip"
              className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-slate-900 hover:underline whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Full Project (.zip)</span>
            </a>
          </div>
        </div>
      </footer>

      {/* Global Contextual AI Assistant Drawer */}
      <AIAssistantDrawer
        isOpen={isAssistantOpen}
        onClose={() => setIsAssistantOpen(false)}
        activeTab={activeTab}
        resume={resume}
        docs={docs}
        latestReport={latestReport}
        messages={assistantMessages}
        onMessagesChange={setAssistantMessages}
        queuedPrompt={queuedPrompt}
        onClearQueuedPrompt={() => setQueuedPrompt(null)}
      />
    </div>
  );
}
