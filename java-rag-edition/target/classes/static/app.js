(() => {
  const PERSONAS = {
    elena: {
      id: "elena",
      name: "Elena Vance",
      title: "Principal Engineering Lead",
      avatar: "/images/interviewer-elena.jpg",
    },
    marcus: {
      id: "marcus",
      name: "Marcus Reid",
      title: "Staff Systems Architect",
      avatar: "/images/interviewer-marcus.jpg",
    },
  };

  const SAMPLE_PROJECT_DOC = `Real-Time Payments Ledger & Reconciliation Service (v2.4)

Overview
This project replaces a batch overnight reconciliation script with an event-driven double-entry ledger built on Java 21, Spring Boot, Apache Kafka, and PostgreSQL. The system processes 4,200 transactions per second at peak load with p99 write latency under 65 ms and strict idempotency guarantees.

Architecture Decisions
1. Event Sourcing & Outbox Pattern: Every payment command validates balance constraints and writes both the ledger entry and an outbox event inside a single PostgreSQL transaction. Debezium publishes outbox events to Kafka so dual-write inconsistencies cannot occur.
2. Idempotency Keys: Clients pass a UUID idempotency key per request stored with a unique constraint and 72-hour TTL cache in Redis, preventing double charges during client retries or gateway timeouts.
3. Read/Write Separation: Balance reads hit a materialized view synced via Kafka consumers while critical debit authorizations query the primary ledger directly with optimistic locking.

Key Trade-offs
- Choosing strict serializable checks on hot merchant settlement accounts reduced max single-account throughput to ~400 TPS, so we sharded merchant escrow sub-accounts into 8 buckets reconciled asynchronously every 5 minutes.
- We chose Kafka over RabbitMQ for durable replay during downstream audit recovery and regulatory backfills.

Failure Modes & Observability
- Dead-letter queues alert on-call engineers via PagerDuty if schema deserialization fails twice.
- Automated hourly invariant jobs assert sum(debits) == sum(credits) across every currency partition and halt settlement payouts on any mismatch > 0.00.`;

  const loadJson = (key, fallback) => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const saveJson = (key, val) => {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // ignore storage quota errors
    }
  };

  const state = {
    activeTab: "overview",
    docs: loadJson("prepdesk_java_docs", []),
    selectedDocId: loadJson("prepdesk_java_selected_doc", null),
    qaItems: loadJson("prepdesk_java_qa", []),
    qaCategory: "All",
    qaSearch: "",
    resume: loadJson("prepdesk_java_resume", null),
    sessions: loadJson("prepdesk_java_debriefs", []),
    assistantMessages: loadJson("prepdesk_java_assistant", []),
    personaId: "elena",
    activeSessionId: null,
    selectedReportSessionId: null,
    transcript: [],
    planSteps: [],
    activeStepIdx: 0,
    stream: null,
    camOn: true,
    voiceOn: true,
    timerId: null,
    elapsed: 0,
    recognition: null,
    isListening: false,
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderSimpleMarkdown(text) {
    const safe = escapeHtml(text || "");
    return safe
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code class='mono'>$1</code>")
      .replace(/\n/g, "<br>");
  }

  function formatTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function formatDate(iso) {
    try {
      return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    } catch {
      return "";
    }
  }

  async function apiJson(url, options = {}) {
    const res = await fetch(url, options);
    const text = await res.text();
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Unexpected response (${res.status}). Check that the server is running and GEMINI_API_KEY is set.`);
    }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function showAlert(id, msg) {
    const el = $(id);
    if (!el) return;
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.classList.remove("hidden");
  }

  // Tab Navigation
  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".nav-link, .nav-mob-link").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tab);
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `tab-${tab}`);
    });
    window.scrollTo({ top: 0, behavior: "instant" });
    if (tab === "overview") renderOverview();
    if (tab === "interview") renderInterviewSetup();
  }

  document.querySelectorAll("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      const target = el.getAttribute("data-tab");
      if (target) switchTab(target);
    });
  });

  // Persist helper
  function persistAll() {
    saveJson("prepdesk_java_docs", state.docs);
    saveJson("prepdesk_java_selected_doc", state.selectedDocId);
    saveJson("prepdesk_java_qa", state.qaItems);
    saveJson("prepdesk_java_resume", state.resume);
    saveJson("prepdesk_java_debriefs", state.sessions);
    saveJson("prepdesk_java_assistant", state.assistantMessages);
  }

  // ---------- 1. OVERVIEW ----------
  function renderOverview() {
    const ready = [state.docs.length > 0, Boolean(state.resume), state.sessions.length > 0];
    const readyCount = ready.filter(Boolean).length;
    $("overviewReadyCount").textContent = `${readyCount}/3 Ready`;
    $("heroCandidateName").textContent = state.resume ? state.resume.candidateName : "No resume uploaded yet";
    $("heroStats").textContent = `${state.docs.length} docs · ${state.qaItems.length} Q&A`;
    $("overviewSecondaryCta").textContent = state.docs.length === 0 ? "Upload Project Doc →" : "Explore Project Q&A →";

    const steps = [
      {
        num: "01",
        title: "Project Documents & RAG Q&A",
        desc: state.docs.length > 0
          ? `${state.docs.length} document${state.docs.length === 1 ? "" : "s"} indexed with ${state.qaItems.length} practice Q&A items.`
          : "Upload specs, architecture briefs, or PDFs to generate grounded RAG interview Q&A.",
        action: state.docs.length > 0 ? "Open Q&A Studio →" : "Upload Document →",
        done: state.docs.length > 0,
        tab: "projects",
      },
      {
        num: "02",
        title: "Resume Profile",
        desc: state.resume
          ? `${state.resume.candidateName} · ${(state.resume.skills || []).length} skills extracted and ready for questioning.`
          : "Upload your resume so the interviewer tailors every question to your background.",
        action: state.resume ? "Review Resume →" : "Upload Resume →",
        done: Boolean(state.resume),
        tab: "resume",
      },
      {
        num: "03",
        title: "Video Interview Agent",
        desc: state.sessions.length > 0
          ? `${state.sessions.length} completed session${state.sessions.length === 1 ? "" : "s"} saved with debrief notes.`
          : "Join a camera-and-voice interview grounded in your resume and project brief.",
        action: "Start Video Interview →",
        done: state.sessions.length > 0,
        tab: "interview",
      },
    ];

    $("workflowCards").innerHTML = steps.map((s) => `
      <div class="step-card">
        <div>
          <div class="step-top">
            <span class="mono small ${s.done ? "step-status-done" : "step-status-pending"}">${s.num}. ${s.done ? "Ready" : "Pending"}</span>
          </div>
          <h3 style="font-size:16px;margin-bottom:8px;">${escapeHtml(s.title)}</h3>
          <p class="muted" style="font-size:13.5px;">${escapeHtml(s.desc)}</p>
        </div>
        <button class="link-btn" data-go="${s.tab}">${escapeHtml(s.action)}</button>
      </div>
    `).join("");

    $("workflowCards").querySelectorAll("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.getAttribute("data-go")));
    });

    const skillsCount = state.resume && Array.isArray(state.resume.skills) ? state.resume.skills.length : 0;
    $("snapshotList").innerHTML = `
      <div class="snapshot-row"><dt>Indexed Project Docs</dt><dd>${state.docs.length}</dd></div>
      <div class="snapshot-row"><dt>Generated &amp; Custom Q&amp;A</dt><dd>${state.qaItems.length}</dd></div>
      <div class="snapshot-row"><dt>Extracted Resume Skills</dt><dd>${skillsCount}</dd></div>
      <div class="snapshot-row"><dt>Practice Interviews</dt><dd>${state.sessions.length}</dd></div>
    `;

    $("overviewViewAllBtn").classList.toggle("hidden", state.sessions.length === 0);
    if (state.sessions.length === 0) {
      $("overviewSessions").innerHTML = `
        <div class="card stack-sm" style="padding:26px;">
          <h3 style="font-size:16px;">No mock interviews recorded yet</h3>
          <p class="muted" style="max-width:440px;">Start a video interview once your resume is uploaded to receive transcript notes, strengths, and tailored follow-up suggestions.</p>
          <button class="btn btn-outline" id="overviewOpenRoomBtn" style="width:fit-content;">Open Interview Room</button>
        </div>
      `;
      $("overviewOpenRoomBtn").addEventListener("click", () => switchTab("interview"));
    } else {
      $("overviewSessions").innerHTML = `<div class="card" style="padding:0;overflow:hidden;">` +
        state.sessions.slice(0, 4).map((s) => `
          <div class="snapshot-row" style="gap:12px;">
            <div style="min-width:0;">
              <strong style="font-size:14px;">${escapeHtml(s.targetRole)}</strong>
              <div class="muted small">${escapeHtml(s.personaName || "Elena Vance")} · ${escapeHtml(s.difficulty || "Senior")} · <span class="mono">${formatTime(s.durationSeconds)}</span> · ${formatDate(s.createdAt)}</div>
            </div>
            <div class="row">
              <button class="link-btn" data-view-session="${s.id}">View Debrief</button>
              <button class="text-btn" data-del-session="${s.id}">Remove</button>
            </div>
          </div>
        `).join("") + `</div>`;

      $("overviewSessions").querySelectorAll("[data-view-session]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.selectedReportSessionId = btn.getAttribute("data-view-session");
          switchTab("interview");
          renderDebriefReport();
        });
      });
      $("overviewSessions").querySelectorAll("[data-del-session]").forEach((btn) => {
        btn.addEventListener("click", () => deleteSession(btn.getAttribute("data-del-session")));
      });
    }
  }

  $("overviewAskBtn").addEventListener("click", () => openAssistant());

  // ---------- 2. PROJECT Q&A (RAG) ----------
  function renderDocs() {
    $("docCount").textContent = `${state.docs.length} doc${state.docs.length === 1 ? "" : "s"}`;
    const list = $("docList");
    const select = $("interviewDocSelect");
    const prevSel = select.value;
    select.innerHTML = `<option value="">None</option>` +
      state.docs.map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.title)}</option>`).join("");
    if (prevSel && state.docs.some((d) => d.id === prevSel)) select.value = prevSel;

    if (state.docs.length === 0) {
      list.innerHTML = `<p class="muted small">No documents indexed yet. Upload a spec or load the sample brief.</p>`;
      $("selectedDocTitle").textContent = "Select or upload a document";
      $("selectedDocSummary").textContent = "Upload a brief or load the sample to generate grounded Q&A and query with RAG citations.";
      $("selectedDocMeta").textContent = "";
      $("generateQaBtn").disabled = true;
      $("practiceDocInterviewBtn").disabled = true;
      return;
    }

    list.innerHTML = state.docs.map((d) => `
      <div class="list-item ${d.id === state.selectedDocId ? "active" : ""}" data-doc="${escapeHtml(d.id)}">
        <div style="min-width:0;">
          <strong style="font-size:13.5px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(d.title)}</strong>
          <div class="muted small mono">${d.wordCount || 0} words · ${d.chunkCount || 0} chunks</div>
        </div>
        <button class="text-btn" data-del-doc="${escapeHtml(d.id)}">Remove</button>
      </div>
    `).join("");

    list.querySelectorAll("[data-doc]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.hasAttribute("data-del-doc")) return;
        state.selectedDocId = el.getAttribute("data-doc");
        persistAll();
        renderDocs();
        renderQA();
      });
    });

    list.querySelectorAll("[data-del-doc]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-del-doc");
        try { await fetch(`/api/project/${encodeURIComponent(id)}`, { method: "DELETE" }); } catch {}
        state.docs = state.docs.filter((d) => d.id !== id);
        state.qaItems = state.qaItems.filter((q) => q.docId !== id);
        if (state.selectedDocId === id) state.selectedDocId = state.docs[0]?.id || null;
        persistAll();
        renderDocs();
        renderQA();
      });
    });

    const current = state.docs.find((d) => d.id === state.selectedDocId);
    if (current) {
      $("selectedDocTitle").textContent = current.title;
      $("selectedDocSummary").textContent = current.summary || "Indexed in RAG store.";
      $("selectedDocMeta").textContent = `${current.wordCount || 0} words · ${current.chunkCount || 0} chunks`;
      $("generateQaBtn").disabled = false;
      $("practiceDocInterviewBtn").disabled = false;
    }
  }

  function renderQA() {
    const search = state.qaSearch.trim().toLowerCase();
    const filtered = state.qaItems.filter((q) => {
      if (state.selectedDocId && q.docId !== state.selectedDocId) return false;
      if (state.qaCategory !== "All" && (q.category || "Custom") !== state.qaCategory) return false;
      if (search && !`${q.question} ${q.answer} ${q.citation || ""}`.toLowerCase().includes(search)) return false;
      return true;
    });

    if (filtered.length === 0) {
      $("qaList").innerHTML = `<div class="card"><p class="muted">No Q&amp;A items yet for this filter. Click <strong>Generate 6 Interview Q&amp;A</strong> or ask a custom RAG question above.</p></div>`;
      return;
    }

    $("qaList").innerHTML = filtered.map((q) => `
      <article class="card">
        <div class="card-head-top">
          <div>
            <div class="qa-meta">
              <span>${escapeHtml(q.category || "Custom")}</span>
              <span>·</span>
              <span>${escapeHtml(q.difficulty || "Core")}</span>
            </div>
            <h3 style="font-size:16px;">${escapeHtml(q.question)}</h3>
          </div>
          <button class="text-btn" data-del-qa="${escapeHtml(q.id)}">Remove</button>
        </div>
        <div class="qa-answer">${renderSimpleMarkdown(q.answer)}</div>
        ${q.citation ? `<div class="qa-citation">Citation: ${escapeHtml(q.citation)}</div>` : ""}
        <div class="practice-box">
          <textarea rows="2" placeholder="Draft your own answer to get AI coaching feedback..." data-draft-id="${escapeHtml(q.id)}">${escapeHtml(q.userDraft || "")}</textarea>
          <div class="row-end">
            <button class="btn btn-outline btn-sm" data-eval-qa="${escapeHtml(q.id)}">Evaluate My Answer</button>
          </div>
          ${q.feedback ? `
            <div class="feedback-box">
              <strong>Verdict: ${escapeHtml(q.feedback.verdict)}</strong>
              <p class="small" style="margin-top:6px;"><strong>Strengths:</strong> ${escapeHtml((q.feedback.strengths || []).join(" · "))}</p>
              <p class="small" style="margin-top:4px;"><strong>Improve:</strong> ${escapeHtml((q.feedback.improvements || []).join(" · "))}</p>
              <p class="small" style="margin-top:6px;"><strong>Suggested Answer:</strong> ${escapeHtml(q.feedback.suggestedAnswer)}</p>
            </div>
          ` : ""}
        </div>
      </article>
    `).join("");

    $("qaList").querySelectorAll("[data-del-qa]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.qaItems = state.qaItems.filter((q) => q.id !== btn.getAttribute("data-del-qa"));
        persistAll();
        renderQA();
      });
    });

    $("qaList").querySelectorAll("[data-eval-qa]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-eval-qa");
        const item = state.qaItems.find((q) => q.id === id);
        const ta = $("qaList").querySelector(`[data-draft-id="${id}"]`);
        const userAnswer = ta ? ta.value.trim() : "";
        if (!item || !userAnswer) return;
        btn.disabled = true;
        btn.textContent = "Evaluating...";
        showAlert("projectError", null);
        try {
          const feedback = await apiJson("/api/project/evaluate-answer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              question: item.question,
              expectedAnswer: item.answer,
              userAnswer,
            }),
          });
          item.userDraft = userAnswer;
          item.feedback = feedback;
          persistAll();
          renderQA();
        } catch (err) {
          showAlert("projectError", err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = "Evaluate My Answer";
        }
      });
    });
  }

  $("docFileInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    showAlert("projectError", null);
    const form = new FormData();
    form.append("file", file);
    $("selectedDocSummary").textContent = `Parsing and indexing ${file.name}...`;
    try {
      const doc = await apiJson("/api/project/upload", { method: "POST", body: form });
      state.docs.unshift(doc);
      state.selectedDocId = doc.id;
      persistAll();
      renderDocs();
      renderQA();
      if (doc.warning) showAlert("projectError", doc.warning);
    } catch (err) {
      showAlert("projectError", err.message);
      renderDocs();
    }
  });

  $("sampleDocBtn").addEventListener("click", async () => {
    showAlert("projectError", null);
    $("sampleDocBtn").disabled = true;
    try {
      const doc = await apiJson("/api/project/paste", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Real-Time Payments Ledger (v2.4)",
          text: SAMPLE_PROJECT_DOC,
        }),
      });
      state.docs.unshift(doc);
      state.selectedDocId = doc.id;
      persistAll();
      renderDocs();
      renderQA();
      if (doc.warning) showAlert("projectError", doc.warning);
    } catch (err) {
      showAlert("projectError", err.message);
    } finally {
      $("sampleDocBtn").disabled = false;
    }
  });

  $("togglePasteDocBtn").addEventListener("click", () => $("pasteDocPanel").classList.toggle("hidden"));
  $("closePasteDocBtn").addEventListener("click", () => $("pasteDocPanel").classList.add("hidden"));
  $("submitPasteDocBtn").addEventListener("click", async () => {
    const title = $("pasteDocTitle").value.trim() || "Project Specification";
    const text = $("pasteDocText").value.trim();
    if (!text) return;
    showAlert("projectError", null);
    $("submitPasteDocBtn").disabled = true;
    try {
      const doc = await apiJson("/api/project/paste", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, text }),
      });
      state.docs.unshift(doc);
      state.selectedDocId = doc.id;
      $("pasteDocTitle").value = "";
      $("pasteDocText").value = "";
      $("pasteDocPanel").classList.add("hidden");
      persistAll();
      renderDocs();
      renderQA();
      if (doc.warning) showAlert("projectError", doc.warning);
    } catch (err) {
      showAlert("projectError", err.message);
    } finally {
      $("submitPasteDocBtn").disabled = false;
    }
  });

  $("generateQaBtn").addEventListener("click", async () => {
    const doc = state.docs.find((d) => d.id === state.selectedDocId);
    if (!doc) return;
    showAlert("projectError", null);
    $("generateQaBtn").disabled = true;
    $("generateQaBtn").textContent = "Generating...";
    try {
      const data = await apiJson("/api/project/generate-qa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId: doc.id, rawText: doc.rawText, count: 6 }),
      });
      const created = (data.items || []).map((i, idx) => ({
        id: `qa_${Date.now()}_${idx}`,
        docId: doc.id,
        question: i.question,
        answer: i.answer,
        category: i.category || "Technical",
        difficulty: i.difficulty || "Core",
        citation: i.citation || "",
      }));
      state.qaItems = [...created, ...state.qaItems];
      persistAll();
      renderQA();
    } catch (err) {
      showAlert("projectError", err.message);
    } finally {
      $("generateQaBtn").disabled = false;
      $("generateQaBtn").textContent = "Generate 6 Interview Q&A";
    }
  });

  $("practiceDocInterviewBtn").addEventListener("click", () => {
    if (state.selectedDocId) $("interviewDocSelect").value = state.selectedDocId;
    switchTab("interview");
  });

  $("askForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const doc = state.docs.find((d) => d.id === state.selectedDocId);
    const question = $("askInput").value.trim();
    if (!question || !doc) return;
    $("askInput").value = "";
    $("askBtn").disabled = true;
    $("askBtn").textContent = "Searching...";
    showAlert("projectError", null);
    try {
      const data = await apiJson("/api/project/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId: doc.id, question, rawText: doc.rawText }),
      });
      state.qaItems.unshift({
        id: `qa_${Date.now()}`,
        docId: doc.id,
        question,
        answer: data.answer,
        category: data.category || "Custom",
        difficulty: data.difficulty || "Core",
        citation: data.citation || "",
      });
      persistAll();
      renderQA();
    } catch (err) {
      showAlert("projectError", err.message);
    } finally {
      $("askBtn").disabled = false;
      $("askBtn").textContent = "Ask RAG";
    }
  });

  $("categoryTabs").querySelectorAll("[data-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.qaCategory = btn.getAttribute("data-cat");
      $("categoryTabs").querySelectorAll(".cat-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderQA();
    });
  });

  $("qaSearchInput").addEventListener("input", (e) => {
    state.qaSearch = e.target.value;
    renderQA();
  });

  // ---------- 3. RESUME ----------
  function renderResume() {
    const container = $("resumeContainer");
    const dropzone = $("resumeDropzone");
    if (!state.resume) {
      dropzone.classList.remove("hidden");
      container.innerHTML = `<div class="card"><p class="muted">No resume uploaded yet. Upload or paste your resume to extract skills, experience, projects, education, and interview focus areas.</p></div>`;
      return;
    }

    dropzone.classList.add("hidden");
    const r = state.resume;
    const skills = Array.isArray(r.skills) ? r.skills : [];
    const exp = Array.isArray(r.experience) ? r.experience : [];
    const projs = Array.isArray(r.projects) ? r.projects : [];
    const edu = Array.isArray(r.education) ? r.education : [];
    const focus = Array.isArray(r.interviewFocusAreas) ? r.interviewFocusAreas : [];

    container.innerHTML = `
      <div class="card">
        <div class="card-head-top">
          <div>
            <h2 style="font-size:22px;">${escapeHtml(r.candidateName || "Candidate")}</h2>
            <p class="muted" style="margin-top:4px;">${escapeHtml(r.headline || "Software Engineer")}${r.location ? " · " + escapeHtml(r.location) : ""}${r.email ? " · " + escapeHtml(r.email) : ""}</p>
            <p class="muted small mono" style="margin-top:4px;">${escapeHtml(r.fileName || "resume")}</p>
          </div>
          <div class="row-wrap">
            <button class="btn btn-primary btn-sm" id="resStartIntBtn">Start Video Interview</button>
            <button class="btn btn-outline btn-sm" id="resAskAiBtn">Ask AI Coach</button>
            <button class="text-btn" id="removeResumeBtn">Remove</button>
          </div>
        </div>
        <p style="margin-top:14px;font-size:14.5px;line-height:1.6;color:#334155;">${escapeHtml(r.summary || "")}</p>
      </div>

      <div class="resume-grid">
        <div class="card">
          <h3>Skills &amp; Technical Stack</h3>
          <div class="skill-list">${skills.length ? skills.map((s) => `<span class="skill-tag">${escapeHtml(s)}</span>`).join("") : `<span class="muted small">Extracted from full resume text during interview.</span>`}</div>
        </div>

        <div class="card">
          <h3>Interview Focus Areas</h3>
          ${focus.length ? `<ul class="debrief-list">${focus.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>` : `<p class="muted small" style="margin-top:8px;">Intro → Skills → Projects → Experience → Education</p>`}
        </div>

        <div class="card stack-sm">
          <h3>Projects</h3>
          ${projs.length ? projs.map((p) => {
            if (typeof p === "string") return `<div class="sub-card"><p class="small">${escapeHtml(p)}</p></div>`;
            return `<div class="sub-card"><strong>${escapeHtml(p.name)}</strong><p class="small muted" style="margin-top:4px;">${escapeHtml(p.description)}</p>${p.impact ? `<p class="small" style="margin-top:4px;color:#047857;">Impact: ${escapeHtml(p.impact)}</p>` : ""}</div>`;
          }).join("") : `<p class="muted small">No project cards parsed.</p>`}
        </div>

        <div class="card stack-sm">
          <h3>Experience</h3>
          ${exp.length ? exp.map((e) => {
            if (typeof e === "string") return `<div class="sub-card"><p class="small">${escapeHtml(e)}</p></div>`;
            return `<div class="sub-card"><strong>${escapeHtml(e.role)} · ${escapeHtml(e.company)}</strong><div class="mono small muted">${escapeHtml(e.period)}</div>${Array.isArray(e.highlights) && e.highlights.length ? `<ul>${e.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>` : ""}</div>`;
          }).join("") : `<p class="muted small">No experience entries parsed.</p>`}
        </div>

        <div class="card" style="grid-column: 1 / -1;">
          <h3>Education &amp; Remaining Details</h3>
          ${edu.length ? `<ul class="debrief-list">${edu.map((ed) => `<li>${escapeHtml(ed)}</li>`).join("")}</ul>` : `<p class="muted small" style="margin-top:8px;">Included in full resume text review.</p>`}
        </div>
      </div>
    `;

    $("resStartIntBtn").addEventListener("click", () => switchTab("interview"));
    $("resAskAiBtn").addEventListener("click", () => openAssistant("Review my resume and suggest 3 strong talking points for my next interview."));
    $("removeResumeBtn").addEventListener("click", () => {
      state.resume = null;
      persistAll();
      renderResume();
      renderInterviewSetup();
    });
  }

  async function uploadResumeFile(file) {
    showAlert("resumeError", null);
    const form = new FormData();
    form.append("file", file);
    $("resumeDropzone").querySelector(".drop-title").textContent = `Parsing ${file.name}...`;
    try {
      const profile = await apiJson("/api/resume/upload", { method: "POST", body: form });
      state.resume = profile;
      if (profile.headline) $("targetRoleInput").value = profile.headline;
      persistAll();
      renderResume();
      renderInterviewSetup();
      if (profile.warning) {
        showAlert("resumeError", `${profile.warning} Full resume text was saved so you can still start the interview.`);
      }
    } catch (err) {
      showAlert("resumeError", err.message);
    } finally {
      $("resumeDropzone").querySelector(".drop-title").textContent = "Drop your resume here or click Upload Resume";
    }
  }

  $("resumeFileInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    uploadResumeFile(file);
  });

  const dz = $("resumeDropzone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) uploadResumeFile(file);
  });

  $("togglePasteResumeBtn").addEventListener("click", () => $("pasteResumePanel").classList.toggle("hidden"));
  $("closePasteResumeBtn").addEventListener("click", () => $("pasteResumePanel").classList.add("hidden"));
  $("submitPasteResumeBtn").addEventListener("click", async () => {
    const text = $("pasteResumeText").value.trim();
    if (!text) return;
    showAlert("resumeError", null);
    $("submitPasteResumeBtn").disabled = true;
    try {
      const profile = await apiJson("/api/resume/paste", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      state.resume = profile;
      $("pasteResumeText").value = "";
      $("pasteResumePanel").classList.add("hidden");
      persistAll();
      renderResume();
      renderInterviewSetup();
      if (profile.warning) showAlert("resumeError", profile.warning);
    } catch (err) {
      showAlert("resumeError", err.message);
    } finally {
      $("submitPasteResumeBtn").disabled = false;
    }
  });

  // ---------- 4. VIDEO INTERVIEW ----------
  function buildResumePlan(docTitle) {
    const r = state.resume;
    const plan = [
      { label: "Introduction", detail: "Confirm full resume read & ask you to introduce yourself" },
      { label: "Skills & Stack", detail: r?.skills?.length ? r.skills.slice(0, 6).join(", ") : "Core technical strengths" },
      { label: "Projects", detail: r?.projects?.length ? r.projects.slice(0, 2).map((p) => typeof p === "string" ? p : p.name).join(", ") : "Key project deep dive" },
      { label: "Experience", detail: r?.experience?.length ? r.experience.slice(0, 2).map((e) => typeof e === "string" ? e : `${e.role} @ ${e.company}`).join(", ") : "Ownership & impact" },
      { label: "Education & Remaining", detail: r?.education?.length ? r.education[0] : "Additional resume details" },
    ];
    if (docTitle) plan.push({ label: `Project Doc: ${docTitle}`, detail: "RAG-grounded architecture & trade-offs" });
    return plan;
  }

  function renderInterviewSetup() {
    document.querySelectorAll(".persona-card").forEach((card) => {
      const active = card.getAttribute("data-persona") === state.personaId;
      card.classList.toggle("active", active);
      const badge = card.querySelector(".mono");
      if (badge) badge.textContent = active ? "Selected" : "Select";
    });
    const banner = $("resumeReadyBanner");
    if (state.resume) {
      banner.innerHTML = `<strong>Resume ready:</strong> ${escapeHtml(state.resume.candidateName)} (${escapeHtml(state.resume.fileName)}) — interviewer will review it start-to-bottom and open by asking you to introduce yourself.`;
    } else {
      banner.innerHTML = `No resume uploaded yet. You can still start a mock interview, or upload your resume first for tailored top-to-bottom questioning.`;
    }
  }

  document.querySelectorAll(".persona-card").forEach((card) => {
    card.addEventListener("click", () => {
      state.personaId = card.getAttribute("data-persona");
      renderInterviewSetup();
    });
  });

  document.querySelectorAll(".panel-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const side = tab.getAttribute("data-side");
      document.querySelectorAll(".panel-tab").forEach((t) => t.classList.toggle("active", t === tab));
      $("sideTranscript").classList.toggle("hidden", side !== "transcript");
      $("sidePlan").classList.toggle("hidden", side !== "plan");
    });
  });

  function renderPlanList() {
    $("planScanStatus").textContent = state.planSteps.length
      ? `Reviewed full resume · Step ${Math.min(state.activeStepIdx + 1, state.planSteps.length)} of ${state.planSteps.length}`
      : "Preparing resume plan...";
    $("resumePlanList").innerHTML = state.planSteps.map((s, idx) => `
      <div class="plan-step ${idx === state.activeStepIdx ? "active" : idx < state.activeStepIdx ? "done" : ""}">
        <div>
          <strong>${idx + 1}. ${escapeHtml(s.label)}</strong>
          <div class="muted small">${escapeHtml(s.detail)}</div>
        </div>
        <span class="mono small">${idx < state.activeStepIdx ? "Done" : idx === state.activeStepIdx ? "Active" : "Next"}</span>
      </div>
    `).join("");
  }

  function renderTranscript() {
    const p = PERSONAS[state.personaId] || PERSONAS.elena;
    $("transcriptBox").innerHTML = state.transcript.map((m) => `
      <div class="msg ${m.speaker === "candidate" ? "user" : ""}">
        <div class="msg-role">${m.speaker === "candidate" ? "You" : escapeHtml(p.name)}</div>
        <div>${escapeHtml(m.text)}</div>
      </div>
    `).join("");
    $("transcriptBox").scrollTop = $("transcriptBox").scrollHeight;
  }

  function speak(text) {
    if (!state.voiceOn || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    $("speakingBadge").classList.remove("hidden");
    utter.onend = () => $("speakingBadge").classList.add("hidden");
    utter.onerror = () => $("speakingBadge").classList.add("hidden");
    window.speechSynthesis.speak(utter);
  }

  async function requestInterviewTurn(userMessage, focusSectionLabel = "") {
    const p = PERSONAS[state.personaId] || PERSONAS.elena;
    const docId = $("interviewDocSelect").value;
    const doc = state.docs.find((d) => d.id === docId);
    const history = state.transcript.slice(-14).map((t) => `${t.speaker === "candidate" ? "Candidate" : p.name}: ${t.text}`).join("\n");
    const resumePlan = state.planSteps.map((s, i) => `${i + 1}. ${s.label} — ${s.detail}`).join("\n");

    const data = await apiJson("/api/interview/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        personaName: p.name,
        personaTitle: p.title,
        targetRole: $("targetRoleInput").value.trim() || "Software Engineer",
        difficulty: $("difficultySelect").value,
        resumeText: state.resume?.rawText || "",
        resumePlan,
        focusSectionLabel,
        userMessage,
        history,
        docId,
        projectDocText: doc?.rawText || "",
      }),
    });
    state.transcript.push({ speaker: "interviewer", text: data.text });
    renderTranscript();
    speak(data.text);
  }

  $("startInterviewBtn").addEventListener("click", async () => {
    showAlert("interviewError", null);
    const p = PERSONAS[state.personaId] || PERSONAS.elena;
    const docId = $("interviewDocSelect").value;
    const doc = state.docs.find((d) => d.id === docId);

    state.transcript = [];
    state.elapsed = 0;
    state.activeStepIdx = 0;
    state.planSteps = buildResumePlan(doc?.title || "");

    $("preJoinView").classList.add("hidden");
    $("activeStageView").classList.remove("hidden");
    $("startInterviewBtn").classList.add("hidden");
    $("endInterviewBtn").classList.remove("hidden");
    $("debriefBox").classList.add("hidden");

    $("stagePersonaName").textContent = p.name;
    $("stagePersonaLabel").textContent = p.name;
    $("stagePersonaTitle").textContent = p.title;
    $("stageInterviewerImg").src = p.avatar;
    $("stageRoleLabel").textContent = $("targetRoleInput").value.trim() || "Software Engineer";
    $("candidateLabel").textContent = state.resume?.candidateName || "You";

    renderPlanList();
    renderTranscript();

    try {
      state.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      $("localVideo").srcObject = state.stream;
      state.camOn = true;
      $("camOffPlaceholder").classList.add("hidden");
      $("toggleCamBtn").textContent = "Camera On";
    } catch {
      state.camOn = false;
      $("camOffPlaceholder").classList.remove("hidden");
      $("toggleCamBtn").textContent = "Camera Off";
    }

    clearInterval(state.timerId);
    state.timerId = setInterval(() => {
      state.elapsed += 1;
      $("timerLabel").textContent = formatTime(state.elapsed);
    }, 1000);

    try {
      await requestInterviewTurn("");
    } catch (err) {
      showAlert("interviewError", err.message);
    }
  });

  $("turnForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const answer = $("turnInput").value.trim();
    if (!answer) return;
    $("turnInput").value = "";
    $("sendTurnBtn").disabled = true;
    state.transcript.push({ speaker: "candidate", text: answer });
    renderTranscript();
    try {
      await requestInterviewTurn(answer);
    } catch (err) {
      showAlert("interviewError", err.message);
    } finally {
      $("sendTurnBtn").disabled = false;
    }
  });

  $("nextSectionBtn").addEventListener("click", async () => {
    if (state.activeStepIdx < state.planSteps.length - 1) {
      state.activeStepIdx += 1;
      renderPlanList();
      const step = state.planSteps[state.activeStepIdx];
      try {
        await requestInterviewTurn(`Let's move on to ${step.label}.`, step.label);
      } catch (err) {
        showAlert("interviewError", err.message);
      }
    }
  });

  $("toggleCamBtn").addEventListener("click", () => {
    if (!state.stream) return;
    state.camOn = !state.camOn;
    state.stream.getVideoTracks().forEach((t) => (t.enabled = state.camOn));
    $("camOffPlaceholder").classList.toggle("hidden", state.camOn);
    $("toggleCamBtn").textContent = state.camOn ? "Camera On" : "Camera Off";
  });

  $("speakBtn").addEventListener("click", () => {
    state.voiceOn = !state.voiceOn;
    if (!state.voiceOn && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      $("speakingBadge").classList.add("hidden");
    }
    $("speakBtn").textContent = state.voiceOn ? "Voice On" : "Voice Muted";
  });

  $("micDictateBtn").addEventListener("click", () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showAlert("interviewError", "Voice dictation is not supported in this browser; please type your answer.");
      return;
    }
    if (state.isListening && state.recognition) {
      state.recognition.stop();
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.interimResults = false;
    state.recognition = rec;
    state.isListening = true;
    $("micDictateBtn").textContent = "Listening...";
    rec.onresult = (evt) => {
      const spoken = evt.results?.[0]?.[0]?.transcript || "";
      if (spoken) $("turnInput").value = ($("turnInput").value + " " + spoken).trim();
    };
    rec.onend = () => {
      state.isListening = false;
      $("micDictateBtn").textContent = "Mic Answer";
    };
    rec.onerror = () => {
      state.isListening = false;
      $("micDictateBtn").textContent = "Mic Answer";
    };
    rec.start();
  });

  $("endInterviewBtn").addEventListener("click", async () => {
    clearInterval(state.timerId);
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    $("speakingBadge").classList.add("hidden");

    const p = PERSONAS[state.personaId] || PERSONAS.elena;
    const role = $("targetRoleInput").value.trim() || "Software Engineer";
    const difficulty = $("difficultySelect").value;
    $("endInterviewBtn").disabled = true;
    $("endInterviewBtn").textContent = "Generating Debrief...";

    let report = null;
    try {
      if (state.transcript.length > 0) {
        report = await apiJson("/api/interview/report", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            personaName: p.name,
            targetRole: role,
            durationSeconds: state.elapsed,
            resumeText: state.resume?.rawText || "",
            transcript: state.transcript.map((t) => `${t.speaker === "candidate" ? "Candidate" : p.name}: ${t.text}`).join("\n\n"),
          }),
        });
      }
    } catch (err) {
      showAlert("interviewError", err.message);
    } finally {
      $("endInterviewBtn").disabled = false;
      $("endInterviewBtn").textContent = "End & Generate Debrief";
    }

    const session = {
      id: `sess_${Date.now()}`,
      personaName: p.name,
      targetRole: role,
      difficulty,
      durationSeconds: state.elapsed,
      transcript: [...state.transcript],
      report,
      createdAt: new Date().toISOString(),
    };
    state.sessions.unshift(session);
    state.selectedReportSessionId = session.id;
    persistAll();

    $("activeStageView").classList.add("hidden");
    $("preJoinView").classList.remove("hidden");
    $("startInterviewBtn").classList.remove("hidden");
    $("endInterviewBtn").classList.add("hidden");

    renderDebriefReport();
    renderDebriefHistory();
  });

  function renderDebriefReport() {
    const box = $("debriefBox");
    const session = state.sessions.find((s) => s.id === state.selectedReportSessionId);
    if (!session || !session.report) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    const r = session.report;
    box.classList.remove("hidden");
    box.innerHTML = `
      <div class="card-head">
        <div>
          <h3>Post-Interview Debrief · ${escapeHtml(session.targetRole)}</h3>
          <div class="muted small">${escapeHtml(session.personaName)} · <span class="mono">${formatTime(session.durationSeconds)}</span> · ${formatDate(session.createdAt)}</div>
        </div>
        <div class="row">
          <button class="text-btn" id="deleteActiveDebriefBtn">Remove Debrief</button>
          <button class="btn btn-outline btn-sm" id="closeDebriefBtn">Close</button>
        </div>
      </div>
      <p style="font-size:14.5px;line-height:1.6;">${escapeHtml(r.overallSummary || "")}</p>
      <div class="debrief-grid">
        <div class="sub-card"><strong>Strengths</strong><ul class="debrief-list">${(r.strengths || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>
        <div class="sub-card"><strong>Areas to Improve</strong><ul class="debrief-list">${(r.improvements || []).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>
        <div class="sub-card"><strong>Technical Depth</strong><p class="small muted" style="margin-top:6px;">${escapeHtml(r.technicalDepthNote || "")}</p></div>
        <div class="sub-card"><strong>Communication</strong><p class="small muted" style="margin-top:6px;">${escapeHtml(r.communicationNote || "")}</p></div>
      </div>
      ${Array.isArray(r.questionNotes) && r.questionNotes.length ? `
        <div class="stack-sm" style="margin-top:16px;">
          <h4>Question-by-Question Coaching</h4>
          ${r.questionNotes.map((q) => `
            <div class="sub-card">
              <strong>${escapeHtml(q.question)}</strong>
              <p class="small muted" style="margin-top:4px;">${escapeHtml(q.assessment)}</p>
              <p class="small" style="margin-top:4px;"><strong>Stronger answer:</strong> ${escapeHtml(q.betterAnswer)}</p>
            </div>
          `).join("")}
        </div>
      ` : ""}
    `;
    $("closeDebriefBtn").addEventListener("click", () => {
      state.selectedReportSessionId = null;
      renderDebriefReport();
    });
    $("deleteActiveDebriefBtn").addEventListener("click", () => deleteSession(session.id));
  }

  function deleteSession(id) {
    state.sessions = state.sessions.filter((s) => s.id !== id);
    if (state.selectedReportSessionId === id) state.selectedReportSessionId = null;
    persistAll();
    renderDebriefReport();
    renderDebriefHistory();
    renderOverview();
  }

  function renderDebriefHistory() {
    $("clearDebriefsBtn").classList.toggle("hidden", state.sessions.length < 2);
    if (state.sessions.length === 0) {
      $("debriefHistory").innerHTML = `<p class="muted small">No past interview debriefs saved yet.</p>`;
      return;
    }
    $("debriefHistory").innerHTML = state.sessions.map((s) => `
      <div class="list-item ${s.id === state.selectedReportSessionId ? "active" : ""}">
        <div style="min-width:0;flex:1;" data-open-debrief="${escapeHtml(s.id)}">
          <strong>${escapeHtml(s.targetRole)}</strong>
          <div class="muted small mono">${escapeHtml(s.personaName || "Elena Vance")} · ${escapeHtml(s.difficulty || "Senior")} · ${formatTime(s.durationSeconds)} · ${formatDate(s.createdAt)}</div>
        </div>
        <div class="row">
          ${s.report ? `<button class="link-btn" data-open-debrief="${escapeHtml(s.id)}">View</button>` : ""}
          <button class="text-btn" data-del-debrief="${escapeHtml(s.id)}">Remove</button>
        </div>
      </div>
    `).join("");

    $("debriefHistory").querySelectorAll("[data-open-debrief]").forEach((el) => {
      el.addEventListener("click", () => {
        state.selectedReportSessionId = el.getAttribute("data-open-debrief");
        renderDebriefReport();
        renderDebriefHistory();
      });
    });
    $("debriefHistory").querySelectorAll("[data-del-debrief]").forEach((btn) => {
      btn.addEventListener("click", () => deleteSession(btn.getAttribute("data-del-debrief")));
    });
  }

  $("clearDebriefsBtn").addEventListener("click", () => {
    state.sessions = [];
    state.selectedReportSessionId = null;
    persistAll();
    renderDebriefReport();
    renderDebriefHistory();
    renderOverview();
  });

  // ---------- 5. AI ASSISTANT DRAWER ----------
  function renderAssistant() {
    if (state.assistantMessages.length === 0) {
      $("assistantMessages").innerHTML = `<div class="msg">Ask me anything about your uploaded project docs, resume bullets, 60-second intro, or interview debrief.</div>`;
      return;
    }
    $("assistantMessages").innerHTML = state.assistantMessages.map((m) => `
      <div class="msg ${m.role === "user" ? "user" : ""}">
        <div class="msg-role">${m.role === "user" ? "You" : "AI Assistant"}</div>
        <div>${renderSimpleMarkdown(m.text)}</div>
      </div>
    `).join("");
    $("assistantMessages").scrollTop = $("assistantMessages").scrollHeight;
  }

  function openAssistant(prefill) {
    $("assistantBackdrop").classList.remove("hidden");
    renderAssistant();
    if (prefill) {
      $("assistantInput").value = prefill;
      $("assistantInput").focus();
    }
  }

  $("assistantToggle").addEventListener("click", () => openAssistant());
  $("assistantClose").addEventListener("click", () => $("assistantBackdrop").classList.add("hidden"));
  $("assistantBackdrop").addEventListener("click", (e) => {
    if (e.target === $("assistantBackdrop")) $("assistantBackdrop").classList.add("hidden");
  });
  $("assistantClearBtn").addEventListener("click", () => {
    state.assistantMessages = [];
    persistAll();
    renderAssistant();
  });

  document.querySelectorAll("[data-prompt]").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("assistantInput").value = chip.getAttribute("data-prompt");
      $("assistantForm").dispatchEvent(new Event("submit"));
    });
  });

  $("assistantForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = $("assistantInput").value.trim();
    if (!message) return;
    $("assistantInput").value = "";
    $("assistantSendBtn").disabled = true;

    const history = state.assistantMessages.slice(-10).map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`).join("\n");
    state.assistantMessages.push({ role: "user", text: message });
    renderAssistant();

    try {
      const latest = state.sessions.find((s) => s.report)?.report;
      const data = await apiJson("/api/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          activeTab: state.activeTab,
          resumeText: state.resume?.rawText || "",
          docId: state.selectedDocId || "",
          latestReportSummary: latest?.overallSummary || "",
          history,
        }),
      });
      state.assistantMessages.push({ role: "assistant", text: data.reply });
    } catch (err) {
      state.assistantMessages.push({ role: "assistant", text: `Error: ${err.message}` });
    } finally {
      persistAll();
      renderAssistant();
      $("assistantSendBtn").disabled = false;
    }
  });

  // Initial render
  renderOverview();
  renderDocs();
  renderQA();
  renderResume();
  renderInterviewSetup();
  renderDebriefHistory();
  renderDebriefReport();
  renderAssistant();
})();
