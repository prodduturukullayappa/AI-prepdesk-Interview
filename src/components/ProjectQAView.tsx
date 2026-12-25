import React, { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import { ProjectDoc, QAItem } from "../types";
import {
  formatRelativeDate,
  makeId,
  MAX_UPLOAD_BYTES,
  parseApiJson,
  readUploadedFile,
  SAMPLE_PROJECT_DOC_TEXT,
} from "../utils/fileHelpers";
import { SafeMarkdown } from "./SafeMarkdown";

interface ProjectQAViewProps {
  docs: ProjectDoc[];
  selectedDocId: string | null;
  qaItems: QAItem[];
  onSelectDoc: (docId: string) => void;
  onAddDoc: (doc: ProjectDoc) => void;
  onDeleteDoc: (docId: string) => void;
  onAddQAItems: (items: QAItem[]) => void;
  onUpdateQAItem: (item: QAItem) => void;
  onDeleteQAItem: (id: string) => void;
  onOpenInterviewWithDoc: (docId: string) => void;
}

const CATEGORIES = ["All", "Architecture", "Technical", "Product", "Behavioral", "Custom"] as const;

export function ProjectQAView({
  docs,
  selectedDocId,
  qaItems,
  onSelectDoc,
  onAddDoc,
  onDeleteDoc,
  onAddQAItems,
  onUpdateQAItem,
  onDeleteQAItem,
  onOpenInterviewWithDoc,
}: ProjectQAViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [showPastePanel, setShowPastePanel] = useState(false);
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");

  const [isGenerating, setIsGenerating] = useState(false);
  const [generateFocus, setGenerateFocus] = useState("Balanced");
  const [generateCount, setGenerateCount] = useState(6);

  const [customQuestion, setCustomQuestion] = useState("");
  const [isAsking, setIsAsking] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);

  const selectedDoc = useMemo(
    () => docs.find((d) => d.id === selectedDocId) || docs[0] || null,
    [docs, selectedDocId]
  );

  const docQAItems = useMemo(() => {
    if (!selectedDoc) return [];
    return qaItems.filter((item) => {
      if (item.docId !== selectedDoc.id) return false;
      if (categoryFilter !== "All" && item.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.question.toLowerCase().includes(q) ||
          item.answer.toLowerCase().includes(q) ||
          item.citation.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [qaItems, selectedDoc, categoryFilter, searchQuery]);

  const ingestDocument = async (payload: {
    title?: string;
    fileName: string;
    mimeType: string;
    rawText?: string;
    base64Data?: string;
  }) => {
    setIsUploading(true);
    setUploadError(null);
    try {
      const response = await fetch("/api/project/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await parseApiJson<any>(response);

      const newDoc: ProjectDoc = {
        id: makeId("doc"),
        title: data.title,
        fileName: data.fileName,
        mimeType: data.mimeType,
        rawText: data.rawText,
        summary: data.summary,
        wordCount: data.wordCount,
        uploadedAt: new Date().toISOString(),
      };
      onAddDoc(newDoc);
      onSelectDoc(newDoc.id);
      setShowPastePanel(false);
      setPasteTitle("");
      setPasteText("");
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not process document.");
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError("File is too large. Please upload a document under 15 MB.");
      return;
    }
    try {
      const result = await readUploadedFile(file);
      await ingestDocument(result);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not read file.");
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    await ingestDocument({
      title: pasteTitle.trim() || undefined,
      fileName: `${(pasteTitle.trim() || "project-brief").toLowerCase().replace(/\s+/g, "-")}.txt`,
      mimeType: "text/plain",
      rawText: pasteText.trim(),
    });
  };

  const handleLoadSample = async () => {
    await ingestDocument({
      title: "LedgerFlow Payment Reconciliation Engine",
      fileName: "ledgerflow-project-brief.md",
      mimeType: "text/markdown",
      rawText: SAMPLE_PROJECT_DOC_TEXT,
    });
  };

  const handleGenerateQA = async () => {
    if (!selectedDoc) return;
    setIsGenerating(true);
    setUploadError(null);
    try {
      const response = await fetch("/api/project/generate-qa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docTitle: selectedDoc.title,
          docText: selectedDoc.rawText,
          count: generateCount,
          focus: generateFocus,
        }),
      });
      const data = await parseApiJson<any>(response);
      const created: QAItem[] = (data.items || []).map((item: any) => ({
        id: makeId("qa"),
        docId: selectedDoc.id,
        question: item.question,
        answer: item.answer,
        category: item.category || "Technical",
        difficulty: item.difficulty || "Core",
        citation: item.citation || selectedDoc.title,
        createdAt: new Date().toISOString(),
      }));
      onAddQAItems(created);
      if (created.length > 0) {
        setExpandedId(created[0].id);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not generate Q&A.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleAskCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDoc || !customQuestion.trim()) return;
    const question = customQuestion.trim();
    setIsAsking(true);
    setUploadError(null);
    try {
      const response = await fetch("/api/project/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docTitle: selectedDoc.title,
          docText: selectedDoc.rawText,
          question,
        }),
      });
      const data = await parseApiJson<any>(response);
      const item: QAItem = {
        id: makeId("qa"),
        docId: selectedDoc.id,
        question,
        answer: data.answer || "No answer returned.",
        category: "Custom",
        difficulty: data.difficulty || "Core",
        citation: data.citation || selectedDoc.title,
        createdAt: new Date().toISOString(),
      };
      onAddQAItems([item]);
      setCustomQuestion("");
      setCategoryFilter("All");
      setExpandedId(item.id);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not answer your question.");
    } finally {
      setIsAsking(false);
    }
  };

  const handleEvaluateDraft = async (item: QAItem) => {
    const draft = (draftInputs[item.id] ?? item.userDraft ?? "").trim();
    if (!draft || !selectedDoc) return;
    setEvaluatingId(item.id);
    setUploadError(null);
    try {
      const response = await fetch("/api/project/evaluate-answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docText: selectedDoc.rawText,
          question: item.question,
          idealAnswer: item.answer,
          userDraft: draft,
        }),
      });
      const data = await parseApiJson<any>(response);
      onUpdateQAItem({
        ...item,
        userDraft: draft,
        feedback: data,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Evaluation failed.");
    } finally {
      setEvaluatingId(null);
    }
  };

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Project Document Q&amp;A
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Upload specs, Word docs (.doc/.docx), PDFs, or text files to generate grounded Q&amp;A.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".doc,.docx,.rtf,.txt,.md,.pdf,.json,.csv,.png,.jpg,.jpeg,.webp"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            onClick={() => setShowPastePanel((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Paste Text</span>
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isUploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>{isUploading ? "Analyzing..." : "Upload Doc"}</span>
          </button>
        </div>
      </div>

      {uploadError && (
        <div className="mt-4 px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-4">
          <span>{uploadError}</span>
          <button
            onClick={() => setUploadError(null)}
            className="text-xs font-medium underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Paste Document Panel */}
      {showPastePanel && (
        <form
          onSubmit={handlePasteSubmit}
          className="mt-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Paste Project Document</h2>
            <button
              type="button"
              onClick={() => setShowPastePanel(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <input
            type="text"
            value={pasteTitle}
            onChange={(e) => setPasteTitle(e.target.value)}
            placeholder="Document title (e.g., Search Ranking Architecture Spec)"
            className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:border-blue-600 focus:outline-none"
          />
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={7}
            placeholder="Paste your RFC, README, design doc, PRD, or project summary..."
            className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:border-blue-600 focus:outline-none resize-y"
          />
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={isUploading || !pasteText.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {isUploading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Index Document</span>
            </button>
          </div>
        </form>
      )}

      {/* Main Layout */}
      <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Sidebar: Document Library */}
        <aside className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 px-1">
            <span>Library</span>
            <span className="font-mono tabular-nums">{docs.length} saved</span>
          </div>

          {docs.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <FileText className="w-5 h-5 text-slate-400" />
              <p className="text-sm font-medium text-slate-900">No documents yet</p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Upload a Word (.doc/.docx), PDF, RTF, Markdown, or text file, or load a sample brief to test Q&amp;A generation right away.
              </p>
              <button
                onClick={handleLoadSample}
                disabled={isUploading}
                className="w-full px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Load Sample Project Brief
              </button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
              {docs.map((doc) => {
                const isSelected = selectedDoc?.id === doc.id;
                const count = qaItems.filter((q) => q.docId === doc.id).length;
                return (
                  <div
                    key={doc.id}
                    className={`p-4 flex items-start justify-between gap-2 transition-colors ${
                      isSelected ? "bg-blue-50/60" : "hover:bg-slate-50"
                    }`}
                  >
                    <button
                      onClick={() => onSelectDoc(doc.id)}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <p
                        className={`text-sm font-semibold truncate ${
                          isSelected ? "text-blue-800" : "text-slate-900"
                        }`}
                      >
                        {doc.title}
                      </p>
                      <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                        <span className="font-mono tabular-nums">{doc.wordCount} words</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{count} Q&amp;A</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeDate(doc.uploadedAt)}</span>
                      </p>
                    </button>
                    <button
                      onClick={() => onDeleteDoc(doc.id)}
                      aria-label={`Remove ${doc.title}`}
                      className="p-1.5 text-slate-400 hover:text-red-700 rounded transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Main Workspace */}
        <section className="lg:col-span-8 space-y-6">
          {!selectedDoc ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="space-y-1 max-w-md mx-auto">
                <h2 className="text-lg font-semibold text-slate-900">
                  Select or upload a project document
                </h2>
                <p className="text-sm text-slate-600">
                  Once indexed, you can ask custom questions, generate structured interview Q&amp;A,
                  and practice your answers with instant coaching.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  Upload Project Doc
                </button>
                <button
                  onClick={handleLoadSample}
                  disabled={isUploading}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  Try Sample Brief
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Selected Doc Summary Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-500 flex items-center gap-1.5">
                      <span>{selectedDoc.fileName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {selectedDoc.wordCount} words
                      </span>
                    </p>
                    <h2 className="text-xl font-bold text-slate-900 mt-1">
                      {selectedDoc.title}
                    </h2>
                  </div>
                  <button
                    onClick={() => onOpenInterviewWithDoc(selectedDoc.id)}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Use in Video Interview →
                  </button>
                </div>
                {selectedDoc.summary && (
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {selectedDoc.summary}
                  </p>
                )}

                {/* Generate Q&A Controls */}
                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={generateFocus}
                      onChange={(e) => setGenerateFocus(e.target.value)}
                      aria-label="Question focus"
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                    >
                      <option value="Balanced">Balanced Mix</option>
                      <option value="Architecture & System Design">Architecture Focus</option>
                      <option value="Technical Deep Dive">Technical Deep Dive</option>
                      <option value="Product & Metrics">Product &amp; Metrics</option>
                      <option value="Behavioral & Ownership">Behavioral &amp; Ownership</option>
                    </select>
                    <select
                      value={generateCount}
                      onChange={(e) => setGenerateCount(Number(e.target.value))}
                      aria-label="Number of questions"
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-blue-600"
                    >
                      <option value={4}>4 questions</option>
                      <option value={6}>6 questions</option>
                      <option value={9}>9 questions</option>
                    </select>
                  </div>
                  <button
                    onClick={handleGenerateQA}
                    disabled={isGenerating}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isGenerating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{isGenerating ? "Generating Q&A..." : "Generate Q&A Set"}</span>
                  </button>
                </div>
              </div>

              {/* Custom Question Bar */}
              <form onSubmit={handleAskCustom} className="flex gap-2">
                <input
                  type="text"
                  value={customQuestion}
                  onChange={(e) => setCustomQuestion(e.target.value)}
                  placeholder="Ask a specific question about this project document..."
                  className="flex-1 px-4 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={isAsking || !customQuestion.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAsking ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>Ask Doc</span>
                </button>
              </form>

              {/* Filters & Search */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        categoryFilter === cat
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <div className="relative sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter Q&A..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Q&A Accordion List */}
              {docQAItems.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                  <p className="text-sm text-slate-600">
                    No Q&amp;A items match yet. Click <strong>Generate Q&amp;A Set</strong> or ask a custom question above.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {docQAItems.map((item) => {
                    const isOpen = expandedId === item.id;
                    const currentDraft = draftInputs[item.id] ?? item.userDraft ?? "";
                    const isEvaluating = evaluatingId === item.id;

                    return (
                      <article
                        key={item.id}
                        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                      >
                        <button
                          onClick={() => setExpandedId(isOpen ? null : item.id)}
                          className="w-full px-5 py-4 flex items-start justify-between gap-4 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 space-y-1">
                            <p className="text-xs text-slate-500 flex items-center gap-1.5">
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.difficulty}</span>
                              {item.feedback && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-emerald-700 font-medium">
                                    Practiced: {item.feedback.verdict}
                                  </span>
                                </>
                              )}
                            </p>
                            <h3 className="text-[15px] font-semibold text-slate-900 leading-snug">
                              {item.question}
                            </h3>
                          </div>
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                          )}
                        </button>

                        {isOpen && (
                          <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-5">
                            <div>
                              <p className="text-xs font-medium text-slate-500 mb-1.5">
                                Grounded Answer
                              </p>
                              <SafeMarkdown content={item.answer} />
                              <p className="text-xs text-slate-500 mt-2 font-mono">
                                Source: {item.citation}
                              </p>
                            </div>

                            {/* Practice Input */}
                            <div className="pt-4 border-t border-slate-100 space-y-2.5">
                              <label className="block text-xs font-medium text-slate-700">
                                Practice Your Answer
                              </label>
                              <textarea
                                rows={3}
                                value={currentDraft}
                                onChange={(e) =>
                                  setDraftInputs((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="Draft how you would answer this aloud in an interview..."
                                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600 resize-y"
                              />
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  onClick={() => onDeleteQAItem(item.id)}
                                  className="text-xs text-slate-400 hover:text-red-700 cursor-pointer"
                                >
                                  Delete item
                                </button>
                                <button
                                  onClick={() => handleEvaluateDraft(item)}
                                  disabled={isEvaluating || !currentDraft.trim()}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                                >
                                  {isEvaluating && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  )}
                                  <span>{isEvaluating ? "Evaluating..." : "Get Coaching"}</span>
                                </button>
                              </div>
                            </div>

                            {/* Coaching Feedback */}
                            {item.feedback && (
                              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
                                <p className="text-xs font-semibold text-slate-900">
                                  Feedback · {item.feedback.verdict}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                                  <div>
                                    <p className="font-medium text-emerald-800 mb-1">Strengths</p>
                                    <ul className="list-disc ml-4 space-y-1 text-slate-700">
                                      {item.feedback.strengths.map((s, i) => (
                                        <li key={i}>{s}</li>
                                      ))}
                                    </ul>
                                  </div>
                                  <div>
                                    <p className="font-medium text-amber-800 mb-1">
                                      To Strengthen
                                    </p>
                                    <ul className="list-disc ml-4 space-y-1 text-slate-700">
                                      {item.feedback.improvements.map((s, i) => (
                                        <li key={i}>{s}</li>
                                      ))}
                                    </ul>
                                  </div>
                                </div>
                                <div className="pt-2 border-t border-slate-200">
                                  <p className="text-xs font-medium text-slate-700 mb-1">
                                    Suggested Refined Answer
                                  </p>
                                  <p className="text-xs text-slate-700 leading-relaxed">
                                    {item.feedback.suggestedAnswer}
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
