import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Trash2,
  Video,
  Volume2,
  FileText,
  CheckCircle2,
} from "lucide-react";
import {
  INTERVIEW_PERSONAS,
  InterviewReport,
  InterviewSessionRecord,
  ProjectDoc,
  ResumeProfile,
  TranscriptEntry,
} from "../types";
import {
  float32FromPcm16Base64,
  formatDuration,
  formatRelativeDate,
  makeId,
  parseApiJson,
  pcm16Base64FromFloat32,
} from "../utils/fileHelpers";

interface VideoInterviewViewProps {
  resume: ResumeProfile | null;
  docs: ProjectDoc[];
  initialDocId?: string | null;
  sessions: InterviewSessionRecord[];
  onSaveSession: (session: InterviewSessionRecord) => void;
  onDeleteSession: (sessionId: string) => void;
  onClearSessions: () => void;
  onNavigateToResume: () => void;
}

type RoomPhase = "setup" | "active" | "debrief";
type InterviewMode = "live" | "guided";

export function VideoInterviewView({
  resume,
  docs,
  initialDocId,
  sessions,
  onSaveSession,
  onDeleteSession,
  onClearSessions,
  onNavigateToResume,
}: VideoInterviewViewProps) {
  const [phase, setPhase] = useState<RoomPhase>("setup");
  const [personaId, setPersonaId] = useState<"elena" | "marcus">("elena");
  const [targetRole, setTargetRole] = useState(
    resume?.headline || "Senior Software Engineer"
  );
  const [difficulty, setDifficulty] = useState<"Standard" | "Senior" | "Principal">("Senior");
  const [selectedDocId, setSelectedDocId] = useState<string>(initialDocId || docs[0]?.id || "");
  const [mode, setMode] = useState<InterviewMode>("live");
  const [enableVoiceReply, setEnableVoiceReply] = useState(true);

  // Live session state
  const [connectionState, setConnectionState] = useState<
    "idle" | "connecting" | "connected" | "error"
  >("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [isThinkingTurn, setIsThinkingTurn] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [textInput, setTextInput] = useState("");
  const [micLevel, setMicLevel] = useState(0);

  // Resume top-to-bottom walkthrough state
  const [sidebarTab, setSidebarTab] = useState<"transcript" | "plan">("transcript");
  const [isScanningResume, setIsScanningResume] = useState(false);
  const [scannedCount, setScannedCount] = useState(0);
  const [currentSectionIdx, setCurrentSectionIdx] = useState(0);
  const scanTimerRef = useRef<number | null>(null);

  // Report state
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [activeReport, setActiveReport] = useState<InterviewReport | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  // Media / WebSocket refs (avoid stale closures in callbacks)
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const videoFrameIntervalRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const micOnRef = useRef<boolean>(true);
  const cameraOnRef = useRef<boolean>(true);
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);

  const selectedPersona = useMemo(
    () => INTERVIEW_PERSONAS.find((p) => p.id === personaId) || INTERVIEW_PERSONAS[0],
    [personaId]
  );

  const attachedDoc = useMemo(
    () => docs.find((d) => d.id === selectedDocId) || null,
    [docs, selectedDocId]
  );

  const walkthroughSections = useMemo(() => {
    const sections: Array<{ id: string; label: string; detail: string }> = [
      {
        id: "intro",
        label: "Introduction",
        detail: resume
          ? `Introduce yourself · ${resume.headline || resume.candidateName}`
          : "Introduce yourself and your background",
      },
    ];
    if (resume) {
      if (resume.skills.length > 0) {
        sections.push({
          id: "skills",
          label: "Skills & Technical Stack",
          detail: resume.skills.slice(0, 6).join(", "),
        });
      }
      resume.projects.forEach((proj, idx) => {
        sections.push({
          id: `proj_${idx}`,
          label: `Project: ${proj.name}`,
          detail: proj.impact || proj.description.slice(0, 70),
        });
      });
      resume.experience.forEach((exp, idx) => {
        sections.push({
          id: `exp_${idx}`,
          label: `${exp.role} · ${exp.company}`,
          detail: exp.period || "Experience",
        });
      });
      if (resume.education.length > 0) {
        sections.push({
          id: "education",
          label: "Education & Remaining Details",
          detail: resume.education[0],
        });
      }
    }
    if (attachedDoc) {
      sections.push({
        id: `doc_${attachedDoc.id}`,
        label: `Project Doc: ${attachedDoc.title}`,
        detail: `${attachedDoc.wordCount} words attached`,
      });
    }
    return sections;
  }, [resume, attachedDoc]);

  useEffect(() => {
    if (resume?.headline && targetRole === "Senior Software Engineer") {
      setTargetRole(resume.headline);
    }
  }, [resume?.headline]);

  useEffect(() => {
    if (initialDocId) {
      setSelectedDocId(initialDocId);
    }
  }, [initialDocId]);

  useEffect(() => {
    micOnRef.current = micOn;
  }, [micOn]);

  useEffect(() => {
    cameraOnRef.current = cameraOn;
  }, [cameraOn]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcript]);

  // Timer during active interview
  useEffect(() => {
    if (phase !== "active") return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const stopAudioPlayback = useCallback(() => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    });
    activeSourcesRef.current.clear();
    if (outputAudioCtxRef.current) {
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
    if (audioElementRef.current) {
      audioElementRef.current.pause();
      audioElementRef.current.currentTime = 0;
    }
    setIsAiSpeaking(false);
  }, []);

  const cleanupSession = useCallback(() => {
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    setIsScanningResume(false);
    if (videoFrameIntervalRef.current) {
      window.clearInterval(videoFrameIntervalRef.current);
      videoFrameIntervalRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "stop" }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    stopAudioPlayback();
    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setMicLevel(0);
    setConnectionState("idle");
  }, [stopAudioPlayback]);

  useEffect(() => {
    return () => {
      cleanupSession();
    };
  }, [cleanupSession]);

  const appendTranscriptDelta = useCallback(
    (speaker: "interviewer" | "candidate", chunk: string) => {
      if (!chunk) return;
      setTranscript((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.speaker === speaker) {
          return [
            ...prev.slice(0, -1),
            {
              ...last,
              text: `${last.text}${chunk}`.replace(/\s{2,}/g, " "),
            },
          ];
        }
        return [
          ...prev,
          {
            id: makeId("tr"),
            speaker,
            text: chunk.trimStart(),
            timestamp: new Date().toISOString(),
          },
        ];
      });
    },
    []
  );

  const playPcm24kChunk = useCallback((base64: string) => {
    try {
      if (!outputAudioCtxRef.current) {
        outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
        nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
      }
      const ctx = outputAudioCtxRef.current;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }

      const samples = float32FromPcm16Base64(base64);
      const buffer = ctx.createBuffer(1, samples.length, 24000);
      buffer.getChannelData(0).set(samples);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      const startAt = Math.max(nextStartTimeRef.current, ctx.currentTime);
      source.start(startAt);
      nextStartTimeRef.current = startAt + buffer.duration;

      activeSourcesRef.current.add(source);
      setIsAiSpeaking(true);

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0) {
          setIsAiSpeaking(false);
        }
      };
    } catch {
      // Ignore transient playback decode error
    }
  }, []);

  const playWavBase64 = useCallback((base64: string) => {
    try {
      if (audioElementRef.current) {
        audioElementRef.current.pause();
      }
      const audio = new Audio(`data:audio/wav;base64,${base64}`);
      audioElementRef.current = audio;
      setIsAiSpeaking(true);
      audio.onended = () => setIsAiSpeaking(false);
      audio.onerror = () => setIsAiSpeaking(false);
      void audio.play().catch(() => setIsAiSpeaking(false));
    } catch {
      setIsAiSpeaking(false);
    }
  }, []);

  const attachCameraPreview = useCallback(async (withMic: boolean) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: "user" },
        audio: withMic
          ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
          : false,
      });
      mediaStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
      return stream;
    } catch {
      // Try audio-only if camera blocked
      if (withMic) {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
          mediaStreamRef.current = audioOnly;
          setCameraOn(false);
          return audioOnly;
        } catch {
          setCameraOn(false);
          setMicOn(false);
          return null;
        }
      }
      setCameraOn(false);
      return null;
    }
  }, []);

  const runTopToBottomScan = useCallback(
    (onDone?: () => void) => {
      if (walkthroughSections.length === 0) {
        setIsScanningResume(false);
        setSidebarTab("transcript");
        onDone?.();
        return;
      }
      if (scanTimerRef.current) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
      setIsScanningResume(true);
      setScannedCount(0);
      setCurrentSectionIdx(0);
      setSidebarTab("plan");

      let idx = 0;
      const stepMs = Math.max(450, Math.min(850, Math.round(3600 / walkthroughSections.length)));
      scanTimerRef.current = window.setInterval(() => {
        idx += 1;
        setScannedCount(idx);
        if (idx >= walkthroughSections.length) {
          if (scanTimerRef.current) {
            window.clearInterval(scanTimerRef.current);
            scanTimerRef.current = null;
          }
          setIsScanningResume(false);
          setSidebarTab("transcript");
          onDone?.();
        }
      }, stepMs);
    },
    [walkthroughSections]
  );

  const startGuidedTurn = useCallback(
    async (userMessage?: string, focusSectionLabel?: string) => {
      setIsThinkingTurn(true);
      setErrorMsg(null);
      try {
        const nextHistory = userMessage
          ? [
              ...transcript,
              {
                id: makeId("tr"),
                speaker: "candidate" as const,
                text: userMessage,
                timestamp: new Date().toISOString(),
              },
            ]
          : transcript;

        if (userMessage) {
          setTranscript(nextHistory);
        }

        const response = await fetch("/api/interview/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            personaName: selectedPersona.name,
            personaTitle: selectedPersona.title,
            targetRole,
            difficulty,
            resumeText: resume?.rawText || "",
            resumeSections: walkthroughSections.map((s) => ({
              label: s.label,
              detail: s.detail,
            })),
            projectDocText: attachedDoc?.rawText || "",
            transcript: nextHistory.map((t) => ({ speaker: t.speaker, text: t.text })),
            userMessage,
            focusSectionLabel,
            generateAudio: enableVoiceReply,
            voiceName: selectedPersona.voiceName,
          }),
        });
        const data = await parseApiJson<any>(response);

        if (data.text) {
          setTranscript((prev) => [
            ...prev,
            {
              id: makeId("tr"),
              speaker: "interviewer",
              text: data.text,
              timestamp: new Date().toISOString(),
            },
          ]);
        }
        if (data.audioBase64 && enableVoiceReply) {
          playWavBase64(data.audioBase64);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to continue interview.");
      } finally {
        setIsThinkingTurn(false);
      }
    },
    [
      attachedDoc?.rawText,
      difficulty,
      enableVoiceReply,
      playWavBase64,
      resume?.rawText,
      selectedPersona.name,
      selectedPersona.title,
      selectedPersona.voiceName,
      targetRole,
      transcript,
      walkthroughSections,
    ]
  );

  const handleJumpToSection = (index: number) => {
    const section = walkthroughSections[index];
    if (!section) return;
    setCurrentSectionIdx(index);
    setSidebarTab("transcript");

    const promptMsg = `Let's move to the next section of my resume: ${section.label}. Please ask me a focused question about it.`;
    if (mode === "live" && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      setTranscript((prev) => [
        ...prev,
        {
          id: makeId("tr"),
          speaker: "candidate",
          text: `(Moved to: ${section.label})`,
          timestamp: new Date().toISOString(),
        },
      ]);
      wsRef.current.send(JSON.stringify({ type: "text", text: promptMsg }));
    } else {
      void startGuidedTurn(
        `Let's move to my ${section.label} section.`,
        section.label
      );
    }
  };

  const startLiveInterview = async () => {
    setErrorMsg(null);
    setTranscript([]);
    setElapsedSeconds(0);
    setActiveReport(null);
    setPhase("active");
    setConnectionState("connecting");

    const stream = await attachCameraPreview(true);
    if (!stream) {
      setErrorMsg(
        "Camera and microphone access were unavailable. You can switch to Guided Mode below or type your answers."
      );
      setConnectionState("error");
      return;
    }

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "setup",
          personaName: selectedPersona.name,
          personaTitle: selectedPersona.title,
          voiceName: selectedPersona.voiceName,
          targetRole,
          difficulty,
          resumeText: resume?.rawText || "",
          resumeSections: walkthroughSections.map((s) => ({
            label: s.label,
            detail: s.detail,
          })),
          projectDocText: attachedDoc?.rawText || "",
        })
      );
    };

    runTopToBottomScan();

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "ready") {
          setConnectionState("connected");
        } else if (msg.type === "audio" && msg.data) {
          playPcm24kChunk(msg.data);
        } else if (msg.type === "inputTranscript" && msg.text) {
          appendTranscriptDelta("candidate", msg.text);
        } else if (msg.type === "outputTranscript" && msg.text) {
          appendTranscriptDelta("interviewer", msg.text);
        } else if (msg.type === "interrupted") {
          stopAudioPlayback();
        } else if (msg.type === "error") {
          setErrorMsg(msg.message || "Live interview session encountered an error.");
          setConnectionState("error");
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      setErrorMsg(
        "Live voice connection could not be established. Try switching to Guided Text + Voice mode."
      );
      setConnectionState("error");
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        setConnectionState("idle");
      }
    };

    // Start 16kHz PCM microphone capture
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length > 0) {
      const inputCtx = new AudioContext({ sampleRate: 16000 });
      inputAudioCtxRef.current = inputCtx;
      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(processor);
      processor.connect(inputCtx.destination);

      processor.onaudioprocess = (e) => {
        if (!micOnRef.current || ws.readyState !== WebSocket.OPEN) {
          setMicLevel(0);
          return;
        }
        const channel = e.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < channel.length; i += 8) {
          sum += Math.abs(channel[i]);
        }
        const avg = sum / (channel.length / 8);
        setMicLevel(Math.min(1, avg * 6));

        const base64 = pcm16Base64FromFloat32(channel);
        ws.send(JSON.stringify({ type: "audio", data: base64 }));
      };
    }

    // Stream low-bandwidth 1 FPS webcam frames to Gemini Live
    if (!canvasRef.current) {
      canvasRef.current = document.createElement("canvas");
      canvasRef.current.width = 480;
      canvasRef.current.height = 270;
    }

    videoFrameIntervalRef.current = window.setInterval(() => {
      if (
        !cameraOnRef.current ||
        !localVideoRef.current ||
        ws.readyState !== WebSocket.OPEN
      ) {
        return;
      }
      const videoEl = localVideoRef.current;
      if (videoEl.readyState < 2) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.55);
      const base64 = dataUrl.split(",")[1];
      if (base64) {
        ws.send(JSON.stringify({ type: "video", data: base64 }));
      }
    }, 1000);
  };

  const startGuidedInterview = async () => {
    setErrorMsg(null);
    setTranscript([]);
    setElapsedSeconds(0);
    setActiveReport(null);
    setPhase("active");
    setConnectionState("connected");

    await attachCameraPreview(false);
    runTopToBottomScan();
    await startGuidedTurn();
  };

  const handleStart = () => {
    if (mode === "live") {
      void startLiveInterview();
    } else {
      void startGuidedInterview();
    }
  };

  const toggleCamera = () => {
    const next = !cameraOn;
    setCameraOn(next);
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = next;
      });
    }
  };

  const toggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
    }
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    const message = textInput.trim();
    if (!message) return;
    setTextInput("");

    if (mode === "live" && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      setTranscript((prev) => [
        ...prev,
        {
          id: makeId("tr"),
          speaker: "candidate",
          text: message,
          timestamp: new Date().toISOString(),
        },
      ]);
      wsRef.current.send(JSON.stringify({ type: "text", text: message }));
    } else {
      void startGuidedTurn(message);
    }
  };

  const handleEndAndDebrief = async () => {
    const finalTranscript = [...transcript];
    const finalDuration = elapsedSeconds;
    cleanupSession();
    setPhase("debrief");

    if (finalTranscript.length === 0) {
      setActiveReport(null);
      return;
    }

    setIsGeneratingReport(true);
    setErrorMsg(null);
    try {
      const response = await fetch("/api/interview/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          personaName: selectedPersona.name,
          targetRole,
          durationSeconds: finalDuration,
          resumeText: resume?.rawText || "",
          projectDocText: attachedDoc?.rawText || "",
          transcript: finalTranscript.map((t) => ({ speaker: t.speaker, text: t.text })),
        }),
      });
      const data = await parseApiJson<any>(response);

      const report: InterviewReport = {
        id: makeId("rep"),
        personaName: selectedPersona.name,
        targetRole,
        durationSeconds: finalDuration,
        createdAt: new Date().toISOString(),
        overallSummary: data.overallSummary || "",
        strengths: data.strengths || [],
        improvements: data.improvements || [],
        technicalDepthNote: data.technicalDepthNote || "",
        communicationNote: data.communicationNote || "",
        questionNotes: data.questionNotes || [],
        nextSteps: data.nextSteps || [],
      };
      const sessionId = makeId("sess");
      setActiveReport(report);
      setActiveSessionId(sessionId);
      onSaveSession({
        id: sessionId,
        personaId,
        targetRole,
        difficulty,
        durationSeconds: finalDuration,
        transcript: finalTranscript,
        report,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create report.");
      const sessionId = makeId("sess");
      setActiveSessionId(sessionId);
      onSaveSession({
        id: sessionId,
        personaId,
        targetRole,
        difficulty,
        durationSeconds: finalDuration,
        transcript: finalTranscript,
        createdAt: new Date().toISOString(),
      });
    } finally {
      setIsGeneratingReport(false);
    }
  };

  // --- PHASE 1: SETUP ---
  if (phase === "setup") {
    return (
      <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-8">
        <div className="pb-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Video Resume Interview Agent
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Practice a live camera-and-voice interview tailored to your uploaded resume and project docs.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              onClick={() => setMode("live")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === "live"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Live Voice &amp; Video
            </button>
            <button
              onClick={() => setMode("guided")}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === "guided"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Guided Text + Voice
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Interviewer Persona Cards */}
          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Choose Your Interviewer</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {INTERVIEW_PERSONAS.map((persona) => {
                const selected = persona.id === personaId;
                return (
                  <button
                    key={persona.id}
                    onClick={() => setPersonaId(persona.id)}
                    className={`text-left bg-white rounded-xl overflow-hidden border transition-colors cursor-pointer ${
                      selected
                        ? "border-blue-700 ring-1 ring-blue-700"
                        : "border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <div className="aspect-video bg-slate-100 overflow-hidden relative">
                      <img
                        src={persona.avatarUrl}
                        alt={persona.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover object-top"
                      />
                    </div>
                    <div className="p-4 space-y-1">
                      <p className="text-xs text-slate-500 flex items-center justify-between">
                        <span>{persona.title}</span>
                        {selected && (
                          <span className="text-blue-700 font-medium">Selected</span>
                        )}
                      </p>
                      <h3 className="text-base font-semibold text-slate-900">
                        {persona.name}
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed pt-0.5">
                        {persona.style}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Saved Debrief History */}
            {sessions.length > 0 && (
              <div className="pt-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-900">
                    Past Interview Debriefs
                  </h2>
                  {sessions.length > 1 && (
                    <button
                      onClick={() => {
                        onClearSessions();
                        setActiveSessionId(null);
                      }}
                      className="text-xs font-medium text-slate-500 hover:text-red-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Clear All
                    </button>
                  )}
                </div>
                <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
                  {sessions.slice(0, 10).map((s) => (
                    <div
                      key={s.id}
                      className="px-4 py-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {s.targetRole}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                          <span>{s.personaId === "elena" ? "Elena Vance" : "Marcus Reid"}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatDuration(s.durationSeconds)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatRelativeDate(s.createdAt)}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {s.report && (
                          <button
                            onClick={() => {
                              setActiveSessionId(s.id);
                              setActiveReport(s.report || null);
                              setTranscript(s.transcript);
                              setElapsedSeconds(s.durationSeconds);
                              setPhase("debrief");
                            }}
                            className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Open Report
                          </button>
                        )}
                        <button
                          onClick={() => {
                            onDeleteSession(s.id);
                            if (activeSessionId === s.id) {
                              setActiveSessionId(null);
                            }
                          }}
                          aria-label={`Remove debrief for ${s.targetRole}`}
                          title="Remove debrief"
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right Configuration Panel */}
          <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <h2 className="text-base font-semibold text-slate-900">Session Settings</h2>

            {/* Context Verification */}
            <div className="space-y-2.5 text-sm border-b border-slate-100 pb-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2 min-w-0">
                  {resume ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <FileText className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900">
                      {resume ? resume.candidateName : "No resume uploaded"}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {resume
                        ? `${resume.fileName} · ${resume.skills.length} skills`
                        : "Upload your resume for personalized questioning."}
                    </p>
                    {resume && walkthroughSections.length > 0 && (
                      <p className="text-xs text-emerald-700 mt-1">
                        Will read resume top to bottom ({walkthroughSections.length} sections) first.
                      </p>
                    )}
                  </div>
                </div>
                <button
                  onClick={onNavigateToResume}
                  className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {resume ? "Edit" : "Upload"}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Target Role</label>
              <input
                type="text"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                placeholder="e.g., Staff Backend Engineer"
                className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Interview Depth</label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(["Standard", "Senior", "Principal"] as const).map((level) => (
                  <button
                    key={level}
                    onClick={() => setDifficulty(level)}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      difficulty === level
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                Attach Project Document (Optional)
              </label>
              <select
                value={selectedDocId}
                onChange={(e) => setSelectedDocId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
              >
                <option value="">None (Resume only)</option>
                {docs.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.title}
                  </option>
                ))}
              </select>
            </div>

            {mode === "guided" && (
              <label className="flex items-center justify-between text-xs text-slate-700 pt-1 cursor-pointer">
                <span>Play AI interviewer voice replies</span>
                <input
                  type="checkbox"
                  checked={enableVoiceReply}
                  onChange={(e) => setEnableVoiceReply(e.target.checked)}
                  className="accent-blue-700 w-4 h-4"
                />
              </label>
            )}

            <button
              onClick={handleStart}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
            >
              <Video className="w-4 h-4" />
              <span>
                {mode === "live"
                  ? "Join Live Video Interview"
                  : "Start Guided Video Interview"}
              </span>
            </button>
            <p className="text-xs text-slate-500 leading-relaxed">
              {mode === "live"
                ? "Uses real-time microphone audio and periodic camera frames with instant voice responses. You can also type follow-ups anytime."
                : "Uses your camera preview alongside typed responses with optional natural voice playback."}
            </p>
          </aside>
        </div>
      </div>
    );
  }

  // --- PHASE 2: ACTIVE VIDEO INTERVIEW ROOM ---
  if (phase === "active") {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Room Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-lg font-bold text-slate-900 truncate">
              {targetRole}
            </h1>
            <span className="text-xs text-slate-500 hidden sm:inline">
              {selectedPersona.name} · {difficulty}
            </span>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5 text-slate-700 font-medium">
              {connectionState === "connecting" && (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                  <span>Connecting...</span>
                </>
              )}
              {connectionState === "connected" && (
                <>
                  <span className="w-2 h-2 rounded-full bg-red-600" aria-hidden="true" />
                  <span>Live · {mode === "live" ? "Voice & Video" : "Guided"}</span>
                </>
              )}
              {connectionState === "error" && (
                <span className="text-red-700">Connection interrupted</span>
              )}
            </span>
            <span className="font-mono tabular-nums text-slate-900 font-medium">
              {formatDuration(elapsedSeconds)}
            </span>
          </div>
        </div>

        {errorMsg && (
          <div className="px-4 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <span>{errorMsg}</span>
            {mode === "live" && (
              <button
                onClick={() => {
                  cleanupSession();
                  setMode("guided");
                  void startGuidedInterview();
                }}
                className="font-semibold underline cursor-pointer"
              >
                Switch to Guided Mode
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Dark Calibrated Video Stage */}
          <div className="lg:col-span-8 bg-[#0B1120] rounded-xl p-4 flex flex-col justify-between space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 flex-1">
              {/* AI Interviewer Tile */}
              <div
                className={`sm:col-span-8 relative aspect-video sm:aspect-auto sm:min-h-[360px] rounded-lg overflow-hidden bg-slate-900 border transition-all ${
                  isAiSpeaking ? "border-blue-500 ring-2 ring-blue-500/40" : "border-slate-800"
                }`}
              >
                <img
                  src={selectedPersona.avatarUrl}
                  alt={selectedPersona.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-top"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                <div className="absolute bottom-3.5 left-4 right-4 flex items-end justify-between text-white">
                  <div>
                    <p className="text-sm font-semibold">{selectedPersona.name}</p>
                    <p className="text-xs text-slate-300">{selectedPersona.title}</p>
                  </div>
                  {(isAiSpeaking || isThinkingTurn) && (
                    <div className="flex items-center gap-1.5 text-xs text-blue-200 font-medium">
                      {isAiSpeaking ? (
                        <>
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>Speaking</span>
                        </>
                      ) : (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Thinking</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Candidate Self-View Tile */}
              <div className="sm:col-span-4 relative aspect-video sm:aspect-auto sm:min-h-[360px] rounded-lg overflow-hidden bg-slate-900 border border-slate-800">
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover scale-x-[-1] ${
                    cameraOn ? "opacity-100" : "opacity-0"
                  }`}
                />
                {!cameraOn && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 space-y-2">
                    <CameraOff className="w-6 h-6" />
                    <span className="text-xs">Camera off</span>
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 to-transparent" />
                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-white">
                  <span className="text-xs font-medium truncate">
                    {resume?.candidateName || "You"}
                  </span>
                  {micOn && mode === "live" ? (
                    <div className="flex items-center gap-0.5 h-3" aria-label="Microphone level">
                      {[0.2, 0.45, 0.7, 0.9].map((threshold, idx) => (
                        <span
                          key={idx}
                          className={`w-1 rounded-full transition-all ${
                            micLevel >= threshold ? "bg-emerald-400 h-3" : "bg-slate-600 h-1.5"
                          }`}
                        />
                      ))}
                    </div>
                  ) : !micOn ? (
                    <MicOff className="w-3.5 h-3.5 text-red-400" />
                  ) : null}
                </div>
              </div>
            </div>

            {/* Control Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <button
                  onClick={toggleCamera}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    cameraOn
                      ? "bg-slate-800 text-white hover:bg-slate-700"
                      : "bg-red-600/20 text-red-300 border border-red-500/40 hover:bg-red-600/30"
                  }`}
                >
                  {cameraOn ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
                  <span>{cameraOn ? "Camera On" : "Camera Off"}</span>
                </button>
                {mode === "live" && (
                  <button
                    onClick={toggleMic}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      micOn
                        ? "bg-slate-800 text-white hover:bg-slate-700"
                        : "bg-red-600/20 text-red-300 border border-red-500/40 hover:bg-red-600/30"
                    }`}
                  >
                    {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                    <span>{micOn ? "Mic On" : "Muted"}</span>
                  </button>
                )}
              </div>

              <button
                onClick={handleEndAndDebrief}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors cursor-pointer"
              >
                <PhoneOff className="w-4 h-4" />
                <span>End &amp; Generate Debrief</span>
              </button>
            </div>
          </div>

          {/* Right Column: Live Transcript & Top-to-Bottom Resume Plan */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl flex flex-col max-h-[540px] lg:max-h-none lg:h-[520px]">
            <div className="px-3 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                <button
                  onClick={() => setSidebarTab("transcript")}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    sidebarTab === "transcript"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Transcript
                </button>
                <button
                  onClick={() => setSidebarTab("plan")}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    sidebarTab === "plan"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Resume Plan
                </button>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {sidebarTab === "transcript"
                  ? `${transcript.length} turns`
                  : `${Math.min(scannedCount, walkthroughSections.length)}/${walkthroughSections.length}`}
              </span>
            </div>

            {isScanningResume && (
              <div className="px-4 py-2 bg-blue-50 border-b border-blue-100 flex items-center justify-between gap-2 text-xs text-blue-900">
                <span className="flex items-center gap-1.5 font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                  <span>Reading resume top to bottom...</span>
                </span>
                <button
                  onClick={() => {
                    if (scanTimerRef.current) {
                      window.clearInterval(scanTimerRef.current);
                      scanTimerRef.current = null;
                    }
                    setScannedCount(walkthroughSections.length);
                    setIsScanningResume(false);
                    setSidebarTab("transcript");
                  }}
                  className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer shrink-0"
                >
                  Skip
                </button>
              </div>
            )}

            {sidebarTab === "plan" ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {walkthroughSections.length === 0 ? (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    No resume uploaded yet. Upload your resume in the Resume tab for a structured top-to-bottom walkthrough.
                  </p>
                ) : (
                  walkthroughSections.map((section, idx) => {
                    const isReviewed = idx < scannedCount;
                    const isCurrentlyScanning = isScanningResume && idx === scannedCount;
                    const isActiveFocus = !isScanningResume && idx === currentSectionIdx;
                    return (
                      <button
                        key={section.id}
                        onClick={() => handleJumpToSection(idx)}
                        disabled={isScanningResume || isThinkingTurn}
                        className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer disabled:cursor-default ${
                          isCurrentlyScanning
                            ? "border-blue-400 bg-blue-50/70"
                            : isActiveFocus
                            ? "border-blue-700 bg-blue-50/40"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono tabular-nums text-slate-400">
                            {String(idx + 1).padStart(2, "0")}.
                          </span>
                          <span className="flex-1 font-semibold text-slate-900 truncate">
                            {section.label}
                          </span>
                          {isCurrentlyScanning ? (
                            <span className="text-blue-700 font-medium shrink-0">Reading</span>
                          ) : isReviewed && isScanningResume ? (
                            <span className="text-emerald-700 font-medium shrink-0">Read</span>
                          ) : isActiveFocus ? (
                            <span className="text-blue-700 font-medium shrink-0">Current</span>
                          ) : null}
                        </div>
                        {section.detail && (
                          <p className="text-xs text-slate-500 truncate mt-0.5 pl-6">
                            {section.detail}
                          </p>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {transcript.length === 0 ? (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {isScanningResume
                      ? `${selectedPersona.name} is reviewing your entire resume from start to bottom before asking the opening question.`
                      : connectionState === "connecting"
                      ? `${selectedPersona.name} is joining the room and reviewing your resume...`
                      : "The live conversation transcript will appear here as you speak or type."}
                  </p>
                ) : (
                  transcript.map((entry) => (
                    <div key={entry.id} className="space-y-1">
                      <p
                        className={`text-xs font-semibold ${
                          entry.speaker === "interviewer"
                            ? "text-blue-800"
                            : "text-slate-600"
                        }`}
                      >
                        {entry.speaker === "interviewer"
                          ? selectedPersona.name
                          : resume?.candidateName || "You"}
                      </p>
                      <p className="text-sm text-slate-800 leading-relaxed">
                        {entry.text}
                      </p>
                    </div>
                  ))
                )}
                <div ref={transcriptEndRef} />
              </div>
            )}

            {walkthroughSections.length > 0 && !isScanningResume && (
              <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 truncate">
                  Now: <span className="font-medium text-slate-900">{walkthroughSections[currentSectionIdx]?.label}</span>
                </span>
                {currentSectionIdx < walkthroughSections.length - 1 && (
                  <button
                    onClick={() => handleJumpToSection(currentSectionIdx + 1)}
                    disabled={isThinkingTurn}
                    className="font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    Next section →
                  </button>
                )}
              </div>
            )}

            <form
              onSubmit={handleSendText}
              className="p-3 border-t border-slate-200 flex items-center gap-2"
            >
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder={
                  mode === "live"
                    ? "Type a note or answer..."
                    : "Type your interview answer..."
                }
                className="flex-1 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={!textInput.trim() || isThinkingTurn}
                aria-label="Send message"
                className="p-2 text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {isThinkingTurn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </form>
          </aside>
        </div>
      </div>
    );
  }

  // --- PHASE 3: POST-INTERVIEW DEBRIEF ---
  return (
    <div className="max-w-[1000px] mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500 flex items-center gap-2">
            <span>Interview Debrief</span>
            <span aria-hidden="true">·</span>
            <span>{selectedPersona.name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatDuration(elapsedSeconds)}</span>
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mt-1">
            {targetRole}
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {activeSessionId && (
            <button
              onClick={() => {
                onDeleteSession(activeSessionId);
                setActiveSessionId(null);
                setActiveReport(null);
                setPhase("setup");
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-red-700 bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>Remove</span>
            </button>
          )}
          <button
            onClick={() => setPhase("setup")}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Start New Interview
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {isGeneratingReport ? (
        <div className="bg-white border border-slate-200 rounded-xl p-14 text-center space-y-3">
          <Loader2 className="w-8 h-8 text-blue-700 animate-spin mx-auto" />
          <p className="text-base font-semibold text-slate-900">
            Generating your hiring-committee debrief...
          </p>
          <p className="text-sm text-slate-500">
            Reviewing your transcript against your resume and project brief.
          </p>
        </div>
      ) : activeReport ? (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Executive Summary</h2>
            <p className="text-sm text-slate-700 leading-relaxed">
              {activeReport.overallSummary}
            </p>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h3 className="text-sm font-semibold text-emerald-800">Key Strengths</h3>
              <ul className="list-disc ml-4 space-y-2 text-sm text-slate-700">
                {activeReport.strengths.map((s, i) => (
                  <li key={i} className="leading-relaxed">
                    {s}
                  </li>
                ))}
              </ul>
            </section>
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h3 className="text-sm font-semibold text-amber-800">Areas to Strengthen</h3>
              <ul className="list-disc ml-4 space-y-2 text-sm text-slate-700">
                {activeReport.improvements.map((s, i) => (
                  <li key={i} className="leading-relaxed">
                    {s}
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">Technical Depth</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {activeReport.technicalDepthNote}
              </p>
            </section>
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">Communication Clarity</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                {activeReport.communicationNote}
              </p>
            </section>
          </div>

          {activeReport.questionNotes.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <h2 className="text-base font-semibold text-slate-900">Question-by-Question Review</h2>
              <div className="divide-y divide-slate-100">
                {activeReport.questionNotes.map((note, idx) => (
                  <div key={idx} className={idx === 0 ? "pb-5" : "py-5 last:pb-0"}>
                    <h3 className="text-sm font-semibold text-slate-900">{note.question}</h3>
                    <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                      {note.assessment}
                    </p>
                    <p className="text-xs text-slate-700 mt-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                      <span className="font-semibold text-slate-900">Stronger framing: </span>
                      {note.betterAnswer}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <p className="text-sm text-slate-600">
            Session ended before any exchanges were recorded.
          </p>
          <button
            onClick={() => setPhase("setup")}
            className="px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            Back to Setup
          </button>
        </div>
      )}
    </div>
  );
}
