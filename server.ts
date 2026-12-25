import "dotenv/config";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";
import mammoth from "mammoth";
import WordExtractor from "word-extractor";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const TEXT_MODEL = "gemini-3.5-flash-lite";
const LIVE_MODEL = "gemini-4-live";
const TTS_MODEL = "gemini-3.8-flash-lite-tts";

// Shared Gemini client for Interactions API (text, JSON, streaming, multimodal docs)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Dedicated v1beta client for Live API (BidiGenerateContent)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Dedicated v1beta client for Text-to-Speech (gemini-3.8-flash-lite-tts)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("API_KEY_INVALID") || raw.includes("PERMISSION_DENIED") || raw.includes("403")) {
    return {
      status: 403,
      message: "API key is missing or invalid. Please check your key in Settings > Secrets.",
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return {
      status: 429,
      message: "Rate limit or quota reached. Please wait a moment and try again.",
    };
  }
  return {
    status: 500,
    message: raw || "An unexpected error occurred while contacting Gemini.",
  };
}

function buildMultimodalBlocks(options: {
  text?: string;
  base64Data?: string;
  mimeType?: string;
  prompt: string;
}) {
  const blocks: Array<Record<string, unknown>> = [];
  if (options.base64Data && options.mimeType) {
    const cleanBase64 = options.base64Data.includes(",")
      ? options.base64Data.split(",")[1]
      : options.base64Data;
    if (options.mimeType.startsWith("image/")) {
      blocks.push({
        type: "image",
        mime_type: options.mimeType,
        data: cleanBase64,
      });
    } else if (options.mimeType === "application/pdf") {
      blocks.push({
        type: "document",
        mime_type: "application/pdf",
        data: cleanBase64,
      });
    }
  }
  if (options.text && options.text.trim().length > 0) {
    blocks.push({
      type: "text",
      text: options.text.slice(0, 60000),
    });
  }
  blocks.push({
    type: "text",
    text: options.prompt,
  });
  return blocks;
}

function stripRtf(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\\line/g, "\n")
    .replace(/\\tab/g, "\t")
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/\\([a-zA-Z]+)(-?\d+)? ?/g, "")
    .replace(/[{}]/g, "")
    .replace(/\r?\n{3,}/g, "\n\n")
    .trim();
}

async function resolveDocumentInput(options: {
  fileName?: string;
  mimeType?: string;
  rawText?: string;
  base64Data?: string;
}): Promise<{ text?: string; base64Data?: string; mimeType?: string }> {
  const { fileName = "", mimeType = "", rawText, base64Data } = options;
  if (!base64Data) {
    return { text: rawText, mimeType };
  }

  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  const isDocx =
    ext === "docx" ||
    mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const isDoc = ext === "doc" || mimeType === "application/msword";
  const isRtf =
    ext === "rtf" || mimeType === "application/rtf" || mimeType === "text/rtf";

  if (!isDocx && !isDoc && !isRtf) {
    return { text: rawText, base64Data, mimeType };
  }

  const cleanBase64 = base64Data.includes(",")
    ? base64Data.split(",")[1]
    : base64Data;
  const buffer = Buffer.from(cleanBase64, "base64");

  if (isDocx) {
    try {
      const result = await mammoth.extractRawText({ buffer });
      const extracted = result.value?.trim();
      if (!extracted) {
        throw new Error("The uploaded .docx file appears to be empty.");
      }
      return { text: extracted, mimeType: "text/plain" };
    } catch (err) {
      throw new Error(
        err instanceof Error
          ? `Could not extract text from .docx file: ${err.message}`
          : "Could not read the uploaded .docx file."
      );
    }
  }

  if (isDoc) {
    try {
      const extractor = new WordExtractor();
      const doc = await extractor.extract(buffer);
      const body = doc.getBody()?.trim() || "";
      if (body) {
        return { text: body, mimeType: "text/plain" };
      }
    } catch {
      // Some tools export RTF or plain text with a .doc extension
      const utf8 = buffer.toString("utf8");
      if (utf8.trimStart().startsWith("{\\rtf")) {
        return { text: stripRtf(utf8), mimeType: "text/plain" };
      }
      const printableRatio =
        (utf8.match(/[\x20-\x7E\r\n\t]/g)?.length || 0) /
        Math.max(1, utf8.length);
      if (printableRatio > 0.85 && utf8.trim().length > 0) {
        return { text: utf8.trim(), mimeType: "text/plain" };
      }
      throw new Error(
        "Could not read this .doc file. If it is password-protected, save it as .docx or PDF and try again."
      );
    }
    throw new Error("The uploaded .doc file appears to be empty.");
  }

  // RTF
  const rtfText = stripRtf(buffer.toString("utf8"));
  if (!rtfText) {
    throw new Error("The uploaded .rtf file appears to be empty.");
  }
  return { text: rtfText, mimeType: "text/plain" };
}

