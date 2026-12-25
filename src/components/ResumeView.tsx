import React, { useRef, useState } from "react";
import {
  FileCheck2,
  Loader2,
  Trash2,
  Upload,
  Video,
  MessageSquare,
} from "lucide-react";
import { ResumeProfile } from "../types";
import {
  formatRelativeDate,
  makeId,
  MAX_UPLOAD_BYTES,
  parseApiJson,
  readUploadedFile,
} from "../utils/fileHelpers";

interface ResumeViewProps {
  resume: ResumeProfile | null;
  onSaveResume: (resume: ResumeProfile) => void;
  onClearResume: () => void;
  onStartInterview: () => void;
  onAskAssistantAboutResume: (prompt: string) => void;
}

export function ResumeView({
  resume,
  onSaveResume,
  onClearResume,
  onStartInterview,
  onAskAssistantAboutResume,
}: ResumeViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [isDragging, setIsDragging] = useState(false);

  const parseResume = async (payload: {
    fileName: string;
    mimeType: string;
    rawText?: string;
    base64Data?: string;
  }) => {
    setIsParsing(true);
    setError(null);
    try {
      const response = await fetch("/api/resume/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await parseApiJson<any>(response);

      const profile: ResumeProfile = {
        id: makeId("res"),
        fileName: data.fileName || payload.fileName,
        uploadedAt: new Date().toISOString(),
        rawText: data.rawText || payload.rawText || "",
        candidateName: data.candidateName || "Candidate",
        headline: data.headline || "",
        email: data.email || "",
        location: data.location || "",
        summary: data.summary || "",
        skills: Array.isArray(data.skills) ? data.skills : [],
        experience: Array.isArray(data.experience) ? data.experience : [],
        projects: Array.isArray(data.projects) ? data.projects : [],
        education: Array.isArray(data.education) ? data.education : [],
        interviewFocusAreas: Array.isArray(data.interviewFocusAreas)
          ? data.interviewFocusAreas
          : [],
      };
      onSaveResume(profile);
      setPasteMode(false);
      setPasteText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to process resume.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleFile = async (file: File) => {
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("Resume file is too large. Please upload a file under 15 MB.");
      return;
    }
    try {
      const result = await readUploadedFile(file);
      await parseResume(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read file.");
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    void handleFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const handlePasteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    void parseResume({
      fileName: "pasted-resume.txt",
      mimeType: "text/plain",
      rawText: pasteText.trim(),
    });
  };

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Resume Profile
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Upload your resume in Word (.doc/.docx), PDF, RTF, image, or text format to personalize the video interview agent.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".doc,.docx,.rtf,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp"
            onChange={handleInputChange}
            className="hidden"
          />
          <button
            onClick={() => setPasteMode((prev) => !prev)}
            className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {pasteMode ? "Close Editor" : "Paste Resume"}
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isParsing}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isParsing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>{resume ? "Replace Resume" : "Upload Resume"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            onClick={() => setError(null)}
            className="text-xs font-medium underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {pasteMode && (
        <form
          onSubmit={handlePasteSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">Paste Resume Content</h2>
          <textarea
            rows={10}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Paste your full resume text here..."
            className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600 resize-y"
          />
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={isParsing || !pasteText.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {isParsing && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isParsing ? "Parsing..." : "Parse Resume"}</span>
            </button>
          </div>
        </form>
      )}

      {!resume && !pasteMode ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`bg-white border-2 border-dashed rounded-xl p-14 text-center transition-colors ${
            isDragging ? "border-blue-600 bg-blue-50/40" : "border-slate-300"
          }`}
        >
          {isParsing ? (
            <div className="space-y-3">
              <Loader2 className="w-8 h-8 text-blue-700 animate-spin mx-auto" />
              <p className="text-base font-semibold text-slate-900">
                Extracting your experience and interview focus areas...
              </p>
              <p className="text-sm text-slate-500">This usually takes a few seconds.</p>
            </div>
          ) : (
            <div className="space-y-4 max-w-md mx-auto">
              <Upload className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-slate-900">
                  Drop your resume here
                </h2>
                <p className="text-sm text-slate-600">
                  Supports Word (.doc/.docx), PDF, RTF, TXT, Markdown, or clear resume images (PNG/JPEG).
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  Choose File
                </button>
                <button
                  onClick={() => setPasteMode(true)}
                  className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  Paste Text Instead
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {resume && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Main Profile Column */}
          <div className="lg:col-span-8 space-y-6">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-500 flex items-center gap-1.5">
                    <FileCheck2 className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{resume.fileName}</span>
                    <span aria-hidden="true">·</span>
                    <span>Uploaded {formatRelativeDate(resume.uploadedAt)}</span>
                  </p>
                  <h2 className="text-2xl font-bold text-slate-900 mt-1">
                    {resume.candidateName}
                  </h2>
                  {(resume.headline || resume.location || resume.email) && (
                    <p className="text-sm text-slate-600 mt-0.5 flex flex-wrap items-center gap-2">
                      {resume.headline && <span>{resume.headline}</span>}
                      {resume.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{resume.location}</span>
                        </>
                      )}
                    </p>
                  )}
                </div>
                <button
                  onClick={onClearResume}
                  aria-label="Remove resume"
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-red-700 transition-colors cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>

              {resume.summary && (
                <p className="text-sm text-slate-700 leading-relaxed pt-2 border-t border-slate-100">
                  {resume.summary}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  onClick={onStartInterview}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Video className="w-4 h-4" />
                  <span>Start Video Resume Interview</span>
                </button>
                <button
                  onClick={() =>
                    onAskAssistantAboutResume(
                      "Review my resume and suggest 3 concrete improvements to strengthen impact and metrics."
                    )
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>Critique with AI Assistant</span>
                </button>
              </div>
            </section>

            {/* Experience */}
            {resume.experience.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <h3 className="text-base font-semibold text-slate-900">Experience</h3>
                <div className="divide-y divide-slate-100">
                  {resume.experience.map((exp, idx) => (
                    <div key={idx} className={idx === 0 ? "pb-5" : "py-5 last:pb-0"}>
                      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                        <h4 className="text-[15px] font-semibold text-slate-900">
                          {exp.role} · <span className="font-medium text-slate-700">{exp.company}</span>
                        </h4>
                        <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                          {exp.period}
                        </span>
                      </div>
                      {exp.highlights.length > 0 && (
                        <ul className="mt-2 ml-4 list-disc space-y-1 text-sm text-slate-600">
                          {exp.highlights.map((h, i) => (
                            <li key={i} className="leading-relaxed">
                              {h}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Projects */}
            {resume.projects.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h3 className="text-base font-semibold text-slate-900">Key Projects</h3>
                <div className="divide-y divide-slate-100">
                  {resume.projects.map((proj, idx) => (
                    <div key={idx} className={idx === 0 ? "pb-4" : "py-4 last:pb-0"}>
                      <h4 className="text-sm font-semibold text-slate-900">{proj.name}</h4>
                      <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                        {proj.description}
                      </p>
                      {proj.impact && (
                        <p className="text-xs text-slate-500 mt-1.5">
                          Impact: {proj.impact}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right Sidebar: Skills, Focus Areas & Education */}
          <aside className="lg:col-span-4 space-y-6">
            {resume.interviewFocusAreas.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Likely Interview Focus Areas
                </h3>
                <ol className="space-y-2.5 text-sm text-slate-700">
                  {resume.interviewFocusAreas.map((area, i) => (
                    <li key={i} className="flex items-start gap-2.5 leading-snug">
                      <span className="font-mono tabular-nums text-xs text-slate-400 mt-0.5">
                        0{i + 1}.
                      </span>
                      <span>{area}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {resume.skills.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Extracted Skills</h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {resume.skills.join(" · ")}
                </p>
              </section>
            )}

            {resume.education.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900">Education</h3>
                <ul className="space-y-1.5 text-sm text-slate-600">
                  {resume.education.map((edu, i) => (
                    <li key={i} className="leading-snug">
                      {edu}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
