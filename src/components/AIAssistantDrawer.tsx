import React, { useEffect, useRef, useState } from "react";
import { Loader2, Send, Trash2, X } from "lucide-react";
import {
  AppTab,
  AssistantMessage,
  InterviewReport,
  ProjectDoc,
  ResumeProfile,
} from "../types";
import { makeId } from "../utils/fileHelpers";
import { SafeMarkdown } from "./SafeMarkdown";

interface AIAssistantDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: AppTab;
  resume: ResumeProfile | null;
  docs: ProjectDoc[];
  latestReport: InterviewReport | null;
  messages: AssistantMessage[];
  onMessagesChange: (next: AssistantMessage[]) => void;
  queuedPrompt?: string | null;
  onClearQueuedPrompt: () => void;
}

const QUICK_PROMPTS = [
  "Summarize my strongest talking points from my resume",
  "Turn my project doc into a 60-second pitch",
  "Give me 3 tough system design follow-ups",
  "How should I frame trade-offs clearly in interviews?",
];

export function AIAssistantDrawer({
  isOpen,
  onClose,
  activeTab,
  resume,
  docs,
  latestReport,
  messages,
  onMessagesChange,
  queuedPrompt,
  onClearQueuedPrompt,
}: AIAssistantDrawerProps) {
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isOpen]);

  const sendMessage = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || isStreaming) return;
    setError(null);
    setInput("");

    const userMsg: AssistantMessage = {
      id: makeId("msg"),
      role: "user",
      text: trimmed,
      createdAt: new Date().toISOString(),
    };
    const assistantMsgId = makeId("msg");
    const placeholderMsg: AssistantMessage = {
      id: assistantMsgId,
      role: "assistant",
      text: "",
      createdAt: new Date().toISOString(),
    };

    const conversationSoFar = [...messages, userMsg];
    onMessagesChange([...conversationSoFar, placeholderMsg]);
    setIsStreaming(true);

    try {
      const resumeSummary = resume
        ? `${resume.candidateName} (${resume.headline})\n${resume.summary}\nSkills: ${resume.skills.join(", ")}\n${resume.rawText}`
        : "";
      const projectDocsSummary = docs
        .map((d) => `### ${d.title}\n${d.summary}\n${d.rawText.slice(0, 8000)}`)
        .join("\n\n");
      const latestReportSummary = latestReport
        ? `${latestReport.targetRole}: ${latestReport.overallSummary}\nStrengths: ${latestReport.strengths.join("; ")}\nImprove: ${latestReport.improvements.join("; ")}`
        : "";

      const response = await fetch("/api/assistant/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: conversationSoFar.map((m) => ({ role: m.role, text: m.text })),
          resumeSummary,
          projectDocsSummary,
          latestReportSummary,
          activeTab,
        }),
      });

      if (!response.ok || !response.body) {
        throw new Error("Assistant request failed.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;
          const payload = JSON.parse(payloadStr) as {
            delta?: string;
            done?: boolean;
            error?: string;
          };
          if (payload.error) {
            throw new Error(payload.error);
          }
          if (payload.delta) {
            accumulated += payload.delta;
            onMessagesChange([
              ...conversationSoFar,
              {
                ...placeholderMsg,
                text: accumulated,
              },
            ]);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not reach assistant.";
      setError(msg);
      onMessagesChange(conversationSoFar);
    } finally {
      setIsStreaming(false);
    }
  };

  useEffect(() => {
    if (isOpen && queuedPrompt) {
      const prompt = queuedPrompt;
      onClearQueuedPrompt();
      void sendMessage(prompt);
    }
  }, [isOpen, queuedPrompt]);

  if (!isOpen) return null;

  const contextParts: string[] = [];
  if (resume) contextParts.push(`Resume: ${resume.candidateName}`);
  if (docs.length > 0) contextParts.push(`${docs.length} project doc${docs.length === 1 ? "" : "s"}`);
  if (latestReport) contextParts.push("Latest debrief");

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <button
        aria-label="Close AI Assistant"
        onClick={onClose}
        className="flex-1 bg-slate-950/25 cursor-default"
      />

      {/* Slide-over Panel */}
      <aside className="w-full max-w-[440px] bg-white border-l border-slate-200 flex flex-col h-full shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">AI Assistant</h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {contextParts.length > 0
                ? contextParts.join(" · ")
                : "Upload a resume or project doc for tailored context"}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 0 && (
              <button
                onClick={() => onMessagesChange([])}
                aria-label="Clear conversation"
                className="p-2 text-slate-400 hover:text-red-700 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onClose}
              aria-label="Close panel"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {messages.length === 0 ? (
            <div className="space-y-5 py-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Your context-aware prep partner
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Ask anything about your uploaded project docs, resume bullets, interview strategy, or debrief feedback.
                </p>
              </div>
              <div className="space-y-2">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    onClick={() => void sendMessage(prompt)}
                    className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={msg.role === "user" ? "flex justify-end" : "flex justify-start"}
              >
                {msg.role === "user" ? (
                  <div className="max-w-[85%] bg-blue-700 text-white text-sm px-4 py-2.5 rounded-xl rounded-br-sm leading-relaxed">
                    {msg.text}
                  </div>
                ) : (
                  <div className="w-full bg-slate-50 border border-slate-200 px-4 py-3 rounded-xl">
                    {msg.text ? (
                      <SafeMarkdown content={msg.text} />
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Thinking...</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
          {error && (
            <div className="px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}
          <div ref={scrollRef} />
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(input);
          }}
          className="p-4 border-t border-slate-200 flex items-end gap-2 bg-white"
        >
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder="Ask about your doc, resume, or interview..."
            className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600 resize-none max-h-28"
          />
          <button
            type="submit"
            disabled={!input.trim() || isStreaming}
            aria-label="Send message to AI Assistant"
            className="p-2.5 text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors shrink-0 cursor-pointer"
          >
            {isStreaming ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </form>
      </aside>
    </div>
  );
}
