# PrepDesk — AI Project Q&A (RAG) & Video Resume Interview Studio

PrepDesk is an AI-powered interview preparation platform built in **Java 21 + Spring Boot + RAG + HTML/CSS/JS** (plus the original **React + TypeScript + Node.js/Express** live studio). Upload technical project documents and resumes, practice citation-backed RAG Q&A, run video mock interviews that walk through your entire resume sequentially, review debrief coaching reports, and chat with a context-aware AI assistant.

## 🚀 Features

- **Overview Studio** — Workspace readiness tracker (3-step workflow), live snapshot metrics, and recent interview session history with quick **Remove** actions.
- **Project Document Q&A (RAG)** — Upload `.pdf`, `.doc`, `.docx`, `.rtf`, `.txt`, or `.md` files (or paste text / load a sample brief). Documents are chunked, embedded with `gemini-embedding-2`, and queried with cosine similarity and source citations. Includes Q&A generation, category filter/search, and **Practice Answer Evaluation**.
- **Resume Profile Extraction** — Drag-and-drop upload or paste text to extract summary, skills, projects with impact, experience highlights, education, and interview focus areas.
- **Video Resume Interview Agent** — Choose between **Elena Vance** and **Marcus Reid**, set Target Role and depth (`Standard`, `Senior`, `Principal`), and optionally attach a RAG project doc.
  - Reviews your **full resume from start to bottom** before questioning.
  - Opens by asking you to **introduce yourself**, then progresses sequentially through **Skills → Projects → Experience → Education & Remaining Details → Project Doc**.
  - Dark video stage with mirrored webcam preview, voice replies, mic dictation (Web Speech API), **Resume Plan** progress tracker, and **Next section →** steering.
- **Post-Interview Debriefs & History** — Generates structured feedback (overall summary, strengths, areas to improve, technical depth, communication notes, question-by-question coaching) with **Remove** and **Clear All** controls saved in browser `localStorage`.
- **Context-Aware AI Assistant** — Slide-over coach grounded in your uploaded resume, RAG project documents, and latest interview debrief.
- **Resilient LLM Calls** — Automatic exponential-backoff retry for transient `429`/`500`/`502`/`503`/`504` errors and automatic fallback from `gemini-3.5-flash-lite` to `gemini-helium`.
## Project Structure

### 🛠️ Java Spring Boot + RAG + HTML/CSS/JS Edition (`java-rag-edition/`)

```text
prepdesk-java-rag-edition/
├── pom.xml                                            # Maven config (Java 21, Spring Boot 3.3.5, PDFBox, POI)
├── README.md
└── src/
    └── main/
        ├── java/com/prepdesk/
        │   ├── PrepDeskApplication.java               # Spring Boot entry point
        │   ├── controller/
        │   │   ├── ApiController.java                 # REST APIs for docs, RAG, resume, interview & assistant
        │   │   └── GlobalExceptionHandler.java        # Clean JSON error handling (413, 400, 429, 503, 500)
        │   └── service/
        │       ├── DocumentParserService.java         # Extracts text from .pdf, .doc, .docx, .rtf, .txt, .md
        │       ├── GeminiLlmService.java              # Gemini Interactions & Embeddings client with retry/fallback
        │       └── RagVectorService.java              # Chunking, embeddings, and cosine similarity top-K search
        └── resources/
            ├── application.properties                 # Server port, 15MB upload limits, Gemini model config
            └── static/
                ├── index.html                         # Overview, Project Q&A, Resume, Interview & AI Assistant UI
                ├── styles.css                         # Daylight studio theme & dark video stage styles
                ├── app.js                             # Vanilla JS state, RAG citations, webcam, speech & debriefs
                └── images/
                    ├── workspace-hero.jpg
                    ├── interviewer-elena.jpg
                    └── interviewer-marcus.jpg

### Java RAG Edition (`java-rag-edition/`)
- **Backend:** Java 21, Spring Boot 3.3.5, Maven, Jackson, Java `HttpClient`
- **Document Parsing:** Apache PDFBox 3.0.3 (`.pdf`), Apache POI 5.3.0 (`.doc` / `.docx`), RTF/text parser
- **RAG Pipeline:** Chunking (750 chars / 150 overlap), `gemini-embedding-2` embeddings, cosine similarity top-K retrieval
- **Frontend:** Vanilla HTML5, CSS3, JavaScript (no build step), WebRTC webcam, Web Speech API

### Full Live App (root directory)
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend:** Node.js, Express, WebSocket (`ws`), `@google/genai`, `mammoth`, `word-extractor`

## Getting Started

### Option 1: Run the Java Spring Boot + RAG Edition

**Prerequisites:** Java 21+, Maven 3.9+, and a Gemini API key.

```bash
cd java-rag-edition
export GEMINI_API_KEY="your_api_key_here"
mvn spring-boot:run