const app = express();
app.use(express.json({ limit: "30mb" }));

// Health check
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, model: TEXT_MODEL, liveModel: LIVE_MODEL });
});

// 1. Parse / ingest a Project Document (supports PDF, images, plain text/md/json/csv)
app.post("/api/project/ingest", async (req, res) => {
  try {
    const { title, fileName, mimeType, rawText, base64Data } = req.body as {
      title?: string;
      fileName?: string;
      mimeType?: string;
      rawText?: string;
      base64Data?: string;
    };

    if (!rawText && !base64Data) {
      res.status(400).json({ error: "Please provide document text or upload a file." });
      return;
    }

    const resolved = await resolveDocumentInput({
      fileName,
      mimeType,
      rawText,
      base64Data,
    });

    const hasServerText = Boolean(resolved.text && !resolved.base64Data);

    const inputBlocks = buildMultimodalBlocks({
      text: resolved.text,
      base64Data: resolved.base64Data,
      mimeType: resolved.mimeType,
      prompt: hasServerText
        ? `Summarize this project document cleanly. Return JSON with:
- "title": concise human-readable document title
- "summary": crisp 2-3 sentence executive summary of goals, architecture, and key metrics`
        : `Extract and summarize this project document cleanly. Return JSON with:
- "title": concise human-readable document title
- "summary": crisp 2-3 sentence executive summary of goals, architecture, and key metrics
- "extractedText": faithful full plain-text extraction of the document content (preserve section headers and metrics)`,
    });

    const schemaProperties: Record<string, unknown> = {
      title: { type: "string" },
      summary: { type: "string" },
    };
    const requiredFields = ["title", "summary"];
    if (!hasServerText) {
      schemaProperties.extractedText = { type: "string" };
      requiredFields.push("extractedText");
    }

    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: inputBlocks as any,
      system_instruction:
        "You are a precise technical document analyst. Extract content faithfully without inventing metrics or facts.",
      generation_config: {
        thinking_level: "minimal",
      },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: schemaProperties,
          required: requiredFields,
        },
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
    const finalText = (hasServerText ? resolved.text : parsed.extractedText || resolved.text || rawText || "").trim();
    const wordCount = finalText ? finalText.split(/\s+/).length : 0;

    res.json({
      title: title || parsed.title || fileName || "Untitled Project Document",
      fileName: fileName || "pasted-document.txt",
      mimeType: mimeType || "text/plain",
      summary: parsed.summary || "",
      rawText: finalText,
      wordCount,
    });
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 2. Generate curated Q&A pairs from a Project Document
app.post("/api/project/generate-qa", async (req, res) => {
  try {
    const { docTitle, docText, count = 6, focus = "Balanced" } = req.body as {
      docTitle?: string;
      docText?: string;
      count?: number;
      focus?: string;
    };

    if (!docText || !docText.trim()) {
      res.status(400).json({ error: "Document content is required to generate Q&A." });
      return;
    }

    const safeCount = Math.min(Math.max(Number(count) || 6, 3), 12);

    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: `Document Title: ${docTitle || "Project Document"}\nFocus Area: ${focus}\n\nDocument Content:\n${docText.slice(0, 60000)}\n\nGenerate exactly ${safeCount} high-signal Q&A pairs grounded strictly in this project document. Mix technical architecture, trade-offs, product metrics, and stakeholder/behavioral questions.`,
      system_instruction:
        "You are a principal engineering interviewer and technical writer. Every answer and citation must be grounded directly in the provided project document.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  question: { type: "string" },
                  answer: { type: "string" },
                  category: {
                    type: "string",
                    enum: ["Architecture", "Product", "Technical", "Behavioral"],
                  },
                  difficulty: {
                    type: "string",
                    enum: ["Core", "Deep Dive", "Executive"],
                  },
                  citation: {
                    type: "string",
                    description: "Short section name or excerpt reference from the document",
                  },
                },
                required: ["question", "answer", "category", "difficulty", "citation"],
              },
            },
          },
          required: ["items"],
        },
      },
      generation_config: {
        thinking_level: "low",
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{"items":[]}');
    res.json({ items: parsed.items || [] });
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 3. Ask a custom question grounded in a Project Document
app.post("/api/project/ask", async (req, res) => {
  try {
    const { docTitle, docText, question } = req.body as {
      docTitle?: string;
      docText?: string;
      question?: string;
    };

    if (!docText?.trim() || !question?.trim()) {
      res.status(400).json({ error: "Both document content and a question are required." });
      return;
    }

    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: `Document Title: ${docTitle || "Project Document"}\n\nDocument Content:\n${docText.slice(0, 60000)}\n\nUser Question: ${question.trim()}`,
      system_instruction:
        "Answer accurately using only facts present in the provided project document. If the document does not cover something, state clearly what is missing and offer a concise next step. Provide a short citation referencing the relevant section.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            answer: { type: "string" },
            citation: { type: "string" },
            category: {
              type: "string",
              enum: ["Architecture", "Product", "Technical", "Behavioral", "Custom"],
            },
            difficulty: {
              type: "string",
              enum: ["Core", "Deep Dive", "Executive"],
            },
          },
          required: ["answer", "citation", "category", "difficulty"],
        },
      },
      generation_config: {
        thinking_level: "low",
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
    res.json(parsed);
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 4. Evaluate a user's practice answer to a Q&A question
app.post("/api/project/evaluate-answer", async (req, res) => {
  try {
    const { docText, question, idealAnswer, userDraft } = req.body as {
      docText?: string;
      question?: string;
      idealAnswer?: string;
      userDraft?: string;
    };

    if (!question?.trim() || !userDraft?.trim()) {
      res.status(400).json({ error: "Question and draft answer are required." });
      return;
    }

    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: `Question: ${question}\nReference Answer: ${idealAnswer || "N/A"}\nProject Context:\n${(docText || "").slice(0, 30000)}\n\nCandidate's Draft Answer:\n${userDraft}`,
      system_instruction:
        "You are a constructive interview coach. Evaluate the candidate's draft answer honestly against the project facts. Provide concrete strengths, actionable improvements, a concise verdict label (e.g., 'Strong Answer', 'Good Foundation', 'Needs Depth'), and a polished suggested answer.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            verdict: { type: "string" },
            strengths: { type: "array", items: { type: "string" } },
            improvements: { type: "array", items: { type: "string" } },
            suggestedAnswer: { type: "string" },
          },
          required: ["verdict", "strengths", "improvements", "suggestedAnswer"],
        },
      },
      generation_config: {
        thinking_level: "low",
      },
      store: false,
    });

    res.json(JSON.parse(interaction.output_text?.trim() || "{}"));
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 5. Parse uploaded Resume (PDF, image, or text) into structured profile
app.post("/api/resume/parse", async (req, res) => {
  try {
    const { fileName, mimeType, rawText, base64Data } = req.body as {
      fileName?: string;
      mimeType?: string;
      rawText?: string;
      base64Data?: string;
    };

    if (!rawText && !base64Data) {
      res.status(400).json({ error: "Please upload a resume file or paste resume text." });
      return;
    }

    const resolved = await resolveDocumentInput({
      fileName,
      mimeType,
      rawText,
      base64Data,
    });

    const hasServerText = Boolean(resolved.text && !resolved.base64Data);

    const inputBlocks = buildMultimodalBlocks({
      text: resolved.text,
      base64Data: resolved.base64Data,
      mimeType: resolved.mimeType,
      prompt:
        "Parse this resume accurately into structured JSON. Extract every detail present without inventing employers, metrics, or dates. Also suggest 4–6 targeted interviewFocusAreas based on the candidate's actual experience and projects.",
    });

    const resumeProperties: Record<string, unknown> = {
      candidateName: { type: "string" },
      headline: { type: "string" },
      email: { type: "string" },
      location: { type: "string" },
      summary: { type: "string" },
      skills: { type: "array", items: { type: "string" } },
      experience: {
        type: "array",
        items: {
          type: "object",
          properties: {
            role: { type: "string" },
            company: { type: "string" },
            period: { type: "string" },
            highlights: { type: "array", items: { type: "string" } },
          },
          required: ["role", "company", "period", "highlights"],
        },
      },
      projects: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            impact: { type: "string" },
          },
          required: ["name", "description", "impact"],
        },
      },
      education: { type: "array", items: { type: "string" } },
      interviewFocusAreas: { type: "array", items: { type: "string" } },
    };

    const resumeRequired = [
      "candidateName",
      "headline",
      "summary",
      "skills",
      "experience",
      "projects",
      "education",
      "interviewFocusAreas",
    ];

    if (!hasServerText) {
      resumeProperties.rawText = {
        type: "string",
        description: "Complete plain-text transcript of the resume",
      };
      resumeRequired.push("rawText");
    }

    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: inputBlocks as any,
      system_instruction:
        "You are an expert technical recruiter and resume parser. Extract structured fields faithfully from the uploaded resume.",
      generation_config: {
        thinking_level: "minimal",
      },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: resumeProperties,
          required: resumeRequired,
        },
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
    res.json({
      ...parsed,
      fileName: fileName || "resume.txt",
      rawText: hasServerText ? resolved.text : parsed.rawText || resolved.text || rawText || "",
    });
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 6. Text / turn-based Video Interview reply (complements Gemini Live voice mode)
app.post("/api/interview/turn", async (req, res) => {
  try {
    const {
      personaName,
      personaTitle,
      targetRole,
      difficulty,
      resumeText,
      resumeSections,
      projectDocText,
      transcript,
      userMessage,
      focusSectionLabel,
      generateAudio = false,
      voiceName = "Kore",
    } = req.body as {
      personaName?: string;
      personaTitle?: string;
      targetRole?: string;
      difficulty?: string;
      resumeText?: string;
      resumeSections?: Array<{ label: string; detail: string }>;
      projectDocText?: string;
      transcript?: Array<{ speaker: string; text: string }>;
      userMessage?: string;
      focusSectionLabel?: string;
      generateAudio?: boolean;
      voiceName?: string;
    };

    const historyText = (transcript || [])
      .slice(-16)
      .map((t) => `${t.speaker === "interviewer" ? personaName || "Interviewer" : "Candidate"}: ${t.text}`)
      .join("\n");

    const orderedPlan =
      resumeSections && resumeSections.length > 0
        ? resumeSections
            .map((s, idx) => `${idx + 1}. ${s.label}${s.detail ? ` — ${s.detail}` : ""}`)
            .join("\n")
        : "";

    const promptText = userMessage
      ? `Conversation so far:\n${historyText}\n\nCandidate just said:\n${userMessage}\n\n${
          focusSectionLabel
            ? `Now transition smoothly to this section next: "${focusSectionLabel}". `
            : "Continue progressing sequentially through the interview flow: Introduction → Skills → Projects → Experience → Education & remaining resume details → Attached Project Doc. "
        }Respond naturally as the interviewer in 2-4 crisp spoken sentences, reacting directly to what they said and asking one sharp follow-up question.`
      : `You are opening a live video interview for the role: ${targetRole || "Software Engineer"}.
FIRST, confirm you have read through the candidate's entire resume from start to bottom (briefly mentioning a couple of highlights across their skills, projects, experience, and education).
THEN ask your very first interview question: ask them to **introduce themselves** and walk through their background briefly. Keep the entire spoken response warm, natural, and concise (3-5 sentences, no bullet points or markdown).`;

    const systemInstruction = `You are ${personaName || "Elena Vance"}, ${personaTitle || "Principal Engineering Lead"}, conducting a realistic ${difficulty || "Senior"}-level video interview for ${targetRole || "Software Engineer"}.
Mandatory interview sequence:
1. On turn 1, confirm you reviewed the full resume from top to bottom, then ask the candidate to introduce themselves first.
2. After the introduction, walk through the resume in this exact order:
   - First: Skills & technical stack from the resume
   - Second: Projects from the resume
   - Third: Experience / remaining sections (roles, education, other details, and any attached project document)
3. Stay conversational, incisive, and written for natural speech (no markdown, no asterisks, no bullet lists).

${orderedPlan ? `ORDERED INTERVIEW PLAN:\n${orderedPlan}\n\n` : ""}CANDIDATE FULL RESUME (start to bottom):
${(resumeText || "No resume provided yet. Ask them to introduce themselves and share a flagship project.").slice(0, 40000)}

PROJECT DOCUMENT CONTEXT:
${(projectDocText || "None attached.").slice(0, 15000)}`;

    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: promptText,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: "low",
      },
      store: false,
    });

    const replyText = interaction.output_text?.trim() || "";
    let audioBase64: string | undefined;

    if (generateAudio && replyText) {
      try {
        const ttsInteraction = await audioAi.interactions.create({
          model: TTS_MODEL,
          input: [
            {
              type: "text",
              text: replyText,
              annotations: [
                {
                  type: "speech_metadata",
                  style: "Natural, warm, calm executive interviewer",
                },
              ],
            },
          ],
          response_format: { type: "audio" },
          generation_config: {
            speech_config: [{ language: "en-US", voice: voiceName }],
          },
          store: false,
        } as any);
        audioBase64 = ttsInteraction.output_audio?.data;
      } catch (ttsErr) {
        console.warn("TTS synthesis skipped:", ttsErr instanceof Error ? ttsErr.message : ttsErr);
      }
    }

    res.json({ text: replyText, audioBase64 });
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 7. Standalone TTS endpoint for replaying or speaking text
app.post("/api/interview/tts", async (req, res) => {
  try {
    const { text, voiceName = "Kore" } = req.body as { text?: string; voiceName?: string };
    if (!text?.trim()) {
      res.status(400).json({ error: "Text is required for speech synthesis." });
      return;
    }

    const ttsInteraction = await audioAi.interactions.create({
      model: TTS_MODEL,
      input: [
        {
          type: "text",
          text: text.slice(0, 3000),
          annotations: [
            {
              type: "speech_metadata",
              style: "Clear, composed professional interviewer",
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [{ language: "en-US", voice: voiceName }],
      },
      store: false,
    } as any);

    const audioBase64 = ttsInteraction.output_audio?.data;
    if (!audioBase64) {
      res.status(502).json({ error: "No audio returned from speech model." });
      return;
    }
    res.json({ audioBase64, mimeType: "audio/wav" });
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 8. Generate Post-Interview Feedback Report
app.post("/api/interview/report", async (req, res) => {
  try {
    const {
      personaName,
      targetRole,
      durationSeconds,
      resumeText,
      projectDocText,
      transcript,
    } = req.body as {
      personaName?: string;
      targetRole?: string;
      durationSeconds?: number;
      resumeText?: string;
      projectDocText?: string;
      transcript?: Array<{ speaker: string; text: string }>;
    };

    if (!transcript || transcript.length === 0) {
      res.status(400).json({ error: "Transcript is empty. Complete at least one exchange first." });
      return;
    }

    const formattedTranscript = transcript
      .map((t) => `${t.speaker === "interviewer" ? personaName || "Interviewer" : "Candidate"}: ${t.text}`)
      .join("\n\n");

    const interaction = await ai.interactions.create({
      model: TEXT_MODEL,
      input: `Target Role: ${targetRole || "Software Engineer"}
Duration: ${durationSeconds || 0} seconds

Resume Context:
${(resumeText || "Not provided").slice(0, 16000)}

Project Doc Context:
${(projectDocText || "Not provided").slice(0, 12000)}

Interview Transcript:
${formattedTranscript.slice(0, 30000)}

Generate a thorough, honest post-interview debrief report in JSON.`,
      system_instruction:
        "You are an executive hiring committee coach. Be fair, specific, and grounded strictly in quotes and details from the transcript. Never invent things the candidate didn't say.",
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            overallSummary: { type: "string" },
            strengths: { type: "array", items: { type: "string" } },
            improvements: { type: "array", items: { type: "string" } },
            technicalDepthNote: { type: "string" },
            communicationNote: { type: "string" },
            questionNotes: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  question: { type: "string" },
                  assessment: { type: "string" },
                  betterAnswer: { type: "string" },
                },
                required: ["question", "assessment", "betterAnswer"],
              },
            },
            nextSteps: { type: "array", items: { type: "string" } },
          },
          required: [
            "overallSummary",
            "strengths",
            "improvements",
            "technicalDepthNote",
            "communicationNote",
            "questionNotes",
            "nextSteps",
          ],
        },
      },
      generation_config: {
        thinking_level: "low",
      },
      store: false,
    });

    res.json(JSON.parse(interaction.output_text?.trim() || "{}"));
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 9. Contextual Streaming AI Assistant (SSE)
app.post("/api/assistant/stream", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  try {
    const { messages, resumeSummary, projectDocsSummary, latestReportSummary, activeTab } =
      req.body as {
        messages?: Array<{ role: "user" | "assistant"; text: string }>;
        resumeSummary?: string;
        projectDocsSummary?: string;
        latestReportSummary?: string;
        activeTab?: string;
      };

    if (!messages || messages.length === 0) {
      res.write(`data: ${JSON.stringify({ error: "Message is required." })}\n\n`);
      res.end();
      return;
    }

    const systemInstruction = `You are PrepDesk's AI Career & Project Assistant. You help candidates analyze project documents, refine resumes, prepare sharp answers to technical/behavioral questions, and improve after mock video interviews.
Active Workspace Tab: ${activeTab || "overview"}

${resumeSummary ? `CURRENT RESUME:\n${resumeSummary.slice(0, 18000)}\n` : "CURRENT RESUME: None uploaded yet.\n"}
${projectDocsSummary ? `PROJECT DOCUMENTS:\n${projectDocsSummary.slice(0, 18000)}\n` : "PROJECT DOCUMENTS: None uploaded yet.\n"}
${latestReportSummary ? `LATEST INTERVIEW DEBRIEF:\n${latestReportSummary.slice(0, 6000)}\n` : ""}

Keep responses well-structured, concise, actionable, and grounded in the user's actual uploaded materials. Use short headings or bullet lists when helpful.`;

    const conversationInput = messages
      .slice(-12)
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
      .join("\n\n");

    const stream = await ai.interactions.create({
      model: TEXT_MODEL,
      input: conversationInput,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: "low",
      },
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (event.event_type === "step.delta" && event.delta?.type === "text" && event.delta.text) {
        res.write(`data: ${JSON.stringify({ delta: event.delta.text })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    const info = formatApiError(err);
    res.write(`data: ${JSON.stringify({ error: info.message })}\n\n`);
    res.end();
  }
});

// Zero-dependency ZIP archive builder for downloadable project bundles
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const EXCLUDED_DIRS = new Set(["node_modules", "dist", ".git", ".cache", "coverage"]);
const EXCLUDED_FILES = new Set([
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
  "bun.lock",
]);

function collectZipFiles(
  rootDir: string,
  currentDir: string,
  prefix: string,
  out: Array<{ zipPath: string; fullPath: string }>
) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      collectZipFiles(rootDir, fullPath, prefix, out);
    } else if (entry.isFile()) {
      if (EXCLUDED_FILES.has(entry.name) || entry.name.toLowerCase().endsWith(".zip")) continue;
      const stat = fs.statSync(fullPath);
      if (stat.size > 25 * 1024 * 1024) continue;
      const rel = path.relative(rootDir, fullPath).split(path.sep).join("/");
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      const zipPath = prefix ? `${prefix}/${rel}` : rel;
      out.push({ zipPath, fullPath });
    }
  }
}

function buildZipBuffer(rootDir: string, prefix: string): Buffer {
  const files: Array<{ zipPath: string; fullPath: string }> = [];
  collectZipFiles(rootDir, rootDir, prefix, files);
  files.sort((a, b) => a.zipPath.localeCompare(b.zipPath));

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file.fullPath);
    const compressed = zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(file.zipPath, "utf8");
    const checksum = crc32(raw);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // DEFLATE
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x5421, 14); // mod date
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // local header offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk num
  eocd.writeUInt16LE(0, 6); // central start disk
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

// 10. Download Java Spring Boot + RAG + HTML/CSS/JS edition as ZIP
app.get("/api/download/java-rag-zip", (_req, res) => {
  try {
    const javaDir = path.resolve(__dirname, "java-rag-edition");
    if (!fs.existsSync(javaDir)) {
      res.status(404).json({ error: "Java RAG edition folder not found." });
      return;
    }
    const zip = buildZipBuffer(javaDir, "prepdesk-java-rag-edition");
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="prepdesk-java-rag-edition.zip"');
    res.setHeader("Cache-Control", "no-store");
    res.send(zip);
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 11. Download full workspace project (live app + Java RAG edition, excluding secrets & node_modules) as ZIP
app.get("/api/download/project-zip", (_req, res) => {
  try {
    const zip = buildZipBuffer(__dirname, "prepdesk-project");
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="prepdesk-full-project.zip"');
    res.setHeader("Cache-Control", "no-store");
    res.send(zip);
  } catch (err) {
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Create HTTP server & attach WebSocket server for Gemini Live Video Interview
const httpServer = http.createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: "/api/live" });

wss.on("connection", (clientWs: WebSocket) => {
  let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let closed = false;

  const safeSend = (payload: Record<string, unknown>) => {
    if (!closed && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify(payload));
    }
  };

  clientWs.on("message", async (rawData) => {
    try {
      const msg = JSON.parse(rawData.toString()) as {
        type: "setup" | "audio" | "video" | "text" | "stop";
        data?: string;
        text?: string;
        personaName?: string;
        personaTitle?: string;
        voiceName?: string;
        targetRole?: string;
        difficulty?: string;
        resumeText?: string;
        resumeSections?: Array<{ label: string; detail: string }>;
        projectDocText?: string;
      };

      if (msg.type === "setup") {
        if (liveSession) {
          try {
            liveSession.close();
          } catch {
            // ignore
          }
        }

        const orderedLivePlan =
          msg.resumeSections && msg.resumeSections.length > 0
            ? msg.resumeSections
                .map((s, idx) => `${idx + 1}. ${s.label}${s.detail ? ` — ${s.detail}` : ""}`)
                .join("\n")
            : "";

        const systemInstruction = `You are ${msg.personaName || "Elena Vance"}, ${msg.personaTitle || "Principal Engineering Lead"}, conducting a real-time video interview for the role: ${msg.targetRole || "Senior Software Engineer"} at ${msg.difficulty || "Senior"} depth.
Rules:
- FIRST confirm you have read through the candidate's entire resume from start to bottom.
- On your VERY FIRST question, warmly greet the candidate by name, briefly note that you went through their resume, and ask them to introduce themselves.
- After their introduction, walk through the interview in this exact order:
  1. Key skills and technical stack from the resume
  2. Projects from the resume
  3. Experience / roles, education, remaining resume details, and any attached project document
- Speak naturally, warmly, and concisely (3-4 sentences on the opening turn, 2-3 sentences on follow-ups).
- Never use markdown, bullet lists, or asterisks because your words are spoken aloud.
- You can see periodic webcam frames from the candidate; stay attentive, encouraging, and incisive on trade-offs, ownership, and impact.

${orderedLivePlan ? `ORDERED INTERVIEW PLAN:\n${orderedLivePlan}\n\n` : ""}FULL RESUME (start to bottom):
${(msg.resumeText || "No resume provided yet. Start by asking them to introduce themselves.").slice(0, 40000)}

PROJECT DOCUMENT:
${(msg.projectDocText || "None provided.").slice(0, 14000)}`;

        liveSession = await liveAi.live.connect({
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            outputAudioTranscription: {},
            inputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: msg.voiceName || "Kore",
                },
              },
            },
            systemInstruction,
          },
          callbacks: {
            onmessage: (serverMessage: LiveServerMessage) => {
              const content = serverMessage.serverContent;
              if (content?.inputTranscription?.text) {
                safeSend({ type: "inputTranscript", text: content.inputTranscription.text });
              }
              if (content?.outputTranscription?.text) {
                safeSend({ type: "outputTranscript", text: content.outputTranscription.text });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSend({ type: "audio", data: part.inlineData.data });
                }
              }
              if (content?.interrupted) {
                safeSend({ type: "interrupted" });
              }
              if (content?.turnComplete) {
                safeSend({ type: "turnComplete" });
              }
            },
            onerror: (err: unknown) => {
              const message =
                err instanceof Error ? err.message : "Live interview connection error.";
              safeSend({ type: "error", message });
            },
            onclose: () => {
              safeSend({ type: "closed" });
            },
          },
        });

        safeSend({ type: "ready" });

        // Kick off with a full resume acknowledgment and "Introduce yourself" as question 1
        liveSession.sendRealtimeInput({
          text: "Confirm that you have read my entire resume from start to bottom, then ask me your first question: to introduce myself. After that, guide me through my skills, projects, experience, and remaining details in order.",
        });
      } else if (msg.type === "audio" && msg.data && liveSession) {
        liveSession.sendRealtimeInput({
          audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
        });
      } else if (msg.type === "video" && msg.data && liveSession) {
        liveSession.sendRealtimeInput({
          video: { data: msg.data, mimeType: "image/jpeg" },
        });
      } else if (msg.type === "text" && msg.text && liveSession) {
        liveSession.sendRealtimeInput({
          text: msg.text,
        });
      } else if (msg.type === "stop") {
        if (liveSession) {
          try {
            liveSession.close();
          } catch {
            // ignore
          }
          liveSession = null;
        }
      }
    } catch (err) {
      const info = formatApiError(err);
      safeSend({ type: "error", message: info.message });
    }
  });

  clientWs.on("close", () => {
    closed = true;
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // ignore
      }
      liveSession = null;
    }
  });
});

// Ensure Express JSON parser and unhandled API errors always return JSON instead of HTML
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!req.path.startsWith("/api/")) {
    next(err);
    return;
  }
  if (err?.type === "entity.too.large" || err?.status === 413) {
    res.status(413).json({
      error: "File is too large to upload. Please choose a document under 15 MB.",
    });
    return;
  }
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({ error: "Invalid request payload." });
    return;
  }
  const info = formatApiError(err);
  res.status(info.status).json({ error: info.message });
});

// Mount Vite middlewares in dev, serve dist/ in production
async function startServer() {
  const distPath = path.resolve(__dirname, "dist");
  const isProd = process.env.NODE_ENV === "production" && fs.existsSync(distPath);

  if (isProd) {
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`PrepDesk server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start PrepDesk server:", err);
  process.exit(1);
});
